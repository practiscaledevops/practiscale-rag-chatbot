-- REVIEW DRAFT ONLY. Verified target: oxhreridrxovaamsnnud.
-- Nullable display provenance; no new RLS policy/grant or RPC signature.
alter table public.messages add column if not exists response_metadata jsonb;
alter table public.messages add constraint messages_response_metadata_bounded
  check (response_metadata is null or (
    role = 'assistant' and jsonb_typeof(response_metadata) = 'object'
    and response_metadata ? 'version' and response_metadata->'version' = '1'::jsonb
    and octet_length(response_metadata::text) <= 16384
  ));

create or replace function public.replace_conversation_messages(p_conversation_id uuid, p_rows jsonb)
returns void language plpgsql security invoker set search_path = '' set lock_timeout = '5s' set statement_timeout = '15s' as $function$
declare v_previous jsonb; v_patch jsonb; v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_conversation_id::text, 0));
  if not exists(select 1 from public.conversations where id=p_conversation_id and user_id=auth.uid()) then
    raise exception 'Conversation not owned' using errcode='42501';
  end if;
  -- Metadata attachment participates in the SAME lock as array replacement.
  if jsonb_typeof(p_rows)='object' then
    if (select count(*) from jsonb_object_keys(p_rows))<>1 or not (p_rows ? 'response_metadata_patch') then
      raise exception 'Invalid metadata patch' using errcode='22023';
    end if;
    v_patch:=p_rows->'response_metadata_patch';
    if jsonb_typeof(v_patch) is distinct from 'object' or jsonb_typeof(v_patch->'content') is distinct from 'string'
       or jsonb_typeof(v_patch->'created_at') is distinct from 'string'
       or jsonb_typeof(v_patch->'response_metadata') is distinct from 'object'
       or jsonb_typeof(v_patch->'response_metadata'->'assistantMessageId') is distinct from 'string' then
      raise exception 'Invalid metadata patch' using errcode='22023';
    end if;
    select count(*) into v_count from public.messages
      where conversation_id=p_conversation_id and user_id=auth.uid() and role='assistant'
      and content=v_patch->>'content' and created_at=(v_patch->>'created_at')::timestamptz
      and response_metadata->>'assistantMessageId'=v_patch->'response_metadata'->>'assistantMessageId';
    if v_count=1 then
      select count(*) into v_count from public.messages where conversation_id=p_conversation_id and user_id=auth.uid()
        and response_metadata->>'assistantMessageId'=v_patch->'response_metadata'->>'assistantMessageId';
    end if;
    if v_count=1 then
      update public.messages set response_metadata=v_patch->'response_metadata'
        where conversation_id=p_conversation_id and user_id=auth.uid() and role='assistant'
        and content=v_patch->>'content' and created_at=(v_patch->>'created_at')::timestamptz
        and response_metadata->>'assistantMessageId'=v_patch->'response_metadata'->>'assistantMessageId';
    end if;
    return;
  end if;
  -- RLS remains in force. Only unambiguous old assistant identities survive
  -- a legacy caller omitting the optional field. IDs are intentionally unstable.
  select coalesce(jsonb_agg(jsonb_build_object('role',p.role,'content',p.content,'created_at',p.created_at,'response_metadata',p.response_metadata)),'[]'::jsonb)
  into v_previous from (
    select role,content,created_at,(jsonb_agg(response_metadata)->0) response_metadata
    from public.messages where conversation_id=p_conversation_id
    group by role,content,created_at
    having count(*)=1 and count(response_metadata)=1 and role='assistant'
  ) p;
  delete from public.messages where conversation_id = p_conversation_id;
  insert into public.messages
    (conversation_id,user_id,role,content,citations,input_tokens,output_tokens,created_at,response_metadata)
  select p_conversation_id,auth.uid(),r.role,coalesce(r.content,''),coalesce(r.citations,'[]'::jsonb),
    coalesce(r.input_tokens,0),coalesce(r.output_tokens,0),coalesce(r.created_at,now()),
    case when r.role <> 'assistant' then null
      when item ? 'response_metadata' then nullif(item->'response_metadata','null'::jsonb)
      when r.client_message_id is not null and r.stable_count=1 then coalesce((
        select case when count(*)=1 then jsonb_agg(old.response_metadata)->0 else null end
        from jsonb_to_recordset(v_previous)
          as old(role text,content text,created_at timestamptz,response_metadata jsonb)
        where old.role=r.role and old.content=coalesce(r.content,'')
          and old.response_metadata->>'assistantMessageId'=r.client_message_id
          and (select count(*) from jsonb_to_recordset(v_previous) as ids(response_metadata jsonb)
            where ids.response_metadata->>'assistantMessageId'=r.client_message_id)=1
      ),jsonb_build_object('version',1,'assistantMessageId',r.client_message_id))
      when r.client_message_id is not null then null
      when r.created_at is not null and r.identity_count=1 then (
        select old.response_metadata from jsonb_to_recordset(v_previous)
          as old(role text,content text,created_at timestamptz,response_metadata jsonb)
        where old.role=r.role and old.content=coalesce(r.content,'') and old.created_at=r.created_at
      ) else null end
  from (
    select item,parsed.*,count(*) over(partition by parsed.role,coalesce(parsed.content,''),parsed.created_at) identity_count,
      count(*) over(partition by parsed.role,parsed.client_message_id) stable_count
    from jsonb_array_elements(coalesce(p_rows,'[]'::jsonb)) with ordinality as incoming(item,position)
    cross join lateral jsonb_to_record(item)
      as parsed(role text,content text,citations jsonb,input_tokens int,output_tokens int,created_at timestamptz,client_message_id text)
    order by position
  ) r;
end;
$function$;
-- CREATE OR REPLACE retains the existing verified ACL:
-- postgres/authenticated/service_role execute; no anon/PUBLIC, no extra grant.
