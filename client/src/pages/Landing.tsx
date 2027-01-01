import { ArrowRight } from "lucide-react";
import { Link } from "wouter";
import type { Lane } from "@shared/domain";
import { PublicShell } from "../Shell";
import { LANE_BG, LaneMark } from "../ui";

const LANES: { lane: Lane; name: string; rows: [string, string][]; note: string }[] = [
  { lane: "A", name: "Lot A, EU-ready", rows: [["Farm beside open fields", "maps show no problem"], ["Old coffee under shade trees", "photo and voice note accepted"]], note: "Sealed with its evidence, ready for a buyer's review." },
  { lane: "HOLD", name: "Hold", rows: [["Trees on the map", "shade coffee or forest?"], ["6 ha farm, one GPS pin", "needs a walked boundary"]], note: "Kept in its own bags until a person decides." },
  { lane: "B", name: "Lot B, domestic or non-EU", rows: [["Trees lost since 2020", "the farmer can appeal"]], note: "Sold where the rule doesn't apply." },
];

export function Landing() {
  return (
    <PublicShell>
      <section className="on-dark bg-forest text-white">
        <div className="mx-auto max-w-6xl px-5 pb-12 pt-10 sm:pb-16 sm:pt-16">
          <h1 className="max-w-3xl text-4xl sm:text-6xl sm:leading-[1.05]">One unchecked farm can cost a whole container its EU sale.</h1>
          <p className="mt-5 max-w-2xl text-lg text-white/85">MerkatoNet checks every plot before its cherry is poured. Clerks at the washing station see which lot each delivery belongs in, in Afaan Oromoo, Amharic or English.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/signup" className="inline-flex min-h-12 items-center gap-2 rounded-md bg-white px-5 font-medium text-forest hover:bg-forest-light">Set up a washing station <ArrowRight className="h-4 w-4" /></Link>
            <Link href="/market" className="inline-flex min-h-12 items-center rounded-md border border-white/50 px-5 font-medium hover:bg-forest-mid">See lots for sale</Link>
          </div>
          <div className="mt-12 grid gap-3 md:grid-cols-[1.35fr_1.15fr_1fr] md:items-stretch" role="list" aria-label="How deliveries are kept apart">
            {LANES.map((l) => (
              <div key={l.lane} role="listitem" className="flex flex-col overflow-hidden rounded-lg bg-white text-ink">
                <div className={`h-2 ${LANE_BG[l.lane]}`} />
                <div className="flex flex-1 flex-col p-5">
                  <p className="flex items-center gap-3 text-lg font-semibold"><LaneMark lane={l.lane} />{l.name}</p>
                  <ul className="mt-4 flex-1 space-y-2">
                    {l.rows.map(([a, b]) => <li key={a} className="rounded-md bg-mist px-3 py-2.5"><span className="font-medium">{a}</span><br /><span className="text-soft">{b}</span></li>)}
                  </ul>
                  <p className="mt-4 text-soft">{l.note}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-8 px-5 py-14 lg:grid-cols-2 lg:items-center">
        <div>
          <h2 className="text-3xl">The map says forest. The farmer grows coffee under it.</h2>
          <p className="mt-4 text-lg text-soft">Ethiopian coffee grows under trees, and forest maps often can't tell shade coffee from natural forest. MerkatoNet doesn't reject those farms. It asks the scout for a photo and the farmer's own words, sets them beside satellite images from before the December 2020 cut-off and from this season, and lets the station manager decide.</p>
          <p className="mt-4 text-lg text-soft">Every decision keeps its reasons, and a farmer who disagrees with the satellite can appeal.</p>
        </div>
        <figure>
          <img src="/canopy.jpg" width={968} height={480} alt="Two satellite views of the same hectare and a half in Guji, December 2020 and December 2026. The tree cover inside the outline is unchanged." className="w-full rounded-lg" />
          <figcaption className="mt-2 text-sm text-soft">A test plot in Guji. The maps see tree cover and ask for more information. Contains modified Copernicus Sentinel data 2020 and 2026.</figcaption>
        </figure>
      </section>

      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-6xl px-5 py-14">
          <h2 className="text-3xl">From a messy list to a lot a buyer can check</h2>
          <ol className="mt-8 grid gap-x-10 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
            {[
              ["Send the list you have", "An ECTS export, a spreadsheet, a KML file, or a pin dropped on the farm."],
              ["Broken locations are repaired", "Swapped coordinates, open boundaries and crossed lines are fixed. Plots over 4 ha are asked for a boundary."],
              ["Each plot is checked", "With FAO's Whisp, or with two public forest maps when no Whisp key is set."],
              ["The scale shows the lot", "The clerk enters a farmer and a weight, and sees A, hold or B before pouring."],
              ["Doubts go to a person", "Photo, voice note and three questions, by Telegram or in the browser."],
              ["The lot is sealed with its evidence", "Locations, images, statements and documents in one file under the EU's 25 MB limit, kept for five years."],
            ].map(([a, b], i) => (
              <li key={a} className="flex gap-4"><span className="tagno w-6 shrink-0 text-2xl text-forest-mid">{i + 1}</span><div><h3 className="text-lg">{a}</h3><p className="mt-1 text-soft">{b}</p></div></li>
            ))}
          </ol>
        </div>
      </section>
    </PublicShell>
  );
}
