import { NextResponse } from "next/server";
import { attachmentMessageContent, validateAttachmentMeta } from "@/lib/attachment";
import { config } from "@/lib/config";
import { bad, ipHash, setupError, visitorId } from "@/lib/http";
import { buildQueue, todayTaipei, uid, waitingInfo } from "@/lib/meeting";
import { store } from "@/lib/store";
import { PURPOSE_KEYS, purposeOf, type Meeting, type Mode, type Purpose } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  const err = setupError(); if (err) return err;
  const vid = await visitorId();
  const meetings = await store().listByVisitor(vid);
  return NextResponse.json({
    meetings: meetings.map((m) => ({
      id: m.id, topic: m.topic, mode: m.mode, purpose: purposeOf(m), status: m.status,
      messageCount: m.messages.length, createdAt: m.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  const err = setupError(); if (err) return err;
  const body = await req.json().catch(() => ({}));
  const topic = String(body.topic ?? "").trim();
  if (!topic) return bad("請輸入會議議題");
  if (topic.length > config.maxTopicChars) return bad(`議題最多 ${config.maxTopicChars} 字`);
  const detail = (v: unknown) => String(v ?? "").trim().slice(0, config.maxDetailChars);
  const mode: Mode = ["quick", "standard", "deep"].includes(body.mode) ? body.mode : "standard";
  // 首頁詳細設定附上的 PDF：只登記中繼資料（原文在瀏覽器解析、不上傳，文字由分頁即時帶上）
  const attach = validateAttachmentMeta(body.attachments, config.pdfMaxUploadsPerMeeting);
  if ("error" in attach) return bad(attach.error);

  const vid = await visitorId();
  const hash = await ipHash();
  const day = todayTaipei();
  const db = store();
  if ((await db.countByDay(day)) >= config.siteDailyMeetings)
    return bad("今天的會議額度已經用完，明天再來開會吧 🧸", 429);
  if ((await db.countByDay(day, hash)) >= config.perIpDailyMeetings)
    return bad(`每人每天最多開 ${config.perIpDailyMeetings} 場會議，今天的額度用完了，明天再來吧 🧸`, 429);

  let background = detail(body.background);
  // 會議目的：有指定就用指定值；延續舊會議且未指定時沿用原目的；否則預設決策討論
  let purpose: Purpose = PURPOSE_KEYS.includes(body.purpose) ? body.purpose : "decision";
  if (body.continueFromId) {
    const prev = await db.get(String(body.continueFromId));
    if (prev && prev.visitorId === vid) {
      if (!PURPOSE_KEYS.includes(body.purpose)) purpose = purposeOf(prev);
      if (prev.summary) {
        background = [background, `延續上一場會議「${prev.topic}」。上次結論：${prev.summary.conclusion}；待辦：${prev.summary.nextActions.join("、")}`]
          .filter(Boolean).join("\n");
      }
    }
  }

  const meeting: Meeting = {
    id: uid(), visitorId: vid, ipHash: hash, day,
    topic, background, goal: detail(body.goal), constraints: detail(body.constraints), desired: detail(body.desired),
    mode, purpose, status: "running", paused: false,
    queue: buildQueue(mode),
    // 附件訊息在會議一開始就存在（主持開場前），全體員工第一輪就讀得到
    messages: attach.meta.map((a) => ({
      id: uid(), speaker: "user" as const, kind: "attachment" as const,
      content: attachmentMessageContent(a), attachment: a, createdAt: Date.now(),
    })),
    interjectionCount: 0, uploadCount: attach.meta.length,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  await db.put(meeting);
  // 直接回傳完整會議室 view，前端建立成功即可切換進會議室，
  // 不必再打一次 GET（第二次請求失敗會造成已建立卻停在首頁）。
  return NextResponse.json(
    { meeting: publicMeeting(meeting), ...waitingInfo(meeting), mock: config.mock },
    { status: 201 },
  );
}

export function publicMeeting(m: Meeting) {
  const { visitorId: _v, ipHash: _i, ...rest } = m;
  return { ...rest, purpose: purposeOf(m) };
}
