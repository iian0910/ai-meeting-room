"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown, ArrowLeft, BookOpen, ChevronDown, Compass, Download, FileText, Flag, Flame, Handshake, History, Lightbulb,
  ListChecks, Loader2, MessageCircleReply, MessagesSquare, MoreVertical, Paperclip, Pause,
  Play, Plus, RotateCcw, Scale, Send, ShieldCheck, Sparkles, Trash2,
  TriangleAlert, X, Zap,
} from "lucide-react";
import {
  EMPLOYEES, PURPOSE_KEYS, PURPOSES, purposeOf, roleOf,
  type Meeting, type Message, type Mode, type Purpose, type Speaker, type Summary,
} from "@/lib/types";

interface View {
  meeting: Meeting;
  waitingSpeaker: Speaker | null;
  waitingMs: number;
  canRetry: boolean;
  failedSpeaker: Speaker | null;
  error: string | null;
  mock: boolean;
}
interface HistoryItem { id: string; topic: string; mode: Mode; purpose?: Purpose; status: string; messageCount: number; createdAt: number }
/** PDF 解析文字只存在分頁 state，重新整理即消失，不寫 localStorage */
interface AttachmentState { id: string; fileName: string; pageCount: number; text: string; truncated: boolean }
const PDF_MAX_BYTES = 10 * 1024 * 1024;
const PDF_MAX_TEXT_CHARS = 60_000;
const PDF_MAX_FILES = 3;
interface ContinueFrom { id: string; topic: string; purpose?: Purpose }

const MODE_LABEL: Record<Mode, string> = { quick: "快速", standard: "標準", deep: "深入" };
const MODE_DESC: Record<Mode, string> = {
  quick: "一輪發言，簡短扼要",
  standard: "兩輪討論，回應與挑戰",
  deep: "三輪辯論，詳細深入",
};
const STATUS_LABEL: Record<string, string> = {
  running: "進行中", awaiting_factcheck: "待查證", awaiting_summary: "待總結", done: "已結束",
};

/** 瀏覽器端解析 PDF 成暫存附件（不送出、不上傳原檔）；usedChars 為已用字數額度 */
async function parseStagedPdf(file: File, usedChars: number): Promise<AttachmentState> {
  if (file.size > PDF_MAX_BYTES) throw new Error("PDF 最多 10MB，這份太大了，請壓縮或拆分後再試");
  if (usedChars >= PDF_MAX_TEXT_CHARS) throw new Error("附件文字已達上限，請先移除一份附件再上傳");
  const { parsePdfFile } = await import("./pdf-parse");
  const parsed = await parsePdfFile(file, PDF_MAX_TEXT_CHARS - usedChars);
  return {
    id: crypto.randomUUID(), fileName: file.name, pageCount: parsed.pageCount,
    text: parsed.text, truncated: parsed.truncated,
  };
}

/** 暫存待送附件 chips（尚未送出，可移除、不計入上傳份數） */
function StagedChips({ staged, uploading, onRemove }: {
  staged: AttachmentState[]; uploading: boolean; onRemove: (id: string) => void;
}) {
  if (staged.length === 0 && !uploading) return null;
  return (
    <>
      {staged.map((a) => (
        <span className="attachment-chip staged" key={a.id}>
          <FileText size={13} />
          <span className="attachment-chip-name">{a.fileName}</span>
          <span className="attachment-chip-meta">{a.pageCount} 頁{a.truncated ? " · 僅前段" : ""} · 待送出</span>
          <button aria-label={`移除待送附件 ${a.fileName}`} onClick={() => onRemove(a.id)}>
            <X size={13} />
          </button>
        </span>
      ))}
      {uploading && (
        <span className="attachment-chip staged">
          <Loader2 size={13} className="spin" />在瀏覽器解析 PDF 中…
        </span>
      )}
    </>
  );
}

const EMP: Record<Exclude<Speaker, "user">, { name: string; role: string; color: string; abbr?: string }> = {
  host: { name: "熊熊", role: "主持人 · 開場、控場、總結", color: "#d98a2b" },
  chatgpt: { name: "ChatGPT", role: "方案發想＋事實查證", color: "#0e9f7a", abbr: "GPT" },
  gemini: { name: "Gemini", role: "資訊整理與多角度比較", color: "#4a7ddb", abbr: "G" },
  claude: { name: "Claude", role: "邏輯與風險檢視", color: "#d97757", abbr: "C" },
  substitute: { name: "熊熊代班", role: "外部觀點與反方挑戰（原 Perplexity 座位）", color: "#7c5cbf" },
};
const ROSTER: Speaker[] = ["host", ...EMPLOYEES];

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, { headers: { "content-type": "application/json" }, ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `請求失敗（${res.status}）`);
  return data;
}

function fmtTime(ts: number) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function stanceClass(stance: string) {
  if (stance === "支持" || stance === "贊成") return "agree";
  if (stance === "反對") return "oppose";
  if (stance === "保留") return "reserve";
  return "";
}
function stanceLabel(stance: string) {
  return stance === "支持" ? "贊成" : stance;
}

function Avatar({ speaker, size, speaking = false }: { speaker: Speaker; size: number; speaking?: boolean }) {
  const style: React.CSSProperties = { width: size, height: size };
  if (speaker === "host") {
    return (
      <span className={`avatar bear${speaking ? " speaking" : ""}`} style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/xiongxiong.png" alt="熊熊" />
      </span>
    );
  }
  if (speaker === "substitute") {
    return (
      <span className={`avatar sub${speaking ? " speaking" : ""}`} style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/xiongxiong.png" alt="熊熊代班" />
        <span className="sub-badge">代班</span>
      </span>
    );
  }
  if (speaker === "user") {
    return (
      <span className="avatar" style={{ ...style, background: "var(--accent)", color: "var(--on-accent)", fontSize: size * 0.45 }}>
        主
      </span>
    );
  }
  const emp = EMP[speaker];
  const abbr = emp.abbr ?? "";
  return (
    <span
      className={`avatar emp${speaking ? " speaking" : ""}`}
      style={{
        ...style, background: emp.color,
        fontSize: size * (abbr.length > 1 ? 0.32 : 0.45),
        ["--ring" as string]: emp.color,
        ["--pulse-color" as string]: `${emp.color}73`,
        boxShadow: speaking ? undefined : "none",
      }}
    >
      {abbr}
    </span>
  );
}

function Badge({ speaker }: { speaker: Speaker }) {
  if (speaker === "substitute") return <span className="badge substitute">熊熊代班</span>;
  if (speaker === "chatgpt" || speaker === "gemini" || speaker === "claude")
    return <span className="badge connected">已串接</span>;
  return null;
}

