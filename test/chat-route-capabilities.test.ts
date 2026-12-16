import { afterEach,beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/chat capability enforcement: "chat.knowledge" to chat at all,
// "chat.source_scope" for collections + the Search-in scope, "app.projects" for
// project context, and the resolved capability set forwarded to the Brain
// (narrow-only). Session, Brain, Supabase and settings are mocked.

const CONVERSATION_ID = "22222222-2222-4222-8222-222222222222";
const COLLECTION_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const STANDALONE_ID = "55555555-5555-4555-8555-555555555555";

const m = vi.hoisted(() => ({
  getSessionProfile: vi.fn(),
  brainChat: vi.fn(),
  fetchBrainKnowledgeScopes: vi.fn(),
  loadProjectContext: vi.fn(),
  readSavedAnswer: vi.fn(),
  getCeoMemory: vi.fn(),
  loadDraftMemory:vi.fn(),layerRead:vi.fn(),getSession:vi.fn(),
  embeddedLatest:undefined as unknown,embeddedError:null as {code:string}|null,ownershipReads:[] as string[],
}));

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/admin", () => ({ getSessionProfile: m.getSessionProfile }));
vi.mock("@/lib/brain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/brain")>()),
  brainChat: m.brainChat,
  fetchBrainKnowledgeScopes: m.fetchBrainKnowledgeScopes,
}));
vi.mock("@/lib/supabase-server", () => ({
  // ownedConversationId: from("conversations").select("id").eq("id", …).maybeSingle()
  createSupabaseServerClient: async () => {
    const builder = {
      select: (columns:string) => {builder.columns=columns;return builder;},
      eq: (_col: string, value: unknown) => {
        builder.id = value;
        return builder;
      },
      order:()=>builder,limit:()=>builder,abortSignal:()=>builder,
      maybeSingle: async () => {m.ownershipReads.push(builder.columns);return {
        data: { id: builder.id, project_id: builder.id === CONVERSATION_ID ? PROJECT_ID : null,...(builder.columns.includes('latest_message:')&&m.embeddedLatest!==undefined?{latest_message:m.embeddedLatest}:{}) },
        error: builder.columns.includes('latest_message:')?m.embeddedError:null,
      };},
      id: null as unknown,
      columns:'',
    };
    const saved = {
      select: () => saved, eq: () => saved, order: () => saved, limit: () => saved,
      abortSignal: () => saved, maybeSingle: m.readSavedAnswer,
    };
    const layers={select:()=>layers,eq:()=>layers,in:()=>layers,then:(resolve:(value:unknown)=>unknown,reject:(error:unknown)=>unknown)=>m.layerRead().then(resolve,reject)};
    return { from: (table: string) => table === "messages" ? saved : table==='user_prompts'?layers:builder,auth:{getSession:m.getSession} };
  },
}));
vi.mock("@/lib/project-context", () => ({ loadProjectContext: m.loadProjectContext }));
vi.mock("@/lib/ceo-memory", () => ({ getCeoMemory: m.getCeoMemory }));
vi.mock('@/lib/creative-memory',()=>({loadDraftMemory:m.loadDraftMemory}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/models", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/models")>(), fetchBrainModels: vi.fn(async () => []), isSelectionAllowed: () => true }));
vi.mock("@/lib/settings", async () => {
  const shared = await import("@/lib/attachments-shared");
  return {
    CHAT_LIMIT_BOUNDS: shared.CHAT_LIMIT_BOUNDS,
    loadWorkspaceSettings: vi.fn(async () => ({
      settings: { disabledModels: [], chat: { ...shared.DEFAULT_CHAT_LIMITS, maxFiles: 10 }, pricingOverrides: {} },
      updatedAt: null,
    })),
  };
});
vi.mock("@/lib/usage", () => ({ meterStreamAndRecord: vi.fn(async () => undefined) }));
vi.mock("@/lib/ratelimit", () => ({ rateLimit: () => null }));
vi.mock("@/lib/demo/mode", () => ({ isDemo: () => false }));
vi.mock("@/lib/demo/stream", () => ({ demoChatStreamResponse: vi.fn() }));

import { POST } from "@/app/api/chat/route";

