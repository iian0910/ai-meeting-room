export type Mode = "quick" | "standard" | "deep";
export type Speaker = "host" | "chatgpt" | "gemini" | "claude" | "substitute" | "user";
export type StepType = "host_open" | "speech" | "interjection" | "factcheck" | "summary";
export type StepState = "pending" | "waiting" | "done" | "failed";

export interface Step {
  id: string;
  type: StepType;
  speaker: Speaker;
  round?: number;
  question?: string;
  state: StepState;
  requestId?: string;
  waitingSince?: number;
  attempts: number;
  autoRetried?: boolean;
  /** summary 步驟專用：只有使用者按下「產生總結」建立的步驟才可執行，避免自動總結 */
  userTriggered?: boolean;
  error?: string;
}

export interface Message {
  id: string;
  speaker: Speaker;
  kind: "host" | "employee" | "factcheck" | "summary" | "user" | "attachment";
  content: string;
  stance?: string;
  sources?: { title: string; url: string }[];
  /** PDF 附件訊息只存中繼資料，絕不存文件原文 */
  attachment?: { fileName: string; pageCount: number; charCount: number; truncated: boolean };
  createdAt: number;
}

/**
 * PDF 解析文字：只存在使用者瀏覽器分頁，發言/查證/總結請求即時帶上，
 * 伺服器僅用於組 prompt，絕不寫入資料庫或 log。
 */
export interface AttachmentText {
  fileName: string;
  text: string;
  truncated?: boolean;
}

export interface Summary {
  conclusion: string;
  consensus: string[];
  disagreements: string[];
  recommendation: string;
  risks: string[];
  nextActions: string[];
  stances: { speaker: Speaker; stance: string; note: string }[];
}

export interface Meeting {
  id: string;
  visitorId: string;
  ipHash: string;
  day: string;
  topic: string;
  background: string;
  goal: string;
  constraints: string;
  desired: string;
  mode: Mode;
  status: "running" | "awaiting_summary" | "done";
  paused: boolean;
  queue: Step[];
  messages: Message[];
  summary?: Summary;
  interjectionCount: number;
  /** PDF 上傳次數（限流用；不含任何文件內容） */
  uploadCount?: number;
  createdAt: number;
  updatedAt: number;
}

export const SPEAKERS: Record<Speaker, { name: string; role: string; color: string; emoji: string }> = {
  host: { name: "熊熊", role: "主持人", color: "#b7791f", emoji: "🧸" },
  chatgpt: { name: "ChatGPT", role: "方案發想＋事實查證", color: "#0e7c66", emoji: "💡" },
  gemini: { name: "Gemini", role: "資訊整理與多角度比較", color: "#3b6fd4", emoji: "🔭" },
  claude: { name: "Claude", role: "邏輯與風險檢視", color: "#c2613a", emoji: "🧭" },
  substitute: { name: "熊熊代班", role: "外部觀點與反方挑戰（原 Perplexity 座位）", color: "#8a5fc0", emoji: "🐻" },
  user: { name: "你", role: "老闆", color: "#555555", emoji: "🙋" },
};

export const EMPLOYEES: Speaker[] = ["chatgpt", "gemini", "claude", "substitute"];
export const ROUNDS: Record<Mode, number> = { quick: 1, standard: 2, deep: 3 };
export const TOKEN_CAPS: Record<Mode, number> = { quick: 2048, standard: 3072, deep: 4096 };
export const FACTCHECK_CAPS: Record<Mode, number> = { quick: 3072, standard: 4096, deep: 6144 };
