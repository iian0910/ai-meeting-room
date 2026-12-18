import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "熊熊 AI 會議室",
  description: "熊熊主持，ChatGPT、Gemini、Claude 與熊熊代班依序發言、查證並總結的 AI 會議室。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
