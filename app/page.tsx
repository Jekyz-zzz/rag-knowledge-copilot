import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Chat from "@/components/Chat";
import Quiz from "@/components/Quiz";
import Upload from "@/components/Upload";
import EvalDashboard from "@/components/EvalDashboard";

const TABS = [
  { value: "chat", label: "Chat" },
  { value: "quiz", label: "Quiz" },
  { value: "ingest", label: "Ingest" },
  { value: "eval", label: "Eval" },
] as const;

// One column for the whole app: the header, Chat, Quiz, Ingest and Eval all share this width and gutter.
const PAGE = "mx-auto w-full max-w-7xl px-4 md:px-8";

// Header is h-14 (3.5rem); the Chat tab fills the rest of the viewport: calc(100dvh - 3.5rem).
export default function Home() {
  return (
    <Tabs defaultValue="chat" className="flex min-h-[100dvh] flex-col bg-zinc-950">
      <header className="sticky top-0 z-40 h-14 shrink-0 border-b border-zinc-800 bg-zinc-950">
        <div className={`${PAGE} flex h-full items-center justify-between gap-6`}>
          <div className="flex items-baseline gap-3">
            <h1 className="font-serif text-lg tracking-tight text-zinc-50">
              <span className="sr-only sm:not-sr-only">RAG Knowledge Copilot</span>
              <span aria-hidden className="ml-1 inline-block h-[0.2em] w-[0.2em] bg-amber-400" />
            </h1>
            <p className="hidden font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-600 xl:block">
              Grounded answers with citations
            </p>
          </div>

          {/* Underline tabs: muted at rest, white with a full-width rule on the header's bottom edge when active. */}
          <TabsList className="h-full gap-6 rounded-none bg-transparent p-0 sm:gap-8">
            {TABS.map(({ value, label }, i) => (
              <TabsTrigger
                key={value}
                value={value}
                className="group relative h-full gap-2 rounded-none px-0 py-0 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500 transition-colors hover:text-zinc-200 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:text-zinc-100 data-[state=active]:bg-transparent data-[state=active]:text-zinc-50 data-[state=active]:shadow-none"
              >
                <span className="hidden text-zinc-700 group-data-[state=active]:text-amber-400 sm:inline">
                  {String(i + 1).padStart(2, "0")}
                </span>
                {label}
                <span
                  aria-hidden
                  className="absolute inset-x-0 -bottom-px h-px origin-left scale-x-0 bg-zinc-50 transition-transform duration-300 ease-out group-hover:scale-x-100 group-hover:bg-zinc-600 group-data-[state=active]:scale-x-100 group-data-[state=active]:bg-zinc-50"
                />
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </header>

      <TabsContent value="chat" className="mt-0 flex-1 focus-visible:ring-0 focus-visible:ring-offset-0">
        <div className={PAGE}>
          <Chat />
        </div>
      </TabsContent>
      <TabsContent value="quiz" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        {/* The lobby uses the full width; play and results narrow themselves to max-w-3xl. */}
        <div className={`${PAGE} py-10 md:py-14`}>
          <Quiz />
        </div>
      </TabsContent>
      <TabsContent value="ingest" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        <div className={`${PAGE} py-10 md:py-14`}>
          <Upload />
        </div>
      </TabsContent>
      <TabsContent value="eval" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        <div className={`${PAGE} py-10 md:py-14`}>
          <EvalDashboard />
        </div>
      </TabsContent>
    </Tabs>
  );
}