/** 簡易富文字：段落、條列、編號、連結 */
function RichText({ text }: { text: string }) {
  const renderInline = (line: string, key: number) => {
    const parts: React.ReactNode[] = [];
    const re = /\[([^\]]+)\]\((https?:[^)\s]+)\)|(https?:\/\/[^\s）)]+)/g;
    let last = 0, m: RegExpExecArray | null, i = 0;
    while ((m = re.exec(line))) {
      if (m.index > last) parts.push(line.slice(last, m.index));
      const url = m[2] ?? m[3];
      parts.push(<a key={i++} href={url} target="_blank" rel="noreferrer">{m[1] ?? url}</a>);
      last = m.index + m[0].length;
    }
    if (last < line.length) parts.push(line.slice(last));
    return <span key={key}>{parts}</span>;
  };
  const blocks = text.split(/\n{2,}/).filter((b) => b.trim());
  return (
    <div className="bubble-body">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        const isList = lines.every((l) => /^([-*•]|\d+[.)、])\s*/.test(l));
        if (isList && lines.length > 0) {
          return (
            <ul key={bi}>
              {lines.map((l, li) => {
                const num = l.match(/^(\d+)[.)、]\s*/);
                const content = l.replace(/^([-*•]|\d+[.)、])\s*/, "");
                return (
                  <li key={li}>
                    {num ? <span className="num">{num[1]}.</span> : <span className="bullet">•</span>}
                    {renderInline(content, li)}
                  </li>
                );
              })}
            </ul>
          );
        }
        return <p key={bi}>{lines.map((l, li) => <span key={li}>{li > 0 && <br />}{renderInline(l, li)}</span>)}</p>;
      })}
    </div>
  );
}

