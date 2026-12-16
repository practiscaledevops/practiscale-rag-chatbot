// /api/conversations — the chatbot's own conversation history, owned by the
// history agent. Every request is scoped to the signed-in user: we resolve the
// session server-side (never from client input) and let row-level security
// (user_id = auth.uid()) enforce ownership on top of that.
//
//   GET    — list the user's conversations (pinned first, most recent next)
//   POST   — create a conversation and/or persist its turns. Serves two callers:
//              • the history "New chat" action (no messages → an empty thread),
//              • the chat view, which on every settled turn re-sends the whole
//                thread (create-on-first-message when conversationId is null).
//            A create may carry the chat's own new `id` (uuid) for the row;
//            it's only ever inserted as the caller's row, and a taken id falls
//            back to a generated one. Always replies with
//            { conversationId, conversation } — the id actually used.
//   PATCH  — rename / pin / re-tier / re-parent a conversation, or bulk
//            archive/unarchive: { ids: uuid[1..200], archived }
//   DELETE — remove a conversation (its messages cascade), or bulk: { ids }
//
// Bulk bodies are told apart by the presence of `ids`; they are validated
// strictly (no other fields) and every statement is scoped to
// `user_id = <session user> AND id IN (ids)`, so ids the caller doesn't own are
// simply not matched. Bulk replies carry counts of the rows actually affected.
//
// This lives in the chatbot's OWN Supabase project (auth + history + projects),
// never the Brain. The Brain is only ever reached through /api/chat. Message
// content is user/assistant data and is only ever stored — never interpreted as
// instructions by this route.

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { loadConversations } from "@/lib/conversations-read";
import { isoOrUndefined, rowTimestamps } from "@/lib/message-times";
import { replaceConversationMessages } from "@/lib/replace-messages";

export const runtime = "nodejs";
// Reads/writes the session cookie, so this route is always dynamic.
export const dynamic = "force-dynamic";

// Columns returned to the client. Kept in one place so every verb agrees.
const CONVERSATION_COLUMNS =
  "id, title, pinned, project_id, model_tier, created_at, updated_at";

const modelTier = z.enum(["fast", "recommended", "max"]);

/** Postgres unique_violation (a client-supplied conversation id already exists). */
const UNIQUE_VIOLATION = "23505";

const messageInput = z.object({
  clientMessageId:z.string().min(1).max(128).optional(),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().max(100_000),
  createdAt: z.unknown().optional().transform(isoOrUndefined),
});

const postSchema = z.object({
  conversationId: z.string().uuid().nullish(),
  // Create only: the id the chat view minted for a brand-new chat, so the row
  // gets the SAME id as the chat's in-browser stream (lets the view re-attach
  // to it after navigating away). Only ever used to INSERT the caller's own
  // row; if the id is taken, a server-generated id is used instead.
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  projectId: z.string().uuid().nullish(),
  // The chat view sends `tier`; accept `modelTier` too for symmetry with PATCH.
  tier: modelTier.optional(),
  modelTier: modelTier.optional(),
  messages: z.array(messageInput).max(2000).optional(),
});

const patchSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(200).optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    projectId: z.string().uuid().nullable().optional(),
    modelTier: modelTier.optional(),
  })
  // At least one mutable field must be present alongside the id.
  .refine(
    (v) =>
      v.title !== undefined ||
      v.pinned !== undefined ||
      v.archived !== undefined ||
      v.projectId !== undefined ||
      v.modelTier !== undefined,
    { message: "No fields to update" }
  );

const deleteSchema = z.object({ id: z.string().uuid() });

/** Upper bound on ids per bulk request (matches the sidebar's history cap). */
const MAX_BULK_IDS = 200;
/**
 * PostgREST encodes `id IN (…)` into the request URL; 200 uuids come close to
 * common 8 KB proxy request-line limits, so bulk writes run in batches.
 */
const BULK_BATCH = 100;

const bulkIds = z.array(z.string().uuid()).min(1).max(MAX_BULK_IDS);
const bulkPatchSchema = z.object({ ids: bulkIds, archived: z.boolean() }).strict();
const bulkDeleteSchema = z.object({ ids: bulkIds }).strict();

type MessageInput = z.infer<typeof messageInput>;

/** A bulk body is any JSON object carrying an `ids` key (validated separately). */
function isBulkBody(body: unknown): body is { ids: unknown } {
  return typeof body === "object" && body !== null && "ids" in body;
}

/** Before migration 0005 the `archived` column doesn't exist; say so clearly. */
function archiveErrorMessage(message: string): string {
  return /archived/i.test(message)
    ? "Archiving isn't enabled yet (run migration 0005)."
    : message;
}

/**
 * Run a user-scoped bulk write over de-duplicated ids in URL-safe batches.
 * `run` must return the affected rows' ids (`.select("id")`). Stops at the
 * first failing batch and reports the ids already affected before it.
 */
