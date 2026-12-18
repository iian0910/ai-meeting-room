import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { bad, setupError, visitorId } from "@/lib/http";
import { sanitizeAttachmentTexts } from "@/lib/attachment";
import { advanceMeeting, uid, waitingInfo } from "@/lib/meeting";
import { store } from "@/lib/store";
import { SPEAKERS, type Meeting, type Speaker } from "@/lib/types";
import { publicMeeting } from "../route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function own(id: string): Promise<Meeting | null> {
  const m = await store().get(id);
  if (!m || m.visitorId !== (await visitorId())) return null;
  return m;
}

function view(m: Meeting) {
  return { meeting: publicMeeting(m), ...waitingInfo(m), mock: config.mock };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const err = setupError(); if (err) return err;
  const m = await own((await params).id);
  if (!m) return bad("找不到這場會議", 404);
  return NextResponse.json(view(m));
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const err = setupError(); if (err) return err;
  const { id } = await params;
  if (!(await own(id))) return bad("找不到這場會議", 404);
  await store().remove(id);
  return NextResponse.json({ ok: true });
}

const MENTION: [RegExp, Speaker][] = [
  [/@ChatGPT/i, "chatgpt"],
  [/@Gemini/i, "gemini"],
  [/@Claude/i, "claude"],
  [/@(熊熊代班|Perplexity)/i, "substitute"],
  [/@熊熊/, "host"],
];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const err = setupError(); if (err) return err;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  // PDF 附件文字由瀏覽器即時帶上，只用於組 prompt，絕不寫入資料庫/log
  const attachments = sanitizeAttachmentTexts(body.attachments);
  const db = store();
  let m = await own(id);
  if (!m) return bad("找不到這場會議", 404);

  switch (action) {
    case "advance": {
      const advanced = await advanceMeeting(id, attachments);
      return NextResponse.json(view(advanced ?? m));
    }
    case "interject": {
      const text = String(body.text ?? "").trim();
      if (!text) return bad("請輸入想說的話");
      if (text.length > config.maxInterjectionChars) return bad(`插話最多 ${config.maxInterjectionChars} 字`);
      if (m.interjectionCount >= config.perMeetingInterjections)
        return bad(`這場會議的插話次數已達上限（${config.perMeetingInterjections} 次）`, 429);
      const speaker = MENTION.find(([re]) => re.test(text))?.[1] ?? "host";
      m.messages.push({ id: uid(), speaker: "user", kind: "user", content: text, createdAt: Date.now() });
      m.interjectionCount += 1;
      const step = { id: uid(), type: "interjection" as const, speaker, question: text, state: "pending" as const, attempts: 0 };
      const waitingIdx = m.queue.findIndex((s) => s.state === "waiting");
      if (waitingIdx >= 0) m.queue.splice(waitingIdx + 1, 0, step);
      else {
        const firstPending = m.queue.findIndex((s) => s.state === "pending" || s.state === "failed");
        if (firstPending >= 0) m.queue.splice(firstPending, 0, step);
        else m.queue.push(step);
      }
      if (m.status === "awaiting_summary" || m.status === "done") m.status = "running"; // 已總結後也可追問，回答完回到待總結
      m.updatedAt = Date.now();
      await db.put(m);
      return NextResponse.json(view(m));
    }
    case "pause": {
      m.paused = !!body.paused;
      m.updatedAt = Date.now();
      await db.put(m);
      return NextResponse.json(view(m));
    }
    case "summarize": {
      // 總結只能由使用者觸發（待總結時產生、中途直接總結、已總結後重新總結都走這裡）
      const summaryRunning = m.queue.some((s) => s.type === "summary" && s.state === "waiting");
      // 跳過尚未發言的員工步驟，但保留排隊中的插話（先回答再總結）
      m.queue = m.queue.filter(
        (s) => s.state === "done" || s.state === "waiting" || (s.type === "interjection" && s.state === "pending"),
      );
      if (!summaryRunning)
        m.queue.push({ id: uid(), type: "summary", speaker: "host", state: "pending", attempts: 0, userTriggered: true });
      m.messages = m.messages.filter((msg) => msg.kind !== "summary");
      m.paused = false;
      m.status = "running";
      m.updatedAt = Date.now();
      await db.put(m);
      return NextResponse.json(view(m));
    }
    case "retry": {
      const target = m.queue.find((s) => s.state === "failed") ?? m.queue.find((s) => s.state === "waiting");
      if (!target) return NextResponse.json(view(m));
      target.state = "pending";
      target.requestId = undefined;
      target.error = undefined;
      if (target.type === "summary") target.userTriggered = true; // 使用者按重新呼叫，視為主動觸發
      m.paused = false;
      m.updatedAt = Date.now();
      await db.put(m);
      const advanced = await advanceMeeting(id, attachments);
      return NextResponse.json(view(advanced ?? m));
    }
    case "export": {
      const lines = [`# 熊熊 AI 會議室：${m.topic}`, ""];
      for (const msg of m.messages) {
        lines.push(`## ${SPEAKERS[msg.speaker].name}${msg.stance ? `（${msg.stance}）` : ""}`, msg.content, "");
        for (const s of msg.sources ?? []) lines.push(`- 來源：${s.title} ${s.url}`);
        if (msg.sources?.length) lines.push("");
      }
      if (m.summary) {
        const s = m.summary;
        lines.push("## 總結", `結論：${s.conclusion}`, `共識：${s.consensus.join("；")}`,
          `分歧：${s.disagreements.join("；")}`, `建議方案：${s.recommendation}`,
          `風險與未解問題：${s.risks.join("；")}`, `下一步行動：${s.nextActions.join("；")}`);
      }
      return NextResponse.json({ text: lines.join("\n") });
    }
    default:
      return bad("未知的操作");
  }
}
