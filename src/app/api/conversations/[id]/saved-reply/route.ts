import {getUser} from '@/lib/auth';
import {createSupabaseServerClient} from '@/lib/supabase-server';
import {z} from 'zod';
export const runtime='nodejs';export const dynamic='force-dynamic';
/** Read only the owned conversation's tail. Session RLS remains in force; no
 * Brain/model request, new grant, service-role client or persistence mutation. */
export async function GET(_req:Request,context:{params:Promise<{id:string}>}){
 const user=await getUser();if(!user)return Response.json({error:'Unauthorized'},{status:401});
 const {id}=await context.params;if(!z.string().uuid().safeParse(id).success)return Response.json({error:'Not found'},{status:404});
 const db=await createSupabaseServerClient(),signal=AbortSignal.timeout(7000);
 const owner=await db.from('conversations').select('id').eq('id',id).eq('user_id',user.id).abortSignal(signal).maybeSingle();
 if(owner.error)return Response.json({error:'Saved reply unavailable'},{status:503});
 if(!owner.data)return Response.json({error:'Not found'},{status:404});
 const result=await db.from('messages').select('id,role,content,created_at').eq('conversation_id',id).order('created_at',{ascending:false}).limit(3).abortSignal(signal);
 if(result.error)return Response.json({error:'Saved reply unavailable'},{status:503});
 return Response.json({conversationId:id,messages:(result.data??[]).reverse().map(row=>({id:row.id,role:row.role,content:row.content??'',createdAt:row.created_at}))},{headers:{'Cache-Control':'no-store'}});
}
