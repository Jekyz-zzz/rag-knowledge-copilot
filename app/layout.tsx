import type { Metadata } from "next";
import { Inter, Lora } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
// Serif for editorial display text (quiz questions and scores).
const lora = Lora({ subsets: ["latin"], variable: "--font-serif" });

export const metadata: Metadata = {
  title: "RAG Knowledge Copilot",
  description: "Retrieval-grounded Q&A with citations and evaluation",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${inter.variable} ${lora.variable}`}>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
