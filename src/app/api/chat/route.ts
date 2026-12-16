import {metadataFromEvents,metadataForAnswer} from '@/lib/response-metadata-server';
import {BRAIN_CHAT_ASSISTANT_HISTORY_CHARS} from '@/lib/brain';
import {withAssistantStreamIdentity} from '@/lib/assistant-stream-identity';
// POST /api/chat — the chatbot's own endpoint.
//
// Forwards the conversation to the Brain's grounded, scoped /api/v1/chat and
// streams the answer back. The scoped Brain key stays server-side (see
// lib/brain). This route also:
//   1. resolves the signed-in user server-side and enforces their capabilities
//      ("chat.knowledge" to chat at all; "chat.source_scope" for the Search-in
//      picker; "app.projects" for project context) and model/tier permission
//      BEFORE calling the Brain (a disallowed selection → 403), and
//   2. TEEs the upstream data stream — one branch goes to the browser UNCHANGED
//      (so useChat keeps working), the other is drained server-side to capture
//      finish-part token usage, which is written to usage_events (metering).
//
// Metering is best-effort: it is scheduled with `after()` and never blocks or
// breaks the response.
//
// The upstream request keeps a short recent window, the latest compaction
// summary, and selected earlier context. Persistence keeps the full history.
//
// Attachments: at most BRAIN_MAX_ATTACHMENTS entries reach the Brain (its
// ChatBodySchema cap). The user's own files go first; every project file is
// folded into ONE "Project files" entry that fills the remaining slot, and the
// attachment text is budgeted so message + attachments + directives + summary
// stay under the Brain's per-turn char cap (else it answers 413).

import { after } from "next/server";
import { cancellableBody } from "@/lib/cancellable-stream";
import { z } from "zod";
import {
  attachmentCharBudget,
  brainChat,
  brainModelHeaders,
  fetchBrainKnowledgeScopes,
  fitAttachmentsForBrain,
  safeBrainChatError,
  type ModelSelection,
} from "@/lib/brain";
import { BRAIN_TURN_CHARS } from "@/lib/compaction";
import { DEFAULT_KNOWLEDGE_SCOPE, KNOWLEDGE_SCOPE_ID_RE, isKnownKnowledgeScope, resolveKnowledgeScope } from "@/lib/knowledge-scopes";
import { getSessionProfile } from "@/lib/admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { resolveMode, canUseExecutive, allowedModes, isExecutiveMode } from "@/lib/work-modes";
import { accessFromProfile, allowedSourceTypes, effectiveCapabilities, SENSITIVE_SOURCE_TYPES } from "@/lib/access";
import { getCeoMemory } from "@/lib/ceo-memory";
import { loadProjectContext } from "@/lib/project-context";
import { audit } from "@/lib/audit";
import { fetchBrainModels, isSelectionAllowed, retiredModelSelectionReason } from "@/lib/models";
import { creditFallbackModels } from "@/lib/credit-fallback";
import { CHAT_LIMIT_BOUNDS, loadWorkspaceSettings } from "@/lib/settings";
import { OUTPUT_TYPES, type OutputType } from "@/lib/output-types";
import { meterStreamAndRecord, type UsageContext } from "@/lib/usage";
import { rateLimit } from "@/lib/ratelimit";
import { isDemo } from "@/lib/demo/mode";
import { DEFERRED_LEARNING_HEADER } from "@/lib/chat-learning";
import { fitChatContext } from "@/lib/chat-history-context";
import { demoChatStreamResponse } from "@/lib/demo/stream";
import { isoOrUndefined, rowTimestamps } from "@/lib/message-times";
import { previousTurnIndex, storedAnswerIndex, storedLeadsTo, turnAlreadySaved, type StoredTurnRow } from "@/lib/turn-capture";
import { replaceConversationMessages } from "@/lib/replace-messages";
import { DEMO_USER_ID } from "@/lib/demo/fixtures";
import { timeZoneOrUndefined } from "@/lib/timezone";
import { creativeSettingsSchema, composePromptLayers, isCreativeRequest } from "@/lib/creative";
import { loadDraftMemory } from "@/lib/creative-memory";
import { responsePolicy } from "@/lib/response-policy";

export const runtime = "nodejs";
// Co-locate with the Brain + this app's Supabase (all Singapore) so auth, the
// profile read, and the Brain call don't pay cross-region round trips.
// Must be >= the Brain's /api/v1/chat maxDuration: this route tees the upstream
// stream, so if it dies first it cuts a still-streaming long answer mid-table.
export const maxDuration = 300;

/** Per-user ceiling on chat turns (per instance — see lib/ratelimit). */
const CHAT_LIMIT = { limit: 30, windowMs: 60_000 };

/** The response formats the composer offers — the only values forwarded upstream. */
const OUTPUT_TYPE_IDS = OUTPUT_TYPES.map((o) => o.id) as [OutputType, ...OutputType[]];

