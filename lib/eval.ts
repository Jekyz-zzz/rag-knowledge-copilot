// Types of the eval API (POST /api/eval), shared by the route and components/EvalDashboard.tsx.
// Keep this file free of server-only imports.

/** What the system did with a question: answered it, or gave the exact REFUSAL string. */
export type EvalBehavior = "answer" | "refuse";

export interface EvalResult {
  question: string;
  /** From the dataset: whether the ingested documents contain the answer. */
  answerable: boolean;
  expected: EvalBehavior;
  actual: EvalBehavior;
  behavior_correct: boolean;
  /** Which provider generated the answer; null when nothing was retrieved and no model was called. */
  provider: "Groq" | "Gemini" | null;
  answer: string;
  retrieval_count: number;
  /** Judge scores, 0 to 1. null when the judge failed (see judge_error); such rows are left out of the averages. */
  faithfulness: number | null;
  relevance: number | null;
  judge_reason: string | null;
  judge_error: string | null;
}

export interface EvalSummary {
  n: number;
  /** Averages over the judged rows only; null when no row was judged. */
  faithfulness: number | null;
  relevance: number | null;
  judged: number;
  flagged: number;
  /** Deterministic: share of rows where the system answered/refused as the dataset expects. */
  behavior_accuracy: number;
  behavior_correct: number;
  /** How many answers each provider generated ("none": refused without a model call). */
  providers: { Groq: number; Gemini: number; none: number };
  judge_model: string;
}

export interface EvalResponse {
  summary: EvalSummary;
  results: EvalResult[];
}
