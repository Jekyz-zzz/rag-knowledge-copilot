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
- Groq `openai/gpt-oss-120b` answers chat questions, generates quizzes, grades essay answers and generates the eval's answers (`lib/llm.ts`). The eval judge is Gemini (see Eval).
- Fallback: every one of those calls (not the eval judge) goes through `withFallback()` in `lib/llm.ts`. When Groq fails with anything but a 400 (429, 413, 5xx, auth, network), the same call is retried once on Gemini `gemini-3.5-flash-lite` (`FALLBACK_MODEL`), through the Gemini client of `lib/embedder.ts` (`getGemini()`). It logs `Groq rate limit hit. Switching to Gemini fallback...` with `console.warn`. `withFallback()` takes an optional Groq model (default `CHAT_MODEL`); only `extractQuotes()` passes `HELPER_MODEL`, while chat answers, quiz, grading and the eval stay on `CHAT_MODEL`. After a 429, that Groq model is skipped until its `Retry-After` has passed (`groqPausedUntil`, per model and per server instance), so a 429 on one model doesn't stop the other. A 400 is not retried, so the quiz still repairs Groq's `json_validate_failed`.
  - Older Gemini chat models (`gemini-1.5/2.0/2.5-flash`) return 404 "no longer available to new users" for this key, and `reasoning_effort: "none"` is a 400 on 3.5-flash-lite. Check `GET /v1beta/openai/models` before changing the model.
  - Gemini answers differ in style: citations can come as `[1, 2]` (only `[n]` becomes a pill) and math in single `$...$` (shown as text). An eval answer that came from Gemini shows as a fallback in the dashboard.
- Gemini `gemini-embedding-001` produces embeddings (`lib/embedder.ts`). It is requested with `dimensions: 768`, and a longer vector is sliced to 768.

`EMBEDDING_DIM = 768` must match `vector(768)` in `supabase/schema.sql`, including the `match_chunks` signature.

**Ingest (`POST /api/ingest`).**
- Accepts JSON `{ type: "text" | "url", title, content }` or `multipart/form-data` with a PDF in the `file` field.
- `lib/extract.ts` turns PDFs (`pdf-parse`) and web pages (`cheerio`) into text. On MediaWiki pages `htmlToText()` keeps only `.mw-parser-output` and drops the language list, edit links, navboxes, reference list and `sup.reference` markers (so Wikipedia's `[1]` is not mistaken for the app's citations); other pages are unchanged. It holds the SSRF guard (manual redirects, each hop re-checked against private/loopback IPs), the size caps and timeouts.
- For URLs, `route.ts` `scrapeUrl()` falls back to Jina Reader (`extractUrlViaJina`) when cheerio fails with 422/502/504 or returns under 100 chars. 400 validation errors (including private hosts) are never retried, so internal URLs never reach Jina. `looksBlocked()` and Jina's warning header and HTTP 451 turn Cloudflare/CAPTCHA pages into a 400 with `BLOCKED_MESSAGE`.
- Expected failures throw `IngestError(status, message)`, which the route maps to that HTTP status.
- Before any write or embedding call: a PDF must carry the `%PDF-` signature in its first 1 KB (415), the text must be at least `MIN_TEXT_CHARS` = 10 characters (400), and the title must be new. `assertNewTitle()` compares titles case-insensitively with `ilike` (`%`/`_` escaped) and answers 409; the check is best effort, not a unique constraint.
- The pipeline is `chunkText` (paragraph-aware, 1200 chars, 200 overlap), then the `documents` row, then parallel `embed()` calls, then the `chunks` insert. If any step after the document insert fails, the document row is deleted. `MAX_TEXT_CHARS` exists to keep the parallel embedding within Gemini rate limits.

