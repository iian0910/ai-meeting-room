/**
 * 會議紀錄 PDF 匯出（瀏覽器端產生、直接下載）。
 * 用 pdf-lib + fontkit 嵌入 Noto Sans TC 子集，繁體中文正確、文字可選取。
 * 字型檔只在使用者按匯出時才下載（懶載入），不拖慢首頁。
 * 附件只列檔名/頁數等中繼資料，絕不含 PDF 原文。
 */
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  PURPOSES, purposeOf, roleOf,
  type Meeting, type Message, type Speaker, type Summary,
} from "@/lib/types";

export type ExportKind = "full" | "brief";

// 字型自帶於專案 public/fonts/（Noto Sans TC，SIL OFL 1.1，授權見 public/fonts/OFL.txt），
// 同源載入、零外部依賴，避免外部字型服務不可用時匯出失敗。
const FONT_URL = "/fonts/NotoSansTC-Regular.ttf";

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 48;
const CONTENT_W = PAGE_W - MARGIN * 2;
const TOP = PAGE_H - 56;
const BOTTOM = 56;

const C = {
  bg: rgb(1, 0.969, 0.918), // #fff7ea
  surfaceAlt: rgb(0.992, 0.941, 0.855), // #fdf0da
  text: rgb(0.275, 0.196, 0.122), // #46321f
  dim: rgb(0.541, 0.443, 0.353), // #8a715a
  border: rgb(0.941, 0.875, 0.769), // #f0dfc4
  accent: rgb(0.851, 0.541, 0.169), // #d98a2b
  accentStrong: rgb(0.725, 0.435, 0.086), // #b96f16
  tealBg: rgb(0.941, 0.992, 0.984), // #f0fdfa
  tealText: rgb(0.016, 0.184, 0.165), // #042f2e
};

const SPEAKER_NAME: Record<Speaker, string> = {
  host: "熊熊", chatgpt: "ChatGPT", gemini: "Gemini",
  claude: "Claude", substitute: "熊熊代班", user: "主席（你）",
};
const SPEAKER_COLOR: Record<Speaker, ReturnType<typeof rgb>> = {
  host: C.accent,
  chatgpt: rgb(0.055, 0.624, 0.478),
  gemini: rgb(0.29, 0.49, 0.859),
  claude: rgb(0.851, 0.467, 0.341),
  substitute: rgb(0.486, 0.361, 0.749),
  user: C.accentStrong,
};
const MODE_LABEL = { quick: "快速", standard: "標準", deep: "深入" } as const;
const STATUS_LABEL: Record<string, string> = {
  running: "進行中", awaiting_factcheck: "待查證", awaiting_summary: "待總結", done: "已結束",
};

function fmtDateTime(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 檔名：會議紀錄_議題_日期.pdf（議題消毒限長） */
export function exportFileName(m: Meeting) {
  const topic = m.topic.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 30) || "會議";
  const d = new Date(m.createdAt);
  const p = (n: number) => String(n).padStart(2, "0");
  return `會議紀錄_${topic}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.pdf`;
}

/** 去掉簡易 markdown 標記，連結保留文字與網址 */
function clean(text: string) {
  return text
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "$1（$2）")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

