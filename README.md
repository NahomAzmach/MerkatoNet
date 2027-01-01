# MerkatoNet

EU buyers must be able to show that the coffee they import did not come from land deforested after 31 December 2020 (the EU Deforestation Regulation, EUDR). One unchecked farm in a mixed lot puts the whole lot at risk. MerkatoNet checks plots **before cherry is mixed** at the washing station, and helps Ethiopian shade coffee that satellite maps mistake for forest.

Clerks use it in Afaan Oromoo, Amharic or English, in the browser or in Telegram.

![The weigh-in screen](docs/weigh-in.png)

## What it does

1. **Takes the list you have.** CSV, Excel, KML or GeoJSON, in degrees, degrees-minutes-seconds, UTM or MGRS. Or a pin or walked corners from a phone.
2. **Repairs locations for the EU format.** Swapped or unclosed coordinates, self-crossing boundaries, six decimals. Plots over 4 ha need a boundary, not a pin.
3. **Checks each plot** with FAO's Whisp, or with two public forest maps when no Whisp key is set, and fetches Sentinel-2 images from before the cut-off and from now.
4. **Shows the lane at the scale.** Lot A (EU-ready), Hold, or Lot B (domestic or non-EU). Unclear cherry can't enter Lot A.
5. **Collects shade-coffee evidence.** A photo, the farmer's voice, three questions. A manager decides. Farmers can appeal.
6. **Seals the lot with an evidence pack.** GeoJSON, images, statements, decisions and legality documents in one file under 25 MB, kept for five years. The lot can be listed for buyers, who get the pack once their offer is accepted.

MerkatoNet never calls coffee "EUDR certified". Sealed lots are labelled "Pre-Screened — Ready for Operator Review": the EU operator makes the decision and files the due diligence statement.

## Run it

You need Node 20+ and Python 3.11+, on Linux, macOS or Windows. `espeak-ng` is optional and adds spoken prompts; `ffmpeg` is only needed for speech to text.

In Windows PowerShell, type `npm.cmd` instead of `npm` if you see "running scripts is disabled on this system".

```bash
npm run setup
```

```bash
npm run dev
```

Open http://localhost:5000. In a second terminal, this fills a made-up station with real satellite results and prints its logins:

```bash
npm run demo
```

With Docker (app, map service and Postgres):

```bash
docker compose up --build
```

Without Docker, in production: `npm run build`, then `npm start`.

## Settings

Everything is optional; see [.env.example](.env.example).

| Setting | Without it |
|---|---|
| `WHISP_API_KEY` | Plots are checked with ESA WorldCover 2020 and Hansen forest loss |
| `TELEGRAM_BOT_TOKEN` | The same conversation runs under Copilot in the browser |
| `DATABASE_URL` | An embedded Postgres under `data/` |
| `PUBLIC_URL` | QR codes point to localhost |
| `AFRICASTALKING_*` | No text message when a plot is flagged |
| `ASR_MODEL` | A person writes down the recordings |
| `AI_ASSIST` and `ANTHROPIC_API_KEY` | No reading aid for reviewers |

## Before real use

- **Have native speakers check the Afaan Oromoo and Amharic.** The wording in `shared/messages.ts` and `client/src/strings.ts`, and the synthetic voice prompts, have not been reviewed by one.
- **Get a Whisp key.** The built-in check uses two maps and is a first filter, not what buyers expect. Packs and lots say which was used.
- **Try the outside services with real accounts.** Whisp, Telegram, Africa's Talking, speech to text and the reading aid were written against their documentation and, for Whisp and Telegram, tested against stand-ins. None has run live.
- **Decide where the data lives.** Ethiopia's Personal Data Protection Proclamation 1321/2024 applies. The server can run in Ethiopia. Plot shapes go to Whisp when its key is set, photos and statements go to Anthropic when the reading aid is on, and OpenStreetMap sees which area a user looks at.
- **Know what it can't do.** Spreadsheets in the old Adindan datum are read as WGS84, about 200 m off, so check UTM imports against the map (GeoJSON that names the datum is converted). Manager and buyer screens are in English only. Money does not move through the app.
- **Back up `data/` (or the `files` volume) and the database together.** Evidence must be kept for five years.

## How it is built

```
client/      React: weigh-in, plots, lots, copilot, market
server/      Express: gate and lots (core/), Telegram and web chat (bot/), API (routes.ts)
shared/      Lane rules, database schema, messages in three languages
geo/         Python service: import, repair, checks, satellite images, voice
samples/     A deliberately messy plot list and test evidence
```

- Lane rules are in `shared/domain.ts`; the server applies them again on every delivery, move and seal.
- A plot is identified by its shape, harvest season and station, so a farmer who changes station starts a new record.
- Every decision goes into a log in which each entry is tied to the one before it. The Log screen checks it.
- Plot shapes are stored as GeoJSON and the geometry work happens in Python, so plain Postgres is enough and PostGIS isn't needed.

```bash
npm run check && npm test && npm run test:geo
```

Satellite images contain modified Copernicus Sentinel data. Forest maps: ESA WorldCover 2020 (CC BY 4.0) and Hansen/UMD/Google/USGS/NASA Global Forest Change (CC BY 4.0). Background map © OpenStreetMap contributors.