**Chat (`POST /api/chat`).**
- Body is `{ question, history }`. `question` is at most `MAX_QUESTION_CHARS` = 500 (`lib/history.ts`; 400 "Question is too long."); the Chat textarea has the same `maxLength` and shows a counter past 80%. `lib/history.ts` sanitizes the history: last 10 messages, max 4000 chars each, old citation numbers stripped.
- The retrieval query: with history, `condenseQuestion()` (`lib/llm.ts`, `withFallback()` on `HELPER_MODEL`, temperature 0, `maxRetries` 0, `reasoning_effort: "low"` on Groq; last 6 messages, 500 chars each, fenced in `<history>`) rewrites the question into a standalone query (references resolved, a clear or new-topic question unchanged, same language). The route gives it 4 s (`CONDENSE_TIMEOUT_MS`) and logs the result with `console.info`; on failure, timeout, empty output or more than `MAX_QUESTION_CHARS` it logs one `console.warn` line and falls back to the previous user question plus the new one. It only feeds `retrieve()`: `answerStream()` and the quotes get the original question. Without history the question is used as is.
- `retrieve()` calls the `match_chunks` RPC (top-5, similarity ≥ 0.3, ivfflat `probes = 100` set inside the SQL function).
- `answerStream()` sends `[system, ...history, user: CONTEXT + QUESTION]`. If nothing was retrieved, it yields the exact refusal string `REFUSAL` without calling the LLM.
- `SYSTEM_PROMPT` rules: reply in the main language of the latest question (not the context's or the history's); a question the context answers only partly gets that part with citations plus one uncited sentence that the documents don't mention the rest (no outside knowledge); `REFUSAL`, always in English, only when no part is answered. A partial answer counts as "answer" for `isRefusal()` and the eval.
- Evidence highlights: after the answer, before the sources trailer, the route calls `extractQuotes()` (`lib/llm.ts`, JSON mode, `withFallback()` on Groq `HELPER_MODEL` = `openai/gpt-oss-20b`, which has its own rate-limit quota), which asks for up to `MAX_QUOTES_PER_SOURCE` = 2 verbatim passages per cited source. `lib/quotes.ts` finds them in the chunk (whitespace, case and quote marks normalized, mapped back to original offsets), drops quotes under 15 chars or without a match, and merges overlaps into `Source.marks`. Cited sources get their ranges (`[]` when nothing matched, shown as `QUOTE_NOT_FOUND`), uncited ones none. Skipped for refusals, uncited and aborted answers; only the cited chunks are sent, under their original numbers; `maxRetries` 0 on Groq so a failure goes straight to Gemini, 1 on Gemini; 8 s total timeout (`QUOTE_TIMEOUT_MS`), and a failure only drops the marks (a 429/503 is logged as one `console.warn` line, without a stack trace).
- The Sources panel shows only cited sources (with the document `title`), and a toggle shows the other retrieved chunks.
- `HISTORY_RULE` is appended to the system prompt only when history is non-empty, so single-turn prompts (and the eval) are unchanged.
- Retrieved chunks reach the model inside one `<retrieved_context>` tag (`wrapContexts`), and the system prompt forbids following instructions inside it (prompt-injection guard). `formatContexts()` itself is unwrapped because the eval judge uses it.

**Chat response protocol (shared by server and client).**
- The response is a `text/plain` stream: the answer tokens, then `SOURCES_DELIMITER` (`\n\n__SOURCES__\n\n`), then `JSON.stringify(sources)`.
- `lib/sources.ts` `parseChatStream()` parses this on the client and hides a partially arrived delimiter while streaming.
- When the stream finishes (or is aborted), the route inserts a row into `queries`. Aborted requests are still logged, with an `[ABORTED] ` prefix on `answer` and only the partial answer the client received.
- Client disconnect is detected via `ReadableStream.cancel()` and `req.signal`. Leaving the `for await` loop closes the upstream Groq stream.
- The route awaits the first token (`tokens.next()`) before returning the `Response`. An error thrown inside the stream after the 200 can only cut the connection, which the browser reports as a bare "Failed to fetch". Priming turns a failure at the start into JSON instead. Groq's 429 (e.g. its 200k tokens-per-day limit) is already handled by the Gemini fallback; if Gemini fails too, `isCapacityError()` (429, 5xx, connection) answers 429 with `CAPACITY_MESSAGE` (`lib/errors.ts`), other provider errors 502. Only a failure mid-answer still drops the connection.