const MEMBER = ["chat.knowledge", "modes.general", "data.document"];

function profile(capabilities: string[], role = "user") {
  return {
    userId: "u-1",
    email: null,
    displayName: null,
    role,
    isActive: true,
    permissions: {},
    capabilities,
    canUseAllModels: false,
    team: null,
  };
}

function chatRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "How did last week go?" }], ...body }),
  });
}

/** The arguments of the (single) brainChat call, by name. */
function brainCall() {
  expect(m.brainChat).toHaveBeenCalledTimes(1);
  const [messages, selection, mode, scope, directives, outputType, attachments, allowedModes, capabilities] =
    m.brainChat.mock.calls[0];
  return { messages, selection, mode, scope, directives, outputType, attachments, allowedModes, capabilities };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.embeddedLatest=undefined;m.embeddedError=null;m.ownershipReads=[];
  m.brainChat.mockImplementation(
    async () => new Response('0:"ok"\n', { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } })
  );
  m.fetchBrainKnowledgeScopes.mockResolvedValue([]);
  m.getCeoMemory.mockResolvedValue("");
  m.loadDraftMemory.mockResolvedValue({drafts:[],warning:null});m.layerRead.mockResolvedValue({data:[],error:null});m.getSession.mockResolvedValue({data:{session:{access_token:'verified-session-token'}},error:null});
  m.loadProjectContext.mockResolvedValue({
    name: "Launch",
    instructions: "Keep answers short.",
    files: [{ name: "brief.md", text: "Project brief" }],
  });
});
afterEach(()=>vi.unstubAllEnvs());

