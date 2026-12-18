import { config } from "./config";

export interface AiResult {
  text: string;
  sources: { title: string; url: string }[];
  truncated: boolean;
}

export class AiError extends Error {}

/** 回覆因達到輸出長度上限被截斷（或 JSON 疑似截斷）：可自動重呼叫一次 */
export class TruncationError extends AiError {}

export const TRUNCATION_RETRY_NOTE =
  "\n\n【重要】你上一則回覆因過長被截斷，無法使用。請重新回答並大幅精簡：只保留最關鍵的重點，字數控制在原本上限的六成以內，不要逐條複述附件內容；務必輸出完整閉合的 JSON 物件，寧可少寫也不要寫到一半被截斷。";

/** 截斷重試的輸出上限：比原本高，但封頂 16384 控制成本 */
export function retryTokenCap(cap: number): number {
  return Math.min(16_384, Math.max(cap + 4096, Math.ceil(cap * 1.5)));
}

/**
 * 截斷自動處理：第一次呼叫被截斷時，自動以更高上限＋精簡要求重呼叫一次；
 * 重試仍截斷（或第一次是其他錯誤）才把錯誤丟給上層顯示失敗與重新呼叫按鈕。
 * 只重試一次，絕不無限迴圈。
 */
export async function withTruncationRetry<T>(
  cap: number,
  attempt: (cap: number, retryNote: string) => Promise<T>,
): Promise<T> {
  try {
    return await attempt(cap, "");
  } catch (e) {
    if (!(e instanceof TruncationError)) throw e;
    return attempt(retryTokenCap(cap), TRUNCATION_RETRY_NOTE);
  }
}

const TIMEOUT_MS = 120_000;

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      redirect: "error",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
      throw new AiError(`API 呼叫失敗（${res.status}）：${String(msg).slice(0, 200)}`);
    }
    return data;
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(e instanceof Error && e.name === "AbortError" ? "API 呼叫逾時" : `API 連線失敗：${e instanceof Error ? e.message : e}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function callOpenAI(system: string, prompt: string, maxTokens: number, webSearch: boolean): Promise<AiResult> {
  const data = await postJson(
    "https://api.openai.com/v1/responses",
    { authorization: `Bearer ${config.openaiKey}` },
    {
      model: config.openaiModel,
      instructions: system,
      input: prompt,
      max_output_tokens: maxTokens,
      ...(webSearch ? { tools: [{ type: "web_search" }] } : {}),
    },
  );
  let text = typeof data.output_text === "string" ? data.output_text : "";
  const sources: { title: string; url: string }[] = [];
  for (const item of data.output ?? []) {
    for (const part of item.content ?? []) {
      if (!text && typeof part.text === "string") text += part.text;
      for (const ann of part.annotations ?? []) {
        if (ann.type === "url_citation" && ann.url) sources.push({ title: ann.title || ann.url, url: ann.url });
      }
    }
  }
  const truncated = data.status === "incomplete" || data.incomplete_details?.reason === "max_output_tokens";
  return { text, sources: dedupeSources(sources), truncated };
}

export async function callGemini(system: string, prompt: string, maxTokens: number): Promise<AiResult> {
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`,
    { "x-goog-api-key": config.geminiKey },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: maxTokens },
    },
  );
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  return { text, sources: [], truncated: cand?.finishReason === "MAX_TOKENS" };
}

export async function callAnthropic(system: string, prompt: string, maxTokens: number): Promise<AiResult> {
  const data = await postJson(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": config.anthropicKey, "anthropic-version": "2023-06-01" },
    {
      model: config.anthropicModel,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: prompt }],
    },
  );
  const text = (data.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return { text, sources: [], truncated: data.stop_reason === "max_tokens" };
}

function dedupeSources(s: { title: string; url: string }[]) {
  const seen = new Set<string>();
  return s.filter((x) => (seen.has(x.url) ? false : (seen.add(x.url), true))).slice(0, 10);
}