**Design system (all four tabs).** One editorial / Swiss look, so switching tabs feels like one app. These are deliberate rules; keep them:
- Shared pieces live in `components/editorial.tsx`: `CAPTION` (mono uppercase label), `Eyebrow`, `Kicker` ("Section — Detail"), `TitleMark` (the amber square that ends a title), `PageHeader`, `SectionHeading`, `OutlineAction` (the primary action: outlined, solid white on hover, arrow nudges right; also shows a spinner while busy), `TextAction` (mono text button) and `ErrorLine`. Reuse them instead of restyling per tab.
- Layout: `app/page.tsx` gives every tab, and the nav bar, the same column, `mx-auto w-full max-w-7xl px-4 md:px-8` (the `PAGE` constant). Chat, Ingest and Eval open with a `PageHeader` (kicker, `font-serif text-4xl` title, lede, optional action); Quiz's lobby carries its own title.
- No `Card` (the shadcn `card.tsx` was removed), no shadows, no decorative gradients (the Chat input's scroll fade is the one functional exception), no glow (`blur-*`, colored `shadow-[0_0…]`). Separate with whitespace and `border-zinc-800` hairlines. Corners are `rounded-sm` or square.
- Colors: zinc surfaces, white `zinc-50` for primary text and actions, amber only as a small accent (title squares, active-tab number, toggle checks), emerald/rose for right/wrong and success/error. No indigo.
- Type: `font-serif` (Lora) for page titles, questions, scores and document/question titles in tables; `font-sans` (Inter) for UI; `font-mono` for captions, numbers (01, 02…) and metadata. Text is left-aligned, including table columns.
- Tables are the shadcn `Table` with `px-0` cells, mono caption heads and a closing rule under the last row (`[&_tr:last-child]:border-b`).
- Toggles (nav tabs, Ingest source, Quiz count/type) are underline toggles: hover draws the rule from the left, the active one is white with a full rule.

**Chat UI (`components/Chat.tsx`).**
- Layout: on `lg` a viewport-high `grid-cols-12` grid (`gap-x-8`): the `PageHeader` spans all 12, the conversation 8 and Sources 4, split by one `border-l`. Each column scrolls on its own, so Sources stays in place. Below `lg`, header + conversation fill exactly one screen (`h-[calc(100dvh-3.5rem)]`, via a wrapper that is `lg:contents`) and Sources follow underneath. The input is a strip under one hairline that brightens on focus, not a floating box: `sticky bottom-0`, solid `bg-zinc-950` (no `backdrop-blur`), with a 48px `from-zinc-950` fade above it, and the thread ends in an `h-24` spacer (`endRef`) so the last answer clears the fade.
- The empty state (`EmptyState`) fetches `GET /api/documents` on every mount and builds the "Try asking" list with `suggestedPrompts()`. Titles are cleaned first (`cleanTitle()`: no `.pdf`/`.txt`/`.md`, `_`/`-` become spaces) and unreadable ones skipped (`isReadableTitle()`: under 5 chars, or no space and over 8 chars like `1706.03762v7`; UUIDs are caught before cleaning). One `SUGGESTION_TEMPLATES` question per row from the 3 newest readable titles (they repeat when there are fewer, long ones are cut at 80 chars); no readable title gives `GENERIC_PROMPTS`. No documents shows "No documents ingested yet…" instead; a failed fetch hides the section rather than claiming the library is empty. A click sends the question.
- History persists in `localStorage` (`rag-chat-history`, `{ turns, activeId }`; sources ride along inside each turn's `raw`). It is loaded in an effect after mount (`hydrated` gates both the empty state and the save), a turn saved as `streaming` comes back as `stopped`, and "Clear history" removes the key.
- Each turn's status is one of `streaming`, `done`, `stopped` or `error`. `isStreaming` is derived from the turns, not stored separately.
- An `AbortController` in a ref backs the Stop button. Every question creates a new one, and the catch checks that request's own `signal.aborted`, so a Stop never carries over to the next question. The component aborts the in-flight stream on unmount (Radix Tabs unmount inactive tabs).
- Errors: a `TypeError` from `fetch()` / `reader.read()` (server down, connection dropped) shows `CAPACITY_MESSAGE` ("Our AI providers are currently at maximum capacity. Please wait a minute and try again."). A non-2xx shows the route's `{ error }` message, or `CAPACITY_MESSAGE` for a 429/5xx without one. Quiz and Eval use the same mapping. A partial answer is kept above the error, and failed turns get a "Try again" button that re-asks the question.
- Answers are rendered with `react-markdown` + `remark-gfm` + `remark-math` (`singleDollarTextMath: false`) / `rehype-katex` inside Tailwind `prose`. Only `$$...$$` is math, so prices like `$5` stay text; the same config is used in `Quiz.tsx`. KaTeX CSS is imported at the top of `app/globals.css`. `normalizeMath()` (`lib/markdown.ts`) first turns gpt-oss's `\(...\)` into inline `$$...$$` and `\[...\]` into a display block.
- `linkCitations()` rewrites `[n]` and gpt-oss's `【n】` / `【n†L…】` into `#cite-n` links, which are rendered as small square mono pills that highlight the matching source (a 2px white left rule, like a hovered quiz answer). It skips code spans and `$$math$$` and replaces U+202F narrow spaces.

**Quiz (`POST /api/quiz`).** Generates a batch of questions (the UI asks for `BATCH_SIZE` = 3) and prefetches the next batch while the user answers. A quiz is spread over several moderate calls instead of one burst against Groq's 8k tokens-per-minute limit, and Next is usually instant.
- Body is `{ topic, type, count, startIndex, previousQuestions, language }` (`QuizBatchRequest` in `lib/quiz.ts`):
  - `topic` max `MAX_TOPIC_CHARS` = 300 and at least `MIN_TOPIC_CHARS` = 3 letters/digits (`isTopicTooShort()`, shared with the form; else 400 `TOPIC_TOO_SHORT_MESSAGE`). A one-letter topic still pulls chunks past the 0.3 threshold, so it must be stopped before retrieval. `type` one of `mcq` / `tf` / `essay`.
  - `count` is the batch size, 1 to `MAX_BATCH_SIZE` = 5. The quiz length (3/5/10) lives only in the UI, which trims the last batch.
  - `startIndex` is the first question's number in the quiz, 0 to 9.
  - `previousQuestions` holds the texts of the questions already asked. Each request is stateless, so without them the model repeats itself.
- It runs `retrieve(topic)` (5 chunks while `startIndex + count <= 3`, else 8), then `generateQuizBatch()` in `lib/llm.ts`: Groq in JSON mode with `batchPrompt()` plus the same `<retrieved_context>` fence as chat.
- The response is `{ startIndex, questions, exhausted }` (`QuizBatchResponse`). `questions` can be shorter than `count`, because malformed and repeated ones are dropped.
- The model returns `{"questions": [...]}`, since JSON mode needs a top-level object; a lone question object is accepted as a list of one. Items are `{ question, options, correct_answer_index, explanation }` for MCQ (4 options) and TF (2), and `{ question, ideal_answer, explanation }` for essay.
- For TF the server picks a random truth value per statement; left alone, the model writes mostly true ones.
- The prompt says that the same fact asked again (negated, flipped, or with a different number) counts as a repeat. Without that rule, small documents produced "has 470 islands" followed by "has 600 islands".
- Grounding rules in the prompt: keep the source's certainty ("can" must not become "always"/"selalu"); never quiz on a method always/never/in all cases performing better or worse, even when the source says so (a paper's conclusion "pruned models are always more accurate", from one synthetic dataset, came back as a true/false fact); never add a comparison the source doesn't make. MCQ: exactly one correct option, no combined options ("both", "all of the above", "keduanya"). Definitions may still use absolute words.
- The prompt makes the model wrap math in `$$...$$`. Without the explicit wrong/right examples, gpt-oss writes bare `\sqrt{d_k}`, which KaTeX ignores.
- `lib/quiz.ts` holds the types, `parseModelJson()`, `questionItems()` and `parseQuestion()`. It is shared with `components/Quiz.tsx`, so keep it free of server-only imports.
  - LaTeX in JSON breaks in two ways: `\sqrt` is an invalid escape (JSON.parse throws), and `\frac` / `\theta` are valid escapes (form feed / tab) that corrupt silently. `parseModelJson()` doubles invalid escapes before parsing, and `restoreLatex()` turns the control characters back into commands.
  - `language` is `auto` (default when missing), `en` or `id` (`QUIZ_LANGUAGES`; else 400). `LANGUAGE_RULES` in `lib/llm.ts` puts the user's instruction in the prompt: `en` translates from the context if needed, `id` forces Indonesian, `auto` follows the language of the source context (not the topic).
  - True/false options follow the language (`TF_LABELS`): `en` gives `["True", "False"]`, `id` `["Benar", "Salah"]`, and `auto` keeps whichever pair the model wrote. Either pair is accepted from the model, true first, with the index remapped. The rest of the UI stays English.
- Errors:
  - The prompt ("strict quiz generator") first judges the topic: a vague or meaningless one ("stuff", "asdf") gets `{"questions": [], "error": "vague_topic"}` instead of generic questions about the context. `isVagueTopicVerdict()` turns that into `status: "vague"`; on the first batch the route returns 422 `code: "vague_topic"` with `VAGUE_TOPIC_MESSAGE`, later it counts as exhausted.
  - The model returns `{"questions": []}` when there is nothing (left) to ask. With no previous questions that is 422 `code: "no_material"`. Later it is a 200 with `exhausted: true` and an empty list, and the UI stops fetching.
  - A batch with fewer than `count` questions is not treated as exhausted; the next request decides. A batch that only repeats earlier questions is retried, and counts as exhausted if it repeats again.
  - On Groq's `json_validate_failed`, `error.failed_generation` is repaired and parsed. If nothing usable comes back it is retried once, then returns 502.
  - A Groq 429 falls back to Gemini. If both fail with a capacity error, the route returns 429 with `CAPACITY_MESSAGE`; other provider errors return 502. The providers' raw text (Groq's includes the organization id) never reaches the client.
