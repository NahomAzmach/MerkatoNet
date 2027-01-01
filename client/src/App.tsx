import { lazy, Suspense, useEffect } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { useGet, type Me } from "./api";
import { noChoiceYet, useT } from "./lang";
import { Landing } from "./pages/Landing";
import { Join, Login, Signup } from "./pages/Auth";
import { Market, ListingPage, OfferPage, ReceiptPage } from "./pages/Public";

// The console carries the map library. Someone scanning a QR code on a weak connection shouldn't download it.
const Console = lazy(() => import("./pages/Console"));

export function App() {
  const [path] = useLocation();
  const me = useGet<Me>("/me").data;
  const { setLang } = useT();
  useEffect(() => { if (me?.user && noChoiceYet()) setLang(me.user.lang); }, [me?.user?.id]);
  useEffect(() => { window.scrollTo(0, 0); }, [path]);
  return (
    <Switch>
      <Route path="/" component={Landing} />
      <Route path="/market" component={Market} />
      <Route path="/market/:id">{(p) => <ListingPage id={p.id} />}</Route>
      <Route path="/offer/:token">{(p) => <OfferPage token={p.token} />}</Route>
      <Route path="/r/:token">{(p) => <ReceiptPage token={p.token} />}</Route>
      <Route path="/login" component={Login} />
      <Route path="/signup" component={Signup} />
      <Route path="/join" component={Join} />
      <Route path="/app" nest>{me === undefined ? null : me.user ? <Suspense fallback={null}><Console /></Suspense> : <Redirect to="~/login" />}</Route>
      <Route><main className="mx-auto max-w-xl px-5 py-20"><h1 className="mb-3 text-3xl">This page doesn't exist</h1><a className="link" href="/">Go to the start page</a></main></Route>
    </Switch>
  );
}
