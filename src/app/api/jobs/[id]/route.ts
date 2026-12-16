import {jsonStreamResponse} from '@/lib/json-stream';
import {createSupabaseServerClient} from '@/lib/supabase-server';
// GET /api/jobs/[id] — a job's live progress (proxies to the Brain). Polled by
// the on-chat progress card. Demo returns a synthetic run that advances.
// A deep audit's result carries per-call findings from transcripts, so reading
// one needs the "jobs.deep_audit" capability (sensitive; off for members).

import { getSessionProfile } from "@/lib/admin";
import { accessFromProfile, hasCapability } from "@/lib/access";
import { brainJobProgress, brainAuditDownload, BrainRequestError } from "@/lib/brain";
import { isDemo } from "@/lib/demo/mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  if (isDemo()) {
    // Advance ~1 task every 3s so the demo card visibly progresses, then finishes.
    const elapsed = Math.floor(Date.now() / 3000) % 6;
    const done = Math.min(4, elapsed);
    const status = done >= 4 ? "completed" : "running";
    return Response.json({
      job: {
        id,
        title: "Deep audit — demo",
        status,
        total_tasks: 4,
        completed_tasks: done,
        failed_tasks: 0,
        result: status === "completed" ? { totalCalls: 32, consultants: [{ name: "James Ephrim", calls: 12, avgScore: 21 }] } : null,
        finished_at: status === "completed" ? new Date().toISOString() : null,
      },
      tasks: Array.from({ length: 4 }, (_, i) => ({ idx: i, label: `Batch ${i + 1}: 8 calls`, status: i < done ? "completed" : i === done ? "running" : "queued" })),
    });
  }

  const profile = await getSessionProfile();
  if (!profile) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasCapability(accessFromProfile(profile), "jobs.deep_audit")) {
    return Response.json({ error: "Deep audits aren't enabled for your account." }, { status: 403 });
  }
  if (!hasCapability(accessFromProfile(profile), "data.transcript")) {
    return Response.json({ error: "Transcript access is required for audit findings." }, { status: 403 });
  }
  try {
    const sb=await createSupabaseServerClient();const session=await sb.auth.getSession();const token=session.data.session?.access_token;
    if(!token)return Response.json({error:'Sign in again to read saved analysis.'},{status:401});
    if(new URL(req.url).searchParams.get('download')==='json'){
     if(!token)return Response.json({error:'Sign in again.'},{status:401});
     const download=await brainAuditDownload(id,token);if(!download.ok)return Response.json({error:'Download unavailable or access denied'},{status:download.status});
     return new Response(download.body,{headers:{'Content-Type':'application/x-ndjson','Content-Disposition':'attachment; filename="historical-sales-analysis.ndjson"','Cache-Control':'no-store'}});
    }
    const params=new URL(req.url).searchParams;
    return jsonStreamResponse(await brainJobProgress(id,token,{view:params.get('view')==='report'?'report':undefined,scriptsSeen:params.get('scriptsSeen'),signal:req.signal}));
  } catch (e) {
    if (e instanceof BrainRequestError) {
      return Response.json({ error: e.message }, { status: e.status >= 500 ? 502 : e.status });
    }
    return Response.json({ error: "Could not read job progress." }, { status: 502 });
  }
}
