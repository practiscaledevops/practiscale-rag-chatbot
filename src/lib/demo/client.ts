// A minimal fake of the Supabase client for the chatbot, backed by the in-memory
// demo store. Implements the query-builder surface the app uses (from/select/eq/
// in/order[multi]/limit/insert/update/delete/single/maybeSingle) plus auth.
// Returned as `any` so it drops in wherever a SupabaseClient is expected.

import { demoStore, DEMO_USER } from "./fixtures";

type Row = Record<string, any>;
type Filter = { col: string; op: "eq" | "neq" | "in" | "is" | "gt" | "gte" | "lt" | "lte"; val: any };

// UUID-shaped so PATCH/DELETE routes (which validate z.string().uuid()) accept
// demo-created rows, matching production ids exactly.
const genId = () => crypto.randomUUID();

class Query implements PromiseLike<{ data: any; error: any; count?: number }> {
  private filters: Filter[] = [];
  private _orders: { col: string; asc: boolean }[] = [];
  private _limit?: number;
  private _op: "select" | "insert" | "update" | "delete" = "select";
  private _payload: any;

  constructor(private table: string) {}

  private rows(): Row[] {
    const store = demoStore();
    return (store[this.table] ||= []);
  }

  select(_cols?: string, _opts?: { count?: string; head?: boolean }) { return this; }
  insert(rows: Row | Row[]) { this._op = "insert"; this._payload = Array.isArray(rows) ? rows : [rows]; return this; }
  update(obj: Row) { this._op = "update"; this._payload = obj; return this; }
  delete() { this._op = "delete"; return this; }
  eq(col: string, val: any) { this.filters.push({ col, op: "eq", val }); return this; }
  in(col: string, val: any[]) { this.filters.push({ col, op: "in", val }); return this; }
  is(col: string, val: any) { this.filters.push({ col, op: "is", val }); return this; }
  neq(col: string, val: any) { this.filters.push({ col, op: "neq", val }); return this; }
  gt(col: string, val: any) { this.filters.push({ col, op: "gt", val }); return this; }
  gte(col: string, val: any) { this.filters.push({ col, op: "gte", val }); return this; }
  lt(col: string, val: any) { this.filters.push({ col, op: "lt", val }); return this; }
  lte(col: string, val: any) { this.filters.push({ col, op: "lte", val }); return this; }
  match(obj: Row) { for (const k of Object.keys(obj)) this.filters.push({ col: k, op: "eq", val: obj[k] }); return this; }
  order(col: string, opts?: { ascending?: boolean }) { this._orders.push({ col, asc: opts?.ascending !== false }); return this; }
  limit(n: number) { this._limit = n; return this; }

  private matches(r: Row): boolean {
    return this.filters.every((f) => {
      const v = r[f.col];
      if (f.op === "eq") return v === f.val;
      if (f.op === "in") return Array.isArray(f.val) && f.val.includes(v);
      if (f.op === "is") return v === f.val || (f.val === null && (v === null || v === undefined));
      if (f.op === "neq") return v !== f.val;
      // Range filters compare like Postgres would for numbers / ISO timestamps.
      if (v === null || v === undefined) return false;
      if (f.op === "gt") return v > f.val;
      if (f.op === "gte") return v >= f.val;
      if (f.op === "lt") return v < f.val;
      if (f.op === "lte") return v <= f.val;
      return true;
    });
  }

  private run(): { data: any; error: any; count?: number } {
    const arr = this.rows();
    if (this._op === "insert") {
      const now = new Date().toISOString();
      const inserted = this._payload.map((r: Row) => ({ id: genId(), created_at: now, updated_at: now, ...r }));
      arr.push(...inserted);
      return { data: inserted, error: null };
    }
    if (this._op === "update") {
      const updated: Row[] = [];
      for (const r of arr) if (this.matches(r)) { Object.assign(r, this._payload, { updated_at: new Date().toISOString() }); updated.push(r); }
      return { data: updated, error: null };
    }
    if (this._op === "delete") {
      const kept: Row[] = [], removed: Row[] = [];
      for (const r of arr) (this.matches(r) ? removed : kept).push(r);
      demoStore()[this.table] = kept;
      return { data: removed, error: null };
    }
    let rows = arr.filter((r) => this.matches(r));
    if (this._orders.length) {
      rows = [...rows].sort((a, b) => {
        for (const { col, asc } of this._orders) {
          if (a[col] === b[col]) continue;
          return (a[col] > b[col] ? 1 : -1) * (asc ? 1 : -1);
        }
        return 0;
      });
    }
    if (this._limit != null) rows = rows.slice(0, this._limit);
    return { data: rows, error: null };
  }

  private firstResult(): { data: any; error: any } {
    const res = this.run();
    if (this._op !== "select") return { data: Array.isArray(res.data) ? res.data[0] ?? null : res.data, error: null };
    return { data: (res.data as Row[])?.[0] ?? null, error: null };
  }

  single() { return Promise.resolve(this.firstResult()); }
  maybeSingle() { return Promise.resolve(this.firstResult()); }

  then<R1 = any, R2 = never>(
    onfulfilled?: ((v: { data: any; error: any; count?: number }) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: any) => R2 | PromiseLike<R2>) | null
  ): Promise<R1 | R2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected);
  }
}

const fakeAuth = {
  getUser: async () => ({ data: { user: DEMO_USER }, error: null }),
  getSession: async () => ({ data: { session: { user: DEMO_USER } }, error: null }),
  signInWithPassword: async () => ({ data: { user: DEMO_USER }, error: null }),
  signOut: async () => ({ error: null }),
};

/**
 * public.replace_conversation_messages (migration 0014): swap a thread's rows
 * in one step. The owner stands in for auth.uid() (RLS lets only them write).
 */
function replaceConversationMessages(args: Row): { data: null; error: null } {
  const store = demoStore();
  const id = args.p_conversation_id;
  const owner = (store.conversations || []).find((c: Row) => c.id === id)?.user_id ?? DEMO_USER.id;
  const kept = (store.messages || []).filter((r: Row) => r.conversation_id !== id);
  const now = new Date().toISOString();
  if(args.p_rows&&typeof args.p_rows==='object'&&!Array.isArray(args.p_rows)){
    const patch=args.p_rows.response_metadata_patch;
    const matches=(store.messages||[]).filter((r:Row)=>r.conversation_id===id&&r.user_id===owner&&r.role==='assistant'&&r.content===patch?.content&&r.created_at===patch?.created_at&&r.response_metadata?.assistantMessageId===patch?.response_metadata?.assistantMessageId);
    if(matches.length===1)matches[0].response_metadata=patch.response_metadata;
    return {data:null,error:null};
  }
  const rows = (Array.isArray(args.p_rows) ? args.p_rows : []).map((r: Row) => ({
    id: genId(),
    conversation_id: id,
    user_id: owner,
    role: r.role,
    content: r.content ?? "",
    citations: r.citations ?? [],
    input_tokens: r.input_tokens ?? 0,
    output_tokens: r.output_tokens ?? 0,
    created_at: r.created_at ?? now,
    ...(r.response_metadata?{response_metadata:r.response_metadata}:{}),
  }));
  store.messages = [...kept, ...rows];
  return { data: null, error: null };
}

export function fakeSupabase(): any {
  return {
    from(table: string) { return new Query(table); },
    async rpc(fn: string, args: Row = {}) {
      if (fn === "replace_conversation_messages") return replaceConversationMessages(args);
      return { data: [], error: null };
    },
    auth: fakeAuth,
  };
}
