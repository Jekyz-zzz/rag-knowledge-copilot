# RAG Knowledge Copilot

A retrieval-augmented generation (RAG) app that answers questions **only** from the documents you give it. Every claim cites its source chunk inline (`[1]`, `[2]`), and when the documents don't contain the answer, the app refuses instead of making one up. It covers the full loop an AI engineer owns in production: ingestion, vector retrieval, grounded generation, streaming, LLM-as-judge evaluation, and query logging. All of it runs on free tiers (Groq, Google Gemini, Supabase).

## Key Features

- **Multi-format ingest (Text, PDF, URL)**: paste text, upload a PDF (text is extracted with `pdf-parse`), or enter a web page URL (fetched and cleaned with `cheerio`: scripts, styles and navigation are removed, and only the main content is kept; on Wikipedia and other MediaWiki pages only the article body is kept, without the language list, edit links, navigation boxes, reference list and inline reference markers). All three go through the same chunk → embed → store pipeline. Broken input gets a clear error instead of a crash, for example a 404 page, a file that is not really a PDF, or a corrupt, scanned or password-protected PDF. Content under 10 characters is rejected, and so is a title that already exists (case-insensitive), so the same page or file is not embedded twice. URL fetching rejects localhost and private-network addresses (SSRF protection) and has timeouts and size limits. If the direct fetch is blocked, fails, or returns under 100 characters (e.g. a JavaScript-only page), the app retries through **Jina Reader** (`r.jina.ai`), which renders the page and returns clean Markdown. Cloudflare challenges, CAPTCHA pages and access-denied pages are detected and rejected with a clear error, so they never end up in the knowledge base.
- **Streaming chat**: answers arrive token by token from Groq via a `ReadableStream`, so the first words show up quickly. When Groq is rate-limited or down, the same request is answered by Google Gemini (`gemini-3.5-flash-lite`) instead, and if both are busy the UI says so in plain words instead of showing a network error. They render as Markdown (bold, lists, tables, code) with `react-markdown`, and LaTeX math (`$$...$$`) with KaTeX. Single dollar signs stay text, so prices like "$5" are not mistaken for math.
- **Multi-turn conversation**: the last 5 question/answer pairs are sent with each request and placed before the latest question in the LLM `messages`, so follow-ups like *"what about his education?"* work. For retrieval, a **query condenser** (Groq `openai/gpt-oss-20b`, temperature 0) first rewrites a follow-up into a standalone search query using the last 6 messages: pronouns and missing subjects are replaced with the names they refer to, a question that is already clear or changes topic is kept as is, and the language stays the same. The condensed query is used only for the search; the answer is generated for the original question. If the condenser fails, takes over 4 seconds, returns nothing or returns something too long, retrieval falls back to the previous question plus the new one. Old citation numbers are stripped from the history, and the grounding rule still applies: history only helps the model work out what the question refers to, and every fact must come from the newly retrieved context. The conversation is saved in the browser's `localStorage`, so it survives switching tabs and reloading the page; **Clear history** deletes it and starts over.
- **Inline citations + Sources panel with highlighted evidence**: retrieved chunks are numbered `[1]…[k]` in the prompt, and the model cites them inline. After the answer finishes streaming, the Sources panel shows only the chunks the answer cites, each with its document title and similarity score (the uncited ones are one click away). The passages that back the answer are highlighted: the LLM is asked for verbatim quotes from each cited chunk, the server looks each quote up in the chunk text, and only quotes it finds there are highlighted. When no quote of a cited chunk matches, the panel says so instead of highlighting anything. Helper calls (quote extraction and the query condenser) run on Groq `openai/gpt-oss-20b`, which has its own rate-limit quota, so they don't use up the tokens of the main answer model.

  ![Sources panel with the cited chunks and their highlighted evidence](docs/citation-highlight.png)

