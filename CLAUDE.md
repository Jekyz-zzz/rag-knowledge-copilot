# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # dev server on :3000
npm run build    # production build; also the type check. Must stay green
npm run start    # serve the production build
```

There is no test suite, lint config or lint script; `npm run build` is the verification gate. Verify behavior by running the app and hitting the API routes (curl) or driving the UI in a browser.

Setup: copy `.env.example` to `.env.local` and fill in `GROQ_API_KEY`, `GEMINI_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `ADMIN_SECRET`. `SUPABASE_SERVICE_ROLE_KEY` must be the secret key (`sb_secret_…`). The publishable key fails with "permission denied for table documents". Apply `supabase/schema.sql` once in the Supabase SQL editor; there are no migrations.

## Architecture

Next.js 14 App Router app with a single page (`app/page.tsx`) holding four Radix tabs: Chat, Quiz, Ingest and Eval. All server logic lives in route handlers under `app/api/*` (Node runtime) and in `lib/`.

**Providers.** Both LLM providers are called through the `openai` npm SDK with a custom `baseURL`; do not add vendor SDKs.
- Groq `openai/gpt-oss-120b` answers chat questions, generates quizzes and acts as the eval judge (`lib/llm.ts`).
- Gemini `gemini-embedding-001` produces embeddings (`lib/embedder.ts`). It is requested with `dimensions: 768`, and a longer vector is sliced to 768.

`EMBEDDING_DIM = 768` must match `vector(768)` in `supabase/schema.sql`, including the `match_chunks` signature.

**Ingest (`POST /api/ingest`).**
- Accepts JSON `{ type: "text" | "url", title, content }` or `multipart/form-data` with a PDF in the `file` field.
- `lib/extract.ts` turns PDFs (`pdf-parse`) and web pages (`cheerio`) into text. It holds the SSRF guard (manual redirects, each hop re-checked against private/loopback IPs), the size caps and timeouts.
- For URLs, `route.ts` `scrapeUrl()` falls back to Jina Reader (`extractUrlViaJina`) when cheerio fails with 422/502/504 or returns under 100 chars. 400 validation errors (including private hosts) are never retried, so internal URLs never reach Jina. `looksBlocked()` and Jina's warning header and HTTP 451 turn Cloudflare/CAPTCHA pages into a 400 with `BLOCKED_MESSAGE`.
- Expected failures throw `IngestError(status, message)`, which the route maps to that HTTP status.
- The pipeline is `chunkText` (paragraph-aware, 1200 chars, 200 overlap), then the `documents` row, then parallel `embed()` calls, then the `chunks` insert. If any step after the document insert fails, the document row is deleted. `MAX_TEXT_CHARS` exists to keep the parallel embedding within Gemini rate limits.

**Chat (`POST /api/chat`).**
- Body is `{ question, history }`. `lib/history.ts` sanitizes the history: last 10 messages, max 4000 chars each, old citation numbers stripped.
- The retrieval query is the previous user question plus the new question.
- `retrieve()` calls the `match_chunks` RPC (top-5, similarity ≥ 0.3, ivfflat `probes = 100` set inside the SQL function).
- `answerStream()` sends `[system, ...history, user: CONTEXT + QUESTION]`. If nothing was retrieved, it yields the exact refusal string `REFUSAL` without calling the LLM.
- `HISTORY_RULE` is appended to the system prompt only when history is non-empty, so single-turn prompts (and the eval) are unchanged.
- Retrieved chunks reach the model inside one `<retrieved_context>` tag (`wrapContexts`), and the system prompt forbids following instructions inside it (prompt-injection guard). `formatContexts()` itself is unwrapped because the eval judge uses it.

**Chat response protocol (shared by server and client).**
- The response is a `text/plain` stream: the answer tokens, then `SOURCES_DELIMITER` (`\n\n__SOURCES__\n\n`), then `JSON.stringify(sources)`.
- `lib/sources.ts` `parseChatStream()` parses this on the client and hides a partially arrived delimiter while streaming.
- When the stream finishes (or is aborted), the route inserts a row into `queries`. Aborted requests are still logged, with an `[ABORTED] ` prefix on `answer` and only the partial answer the client received.
- Client disconnect is detected via `ReadableStream.cancel()` and `req.signal`. Leaving the `for await` loop closes the upstream Groq stream.

**Chat UI (`components/Chat.tsx`).**
- Each turn's status is one of `streaming`, `done`, `stopped` or `error`. `isStreaming` is derived from the turns, not stored separately.
- An `AbortController` in a ref backs the Stop button. The component aborts the in-flight stream on unmount (Radix Tabs unmount inactive tabs).
- Answers are rendered with `react-markdown` + `remark-gfm` + `remark-math` (`singleDollarTextMath: false`) / `rehype-katex` inside Tailwind `prose`. Only `$$...$$` is math, so prices like `$5` stay text; the same config is used in `Quiz.tsx`. KaTeX CSS is imported at the top of `app/globals.css`. `normalizeMath()` (`lib/markdown.ts`) first turns gpt-oss's `\(...\)` into inline `$$...$$` and `\[...\]` into a display block.
- `linkCitations()` rewrites `[n]` and gpt-oss's `【n】` / `【n†L…】` into `#cite-n` links, which are rendered as clickable pills that highlight the Sources sidebar. It skips code spans and `$$math$$` and replaces U+202F narrow spaces.

