import { notFound } from "next/navigation";
import type { Message } from "@ai-sdk/react";
import type { ModelTier } from "@/lib/brain";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ChatView } from "../../_components/ChatView";
import {metadataForAnswer,readMessagesWithMetadata} from '@/lib/response-metadata-server';
import {compactOriginalResearchAnswer} from '@/lib/saved-research-answer';

/**
 * An existing conversation, loaded server-side. Both queries run through the
 * session-bound Supabase client, so row-level security scopes them to the
 * signed-in user — a missing or someone-else's conversation resolves to 404.
 */
export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();

  // Both queries key off the same `id` and don't depend on each other, so fetch
  // them together. RLS scopes both to the caller; a missing/foreign conversation
  // resolves to 404 (the parallel messages read just comes back empty).
  const [{ data: convo }, { data: rows }] = await Promise.all([
    supabase
      .from("conversations")
      .select("id, title, model_tier")
      .eq("id", id)
      .maybeSingle(),
    readMessagesWithMetadata(supabase,id),
  ]);
  if (!convo) notFound();

  const loaded=(rows??[]).map(r=>{const content=r.role==='assistant'?compactOriginalResearchAnswer(r.content??''):(r.content??'');return {...r,content,metadata:r.role==='assistant'&&content===r.content?metadataForAnswer(r.response_metadata,content):undefined};});
  const logicalIds=loaded.map(row=>row.metadata?.assistantMessageId).filter(Boolean);
  const initialMessages: Message[] = loaded.map((r) => ({
    id: r.metadata?.assistantMessageId&&logicalIds.filter(id=>id===r.metadata?.assistantMessageId).length===1?r.metadata.assistantMessageId:r.id,
    role: r.role as Message["role"],
    content:r.content,
    responseMetadata:r.metadata,
    // Shown as the bubble timestamp (formatted client-side in the viewer's zone).
    createdAt: r.created_at ? new Date(r.created_at as string) : undefined,
  }));

  return (
    <ChatView
      conversationId={convo.id as string}
      title={(convo.title as string | null) ?? null}
      initialTier={convo.model_tier as ModelTier}
      initialMessages={initialMessages}
    />
  );
}