class Layout {
  doc: PDFDocument;
  font: PDFFont;
  page: PDFPage;
  y: number;
  constructor(doc: PDFDocument, font: PDFFont) {
    this.doc = doc;
    this.font = font;
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.y = TOP;
  }
  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.y = TOP;
    // 次頁小標頭
    this.page.drawText("熊熊 AI 會議室 · 會議紀錄", {
      x: MARGIN, y: PAGE_H - 36, size: 9, font: this.font, color: C.dim,
    });
    this.page.drawLine({
      start: { x: MARGIN, y: PAGE_H - 42 }, end: { x: PAGE_W - MARGIN, y: PAGE_H - 42 },
      thickness: 0.7, color: C.border,
    });
  }
  ensure(height: number) {
    if (this.y - height < BOTTOM) this.newPage();
  }
  gap(h: number) {
    this.y -= h;
    if (this.y < BOTTOM) this.newPage();
  }
  /** 依字寬斷行（中英文混排逐字量測） */
  wrap(text: string, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    for (const para of clean(text).split("\n")) {
      if (!para.trim()) { lines.push(""); continue; }
      let line = "";
      for (const ch of para) {
        if (line && this.font.widthOfTextAtSize(line + ch, size) > maxWidth) {
          lines.push(line);
          line = ch === " " ? "" : ch;
        } else line += ch;
      }
      lines.push(line);
    }
    return lines;
  }
  text(text: string, opts: {
    size?: number; color?: ReturnType<typeof rgb>; x?: number;
    maxWidth?: number; lineHeight?: number; spaceAfter?: number;
  } = {}) {
    const size = opts.size ?? 11;
    const lh = opts.lineHeight ?? size * 1.55;
    const x = opts.x ?? MARGIN;
    const maxWidth = opts.maxWidth ?? CONTENT_W - (x - MARGIN);
    for (const line of this.wrap(text, size, maxWidth)) {
      this.ensure(lh);
      if (line) {
        this.page.drawText(line, { x, y: this.y - size, size, font: this.font, color: opts.color ?? C.text });
      }
      this.y -= lh;
    }
    if (opts.spaceAfter) this.gap(opts.spaceAfter);
  }
  heading(text: string, size = 14) {
    this.ensure(size * 2.6);
    this.gap(10);
    this.page.drawRectangle({ x: MARGIN, y: this.y - size - 3, width: 4, height: size + 5, color: C.accent });
    this.page.drawText(text, { x: MARGIN + 12, y: this.y - size, size, font: this.font, color: C.accentStrong });
    this.y -= size * 1.9;
  }
  subHeading(text: string) {
    this.ensure(30);
    this.gap(6);
    this.text(text, { size: 11.5, color: C.accentStrong, spaceAfter: 2 });
  }
  bullet(text: string, marker = "•") {
    const size = 11;
    const lh = size * 1.55;
    const lines = this.wrap(text, size, CONTENT_W - 22);
    lines.forEach((line, i) => {
      this.ensure(lh);
      if (i === 0) this.page.drawText(marker, { x: MARGIN + 4, y: this.y - size, size, font: this.font, color: C.accent });
      if (line) this.page.drawText(line, { x: MARGIN + 22, y: this.y - size, size, font: this.font, color: C.text });
      this.y -= lh;
    });
  }
  /** 淺色底框段落（結論/查證用） */
  boxed(text: string, fill: ReturnType<typeof rgb>, color = C.text, size = 11.5) {
    const lh = size * 1.6;
    const lines = this.wrap(text, size, CONTENT_W - 28);
    let i = 0;
    while (i < lines.length) {
      const fit = Math.max(1, Math.floor((this.y - BOTTOM - 16) / lh));
      const chunk = lines.slice(i, i + fit);
      const h = chunk.length * lh + 16;
      this.page.drawRectangle({ x: MARGIN, y: this.y - h, width: CONTENT_W, height: h, color: fill });
      let cy = this.y - 8;
      for (const line of chunk) {
        if (line) this.page.drawText(line, { x: MARGIN + 14, y: cy - size, size, font: this.font, color });
        cy -= lh;
      }
      this.y -= h + 8;
      i += chunk.length;
      if (i < lines.length) this.newPage();
    }
  }
}