- The route shuffles MCQ options so the answer is not always the first one. TF keeps its order.

**Quiz UI (`components/Quiz.tsx`).**
- "Generate quiz" waits for the first batch only. Questions live in `questionQueue`.
- A prefetch `useEffect` fetches the next batch in the background whenever fewer than `PREFETCH_BELOW` = 2 questions are buffered after the current one. A small corner note shows "Fetching next batch…" and never blocks the question.
- Next is instant when the next question is buffered. If the user outruns the prefetch, the button shows "Generating next question…" until the batch arrives. It is enabled once the current question is answered (for essays: graded or skipped).
- A failed background fetch is retried automatically `MAX_AUTO_RETRIES` = 2 times (10 s × attempt after a 429, 3 s × attempt otherwise), with an amber note. After that, a red note and the Next button offer a manual Retry. Buffered questions stay answerable throughout.
- On the last question (or the last one buffered when `exhausted`) the button becomes "See Results". The results screen shows the score and a review table. "Play Again" restarts with the questions already loaded, without new API calls; "Start New Quiz" (or Quit during play) returns to the lobby.
- The topic, type and count are frozen in `session` when a quiz starts. `generationRef` drops late responses from a previous quiz.
- The file is split into a logic block (`Session` through `retry()`: fetching, buffer, prefetch, retries) and a render layer. A visual change should not need to touch the logic block.
- Render layer, on top of the app-wide design system above:
  - The one `linear-gradient` is the lobby's grid pattern (1px lines), not a color fade.
  - Width: the lobby uses the shared `max-w-7xl` column; the play and results screens narrow themselves to `max-w-3xl`.
  - Lobby: a thin-bordered frame with corner marks, a faint 40px grid (masked to fade out) and 5% SVG noise (`NOISE_URI`). Two equal columns (`grid-cols-1 md:grid-cols-2`, `gap-16`, `md:items-center` so both are centered vertically); the vertical rule is drawn in the middle of the gap (`left-1/2`). Left: kicker, serif title ending in an amber square, lede and facts. Right: the form. The topic is an underline-only input with a floating label and a bright rule that sweeps in on focus. Below the minimum, Start is disabled and, once something is typed, the example line becomes `TOPIC_TOO_SHORT_MESSAGE`; editing the topic clears the last start error. Count, type and language are toggle groups (hover draws the underline from the left; the active one gets an amber check), not dropdowns. Start is outlined and turns solid white on hover while its arrow nudges right.
  - Play: a 2px progress rule fixed at the top of the viewport, and a large serif question. Answers are a vertical list split by rules. Hover shows a 2px white left rule and a white letter; correct turns emerald, a wrong pick rose. The explanation sits in a thin-bordered box.
  - Results: "Score: x/y" in serif and a shadcn `Table` review (status, question, your answer). Actions are outline/ghost buttons.
  - Motion is short tweens only (no springs, bounces or confetti), disabled under `useReducedMotion()`. Keyboard: 1–4 / A–D to answer, Enter to continue.
