import type { ReactNode } from "react";
import { ArrowRight, CircleAlert, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shared building blocks of the editorial / Swiss design system used by every tab:
 * mono captions, serif page titles, hairline rules and square-cornered actions. No cards,
 * shadows, gradients or glow.
 */

/** Mono uppercase caption for labels, column heads and metadata. */
export const CAPTION = "font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-zinc-500";

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn(CAPTION, className)}>{children}</p>;
}

/** The amber square that ends every page title in place of a full stop. */
export function TitleMark() {
  return <span aria-hidden className="ml-1.5 inline-block h-[0.17em] w-[0.17em] bg-amber-400" />;
}

/** "Section — Detail" kicker above a page title, the two words split by a short rule. */
export function Kicker({ section, detail, className }: { section: string; detail: string; className?: string }) {
  return (
    <p className={cn("flex items-center gap-3 font-mono text-xs uppercase tracking-widest text-zinc-500", className)}>
      <span>{section}</span>
      <span aria-hidden className="h-px w-8 bg-zinc-700" />
      <span>{detail}</span>
    </p>
  );
}

/** Page header shared by Chat, Ingest and Eval: kicker, serif title, optional lede and action. */
export function PageHeader({
  section,
  detail,
  title,
  description,
  action,
  className,
}: {
  section: string;
  detail: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-6 border-b border-zinc-800 pb-8 sm:flex-row sm:items-end sm:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        <Kicker section={section} detail={detail} className="mb-5" />
        <h2 className="font-serif text-4xl font-normal leading-tight tracking-tight text-zinc-50">
          {title}
          <TitleMark />
        </h2>
        {description && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-zinc-400">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}

/** Section title inside a page: caption-sized serif heading on a hairline rule. */
export function SectionHeading({ title, meta, action }: { title: string; meta?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 pb-4">
      <div className="flex items-baseline gap-3">
        <h3 className="font-serif text-2xl font-normal tracking-tight text-zinc-50">{title}</h3>
        {meta && <span className="font-mono text-xs tabular-nums text-zinc-500">{meta}</span>}
      </div>
      {action}
    </div>
  );
}

/**
 * The primary action of a screen (Start quiz, Ingest, Run evaluation): outlined at rest, solid white
 * on hover while the arrow nudges right. Shows a spinner and `busyLabel` while `busy`.
 */
export function OutlineAction({
  children,
  busy = false,
  busyLabel,
  disabled,
  onClick,
  type = "button",
  className,
}: {
  children: ReactNode;
  busy?: boolean;
  busyLabel?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={cn(
        "group inline-flex h-12 items-center gap-3 rounded-sm border border-zinc-700 bg-zinc-900/70 pl-5 pr-4 text-sm font-medium text-zinc-100 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 enabled:hover:border-zinc-50 enabled:hover:bg-zinc-50 enabled:hover:text-zinc-900 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:bg-transparent disabled:text-zinc-600",
        // A busy button keeps its label readable instead of greying out like a disabled one.
        busy && "disabled:border-zinc-700 disabled:text-zinc-300",
        className
      )}
    >
      {busy ? (
        <>
          {busyLabel ?? children} <LoaderCircle className="h-4 w-4 animate-spin" />
        </>
      ) : (
        <>
          {children}
          <ArrowRight className="h-4 w-4 transition-transform duration-200 ease-out group-enabled:group-hover:translate-x-1" />
        </>
      )}
    </button>
  );
}

/** Small text button for secondary actions (Refresh, New chat): mono caption, underline on hover. */
export function TextAction({
  children,
  onClick,
  disabled,
  className,
  ...rest
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500 underline-offset-4 transition-colors hover:text-zinc-100 hover:underline focus-visible:text-zinc-100 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-3 [&_svg]:w-3",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Inline error line (rose icon + text), no tinted box. */
export function ErrorLine({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p role="alert" className={cn("flex items-start gap-2 text-sm text-rose-400", className)}>
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="break-words">{children}</span>
    </p>
  );
}
