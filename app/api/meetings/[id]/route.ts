import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { bad, setupError, visitorId } from "@/lib/http";
import { attachmentMessageContent, sanitizeAttachmentTexts, validateAttachmentMeta } from "@/lib/attachment";
import { advanceMeeting, uid, waitingInfo } from "@/lib/meeting";
import { store } from "@/lib/store";
import { PURPOSES, SPEAKERS, purposeOf, type Meeting, type Speaker } from "@/lib/types";
import { publicMeeting } from "../route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function own(id: string): Promise<Meeting | null> {
  const m = await store().get(id);
  if (!m || m.visitorId !== (await visitorId())) return null;
  // 舊會議相容：總結只存在會議物件、沒有總結訊息時，補一則總結訊息固定其位置，
  // 之後的新訊息就會接在總結卡後面（不再釘底）
  const summaryInFlight = m.queue.some(
    (s) => s.type === "summary" && (s.state === "pending" || s.state === "waiting"),
  );
  if (m.summary && !summaryInFlight && !m.messages.some((msg) => msg.kind === "summary")) {
    m.messages.push({
      id: uid(), speaker: "host", kind: "summary",
      content: m.summary.conclusion, summary: m.summary, createdAt: m.updatedAt,
    });
    await store().put(m);
  }
  // 狀態正規化：總結卡之後已有新敘述/回答且佇列清空時，一律回到待總結，
  // 前端才會出現「重新總結」提示塊（舊資料或競態下 status 可能停在 done）。
  const queueActive = m.queue.some((s) => s.state === "pending" || s.state === "waiting" || s.state === "failed");
  const lastSummaryIdx = m.messages.map((msg) => msg.kind).lastIndexOf("summary");
  const hasPostSummaryMessages = lastSummaryIdx >= 0 && m.messages.length > lastSummaryIdx + 1;
  if (m.summary && hasPostSummaryMessages && !queueActive && m.status !== "awaiting_summary") {
    m.status = "awaiting_summary";
    m.updatedAt = Date.now();
    await store().put(m);
  } else if (m.status === "done" && queueActive) {
    m.status = "running";
    m.updatedAt = Date.now();
    await store().put(m);
  }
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
      // 暫存附件與文字一併送出：附件只登記中繼資料，原文不進伺服器
      const remainingUploads = config.pdfMaxUploadsPerMeeting - (m.uploadCount ?? 0);
      const attach = validateAttachmentMeta(body.attachmentMeta, Math.max(remainingUploads, 0));
      if ("error" in attach) return bad(attach.error, remainingUploads <= 0 || (Array.isArray(body.attachmentMeta) && body.attachmentMeta.length > remainingUploads) ? 429 : 400);
      const rawText = String(body.text ?? "").trim();
      // 只送附件沒打字也可以：用預設文字，讓員工知道要看附件
      const text = rawText || (attach.meta.length ? "請參考附件內容" : "");
      if (!text) return bad("請輸入想說的話");
      if (text.length > config.maxInterjectionChars) return bad(`插話最多 ${config.maxInterjectionChars} 字`);
      if (m.interjectionCount >= config.perMeetingInterjections)
        return bad(`這場會議的插話次數已達上限（${config.perMeetingInterjections} 次）`, 429);
      const speaker = MENTION.find(([re]) => re.test(text))?.[1] ?? "host";
      for (const a of attach.meta) {
        m.messages.push({
          id: uid(), speaker: "user", kind: "attachment",
          content: attachmentMessageContent(a), attachment: a, createdAt: Date.now(),
        });
      }
      m.uploadCount = (m.uploadCount ?? 0) + attach.meta.length;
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
      if (m.status !== "running") m.status = "running"; // 待查證/待總結/已總結都可追問，回答完回到原待辦狀態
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
    case "factcheck": {
      // 事實查證只能由使用者觸發，且要等所有輪次發言完成
      const speechesLeft = m.queue.some(
        (s) => (s.type === "speech" || s.type === "host_open") && s.state !== "done",
      );
      if (speechesLeft) return bad("員工發言完成後才能執行查證");
      const factcheckActive = m.queue.some(
        (s) => s.type === "factcheck" && (s.state === "pending" || s.state === "waiting"),
      );
      if (factcheckActive) {
        // 舊會議自動排入的查證步驟：使用者按下執行後才視為主動觸發，同樣計入次數上限
        const pending = m.queue.filter((s) => s.type === "factcheck" && s.state === "pending" && !s.userTriggered);
        if (pending.length) {
          if ((m.factcheckCount ?? 0) >= config.perMeetingFactchecks)
            return bad(`這場會議的查證次數已達上限（${config.perMeetingFactchecks} 次）`, 429);
          m.factcheckCount = (m.factcheckCount ?? 0) + 1;
          for (const s of pending) s.userTriggered = true;
        }
      } else {
        if ((m.factcheckCount ?? 0) >= config.perMeetingFactchecks)
          return bad(`這場會議的查證次數已達上限（${config.perMeetingFactchecks} 次）`, 429);
        m.factcheckCount = (m.factcheckCount ?? 0) + 1;
        // 重新查證時移除舊報告，避免重複
        m.messages = m.messages.filter((msg) => msg.kind !== "factcheck");
        m.queue = m.queue.filter((s) => !(s.type === "factcheck" && s.state === "done"));
        m.queue.push({ id: uid(), type: "factcheck", speaker: "chatgpt", state: "pending", attempts: 0, userTriggered: true });
      }
      m.paused = false;
      m.status = "running";
      m.updatedAt = Date.now();
      await db.put(m);
      return NextResponse.json(view(m));
    }
    case "summarize": {
      // 總結只能由使用者觸發（待總結時產生、中途直接總結、已總結後重新總結都走這裡）
      const summaryRunning = m.queue.some((s) => s.type === "summary" && s.state === "waiting");
      if (!summaryRunning && (m.summaryCount ?? 0) >= config.perMeetingSummaries)
        return bad(`這場會議的總結次數已達上限（${config.perMeetingSummaries} 次）`, 429);
      // 跳過尚未發言的員工與未執行的查證步驟，但保留排隊中的插話（先回答再總結）
      m.queue = m.queue.filter(
        (s) => s.state === "done" || s.state === "waiting" || (s.type === "interjection" && s.state === "pending"),
      );
      if (!summaryRunning) {
        m.summaryCount = (m.summaryCount ?? 0) + 1;
        m.queue.push({ id: uid(), type: "summary", speaker: "host", state: "pending", attempts: 0, userTriggered: true });
      }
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
      if (target.type === "summary" || target.type === "factcheck") target.userTriggered = true; // 使用者按重新呼叫，視為主動觸發
      m.paused = false;
      m.updatedAt = Date.now();
      await db.put(m);
      const advanced = await advanceMeeting(id, attachments);
      return NextResponse.json(view(advanced ?? m));
    }
    case "export": {
      const purpose = purposeOf(m);
      const info = PURPOSES[purpose];
      const lines = [`# 熊熊 AI 會議室：${m.topic}`, "", `會議目的：${info.label}`, ""];
      // 匯出嚴格依訊息時間順序：總結段落在總結訊息的位置，之後的追問接在其後
      const pushSummary = (s: NonNullable<Meeting["summary"]>) => {
        const L = info.summaryLabels;
        lines.push("## 總結", `${L.conclusion}：${s.conclusion}`, `${L.consensus}：${s.consensus.join("；")}`,
          `${L.disagreements}：${s.disagreements.join("；")}`, `${L.recommendation}：${s.recommendation}`,
          `${L.risks}：${s.risks.join("；")}`, `${L.nextActions}：${s.nextActions.join("；")}`, "");
        if (info.showStances && s.stances.length > 0) {
          lines.push("員工最終立場：");
          for (const st of s.stances) lines.push(`- ${SPEAKERS[st.speaker].name}：${st.stance}（${st.note}）`);
          lines.push("");
        }
      };
      let summaryExported = false;
      for (const msg of m.messages) {
        if (msg.kind === "summary") {
          const s = msg.summary ?? m.summary;
          if (s) { pushSummary(s); summaryExported = true; }
          continue;
        }
        lines.push(`## ${SPEAKERS[msg.speaker].name}${msg.stance ? `（${msg.stance}）` : ""}`, msg.content, "");
        for (const s of msg.sources ?? []) lines.push(`- 來源：${s.title} ${s.url}`);
        if (msg.sources?.length) lines.push("");
      }
      if (m.summary && !summaryExported) pushSummary(m.summary);
      return NextResponse.json({ text: lines.join("\n") });
    }
    default:
      return bad("未知的操作");
  }
}