describe("POST /api/chat capabilities", () => {
  it('verifies an exact owned prior answer in the ownership snapshot without a later serial history read',async()=>{
    m.getSessionProfile.mockResolvedValue(profile(MEMBER));
    const reply={role:'assistant',content:'The first reminder is sent 24 hours before the appointment.',payroll_edit:'sealed'};
    const messages=[{role:'user',content:'How do reminders work?'},reply,{role:'user',content:'Make it shorter.'}];
    for(const latest of [[reply],[{...reply,content:'Changed saved answer.'}],[],[{role:'user',content:reply.content}]]){
      m.embeddedLatest=latest;expect((await POST(chatRequest({messages,conversationId:STANDALONE_ID}))).status).toBe(200);
    }
    expect(m.brainChat.mock.calls.map(call=>call[16])).toEqual([true,false,false,false]);expect(m.readSavedAnswer).not.toHaveBeenCalled();
    expect(m.ownershipReads).toHaveLength(4);expect(m.ownershipReads.every(columns=>columns.includes('latest_message:messages(role,content,payroll_edit:response_metadata->receipt->>payrollEdit)'))).toBe(true);
    expect(m.brainChat.mock.calls.map(call=>call[19])).toEqual(['sealed',undefined,undefined,undefined]);
    expect(m.brainChat.mock.calls[0][20]).toBe(STANDALONE_ID);
  });
  it('keeps the required ownership read on optional snapshot failure and preserves older-schema verification',async()=>{
    m.getSessionProfile.mockResolvedValue(profile(MEMBER));
    const reply={role:'assistant',content:'A source-backed saved answer.'},messages=[{role:'user',content:'Question'},reply,{role:'user',content:'Make it shorter.'}];
    m.embeddedError={code:'FETCH_ERROR'};await POST(chatRequest({messages,conversationId:STANDALONE_ID}));
    expect(m.ownershipReads).toHaveLength(2);expect(m.ownershipReads[1]).toBe('id, updated_at, project_id');expect(m.readSavedAnswer).not.toHaveBeenCalled();expect(m.brainChat.mock.calls[0][16]).toBe(false);
    m.embeddedError={code:'PGRST200'};m.readSavedAnswer.mockResolvedValueOnce({data:reply,error:null});await POST(chatRequest({messages,conversationId:STANDALONE_ID}));
    expect(m.brainChat.mock.calls[1][16]).toBe(true);expect(m.readSavedAnswer).toHaveBeenCalledOnce();
  });
  it('starts independent authorized context reads together but waits for every required result before generation',async()=>{
    vi.stubEnv('SOURCE_REPORTS_ENABLED','true');m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER,'app.projects']));
    let releaseProject!:(value:unknown)=>void,releaseMemory!:(value:unknown)=>void,releaseLayers!:(value:unknown)=>void,releaseSession!:(value:unknown)=>void;
    m.loadProjectContext.mockImplementationOnce(()=>new Promise(resolve=>{releaseProject=resolve;}));
    m.loadDraftMemory.mockImplementationOnce(()=>new Promise(resolve=>{releaseMemory=resolve;}));
    m.layerRead.mockImplementationOnce(()=>new Promise(resolve=>{releaseLayers=resolve;}));
    m.getSession.mockImplementationOnce(()=>new Promise(resolve=>{releaseSession=resolve;}));
    const pending=POST(chatRequest({conversationId:CONVERSATION_ID,messages:[{role:'user',content:'Write a useful script from these company records.'}],creative:{promptIds:[COLLECTION_ID]}}));
    await vi.waitFor(()=>{expect(m.loadProjectContext).toHaveBeenCalledOnce();expect(m.loadDraftMemory).toHaveBeenCalledOnce();expect(m.layerRead).toHaveBeenCalledOnce();expect(m.getSession).toHaveBeenCalledOnce();});
    expect(m.brainChat).not.toHaveBeenCalled();
    releaseProject({name:'Launch',instructions:'Authorized project instruction.',files:[]});releaseLayers({data:[{id:COLLECTION_ID,title:'Owned layer',body:'Authorized owner instruction.'}],error:null});releaseSession({data:{session:{access_token:'verified-session-token'}},error:null});
    await Promise.resolve();expect(m.brainChat).not.toHaveBeenCalled();
    releaseMemory({drafts:[{id:'owned-draft',content:'Previously approved draft.'}],warning:'One saved history read was unavailable.'});
    expect((await pending).status).toBe(200);const call=m.brainChat.mock.calls[0];
    expect(call[4]).toContain('Authorized project instruction.');expect(call[4]).toContain('Authorized owner instruction.');
    expect(call[10]).toMatchObject({drafts:[{id:'owned-draft',content:'Previously approved draft.'}],warnings:['One saved history read was unavailable.']});expect(call[12]).toBe('verified-session-token');
  });
  it('does not prefetch private context/session before verified identity and chat permission',async()=>{
    vi.stubEnv('SOURCE_REPORTS_ENABLED','true');
    for(const denied of [null,profile(['data.document'])]){m.getSessionProfile.mockResolvedValueOnce(denied);expect([401,403]).toContain((await POST(chatRequest({messages:[{role:'user',content:'Write a script.'}],creative:{promptIds:[COLLECTION_ID]}}))).status);}
    expect(m.loadDraftMemory).not.toHaveBeenCalled();expect(m.layerRead).not.toHaveBeenCalled();expect(m.getSession).not.toHaveBeenCalled();expect(m.brainChat).not.toHaveBeenCalled();
  });
  it('keeps a missing owned instruction layer a blocking403 after parallel reads',async()=>{
    vi.stubEnv('SOURCE_REPORTS_ENABLED','true');m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const response=await POST(chatRequest({creative:{promptIds:[COLLECTION_ID]}}));
    expect(response.status).toBe(403);expect(await response.json()).toEqual({error:'A selected instruction layer is unavailable to your account.'});expect(m.brainChat).not.toHaveBeenCalled();
  });
  it('preserves the safe unavailable response when a parallel source session lookup rejects',async()=>{
    vi.stubEnv('SOURCE_REPORTS_ENABLED','true');m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));m.getSession.mockRejectedValueOnce(new Error('private auth transport details'));
    const response=await POST(chatRequest({}));expect(response.status).toBe(502);expect(await response.json()).toEqual({error:'The Brain is temporarily unavailable. Please try again.'});expect(m.brainChat).not.toHaveBeenCalled();
  });
  it("passes the signed-in profile team and ignores team names supplied by the browser", async () => {
    m.getSessionProfile.mockResolvedValue({
      ...profile(MEMBER),
      team: { id: "team-fahad", name: "Team Fahad" },
    });
    const response = await POST(chatRequest({ reportTeam: "Team Mike" }));
    expect(response.status).toBe(200);
    expect(m.brainChat.mock.calls[0][14]).toBe("Team Fahad");
  });

  it("requires a signed-in user", async () => {
    m.getSessionProfile.mockResolvedValueOnce(null);
    const res = await POST(chatRequest({}));
    expect(res.status).toBe(401);
    expect(m.brainChat).not.toHaveBeenCalled();
  });

  it("403s a user without chat.knowledge before calling the Brain", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(["data.document", "chat.source_scope"]));
    const res = await POST(chatRequest({}));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Chat with the Brain isn't enabled for your account." });
    expect(m.brainChat).not.toHaveBeenCalled();
  });

  it("forwards the user's capability set to the Brain", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const res = await POST(chatRequest({}));
    expect(res.status).toBe(200);
    expect(brainCall().capabilities).toEqual(MEMBER);
  });

  it("ignores collections and the Search-in scope without chat.source_scope", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const res = await POST(chatRequest({ collectionIds: [COLLECTION_ID], knowledgeScope: "playbook" }));
    expect(res.status).toBe(200);
    const { scope } = brainCall();
    // Only the role-based source narrowing survives (a member: company knowledge).
    expect(scope).toEqual({ sourceTypes: ["document"] });
    expect(m.fetchBrainKnowledgeScopes).not.toHaveBeenCalled();
  });

  it("an unknown requested scope is not even looked up without chat.source_scope", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    await POST(chatRequest({ knowledgeScope: "future_lane" }));
    expect(m.fetchBrainKnowledgeScopes).not.toHaveBeenCalled();
    expect(brainCall().scope).toEqual({ sourceTypes: ["document"] });
  });

  it("honours collections and the Search-in scope with chat.source_scope", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "chat.source_scope"]));
    const res = await POST(chatRequest({ collectionIds: [COLLECTION_ID], knowledgeScope: "playbook" }));
    expect(res.status).toBe(200);
    expect(brainCall().scope).toEqual({
      sourceTypes: ["document"],
      collectionIds: [COLLECTION_ID],
      knowledgeScope: "playbook",
    });
  });

  it("skips project context without app.projects", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const res = await POST(chatRequest({ conversationId: CONVERSATION_ID }));
    expect(res.status).toBe(200);
    expect(m.loadProjectContext).not.toHaveBeenCalled();
    const { directives, attachments } = brainCall();
    // The standard response policy applies to all chats; private project
    // instructions still require app.projects.
    expect(directives).not.toContain("Keep answers short.");
    expect(attachments).toBeUndefined();
  });

  it("folds in project context with app.projects", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "app.projects"]));
    const res = await POST(chatRequest({ conversationId: CONVERSATION_ID }));
    expect(res.status).toBe(200);
    expect(m.loadProjectContext).toHaveBeenCalledTimes(1);
    expect(m.loadProjectContext).toHaveBeenCalledWith(expect.anything(), PROJECT_ID);
    const { directives, attachments } = brainCall();
    expect(directives).toContain("Keep answers short.");
    expect(attachments).toEqual([{ name: "Project files", text: "## brief.md\nProject brief" }]);
    expect(m.brainChat.mock.calls[0][15]).toBe(true);
  });

  it("skips the project read for a verified standalone conversation", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "app.projects"]));
    const res = await POST(chatRequest({ conversationId: STANDALONE_ID, projectId: PROJECT_ID }));
    expect(res.status).toBe(200);
    expect(m.loadProjectContext).not.toHaveBeenCalled();
    expect(res.headers.get("server-timing")).toMatch(/^chat-auth;dur=\d+, chat-setup;dur=\d+, brain-headers;dur=\d+$/);
  });

  it("marks a follow-up only when the previous answer matches the owned saved row", async () => {
    const messages = [
      { role: "user", content: "How do reminders work?" },
      { role: "assistant", content: "The first reminder is sent 24 hours before the appointment." },
      { role: "user", content: "Make it shorter." },
    ];
    await POST(chatRequest({ messages, savedConversation: true }));
    m.readSavedAnswer.mockResolvedValueOnce({ data: messages[1], error: null });
    await POST(chatRequest({ messages, conversationId: STANDALONE_ID }));
    m.readSavedAnswer.mockResolvedValueOnce({ data: { ...messages[1], content: "Other history." }, error: null });
    await POST(chatRequest({ messages, conversationId: STANDALONE_ID, savedConversation: true }));
    expect(m.brainChat.mock.calls.map(call => call[16])).toEqual([false, true, false]);
  });

  it("400s more attachments than the Brain accepts, before calling it", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, text: `file ${i}` }));
    const res = await POST(chatRequest({ attachments: six }));
    expect(res.status).toBe(400);
    expect(m.brainChat).not.toHaveBeenCalled();
  });

  it("folds many project files into one entry and never sends more than 5 attachments", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "app.projects"]));
    m.loadProjectContext.mockResolvedValueOnce({
      name: "Launch",
      instructions: "",
      files: Array.from({ length: 8 }, (_, i) => ({ name: `p${i}.md`, text: `project ${i}` })),
    });
    const own = Array.from({ length: 3 }, (_, i) => ({ name: `f${i}.txt`, text: `file ${i}` }));
    const res = await POST(chatRequest({ conversationId: CONVERSATION_ID, attachments: own }));
    expect(res.status).toBe(200);
    const { attachments } = brainCall();
    expect(attachments).toHaveLength(4);
    expect(m.brainChat.mock.calls[0][15]).toBe(false);
    // The user's own files first, then ONE project entry.
    expect(attachments.slice(0, 3).map((a: { name: string }) => a.name)).toEqual(["f0.txt", "f1.txt", "f2.txt"]);
    expect(attachments[3].name).toBe("Project files");
    expect(attachments[3].text).toContain("## p7.md\nproject 7");
  });

  it("a full set of 5 attachments leaves no slot for project files", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "app.projects"]));
    const own = Array.from({ length: 5 }, (_, i) => ({ name: `f${i}.txt`, text: `file ${i}` }));
    const res = await POST(chatRequest({ conversationId: CONVERSATION_ID, attachments: own }));
    expect(res.status).toBe(200);
    const { attachments } = brainCall();
    expect(attachments).toHaveLength(5);
    expect(attachments.every((a: { name: string }) => a.name !== "Project files")).toBe(true);
  });

  it("413s attachments too large for one Brain turn, before calling it", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile(MEMBER));
    const big = Array.from({ length: 3 }, (_, i) => ({ name: `f${i}.txt`, text: "x".repeat(40_000) }));
    const res = await POST(chatRequest({ attachments: big }));
    expect(res.status).toBe(413);
    expect(m.brainChat).not.toHaveBeenCalled();
  });

  it("clips project files to the per-turn budget left after the user's own files", async () => {
    m.getSessionProfile.mockResolvedValueOnce(profile([...MEMBER, "app.projects"]));
    m.loadProjectContext.mockResolvedValueOnce({
      name: "Launch",
      instructions: "",
      files: [{ name: "huge.md", text: "p".repeat(60_000) }],
    });
    const own = [
      { name: "a.txt", text: "a".repeat(40_000) },
      { name: "b.txt", text: "b".repeat(40_000) },
    ];
    const res = await POST(chatRequest({ conversationId: CONVERSATION_ID, attachments: own }));
    expect(res.status).toBe(200);
    const { attachments } = brainCall();
    const total = attachments.reduce((n: number, a: { text: string }) => n + a.text.length, 0);
    expect(total).toBeLessThanOrEqual(120_000);
    expect(attachments.at(-1).name).toBe("Project files");
  });

  it("an admin without stored grants gets the role defaults (chat + scoping)", async () => {
    // Empty resolved list → accessFromProfile falls back to role + stored permissions.
    m.getSessionProfile.mockResolvedValueOnce(profile([], "admin"));
    const res = await POST(chatRequest({ collectionIds: [COLLECTION_ID] }));
    expect(res.status).toBe(200);
    const { scope, capabilities } = brainCall();
    expect(scope).toEqual({ collectionIds: [COLLECTION_ID] });
    expect(capabilities).toContain("chat.knowledge");
    expect(capabilities).toContain("chat.source_scope");
  });
});