// Bounds mirror /api/conversations and the saveConversationTurn action so the
// same conversation payload validates identically wherever it enters the app.
// This is an authenticated-but-untrusted body: without these caps a client could
// forward an unbounded messages array (and arbitrarily large content) straight to
// the Brain on the scoped key. Only role, content, and valid send times are
// forwarded upstream.
const chatMessageSchema = z.object({
  clientMessageId:z.string().min(1).max(128).optional(),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().max(100_000),
  // When the message was sent (useChat's createdAt, ISO). Kept as the row's
  // created_at and forwarded so the Brain anchors "yesterday" to the send day.
  createdAt: z.unknown().optional().transform(isoOrUndefined),
});

const chatBodySchema = z.object({
  callSelectionToken:z.string().min(1).max(8192).optional(),
  messages: z.array(chatMessageSchema).min(1).max(2000),
  tier: z.string().trim().max(64).optional(),
  model: z.string().trim().max(200).optional(),
  // Persona/work mode — validated + role-gated server-side below.
  mode: z.string().trim().max(32).optional(),
  // Response format (table/memo/email/…) — one of lib/output-types, else 400.
  outputType: z.enum(OUTPUT_TYPE_IDS).optional(),
  // Source scope: collections the user narrowed to (the Brain intersects with the
  // key scope, so this can only ever restrict, never widen).
  collectionIds: z.array(z.string().uuid()).max(50).optional(),
  // "Search in" knowledge scope (lib/knowledge-scopes): a known id or a safe-shaped
  // future id. Access-checked below; a scope the user can't use falls back to "auto".
  knowledgeScope: z.string().trim().regex(KNOWLEDGE_SCOPE_ID_RE).optional(),
  // Per-message attached files, already extracted to plain text by /api/attachments.
  // Bounded so a client can't forward an unbounded payload on the scoped key; the
  // Brain treats the text as data-only source material for this turn. The outer
  // cap is the highest "Max attachments per message" an admin can set — the
  // Brain's own per-request cap (BRAIN_MAX_ATTACHMENTS, 5); the workspace's own
  // setting is enforced below once settings are loaded.
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        text: z.string().min(1).max(40_000),
      })
    )
    .max(CHAT_LIMIT_BOUNDS.maxFiles.max)
    .optional(),
  conversationId: z.string().uuid().nullish(),
  // The asker's IANA time zone ("today" / call dates resolve in it); an invalid
  // value is dropped (never a 400) and the Brain's default applies.
  timeZone: z.unknown().optional().transform(timeZoneOrUndefined),
  conversation_id: z.string().uuid().nullish(),
  creative: creativeSettingsSchema.optional(),
  persistTurn: z.boolean().optional(),
  refreshSource: z.boolean().optional(),
});

/** A UUID (with a light shape check) or null — for the optional conversation id. */
function asUuid(v: unknown): string | null {
  return typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    ? v
    : null;
}

/**
 * The caller's conversation this turn belongs to, and its updated_at as this
 * request starts: the version captureAndSaveTurn writes against (every save of
 * the thread changes it).
 */
interface OwnedConversation {
  id: string;
  version: string;
  projectId: string | null;
  latestSavedMessage?:{role:string;content:string;payrollEdit?:string}|null;
}

function toOwned(data: { id?: unknown; updated_at?: unknown; project_id?: unknown;latest_message?:unknown } | null): OwnedConversation | null {
  const latest=Array.isArray(data?.latest_message)?data.latest_message[0]:undefined;
  return data?.id ? {
    id: String(data.id),
    version: data.updated_at ? String(data.updated_at) : "",
    projectId: typeof data.project_id === "string" ? data.project_id : null,
    ...(Array.isArray(data.latest_message)?{latestSavedMessage:latest&&typeof latest.role==='string'&&typeof latest.content==='string'?{
      role:latest.role,content:latest.content,
      ...(typeof latest.payroll_edit==='string'&&latest.payroll_edit.length<=5000
        ?{payrollEdit:latest.payroll_edit}:{}),
    }:null}:{}),
  } : null;
}
function savedAnswerCandidate(messages:readonly {role:string;content:string}[]):{role:string;content:string}|null{
  const [reply,request]=messages.filter(message=>message.role!=='system').slice(-2);
  if(reply?.role!=='assistant'||request?.role!=='user'||request.content.length>720||reply.content.length>12_000)return null;
  if(/^(?:please\s+)?(?:make|turn|rewrite|shorten|rephrase|convert|translate|adapt|revise|edit|polish|condense|reword|format|put|based on)\b/i.test(request.content.trim()))return reply;
  return /^(?:please\s+)?(?:(?:turn|put|format|show|present|make|shorten|summari[sz]e|explain)\s+(?:it|that|this|the (?:last|previous) (?:answer|reply))\b|explain (?:point|step|item)\s+)/i.test(request.content.trim())?reply:null;
}

