import { cn } from "@/lib/utils";

export interface Stop { name: string; detail?: string | null | undefined; set: boolean }
/**
 * The path a request takes, from the harness to the model. Lines are dashed while a stop is still open,
 * solid once it is chosen, and coloured only after a real request has travelled along them.
 */
export function RouteLine({ stops, state, className }: { stops: Stop[]; state: "planning" | "waiting" | "live" | "broken"; className?: string }) {
  return (
    <ol className={cn("flex flex-col gap-0 sm:flex-row sm:items-start", className)}>
      {stops.map((s, i) => {
        const previous = stops[i - 1], solid = !!previous?.set && s.set;
        return (
          <li key={i} className={cn("flex min-w-0 flex-col sm:flex-row sm:items-start", i > 0 && "sm:flex-1")}>
            {i > 0 && (
              <>
                <svg aria-hidden className="mx-3 mt-1.5 hidden h-3 min-w-6 flex-1 sm:block" preserveAspectRatio="none"><Line solid={solid} state={state} x2="100%" y1="6" y2="6" /></svg>
                <svg aria-hidden className="ml-[5px] h-5 w-0.5 sm:hidden"><Line solid={solid} state={state} x2="1" y1="0" y2="100%" vertical /></svg>
              </>
            )}
            <div className="flex min-w-0 items-start gap-2.5 sm:max-w-56">
              <span aria-hidden className={cn("mt-1.5 size-3 shrink-0 rounded-full border-2", s.set ? (state === "live" ? "border-accent bg-accent" : state === "broken" ? "border-bad" : "border-ink bg-ink") : "border-dashed border-line-strong")} />
              <div className="min-w-0"><p className={cn("truncate font-medium leading-6", !s.set && "font-normal text-ink-2")}>{s.name}</p>{s.detail && <p className="truncate text-sm text-ink-2">{s.detail}</p>}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
function Line({ solid, state, x2, y1, y2, vertical }: { solid: boolean; state: string; x2: string; y1: string; y2: string; vertical?: boolean }) {
  const stroke = state === "live" ? "var(--accent)" : state === "broken" ? "var(--bad)" : solid ? "var(--ink)" : "var(--line-strong)";
  return <line x1={vertical ? "1" : "0"} x2={x2} y1={y1} y2={y2} stroke={stroke} strokeWidth="2" strokeDasharray={solid && state !== "waiting" && state !== "broken" ? undefined : "6 6"} style={state === "waiting" && solid ? { animation: "travel 1.1s linear infinite reverse" } : undefined} />;
}
