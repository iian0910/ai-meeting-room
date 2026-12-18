import { extractText, getDocumentProxy } from "unpdf";

/**
 * 瀏覽器端 PDF 解析（個資安全）：
 * 原始檔案只在使用者瀏覽器記憶體中解析，完全不上傳伺服器。
 * 本模組由 page.tsx 以 dynamic import 懶載入，點上傳時才下載解析套件。
 */

export const PDF_MAX_BYTES = 10 * 1024 * 1024;
export const PDF_MAX_PAGES = 50;

export interface ParsedPdf {
  pageCount: number;
  /** 依剩餘字數額度截取後的文字，只留在分頁 state */
  text: string;
  originalCharCount: number;
  truncated: boolean;
}

export async function parsePdfFile(file: File, maxTextChars: number): Promise<ParsedPdf> {
  if (file.size === 0) throw new Error("檔案是空的，請換一份再試");
  if (file.size > PDF_MAX_BYTES) throw new Error("PDF 最多 10MB，這份太大了，請壓縮或拆分後再試");

  const bytes = new Uint8Array(await file.arrayBuffer());
  // 檢查 magic bytes，不只看副檔名/MIME
  const magic = String.fromCharCode(...bytes.slice(0, 5));
  if (magic !== "%PDF-") throw new Error("只接受 PDF 檔案，這份檔案不是 PDF");

  let pdf;
  try {
    pdf = await getDocumentProxy(bytes);
  } catch {
    throw new Error("這個 PDF 無法讀取，可能已損壞或有密碼保護，請換一份再試");
  }
  try {
    const pageCount = pdf.numPages;
    if (pageCount > PDF_MAX_PAGES)
      throw new Error(`PDF 最多 ${PDF_MAX_PAGES} 頁，這份有 ${pageCount} 頁，請拆分後再上傳`);
    let raw: string;
    try {
      raw = (await extractText(pdf, { mergePages: true })).text;
    } catch {
      throw new Error("這個 PDF 無法解析文字，請換一份再試");
    }
    const text = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.replace(/\s/g, "").length < 10)
      throw new Error("讀不到這份 PDF 的文字，可能是掃描圖片型 PDF（沒有文字層），目前無法分析");
    const truncated = text.length > maxTextChars;
    return {
      pageCount,
      text: truncated ? text.slice(0, maxTextChars) : text,
      originalCharCount: text.length,
      truncated,
    };
  } finally {
    await pdf.cleanup().catch(() => {});
  }
}
