import { getSessionProfile } from '@/lib/admin';
import { accessFromProfile, hasCapability } from '@/lib/access';
import { createSupabaseServerClient } from '@/lib/supabase-server';
import { brainCancelJob, BrainRequestError } from '@/lib/brain';

export const runtime = 'nodejs';
export const preferredRegion = ['sin1'];
export async function POST(req: Request, ctx: {params: Promise<{id: string}>}) {
  const profile = await getSessionProfile();
  if (!profile) return Response.json({error:'Unauthorized'}, {status:401});
  const access = accessFromProfile(profile);
  if (!hasCapability(access, 'jobs.deep_audit') || !hasCapability(access, 'data.transcript')) return Response.json({error:'Analysis access is required.'}, {status:403});
  try {
    const client = await createSupabaseServerClient();
    const session = await client.auth.getSession();
    const token = session.data.session?.access_token;
    if (!token) return Response.json({error:'Sign in again to stop this analysis.'}, {status:401});
    return Response.json(await brainCancelJob((await ctx.params).id, token, req.signal));
  } catch (error) {
    return Response.json({error:error instanceof BrainRequestError ? error.message : 'Stop could not be confirmed. Check saved progress before retrying.'}, {status:error instanceof BrainRequestError ? error.status : 502});
  }
}
