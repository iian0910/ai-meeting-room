export type Mode = "quick" | "standard" | "deep";
export type Purpose = "reading" | "decision" | "risk" | "brainstorm";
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
  /** factcheck/summary 步驟專用：只有使用者按下「執行查證」/「產生總結」建立的步驟才可執行，避免自動執行 */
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
  /** 總結卡內容綁在總結訊息上，依訊息時間位置呈現，不釘在討論流底部 */
  summary?: Summary;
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
  /** 會議目的；舊會議沒有此欄位時視為 decision */
  purpose?: Purpose;
  status: "running" | "awaiting_factcheck" | "awaiting_summary" | "done";
  paused: boolean;
  queue: Step[];
  messages: Message[];
  summary?: Summary;
  interjectionCount: number;
  /** 查證/總結觸發次數（公開版限流用；舊會議沒有時視為 0） */
  factcheckCount?: number;
  summaryCount?: number;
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

export interface PurposeInfo {
  label: string;
  desc: string;
  /** 本場目的的一句話說明，給主持開場與員工 prompt 用 */
  brief: string;
  roles: Record<Exclude<Speaker, "user">, string>;
  summaryLabels: {
    conclusion: string;
    consensus: string;
    disagreements: string;
    recommendation: string;
    risks: string;
    nextActions: string;
  };
  /** 是否顯示員工最終立場（只有決策討論需要表態） */
  showStances: boolean;
}

export const PURPOSES: Record<Purpose, PurposeInfo> = {
  reading: {
    label: "文件導讀",
    desc: "看懂文件內容與重點",
    brief: "這場是文件導讀：目的是讓主席看懂文件/議題內容，整理重點、指出待確認處，不做決策表態，也不做風險審查。",
    roles: {
      host: "主持人 · 導讀重點與結構",
      chatgpt: "提煉結論＋事實查證",
      gemini: "條列整理與對照",
      claude: "待確認段落檢視",
      substitute: "外部觀點補充（原 Perplexity 座位）",
    },
    summaryLabels: {
      conclusion: "文件在講什麼",
      consensus: "重點整理",
      disagreements: "內容對照",
      recommendation: "建議追問",
      risks: "待確認事項",
      nextActions: "下一步",
    },
    showStances: false,
  },
  decision: {
    label: "決策討論",
    desc: "比較方案，做出決定",
    brief: "這場是決策討論：比較方案、挑戰共識，最後形成可執行的決定。",
    roles: {
      host: "主持人 · 開場、控場、總結",
      chatgpt: "方案發想＋事實查證",
      gemini: "資訊整理與多角度比較",
      claude: "邏輯與風險檢視",
      substitute: "外部觀點與反方挑戰（原 Perplexity 座位）",
    },
    summaryLabels: {
      conclusion: "結論",
      consensus: "共識",
      disagreements: "分歧",
      recommendation: "建議方案",
      risks: "風險與未解問題",
      nextActions: "下一步行動",
    },
    showStances: true,
  },
  risk: {
    label: "風險審查",
    desc: "找漏洞與最壞情況",
    brief: "這場是風險審查：主力找出邏輯漏洞、風險、最壞情況與影響範圍，並提出補救與處置。",
    roles: {
      host: "主持人 · 風險審查控場",
      chatgpt: "補救方案＋事實查證",
      gemini: "風險清單與影響範圍",
      claude: "邏輯漏洞與風險檢視",
      substitute: "外部稽核挑毛病（原 Perplexity 座位）",
    },
    summaryLabels: {
      conclusion: "審查結論",
      consensus: "主要風險清單",
      disagreements: "影響範圍",
      recommendation: "建議處置",
      risks: "風險與嚴重程度",
      nextActions: "處置待辦",
    },
    showStances: false,
  },
  brainstorm: {
    label: "腦力激盪",
    desc: "大量發想，不潑冷水",
    brief: "這場是腦力激盪：大量發想、分類組合想法，可行性只輕量提醒，不潑冷水、不急著否定。",
    roles: {
      host: "主持人 · 腦力激盪控場",
      chatgpt: "大量發想＋事實查證",
      gemini: "想法分類與組合",
      claude: "可行性輕量提醒",
      substitute: "反常規想法（原 Perplexity 座位）",
    },
    summaryLabels: {
      conclusion: "激盪結論",
      consensus: "想法清單",
      disagreements: "最有潛力的幾個",
      recommendation: "推薦方向",
      risks: "可行性提醒",
      nextActions: "下一步試驗",
    },
    showStances: false,
  },
};

export const PURPOSE_KEYS = Object.keys(PURPOSES) as Purpose[];
export function purposeOf(m: { purpose?: Purpose }): Purpose {
  return m.purpose && m.purpose in PURPOSES ? m.purpose : "decision";
}
export function roleOf(speaker: Speaker, purpose: Purpose): string {
  if (speaker === "user") return SPEAKERS.user.role;
  return PURPOSES[purpose].roles[speaker];
}

export const EMPLOYEES: Speaker[] = ["chatgpt", "gemini", "claude", "substitute"];
export const ROUNDS: Record<Mode, number> = { quick: 1, standard: 2, deep: 3 };
/**
 * 輸出 token 上限（成本防線的一部分；prompt 字數指引才是第一道防線）。
 * 附件會議會再加成（見 meeting.ts），截斷自動重試再提高一次、最高 16384。
 */
export const TOKEN_CAPS: Record<Mode, number> = { quick: 4096, standard: 6144, deep: 8192 };
export const FACTCHECK_CAPS: Record<Mode, number> = { quick: 6144, standard: 8192, deep: 12288 };
export const SUMMARY_CAPS: Record<Mode, number> = { quick: 6144, standard: 8192, deep: 12288 };
