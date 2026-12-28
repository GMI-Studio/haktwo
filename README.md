# Haktwo

[Rayan Ali](https://github.com/rayanali2) · [Hamzah Ali](https://github.com/Humza1423)

Find a hackathon, see when applications close, save it and work out whether the weekend fits. Every cutoff links to the organizer page it came from. Dates that clash never stop you from applying to both.

![Two saved events share dates in January](docs/desktop-saved.png)

## Open the guide

Python 3.12 on macOS or Linux with system IANA time zone data. No runtime packages. From this directory run `python3 app.py` and visit http://127.0.0.1:8790. The first launch loads the bundled list.

**Can I still apply?** Each hackathon lists every published application window with its time, zone, source and date checked. A priority window can close while the regular one is still ahead. If the organizer gives no time or zone, Haktwo says so and warns that it may have closed for as long as that is possible. If nothing is published, the cutoff is unknown. It never assumes midnight, a zone or that applications are open.

**Can I go?** Save Hack Canada, DeltaHacks and McHacks. In **Saved**, choose **DeltaHacks** as the one you must attend. Hack Canada falls out of the weekend plan because the dates overlap, but remains saved. Hack Canada says hacker applications have closed without giving an exact cutoff. Select a seven-day break and McHacks falls out too.

The plan checks dates, not acceptance. Marking a hackathon applied keeps its weekend and removes its deadline reminders. Skipping it leaves it saved but takes it out of the plan and reminders. Filtering Saved limits the plan and exports to the matching rows.

Export the hackathons in your plan, everything saved, or the application cutoffs as a separate calendar. Saves, priority and gap stay in this browser across reloads and catalog corrections.

[Phone view](docs/mobile.png) · [Details](docs/mobile-detail.png) · [Source notes](SOURCES.md)

## Optional sources

Use `python3 app.py sync` to refresh a separate snapshot from the public spreadsheet linked in [SOURCES.md](SOURCES.md). Reload the page to see it. If the upstream schema changes, the response is too large, the row count shrinks or dates cannot be parsed, the previous snapshot stays available. Month-only dates stay approximate. A shared site hostname links rows for inspection, without inferring the event is the same edition.

When the private project search module is available, run the following from this directory with the module on your Python import path. Substitute the authorized local checkout path.

```sh
PYTHONPATH=/path/to/checkout python3 app.py --projects /path/to/checkout/winners.json
```

**Past projects** appears only with a loaded index. Try `real time`, switch between **Any word** and **All words**, filter by event and inspect the matched words in context. Search stays on this machine. Following a Devpost link opens an external website. Missing results cannot establish originality. Keep private submissions out of public captures. This repository includes no copy of the search archive.

## Import and correct a list

```sh
python3 app.py import events.csv --db review.sqlite
python3 app.py update corrected.csv --db review.sqlite          # show what would change
python3 app.py update corrected.csv --db review.sqlite --apply  # save it
python3 app.py serve --db review.sqlite --port 8791
```

`import` adds new hackathons and refuses changed facts. `update` accepts them when the correction has a newer checked date, shows each changed field and keeps the original ID, so bookmarks and calendar entries survive. Replaced records are kept in the database. Restart the viewer to see changes.

Started without `--db`, the app uses `events.sqlite` and applies corrections from the bundled [events.csv](events.csv) each time it starts. Your own additions stay. A catalog you choose with `--db` changes only when you run a command on it. Use a separate port for a distinct set of bookmarks.

Accepts UTF-8 CSV with the supplied header or a .json array of objects with the same fields, up to 500 rows and 500 KB. Lists with the older `deadline` column still import. Use stable lowercase IDs, YYYY-MM-DD dates that include the last day, IANA zones and one of In person, Online or Hybrid. `cutoffs` is empty or a JSON array of windows:

```json
[{"id": "regular", "label": "Regular", "opens": "", "closes": "2027-01-29T23:59", "zone": "America/Chicago",
  "source": "https://organizer.example/apply", "checked": "2026-12-28", "note": ""}]
```

That example is not a real deadline. Leave `zone` empty unless the organizer states one. Anywhere on Earth is `Etc/GMT+12`. The app never fetches submitted URLs. Use public information only.

## How the data moves

- events.py validates the full input in one SQLite transaction. The ID and a second key built from normalized title, start day and city must not conflict with prior records.
- Each cutoff becomes the earliest and latest moment it could mean. An exact time in a known zone is one instant. A date without a zone spans every zone on Earth. planner.py compares that range with the current time, so an ambiguous cutoff is never called closed early.
- Attendance uses local all-day blocks converted to UTC and checked as half-open intervals. The planner keeps an optional fixed hackathon and picks the earliest finishing compatible one on either side, which maximizes attendance for the chosen gap. It names the reason for each exclusion. Application status plays no part in it.
- Attendance exports are all-day entries with an exclusive end date. Cutoff exports are separate entries, timed only when both time and zone are published. Calendar identifiers stay the same after a correction. The app doesn't know session times, whether you were accepted or travel distances.
- The weekly strip and filtering use local event dates. Bookmarks and filtering are client-side. The viewer is intended for small collections. No login, tracking, crawler or auto-refresh.

## Verify

Run `python3 -m unittest discover -s tests -v`. With Chrome, Playwright 1.66.0 and the default server running, use `python3 tests/browser.py` or add `--record` for the walkthrough. `python3 app.py --as-of 2027-01-05T12:00Z` fixes the clock for a repeatable check. Only `--capture` replaces the documentation screenshots. The browser journey exercises five widths, including conflict detection, reload, calendar download, filtering and the mobile detail sheet.

Run `python3 tests/browser_correction.py` to verify that a saved McHacks entry survives a reviewed cutoff correction. It uses a temporary catalog and starts its own server.

Each record shows when it was last checked. Recheck before travel or publication. The proposed MIT license covers original code and artwork. No organizer endorsement or rights to third-party brands or sites are implied.