/** Only spend a history read on a terse request to transform the preceding reply. */
async function hasSavedAnswer(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  conversation: OwnedConversation | null,
  userId: string,
  messages: readonly { role: string; content: string }[],
  signal: AbortSignal,
): Promise<boolean> {
  if (!conversation) return false;
  const reply=savedAnswerCandidate(messages);if(!reply)return false;
  if(conversation.latestSavedMessage!==undefined)return conversation.latestSavedMessage?.role==='assistant'&&conversation.latestSavedMessage.content.trim()===reply.content.trim();
  try {
    const lookup = supabase.from("messages")
      .select("role, content")
      .eq("conversation_id", conversation.id)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1);
    const { data, error } = await (isDemo() ? lookup : lookup.abortSignal(AbortSignal.any([signal, AbortSignal.timeout(750)])))
      .maybeSingle();
    return !error && data?.role === "assistant" && data.content.trim() === reply.content.trim();
  } catch {
    return false;
  }
}

/**
 * The conversation to attribute this turn to — only if it belongs to the
 * caller. The RLS client returns solely the user's own rows, so a foreign or
 * fabricated id (the body is client-controlled) resolves to null rather than
 * being written into usage_events / the audit log.
 */
async function ownedConversation(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  id: string | null,
  includeLatest=false,
  signal?:AbortSignal,
): Promise<OwnedConversation | null> {
  if (!id) return null;
  try {
    if(includeLatest){
      // Same RLS-scoped ownership snapshot, LEFT embedding one latest row.
      // Keep the snapshot bounded and fetch only the proof, not all metadata. Failure
      // never drops the required base ownership/version lookup below.
      const embedded=await (async()=>{try{return await supabase.from('conversations').select('id, updated_at, project_id, latest_message:messages(role,content,payroll_edit:response_metadata->receipt->>payrollEdit)').eq('id',id)
        .order('created_at',{ascending:false,referencedTable:'latest_message'}).limit(1,{referencedTable:'latest_message'})
        .abortSignal(AbortSignal.any([AbortSignal.timeout(2000),...(signal?[signal]:[])])).maybeSingle();}catch{return {data:null,error:{code:'OPTIONAL_READ_FAILED'}};}})();
      if(!embedded.error)return toOwned(embedded.data as Parameters<typeof toOwned>[0]);
      // A relationship absent from an older schema uses the previous two-read
      // path. Other failed optional checks stay false, not newly authorized.
      const base=await supabase.from('conversations').select('id, updated_at, project_id').eq('id',id).maybeSingle();
      const owned=toOwned(base.data);
      return owned&&!['PGRST200','PGRST201'].includes(embedded.error.code)?{...owned,latestSavedMessage:null}:owned;
    }
    const { data } = await supabase
      .from("conversations")
      .select("id, updated_at, project_id")
      .eq("id", id)
      .maybeSingle();
    return toOwned(data);
  } catch {
    return null;
  }
}

/** DEMO MODE: the demo user's conversation (demo rows aren't all UUIDs), or null. */
async function ownedDemoConversation(id: unknown): Promise<OwnedConversation | null> {
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase
      .from("conversations")
      .select("id, updated_at")
      .eq("id", id)
      .eq("user_id", DEMO_USER_ID)
      .maybeSingle();
    return toOwned(data);
  } catch {
    return null;
  }
}

type ServerSupabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/**
 * Claim the thread for this save: bump updated_at only while it still equals
 * `version`. One conditional UPDATE checks and claims at once, so of two late
 * copies holding the same version only one can pass.
 */
async function claimThread(supabase: ServerSupabase, conversationId: string, version: string): Promise<boolean> {
  if (!version) return false;
  const { data } = await supabase
    .from("conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", conversationId)
    .eq("updated_at", version)
    .select("id");
  return Array.isArray(data) && data.length > 0;
}

/**
 * Persist the COMPLETED assistant turn server-side, so an answer is not lost
 * when no chat view is left to save it: the user navigated away mid-stream, or
 * a queued turn was sent and finished in the background. This after() reads its
 * own tee of the upstream to completion and writes the turn — after a short
 * grace for the client's own onFinish save, and only when the stored thread
 * doesn't already hold THIS turn and hasn't moved on since the request started
 * (lib/turn-capture). Reads the rows' roles, then the content of just the
 * answer's row and the message before it.
 */