async function inBatches(
  ids: string[],
  run: (batch: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<{ ids: string[]; error: { message: string } | null }> {
  const affected: string[] = [];
  for (let i = 0; i < ids.length; i += BULK_BATCH) {
    const { data, error } = await run(ids.slice(i, i + BULK_BATCH));
    if (error) return { ids: affected, error };
    for (const row of (data ?? []) as { id: string }[]) affected.push(row.id);
  }
  return { ids: affected, error: null };
}

/** Resolve the authed user + an RLS-scoped Supabase client, or a 401 response. */
async function requireUser() {
  const user = await getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const supabase = await createSupabaseServerClient();
  return { user, supabase };
}

/** A friendly title from the first user turn, else a neutral default. */
function deriveTitle(messages: MessageInput[] | undefined): string {
  const firstUser = messages?.find((m) => m.role === "user");
  const text = firstUser?.content.replace(/\s+/g, " ").trim() ?? "";
  if (!text) return "New chat";
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}

// ~4 characters per token — a rough estimate until the Brain returns exact usage.
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Pull inline `[id]` citation markers out of assistant text, skipping
 * `[label](url)` links. Stored so a later feature can resolve them to full
 * source metadata returned by the Brain.
 */
function extractCitations(text: string): { id: string }[] {
  const ids = new Set<string>();
  const re = /\[([^\]\s]{1,40})\](?!\()/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) ids.add(m[1]);
  return [...ids].map((id) => ({ id }));
}

/**
 * Sync a conversation's stored turns to exactly the provided list. The chat view
 * re-sends the full thread on every save, so we replace rather than append — in
 * one step (lib/replace-messages), so concurrent saves never interleave. Rows
 * get strictly increasing timestamps so the /c/[id] loader (ordered by
 * created_at) always reconstructs them in order.
 */
async function replaceMessages(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  messages: MessageInput[]
) {
  const times = rowTimestamps(messages);
  const rows = messages.map((m, i) => ({
    role: m.role,
    content: m.content,
    // Citations are only meaningful on assistant turns; tokens are estimated
    // per role until the Brain reports exact usage.
    citations: m.role === "assistant" ? extractCitations(m.content) : [],
    input_tokens: m.role === "user" ? estimateTokens(m.content) : 0,
    output_tokens: m.role === "assistant" ? estimateTokens(m.content) : 0,
    created_at: times[i],
    ...(m.clientMessageId?{client_message_id:m.clientMessageId}:{}),
  }));
  return replaceConversationMessages(supabase, conversationId, userId, rows);
}

// GET /api/conversations?projectId=… — list the user's conversations.
export async function GET(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user, supabase } = auth;

  const projectId = new URL(req.url).searchParams.get("projectId");

  // Defensive read: includes `archived`, falling back if the column predates
  // migration 0005 (see lib/conversations-read).
  const conversations = await loadConversations(supabase, user.id, { projectId });
  return NextResponse.json({ conversations });
}

// POST /api/conversations — create a conversation and/or persist its turns.
export async function POST(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user, supabase } = auth;

  const parsed = postSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { conversationId, title, projectId, messages } = parsed.data;
  const tier = parsed.data.modelTier ?? parsed.data.tier;

  // --- Persist into an existing conversation ------------------------------
  if (conversationId) {
    // Verify ownership (RLS would also block, but we want a clean 404).
    const { data: convo, error: findErr } = await supabase
      .from("conversations")
      .select("id, title")
      .eq("id", conversationId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (findErr) {
      return NextResponse.json({ error: findErr.message }, { status: 500 });
    }
    if (!convo) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // Update tier when supplied, and give a still-placeholder thread a real
    // title from its first turn. Touching the row bumps updated_at (trigger).
    const patch: Record<string, unknown> = {};
    if (tier) patch.model_tier = tier;
    if (title) patch.title = title;
    const placeholder = !convo.title || convo.title === "New chat";
    if (!title && placeholder && messages?.length) {
      patch.title = deriveTitle(messages);
    }

    if (messages) {
      const msgErr = await replaceMessages(supabase, conversationId, user.id, messages);
      if (msgErr) {
        return NextResponse.json({ error: msgErr.message }, { status: 500 });
      }
      // Bump recency on new activity so the thread rises in the history list.
      // (The BEFORE UPDATE trigger also sets updated_at; this guarantees the
      // UPDATE actually runs even when no other field changed.)
      patch.updated_at = new Date().toISOString();
    }

    let row = null;
    if (Object.keys(patch).length > 0) {
      const { data, error } = await supabase
        .from("conversations")
        .update(patch)
        .eq("id", conversationId)
        .eq("user_id", user.id)
        .select(CONVERSATION_COLUMNS)
        .maybeSingle();
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      row = data;
    }

    return NextResponse.json({ conversationId, conversation: row });
  }

  // --- Create a fresh conversation ----------------------------------------
  const newRow = {
    user_id: user.id, // RLS insert policy requires user_id = auth.uid()
    title: title ?? deriveTitle(messages),
    project_id: projectId ?? null,
    ...(tier ? { model_tier: tier } : {}),
  };
  const insertRow = (row: Record<string, unknown>) =>
    supabase.from("conversations").insert(row).select(CONVERSATION_COLUMNS).single();
  // The client's id (a new chat's) when given. A taken id — a retried create,
  // or any existing row, whoever owns it — is never touched: fall back to a
  // generated id and keep going (the reply carries the id actually used).
  let { data: created, error: createErr } = await insertRow(
    parsed.data.id ? { id: parsed.data.id, ...newRow } : newRow
  );
  if (parsed.data.id && createErr?.code === UNIQUE_VIOLATION) {
    ({ data: created, error: createErr } = await insertRow(newRow));
  }

  if (createErr || !created) {
    return NextResponse.json(
      { error: createErr?.message ?? "Could not create conversation" },
      { status: 500 }
    );
  }

  if (messages?.length) {
    const msgErr = await replaceMessages(supabase, created.id, user.id, messages);
    if (msgErr) {
      return NextResponse.json({ error: msgErr.message }, { status: 500 });
    }
  }

  return NextResponse.json(
    { conversationId: created.id, conversation: created },
    { status: 201 }
  );
}

