import type { Metadata } from "next";
import "./globals.css";

// Inter and Lora are self-hosted (public/fonts, @font-face in globals.css), not next/font/google: in dev,
// next/font gives up on Google after 3 s and caches fallback CSS with a different hash for one compiler,
// so <html> named a class the stylesheet lacked and all font-sans text fell back to Times New Roman.

export const metadata: Metadata = {
  title: "RAG Knowledge Copilot",
  description: "Retrieval-grounded Q&A with citations and evaluation",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/lora-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