async function captureAndSaveTurn(
  stream: ReadableStream<Uint8Array>,
  conversation: OwnedConversation,
  priorMessages: { role: string; content: string; createdAt?: string;clientMessageId?:string }[],
  userId: string,
  attemptStartedAt: number
): Promise<void> {
  const conversationId = conversation.id;
  let text = "";
  const metadataEvents:unknown[]=[];
  let completed=false;
  let assistantMessageId:string|undefined;
  try {
    const reader = stream.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (line.startsWith("0:")) {
          try { const d = JSON.parse(line.slice(2)); if (typeof d === "string") text += d; } catch { /* skip */ }
        }
        if(line.startsWith('2:'))try{
          const events=JSON.parse(line.slice(2));
          if(Array.isArray(events))for(const event of events)if(event&&['generation_receipt','report_error'].includes(event.type)){
            const previous=metadataEvents.findIndex((row:any)=>row.type===event.type);
            if(previous>=0)metadataEvents.splice(previous,1);metadataEvents.push(event);
          }
        }catch{/* Non-receipt data remains transient. */}
        if(line.startsWith('d:'))try{completed=JSON.parse(line.slice(2)).finishReason==='stop';}catch{/* No complete receipt. */}
        if(line.startsWith('f:'))try{const id=JSON.parse(line.slice(2)).messageId;if(typeof id==='string'&&id.length<=128)assistantMessageId=id;}catch{/* SDK rejects malformed upstream identities too. */}
        nl = buf.indexOf("\n");
      }
    }
  } catch {
    return;
  }
  if (!text.trim()) return;
  const responseMetadata=completed?metadataFromEvents(metadataEvents,text,undefined,assistantMessageId):undefined;
  // Let the client's own save (onFinish) land first in the normal case.
  await new Promise((r) => setTimeout(r, 2500));
  try {
    const supabase = await createSupabaseServerClient();
    // When a client save lands between our position read and version claim,
    // re-check that exact position. The RPC also requires a unique matching
    // assistant stream ID, timestamp, owner and full text under the thread lock.
    const attachReceipt = async (
      saved?: {content: string | null; created_at: string},
      preceding?: {content: string | null; created_at: string}
    ) => {
      const user=[...priorMessages].reverse().find(row=>row.role==='user');
      if (!responseMetadata?.assistantMessageId || !saved || !preceding || !user ||
          preceding.content!==user.content || !metadataForAnswer(responseMetadata,saved.content??'')) return;
      const sent=Date.parse(preceding.created_at), received=Date.parse(saved.created_at);
      // Bubble times originate in the browser. A clock behind the server must
      // not invalidate a completed turn when its original user time matches.
      if (!Number.isFinite(sent) || !(received > sent) ||
          (user.createdAt ? sent!==Date.parse(user.createdAt) : received<attemptStartedAt)) return;
      const patch={p_conversation_id:conversationId,p_rows:{response_metadata_patch:{content:text,created_at:saved.created_at,response_metadata:responseMetadata}}};
      const result=await supabase.rpc('replace_conversation_messages',patch);
      if(result.error && ['55P03','40001','40P01','57014'].includes(result.error.code)){
        await supabase.rpc('replace_conversation_messages',patch);
      }
    };
    const { data: roleRows, error: rolesErr } = await supabase
      .from("messages")
      .select("id, role")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    if (rolesErr) return;
    const stored = (Array.isArray(roleRows) ? roleRows : []) as { id: string; role: string }[];
    // Already stored (the client saved this turn, or later turns on top of it):
    // leave the thread alone. Anything else — nothing saved yet, or an older
    // answer / another branch where this one belongs — is written from the
    // posted history, if the thread hasn't moved on since (below). Only the
    // answer's row and the one before it are read here.
    const roles = stored.map((r) => r.role);
    const idx = storedAnswerIndex(
      roles,
      priorMessages.map((m) => m.role)
    );
    if (idx >= 0) {
      const prev = previousTurnIndex(roles, idx);
      const ids = prev >= 0 ? [stored[idx].id, stored[prev].id] : [stored[idx].id];
      const { data: contentRows } = await supabase.from("messages").select("id, content, created_at").in("id", ids);
      const content = new Map(
        ((contentRows ?? []) as { id: string; content: string | null }[]).map((r) => [r.id, r.content])
      );
      const rows: StoredTurnRow[] = stored.map((r) => ({ role: r.role, content: content.get(r.id) ?? null }));
      if (turnAlreadySaved(rows, priorMessages, text)) {
        const saved=contentRows?.find(row=>row.id===stored[idx].id);
        const preceding=prev>=0?contentRows?.find(row=>row.id===stored[prev].id):undefined;
        await attachReceipt(saved,preceding);
        return;
      }
    }
    // Write only if nothing was saved to this thread since this request
    // started. A later save means someone else owns the thread: the client's
    // save of this turn or of a Stop's partial answer, a newer regenerate, edit
    // or turn, or another tab — this copy (which reads on after Stop) is older.
    if (!(await claimThread(supabase, conversationId, conversation.version))) {
      // …unless that save only brought the thread up to (a start of) the
      // history this request was built on: the previous turn's own save
      // landing after this one was sent (queued turns answered back to back).
      // Writing then only adds to it. Claimed against the version read here,
      // so a save landing in between still wins.
      const { data: conv } = await supabase
        .from("conversations")
        .select("updated_at")
        .eq("id", conversationId)
        .maybeSingle();
      const version = conv?.updated_at ? String(conv.updated_at) : "";
      const { data: current, error: currentErr } = await supabase
        .from("messages")
        .select("role, content, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
      if(!currentErr && current && turnAlreadySaved(current,priorMessages,text)){
        const currentRoles=current.map(row=>row.role);
        const answerIndex=storedAnswerIndex(currentRoles,priorMessages.map(row=>row.role));
        await attachReceipt(current[answerIndex],current[previousTurnIndex(currentRoles,answerIndex)]);
        return;
      }
      if (!version || currentErr || !storedLeadsTo((current ?? []) as StoredTurnRow[], priorMessages)) return;
      if (!(await claimThread(supabase, conversationId, version))) return;
    }
    const all = [...priorMessages, { role: "assistant", content: text,clientMessageId:assistantMessageId }];
    const times = rowTimestamps(all as { createdAt?: unknown }[]);
    const rows = all.map((m, i) => ({
      role: m.role,
      content: m.content,
      citations: [],
      input_tokens: 0,
      output_tokens: 0,
      created_at: times[i],
      ...(i===all.length-1&&responseMetadata?{response_metadata:responseMetadata}:{}),
      ...(m.clientMessageId?{client_message_id:m.clientMessageId}:{}),
    }));
    // One step (lib/replace-messages): a concurrent client save can't interleave.
    if (await replaceConversationMessages(supabase, conversationId, userId, rows)) return;
    await supabase.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", conversationId);
  } catch {
    /* best-effort */
  }
}