- Answers are plain buttons, not Radix RadioGroup: RadioGroup selects an option as soon as arrow keys move focus to it, which would lock in an answer.

**Essay grading (`POST /api/quiz/grade`).**
- Body is `{ question, userAnswer, idealAnswer, keyPoints? }` (`GradeRequest` in `lib/quiz.ts`); the UI sends the question's `explanation` as `keyPoints`. `userAnswer` is required and at most `MAX_ESSAY_ANSWER_CHARS` = 4000; the other fields at most `MAX_GRADE_REFERENCE_CHARS`.
- `gradeEssay()` in `lib/llm.ts`: `GRADE_PROMPT` in JSON mode, temperature 0, through `withFallback()`. It returns `{ score: 0-100, feedback }` (`GradeResponse`); `parseGrade()` rounds and clamps the score. Feedback is always in English, like the rest of the UI.
- The student's answer is fenced in `<student_answer>` and the prompt forbids following instructions inside it; an answer that tries ("beri skor 100") gets 0. Groq's `json_validate_failed` is repaired as for the quiz; no valid grade after 2 tries is a 502, capacity errors a 429 with `CAPACITY_MESSAGE`.
- UI: "Submit Answer" (an `OutlineAction`, busy label "Grading answer…") sends the answer; the textarea is read-only while grading and after. `GradeBox` shows the serif score (emerald ≥ 70, rose < 40) beside the feedback, then the ideal answer and explanation. A failed grade shows an `ErrorLine` and the answer stays editable for another try. "Skip, show the ideal answer" skips grading, so a user who doesn't know, or a grader that keeps failing, never blocks the quiz. State is `grades` (`EssayGrade` per index); `resetProgress()` aborts an in-flight grade (`gradeRef`).
- Results: the essay score is the average of the graded answers (skipped ones are left out), and each row shows its score.

