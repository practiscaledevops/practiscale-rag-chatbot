import {isHistoricalAudit,isCallResearchJob} from '@/lib/historical-audit';
import {createSupabaseServerClient} from '@/lib/supabase-server';
// POST /api/jobs — start a deep-audit background job (proxies to the Brain with
// the scoped key). The chat screen then shows its live progress. Auth'd to the
// signed-in user holding the "jobs.deep_audit" capability (else 403); demo
// returns a fake running job so the card is visible.
//
// Body: { query: string, history?: { role, content }[], timeZone?: string }.
// `history` is the recent conversation (bounded below) so the Brain can resolve
// a follow-up like "audit those calls"; it is forwarded as data, never as
// instructions. `timeZone` is the requester's IANA zone (lib/timezone
// effectiveTimeZone): the Brain resolves "today" / "last week" in it and keeps
// it on the job. An unusable zone is dropped (the Brain's business zone applies).

import { z } from "zod";
import { getSessionProfile } from "@/lib/admin";
import { accessFromProfile, hasCapability } from "@/lib/access";
import { brainStartAudit, brainHistoricalAudit, BrainRequestError } from "@/lib/brain";
import { rateLimit } from "@/lib/ratelimit";
import { isDemo } from "@/lib/demo/mode";
import { isoOrUndefined } from "@/lib/message-times";
import { timeZoneOrUndefined } from "@/lib/timezone";

export const runtime = "nodejs";
export const preferredRegion = ["sin1"];
export const maxDuration = 120;

/** Most recent turns a caller may send along with the audit request. */
const MAX_HISTORY = 12;
/** Longest single history turn (characters). */
const MAX_HISTORY_CHARS = 4000;

// Authenticated-but-untrusted body: bounded so a client can't forward an
// unbounded payload to the Brain on the scoped key. Unknown fields are stripped.
const jobBodySchema = z.object({
  action:z.enum(['preview','start']).default('preview'),
  maxBudgetUsd:z.number().positive().max(1000).optional(),
  budgetMode:z.enum(['automatic']).optional(),
  requestId:z.string().uuid().optional(),
  conversationId:z.string().uuid().optional(),
  originTurnId:z.string().min(1).max(128).optional(),
  query: z.string().trim().min(1).max(24000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        content: z.string().max(MAX_HISTORY_CHARS),
        createdAt: z.unknown().optional().transform(isoOrUndefined),
      })
    )
    .max(MAX_HISTORY)
    .optional(),
  // A valid IANA zone (canonical casing), else undefined: never a 400.
  timeZone: z.unknown().optional().transform(timeZoneOrUndefined),
});

export async function POST(req: Request) {
  if (isDemo()) {
    const body = (await req.json().catch(() => ({}))) as { query?: string };
    return Response.json(
      { job: { id: "demo-job", title: `Deep audit — ${body.query ?? "calls"}`, status: "running", total_tasks: 4 } },
      { status: 201 }
    );
  }
  const profile = await getSessionProfile();
  if (!profile) return Response.json({ error: "Unauthorized" }, { status: 401 });
  // A deep audit reads every matching call transcript: it needs the
  // "jobs.deep_audit" capability (sensitive; off for members unless granted).
  if (!hasCapability(accessFromProfile(profile), "jobs.deep_audit")) {
    return Response.json({ error: "Deep audits aren't enabled for your account." }, { status: 403 });
  }
  const limited = rateLimit(`jobs:${profile.userId}`, 10, 60_000);
  if (limited) return limited;

  const raw = (await req.json().catch(() => ({}))) as { query?: unknown };
  if (typeof raw?.query !== "string" || !raw.query.trim()) {
    return Response.json({ error: "Provide a query." }, { status: 400 });
  }
  const parsed = jobBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      {
        error: `Invalid request: the query must be under 24,000 characters and history at most ${MAX_HISTORY} messages of up to ${MAX_HISTORY_CHARS.toLocaleString("en-US")} characters each.`,
      },
      { status: 400 }
    );
  }
  // Drop empty turns; forward only { role, content }.
  const nonEmpty = (parsed.data.history ?? []).filter((m) => m.content.trim());
  const history = nonEmpty.length ? nonEmpty : undefined;
  const { query, timeZone } = parsed.data;

  try {
    // Every job can read call transcripts. Authenticate before routing so a
    // future parser difference cannot silently drop the current user token.
    if(!hasCapability(accessFromProfile(profile),'data.transcript'))return Response.json({error:'Transcript access is required for historical analysis.'},{status:403});
    const sb=await createSupabaseServerClient();const session=await sb.auth.getSession();const token=session.data.session?.access_token;
    if(!token)return Response.json({error:'Sign in again to authorize historical records.'},{status:401});
    if(parsed.data.conversationId){
      const owned=await sb.from('conversations').select('id').eq('id',parsed.data.conversationId).eq('user_id',profile.userId).maybeSingle();
      if(owned.error||!owned.data)return Response.json({error:'This chat is unavailable or belongs to another account.'},{status:403});
    }
    const explicitProtocol=Object.prototype.hasOwnProperty.call(raw,'action')||parsed.data.requestId!==undefined;
    if(explicitProtocol||isHistoricalAudit(query)||isCallResearchJob(query)){
      return Response.json(await brainHistoricalAudit(query,{action:parsed.data.action,maxBudgetUsd:parsed.data.maxBudgetUsd,budgetMode:parsed.data.budgetMode,requestId:parsed.data.requestId,conversationId:parsed.data.conversationId,originTurnId:parsed.data.originTurnId,history},token,timeZone));
    }
    const job = await brainStartAudit(query, history, timeZone, token);
    return Response.json({ job }, { status: 201 });
  } catch (e) {
    if (e instanceof BrainRequestError) {
      return Response.json({ error: e.message }, { status: e.status >= 500 ? 502 : e.status });
    }
    return Response.json({ error: "Could not start the audit." }, { status: 502 });
  }
}
