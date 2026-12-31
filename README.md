# Haktwo

[Rayan Ali](https://github.com/rayanali2) · [Hamzah Ali](https://github.com/Humza1423)

Find a hackathon anywhere in the world, see when applications close, rank what suits you in this browser, save options and work out whether the weekend fits. Every cutoff links to the organizer page it came from. Dates that clash never stop you from applying to both.

![Two saved events share dates in January](docs/desktop-saved.png)

## Open the guide

Live at **https://haktwo.vercel.app**. To run it yourself you need Python 3.12 on macOS or Linux with system IANA time zone data. No runtime packages for local use. From this directory run `python3 app.py` and visit http://127.0.0.1:8790.

The first launch loads the bundled worldwide catalog without mandatory network calls: 236 hackathons across 68 countries checked December 28, 2026 from organizer pages ([catalog/organizer.json](catalog/organizer.json)), [Hack Club Hackathons](https://hackathons.hackclub.com/) ([catalog/globalfeed.json](catalog/globalfeed.json)), verified application links ([catalog/links.json](catalog/links.json)), and the reviewed local baseline ([events.csv](events.csv)). Each listing gets a procedural pixel-art skyline print drawn locally on `<canvas>`. A global program running across dozens of city hubs on the same dates and application form folds into a single expandable row until you search or pick a country or city.

**Can I still apply?** Each hackathon lists every published application window with its time, zone, source and date checked. A priority window can close while the regular one is still ahead. When a verified application portal is known, **Apply** links straight to it and names the external host when it differs from the event site; MLH directory listings link out via **View on MLH**. Haktwo never auto-submits forms, and never assumes midnight, a time zone or that applications are open when nothing is published.

**For you and your application kit.** Choose a country, city, format, interests (such as `AI, hardware`), available dates, skill level or travel range. `window.HaktwoMatch` ranks open matching events first, and tags them **High**, **Medium** or **Low ROI** for you by weighing who may enter, distance, travel cover, level, topic, prizes and dates. The detail card gives the reasons, and it never guesses acceptance odds. **Beginner**, **Intermediate** and **Advanced** tags appear only when the organizer says so ([catalog/insights.json](catalog/insights.json)). Both can be filtered. In the same **About you** dialog, store reusable profile links and short essay answers (`haktwo.kit.v1`) to copy one field at a time into organizer forms. Everything stays in `localStorage` with no backend writes, and changing or clearing your profile never alters saved hackathons or application decisions.

**Can I go?** Save Hack Canada, DeltaHacks and McHacks. In **Saved**, choose **DeltaHacks** as the one you must attend. Hack Canada falls out of the weekend plan because the dates overlap, while remaining saved. Select a seven-day buffer and McHacks falls out too.

The plan checks dates, not acceptance. Marking a hackathon **Applied** keeps its weekend and removes its deadline reminders. **Skip** leaves it saved while taking it out of the weekend plan and reminders. Filtering Saved limits the plan and exports to the matching rows. Export your planned weekends, everything saved, or upcoming application cutoffs as separate `.ics` calendars.

[Phone view](docs/mobile.png) · [Details](docs/mobile-detail.png) · [Source notes](SOURCES.md) · [Production model](docs/production.md)

## Worldwide refresh and source terms

```sh
python3 app.py refresh                    # refresh configured feed snapshot(s)
python3 app.py refresh --provider mlh     # fetch live MLH schedule facts
python3 app.py health                     # inspect provider freshness and errors
```

- **Organizer records** (`catalog/organizer.json` and `events.csv`) are read-only during refresh and take priority when merging duplicates.
- **Hack Club Hackathons** (`providers/globalfeed.py`) reads the public [Hack Club Hackathons API](https://hackathons.hackclub.com/data) with attribution.
- **MLH** (`providers/mlh.py`) extracts factual schedule fields (title, dates, location, format) and links back via **View on MLH** without copying descriptions, logos or artwork. MLH listings are fetched daily by refresh on a live instance and are **never committed to Git** (`catalog/mlh.json` is gitignored).
- **Devpost** discovery uses an existing snapshot with links to the source. Its ranges show submission periods. Verify attendance on the event page before planning travel. Haktwo does not automatically refresh this snapshot or import Devpost profiles.

Each refresh validates every row, rejects empty, invalid, stale or truncated feeds without overwriting the last good snapshot, records source health for the **Sources** tab (`/catalog-health`), and remembers merged aliases in `catalog/registry.json` so saved bookmarks and calendar UIDs survive across refreshes.

## Optional local archives

Use `python3 app.py sync` to load historical listings from the public spreadsheet documented in [SOURCES.md](SOURCES.md) into a separate SQLite table without altering the verified catalog.

When the private project search module is available on `PYTHONPATH`, run:

```sh
PYTHONPATH=/path/to/checkout python3 app.py --projects /path/to/checkout/winners.json
```

**Past projects** appears only locally when an archive is loaded and is blocked in the public WSGI server and reverse proxy. Missing results cannot establish originality. Keep private submissions out of public captures.

## Import and correct a local list

```sh
python3 app.py import events.csv --db review.sqlite
python3 app.py update corrected.csv --db review.sqlite          # preview changes
python3 app.py update corrected.csv --db review.sqlite --apply  # save revision
python3 app.py serve --db review.sqlite --catalog catalog --port 8791
```

`import` adds new hackathons and refuses conflicting facts. `update` accepts newer check dates, shows each changed field, increments `SEQUENCE`, and preserves the original ID and calendar UID. Started without `--db`, `app.py` manages `events.sqlite`, applies bundled `events.csv` updates, and merges `catalog/`.

Accepts UTF-8 CSV or a `.json` array up to 500 rows and 500 KB (including legacy `deadline` columns). `cutoffs` is empty or a JSON array of up to 6 windows:

```json
[{"id": "regular", "label": "Regular", "opens": "", "closes": "2027-01-29T23:59", "zone": "America/Chicago",
  "source": "https://organizer.example/apply", "checked": "2026-12-28", "note": ""}]
```

That example is not a real deadline. Leave `zone` empty unless stated by the organizer (`Etc/GMT+12` for Anywhere on Earth). Never use an event start date or project submission deadline as an application cutoff.

## How the data moves

- `events.py` validates local imports in one SQLite transaction; `world.py` merges provider snapshots atomically under reviewed organizer records and deduplicates cross-source listings conservatively.
- Each cutoff becomes the earliest and latest UTC instant it could mean. `planner.py` compares that range against an explicit clock so an unzoned date is never called closed early.
- Attendance uses local all-day blocks converted to half-open UTC intervals, keeping any pinned hackathon and maximizing compatible attendance on either side for the chosen buffer (`0`, `24`, `48`, `120` or `168` hours).
- `production.py` exposes a stateless read-only WSGI `application` for Gunicorn behind Caddy (`ops/`), pre-compressing public representations in memory, scrubbing query strings from access logs, and marking selection routes (`/plan`, `/saved.ics`, `/cutoffs.ics`) `Cache-Control: no-store`.

## Verify

```sh
python3 -m unittest discover -s tests -v
node --test tests/match.test.js
../qa/bin/python tests/browser.py            # 1440, 1024, 390, 375 and 320 px
../qa/bin/python tests/browser_correction.py # cutoff correction, refresh rollback, offline fallback
```

`../qa/bin/python tests/browser.py` attaches to a running server on `http://127.0.0.1:8790` (or `HAKTWO_URL`) and otherwise starts an isolated local instance automatically. Add `--record` for a walkthrough video; only `--capture` overwrites `docs/*.png`.

With a loopback server running, verify operational health and request handling:

```sh
python3 ops/check.py http://127.0.0.1:8790
python3 ops/loadtest.py --base http://127.0.0.1:8790 --seconds 10 --concurrency 8
```

A loopback load test measures application request handling on one machine and cannot certify capacity for 100k real internet users; see [docs/production.md](docs/production.md) for the production model and launch gates.

Each record shows when it was last checked. Recheck with organizers before travel or publication. The MIT license covers original code and procedural artwork. No organizer endorsement or rights to third-party brands or sites are implied.