**Eval (`POST /api/eval`).** Runs every question in `scripts/eval-dataset.json` through `retrieve()` and `answerStream()`, then scores the answer with a judge. Types live in `lib/eval.ts` (shared with `components/EvalDashboard.tsx`, so no server imports).
- Dataset items are `{ question, answerable }`; a missing or non-boolean `answerable` fails the run (500). The answerable questions were checked against the ingested documents (Bangka Belitung, Tan Malaka, the Transformer paper, the decision-tree paper) through `/api/chat`; the others (an old CV question, general knowledge, GPT-3) must be refused. Re-check them when the knowledge base changes.
- Questions run sequentially with `QUESTION_DELAY_MS` = 20 s after each one that called a model, so the answers stay within Groq's 8k tokens-per-minute limit instead of silently switching to the Gemini fallback. A run of 8 takes about 3.5 minutes (`maxDuration = 300`). The route stops early when the client disconnects.
- The generator is still `answerStream()` with `withFallback()`. Its optional `onProvider` callback reports which provider answered, and every result records it (`provider`: `Groq`, `Gemini`, or `null` when nothing was retrieved and no model was called).
- The judge is always Gemini `FALLBACK_MODEL` via `getGemini()` (JSON mode, temperature 0), never Groq and with no fallback, so it is one fixed judge that differs from the generator. `JUDGE_PROMPT` says a refusal has faithfulness 1, and relevance 1 when the contexts don't contain the answer, 0 when they do.
- The verdict is read with `parseModelJson()`; both scores must be numbers. Unusable output is retried once; a second failure, or a judge API error, flags the row (`judge_error`, scores `null`) and leaves it out of the averages instead of scoring it 0.
- The summary also has a deterministic answer/refuse accuracy: `isRefusal()` (`lib/llm.ts`, exact `REFUSAL` after trimming quotes and emphasis) decides the actual behavior, which must be "answer" for answerable items and "refuse" for the rest. It also counts answers per provider and flagged rows.
- The dashboard shows that accuracy beside faithfulness and relevance, a line with the answering providers (Gemini fallbacks in amber) and the judge model, and per question: expected vs actual behavior, the provider, the scores (or "Flagged") and the judge's reason.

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
- The project is dark-only: `<html class="dark">`, zinc surfaces, white actions and amber accents (see Design system). Fonts: Inter (`font-sans`) and Lora (`font-serif`) are self-hosted in `public/fonts` (`@font-face` in `app/globals.css`). Not `next/font/google`: in dev it falls back after a 3 s timeout with a different hash per compiler, and the page lost Inter (Times New Roman).

