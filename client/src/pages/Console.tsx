import clsx from "clsx";
import { Files, Map as MapIcon, MessageCircle, Menu, Package, Scale, ScrollText, Settings as Cog, ShoppingBag, Users, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { api, queryClient, useMe } from "../api";
import { useT } from "../lang";
import { LangPicker, Logo } from "../Shell";
import type { StringKey } from "../strings";
import { Button, Dialog } from "../ui";
import { Board } from "./Board";
import { Copilot } from "./Copilot";
import { Farmers } from "./Farmers";
import { Lots } from "./Lots";
import { Documents, Log, Offers, Settings } from "./Office";
import { PlotPage } from "./PlotPage";
import { Plots } from "./Plots";

const NAV: { to: string; key: StringKey; icon: LucideIcon; manager?: boolean; main?: boolean }[] = [
  { to: "/", key: "nav_board", icon: Scale, main: true }, { to: "/plots", key: "nav_plots", icon: MapIcon, main: true },
  { to: "/lots", key: "nav_lots", icon: Package, main: true }, { to: "/chat", key: "nav_chat", icon: MessageCircle, main: true },
  { to: "/farmers", key: "nav_farmers", icon: Users }, { to: "/offers", key: "nav_offers", icon: ShoppingBag, manager: true },
  { to: "/documents", key: "nav_docs", icon: Files, manager: true }, { to: "/log", key: "nav_log", icon: ScrollText, manager: true },
  { to: "/settings", key: "nav_settings", icon: Cog },
];

export default function Console() {
  const me = useMe()!, { t } = useT();
  const [path] = useLocation();
  const [more, setMore] = useState(false);
  const items = NAV.filter((n) => !n.manager || me.user!.role === "manager");
  const here = (to: string) => (to === "/" ? path === "/" : path.startsWith(to));
  const signOut = async () => { await api("POST", "/auth/logout"); queryClient.clear(); window.location.href = "/"; };
  const row = (n: (typeof NAV)[number], onClick?: () => void) => (
    <Link key={n.to} href={n.to} onClick={onClick} aria-current={here(n.to) ? "page" : undefined}
      className={clsx("flex min-h-11 items-center gap-3 rounded-md px-3 text-base", here(n.to) ? "bg-white font-medium text-forest" : "text-white hover:bg-forest-mid")}>
      <n.icon aria-hidden className="h-5 w-5 shrink-0" />{t(n.key)}
    </Link>
  );
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[15.5rem_1fr]">
      <aside className="on-dark bg-forest text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:p-4 print:hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-2 lg:block lg:px-2 lg:pb-5">
          <div className="min-w-0"><a href="/"><Logo /></a><p className="truncate text-sm text-white/80 lg:mt-3 lg:whitespace-normal">{me.station!.name}, {me.station!.season}</p></div>
          <div className="lg:hidden"><LangPicker dark /></div>
        </div>
        <nav aria-label={t("menu")} className="hidden flex-1 flex-col gap-1 lg:flex">{items.map((n) => row(n))}</nav>
        <div className="hidden px-2 lg:block"><LangPicker dark /><p className="mt-2 text-sm text-white/80">{me.user!.name}</p><button onClick={signOut} className="min-h-11 text-white underline underline-offset-2 hover:no-underline">{t("sign_out")}</button></div>
      </aside>
      <main className="mx-auto w-full max-w-7xl px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">
        <Switch>
          <Route path="/" component={Board} />
          <Route path="/plots" component={Plots} />
          <Route path="/plots/:id">{(p) => <PlotPage key={p.id} id={Number(p.id)} />}</Route>
          <Route path="/lots" component={Lots} />
          <Route path="/chat" component={Copilot} />
          <Route path="/farmers" component={Farmers} />
          <Route path="/offers" component={Offers} />
          <Route path="/documents" component={Documents} />
          <Route path="/log" component={Log} />
          <Route path="/settings" component={Settings} />
          <Route><p>This page doesn't exist. <Link href="/" className="link">{t("nav_board")}</Link></p></Route>
        </Switch>
      </main>
      <nav aria-label={t("menu")} className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
        {items.filter((n) => n.main).map((n) => (
          <Link key={n.to} href={n.to} aria-current={here(n.to) ? "page" : undefined} className={clsx("flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-center text-xs", here(n.to) ? "bg-forest-light font-semibold text-forest" : "text-soft")}>
            <n.icon aria-hidden className="h-5 w-5" />{t(n.key)}
          </Link>
        ))}
        <button onClick={() => setMore(true)} className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs text-soft"><Menu aria-hidden className="h-5 w-5" />{t("menu")}</button>
      </nav>
      {more && <Dialog title={t("menu")} onClose={() => setMore(false)}>
        <div className="on-dark flex flex-col gap-1 rounded-lg bg-forest p-2">{items.filter((n) => !n.main).map((n) => row(n, () => setMore(false)))}</div>
        <div className="mt-4 flex items-center justify-between"><p>{me.user!.name}</p><Button kind="secondary" onClick={signOut}>{t("sign_out")}</Button></div>
      </Dialog>}
    </div>
  );
}
