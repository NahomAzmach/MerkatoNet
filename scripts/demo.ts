/**
 * Fills a running server with a made-up washing station, through the same API the app uses.
 * Usage: npm run dev, then in another terminal: npm run demo
 */
import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const BASE = (process.argv[2] ?? process.env.PUBLIC_URL ?? "http://localhost:5000").replace(/\/$/, "");
const sample = (f: string) => path.resolve("samples", f);

class Client {
  cookie = "";
  async call<T = any>(method: string, url: string, body?: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    const r = await fetch(`${BASE}/api${url}`, {
      method, headers: { cookie: this.cookie, ...(body && !isForm ? { "content-type": "application/json" } : {}) },
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
    const set = r.headers.getSetCookie().find((c) => c.startsWith("merkatonet="));
    if (set) this.cookie = set.split(";")[0];
    const j = await r.json();
    if (!r.ok) throw new Error(`${method} ${url}: ${j.message} ${j.details ? JSON.stringify(j.details) : ""}`);
    return j as T;
  }
}
const form = (files: Record<string, string>, fields: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(files)) f.set(k, new Blob([new Uint8Array(fs.readFileSync(sample(v)))]), v);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const suffix = randomInt(1000, 9999);
const password = `demo-${randomInt(100000, 999999)}`;
const manager = new Client(), clerk = new Client(), buyer = new Client();

await manager.call("POST", "/auth/signup", {
  station: "Laga Buna Washing Station (demo)", cooperative: "Demo cooperative", region: "Guji, Oromia", woreda: "Adola",
  name: "Demo Manager", username: `demo${suffix}`, password, lang: "en",
});
const { inviteCode } = await manager.call("POST", "/team", { name: "Demo Clerk", role: "clerk", lang: "om" });
await clerk.call("POST", "/auth/join", { code: inviteCode, username: `clerk${suffix}`, password });
await manager.call("POST", "/documents", form({ file: "cooperative-registration.pdf" }, { category: "cooperative_registration" }));

for (const file of ["ects-export.csv", "walked-plots.geojson"]) {
  const r = await clerk.call("POST", "/plots/import", form({ file }, { consent: "true" }));
  console.log(`${file}: ${r.added} plots in, ${Object.values(r.fixes as Record<string, number>).reduce((a, b) => a + b, 0)} repairs, ${r.rejected.length} rejected`);
}

process.stdout.write("Checking plots against satellite maps");
type P = { id: number; label: string; state: string; imageryStatus: string; farmer: { id: number; code: string } };
let plots: P[] = [];
for (const end = Date.now() + 5 * 60_000; ;) {
  plots = await manager.call<P[]>("GET", "/plots");
  if (plots.every((p) => p.state !== "checking" && !["pending", "running"].includes(p.imageryStatus))) break;
  if (Date.now() > end) { console.log("\nStill waiting for some satellite images. Carrying on."); break; }
  process.stdout.write(".");
  await new Promise((ok) => setTimeout(ok, 2000));
}
console.log("\n" + plots.map((p) => `  ${p.label}: ${p.state}`).join("\n"));
const plot = (label: string) => plots.find((p) => p.label === label)!;
const farmer = (code: string) => plots.find((p) => p.farmer.code === code)!.farmer.id;
const deliver = (code: string, kg: number) => clerk.call("POST", "/deliveries", { farmerId: farmer(code), kg });
const good = JSON.stringify({ coffeeBefore2021: "yes", treesCut: "no", landRight: "yes" });

// The clerk visits plots the maps could not settle.
await clerk.call("POST", `/plots/${plot("Laga 9").id}/evidence`, form({ photo: "photo-1.jpg", voice: "voice-om.ogg" }, {
  lang: "om", answers: good, statement: "Buna kana abbaa kootu dhaabe. Waggaa digdama ol ta'eera. Gaaddisa jala jira, mukni hin murame.",
}));
await manager.call("PATCH", `/plots/${plot("Laga 9").id}/statement`, {
  statement: "Buna kana abbaa kootu dhaabe. Waggaa digdama ol ta'eera. Gaaddisa jala jira, mukni hin murame.",
  translation: "My father planted this coffee. It has been more than twenty years. It is under shade, no trees were cut.",
});
await manager.call("POST", `/plots/${plot("Laga 9").id}/review`, { decision: "approve", note: "Demo decision: old shade coffee, photo taken on the plot, and the 2020 and recent images look the same." });
await clerk.call("POST", `/plots/${plot("Laga 10").id}/evidence`, form({ photo: "photo-2.jpg", voice: "voice-am.ogg" }, {
  lang: "am", answers: good, statement: "ይህን ቡና አባቴ ነው የተከለው። ጥላ ዛፎች አሉ፣ ዛፍ አልቆረጥንም።",
}));

// First lot: two farmers cleared by the maps, one by review. Sealed, listed, with one offer waiting.
await deliver("F-0001", 420);
await deliver("F-0002", 365);
await deliver("F-0009", 280);
const lotOf = async (lane: string) => (await manager.call<any[]>("GET", "/lots")).find((l) => l.lane === lane && l.status === "open");
const first = await lotOf("A");
const sealed = await manager.call("POST", `/lots/${first.id}/seal`);
console.log(`${sealed.code} sealed. Evidence pack: ${(sealed.packSize / 1e6).toFixed(1)} MB`);
const listing = await manager.call("PUT", `/lots/${first.id}/listing`, { process: "washed", greenKg: 170, askUsdPerKg: 9.4, notes: "Demo lot. Not real coffee." });
const offer = await buyer.call("POST", `/public/listings/${listing.id}/offers`, {
  buyerName: "Demo Buyer", buyerEmail: "buyer@example.com", company: "Demo Roasters", country: "Germany", operatorSize: "small", kg: 170, usdPerKg: 9.1, message: "Demo offer.",
});

// Today's queue: some clean, some held, some to Lot B, one appeal.
await deliver("F-0003", 510);
await deliver("F-0013", 340);
await deliver("F-0010", 190);
await deliver("F-0004", 225);
await deliver("F-0011", 300);
await deliver("F-0012", 260);
if (plot("Laga 12").state === "flagged") {
  await clerk.call("POST", `/plots/${plot("Laga 12").id}/appeal`, { note: "Demo appeal: the farmer says a storm took the trees, not an axe." });
}

console.log(`
Ready at ${BASE}
  Manager   demo${suffix}  /  ${password}
  Clerk     clerk${suffix}  /  ${password}
  Buyer's offer page   ${BASE}/offer/${offer.token}
Everything in it is made up, apart from the satellite data.`);
