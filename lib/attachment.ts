import { config } from "./config";
import type { AttachmentText } from "./types";

/**
 * PDF 附件伺服器端輔助（個資安全）：
 * 原始檔案只在使用者瀏覽器解析（見 app/pdf-parse.ts），完全不上傳伺服器。
 * 伺服器只處理：附件中繼資料的檔名消毒，以及前端即時帶上的解析文字驗證；
 * 解析文字只用於組 prompt，絕不寫入資料庫或 log。
 */

/** 檔名消毒：去路徑、去控制字元、限長，避免路徑穿越與版面破壞 */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const limited = cleaned.slice(0, 80).trim();
  return limited || "附件.pdf";
}

/**
 * 驗證前端即時帶上的附件文字（防繞過）：最多 3 份、總字數上限、檔名消毒。
 * 伺服器只把回傳值用於組 prompt，不落 DB/log。
 */
export function sanitizeAttachmentTexts(input: unknown): AttachmentText[] {
  if (!Array.isArray(input)) return [];
  const out: AttachmentText[] = [];
  let budget = config.pdfMaxTextChars;
  for (const item of input.slice(0, config.pdfMaxUploadsPerMeeting)) {
    if (budget <= 0) break;
    if (!item || typeof item !== "object") continue;
    const { fileName, text, truncated } = item as Record<string, unknown>;
    if (typeof text !== "string" || !text.trim()) continue;
    const kept = text.slice(0, budget);
    budget -= kept.length;
    out.push({
      fileName: sanitizeFileName(typeof fileName === "string" ? fileName : "附件.pdf"),
      text: kept,
      truncated: truncated === true || kept.length < text.length,
    });
  }
  return out;
}
