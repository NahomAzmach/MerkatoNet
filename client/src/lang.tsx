import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Lang } from "@shared/domain";
import { errorText, sayReason } from "@shared/messages";
import { ApiError } from "./api";
import { STRINGS, type StringKey } from "./strings";

const KEY = "merkatonet.lang";
const stored = () => { const l = localStorage.getItem(KEY); return l === "en" || l === "am" || l === "om" ? l : null; };
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState<Lang>(stored() ?? "en");
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l: Lang) => { localStorage.setItem(KEY, l); set(l); }, []);
  return <Ctx.Provider value={useMemo(() => ({ lang, setLang }), [lang, setLang])}>{children}</Ctx.Provider>;
}
/** The language from someone's account applies until they pick one on this device. */
export const noChoiceYet = () => !stored();

export function useT() {
  const { lang, setLang } = useContext(Ctx);
  const t = useCallback((k: StringKey, v: Record<string, string | number> = {}) =>
    // {n|plot|plots} picks the English singular or plural.
    STRINGS[k][lang].replace(/\{(\w+)\|(\w+)\|(\w+)\}/g, (_, n, one, many) => `${v[n]} ${v[n] === 1 ? one : many}`).replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? "")), [lang]);
  return {
    lang, setLang, t,
    /** A sentence, because it stands alone on these screens. */
    reason: (r: string) => { const s = sayReason(lang, r); return s.charAt(0).toUpperCase() + s.slice(1) + (lang === "am" ? "።" : "."); },
    error: (e: unknown) => e instanceof ApiError ? errorText(lang, e.code, e.message) : "The server can't be reached. Check the connection and try again.",
  };
}
export const LANG_NAMES: Record<Lang, string> = { om: "Afaan Oromoo", am: "አማርኛ", en: "English" };
