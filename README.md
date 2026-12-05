# RAG Knowledge Copilot

A retrieval-grounded Q&A app: paste documents, ask questions, get streamed answers with inline citations (`[1]`, `[2]`), and measure answer quality with an automated LLM-as-judge evaluation. Built with Next.js 14, Supabase pgvector, Google Gemini embeddings (`gemini-embedding-001`, 768d), and Groq (`openai/gpt-oss-120b`). Everything runs on free tiers, using the `openai` SDK against each provider's OpenAI-compatible endpoint. It covers the whole RAG loop: ingestion, retrieval, grounded generation, evaluation, and query logging.

## Why this project

- **Grounded RAG**: the model answers only from retrieved context. When the answer is not there, it replies exactly *"I don't have enough information in the provided documents."*
- **Citations**: every claim is tied to a numbered source chunk (`[1]`, `[2]`, ...).
- **Evaluation-driven**: a built-in eval harness scores faithfulness and relevance per question, so retrieval and prompt changes are measured, not guessed.
- **Observability**: every chat query is logged with its answer, retrieved chunk ids, similarity scores, and latency.

## Architecture

```
 ┌──────────┐   ┌─────────┐   ┌────────────────────────┐   ┌──────────────────────┐
 │  Upload  │──▶│  Chunk  │──▶│  Embed                 │──▶│  Supabase pgvector   │
 │ (paste)  │   │ 1200/200│   │ gemini-embedding-001   │   │  chunks.embedding    │
 └──────────┘   └─────────┘   └────────────────────────┘   └──────────┬───────────┘
                                                                      │
 ┌──────────┐   ┌────────────────────────┐   ┌──────────────────────┐ │
 │ Question │──▶│  Embed question        │──▶│ Retrieve: match_chunks│◀┘
 └──────────┘   └────────────────────────┘   │ cosine, top-5, ≥0.3   │
                                             └──────────┬───────────┘
                                                        ▼
                ┌──────────────────────┐   ┌────────────────────────┐
                │ Stream to browser    │◀──│ LLM: Groq gpt-oss-120b │
                │ + log to `queries`   │   │ grounded, cites [n]    │
                └──────────────────────┘   └────────────────────────┘
```

| Layer | File |
|---|---|
| Chunking | `lib/chunker.ts` |
| Embeddings | `lib/embedder.ts` |
| Retrieval | `lib/retriever.ts` + `match_chunks` in `supabase/schema.sql` |
| Generation | `lib/llm.ts` |
| API | `app/api/{ingest,chat,eval}/route.ts` |

## Setup

1. **Supabase**: create a project, open the SQL editor, and run `supabase/schema.sql`.
2. **Environment**: copy `.env.example` to `.env.local` and fill in:
   ```
   GROQ_API_KEY=gsk_...                           # console.groq.com → API Keys
   GEMINI_API_KEY=...                             # aistudio.google.com → Get API key
   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=sb_secret_...        # Project Settings → API Keys → Secret key (or legacy service_role). NOT the publishable key. Server-only.
   ```
3. **Run**:
   ```bash
   npm install
   npm run dev
   ```
   Open http://localhost:3000.

## How to use

1. **Ingest**: enter a title, paste text (e.g. a CV or doc), and click **Ingest**. You'll see `Ingested N chunks`.
2. **Chat**: ask a question and click **Ask**. The answer streams in with inline citations like `[1]`. Ask something not in your documents to see the refusal.
3. **Eval**: edit `scripts/eval-dataset.json` with questions about your documents, then click **Run evaluation**. You get average faithfulness and relevance, plus a per-question table with retrieval counts.

## Evaluation

Each question in `scripts/eval-dataset.json` is retrieved, answered, and then scored by a Groq `openai/gpt-oss-120b` judge (JSON mode) on:

- **Faithfulness** (0–1): is the answer supported by the retrieved contexts?
- **Relevance** (0–1): does the answer address the question?

Results (fill in after running):

| Question | Faithfulness | Relevance | Retrieval count |
|---|---|---|---|
| _TBD_ | | | |
| **Average** | | | |

## Limitations & next steps

- **Feedback logging**: `queries.feedback` exists in the schema but there's no thumbs up/down UI yet.
- **Multi-doc filtering**: retrieval searches all documents; add a `document_id` filter to `match_chunks` to scope questions.
- **Reranker**: top-k is pure cosine similarity; a cross-encoder reranker (e.g. Cohere Rerank) would improve precision.
- The judge model is the same as the generator, so scores can be biased in its favor. A stronger or different judge model would make them more reliable.
- Single-turn only, no conversation history.
