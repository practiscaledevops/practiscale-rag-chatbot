import {timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {createSupabaseServiceClient} from '@/lib/supabase-server';

export const runtime='nodejs';
export const preferredRegion=['sin1'];
export const maxDuration=15;

const identity=z.union([z.object({userId:z.string().uuid()}).strict(),z.object({email:z.string().email().max(320)}).strict()]);
const profile=z.object({id:z.string().uuid(),role:z.enum(['user','admin','super_admin']),is_active:z.boolean()});

/** Narrow server-to-server check for saved jobs. Never returns profile data or
 * grants an identity/role supplied by the caller. No browser session bypass. */
export async function POST(request:Request){
 const secret=process.env.WORKER_ACCESS_BRIDGE_KEY;
 if(!secret||secret.length<32)return Response.json({error:'Worker access unavailable'},{status:503});
 const supplied=Buffer.from(request.headers.get('authorization')??''),expected=Buffer.from('Bearer '+secret);
 if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected))return Response.json({error:'Unauthorized'},{status:401});
 const text=await request.text().catch(()=> '');
 if(text.length>1024)return Response.json({error:'Invalid worker identity'},{status:400});
 let value:unknown;try{value=JSON.parse(text);}catch{return Response.json({error:'Invalid worker identity'},{status:400});}
 const parsed=identity.safeParse(value);if(!parsed.success)return Response.json({error:'Invalid worker identity'},{status:400});
 try{
  let query=createSupabaseServiceClient().from('profiles').select('id,role,is_active');
  if('userId' in parsed.data)query=query.eq('id',parsed.data.userId);
  else query=query.ilike('email',parsed.data.email.trim().replace(/[\\%_]/g,'\\$&'));
  const result=await query.limit(2).abortSignal(AbortSignal.any([request.signal,AbortSignal.timeout(8000)]));
  if(result.error)return Response.json({error:'Worker access unavailable'},{status:503});
  const rows=z.array(profile).length(1).safeParse(result.data);
  if(!rows.success||!rows.data[0].is_active||!['admin','super_admin'].includes(rows.data[0].role))return Response.json({error:'Worker access denied'},{status:403});
  if('userId' in parsed.data&&rows.data[0].id!==parsed.data.userId)return Response.json({error:'Worker access denied'},{status:403});
  return Response.json({userId:rows.data[0].id,active:true},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Worker access unavailable'},{status:503});}
}