function summarySections(l: Layout, s: Summary, purpose: ReturnType<typeof purposeOf>, includeTodos: boolean) {
  const info = PURPOSES[purpose];
  const L = info.summaryLabels;
  l.subHeading(L.conclusion);
  l.boxed(s.conclusion, C.surfaceAlt, C.text, 12);
  if (s.consensus.length) {
    l.subHeading(L.consensus);
    s.consensus.forEach((x) => l.bullet(x));
  }
  if (s.disagreements.length) {
    l.subHeading(L.disagreements);
    s.disagreements.forEach((x) => l.bullet(x));
  }
  if (s.recommendation) {
    l.subHeading(L.recommendation);
    l.text(s.recommendation, { spaceAfter: 2 });
  }
  if (s.risks.length) {
    l.subHeading(L.risks);
    s.risks.forEach((x) => l.bullet(x));
  }
  if (includeTodos && s.nextActions.length) {
    l.subHeading(L.nextActions);
    s.nextActions.forEach((x) => l.bullet(x, "□"));
  }
  if (info.showStances && s.stances.length) {
    l.subHeading("員工最終立場");
    for (const st of s.stances) {
      l.bullet(`${SPEAKER_NAME[st.speaker]}：${st.stance}${st.note ? `（${st.note}）` : ""}`);
    }
  }
}

function messageBlock(l: Layout, msg: Message, purpose: ReturnType<typeof purposeOf>) {
  l.ensure(44);
  l.gap(8);
  const name = SPEAKER_NAME[msg.speaker];
  const role = msg.speaker === "user" ? "" : ` · ${roleOf(msg.speaker, purpose)}`;
  const kind = msg.kind === "factcheck" ? " · 查證報告" : msg.kind === "attachment" ? " · 附件" : "";
  l.page.drawRectangle({ x: MARGIN, y: l.y - 13, width: 4, height: 15, color: SPEAKER_COLOR[msg.speaker] });
  l.page.drawText(`${name}${role}${kind}`, {
    x: MARGIN + 12, y: l.y - 11, size: 11.5, font: l.font, color: C.text,
  });
  const time = fmtDateTime(msg.createdAt);
  l.page.drawText(time, {
    x: PAGE_W - MARGIN - l.font.widthOfTextAtSize(time, 9),
    y: l.y - 11, size: 9, font: l.font, color: C.dim,
  });
  l.y -= 22;
  if (msg.kind === "attachment" && msg.attachment) {
    const a = msg.attachment;
    l.text(
      `附件：${a.fileName}（${a.pageCount} 頁，約 ${a.charCount.toLocaleString()} 字${a.truncated ? "，內容過長僅讀取前段" : ""}）`,
      { size: 10.5, color: C.dim, x: MARGIN + 12 },
    );
    return;
  }
  if (msg.stance && PURPOSES[purpose].showStances) {
    l.text(`立場：${msg.stance}`, { size: 10, color: C.accentStrong, x: MARGIN + 12 });
  }
  if (msg.kind === "factcheck") {
    l.boxed(msg.content, C.tealBg, C.tealText, 11);
  } else {
    l.text(msg.content, { x: MARGIN + 12 });
  }
  for (const s of msg.sources ?? []) {
    l.text(`來源：${s.title} ${s.url}`, { size: 9.5, color: C.accentStrong, x: MARGIN + 12 });
  }
}

