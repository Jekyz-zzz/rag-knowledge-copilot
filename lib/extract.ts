import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { load } from "cheerio";
import { PDFParse } from "pdf-parse";

/** An expected failure with an HTTP status and a message that is safe to show the user. */
export class IngestError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "IngestError";
  }
}

// Vercel rejects request bodies over 4.5 MB, so uploads are capped below that.
export const MAX_PDF_BYTES = 4 * 1024 * 1024;
// Chunks are embedded in parallel; ~60 chunks stays within Gemini free-tier rate limits.
export const MAX_TEXT_CHARS = 60_000;
// Anything shorter is not worth a document row and an embedding call (e.g. a stray "test" or a PDF
// whose text layer is a page number).
export const MIN_TEXT_CHARS = 10;
const MAX_URL_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Mozilla/5.0 (compatible; RAGKnowledgeCopilot/1.0)";

/** Collapses whitespace but keeps blank lines, which the chunker uses as paragraph breaks. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/* ── PDF ───────────────────────────────────────────────────────────── */

export async function extractPdfText(data: Uint8Array): Promise<string> {
  if (data.byteLength > MAX_PDF_BYTES) {
    throw new IngestError(413, `PDF is too large (${formatMb(data.byteLength)}). The limit is ${formatMb(MAX_PDF_BYTES)}.`);
  }
  // The %PDF- signature must appear within the first 1 KB.
  const head = new TextDecoder("latin1").decode(data.subarray(0, 1024));
  if (!head.includes("%PDF-")) {
    throw new IngestError(415, "This file is not a valid PDF.");
  }

  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText({ pageJoiner: "" });
    return normalizeText(result.text);
  } catch (err) {
    if (err instanceof Error && err.name === "PasswordException") {
      throw new IngestError(422, "This PDF is password-protected. Remove the password and try again.");
    }
    throw new IngestError(422, `Could not read this PDF. It may be corrupt (${errorMessage(err)}).`);
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

/* ── URL ───────────────────────────────────────────────────────────── */

export interface UrlExtraction {
  text: string;
  /** <title> of the page, or the file name for a linked PDF. Empty if none. */
  pageTitle: string;
  finalUrl: string;
  /** Which extractor produced the text. */
  via: "cheerio" | "jina";
}

/* ── Block / CAPTCHA page detection ────────────────────────────────── */

export const BLOCKED_MESSAGE =
  "Failed to fetch content: The website is blocking access or requires a CAPTCHA. Please try another URL.";

// Phrases that only appear on interstitial/challenge pages.
const STRONG_BLOCK_SIGNS = [
  /just a moment\.{0,3}/i,
  /attention required/i,
  /checking (?:if the site connection is secure|your browser)/i,
  /verify (?:that )?you are (?:a )?human/i,
  /enable javascript and cookies to continue/i,
  /cf-(?:browser-verification|chl)/i,
  /performing security verification/i,
  /blocked by network security/i,
];
// Words a real article can legitimately contain ("Cloudflare" in a CDN article), so they only count
// on short pages, which is what block pages are.
const WEAK_BLOCK_SIGNS = [/\bcloudflare\b/i, /\bcaptcha\b/i, /access denied/i];
const SHORT_PAGE_CHARS = 2000;

/** True if the text looks like a bot-protection, CAPTCHA or access-denied page rather than content. */
export function looksBlocked(text: string, title = ""): boolean {
  const head = `${title}\n${text.slice(0, 1500)}`;
  if (STRONG_BLOCK_SIGNS.some((p) => p.test(head))) return true;
  return text.length < SHORT_PAGE_CHARS && WEAK_BLOCK_SIGNS.some((p) => p.test(head));
}

/* ── Jina Reader fallback ──────────────────────────────────────────── */

const JINA_TIMEOUT_MS = 25_000;

/**
 * Fetches a page through Jina Reader (https://r.jina.ai/<url>), which renders it remotely and returns
 * clean Markdown. Used when direct fetching is blocked or yields too little text.
 * Callers must have validated the URL as public first: it is sent to a third-party service.
 */
export async function extractUrlViaJina(url: string): Promise<UrlExtraction> {
  let res: Response;
  try {
    res = await fetch(`https://r.jina.ai/${url}`, {
      signal: AbortSignal.timeout(JINA_TIMEOUT_MS),
      headers: { Accept: "text/plain" },
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new IngestError(504, `Jina Reader did not respond within ${JINA_TIMEOUT_MS / 1000} seconds.`);
    }
    throw new IngestError(502, `Could not reach Jina Reader (${errorMessage(err)}).`);
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    // 451: the publisher has asked Jina to stop accessing the domain, i.e. the site blocks automated access.
    if (res.status === 451) throw new IngestError(400, BLOCKED_MESSAGE);
    throw new IngestError(502, `Jina Reader returned HTTP ${res.status}.`);
  }

  const raw = new TextDecoder("utf-8").decode(await readCapped(res, MAX_URL_BYTES));
  // Response format: "Title: …\n\nURL Source: …\n\n[Warning: …\n\n]Markdown Content:\n<markdown>"
  const marker = raw.indexOf("Markdown Content:");
  const header = marker >= 0 ? raw.slice(0, marker) : "";
  const body = marker >= 0 ? raw.slice(marker + "Markdown Content:".length) : raw;
  const title = /^Title:[ \t]*(.*)$/m.exec(header)?.[1]?.trim() ?? "";
  const warning = /^Warning:[ \t]*(.*)$/m.exec(header)?.[1]?.trim() ?? "";
  const text = normalizeText(body);

  // Jina's own warning is the clearest signal: "This page maybe requiring CAPTCHA…", or the target
  // refusing it ("Target URL returned error 403: Forbidden", also 401/429/503).
  if (/captcha/i.test(warning) || /returned error (?:401|403|429|503)\b/i.test(warning) || looksBlocked(text, title)) {
    throw new IngestError(400, BLOCKED_MESSAGE);
  }
  // e.g. "Target URL returned error 404: Not Found": Jina got an error page, not content.
  if (/returned error \d{3}/i.test(warning)) {
    throw new IngestError(422, `The page could not be loaded (${warning}).`);
  }
  return { text, pageTitle: title, finalUrl: url, via: "jina" };
}

export async function extractUrlText(rawUrl: string): Promise<UrlExtraction> {
  const { res, url } = await fetchPublicUrl(rawUrl);
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new IngestError(
      422,
      `The page returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}. Check the URL and try again.`
    );
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  const body = await readCapped(res, MAX_URL_BYTES);

  if (contentType.includes("application/pdf")) {
    const fileName = decodeURIComponent(url.pathname.split("/").pop() ?? "").replace(/\.pdf$/i, "");
    return { text: await extractPdfText(body), pageTitle: fileName, finalUrl: url.href, via: "cheerio" };
  }
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    return { ...htmlToText(decode(body, contentType)), finalUrl: url.href, via: "cheerio" };
  }
  if (contentType.startsWith("text/plain")) {
    return { text: normalizeText(decode(body, contentType)), pageTitle: "", finalUrl: url.href, via: "cheerio" };
  }
  throw new IngestError(
    415,
    `Unsupported content type "${contentType || "unknown"}". Only HTML pages, plain text and PDFs can be ingested.`
  );
}

function htmlToText(html: string): { text: string; pageTitle: string } {
  const $ = load(html);
  const pageTitle = normalizeText($("title").first().text());

  $(
    "script, style, noscript, template, svg, iframe, canvas, nav, footer, form, button, select, dialog, menu, " +
      "[role=navigation], [role=menu], [role=search], [hidden], [aria-hidden=true]"
  ).remove();
  $("br").replaceWith("\n");
  // Mark block boundaries with blank lines so paragraphs survive .text().
  $(
    "p, div, section, article, main, header, aside, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, table, ul, ol, dl, dt, dd, figure, figcaption"
  ).append("\n\n");

  // MediaWiki (Wikipedia etc.): keep only the article body, without the language list, edit links,
  // navboxes and the reference list.
  const mw = $("#mw-content-text .mw-parser-output, .mw-parser-output").first();
  if (mw.length > 0) {
    mw.find(
      "#p-lang, .interlanguage-link, .mw-editsection, .navbox, .vertical-navbox, .navbox-styles, " +
        ".reflist, .mw-references-wrap, ol.references, sup.reference"
    ).remove();
    return { text: normalizeText(mw.text()), pageTitle };
  }

  // Prefer the main content region when the page marks one (skips language menus, sidebars, etc.),
  // otherwise fall back to the whole <body>.
  const main = $("main, [role=main], article").first();
  const raw = main.length > 0 ? main.text() : $("body").length > 0 ? $("body").text() : $.root().text();
  return { text: normalizeText(raw), pageTitle };
}

function decode(body: Uint8Array, contentType: string): string {
  const charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim().replace(/["']/g, "") ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body); // unknown charset label
  }
}

/**
 * fetch() with SSRF protection: only public http(s) hosts, and every redirect hop is re-checked
 * (redirects are followed manually so a public URL cannot bounce to an internal one).
 */
async function fetchPublicUrl(rawUrl: string): Promise<{ res: Response; url: URL }> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new IngestError(400, "That is not a valid URL. Include the scheme, e.g. https://example.com/page");
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url);

    let res: Response;
    try {
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5",
        },
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new IngestError(504, `${url.host} did not respond within ${FETCH_TIMEOUT_MS / 1000} seconds.`);
      }
      const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : errorMessage(err);
      throw new IngestError(502, `Could not reach ${url.host} (${cause}).`);
    }

    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel().catch(() => undefined);
      url = new URL(location, url);
      continue;
    }
    return { res, url };
  }
  throw new IngestError(502, `Too many redirects (more than ${MAX_REDIRECTS}).`);
}

async function assertPublicHost(url: URL): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new IngestError(400, "Only http:// and https:// URLs are supported.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const blocked = new IngestError(400, "URLs that point to localhost or a private network are not allowed.");
  if (host === "localhost" || host.endsWith(".localhost")) throw blocked;

  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new IngestError(422, `Could not resolve the host "${host}". Check the URL for typos.`);
    }
  }
  if (addresses.some(isPrivateAddress)) throw blocked;
}

function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, incl. cloud metadata 169.254.169.254
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224 // multicast + reserved
    );
  }
  if (version === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    // IPv4-mapped, dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1, as WHATWG URL normalizes it)
    const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (dotted) return isPrivateAddress(dotted[1]);
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return /^f[cd]/.test(s) || /^fe[89ab]/.test(s); // unique-local fc00::/7, link-local fe80::/10
  }
  return true; // not an IP literal: treat as unsafe
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new IngestError(413, `The page is too large (${formatMb(declared)}). The limit is ${formatMb(maxBytes)}.`);
  }
  if (!res.body) return new Uint8Array();

  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new IngestError(413, `The page is larger than ${formatMb(maxBytes)}.`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
