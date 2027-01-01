import { Globe } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Lang } from "@shared/domain";
import { api, useMe } from "./api";
import { LANG_NAMES, useT } from "./lang";

export const Logo = () => (
  <span className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight"><img src="/icon.svg" alt="" className="h-8 w-8 rounded ring-1 ring-white/25" />MerkatoNet</span>
);

export function LangPicker({ dark }: { dark?: boolean }) {
  const { lang, setLang } = useT(), me = useMe();
  return (
    <label className="relative inline-flex min-h-11 items-center gap-2">
      <Globe aria-hidden className="h-4 w-4" /><span className="sr-only">Language / ቋንቋ / Afaan</span>
      <select value={lang} onChange={(e) => { const l = e.target.value as Lang; setLang(l); if (me?.user) void api("PATCH", "/me", { lang: l }); }}
        className={`min-h-11 rounded-md bg-transparent py-1 pr-1 text-base ${dark ? "text-white [&>option]:text-ink" : ""}`}>
        {(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}
      </select>
    </label>
  );
}

/** Frame for pages anyone can open. */
export function PublicShell({ children, langs }: { children: ReactNode; langs?: boolean }) {
  const me = useMe();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="on-dark bg-forest text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3">
          <Link href="/"><Logo /></Link>
          <nav className="flex items-center gap-5">
            {langs && <LangPicker dark />}
            <Link href="/market" className="py-2 hover:underline">Market</Link>
            {me?.user ? <Link href="/app" className="py-2 hover:underline">My station</Link> : <Link href="/login" className="py-2 hover:underline">Sign in</Link>}
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-line">
        <p className="mx-auto max-w-6xl px-5 py-6 text-sm text-soft">MerkatoNet prepares evidence. It doesn't certify coffee. The EU operator makes the final decision and files the due diligence statement. Satellite images contain modified Copernicus Sentinel data.</p>
      </footer>
    </div>
  );
}