export default function Page() {
  const [mock, setMock] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [continueFrom, setContinueFrom] = useState<ContinueFrom | null>(null);
  // 首頁隨會議建立的附件文字：只留在分頁，交給會議室即時傳送
  const [initialAttachments, setInitialAttachments] = useState<AttachmentState[]>([]);

  const loadHistory = useCallback(async () => {
    try { setHistory((await api("/api/meetings")).meetings); } catch (e) { setError(String((e as Error).message)); }
  }, []);

  // 輪詢/操作回應可能競態：忽略比目前畫面更舊的同一場會議 view，
  // 避免已插話/已建立的狀態被舊回應覆蓋（例如待總結按鈕消失）。
  const updateView = useCallback((v: View) => {
    setView((prev) =>
      !prev || prev.meeting.id !== v.meeting.id || v.meeting.updatedAt >= prev.meeting.updatedAt ? v : prev,
    );
  }, []);

  const openMeeting = useCallback(async (id: string) => {
    const v = await api(`/api/meetings/${id}`);
    localStorage.setItem("xiong_open_meeting", id);
    setInitialAttachments([]); // 附件文字不保存，重新開啟會議時已消失
    setView(v);
  }, []);

  useEffect(() => {
    api("/api/config").then((c) => { setMock(c.mock); setProblems(c.problems); }).catch(() => {});
    loadHistory();
    const openId = localStorage.getItem("xiong_open_meeting");
    if (openId) {
      openMeeting(openId).catch(() => localStorage.removeItem("xiong_open_meeting")).finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function closeMeeting() {
    localStorage.removeItem("xiong_open_meeting");
    setView(null);
    loadHistory();
  }

  if (loading) {
    return (
      <div className="loading">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/xiongxiong.png" alt="熊熊" />
        <p>熊熊正在開會議室的門…</p>
      </div>
    );
  }

  return (
    <>
      {mock && <div className="banner">模擬模式（MOCK_AI=1）：所有發言都是假的，僅供本機測試，正式部署請勿開啟。</div>}
      {problems.length > 0 && <div className="banner">會議室尚未設定完成：{problems.join("；")}。請參考 README 部署教學。</div>}
      {view
        ? <Room
            key={view.meeting.id}
            view={view} setView={updateView} onClose={closeMeeting} history={history} reloadHistory={loadHistory}
            onOpen={openMeeting} initialAttachments={initialAttachments}
            onContinue={(c) => { setContinueFrom(c); closeMeeting(); }}
          />
        : <Home
            history={history} error={error} onOpen={openMeeting} reload={loadHistory}
            continueFrom={continueFrom} setContinueFrom={setContinueFrom}
            onCreated={(v, atts) => {
              // 建立成功立即進入會議室（延續舊會議建立的新會議也一樣）
              localStorage.setItem("xiong_open_meeting", v.meeting.id);
              setContinueFrom(null); setInitialAttachments(atts); setView(v);
              loadHistory();
            }}
          />}
    </>
  );
}

function HistoryPanel({ history, currentId, onOpen, onContinue, reload }: {
  history: HistoryItem[]; currentId?: string;
  onOpen: (id: string) => void; onContinue: (c: ContinueFrom) => void; reload: () => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  async function remove(id: string) {
    await api(`/api/meetings/${id}`, { method: "DELETE" }).catch(() => {});
    setConfirmId(null);
    reload();
  }
  return (
    <section className="history-panel">
      <div className="history-title"><History size={18} />會議紀錄</div>
      {history.length === 0
        ? <p className="history-empty">還沒有會議紀錄，開一場試試吧。</p>
        : (
          <div className="history-list">
            {history.map((h) => (
              <div className={`history-item${h.id === currentId ? " current" : ""}`} key={h.id}>
                <button className="history-topic" onClick={() => onOpen(h.id)}>{h.topic}</button>
                <div className="history-meta">
                  <span>{fmtTime(h.createdAt)}</span>
                  <span>{MODE_LABEL[h.mode]}模式</span>
                  <span className="chip">{PURPOSES[h.purpose ?? "decision"].label}</span>
                  <span className="chip accent">{STATUS_LABEL[h.status] ?? h.status}</span>
                  <span>{h.messageCount} 則發言</span>
                </div>
                {confirmId === h.id ? (
                  <div className="history-confirm">
                    確定刪除這場會議？
                    <div className="row">
                      <button className="yes" onClick={() => remove(h.id)}>刪除</button>
                      <button className="no" onClick={() => setConfirmId(null)}>取消</button>
                    </div>
                  </div>
                ) : (
                  <div className="history-actions">
                    {h.status === "done" && (
                      <button className="continue" onClick={() => onContinue({ id: h.id, topic: h.topic, purpose: h.purpose ?? "decision" })}>
                        <MessageCircleReply size={13} />延續討論
                      </button>
                    )}
                    <button className="delete" onClick={() => setConfirmId(h.id)}>
                      <Trash2 size={13} />刪除
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
    </section>
  );
}

function Home({ history, error, onOpen, onCreated, reload, continueFrom, setContinueFrom }: {
  history: HistoryItem[]; error: string;
  onOpen: (id: string) => void; onCreated: (v: View, atts: AttachmentState[]) => void; reload: () => void;
  continueFrom: ContinueFrom | null; setContinueFrom: (c: ContinueFrom | null) => void;
}) {
  const [topic, setTopic] = useState("");
  const [mode, setMode] = useState<Mode>("standard");
  const [purpose, setPurpose] = useState<Purpose>("decision");
  const [showDetail, setShowDetail] = useState(false);
  const [detail, setDetail] = useState({ background: "", goal: "", constraints: "", desired: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [staged, setStaged] = useState<AttachmentState[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attachErr, setAttachErr] = useState("");
  const homeFileRef = useRef<HTMLInputElement>(null);

  async function stagePdf(file: File) {
    setAttachErr("");
    if (staged.length >= PDF_MAX_FILES) { setAttachErr(`每場會議最多 ${PDF_MAX_FILES} 份 PDF 附件`); return; }
    setUploading(true);
    try {
      const used = staged.reduce((n, a) => n + a.text.length, 0);
      const att = await parseStagedPdf(file, used);
      setStaged((prev) => [...prev, att]);
    } catch (e) { setAttachErr((e as Error).message); } finally { setUploading(false); }
  }

  useEffect(() => {
    if (continueFrom) {
      setTopic(continueFrom.topic);
      if (continueFrom.purpose) setPurpose(continueFrom.purpose); // 延續舊會議沿用原目的
    }
  }, [continueFrom]);

  async function create() {
    setBusy(true); setErr("");
    try {
      const created = await api("/api/meetings", {
        method: "POST",
        body: JSON.stringify({
          topic, mode, purpose, ...detail, continueFromId: continueFrom?.id,
          // 議題與附件一起建立：只送中繼資料，文字留在分頁即時傳送
          attachments: staged.map((a) => ({
            fileName: a.fileName, pageCount: a.pageCount,
            charCount: a.text.length, truncated: a.truncated,
          })),
        }),
      });
      // POST 已回傳完整 view：直接進會議室，不再二次 GET；
      // 舊版回應只有 meeting 時也組出 view 保底，避免已建立卻停在首頁。
      const createdView: View = created.meeting
        ? {
            waitingSpeaker: null, waitingMs: 0, canRetry: false,
            failedSpeaker: null, error: null, mock: false, ...created,
          }
        : created;
      onCreated(createdView, staged);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const modeIcons: Record<Mode, React.ReactNode> = {
    quick: <Zap size={20} />, standard: <MessagesSquare size={20} />, deep: <Flame size={20} />,
  };
  const purposeIcons: Record<Purpose, React.ReactNode> = {
    reading: <BookOpen size={20} />, decision: <Compass size={20} />,
    risk: <TriangleAlert size={20} />, brainstorm: <Lightbulb size={20} />,
  };

  return (
    <main className="home">
      <div className="home-grid">
        <div>
          <div className="hero">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/xiongxiong.png" alt="熊熊" />
            <div>
              <h1>今天要開什麼會？</h1>
              <p>熊熊主持，ChatGPT、Gemini、Claude 與熊熊代班依序發言、互相挑戰；查證與總結由你按下按鈕才執行，最後整理成總結卡。不用註冊，開一場試試。</p>
            </div>
          </div>

          <section className="form-card">
            {continueFrom && (
              <div className="continue-bar">
                <MessageCircleReply size={16} />
                <span>延續上一場會議「{continueFrom.topic}」繼續討論，員工會先看過之前的結論與待辦。</span>
                <button onClick={() => setContinueFrom(null)} aria-label="取消延續"><X size={16} /></button>
              </div>
            )}
            <label className="form-label" htmlFor="topic">會議議題</label>
            <input id="topic" className="topic-input" placeholder="輸入議題，例如：週末要去爬山還是看電影？" value={topic}
              maxLength={200} onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && topic.trim() && !busy && create()} />
            <span className="form-label mode-label">會議模式</span>
            <div className="modes">
              {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
                <button key={m} className={`mode-card${mode === m ? " on" : ""}`} onClick={() => setMode(m)}>
                  {modeIcons[m]}
                  <span className="mode-name">{MODE_LABEL[m]}模式</span>
                  <span className="mode-desc">{MODE_DESC[m]}</span>
                </button>
              ))}
            </div>
            <span className="form-label mode-label">會議目的</span>
            <div className="purposes">
              {PURPOSE_KEYS.map((k) => (
                <button key={k} className={`mode-card${purpose === k ? " on" : ""}`} onClick={() => setPurpose(k)}>
                  {purposeIcons[k]}
                  <span className="mode-name">{PURPOSES[k].label}</span>
                  <span className="mode-desc">{PURPOSES[k].desc}</span>
                </button>
              ))}
            </div>
            <button className={`detail-toggle${showDetail ? " open" : ""}`} onClick={() => setShowDetail(!showDetail)}>
              詳細設定{staged.length > 0 && !showDetail ? `（已附 ${staged.length} 份 PDF）` : ""}<ChevronDown size={16} />
            </button>
            {showDetail && (
              <div className="detail-grid">
                {([
                  ["background", "背景", "補充議題背景…"],
                  ["goal", "目標", "這場會議想達成什麼…"],
                  ["constraints", "限制", "預算、時間等限制…"],
                  ["desired", "希望產出", "希望最後得到什麼…"],
                ] as const).map(([key, label, ph]) => (
                  <div className="detail-field" key={key}>
                    <label htmlFor={`detail-${key}`}>{label}</label>
                    <textarea id={`detail-${key}`} rows={2} placeholder={ph} value={detail[key]}
                      maxLength={1000} onChange={(e) => setDetail({ ...detail, [key]: e.target.value })} />
                  </div>
                ))}
                <div className="detail-field detail-attach">
                  <label>PDF 附件（全體員工都會讀）</label>
                  <div className="home-attach-row">
                    <button className="home-attach-btn" disabled={uploading || staged.length >= PDF_MAX_FILES}
                      onClick={() => homeFileRef.current?.click()}>
                      {uploading ? <Loader2 size={15} className="spin" /> : <Paperclip size={15} />}
                      上傳 PDF（最多 {PDF_MAX_FILES} 份、每份 10MB、50 頁）
                    </button>
                    <input ref={homeFileRef} type="file" accept="application/pdf,.pdf" hidden
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) stagePdf(f); }} />
                  </div>
                  {(staged.length > 0 || uploading) && (
                    <div className="attachment-chips home">
                      <StagedChips staged={staged} uploading={uploading}
                        onRemove={(id) => setStaged((prev) => prev.filter((x) => x.id !== id))} />
                    </div>
                  )}
                  <span className="attachment-privacy">
                    檔案只在你的瀏覽器解析，不上傳伺服器；解析文字僅供本場會議即時使用，不保存。按「開始開會」時與議題一起送出。
                  </span>
                  {attachErr && <span className="input-error">{attachErr}</span>}
                </div>
              </div>
            )}
            <button className="start-btn" disabled={busy || uploading || !topic.trim()} onClick={create}>
              {busy ? <Loader2 size={19} className="spin" /> : <Sparkles size={19} />}
              {busy ? "正在召集員工…" : "開始開會"}
            </button>
            {(err || error) && <p className="form-error">{err || error}</p>}
          </section>

          <section className="roster">
            <h2>員工名單</h2>
            <p className="roster-sub">ChatGPT、Gemini、Claude 已串接真實 API；熊熊代班坐在原 Perplexity 座位。職責會依會議目的切換，目前是「{PURPOSES[purpose].label}」分工。</p>
            <div className="roster-grid">
              {ROSTER.map((s) => (
                <div className="emp-card" key={s}
                  style={s !== "host" ? { borderTop: `3px solid ${EMP[s as Exclude<Speaker, "user">].color}` } : undefined}>
                  <div className="emp-card-top">
                    <Avatar speaker={s} size={44} />
                    <Badge speaker={s} />
                  </div>
                  <div className="emp-name">{EMP[s as Exclude<Speaker, "user">].name}</div>
                  <div className="emp-role">{roleOf(s, purpose)}</div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="home-history">
          <HistoryPanel history={history} onOpen={onOpen} reload={reload}
            onContinue={(c) => { setContinueFrom(c); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
        </div>
      </div>
    </main>
  );
}

function SummaryCard({ summary, purpose }: { summary: Summary; purpose: Purpose }) {
  const L = PURPOSES[purpose].summaryLabels;
  return (
    <div className="summary-card">
      <div className="summary-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/xiongxiong.png" alt="熊熊" />
        <div>
          <div className="summary-title">會議總結卡</div>
          <div className="summary-sub">熊熊主持整理 · {PURPOSES[purpose].label}</div>
        </div>
      </div>
      <div className="summary-body">
        <section className="summary-section">
          <h4><Flag size={16} />{L.conclusion}</h4>
          <p className="summary-conclusion">{summary.conclusion}</p>
        </section>
        {summary.consensus.length > 0 && (
          <section className="summary-section">
            <h4><Handshake size={16} />{L.consensus}</h4>
            <ul className="summary-list">{summary.consensus.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </section>
        )}
        {summary.disagreements.length > 0 && (
          <section className="summary-section">
            <h4><Scale size={16} />{L.disagreements}</h4>
            <div className="disagree-list">
              {summary.disagreements.map((x, i) => <div className="disagree-item" key={i}>{x}</div>)}
            </div>
          </section>
        )}
        {summary.recommendation && (
          <section className="summary-section">
            <h4><Lightbulb size={16} />{L.recommendation}</h4>
            <p className="summary-text">{summary.recommendation}</p>
          </section>
        )}
        {summary.risks.length > 0 && (
          <section className="summary-section">
            <h4><TriangleAlert size={16} />{L.risks}</h4>
            <ul className="summary-list">{summary.risks.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </section>
        )}
        {summary.nextActions.length > 0 && (
          <section className="summary-section">
            <h4><ListChecks size={16} />{L.nextActions}</h4>
            <div className="todo-list">
              {summary.nextActions.map((x, i) => {
                const owner = x.match(/^(.{1,12}?)[：:]\s*(.+)$/);
                return (
                  <div className="todo-item" key={i}>
                    <span className="todo-box" />
                    <span>{owner ? owner[2] : x}</span>
                    {owner && <span className="owner">{owner[1]}</span>}
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {PURPOSES[purpose].showStances && summary.stances.length > 0 && (
          <section className="summary-section stances">
            <h4>員工最終立場</h4>
            <div className="stance-grid">
              {summary.stances.map((s) => (
                <div className="stance-cell" key={s.speaker}
                  style={{ borderTop: `3px solid ${EMP[s.speaker as Exclude<Speaker, "user">].color}` }}>
                  <div className="stance-cell-top">
                    <span className="stance-name">{EMP[s.speaker as Exclude<Speaker, "user">].name}</span>
                    <span className={`stance-chip ${stanceClass(s.stance)}`}>{stanceLabel(s.stance)}</span>
                  </div>
                  <div className="stance-note">{s.note}</div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function Room({ view, setView, onClose, history, reloadHistory, onOpen, onContinue, initialAttachments }: {
  view: View; setView: (v: View) => void; onClose: () => void;
  history: HistoryItem[]; reloadHistory: () => void;
  onOpen: (id: string) => void; onContinue: (c: ContinueFrom) => void;
  initialAttachments: AttachmentState[];
}) {
  const m = view.meeting;
  const purpose = purposeOf(m);
  const [draft, setDraft] = useState(() => localStorage.getItem(`xiong_draft_${m.id}`) ?? "");
  const [showMentions, setShowMentions] = useState(false);
  const [menu, setMenu] = useState(false);
  const [showTopic, setShowTopic] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState("");
  const [reconnect, setReconnect] = useState(false);
  const [err, setErr] = useState("");
  // 已送出、生效中的附件（員工發言即時帶上）；首頁建立時附上的直接生效
  const [attachments, setAttachments] = useState<AttachmentState[]>(initialAttachments);
  // 暫存待送附件：選檔解析後先放這裡，按送出才與文字一併送出（聊天室式操作）
  const [staged, setStaged] = useState<AttachmentState[]>([]);
  const [uploading, setUploading] = useState(false);
  const [attachNotice, setAttachNotice] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentsRef = useRef<AttachmentState[]>([]);
  attachmentsRef.current = attachments;
  const advancing = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 是否貼在底部：只有貼底時新訊息才自動捲到底，使用者往上捲後不打擾
  const stickBottomRef = useRef(true);
  const suppressScrollRef = useRef(0);
  const prevMsgCountRef = useRef<number | null>(null);
  const [showJumpBottom, setShowJumpBottom] = useState(false);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const el = scrollRef.current;
    if (!el) return;
    stickBottomRef.current = true;
    setShowJumpBottom(false);
    suppressScrollRef.current = Date.now() + 700;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const onMessagesScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (dist < 120) {
      stickBottomRef.current = true;
      setShowJumpBottom(false);
    } else if (Date.now() > suppressScrollRef.current) {
      stickBottomRef.current = false;
    }
  };
  const viewRef = useRef(view);
  viewRef.current = view;

  const act = useCallback(async (action: string, extra: Record<string, unknown> = {}): Promise<any> => {
    // 員工發言/查證/總結即時帶上附件文字；伺服器只用於組 prompt，不保存
    const withAttachments = ["advance", "retry", "summarize", "factcheck"].includes(action)
      ? { attachments: attachmentsRef.current.map((a) => ({ fileName: a.fileName, text: a.text, truncated: a.truncated })) }
      : {};
    const v = await api(`/api/meetings/${m.id}`, { method: "POST", body: JSON.stringify({ action, ...withAttachments, ...extra }) });
    if (v.meeting) setView(v);
    return v;
  }, [m.id, setView]);

  // 輪詢會議狀態；需要推進時呼叫 advance（伺服器佇列決定順序）
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (stop || advancing.current) return;
      const cur = viewRef.current;
      const cm = cur.meeting;
      const hasPending = cm.queue.some((s) => s.state === "pending");
      const hasFailed = cm.queue.some((s) => s.state === "failed");
      try {
        // 暫存附件期間會議照常推進；附件按送出後才生效
        if (!cm.paused && cm.status !== "done" && hasPending && !cur.waitingSpeaker && !hasFailed) {
          advancing.current = true;
          try { await act("advance"); } finally { advancing.current = false; }
        } else {
          setView(await api(`/api/meetings/${cm.id}`));
        }
        setReconnect(false);
      } catch { setReconnect(true); }
    };
    const t = setInterval(tick, 2500);
    tick();
    return () => { stop = true; clearInterval(t); };
  }, [act, setView]);

  useEffect(() => { reloadHistory(); }, [m.status, reloadHistory]);

  useEffect(() => {
    const prev = prevMsgCountRef.current;
    prevMsgCountRef.current = m.messages.length;
    if (prev === null) {
      scrollToBottom("auto"); // 首次進入會議室直接到最新訊息
    } else if (stickBottomRef.current) {
      scrollToBottom("smooth");
    } else if (m.messages.length > prev) {
      setShowJumpBottom(true); // 使用者在看舊訊息：不拉走畫面，只提示有新訊息
    }
  }, [m.messages.length, view.waitingSpeaker, m.summary, scrollToBottom]);

  useEffect(() => { localStorage.setItem(`xiong_draft_${m.id}`, draft); }, [draft, m.id]);

  async function interject() {
    if ((!draft.trim() && staged.length === 0) || uploading) return;
    setErr("");
    const sending = staged;
    try {
      // 文字與暫存附件一併送出；失敗時輸入與附件都保留，不會消失
      await act("interject", {
        text: draft.trim(),
        attachmentMeta: sending.map((a) => ({
          fileName: a.fileName, pageCount: a.pageCount,
          charCount: a.text.length, truncated: a.truncated,
        })),
      });
      if (sending.length > 0) {
        setAttachments((prev) => [...prev, ...sending]);
        setStaged([]);
        // 已有員工發言（或已待查證/待總結/結束）才送附件時講清楚：不回溯，後續才讀
        const cm = viewRef.current.meeting;
        const someoneSpoke = cm.messages.some((x) => x.kind === "employee" || x.kind === "factcheck");
        if (someoneSpoke || cm.status !== "running") {
          setAttachNotice("附件已送出：後續發言、追問、查證與總結會讀取這份文件；已經發言完的員工沒有讀到，想聽他們的看法可用 @ 追問。");
        }
      }
      setDraft(""); setShowMentions(false);
      requestAnimationFrame(() => scrollToBottom("smooth")); // 自己送出，捲到底看回答
    } catch (e) { setErr((e as Error).message); }
  }

  /** 選檔只解析並暫存，不送出；按送出才與文字一併送（移除暫存不計份數） */
  async function stagePdf(file: File) {
    setErr("");
    if ((m.uploadCount ?? 0) + staged.length >= PDF_MAX_FILES) {
      setErr(`每場會議最多 ${PDF_MAX_FILES} 份 PDF 附件`); return;
    }
    setUploading(true);
    try {
      const used = attachments.reduce((n, a) => n + a.text.length, 0)
        + staged.reduce((n, a) => n + a.text.length, 0);
      const att = await parseStagedPdf(file, used);
      setStaged((prev) => [...prev, att]);
    } catch (e) { setErr((e as Error).message); } finally { setUploading(false); }
  }

  /** 複製紀錄維持文字版 */
  async function copyRecord() {
    const { text } = await act("export");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    setMenu(false);
  }

  /** 匯出紀錄：整理過的 PDF（完整版/精簡版），瀏覽器端產生直接下載 */
  async function exportPdf(kind: "full" | "brief") {
    if (kind === "brief" && !m.summary) {
      setExportErr("尚未產生總結，請先產生總結再匯出精簡版；或改匯出完整版。");
      return;
    }
    setExporting(true);
    setExportErr("");
    try {
      const { downloadMeetingPdf } = await import("./export-pdf");
      await downloadMeetingPdf(m, kind);
      setShowExport(false);
    } catch (e) {
      // 保留原始錯誤供除錯（不含會議內容），畫面顯示友善訊息
      console.error("[export-pdf] PDF 產生失敗", e);
      setExportErr((e as Error).message || "PDF 產生失敗，請再試一次；也可以改用「複製紀錄」貼上文字版。");
    } finally {
      setExporting(false);
    }
  }

  async function deleteMeeting() {
    await api(`/api/meetings/${m.id}`, { method: "DELETE" }).catch(() => {});
    onClose();
  }

  const waitingStep = m.queue.find((s) => s.state === "waiting");
  const nextStep = m.queue.find((s) => s.state === "pending");
  const pendingInterjections = m.queue.filter((s) => s.type === "interjection" && s.state === "pending").length;
  const summarizing = waitingStep?.type === "summary";
  // 已有總結卡且卡後有新敘述/回答、佇列已清空時，即使 status 因舊資料或競態停在 done，
  // 也要顯示待總結提示塊讓使用者點「重新總結」（header/手機選單按鈕本來就常駐）。
  const queueActive = m.queue.some((s) => s.state === "pending" || s.state === "waiting" || s.state === "failed");
  const lastSummaryIdx = m.messages.map((x) => x.kind).lastIndexOf("summary");
  const hasPostSummaryMessages = lastSummaryIdx >= 0 && m.messages.length > lastSummaryIdx + 1;
  const showSummaryPrompt =
    m.status === "awaiting_summary" || (!!m.summary && hasPostSummaryMessages && !queueActive);

  const stateOf = (s: Speaker): { text: string; active: boolean } => {
    if (waitingStep?.speaker === s) {
      if (s === "host") return { text: waitingStep.type === "interjection" ? "回答中" : "主持中", active: true };
      if (waitingStep.type === "factcheck") return { text: "查證中", active: true };
      return { text: "發言中", active: true };
    }
    if (nextStep?.speaker === s && m.status !== "done") return { text: "下一位", active: false };
    if (s === "chatgpt" && m.status === "awaiting_factcheck")
      return { text: "待查證", active: false };
    if (m.messages.some((x) => x.speaker === s)) return { text: "已發言", active: false };
    return { text: "等待中", active: false };
  };

  const progress = m.paused ? "已暫停" : showSummaryPrompt && m.status === "done" ? "待總結" : STATUS_LABEL[m.status];
  const subtitle = `${PURPOSES[purpose].label} · ${MODE_LABEL[m.mode]}模式 · ${progress} · ChatGPT、Gemini、Claude 已串接`;

  const topicDetail = (
    <dl>
      <div><dt>議題</dt><dd>{m.topic}</dd></div>
      <div><dt>會議目的</dt><dd>{PURPOSES[purpose].label}（{PURPOSES[purpose].desc}）</dd></div>
      {m.background && <div><dt>背景</dt><dd>{m.background}</dd></div>}
      {m.goal && <div><dt>目標</dt><dd>{m.goal}</dd></div>}
      {m.constraints && <div><dt>限制</dt><dd>{m.constraints}</dd></div>}
      {m.desired && <div><dt>希望產出</dt><dd>{m.desired}</dd></div>}
      {!m.background && !m.goal && !m.constraints && !m.desired && (
        <div><dt>詳細設定</dt><dd>未填寫</dd></div>
      )}
    </dl>
  );

  const mentionPills = ["@熊熊 ", "@ChatGPT ", "@Gemini ", "@Claude ", "@熊熊代班 "].map((t) => (
    <button key={t} className="mention-pill"
      onClick={() => setDraft(t + draft.replace(/^@\S+\s*/, ""))}>{t.trim()}</button>
  ));

  const renderMessage = (msg: Message) => {
    // 總結卡依訊息時間位置呈現，之後的插話與回答接在卡片後面，不釘底
    if (msg.kind === "summary") {
      const s = msg.summary ?? m.summary;
      return s ? <SummaryCard key={msg.id} summary={s} purpose={purpose} /> : null;
    }
    if (msg.kind === "attachment") {
      const a = msg.attachment;
      return (
        <div key={msg.id} className="msg user">
          <Avatar speaker="user" size={36} />
          <div className="msg-content">
            <div className="msg-meta">
              <span className="msg-name">主席（你）</span>
              <span>{fmtTime(msg.createdAt)}</span>
            </div>
            <div className="bubble attachment-card">
              <FileText size={22} />
              <div className="attachment-info">
                <div className="attachment-name">{a?.fileName ?? msg.content}</div>
                <div className="attachment-meta">
                  {a ? `${a.pageCount} 頁 · 約 ${a.charCount.toLocaleString()} 字${a.truncated ? " · 內容過長，僅讀取前段" : ""}` : ""}
                </div>
                <div className="attachment-note">檔案只在你的瀏覽器解析，不上傳伺服器；解析文字僅供本場會議即時使用，不保存</div>
              </div>
            </div>
          </div>
        </div>
      );
    }
    if (msg.speaker === "user") {
      const isQueued = pendingInterjections > 0 && msg === [...m.messages].reverse().find((x) => x.speaker === "user");
      return (
        <div key={msg.id} className="msg user">
          <Avatar speaker="user" size={36} />
          <div className="msg-content">
            <div className="msg-meta">
              {isQueued && <span className="chip accent">排隊中</span>}
              <span className="msg-name">主席（你）</span>
              <span>{fmtTime(msg.createdAt)}</span>
            </div>
            <div className="bubble user"><RichText text={msg.content} /></div>
          </div>
        </div>
      );
    }
    const emp = EMP[msg.speaker as Exclude<Speaker, "user">];
    const isFactcheck = msg.kind === "factcheck";
    return (
      <div key={msg.id} className="msg">
        <Avatar speaker={msg.speaker} size={36} />
        <div className="msg-content">
          <div className="msg-meta">
            <span className="msg-name">{emp.name}</span>
            <span className="msg-role">{roleOf(msg.speaker, purpose)}</span>
            {msg.speaker === "substitute" && <Badge speaker="substitute" />}
            {isFactcheck
              ? <span className="chip factcheck"><ShieldCheck size={12} />查證報告（網路查證）</span>
              : <span className="chip">{msg.kind === "host" ? "主持" : "發言"}</span>}
            {PURPOSES[purpose].showStances && msg.stance && <span className={`stance-chip ${stanceClass(msg.stance)}`}>{stanceLabel(msg.stance)}</span>}
            <span>{fmtTime(msg.createdAt)}</span>
          </div>
          <div className={`bubble${isFactcheck ? " factcheck" : ""}`}
            style={msg.speaker !== "host" ? { borderTop: `3px solid ${emp.color}` } : undefined}>
            <RichText text={msg.content} />
            {msg.sources && msg.sources.length > 0 && (
              <ul className="sources">
                {msg.sources.map((s, i) => (
                  <li key={i}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="room">
      <header className="room-header">
        <div className="room-header-inner">
          <button className="back-btn" onClick={onClose} aria-label="返回會議列表">
            <ArrowLeft size={18} /><span className="back-label">會議列表</span>
          </button>
          <div className="room-title-wrap">
            <div className="room-title">{m.topic}</div>
            <div className="room-subtitle">{subtitle}</div>
          </div>
          <div className="header-actions">
            <button className="btn-pause" onClick={() => act("pause", { paused: !m.paused })}>
              {m.paused ? <Play size={16} /> : <Pause size={16} />}
              {m.paused ? "繼續會議" : "暫停會議"}
            </button>
            {m.status === "awaiting_factcheck" && (
              <button className="btn-factcheck" onClick={() => act("factcheck")}>
                <ShieldCheck size={16} />執行查證
              </button>
            )}
            <button className="btn-summarize" onClick={() => act("summarize")}>
              <Sparkles size={16} />{m.summary ? "重新總結" : "產生總結"}
            </button>
          </div>
          <div className="menu-wrap">
            <button className="menu-btn" onClick={() => { setMenu(!menu); setConfirmDelete(false); }} aria-label="會議選單">
              <MoreVertical size={20} />
            </button>
            {menu && (
              <div className="mobile-menu">
                <div className="menu-head">{subtitle}</div>
                <button onClick={() => { act("pause", { paused: !m.paused }); setMenu(false); }}>
                  {m.paused ? <Play size={17} /> : <Pause size={17} />}{m.paused ? "繼續會議" : "暫停會議"}
                </button>
                {m.status === "awaiting_factcheck" && (
                  <button className="accent" onClick={() => { act("factcheck"); setMenu(false); }}>
                    <ShieldCheck size={17} />執行查證
                  </button>
                )}
                <button className="accent" onClick={() => { act("summarize"); setMenu(false); }}>
                  <Sparkles size={17} />{m.summary ? "重新總結" : "產生總結"}
                </button>
                <button onClick={() => { setShowTopic(true); setMenu(false); }}>
                  <MessagesSquare size={17} />議題設定
                </button>
                <button onClick={() => { setShowExport(true); setExportErr(""); setMenu(false); }}><Download size={17} />匯出紀錄</button>
                <button onClick={copyRecord}><ListChecks size={17} />{copied ? "已複製" : "複製紀錄"}</button>
                <button className="accent" onClick={() => onContinue({ id: m.id, topic: m.topic, purpose })}>
                  <MessageCircleReply size={17} />延續討論
                </button>
                {confirmDelete ? (
                  <button className="danger" onClick={deleteMeeting}>
                    <Trash2 size={17} />確定刪除這場會議？
                  </button>
                ) : (
                  <button className="danger" onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={17} />刪除會議
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="room-main">
        <aside className="room-history">
          <HistoryPanel history={history} currentId={m.id} onOpen={onOpen} reload={reloadHistory}
            onContinue={onContinue} />
        </aside>

        <section className="chat-col">
          <div className="seat-bar">
            <div className="seat-bar-inner">
              {ROSTER.map((s) => {
                const st = stateOf(s);
                return (
                  <div className="seat" key={s}>
                    <Avatar speaker={s} size={48} speaking={waitingStep?.speaker === s} />
                    <span className="seat-name">{EMP[s as Exclude<Speaker, "user">].name}</span>
                    <span className={`seat-state${st.active ? " active" : ""}`}>{st.text}</span>
                    <Badge speaker={s} />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="action-bar">
            <div className="action-bar-inner">
              <div className="action-row">
                <button className="action-btn" onClick={() => setShowTopic(!showTopic)}>
                  <MessagesSquare size={13} />議題設定
                </button>
                <button className="action-btn" onClick={() => { setShowExport(true); setExportErr(""); setMenu(false); }}>
                  <Download size={13} />匯出紀錄
                </button>
                <button className="action-btn" onClick={copyRecord}>
                  <ListChecks size={13} />{copied ? "已複製" : "複製紀錄"}
                </button>
                <button className="action-btn accent" onClick={() => onContinue({ id: m.id, topic: m.topic, purpose })}>
                  <MessageCircleReply size={13} />延續討論
                </button>
                {confirmDelete ? (
                  <>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>確定刪除這場會議？</span>
                    <button className="action-btn" style={{ background: "#e11d48", color: "#fff", boxShadow: "none" }}
                      onClick={deleteMeeting}>刪除</button>
                    <button className="action-btn" onClick={() => setConfirmDelete(false)}>取消</button>
                  </>
                ) : (
                  <button className="action-btn plain" onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={13} />刪除會議
                  </button>
                )}
              </div>
              {showTopic && <div className="topic-detail">{topicDetail}</div>}
            </div>
          </div>

          <div className="messages" ref={scrollRef} onScroll={onMessagesScroll}
            onWheel={(e) => { if (e.deltaY < 0) { suppressScrollRef.current = 0; stickBottomRef.current = false; } }}
            onTouchStart={() => { suppressScrollRef.current = 0; }}
            onClick={() => menu && setMenu(false)}>
            <div className="messages-inner">
              {m.messages.map(renderMessage)}
              {/* 舊會議相容：只有總結物件、沒有總結訊息時才在末端補顯示（伺服器會補上訊息位置） */}
              {m.summary && !m.messages.some((x) => x.kind === "summary") && (
                <SummaryCard summary={m.summary} purpose={purpose} />
              )}

              {summarizing ? (
                <div className="typing">
                  <Avatar speaker="host" size={36} speaking />
                  <div className="typing-bubble">
                    熊熊正在整理總結卡…
                    <span className="typing-dots"><span /><span /><span /></span>
                  </div>
                </div>
              ) : view.waitingSpeaker && (
                <div className="typing">
                  <Avatar speaker={view.waitingSpeaker} size={36} speaking />
                  <div className="typing-bubble">
                    {waitingStep?.type === "factcheck"
                      ? "ChatGPT 查證中（網路搜尋）"
                      : `${EMP[view.waitingSpeaker as Exclude<Speaker, "user">].name} 發言中${view.waitingSpeaker === "host" || view.waitingSpeaker === "substitute" ? "" : "（真實 API）"}`}
                    <span className="typing-dots"><span /><span /><span /></span>
                  </div>
                </div>
              )}

              {m.paused && m.status !== "done" && (
                <div className="notice paused">
                  會議已暫停 <span className="dim">員工會停在目前進度，按繼續後接著發言。</span>
                  <button className="notice-btn" onClick={() => act("pause", { paused: false })}>繼續會議</button>
                </div>
              )}

              {m.status === "awaiting_factcheck" && (
                <div className="await-summary">
                  <div className="await-title">員工都發言完畢了</div>
                  <div className="await-desc">
                    要先讓 ChatGPT 執行事實查證嗎？也可以跳過查證，直接產生總結。
                  </div>
                  <div className="await-actions">
                    <button onClick={() => act("factcheck")}>
                      <ShieldCheck size={16} />執行查證
                    </button>
                    <button className="secondary" onClick={() => act("summarize")}>直接產生總結</button>
                  </div>
                </div>
              )}

              {showSummaryPrompt && (
                <div className="await-summary">
                  <div className="await-title">{m.summary ? "有新的發言" : "員工都發言完畢了"}</div>
                  <div className="await-desc">
                    {m.summary
                      ? "有新的發言，你可以讓熊熊重新整理總結卡。"
                      : m.messages.some((x) => x.kind === "factcheck")
                        ? "查證報告也完成了，按下按鈕讓熊熊整理成總結卡。"
                        : "按下按鈕讓熊熊整理成總結卡。"}
                  </div>
                  <button onClick={() => act("summarize")}>{m.summary ? "重新總結" : "產生總結"}</button>
                </div>
              )}

              {reconnect && (
                <div className="notice wait">連線中斷，正在重新連接…（你的輸入不會消失）</div>
              )}
              {view.error && (
                <div className="notice error">
                  {view.failedSpeaker
                    ? `${EMP[view.failedSpeaker as Exclude<Speaker, "user">].name} 的回覆失敗：${view.error}`
                    : view.error}
                  {view.failedSpeaker && (
                    <button className="notice-btn" onClick={() => act("retry")}>
                      重新呼叫 {EMP[view.failedSpeaker as Exclude<Speaker, "user">].name}
                    </button>
                  )}
                </div>
              )}
              {!view.error && view.canRetry && view.waitingSpeaker && (
                <div className="notice wait">
                  {EMP[view.waitingSpeaker as Exclude<Speaker, "user">].name} 已經等了一陣子，可能呼叫遺失了。
                  <button className="notice-btn" onClick={() => act("retry")}>
                    重新呼叫 {EMP[view.waitingSpeaker as Exclude<Speaker, "user">].name}
                  </button>
                </div>
              )}
            </div>
          </div>

          {showJumpBottom && (
            <button className="jump-bottom" onClick={() => scrollToBottom("smooth")}>
              <ArrowDown size={14} />有新訊息，回到底部
            </button>
          )}

          <div className="input-area">
            <div className="input-inner">
              <div className="mention-row">
                <span className="mention-label">指定回答：</span>
                {mentionPills}
                <span className="mention-note">（@Perplexity 也會找熊熊代班）</span>
                {pendingInterjections > 0 && (
                  <span className="queue-count">{pendingInterjections} 個問題排隊中</span>
                )}
              </div>
              <div className={`mention-row mobile${showMentions ? " show" : ""}`}>
                {mentionPills}
                <span className="mention-note">（@Perplexity 也會找熊熊代班）</span>
              </div>
              {err && <div className="input-error">{err}</div>}
              {(attachments.length > 0 || staged.length > 0 || uploading) && (
                <div className="attachment-chips">
                  {attachments.map((a) => (
                    <span className="attachment-chip" key={a.id}>
                      <FileText size={13} />
                      <span className="attachment-chip-name">{a.fileName}</span>
                      <span className="attachment-chip-meta">{a.pageCount} 頁{a.truncated ? " · 僅前段" : ""} · 生效中</span>
                      <button aria-label={`移除附件 ${a.fileName}`}
                        onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}>
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                  <StagedChips staged={staged} uploading={uploading}
                    onRemove={(id) => setStaged((prev) => prev.filter((x) => x.id !== id))} />
                  <span className="attachment-privacy">
                    檔案只在你的瀏覽器解析，不上傳伺服器；解析文字僅供本場會議即時使用，不保存
                    {staged.length > 0 ? "。待送出的附件會在你按下送出時與文字一併送出" : ""}
                  </span>
                  {attachNotice && <span className="attachment-privacy">{attachNotice}</span>}
                </div>
              )}
              <div className="input-row">
                <button className={`at-btn${showMentions ? " on" : ""}`}
                  onClick={() => setShowMentions(!showMentions)} aria-label="指定員工回答">@</button>
                <button className="attach-btn"
                  disabled={uploading || (m.uploadCount ?? 0) + staged.length >= PDF_MAX_FILES}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="上傳 PDF 附件" title="上傳 PDF（最多 10MB、50 頁；檔案只在你的瀏覽器解析，不上傳伺服器；按送出時與文字一併送出）">
                  {uploading ? <Loader2 size={18} className="spin" /> : <Paperclip size={18} />}
                </button>
                <input ref={fileInputRef} type="file" accept="application/pdf,.pdf" hidden
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) stagePdf(f); }} />
                <textarea rows={2} value={draft} maxLength={500}
                  placeholder={m.status === "done" ? "繼續追問…" : "隨時插話追問…"}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); interject(); } }} />
                <button className="send-btn" disabled={uploading || (!draft.trim() && staged.length === 0)} onClick={interject}>
                  <Send size={17} />插話
                </button>
              </div>
            </div>
          </div>
        </section>

        <aside className="room-side">
          <div className="side-title">員工分工</div>
          <div className="side-list">
            {ROSTER.map((s) => (
              <div className="side-row" key={s}>
                <Avatar speaker={s} size={36} speaking={waitingStep?.speaker === s} />
                <div className="side-info">
                  <div className="side-name">
                    {EMP[s as Exclude<Speaker, "user">].name}
                    <Badge speaker={s} />
                  </div>
                  <div className="side-role">{roleOf(s, purpose)}</div>
                </div>
                <span className="side-state">{stateOf(s).text}</span>
              </div>
            ))}
          </div>
          <div className="side-note">
            ChatGPT、Gemini、Claude 是真實串接的 API；熊熊代班坐在原 Perplexity 座位，由熊熊親自發言挑戰共識，不是 Perplexity 本人。員工職責依本場目的「{PURPOSES[purpose].label}」分工。事實查證與總結都由主席按下按鈕才執行，查證報告由 ChatGPT 開啟網路搜尋完成。
          </div>
          <div className="side-meta">
            <div><b>目的</b>　{PURPOSES[purpose].label}</div>
            <div><b>模式</b>　{MODE_LABEL[m.mode]}模式</div>
            <div><b>狀態</b>　{progress}</div>
            <div><b>開始時間</b>　{fmtTime(m.createdAt)}</div>
          </div>
          <button className="side-new" onClick={onClose}><Plus size={15} />開一場新會議</button>
        </aside>
      </div>

      {showExport && (
        <div className="export-overlay" onClick={() => !exporting && setShowExport(false)}>
          <div className="export-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <span className="sheet-title">匯出會議紀錄 PDF</span>
              <button className="sheet-close" onClick={() => setShowExport(false)} aria-label="關閉" disabled={exporting}>
                <X size={18} />
              </button>
            </div>
            <button className="export-option" disabled={exporting} onClick={() => exportPdf("full")}>
              <span className="export-option-title">完整版 PDF</span>
              <span className="export-option-desc">會議資訊、總結卡、查證報告與全部發言紀錄</span>
            </button>
            <button className="export-option" disabled={exporting} onClick={() => exportPdf("brief")}>
              <span className="export-option-title">精簡版 PDF</span>
              <span className="export-option-desc">會議資訊、總結卡與待辦事項，適合直接傳給別人看結論</span>
            </button>
            {exporting && (
              <div className="export-status"><Loader2 size={15} className="spin" />正在產生 PDF…</div>
            )}
            {exportErr && <div className="input-error" style={{ paddingTop: 10 }}>{exportErr}</div>}
          </div>
        </div>
      )}

      {showTopic && (
        <div className="sheet-overlay" onClick={() => setShowTopic(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <span className="sheet-title">議題設定</span>
              <button className="sheet-close" onClick={() => setShowTopic(false)} aria-label="關閉">
                <X size={18} />
              </button>
            </div>
            <div className="topic-detail" style={{ marginTop: 0, boxShadow: "none", padding: 0 }}>{topicDetail}</div>
          </div>
        </div>
      )}
    </div>
  );
}
