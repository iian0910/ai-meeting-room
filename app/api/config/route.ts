import { NextResponse } from "next/server";
import { config, setupProblems } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ mock: config.mock, problems: setupProblems() });
}
