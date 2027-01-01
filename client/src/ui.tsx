import * as RD from "@radix-ui/react-dialog";
import clsx from "clsx";
import { Pause, X } from "lucide-react";
import { createContext, useCallback, useContext, useId, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Lane, PlotState } from "@shared/domain";
import { LANE_OF } from "@shared/domain";
import { useT } from "./lang";

export const LANE_BG: Record<Lane, string> = { A: "bg-a", HOLD: "bg-hold", B: "bg-b" };
export const LANE_WASH: Record<Lane, string> = { A: "bg-a-wash", HOLD: "bg-hold-wash", B: "bg-b-wash" };
export const LANE_TEXT: Record<Lane, string> = { A: "text-a-deep", HOLD: "text-hold-deep", B: "text-b-deep" };
export const LANE_HEX: Record<Lane, string> = { A: "#26a65b", HOLD: "#f5a623", B: "#d33e36" };

export function Button({ kind = "primary", lane, busy, className, children, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "secondary" | "quiet" | "danger"; lane?: Lane; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={clsx(
      "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 py-2 text-base font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55",
      lane ? { A: "bg-a-deep text-white hover:bg-[#0b4a27]", HOLD: "bg-hold text-ink hover:bg-[#e2951a]", B: "bg-b-deep text-white hover:bg-[#7a1b16]" }[lane]
        : { primary: "bg-forest text-white hover:bg-forest-mid", secondary: "border border-[#93a39a] bg-white hover:bg-forest-light", quiet: "text-forest-mid hover:bg-forest-light", danger: "border border-b-deep bg-white text-b-deep hover:bg-b-wash" }[kind],
      className)}>{children}</button>
  );
}

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; className?: string; children: (p: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  const note = error || hint;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      {children({ id, ...(note ? { "aria-describedby": `${id}-n` } : {}) })}
      {note && <p id={`${id}-n`} className={clsx("mt-1.5 text-sm", error ? "text-b-deep" : "text-soft")}>{note}</p>}
    </div>
  );
}
export const Check = ({ checked, onChange, children, hint }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode }) => (
  <label className="flex gap-3 text-base">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-forest" />
    <span>{children}{hint && <span className="mt-1 block text-sm text-soft">{hint}</span>}</span>
  </label>
);

/** The lane mark: a letter or a pause sign as well as a colour. */
export function LaneMark({ lane, size = "md" }: { lane: Lane; size?: "sm" | "md" | "lg" }) {
  return (
    <span aria-hidden className={clsx("inline-grid shrink-0 place-items-center rounded font-bold", LANE_BG[lane], lane === "B" ? "text-white" : "text-ink",
      { sm: "h-5 w-5 text-xs", md: "h-8 w-8 text-lg", lg: "h-14 w-14 rounded-lg text-3xl" }[size])}>
      {lane === "HOLD" ? <Pause className={{ sm: "h-3 w-3", md: "h-4 w-4", lg: "h-7 w-7" }[size]} fill="currentColor" strokeWidth={0} /> : lane}
    </span>
  );
}
export function StateTag({ state }: { state: PlotState }) {
  const { t } = useT();
  const lane = LANE_OF[state];
  return <span className="inline-flex items-center gap-2 font-medium"><LaneMark lane={lane} size="sm" />{t(`st_${state}`)}</span>;
}

export function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const { t } = useT();
  return (
    <RD.Root open onOpenChange={(o) => !o && onClose()}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <RD.Content aria-describedby={undefined} className={clsx("fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto rounded-t-xl bg-sheet p-5 sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:p-6", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <RD.Title className="text-xl">{title}</RD.Title>
            <RD.Close className="-m-2 rounded-md p-2 hover:bg-mist" aria-label={t("close")}><X className="h-5 w-5" /></RD.Close>
          </div>
          {children}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

type Note = { id: number; text: string; bad?: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export function Toasts({ children }: { children: ReactNode }) {
  const [list, set] = useState<Note[]>([]);
  const add = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    set((l) => [...l.slice(-2), { id, text, bad }]);
    setTimeout(() => set((l) => l.filter((n) => n.id !== id)), bad ? 9000 : 5000);
  }, []);
  return (
    <ToastCtx.Provider value={add}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-20 z-[60] flex flex-col items-center gap-2 lg:bottom-6">
        {list.map((n) => <p key={n.id} className={clsx("max-w-lg rounded-md px-4 py-3 text-white shadow-lg", n.bad ? "bg-b-deep" : "bg-ink")}>{n.text}</p>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
/** Standard answer to a failed action. */
export function useFail() {
  const toast = useToast(), { error } = useT();
  return (e: unknown) => toast(error(e), true);
}

export const Title = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl sm:text-3xl">{children}</h1>{aside && <div className="flex flex-wrap gap-2">{aside}</div>}</div>
);
export const Empty = ({ children }: { children: ReactNode }) => <div className="card px-5 py-8 text-soft">{children}</div>;

export function Load<T>({ q, children }: { q: { data?: T; error: unknown; refetch: () => unknown }; children: (d: T) => ReactNode }) {
  const { t, error } = useT();
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <Empty><p className="mb-3 text-ink">{t("load_failed")} {error(q.error)}</p><Button kind="secondary" onClick={() => q.refetch()}>{t("try_again")}</Button></Empty>;
  return <p role="status" className="py-10 text-soft">{t("loading")}…</p>;
}

export const num = (n: number, digits = 1) => n.toLocaleString("en", { maximumFractionDigits: digits });
export const kg = (n: number) => `${num(n)} kg`;
export const usd = (n: number) => `$${n.toFixed(2)}`;
export const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
export const time = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
