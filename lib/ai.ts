import { config } from "./config";

export interface AiResult {
  text: string;
  sources: { title: string; url: string }[];
  truncated: boolean;
}

export class AiError extends Error {}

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
  if (end <= start) throw new AiError("回覆格式不完整（疑似被截斷）");
  try {
    const obj = JSON.parse(t.slice(start, end + 1));
    return typeof obj === "object" && obj !== null ? obj : null;
  } catch {
    throw new AiError("回覆格式損壞（疑似被截斷）");
  }
}

export function parseSpeech(raw: string): { speech: string; stance?: string } {
  const obj = parseStructured(raw);
  if (obj) {
    const speech = typeof obj.speech === "string" ? obj.speech.trim() : "";
    if (!speech) throw new AiError("回覆缺少發言內容");
    return { speech, stance: typeof obj.stance === "string" ? obj.stance : undefined };
  }
  const speech = raw.trim();
  if (!speech) throw new AiError("回覆是空的");
  if (speech.startsWith("{")) throw new AiError("回覆格式損壞（疑似被截斷）");
  return { speech };
}
