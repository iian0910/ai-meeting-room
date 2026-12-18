import { NextResponse } from "next/server";
import { sanitizeFileName } from "@/lib/attachment";
import { config } from "@/lib/config";
import { bad, setupError, visitorId } from "@/lib/http";
import { uid, waitingInfo } from "@/lib/meeting";
import { store } from "@/lib/store";
import { publicMeeting } from "../../route";

export const dynamic = "force-dynamic";

/**
 * PDF 附件中繼資料登記（個資安全）：
 * 原始檔案只在使用者瀏覽器解析，完全不上傳伺服器；本端點不接收檔案本體，
 * 只登記檔名、頁數、字數、截斷旗標，寫入附件訊息並計上傳次數（每場上限把關）。
 * 解析文字由瀏覽器在 advance/retry/summarize 時即時帶上，不落 DB/log。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const err = setupError(); if (err) return err;
  const { id } = await params;
  const db = store();
  const m = await db.get(id);
  if (!m || m.visitorId !== (await visitorId())) return bad("找不到這場會議", 404);

  if ((m.uploadCount ?? 0) >= config.pdfMaxUploadsPerMeeting)
    return bad(`每場會議最多上傳 ${config.pdfMaxUploadsPerMeeting} 份 PDF`, 429);

  // 只接受 JSON 中繼資料；multipart/檔案本體一律拒絕
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json"))
    return bad("附件檔案請在瀏覽器解析，本端點只登記中繼資料", 415);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return bad("附件資料格式不正確");

  const { fileName: rawName, pageCount, charCount, truncated } = body as Record<string, unknown>;
  if (typeof rawName !== "string" || !rawName.trim()) return bad("附件資料格式不正確");
  if (!Number.isInteger(pageCount) || (pageCount as number) < 1 || (pageCount as number) > config.pdfMaxPages)
    return bad(`PDF 頁數須介於 1–${config.pdfMaxPages} 頁`);
  if (!Number.isInteger(charCount) || (charCount as number) < 0 || (charCount as number) > config.pdfMaxTextChars)
    return bad(`附件字數須介於 0–${config.pdfMaxTextChars.toLocaleString()} 字`);
  if (truncated !== undefined && typeof truncated !== "boolean") return bad("附件資料格式不正確");

  const fileName = sanitizeFileName(rawName);
  const pages = pageCount as number;
  const chars = charCount as number;
  const wasTruncated = truncated === true;

  // 只把中繼資料存入會議訊息流，絕不存文件原文
  m.uploadCount = (m.uploadCount ?? 0) + 1;
  m.messages.push({
    id: uid(),
    speaker: "user",
    kind: "attachment",
    content: `上傳 PDF 附件：${fileName}（${pages} 頁，約 ${chars.toLocaleString()} 字${wasTruncated ? "，內容過長僅讀取前段" : ""}）`,
    attachment: { fileName, pageCount: pages, charCount: chars, truncated: wasTruncated },
    createdAt: Date.now(),
  });
  m.updatedAt = Date.now();
  await db.put(m);

  return NextResponse.json({
    meeting: publicMeeting(m),
    ...waitingInfo(m),
    mock: config.mock,
  });
}