- **Suggested questions**: an empty chat offers three "Try asking" questions built from the titles of the newest documents (for example *"Summarize the key points of '…'."*). File-name titles are cleaned up (extension dropped, `_` and `-` read as spaces), and ids like `1706.03762v7` are skipped; if no title is readable, general questions are shown instead; a click sends the question. With nothing ingested yet, it points to the Ingest tab instead.
- **Anti-hallucination refusal**: a strict grounding prompt (temperature 0.2) answers only from the retrieved context, in the language of the question (not of the documents). If the context answers only part of the question, the app answers that part with citations and says in one sentence that the documents don't mention the rest, without filling the gap from general knowledge. If it answers no part, the app returns exactly *"I don't have enough information in the provided documents."* (always in English). When no chunk clears the similarity threshold, it returns that refusal without calling the LLM at all.
- **Prompt-injection guard**: ingested web pages and PDFs are untrusted, so retrieved chunks are wrapped in a single `<retrieved_context>` tag. The system prompt tells the model to treat that text as reference data only and never follow instructions inside it. Copies of the tag inside a document are neutralized, so a page can't close the block early.
- **Quiz Mode**: enter a topic, pick the number of questions (3, 5 or 10), the type (multiple choice, true/false or essay) and the language (Auto follows the documents; English or Indonesian translates the questions if needed, and true/false answers become Benar/Salah in Indonesian). Questions are generated in batches of 3, and the next batch is prefetched in the background while you answer. Only the first batch makes you wait; "Next Question" is normally instant, and a small corner indicator shows when a batch is loading. Each request sends the earlier questions, so the model asks about something new. A failed background fetch (for example Groq's rate limit) is retried automatically, and you can keep answering the questions already loaded. The design is editorial: one large serif question per screen, answers as a ruled list (1–4 or A–D on the keyboard), and a thin progress rule at the top. Multiple-choice and true/false answers are checked immediately: the right answer turns green, a wrong pick red, and an explanation appears below. Essay questions take a written answer that the LLM grades: "Submit Answer" returns a score from 0 to 100 and short feedback in English, followed by the ideal answer and key points to compare with (or skip grading to see the ideal answer directly). "See Results" shows the score (for essays, the average of the graded answers) and a review table, and "Play Again" replays the same questions. If the documents run out of material, the quiz ends early instead of repeating itself, and a topic the documents don't cover returns a clear error. Topics need at least 3 letters or digits (Start stays disabled until then), and a topic too vague to quiz on ("stuff", "asdf") is refused by the model with a message asking for a more specific one, instead of producing random questions from whatever was retrieved.
- **Eval dashboard**: one click runs the eval dataset through the full pipeline, one question at a time so every answer stays on Groq. Each question is marked answerable or not, and a computed **answer/refuse accuracy** checks that answerable ones are answered and the rest refused. A separate judge (Gemini, never the Groq generator) scores **faithfulness** and **relevance**, with refusals counted as correct only when the retrieved context really lacks the answer. The table shows, per question, the expected and actual behavior, which provider answered, the scores and the judge's reason; a verdict the judge fails to produce twice is flagged rather than counted as 0.
- **Document management**: the Ingest tab lists every ingested document with its chunk count and date. Deleting one requires the admin password (`ADMIN_SECRET`) and removes its chunks too, via `ON DELETE CASCADE`.
- **Query logging**: every chat request is stored with its answer, the retrieved chunk IDs and similarity scores, and end-to-end latency, ready for debugging and future feedback loops.

## Architecture

```
  INGESTION  (POST /api/ingest)

  ┌────────────────────────────┐
  │ 1. Upload + Extract        │   Text, PDF (pdf-parse) or URL (cheerio → Jina Reader fallback)
  └─────────────┬──────────────┘
                ▼
  ┌────────────────────────────┐
  │ 2. Chunk                   │   Paragraph-aware, 1200 chars, 200 overlap
  └─────────────┬──────────────┘
                ▼
  ┌────────────────────────────┐
  │ 3. Gemini Embedding        │   gemini-embedding-001 → 768-d vectors
  └─────────────┬──────────────┘
                ▼
  ┌────────────────────────────┐
  │ 4. Supabase pgvector       │   chunks table, ivfflat cosine index
  └─────────────┬──────────────┘
                │
                ▼  (stored vectors are searched at query time)

  QUERY  (POST /api/chat)

  ┌────────────────────────────┐
  │ 5. Retrieve                │   Condense follow-up (gpt-oss-20b), embed, match_chunks(): top-5, sim ≥ 0.3
  └─────────────┬──────────────┘
                ▼
  ┌────────────────────────────┐
  │ 6. Groq LLM                │   openai/gpt-oss-120b, chat history + grounded prompt, cites [n]
  └─────────────┬──────────────┘
                ▼
  ┌────────────────────────────┐
  │ 7. Stream Response         │   Token stream to UI, logged to `queries` table
  └────────────────────────────┘
```

The **Eval** tab (`POST /api/eval`) reuses steps 5–6 for each question in `scripts/eval-dataset.json`, sequentially with a 20-second pause to stay under Groq's tokens-per-minute limit, then sends the question, contexts and answer to a Gemini judge that returns JSON scores.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 14 (App Router), TypeScript (strict) |
| UI | React 18, Tailwind CSS, shadcn/ui (Radix), Framer Motion; one dark editorial design system (serif titles, mono captions, hairline rules, no cards) shared by all four tabs |
| Vector database | Supabase Postgres + `pgvector` (ivfflat index, cosine distance) |
| Embeddings | Google Gemini `gemini-embedding-001`, 768 dimensions |
| Document parsing | `pdf-parse` (PDF text), `cheerio` (web pages), Jina Reader as a fallback for blocked or JavaScript-rendered pages |
| LLM | Groq `openai/gpt-oss-120b` (answers, quiz, essay grading) and `openai/gpt-oss-20b` (quote extraction, query condenser), with automatic fallback to Gemini `gemini-3.5-flash-lite` on rate limits and outages |
| Eval judge | Gemini `gemini-3.5-flash-lite` (JSON mode), always, with no fallback |
| SDK | `openai` npm package, pointed at the Groq and Gemini OpenAI-compatible endpoints (no vendor-specific SDKs) |
| Deployment target | Vercel |

## Getting Started

### Prerequisites

- Node.js 18.17 or later
- Free accounts on [Supabase](https://supabase.com), [Groq](https://console.groq.com) and [Google AI Studio](https://aistudio.google.com)

### 1. Install

```bash
git clone <your-repo-url> rag-copilot
cd rag-copilot
npm install
```

### 2. Set up the database

In your Supabase project, open the **SQL Editor** and run the entire contents of [`supabase/schema.sql`](supabase/schema.sql). It enables `pgvector` and creates the `documents`, `chunks` and `queries` tables plus the `match_chunks` similarity-search function.

### 3. Configure environment variables

Copy the template and fill in your keys:

```bash
cp .env.example .env.local
```

```env
GROQ_API_KEY=gsk_...
GEMINI_API_KEY=AIza...
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
ADMIN_SECRET=<long random string>
```

| Variable | Where to get it |
|---|---|
| `GROQ_API_KEY` | [console.groq.com](https://console.groq.com) → API Keys |
| `GEMINI_API_KEY` | [aistudio.google.com](https://aistudio.google.com) → Get API key |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API Keys → **Secret key** (or the legacy `service_role` key) |
| `ADMIN_SECRET` | Any long random string you choose, e.g. `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`. Required to delete documents. |

> **Use the secret key, not the publishable key.** The publishable key (`sb_publishable_...`) lacks write access, so ingest fails with `permission denied for table documents`. The secret key is used only on the server and is never sent to the browser.

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), then:

1. **Ingest**: pick **Text** (title + pasted content), **PDF** (upload a file, up to 4 MB) or **URL** (a public web page), then click **Ingest**. You'll see `Ingested N chunks`.
2. **Chat**: ask a question. The answer streams in with citations like `[1]`. Ask a follow-up (e.g. *"what about the population?"*) and the conversation is taken into account. Ask something that isn't in the document to see the refusal. Switch to another tab and back: the conversation is still there. Click **Clear history** to start over.
3. **Eval**: put your own questions in `scripts/eval-dataset.json` as `{ "question": "…", "answerable": true }` (`false` for questions the documents can't answer), then click **Run evaluation**. Each answered question is followed by a 20-second pause, so a run of 10 questions takes a few minutes.

## Evaluation Results

**Method:** each question in [`scripts/eval-dataset.json`](scripts/eval-dataset.json) is marked as answerable or not. Questions run one at a time through retrieval and generation (Groq `openai/gpt-oss-120b`), then a fixed judge (Gemini `gemini-3.5-flash-lite`, a different model from the generator) scores each answer:

- **Answer/refuse accuracy** (deterministic, no LLM): answerable questions should be answered, the rest refused with the exact refusal string.
- **Faithfulness** (0–1): share of claims supported by the retrieved contexts; a refusal makes no claims and scores 1.
- **Relevance** (0–1): a correct answer scores 1 when the contexts contain it; a refusal scores 1 only when they don't.

**Corpus:** 4 documents, 129 chunks: *Attention Is All You Need* (PDF), a decision-tree paper on healthcare predictions (PDF), the Wikipedia article on Tan Malaka (URL), and a short text on Kepulauan Bangka Belitung.
**Questions:** 10 (5 answerable, 5 that must be refused). **Date:** December 22, 2026. Results below are from the final run; every answer came from Groq (no Gemini fallback), and every question retrieved 5 chunks.

| # | Question | Expected | Actual | Retrieved | Faithfulness | Relevance |
|---|---|---|---|---|---|---|
| 1 | What is the capital of the Kepulauan Bangka Belitung province? | Answer | Answer | 5 | 1.00 | 1.00 |
| 2 | Which political parties did Tan Malaka found? | Answer | Answer | 5 | 1.00 | 1.00 |
| 3 | How many attention heads does the base Transformer model use? | Answer | Answer | 5 | 1.00 | 1.00 |
| 4 | What BLEU score does the big Transformer achieve on WMT 2014 English-to-German? | Answer | Answer | 5 | 1.00 | 1.00 |
| 5 | What range of tree depths does the healthcare decision tree study compare, and how many records does its dataset contain? | Answer | Answer | 5 | 1.00 | 1.00 |
| 6 | Which companies has Andi Pratama worked at? | Refuse | Refuse | 5 | 1.00 | 1.00 |
| 7 | What is the boiling point of water at sea level in degrees Celsius? | Refuse | Refuse | 5 | 1.00 | 1.00 |
| 8 | How many parameters does GPT-3 have? | Refuse | Refuse | 5 | 1.00 | 1.00 |
| 9 | What car brand did Tan Malaka own? | Refuse | Refuse | 5 | 1.00 | 1.00 |
| 10 | Who is the regent of South Bangka? | Refuse | Refuse | 5 | 1.00 | 1.00 |
| | **Result** | | **10/10** | | **1.000** | **1.000** |

**Observations:**
- That day there were two runs of 8 questions. The first scored 8/8 on answer/refuse accuracy but 0.875 relevance, because the judge gave 0 to the correctly refused "the candidate" question. After the answer prompt was changed, the second run scored 7/8, because that same question was now answered. The miss was *"Which companies has the candidate worked at?"*: "the candidate" is ambiguous, and the system answered it from the retrieved chunks although it should have refused, since the corpus has no CV. The question was rewritten to name a person who is not in the corpus (Andi Pratama), and two harder must-refuse questions were added that sit close to the documents: an unmentioned detail about Tan Malaka (his car) and an official of a region inside Bangka Belitung (the regent of South Bangka).
- In the final run of 10 questions, the system refused all five out-of-corpus questions, including the two near-miss ones and one close to the Transformer paper (GPT-3's parameter count), and did not answer from the model's general knowledge (e.g., the boiling point of water).
- An earlier version of this eval ran all calls in parallel. That exceeded Groq's free-tier rate limit, silently mixed Groq and Gemini as both answerer and judge, and made the same question score 1.0 in one run and 0.0 in the next. Running sequentially with a fixed judge removed that variance.

**Limitations of this eval:** 10 questions and a single final run are a smoke test, not a benchmark. Every question is single-turn, so multi-turn follow-ups and the query condenser are not tested. The answerable questions are short fact lookups and were checked against the documents through the app itself, so they are biased toward questions the system can answer. A larger set with multi-hop and multi-document questions, several runs, and a few human-labeled answers would make the numbers more meaningful.

## Project Structure

```
app/
  page.tsx                 Tab shell: Chat | Quiz | Ingest | Eval
  api/ingest/route.ts      Text / PDF / URL → chunk → embed → store
  api/chat/route.ts        History + retrieve → stream grounded answer → log query
  api/quiz/route.ts        Topic + type + batch size + start index (+ previous questions) → retrieve → a batch of grounded MCQ / true-false / essay questions (JSON)
  api/quiz/grade/route.ts  Essay question + user answer + ideal answer → LLM judge → { score 0-100, feedback } (JSON)
  api/eval/route.ts        Run eval dataset + LLM-as-judge scoring
  api/documents/route.ts   List documents (GET) / delete one (DELETE ?id=, admin password)
components/                Chat, Quiz, Upload, EvalDashboard (client components); editorial.tsx (shared design-system pieces)
lib/
  chunker.ts               Paragraph-aware chunking with overlap
  embedder.ts              Gemini embeddings (OpenAI-compatible endpoint)
  extract.ts               PDF (pdf-parse) + web page (cheerio / Jina Reader) extraction, SSRF guard, block-page detection
  retriever.ts             Question embedding + match_chunks RPC
  llm.ts                   Groq client + Gemini fallback (withFallback), grounding prompt (<retrieved_context> fencing), streaming generator, query condenser, quote extraction, quiz generation
  quiz.ts                  Quiz types, LaTeX-safe JSON parsing + validation (shared by route and UI)
  quotes.ts                Matches the LLM's evidence quotes against the chunk text → highlight ranges
  markdown.ts              Converts \( \) / \[ \] math delimiters to inline $$ / display $$ blocks for KaTeX
  history.ts               Chat history type + validation (last 10 messages, citations stripped)
  supabase.ts              Server-only Supabase client (service role)
supabase/schema.sql        Tables, ivfflat index, match_chunks()
scripts/eval-dataset.json  Evaluation questions
```

## Limitations & Next Steps

- **User feedback**: the `queries.feedback` column exists, but there's no thumbs up/down UI yet. That would turn query logs into a labeled dataset.
- **Multi-document filtering**: retrieval searches every document. A `document_id` filter in `match_chunks` would let users scope questions.
- **Reranking**: top-k comes from cosine similarity alone. A cross-encoder reranker would improve precision on larger corpora.
- **Highlights prove presence, not interpretation**: a highlighted passage is guaranteed to exist in the cited document, because the server matches it against the chunk text. It does not prove that the answer interprets it correctly or that it supports the sentence that cites it; that is still the LLM's judgment, and is not checked.
- **Small eval**: the eval has only 10 questions and one final run, and none of them are multi-turn, so follow-up handling (including the query condenser) is not measured.
- **Judge reliability**: the judge (Gemini) is now a different model from the generator (Groq), but it is still an LLM, and its scores have not been checked against human labels.
- **Basic auth only**: deleting is protected by one shared admin password with no rate limiting, and the rest of the app (chat, ingest, document list) is open. Real user accounts would be the next step before a public deployment.
- **Conversation memory is client-side**: history lives in the browser's `localStorage` (it survives tab switches and reloads, but not another browser or device), and only the last 5 exchanges are sent.
- **Scanned PDFs**: PDFs without a text layer (scanned images) are rejected. OCR, for example with Tesseract, would make them searchable.
- **Web scraping limits**: URL ingestion falls back to Jina Reader, but neither gets past strict anti-bot protection. Sites like LinkedIn, Cloudflare-protected pages and CAPTCHA-walled sites (also Reddit, npm, G2) block automated scrapers and serve a challenge or a login/sign-up wall instead of the actual content. Cloudflare challenges and CAPTCHA pages are detected and rejected with an error, but a login wall is not always recognized and can be ingested as if it were the page. **Workaround**: for these sites, use the **Text** ingestion mode and paste the content manually, so only the real content reaches the vector database.
- **Third-party fallback & injection limits**: the Jina Reader fallback sends the URL to an external service (rate-limited without an API key), and some publishers block Jina entirely. Context fencing reduces prompt-injection risk but doesn't eliminate it. Stricter options are a sanitizing pass at ingest time or a separate classifier.

## Future Work & Roadmap (V2)

While the current MVP is fully functional and evaluated, the following upgrades are planned for V2 to push the system towards a more advanced, production-grade architecture:

- **Hybrid Search (BM25 + Vector):** Currently relying solely on cosine similarity (pgvector). Future iterations will combine Full-Text Search (tsvector) with vector search using Reciprocal Rank Fusion (RRF) to improve retrieval for specific keywords, error codes, and acronyms.
- **Background Processing for Large Docs:** Currently, ingestion is limited to 60k characters to prevent serverless timeouts. A future upgrade will involve a queue system (e.g., Inngest or Upstash) to handle massive documents asynchronously.
- **Advanced UI Feedback:** Add thumbs up/down UI to turn query logs into a labeled dataset for fine-tuning.
- **OCR Integration:** Implement Tesseract.js to extract text from scanned PDFs.
- **Knowledge Distillation for Local Deployment:** To eliminate API dependencies and reduce latency to zero, we plan to implement a distillation pipeline. This involves using a large teacher model (e.g., DeepSeek-R1) to generate high-quality synthetic datasets (prompts + reasoning traces) based on the ingested documents. A smaller student model (e.g., Qwen2.5-1.5B or Llama-3.2-3B) will then be fine-tuned using QLoRA/Unsloth on this dataset. Finally, the model will be exported to GGUF format and deployed locally via Ollama, creating a fully offline, privacy-preserving RAG system.
