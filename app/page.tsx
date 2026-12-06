import { FileUp, FlaskConical, GraduationCap, MessageSquare, Sparkles } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Chat from "@/components/Chat";
import Quiz from "@/components/Quiz";
import Upload from "@/components/Upload";
import EvalDashboard from "@/components/EvalDashboard";

const TABS = [
  { value: "chat", label: "Chat", icon: MessageSquare },
  { value: "quiz", label: "Quiz", icon: GraduationCap },
  { value: "ingest", label: "Ingest", icon: FileUp },
  { value: "eval", label: "Eval", icon: FlaskConical },
] as const;

// Header is h-14 (3.5rem); the Chat tab fills the rest of the viewport: calc(100dvh - 3.5rem).
export default function Home() {
  return (
    <Tabs defaultValue="chat" className="flex min-h-[100dvh] flex-col bg-zinc-950">
      <header className="sticky top-0 z-40 h-14 shrink-0 border-b border-zinc-800/80 bg-zinc-950/70 backdrop-blur-xl supports-[backdrop-filter]:bg-zinc-950/50">
        <div className="flex h-full items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-gradient-to-br from-indigo-500/30 to-violet-500/5">
              <Sparkles className="h-4 w-4 text-indigo-300" />
            </div>
            <div className="hidden leading-tight sm:block">
              <h1 className="text-sm font-semibold tracking-tight text-zinc-100">RAG Knowledge Copilot</h1>
              <p className="text-xs text-zinc-500">Grounded answers with citations</p>
            </div>
          </div>

          <TabsList className="h-9 border border-zinc-800 bg-zinc-900/80 p-1">
            {TABS.map(({ value, label, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="gap-1.5 px-3 text-zinc-400 data-[state=active]:bg-zinc-800 data-[state=active]:text-zinc-50 data-[state=active]:shadow-[inset_0_0_0_1px_rgba(129,140,248,0.25)]"
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </header>

      <TabsContent value="chat" className="mt-0 flex-1 focus-visible:ring-0 focus-visible:ring-offset-0">
        <Chat />
      </TabsContent>
      <TabsContent value="quiz" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        {/* Wide enough for the two-column lobby; play and results narrow themselves to max-w-3xl. */}
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 md:py-12">
          <Quiz />
        </div>
      </TabsContent>
      <TabsContent value="ingest" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <Upload />
        </div>
      </TabsContent>
      <TabsContent value="eval" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <EvalDashboard />
        </div>
      </TabsContent>
    </Tabs>
  );
}