export async function buildMeetingPdf(m: Meeting, kind: ExportKind): Promise<Uint8Array> {
  const purpose = purposeOf(m);
  const info = PURPOSES[purpose];

  let fontBytes: ArrayBuffer;
  try {
    const fontRes = await fetch(FONT_URL);
    if (!fontRes.ok) throw new Error(`HTTP ${fontRes.status}`);
    fontBytes = await fontRes.arrayBuffer();
    if (fontBytes.byteLength === 0) throw new Error("empty font file");
  } catch (e) {
    // 只記錄錯誤本身供除錯，不印會議內容
    console.error("[export-pdf] 字型載入失敗", e);
    throw new Error("字型載入失敗，請重新整理頁面後再試一次");
  }

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  doc.setTitle(`會議紀錄：${m.topic}`);
  doc.setAuthor("熊熊 AI 會議室");

  const l = new Layout(doc, font);

  // 文件標頭（奶油底色帶）
  l.page.drawRectangle({ x: 0, y: PAGE_H - 118, width: PAGE_W, height: 118, color: C.bg });
  l.page.drawRectangle({ x: 0, y: PAGE_H - 122, width: PAGE_W, height: 4, color: C.accent });
  l.y = PAGE_H - 44;
  l.text("熊熊 AI 會議室", { size: 13, color: C.accentStrong, lineHeight: 18 });
  l.text(kind === "full" ? "會議紀錄（完整版）" : "會議紀錄（精簡版）", { size: 24, lineHeight: 32 });
  l.y = PAGE_H - 148;
  l.text(m.topic, { size: 16, color: C.text, lineHeight: 24, spaceAfter: 6 });

  // 會議資訊
  l.heading("會議資訊");
  const rows: [string, string][] = [
    ["議題", m.topic],
    ["日期", fmtDateTime(m.createdAt)],
    ["會議目的", `${info.label}（${info.desc}）`],
    ["模式", `${MODE_LABEL[m.mode]}模式`],
    ["狀態", STATUS_LABEL[m.status] ?? m.status],
  ];
  if (m.background) rows.push(["背景", m.background]);
  if (m.goal) rows.push(["目標", m.goal]);
  if (m.constraints) rows.push(["限制", m.constraints]);
  if (m.desired) rows.push(["希望產出", m.desired]);
  for (const [k, v] of rows) {
    l.ensure(20);
    l.page.drawText(k, { x: MARGIN, y: l.y - 11, size: 11, font, color: C.accentStrong });
    const lines = l.wrap(v, 11, CONTENT_W - 92);
    lines.forEach((line, i) => {
      if (i > 0) l.ensure(17);
      if (line) l.page.drawText(line, { x: MARGIN + 92, y: l.y - 11, size: 11, font, color: C.text });
      l.y -= 17;
    });
    l.gap(2);
  }

  // 附件清單（只列中繼資料，絕不含原文）
  const attachments = m.messages.filter((x) => x.kind === "attachment" && x.attachment);
  if (attachments.length) {
    l.heading("附件清單");
    for (const msg of attachments) {
      const a = msg.attachment!;
      l.bullet(`${a.fileName}（${a.pageCount} 頁，約 ${a.charCount.toLocaleString()} 字${a.truncated ? "，僅讀取前段" : ""}）`);
    }
    l.text("附件原文僅供本場會議即時使用，未保存於本紀錄。", { size: 9.5, color: C.dim, spaceAfter: 2 });
  }

  // 總結卡
  const summary = m.summary
    ?? [...m.messages].reverse().find((x) => x.kind === "summary")?.summary;
  l.heading(kind === "brief" ? "會議總結" : "會議總結卡");
  if (summary) {
    summarySections(l, summary, purpose, kind === "full");
    if (kind === "brief" && summary.nextActions.length) {
      l.heading(info.summaryLabels.nextActions);
      summary.nextActions.forEach((x) => l.bullet(x, "□"));
    }
  } else {
    l.text("尚未產生總結。", { color: C.dim });
  }

  if (kind === "full") {
    const factchecks = m.messages.filter((x) => x.kind === "factcheck");
    if (factchecks.length) {
      l.heading("事實查證報告");
      for (const msg of factchecks) messageBlock(l, msg, purpose);
    }
    l.heading("發言紀錄");
    const transcript = m.messages.filter((x) => x.kind !== "summary" && x.kind !== "factcheck");
    if (transcript.length === 0) l.text("尚無發言紀錄。", { color: C.dim });
    for (const msg of transcript) messageBlock(l, msg, purpose);
  }

  // 頁尾頁碼（兩段式：版面完成後才知道總頁數）
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const label = `熊熊 AI 會議室 · 第 ${i + 1} / ${pages.length} 頁`;
    page.drawText(label, {
      x: (PAGE_W - font.widthOfTextAtSize(label, 9)) / 2,
      y: 32, size: 9, font, color: C.dim,
    });
  });

  return doc.save();
}

/** 產生並直接下載 PDF；手機瀏覽器會開啟預覽供儲存/分享 */
export async function downloadMeetingPdf(m: Meeting, kind: ExportKind) {
  const bytes = await buildMeetingPdf(m, kind);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFileName(m);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
