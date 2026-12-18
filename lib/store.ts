import { neon } from "@neondatabase/serverless";
import { config } from "./config";
import { purposeOf, type Meeting } from "./types";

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

/** 舊會議沒有 purpose 欄位：讀出時補為決策討論，行為不變 */
function normalize(m: Meeting): Meeting {
  return { ...m, purpose: purposeOf(m) };
}

const memory = new Map<string, Meeting>();
const memoryStore: Store = {
  async get(id) { const m = memory.get(id); return m ? normalize(structuredClone(m)) : null; },
  async put(m) { memory.set(m.id, structuredClone(m)); },
  async remove(id) { memory.delete(id); },
  async listByVisitor(v) {
    return [...memory.values()].filter((m) => m.visitorId === v)
      .sort((a, b) => b.createdAt - a.createdAt).map((m) => normalize(structuredClone(m)));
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
        purpose TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      // 既有資料表安全遷移：補上會議目的欄位（舊列為 NULL，讀出時視為決策討論）
      await sql`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS purpose TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS meetings_visitor_idx ON meetings (visitor_id, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS meetings_day_idx ON meetings (day, ip_hash)`;
    })();
    return schemaReady;
  };
  return {
    async get(id) {
      await ensure();
      const rows = await sql`SELECT data FROM meetings WHERE id = ${id}`;
      return rows.length ? normalize(rows[0].data as Meeting) : null;
    },
    async put(m) {
      await ensure();
      await sql`INSERT INTO meetings (id, visitor_id, ip_hash, day, purpose, data, updated_at)
        VALUES (${m.id}, ${m.visitorId}, ${m.ipHash}, ${m.day}, ${purposeOf(m)}, ${JSON.stringify(m)}::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, purpose = EXCLUDED.purpose, updated_at = now()`;
    },
    async remove(id) { await ensure(); await sql`DELETE FROM meetings WHERE id = ${id}`; },
    async listByVisitor(v) {
      await ensure();
      const rows = await sql`SELECT data FROM meetings WHERE visitor_id = ${v} ORDER BY created_at DESC LIMIT 100`;
      return rows.map((r) => normalize(r.data as Meeting));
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
