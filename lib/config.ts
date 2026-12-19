const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export const config = {
  mock: process.env.MOCK_AI === "1",
  databaseUrl: process.env.DATABASE_URL || "",
  openaiKey: process.env.OPENAI_API_KEY || "",
  geminiKey: process.env.GEMINI_API_KEY || "",
  anthropicKey: process.env.ANTHROPIC_API_KEY || "",
  openaiModel: process.env.OPENAI_MODEL || "gpt-5.4-mini",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  anthropicModel: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5",
  ipHashSalt: process.env.IP_HASH_SALT || "xiong-meeting-salt-change-me",
  perIpDailyMeetings: num(process.env.PER_IP_DAILY_MEETINGS, 3),
  siteDailyMeetings: num(process.env.SITE_DAILY_MEETINGS, 30),
  perMeetingInterjections: num(process.env.PER_MEETING_INTERJECTIONS, 10),
  // 公開版費用防線：查證/總結可重按，必須另設每場上限，否則繞過每日會議數限流
  perMeetingFactchecks: num(process.env.PER_MEETING_FACTCHECKS, 3),
  perMeetingSummaries: num(process.env.PER_MEETING_SUMMARIES, 5),
  maxTopicChars: num(process.env.MAX_TOPIC_CHARS, 200),
  maxDetailChars: num(process.env.MAX_DETAIL_CHARS, 1000),
  maxInterjectionChars: num(process.env.MAX_INTERJECTION_CHARS, 500),
  // PDF 附件上限（個資與費用防線；檔案在瀏覽器解析，10MB 大小上限由前端把關）
  pdfMaxPages: num(process.env.PDF_MAX_PAGES, 50),
  pdfMaxTextChars: num(process.env.PDF_MAX_TEXT_CHARS, 60_000),
  pdfMaxUploadsPerMeeting: num(process.env.PDF_MAX_UPLOADS_PER_MEETING, 3),
};

/** 回傳設定問題清單；空陣列代表可正常運作。MOCK 模式不需要金鑰與資料庫。 */
export function setupProblems(): string[] {
  if (config.mock) return [];
  const p: string[] = [];
  if (!config.databaseUrl) p.push("尚未設定 DATABASE_URL（請在 Vercel 安裝 Neon 整合或填入連線字串）");
  if (!config.openaiKey) p.push("尚未設定 OPENAI_API_KEY");
  if (!config.geminiKey) p.push("尚未設定 GEMINI_API_KEY");
  if (!config.anthropicKey) p.push("尚未設定 ANTHROPIC_API_KEY");
  return p;
}
