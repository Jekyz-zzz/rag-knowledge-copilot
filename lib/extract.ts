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
    return { text: await extractPdfText(body), pageTitle: fileName, finalUrl: url.href };
  }
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    return { ...htmlToText(decode(body, contentType)), finalUrl: url.href };
  }
  if (contentType.startsWith("text/plain")) {
    return { text: normalizeText(decode(body, contentType)), pageTitle: "", finalUrl: url.href };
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
