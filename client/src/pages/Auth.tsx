import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import type { Lang } from "@shared/domain";
import { api, queryClient, type Me } from "../api";
import { LANG_NAMES, useT } from "../lang";
import { PublicShell } from "../Shell";
import { Button, Field } from "../ui";

function Form({ title, url, submit, children, extra, foot }: { title: string; url: string; submit: string; children: ReactNode; extra?: Record<string, string>; foot: ReactNode }) {
  const [, go] = useLocation();
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const { error } = useT();
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("POST", url, { ...Object.fromEntries(new FormData(e.currentTarget)), ...extra });
      queryClient.clear();
      queryClient.setQueryData(["/me"], await api<Me>("GET", "/me"));
      go("/app");
    } catch (x) { setErr(error(x)); setBusy(false); }
  };
  return (
    <PublicShell langs>
      <div className="mx-auto max-w-lg px-5 py-10 sm:py-14">
        <h1 className="mb-6 text-3xl">{title}</h1>
        <form onSubmit={send} className="card space-y-4 p-5 sm:p-6">
          {children}
          {err && <p role="alert" className="rounded-md bg-b-wash px-3 py-2.5 text-b-deep">{err}</p>}
          <Button type="submit" busy={busy} className="w-full">{submit}</Button>
        </form>
        <p className="mt-5 text-soft">{foot}</p>
      </div>
    </PublicShell>
  );
}
const Login_ = ({ fresh }: { fresh?: boolean }) => (
  <>
    <Field label="Username">{(p) => <input {...p} name="username" required autoCapitalize="none" autoComplete="username" className="field" />}</Field>
    <Field label="Password" hint={fresh ? "At least 8 characters." : undefined}>{(p) => <input {...p} name="password" type="password" required minLength={fresh ? 8 : 1} autoComplete={fresh ? "new-password" : "current-password"} className="field" />}</Field>
  </>
);

export const Login = () => (
  <Form title="Sign in" url="/auth/login" submit="Sign in" foot={<>New here? <Link href="/signup" className="link">Set up a washing station</Link> or <Link href="/join" className="link">join with a code</Link>.</>}>
    <Login_ />
  </Form>
);
export const Join = () => (
  <Form title="Join your station" url="/auth/join" submit="Join" foot="Your manager finds the code under Settings. A new code also lets you choose a new password.">
    <Field label="Invite code">{(p) => <input {...p} name="code" required autoCapitalize="characters" autoComplete="off" className="field tagno uppercase" />}</Field>
    <Login_ fresh />
  </Form>
);
export function Signup() {
  const { lang, setLang } = useT();
  return (
    <Form title="Set up a washing station" url="/auth/signup" submit="Create station" foot={<>Does your station already use MerkatoNet? <Link href="/join" className="link">Join with a code</Link>.</>}>
      <Field label="Name of the washing station">{(p) => <input {...p} name="station" required maxLength={120} className="field" />}</Field>
      <Field label="Cooperative or company (optional)">{(p) => <input {...p} name="cooperative" maxLength={200} className="field" />}</Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Region or zone (optional)">{(p) => <input {...p} name="region" placeholder="Guji, Oromia" maxLength={80} className="field" />}</Field>
        <Field label="Woreda (optional)">{(p) => <input {...p} name="woreda" maxLength={80} className="field" />}</Field>
      </div>
      <Field label="Your name" hint="You become the station manager.">{(p) => <input {...p} name="name" required maxLength={120} autoComplete="name" className="field" />}</Field>
      <Field label="Language">{(p) => <select {...p} name="lang" value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="field">{(Object.keys(LANG_NAMES) as Lang[]).map((l) => <option key={l} value={l}>{LANG_NAMES[l]}</option>)}</select>}</Field>
      <Login_ fresh />
    </Form>
  );
}