export async function POST(req: Request) {
  const attemptStartedAt=Date.now();
  // DEMO MODE: don't call the Brain or meter — stream a canned grounded answer.
  if (isDemo()) {
    const body = await req.json().catch(() => ({}));
    const demoMessages = Array.isArray(body?.messages) ? body.messages : [];
    const last = [...demoMessages].reverse().find((m: any) => m?.role === "user");
    const attachmentNames = Array.isArray(body?.attachments)
      ? body.attachments
          .map((a: any) => (typeof a?.name === "string" ? a.name : ""))
          .filter(Boolean)
      : [];
    const prior = z.array(chatMessageSchema).max(2000).safeParse(demoMessages);
    const demoConversation = await ownedDemoConversation(body?.conversationId);
    // The optional loopback Brain demo exercises the same resolver as a live
    // report. Regular demo chats still use the standalone sample responses.
    const demoBrain = process.env.LOCAL_BRAIN_REPORT_DEMO_URL;
    let demo: Response | undefined;
    if (process.env.NODE_ENV !== "production" && demoBrain && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(demoBrain)
      && prior.success && !attachmentNames.length) {
      const { messages: fittedMessages, earlierContext } = fitChatContext(prior.data,{assistantMaxChars:BRAIN_CHAT_ASSISTANT_HISTORY_CHARS});
      const savedConversation = await hasSavedAnswer(await createSupabaseServerClient(), demoConversation, DEMO_USER_ID, fittedMessages, req.signal);
      const upstream = await fetch(`${demoBrain}/api/v1/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: fittedMessages,
          timeZone: timeZoneOrUndefined(body?.timeZone),
          savedConversation,
          earlierContext,
        }),
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]),
        redirect: "error",
      }).catch(() => null);
      if (upstream?.ok && (upstream.headers.get("x-brain-demo-report") === "1" || upstream.headers.get("x-brain-demo-chat") === "1")) demo = upstream;
      else await upstream?.body?.cancel().catch(() => {});
    }
    demo ??= demoChatStreamResponse(last?.content ?? "", attachmentNames);
    // Save the finished answer server-side like the real path does, so a chat
    // that finishes in the background (navigated away, queued turns) is kept.
    if (!demoConversation || !prior.success || !demo.body) return demo;
    const [demoClient, demoText] = withAssistantStreamIdentity(demo.body).tee();
    after(() => captureAndSaveTurn(demoText, demoConversation, prior.data, DEMO_USER_ID,attemptStartedAt));
    return new Response(demoClient, { status: demo.status, headers: demo.headers });
  }

  // 1. Identity + permissions, resolved SERVER-SIDE from the session — BEFORE
  //    the (untrusted) body is even read, so an anonymous caller costs nothing.
  const requestStartedAt = performance.now();
  const profile = await getSessionProfile();
  const authorizationMs = Math.round(performance.now() - requestStartedAt);
  if (!profile) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Capability gate (lib/access): the user's resolved capability set decides
  // what this turn may use. Asking the Brain at all needs "chat.knowledge".
  // The same set is forwarded to the Brain below, which can only NARROW with it.
  const access = accessFromProfile(profile);
  const capabilities = effectiveCapabilities(access);
  if (!capabilities.includes("chat.knowledge")) {
    return Response.json({ error: "Chat with the Brain isn't enabled for your account." }, { status: 403 });
  }

  const limited = rateLimit(`chat:${profile.userId}`, CHAT_LIMIT.limit, CHAT_LIMIT.windowMs);
  if (limited) return limited;

  // Validate + bound the (authenticated-but-untrusted) body before we do any
  // work or touch the Brain. Rejects an unbounded/malformed payload cleanly.
  const body = await req.json().catch(() => ({}));
  const parsed = chatBodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid request", detail: parsed.error.flatten() },
      { status: 400 }
    );
  }
  // Forward only the sanitized turns upstream.
  const safeMessages = parsed.data.messages;
  // Keep the full transcript for persistence and send a smaller model window.
  const { messages: brainMessages, earlierContext } = fitChatContext(safeMessages.map(({role,content,createdAt})=>({role,content,createdAt})),{assistantMaxChars:BRAIN_CHAT_ASSISTANT_HISTORY_CHARS});
  if (brainMessages.length === 0) {
    return Response.json({ error: "Invalid request", detail: "No messages to send." }, { status: 400 });
  }

  // The client requests a tier ("fast"|"recommended"|"max") or a concrete model
  // id; prefer an explicit model, else the tier, else the default tier.
  const requestedSelection: ModelSelection =
    (parsed.data.model && parsed.data.model.trim()) ||
    (parsed.data.tier && parsed.data.tier.trim()) ||
    "";

  // 2. Enforce the user's model/tier permission BEFORE hitting the Brain. The
  //    catalog resolves tier aliases (so an alias can't bypass a model
  //    allowlist) and the workspace settings supply the admin denylist +
  //    pricing overrides; the conversation id is verified as the caller's own
  //    (and its version as of now kept for the server-side save).
  const sb = await createSupabaseServerClient();
  const [catalog, { settings }, owned] = await Promise.all([
    fetchBrainModels(),
    loadWorkspaceSettings(),
    ownedConversation(sb, asUuid(parsed.data.conversationId ?? parsed.data.conversation_id),!parsed.data.attachments?.length&&!!savedAnswerCandidate(brainMessages),req.signal),
  ]);
  const conversationId = owned?.id ?? null;
  const selection: ModelSelection = requestedSelection || settings.defaultModel || "gpt-6.1-sol";
  const retiredReason = retiredModelSelectionReason(selection);
  if (retiredReason) return Response.json({ error: retiredReason, code: "MODEL_RETIRED", model: selection }, { status: 409 });
  const allowed = isSelectionAllowed(
    selection,
    profile.permissions,
    profile.canUseAllModels,
    catalog,
    settings.disabledModels
  );
  if (!allowed) {
    return Response.json(
      { error: `"${selection}" is not permitted for your account.` },
      { status: 403 }
    );
  }

  // The workspace's "Max attachments per message" (admin settings).
  if ((parsed.data.attachments?.length ?? 0) > settings.chat.maxFiles) {
    return Response.json(
      { error: `Too many attachments — up to ${settings.chat.maxFiles} files per message.` },
      { status: 400 }
    );
  }

  // 3. Resolve the work mode against the user's ROLE (restricted personas need
  //    an admin/super_admin; a disallowed request silently downgrades to General
  //    — the persona is enforced here, never trusted from the client alone).
  // Access = the user's resolved capabilities (role defaults + the per-user
  // grants set in the admin Users editor). Modes and data access gate on this.
  const mode = resolveMode(parsed.data.mode, access);

  // 3b. Knowledge partitioning by capability: each "data.<source_type>" the user
  //     holds (members: general company knowledge; the call material only when
  //     granted). Enforced here AND re-narrowed by the Brain.
  const sourceTypes = allowedSourceTypes(access);

  // The "Search in" picker (collections + knowledge scope) needs the
  // "chat.source_scope" capability. Without it both are ignored: the turn
  // searches the default scope ("auto") over every collection the key allows.
  const canScopeSources = capabilities.includes("chat.source_scope");

  // 3b-ii. Source scope: the collections the user narrowed to (optional). Only
  //        ever restricts — the Brain intersects with the key's collection scope.
  const collectionIds =
    canScopeSources && Array.isArray(parsed.data.collectionIds) && parsed.data.collectionIds.length > 0
      ? parsed.data.collectionIds
      : undefined;

  // 3b-iii. "Search in" knowledge scope: which of the Brain's intelligence lanes
  //         to search (collections above stay an ADDITIONAL narrowing filter). A
  //         sensitive scope ("Consultant calls") needs the user to be able to
  //         retrieve its call data (the same source types sent as `sourceTypes`);
  //         otherwise, or for an id the Brain doesn't advertise, it silently
  //         becomes "auto". The Brain re-intersects with the key scope.
  const requestedScope = canScopeSources ? parsed.data.knowledgeScope : undefined;
  const projectId = owned?.projectId;
  const creativeSettings = creativeSettingsSchema.parse(parsed.data.creative ?? {});
  const latestQuery = [...brainMessages].reverse().find(m => m.role === "user")?.content ?? "";
  const layerIds=[...new Set(creativeSettings.promptIds)];
  // All account/model/source gates above are resolved. These independent reads
  // retain owner RLS and are ALL awaited before any Brain generation starts.
  const [availableScopes, executiveMemory, projectContext, savedConversation,layerRead,memory,sourceSessionRead] = await Promise.all([
    // Only an id this app doesn't know yet needs the Brain's (cached) catalogue.
    requestedScope && !isKnownKnowledgeScope(requestedScope) ? fetchBrainKnowledgeScopes() : null,
    isExecutiveMode(mode) && canUseExecutive(access) ? getCeoMemory(profile.userId) : "",
    // Project membership comes from the same RLS-scoped read as the save version.
    projectId && capabilities.includes("app.projects")
      ? loadProjectContext(sb, projectId)
      : null,
    parsed.data.attachments?.length ? false : hasSavedAnswer(sb, owned, profile.userId, brainMessages, req.signal),
    layerIds.length?sb.from("user_prompts").select("id, title, body").eq("user_id",profile.userId).in("id",layerIds):{data:[],error:null},
    isCreativeRequest(latestQuery)?loadDraftMemory(sb,profile.userId,latestQuery,conversationId,creativeSettings.memoryScope):{drafts:[],warning:null},
    // This still supplies only a bearer token. Brain verifies the session and
    // current source permission; a parallel lookup does not authorize access.
    process.env.SOURCE_REPORTS_ENABLED==="true"?sb.auth.getSession().then(session=>({ok:true as const,session}),error=>({ok:false as const,error})):{ok:true as const,session:null},
  ]);
  if(layerRead.error)return Response.json({error:"Could not load instruction layers."},{status:503});
  if(layerRead.data?.length!==layerIds.length)return Response.json({error:"A selected instruction layer is unavailable to your account."},{status:403});
  const knowledgeScope = resolveKnowledgeScope(requestedScope, {
    allowedSourceTypes: sourceTypes,
    sensitiveSourceTypes: SENSITIVE_SOURCE_TYPES,
    available: availableScopes,
  });

  // 3b-iv. Per-message attachments (extracted text). Drop any empty ones; the
  //         Brain caps + frames them as data-only source material for this turn.
  const attachments =
    Array.isArray(parsed.data.attachments) && parsed.data.attachments.length > 0
      ? parsed.data.attachments.filter((a) => a.text.trim())
      : undefined;

  // 3c. Executive mode: inject the user's OWN private memory as trusted
  //     directives — only when they may use Executive mode (super_admin or the
  //     "executive" feature). Never reaches anyone else.
  let directives: string | undefined = responsePolicy(mode);
  if (executiveMemory.trim()) directives += "\n\n" + executiveMemory;

  // 3c-ii. Project context: if this conversation belongs to a project, fold in
  //        its instructions (as trusted directives) and its files (as data-only
  //        attachments) — Claude Projects' shared knowledge. Only for users
  //        holding "app.projects". Best-effort: a project lookup never breaks
  //        the chat.
  if (projectContext?.instructions) {
    const block = `Project "${projectContext.name}" instructions:\n${projectContext.instructions}`;
    directives = directives ? directives + "\n\n" + block : block;
  }
  const projectFiles = projectContext?.files ?? [];

  const warnings: string[] = [];
  const layers: {title:string;body:string}[]=layerIds.map(id=>layerRead.data!.find(p=>p.id===id)!);
  try { directives = composePromptLayers(directives, layers, creativeSettings.messageInstructions); }
  catch (e) { return Response.json({ error: e instanceof Error ? e.message : "Instruction layers are too large." }, { status: 413 }); }
  if (memory.warning) warnings.push(memory.warning);
  const creativeContext = { ...creativeSettings, layerNames: [...layers.map(p => p.title), ...(creativeSettings.messageInstructions ? ["Per-message"] : [])], drafts: memory.drafts, priorSourceIds: "priorSourceIds" in memory ? memory.priorSourceIds : [], warnings };

  // Fit the attachments to the Brain's contract (count + per-turn characters):
  // the user's own files first, all project files folded into one entry that
  // fills the remaining slot. A turn the Brain would reject anyway (its 400 /
  // 413) is answered here with a message the user can act on.
  const fitted = fitAttachmentsForBrain(
    attachments ?? [],
    projectFiles,
    attachmentCharBudget(brainMessages, directives, BRAIN_TURN_CHARS - JSON.stringify(creativeContext).length
      - (earlierContext?.excerpts?.length
        ? JSON.stringify(earlierContext.excerpts).replace(/[<>]/g, "\\u003c").length + 320 : 0))
  );
  if (fitted.tooLarge) {
    return Response.json(
      { error: "Attachments are too large for one message — attach fewer or smaller files." },
      { status: 413 }
    );
  }
  const combinedAttachments = fitted.attachments;

  // Governance: audit the request (best-effort; never blocks).
  void audit(profile.userId, "chat", {
    mode,
    model: String(selection),
    sensitiveAccess: sourceTypes === undefined, // true = call_score was in scope
    knowledgeScope,
    attachments: attachments?.length ?? 0,
    conversationId,
  });

  // 4. Call the Brain (scoped key stays server-side inside brainChat).
  const startedAt = Date.now();
  const scope =
    sourceTypes || collectionIds || knowledgeScope !== DEFAULT_KNOWLEDGE_SCOPE
      ? {
          ...(sourceTypes ? { sourceTypes } : {}),
          ...(collectionIds ? { collectionIds } : {}),
          ...(knowledgeScope !== DEFAULT_KNOWLEDGE_SCOPE ? { knowledgeScope } : {}),
        }
      : undefined;
  // The modes this user may use: constrains the Brain's Auto detection so a
  // restricted expert (executive, decision memo) is never auto-selected for a
  // user who cannot pick it. The capability set lets the Brain skip what the
  // user may not see (call reviews, performance numbers, learning detection,
  // source conflicts); it can only narrow the key's scope, never widen it.
  const abort = new AbortController();
  const requestSignal = AbortSignal.any([req.signal, abort.signal]);
  let upstream: Response;
  let upstreamStartedAt: number;
  try {
    if(!sourceSessionRead.ok)throw sourceSessionRead.error;
    const sourceSession=sourceSessionRead.session;
    // Used only as a bearer token: Brain validates it with the issuing Auth
    // server and checks live Payroll permissions before any source read.
    upstreamStartedAt = performance.now();
    upstream = await brainChat(
    brainMessages,
    selection,
    mode,
    scope,
    directives,
    parsed.data.outputType,
    combinedAttachments.length ? combinedAttachments : undefined,
    allowedModes(access),
    capabilities,
    parsed.data.timeZone,
    creativeContext,
    requestSignal,
    sourceSession?.data.session?.access_token,
    parsed.data.refreshSource,
    profile.team?.name,
    combinedAttachments.length === 1 && !attachments?.length && projectFiles.length > 0,
    savedConversation,
    earlierContext,
    parsed.data.callSelectionToken,
    savedConversation ? owned?.latestSavedMessage?.payrollEdit : undefined,
    owned?.id,
    creditFallbackModels(catalog, profile.permissions, profile.canUseAllModels, settings.disabledModels)
    );
  } catch (error) {
    if (requestSignal.aborted) return new Response(null, { status: 499 });
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return Response.json({ error: timedOut
      ? "The answer took too long. Please retry with a narrower request."
      : "The Brain is temporarily unavailable. Please try again." }, { status: timedOut ? 504 : 502 });
  }

  const upstreamHeadersAt = performance.now();
  if (!upstream.ok || !upstream.body) {
    // Log the upstream body server-side only; the browser gets a generic,
    // status-appropriate message (never the Brain's internal detail).
    const detail = await upstream.text().catch(() => "");
    console.error(`[chat] Brain request failed (${upstream.status}):`, detail.slice(0, 2_000));
    return Response.json(
      { error: safeBrainChatError(upstream.status), status: upstream.status },
      { status: upstream.status || 502 }
    );
  }

  // 4. TEE the upstream stream: `clientStream` is returned to the browser
  //    UNCHANGED (so useChat parses it normally and time-to-first-token is not
  //    delayed by metering); `meterStream` is a fully independent copy we drain
  //    server-side to read the finish-part token usage. Reading one branch never
  //    blocks the other, so the client is never held up.
  const [clientStream, forServer] = withAssistantStreamIdentity(upstream.body).tee();
  const [meterStream, textStream] = forServer.tee();

  const { model: resolvedModel, provider } = brainModelHeaders(upstream);
  const ctx: UsageContext = {
    userId: profile.userId,
    teamId: profile.team?.id ?? null,
    conversationId,
    provider,
    model: resolvedModel,
    tier: String(selection),
    startedAt,
    pricingOverrides: settings.pricingOverrides,
  };

  // Write exactly one usage_events row after the response has streamed out.
  // `after()` keeps the function alive for this best-effort work without
  // delaying the response; meterStreamAndRecord never throws.
  after(() => meterStreamAndRecord(meterStream, ctx));
  // Persist the completed answer server-side so it survives client navigation.
  if (owned && parsed.data.persistTurn !== false) after(() => captureAndSaveTurn(textStream, owned, safeMessages, profile.userId,attemptStartedAt));
  else after(() => { void textStream.cancel().catch(() => {}); });

  // Pass the Brain's data-stream response straight through to the client.
  const serverTiming = `chat-auth;dur=${authorizationMs}, chat-setup;dur=${Math.round(upstreamStartedAt - requestStartedAt)}, brain-headers;dur=${Math.round(upstreamHeadersAt - upstreamStartedAt)}`;
  return new Response(cancellableBody(clientStream, abort), {
    status: 200,
    headers: {
      "content-type":
        upstream.headers.get("content-type") ?? "text/plain; charset=utf-8",
      "x-vercel-ai-data-stream": upstream.headers.get("x-vercel-ai-data-stream") ?? "v1",
      "server-timing": serverTiming,
      "cache-control": "private, no-store, no-transform",
      "x-accel-buffering": "no",
      ...(upstream.headers.get(DEFERRED_LEARNING_HEADER) === "1" ? { [DEFERRED_LEARNING_HEADER]: "1" } : {}),
      ...(resolvedModel ? { "x-model": resolvedModel } : {}),
      ...(provider ? { "x-provider": provider } : {}),
    },
  });
}