/**
 * 防禦性解析模型回覆：處理 code fence、前導文字；看起來像 JSON 卻解析失敗
 * （多半是被截斷）時丟出錯誤，絕不把 raw JSON 或半句話存進會議。
 */
export function parseStructured(raw: string): Record<string, any> | null {
  let t = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = t.indexOf("{");
  if (start === -1) return null;
  const end = t.lastIndexOf("}");
  if (end <= start) throw new TruncationError("回覆格式不完整（疑似被截斷）");
  try {
    const obj = JSON.parse(t.slice(start, end + 1));
    return typeof obj === "object" && obj !== null ? obj : null;
  } catch {
    throw new TruncationError("回覆格式損壞（疑似被截斷）");
  }
}

/**
 * 從被截斷的 JSON 中搶救「已完整閉合」的字串欄位：
 * 欄位值必須有結束引號才算完整；寫到一半（無結束引號）一律不救，
 * 絕不把半句話當正常回覆。
 */
function extractCompleteStringField(raw: string, field: string): string | null {
  const key = raw.indexOf(`"${field}"`);
  if (key === -1) return null;
  const colon = raw.indexOf(":", key + field.length + 2);
  if (colon === -1) return null;
  let i = colon + 1;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  if (raw[i] !== '"') return null;
  const start = i;
  i++;
  while (i < raw.length) {
    if (raw[i] === "\\") { i += 2; continue; }
    if (raw[i] === '"') {
      try {
        const value = JSON.parse(raw.slice(start, i + 1));
        return typeof value === "string" && value.trim() ? value.trim() : null;
      } catch {
        return null;
      }
    }
    i++;
  }
  return null; // 字串未閉合＝speech 本身被截斷，不可採用
}

/**
 * 截斷搶救：speech 內容完整（字串已閉合）只是後段 stance／結尾被截斷時可採用，
 * stance 缺失補預設「中立」；speech 本身不完整則回傳 null 交給自動重試。
 */
export function trySalvageSpeech(raw: string): { speech: string; stance: string } | null {
  const speech = extractCompleteStringField(raw, "speech");
  if (!speech) return null;
  const stance = extractCompleteStringField(raw, "stance");
  return { speech, stance: stance && ["支持", "反對", "中立", "保留"].includes(stance) ? stance : "中立" };
}

export function parseSpeech(raw: string): { speech: string; stance?: string } {
  let obj: Record<string, any> | null;
  try {
    obj = parseStructured(raw);
  } catch (e) {
    const salvaged = trySalvageSpeech(raw);
    if (salvaged) return salvaged;
    throw e;
  }
  if (obj) {
    const speech = typeof obj.speech === "string" ? obj.speech.trim() : "";
    if (!speech) throw new AiError("回覆缺少發言內容");
    return { speech, stance: typeof obj.stance === "string" ? obj.stance : undefined };
  }
  const speech = raw.trim();
  if (!speech) throw new AiError("回覆是空的");
  if (speech.startsWith("{")) {
    const salvaged = trySalvageSpeech(raw);
    if (salvaged) return salvaged;
    throw new TruncationError("回覆格式損壞（疑似被截斷）");
  }
  return { speech };
}

/**
 * 把 provider 結果轉成發言：未截斷照常解析；已截斷時先搶救完整 speech，
 * 救不回來丟 TruncationError 觸發自動重試，不直接失敗給使用者。
 */
export function speechFromResult(r: AiResult): { speech: string; stance?: string } {
  if (!r.truncated) return parseSpeech(r.text);
  const salvaged = trySalvageSpeech(r.text);
  if (salvaged) return salvaged;
  // JSON 恰好完整閉合但 provider 仍標截斷（例如結尾空白被切）時也可採用；
  // 純文字被截斷無法確認完整，一律不採用，交給自動重試
  const t = r.text.trim().replace(/^```(?:json)?\s*/i, "").trim();
  if (t.startsWith("{")) {
    try {
      return parseSpeech(r.text);
    } catch {
      /* 落到下方丟截斷錯誤 */
    }
  }
  throw new TruncationError("回覆被截斷（達到長度上限）");
}
