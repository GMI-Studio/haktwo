# Event provenance

Each row is a manual transcription of basic event facts from the organizer pages below, checked December 28, 2026. The [MLH season guide](https://www.mlh.com/seasons/2027/events/) assisted the first discovery and location checks. No organizer descriptions, logos, applicant records or page assets were copied.

Event dates say when you can attend. Application cutoffs say whether you can still apply. They are recorded separately.

| Record | Direct source | Dates in 2027 | Applications, as found | Still unknown |
| --- | --- | --- | --- | --- |
| hackcanada27 | [Hack Canada](https://hackcanada.org/) | Jan 8–10 | Homepage says hacker applications are closed, so the cutoff is marked closed with no date. Volunteer applications were still open. | Close date, time and zone |
| delta13 | [DeltaHacks](https://www.deltahacks.com/) | Jan 9–10 | Homepage has an Apply Now button. Its FAQ says hacker applications will be released closer to the event. | Opening date, any cutoff |
| mc14 | [McHacks](https://mchacks.ca/) | Jan 16–17 | FAQ gives December 14, 2026, 11:59 PM Eastern. Other text on the site still says open now. | Opening date |
| tn6 | [TechNova](https://itstechnova.org/) | Jan 22–24 | Rendered homepage gives December 6, 2026, 11:59 PM Eastern, checked twice. The page's raw HTML, before scripts run, says December 4. | Opening date |
| vision27 | [VisionHacks on Devpost](https://visionhacks.devpost.com/) | Jan 30 | No application cutoff recorded. The 3:30 PM time on the page is for project submission. | Any application cutoff |
| conu11 | [ConUHacks](https://www.conuhacks.io/) | Feb 6–7 | No application cutoff found. | Any application cutoff |
| makeuoft27 | [MakeUofT](https://makeuoft.ca/) | Feb 13–14 | Schedule says apply by January 21, 2027, 11:59 PM Eastern. | Opening date |
| illinois27 | [HackIllinois](https://hackillinois.org/) | Feb 26–28 | Priority January 15 and regular January 29, 2027. | Time and zone of both, opening date |

Topic labels are editorial. Eligibility notes summarize the linked organizers' statements where available. A blank field means no verified value was entered. A missing cutoff never means applications are open. The app treats event date ranges as local all-day blocks and uses America/Toronto for Ontario and Québec records and America/Chicago for Illinois. A cutoff's zone is only filled in when the organizer states one. This is an independent, local prototype for browsing events. Review terms and freshness before redistributing any data.

## Worldwide catalog

`catalog/` ships 237 events with the eight above, checked December 28, 2026. It is a selection, not every hackathon in the world.

| File | Contents | Basis |
| --- | --- | --- |
| `organizer.json` | 228 records | Dates read on the organizer's own page, or on the Harvard page for HSIL hubs |
| `globalfeed.json` | 14 listings from [Hack Club Hackathons](https://hackathons.hackclub.com). 13 are also in `organizer.json`, whose facts win | [Public API](https://hackathons.hackclub.com/data). It requires credit to “Hack Club Hackathons” with a link |
| `links.json` | Application links for four reviewed events | Linked from the organizer's homepage |
| `mlh.json` | MLH schedule facts, fetched daily on the live site. Never committed, ignored by Git | See Terms |

62 of the 237 are city hubs of one program, the [Harvard HSIL Hackathon](https://hsph.harvard.edu/research/health-systems-innovation-lab/work/hsil-hackathon-2027-building-high-value-health-systems-leveraging-ai/) on April 16–17. Each is a separate place to attend. They are the only listing in 20 of the 68 countries covered. Hubs without a named place (Malaysia) or marked proposed (San Salvador) are left out.

Six rows are places to join one event, the [nf-core hackathon](https://nf-co.re/events/2027/hackathon-march-2027) on March 15–17, plus a seventh for joining online.

Coverage is strongest in the United States, Canada, the United Kingdom, continental Europe, India and Japan. It is thin in Africa, Latin America, the Middle East, Southeast Asia and Oceania outside the HSIL hubs, and after May 2027.

### Terms

- **MLH.** Its [terms](https://www.mlh.com/terms) allow personal, non-commercial use and restrict republishing without written consent. MLH has not given consent. The project owner decided on December 28, 2026 to show MLH listings on the public site anyway, as facts only (title, dates, place and format) with a link to MLH's page. They are fetched daily and never committed. No MLH descriptions, logos or artwork are used. To remove them, stop the MLH refresh and delete `mlh.json`.
- **Devpost.** The bundled `catalog/devpost.json` is an existing directory snapshot kept for discovery during review. Its dates are submission windows. Haktwo excludes these dates from attendance plans and attendance calendar exports unless another reviewed source supplies event dates. Automated refresh and profile import are disabled. Confirm redistribution permission before including the snapshot in a public release. See [Devpost's terms](https://info.devpost.com/legal/devpost/terms-of-service).
- **Devfolio.** Its robots file refuses bulk collectors, so it is not a source. One organizer’s application link (Convergence 1.0) leads there and was not opened.
- **Hackathons UK.** Used to find organizer pages, which were then checked.

### Where sources disagree

| Event | Organizer page, used here | Other source |
| --- | --- | --- |
| DiamondHacks | April 3–4 | MLH says April 4–5 |
| WEHack | April 17–18 | MLH says April 10–11 |
| UofTHacks | Listed as UofTHacks 2027 | The homepage says “XIII”, the January 2026 edition. The sign-in portal says “UofTHacks 14” |
| KI-Hackathon Schleswig-Holstein | Registration closes January 31 | The same page's table says February 11 |
| Beacon Hacks | Cupertino | Hack Club says Belmont |
| Mango Hacks | Online | Hack Club says Pleasanton |
| ESA XR | Online phase, March 1–31 | The April 28–30 finale at ESTEC is by invitation |

### Left out

- No 2027 dates confirmed on the organizer's page: LNMHacks, Bitcamp, Code for Change, UGAHacks, HackDuke, RevolutionUC, HackHERS, LA Hacks (“mid-April”), and SheHacks+ and Ticket to Hack (start date only).
- Page could not be read: DragonHacks and SpaceBridge (blocked by this network's safety filter), HackKU (rate limited), AstonHack, Hack Mining in Aachen and Eyes Hackathon in Riyadh (timed out), openBIM Hackathon in Prague (refused), Global Innovation Hackathon in Kuala Lumpur (no secure connection).
- One school or programme only: Sciences Po, PlasticsGO!, Hack TUES, IDI Hackathon, FAU Biotech Bridge, HackITC, AUC with McKinsey, Seton Hall.
- Applications already closed, with places only for people selected: GreHackathon, Gustave Eiffel European Hackathon, Domov můj, Sphere Milano, SAPCCA Codefest, Cortex Hub Fintech Lab, Caligo Genome Assembly.
- Not a hackathon: GREEN CIRC (five-minute pitches), RECERQA (selection tournament), Pathways in Python (three-week programme), Agentic Venture (its page says so).
- City not printed on the page: HACK 2027 at SIMATS. Applications closing on the day of checking: HackSprint 3.0.
- MLH Hack Days have no organizer page outside MLH, so they appear only through the daily MLH fetch.

### Limits

- Some events limit who may enter by school, region or age. The eligibility note says so.
- City, region and time zone are sometimes inferred from the venue. Topics are editorial.
- A blank application link or cutoff means none was verified. A project submission deadline is never recorded as an application cutoff.
- Four application links could not be opened without signing in or were rate limited: PolyHacks, HackSaigon, HenHacks and ConUHacks. Each is linked from its organizer's page.

## Historical listings

[Nathan Yan and Adam Issa’s public announcement](https://www.linkedin.com/posts/nathan-yan2008_finding-cool-hackathons-to-go-to-is-hard-activity-7431866056442368001-GwgY) links to a [public sheet](https://docs.google.com/spreadsheets/d/1tTwaqPNF0rjaEaJx6FrzE-N5zAY_2_nv8soSo785nDs/edit#gid=1190787516). The opt-in sync reads three columns of the published table, up to 500 rows. A 501st record signals an oversize sheet. It stores organization handles, dates, hostnames, source row numbers, fetch time and a digest in local SQLite. It never opens event sites or updates the verified catalog. A refresh on December 12, 2026 returned only historical dates. No raw sheet, project archive, browser storage or SQLite file is included in the guide.

## Level, travel, prizes and size

`catalog/insights.json` holds short facts read on each organizer's own 2027 page, with the page address and the date checked. "Beginner" means the page welcomes first-timers or says no experience is needed; "intermediate" means it expects some programming or project experience. It also records who may enter when the organizer limits that: high school or university students, certain countries, or a group such as women and non-binary students. Anything the page does not state is left out, never guessed from an event's reputation.
