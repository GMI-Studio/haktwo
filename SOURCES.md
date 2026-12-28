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

`catalog/` ships 154 events with the eight above, checked December 28, 2026. It is a selection, not every hackathon in the world.

| File | Contents | Basis |
| --- | --- | --- |
| `organizer.json` | 145 records | Dates read on the organizer's own page, or on the Harvard page for HSIL hubs |
| `globalfeed.json` | 14 listings from [Hack Club Hackathons](https://hackathons.hackclub.com). 13 are also in `organizer.json`, whose facts win | [Public API](https://hackathons.hackclub.com/data). It requires credit to “Hack Club Hackathons” with a link |
| `links.json` | Application links for four reviewed events | Linked from the organizer's homepage |
| `mlh.json` | Not shipped, ignored by Git | See below |

62 of the 154 are city hubs of one program, the [Harvard HSIL Hackathon](https://hsph.harvard.edu/research/health-systems-innovation-lab/work/hsil-hackathon-2027-building-high-value-health-systems-leveraging-ai/) on April 16–17. Each is a separate place to attend. They are the only listing in 34 of the 52 countries covered. Hubs without a named place (Malaysia) or marked proposed (San Salvador) are left out.

Coverage is strongest in the United States, Canada, the United Kingdom and India. It is thin in Africa, Latin America, the Middle East and Southeast Asia outside those hubs, and after April 2027.

### Terms

- **MLH.** Its [terms](https://www.mlh.com/terms) allow personal, non-commercial use and bar redistribution without written consent. MLH helped find organizer pages, but no MLH listing is shipped. A refresh on your own computer can fetch it. A public server must not refresh or serve it without MLH's consent.
- **Devpost.** Its [terms](https://info.devpost.com/legal/devpost/terms-of-service) bar automated access. No Devpost data is used. VisionHacks and two organizers' application links lead there and were not opened by the link check.
- **Devfolio.** Its robots file refuses bulk collectors, so it is not a source.
- **Hackathons UK.** Used to find organizer pages, which were then checked.

### Where sources disagree

| Event | Organizer page, used here | Other source |
| --- | --- | --- |
| DiamondHacks | April 3–4 | MLH says April 4–5 |
| WEHack | April 17–18 | MLH says April 10–11, so a local MLH refresh shows it twice |
| Beacon Hacks | Cupertino | Hack Club says Belmont |
| Mango Hacks | Online | Hack Club says Pleasanton |
| ESA XR | Online phase, March 1–31 | The April 28–30 finale at ESTEC is by invitation |

### Left out

- No 2027 dates confirmed on the organizer's page: UofTHacks, QHacks, ElleHacks, LNMHacks, Bitcamp, Code for Change, UGAHacks, HackDuke, RevolutionUC, HackHERS, LA Hacks (“mid-April”), MariHacks (dates to be announced), and SheHacks+ and Ticket to Hack (start date only).
- Page could not be read: DragonHacks and SpaceBridge (blocked by this network's safety filter), HackKU (rate limited), AstonHack (timed out).
- MLH Hack Days, which have no organizer page outside MLH.

### Limits

- City, region and time zone are sometimes inferred from the venue. Topics are editorial.
- A blank application link or cutoff means none was verified. A project submission deadline is never recorded as an application cutoff.
- Four application links could not be opened without signing in or were rate limited: PolyHacks, HackSaigon, HenHacks and ConUHacks. Each is linked from its organizer's page.

## Historical listings

[Nathan Yan and Adam Issa’s public announcement](https://www.linkedin.com/posts/nathan-yan2008_finding-cool-hackathons-to-go-to-is-hard-activity-7431866056442368001-GwgY) links to a [public sheet](https://docs.google.com/spreadsheets/d/1tTwaqPNF0rjaEaJx6FrzE-N5zAY_2_nv8soSo785nDs/edit#gid=1190787516). The opt-in sync reads three columns of the published table, up to 500 rows. A 501st record signals an oversize sheet. It stores organization handles, dates, hostnames, source row numbers, fetch time and a digest in local SQLite. It never opens event sites or updates the verified catalog. A refresh on December 12, 2026 returned only historical dates. No raw sheet, project archive, browser storage or SQLite file is included in the guide.
