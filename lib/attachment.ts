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

export interface AttachmentMeta {
  fileName: string;
  pageCount: number;
  charCount: number;
  truncated: boolean;
}

/**
 * 驗證附件中繼資料清單（建立會議、插話一併送出時登記用）：
 * 份數、頁數、總字數上限與檔名消毒。只處理中繼資料，絕不含文件原文。
 * 回傳 { meta } 或 { error }。
 */
export function validateAttachmentMeta(
  input: unknown,
  maxCount: number,
): { meta: AttachmentMeta[] } | { error: string } {
  if (input === undefined || input === null) return { meta: [] };
  if (!Array.isArray(input)) return { error: "附件資料格式不正確" };
  if (input.length > maxCount)
    return { error: `每場會議最多上傳 ${config.pdfMaxUploadsPerMeeting} 份 PDF` };
  const meta: AttachmentMeta[] = [];
  let totalChars = 0;
  for (const item of input) {
    if (!item || typeof item !== "object") return { error: "附件資料格式不正確" };
    const { fileName: rawName, pageCount, charCount, truncated } = item as Record<string, unknown>;
    if (typeof rawName !== "string" || !rawName.trim()) return { error: "附件資料格式不正確" };
    if (!Number.isInteger(pageCount) || (pageCount as number) < 1 || (pageCount as number) > config.pdfMaxPages)
      return { error: `PDF 頁數須介於 1–${config.pdfMaxPages} 頁` };
    if (!Number.isInteger(charCount) || (charCount as number) < 0 || (charCount as number) > config.pdfMaxTextChars)
      return { error: `附件字數須介於 0–${config.pdfMaxTextChars.toLocaleString()} 字` };
    if (truncated !== undefined && typeof truncated !== "boolean") return { error: "附件資料格式不正確" };
    totalChars += charCount as number;
    if (totalChars > config.pdfMaxTextChars)
      return { error: `附件文字總量最多 ${config.pdfMaxTextChars.toLocaleString()} 字` };
    meta.push({
      fileName: sanitizeFileName(rawName),
      pageCount: pageCount as number,
      charCount: charCount as number,
      truncated: truncated === true,
    });
  }
  return { meta };
}

/** 附件訊息內容（僅中繼資料） */
export function attachmentMessageContent(a: AttachmentMeta): string {
  return `上傳 PDF 附件：${a.fileName}（${a.pageCount} 頁，約 ${a.charCount.toLocaleString()} 字${a.truncated ? "，內容過長僅讀取前段" : ""}）`;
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
