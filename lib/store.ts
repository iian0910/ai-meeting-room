import { neon } from "@neondatabase/serverless";
import { config } from "./config";
import type { Meeting } from "./types";

/**
 * 儲存層：一場會議（含訊息與佇列）存成一列 JSON，更新時整列覆寫，
 * 記錄回覆前會重讀並核對 requestId，避免重複或過期結果寫入。
 * 有 DATABASE_URL 用 Neon Postgres；MOCK 模式且無 DATABASE_URL 時用記憶體（僅本機測試）。
 */

interface Store {
  get(id: string): Promise<Meeting | null>;
  put(m: Meeting): Promise<void>;
  remove(id: string): Promise<void>;
  listByVisitor(visitorId: string): Promise<Meeting[]>;
  countByDay(day: string, ipHash?: string): Promise<number>;
}

const memory = new Map<string, Meeting>();
const memoryStore: Store = {
  async get(id) { const m = memory.get(id); return m ? structuredClone(m) : null; },
  async put(m) { memory.set(m.id, structuredClone(m)); },
  async remove(id) { memory.delete(id); },
  async listByVisitor(v) {
    return [...memory.values()].filter((m) => m.visitorId === v)
      .sort((a, b) => b.createdAt - a.createdAt).map((m) => structuredClone(m));
  },
  async countByDay(day, ipHash) {
    return [...memory.values()].filter((m) => m.day === day && (!ipHash || m.ipHash === ipHash)).length;
  },
};

let schemaReady: Promise<void> | null = null;
function neonStore(): Store {
  const sql = neon(config.databaseUrl);
  const ensure = () => {
    schemaReady ??= (async () => {
      await sql`CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY,
        visitor_id TEXT NOT NULL,
        ip_hash TEXT NOT NULL,
        day TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS meetings_visitor_idx ON meetings (visitor_id, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS meetings_day_idx ON meetings (day, ip_hash)`;
    })();
    return schemaReady;
  };
  return {
    async get(id) {
      await ensure();
      const rows = await sql`SELECT data FROM meetings WHERE id = ${id}`;
      return rows.length ? (rows[0].data as Meeting) : null;
    },
    async put(m) {
      await ensure();
      await sql`INSERT INTO meetings (id, visitor_id, ip_hash, day, data, updated_at)
        VALUES (${m.id}, ${m.visitorId}, ${m.ipHash}, ${m.day}, ${JSON.stringify(m)}::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
    },
    async remove(id) { await ensure(); await sql`DELETE FROM meetings WHERE id = ${id}`; },
    async listByVisitor(v) {
      await ensure();
      const rows = await sql`SELECT data FROM meetings WHERE visitor_id = ${v} ORDER BY created_at DESC LIMIT 100`;
      return rows.map((r) => r.data as Meeting);
    },
    async countByDay(day, ipHash) {
      await ensure();
      const rows = ipHash
        ? await sql`SELECT COUNT(*)::int AS c FROM meetings WHERE day = ${day} AND ip_hash = ${ipHash}`
        : await sql`SELECT COUNT(*)::int AS c FROM meetings WHERE day = ${day}`;
      return rows[0].c as number;
    },
  };
}

let cached: Store | null = null;
export function store(): Store {
  cached ??= config.databaseUrl ? neonStore() : memoryStore;
  return cached;
}