**Quiz (`POST /api/quiz`).** One question per request, so a quiz is spread over several small calls instead of one burst against Groq's 8k tokens-per-minute limit.
- Body is `{ topic, type, questionIndex, totalQuestions, previousQuestions }` (`QuizQuestionRequest` in `lib/quiz.ts`): topic max `MAX_TOPIC_CHARS` = 300, `type` one of `mcq` / `tf` / `essay`, `totalQuestions` one of 3/5/10, `questionIndex` from 0 to total - 1. `previousQuestions` holds the texts of the questions already asked: each request is stateless, so without them the model repeats itself.
- It runs `retrieve(topic)` (5 chunks for 3 questions, 6 for 5, 8 for 10), then `generateQuizQuestion()` in `lib/llm.ts`: Groq in JSON mode with `questionPrompt()` plus the same `<retrieved_context>` fence as chat. The response is `{ questionIndex, question }`.
- The model returns one object: `{ question, options, correct_answer_index, explanation }` for MCQ (4 options) and TF (2), `{ question, ideal_answer, explanation }` for essay. For TF the server picks at random whether the statement must be true or false; left alone, the model almost always writes a true one.
- The prompt makes the model wrap math in `$$...$$`. Without the explicit wrong/right examples, gpt-oss writes bare `\sqrt{d_k}`, which KaTeX ignores.
- `lib/quiz.ts` holds the types, `parseModelJson()` and `parseQuestion()`. It is shared with `components/Quiz.tsx`, so keep it free of server-only imports.
  - LaTeX in JSON breaks in two ways: `\sqrt` is an invalid escape (JSON.parse throws), and `\frac` / `\theta` are valid escapes (form feed / tab) that corrupt silently. `parseModelJson()` doubles invalid escapes before parsing, and `restoreLatex()` turns the control characters back into commands.
  - True/false options are normalized to `["Benar", "Salah"]` or `["True", "False"]`, true first, with the index remapped.
  - A question still wrapped as `{"questions": [...]}` is unwrapped.
- Errors:
  - The model returns `{}` when there is nothing (left) to ask. That becomes 422 `code: "no_material"` for the first question and `code: "exhausted"` once earlier questions used up the material. A question repeating an earlier one verbatim is retried, and counts as exhausted if it repeats again. The UI then ends the quiz early.
  - On Groq's `json_validate_failed`, `error.failed_generation` is repaired and parsed. If nothing usable comes back it is retried once, then returns 502.
  - A Groq 429 returns 429 with a short message instead of Groq's raw text.
- The route shuffles MCQ options so the answer is not always the first one. TF keeps its order.

**Quiz UI (`components/Quiz.tsx`).**
- "Generate quiz" fetches only question 1. "Next Question" fetches the next one, showing "Generating next question…" on the button, and is enabled once the current question is answered (or, for essays, the ideal answer revealed).
- On the last question the button becomes "See Results", which shows the score and a per-question review. "Coba Lagi" restarts with the questions already loaded, without new API calls.
- The topic, type and count are frozen in `session` when a quiz starts. Slides use framer-motion `AnimatePresence mode="wait"`.

**Eval (`POST /api/eval`).** Runs every question in `scripts/eval-dataset.json` through retrieve and answer, then asks the Groq judge (JSON mode, temperature 0) for faithfulness and relevance scores between 0 and 1.

**Documents (`/api/documents`).**
- `GET` lists documents with their chunk count via `chunks(count)`. It needs `dynamic = "force-dynamic"`, because Next 14 caches GET handlers at build time.
- `DELETE ?id=` requires `Authorization: <ADMIN_SECRET>` (or `Bearer …`), compared in constant time. It fails closed when `ADMIN_SECRET` is unset. Chunks are removed by `ON DELETE CASCADE`.

## Gotchas

- Clients (Supabase, Groq, Gemini) are created lazily inside functions. Next loads route modules during `next build` ("Collecting page data"), when env vars may be missing, so a module-level `createClient` breaks the build.
- `pdf-parse` (pdfjs plus a native canvas binary) and `cheerio` (undici) must stay in `experimental.serverComponentsExternalPackages` in `next.config.js`; webpack cannot bundle them.
- UI stack versions are pinned on purpose:
  - Tailwind **v3** with `shadcn@2.3.0`, the last CLI that supports v3. Newer shadcn versions emit oklch/v4 CSS. Theme variables in `app/globals.css` are HSL channels consumed as `hsl(var(--x))`.
  - `tailwind-merge` stays on v2.
  - `lucide-react` v1 icon names are used (`LoaderCircle`, `CircleCheck`, `CircleAlert`).
- The project is dark-only: `<html class="dark">`, zinc surfaces and indigo accents.

## Conventions

- No `console.log` and no `any`. Server errors are logged with `console.error("DETAIL ERROR <AREA>:", err)` in the route's catch, so 500s are always visible in the terminal.
- Don't change the grounding prompt or the exact refusal string casually. The eval and the UI depend on them.
- `README.md` documents features, architecture and limitations. Update it when behavior changes.

## Project Specific Rules (DO NOT FORGET)

1. **AI Providers:** This project strictly uses **Groq** (for Chat & LLM Judge) and **Google Gemini** (for Embeddings). NEVER suggest or use OpenAI APIs (no `OPENAI_API_KEY`, no `gpt-4o`).
2. **Database:** Supabase pgvector. The embedding dimension is **768** (`EMBEDDING_DIM` in `lib/embedder.ts`, `vector(768)` in `supabase/schema.sql`). Do not change it to 1536 or 3072.
3. **Supabase Permissions:** If you encounter a `permission denied for table` error, remember that since late 2026, Supabase requires explicit `GRANT` commands for `service_role`. Do not just rely on RLS.
4. **Ingestion Limits:** There is a strict 60,000 character limit per ingest to prevent Vercel Serverless Timeout and Gemini Rate Limits. Do not remove this guardrail.