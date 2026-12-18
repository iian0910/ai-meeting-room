import { createHash, randomUUID } from "crypto";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { config, setupProblems } from "./config";

export const VISITOR_COOKIE = "xiong_visitor";

export async function visitorId(): Promise<string> {
  const jar = await cookies();
  let id = jar.get(VISITOR_COOKIE)?.value;
  if (!id || !/^[a-zA-Z0-9-]{8,64}$/.test(id)) {
    id = randomUUID();
    const proto = (await headers()).get("x-forwarded-proto");
    jar.set(VISITOR_COOKIE, id, {
      httpOnly: true, sameSite: "lax", path: "/",
      secure: proto ? proto === "https" : process.env.NODE_ENV === "production" && !!process.env.VERCEL,
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return id;
}

export async function ipHash(): Promise<string> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") || h.get("x-real-ip") || "unknown").split(",")[0].trim();
  return createHash("sha256").update(`${config.ipHashSalt}:${ip}`).digest("hex");
}

export function setupError(): NextResponse | null {
  const problems = setupProblems();
  if (!problems.length) return null;
  return NextResponse.json(
    { error: "setup", message: `會議室尚未設定完成：${problems.join("；")}。請參考 README 的部署教學。`, problems },
    { status: 503 },
  );
}

export const bad = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