// PATCH /api/conversations — rename / pin / re-tier / re-parent, or bulk
// archive/unarchive with { ids, archived }.
export async function PATCH(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user, supabase } = auth;

  const body: unknown = await req.json().catch(() => ({}));

  // --- Bulk archive / unarchive -------------------------------------------
  if (isBulkBody(body)) {
    const bulk = bulkPatchSchema.safeParse(body);
    if (!bulk.success) {
      return NextResponse.json({ error: bulk.error.flatten() }, { status: 400 });
    }
    const ids = [...new Set(bulk.data.ids)];
    const { archived } = bulk.data;
    const result = await inBatches(ids, (batch) =>
      supabase
        .from("conversations")
        .update({ archived })
        .eq("user_id", user.id) // belt-and-braces alongside RLS
        .in("id", batch)
        .select("id")
    );
    if (result.error) {
      return NextResponse.json(
        {
          error: archiveErrorMessage(result.error.message),
          requested: ids.length,
          updated: result.ids.length,
          ids: result.ids,
        },
        { status: 500 }
      );
    }
    return NextResponse.json({
      archived,
      requested: ids.length,
      updated: result.ids.length,
      ids: result.ids,
    });
  }

  // --- Single conversation ------------------------------------------------
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const { id, title, pinned, archived, projectId, modelTier: tier } = parsed.data;

  // Only the fields that were actually provided get written.
  const patch: Record<string, unknown> = {};
  if (title !== undefined) patch.title = title;
  if (pinned !== undefined) patch.pinned = pinned;
  if (archived !== undefined) patch.archived = archived;
  if (projectId !== undefined) patch.project_id = projectId;
  if (tier !== undefined) patch.model_tier = tier;

  const { data, error } = await supabase
    .from("conversations")
    .update(patch)
    .eq("id", id)
    .eq("user_id", user.id) // belt-and-braces alongside RLS
    .select(CONVERSATION_COLUMNS)
    .maybeSingle();

  if (error) {
    // Before migration 0005 the `archived` column doesn't exist; surface a
    // clear, non-fatal message so the optimistic UI can revert.
    return NextResponse.json({ error: archiveErrorMessage(error.message) }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ conversation: data });
}

// DELETE /api/conversations — remove a conversation, or several with { ids }.
// Messages go with their conversation via the `on delete cascade` foreign key
// (messages.conversation_id), for the single and the bulk path alike.
export async function DELETE(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { user, supabase } = auth;

  const body = await req.json().catch(() => ({}));

  // --- Bulk delete --------------------------------------------------------
  if (isBulkBody(body)) {
    const bulk = bulkDeleteSchema.safeParse(body);
    if (!bulk.success) {
      return NextResponse.json({ error: bulk.error.flatten() }, { status: 400 });
    }
    const ids = [...new Set(bulk.data.ids)];
    const result = await inBatches(ids, (batch) =>
      supabase
        .from("conversations")
        .delete()
        .eq("user_id", user.id)
        .in("id", batch)
        .select("id")
    );
    if (result.error) {
      return NextResponse.json(
        {
          error: result.error.message,
          requested: ids.length,
          deleted: result.ids.length,
          ids: result.ids,
        },
        { status: 500 }
      );
    }
    return NextResponse.json({
      ok: true,
      requested: ids.length,
      deleted: result.ids.length,
      ids: result.ids,
    });
  }

  // --- Single conversation ------------------------------------------------
  // Accept the id from the body or, as a convenience, the query string.
  const id = body?.id ?? new URL(req.url).searchParams.get("id");

  const parsed = deleteSchema.safeParse({ id });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { error } = await supabase
    .from("conversations")
    .delete()
    .eq("id", parsed.data.id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