## Conventions

- No `console.log` and no `any`. Server errors are logged with `console.error("DETAIL ERROR <AREA>:", err)` in the route's catch, so 500s are always visible in the terminal.
- Don't change the grounding prompt or the exact refusal string casually. The eval and the UI depend on them.
- `README.md` documents features, architecture and limitations. Update it when behavior changes.

## Project Specific Rules (DO NOT FORGET)

1. **AI Providers:** This project strictly uses **Groq** (for Chat, Quiz & essay grading), **Google Gemini** (for Embeddings and, as `gemini-3.5-flash-lite`, the eval judge) and Gemini `gemini-3.5-flash-lite` as the automatic fallback when Groq fails (`withFallback()` in `lib/llm.ts`). NEVER suggest or use OpenAI APIs (no `OPENAI_API_KEY`, no `gpt-4o`).
2. **Database:** Supabase pgvector. The embedding dimension is **768** (`EMBEDDING_DIM` in `lib/embedder.ts`, `vector(768)` in `supabase/schema.sql`). Do not change it to 1536 or 3072.
3. **Supabase Permissions:** If you encounter a `permission denied for table` error, remember that since late 2026, Supabase requires explicit `GRANT` commands for `service_role`. Do not just rely on RLS.
4. **Ingestion Limits:** There is a strict 60,000 character limit per ingest to prevent Vercel Serverless Timeout and Gemini Rate Limits. Do not remove this guardrail.