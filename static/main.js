"use strict";
const $ = (s) => document.getElementById(s);
const D = 86400000;
const date = (s, opt = { month: "short", day: "numeric" }) =>
  new Date(s + "T12:00Z").toLocaleDateString("en-US", {
    ...opt,
    timeZone: "UTC",
  });
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const plus = (s, n) => iso(Date.parse(s) + n * D);
const monday = (s) => plus(s, -(new Date(s).getUTCDay() + 6) % 7);
const fold = (x) =>
  x
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const add = (parent, tag, text = "", cls = "") => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.textContent = text;
  parent.append(el);
  return el;
};
const query = (ids) => new URLSearchParams(ids.map((id) => ["id", id]));
const ics = (ids) => "/saved.ics?" + query(ids);
const cutoffIcs = (ids) => "/cutoffs.ics?" + query(ids);
const overlap = (a, b) =>
  a.id !== b.id && a.startUTC < b.endUTC && b.startUTC < a.endUTC;
const count = (n) => n + (n === 1 ? " hackathon" : " hackathons");
const compact = matchMedia("(max-width:1020px)");
const PAGE = 40;
let items = [],
  byId = new Map(),
  clock = Date.now(),
  loadedAt = 0,
  saved = new Set(),
  marks = {},
  prefs = {},
  view = false,
  tab = "browse",
  chosen,
  week = "",
  wanted = "",
  priority = "",
  storageWarning = "",
  applyFocus = -1,
  shown = [],
  rows = [],
  opened = new Set(),
  limit = PAGE,
  planNotes = new Map(),
  planVersion = 0,
  feed = { rows: [] },
  feedByHost = new Map(),
  itemByHost = new Map(),
  searchVersion = 0,
  page = 0,
  timer;

// Browser storage. Ids missing from this catalog are kept for later, and ids
// that moved to another provider follow the event's aliases.
const savedKey = "haktwo.local.v1";
const planKey = "haktwo.schedule.v1";
const markKey = "haktwo.applications.v1";
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    storageWarning = "Changes are kept for this tab only.";
  }
}
function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    storageWarning = "Changes are kept for this tab only.";
    return fallback;
  }
}
function readStorage() {
  const moved = new Map();
  for (const e of items)
    for (const old of e.aliases || []) if (!byId.has(old)) moved.set(old, e.id);
  const current = (id) => moved.get(id) || id;
  const ids = load(savedKey, []);
  const list = Array.isArray(ids) ? ids : [];
  saved = new Set(list.map(current));
  if (list.some((id) => moved.has(id))) store(savedKey, [...saved]);
  const stored = load(markKey, {});
  marks =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? stored
      : {};
  const old = Object.keys(marks).filter((id) => moved.has(id));
  for (const id of old) {
    marks[current(id)] ??= marks[id];
    delete marks[id];
  }
  if (old.length) store(markKey, marks);
  const plan = load(planKey, {});
  priority = saved.has(current(plan?.pin)) ? current(plan.pin) : "";
  const hours = String(plan?.hours);
  $("gap").value = Array.from($("gap").options).some((o) => o.value === hours)
    ? hours
    : "0";
  if (priority && priority !== plan.pin) savePlan();
  readPrefs();
  readKit();
}
const savePlan = () =>
  store(planKey, { pin: priority, hours: $("gap").value });

// What suits this person. match.js scores and stores it, this file edits it.
const matcher = window.HaktwoMatch;
const prefFields = {
  prefCountry: "country",
  prefCity: "city",
  prefMode: "mode",
  prefInterests: "interests",
  prefStage: "stage",
  prefLevel: "level",
  prefTravel: "travel",
  prefFrom: "availableFrom",
  prefUntil: "availableUntil",
};
const LEVELS = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};
const ROI = { high: "High ROI", medium: "Medium ROI", low: "Low ROI" };
const levelOf = (e) => (LEVELS[e.insight?.level] ? e.insight.level : "");
let fits = new WeakMap();
function fitOf(e) {
  if (!ranked() || !matcher.fit) return { roi: "", reasons: [] };
  if (!fits.has(e)) fits.set(e, matcher.fit(e, prefs));
  return fits.get(e);
}
// Without interests or dates there is too little to weigh, so ask for them.
const bare = () =>
  ranked() &&
  !!matcher.fit &&
  !(prefs.interests || prefs.availableFrom || prefs.availableUntil);
const ranked = () => !!matcher?.active(prefs);
function readPrefs() {
  if (!matcher) return;
  prefs = matcher.load();
  showPrefs();
}
function showPrefs() {
  const option = $("sort").options[0];
  option.hidden = option.disabled = !ranked();
  $("prefClear").hidden = !ranked();
  const parts = [
    prefs.city || (prefs.country && countryName(prefs.country)),
    prefs.mode,
    prefs.interests,
    prefs.availableFrom || prefs.availableUntil ? "my dates" : "",
    LEVELS[prefs.level],
  ].filter(Boolean);
  if (!parts.length) parts.push("my profile");
  fits = new WeakMap();
  const text = ranked() ? "For you: " + parts.join(", ") : "For you";
  $("forYou").querySelector("span").textContent = text;
  $("forYou").title = ranked() ? text : "Rank by what suits you";
}
// Dedicated Profile page: combines About you (preferences), Team profile, and Application kit.
let opener;
let previousTab = "browse";
function populateProfileForm() {
  const select = $("prefCountry");
  select.length = 1;
  const codes = new Set(items.map((e) => e.country).filter(Boolean));
  if (prefs.country) codes.add(prefs.country);
  for (const [name, code] of [...codes].map((c) => [countryName(c), c]).sort())
    select.append(new Option(name, code));
  for (const [id, key] of Object.entries(prefFields))
    $(id).value = prefs[key] || "";
  $("prefUntil").min = $("prefFrom").value;
  for (const id of Object.keys(kitFields)) $(id).value = kit[id] || "";
  armClear(false);
  $("kitClear").hidden = !kitSet();
  if (typeof populateTeamProfileSection === "function")
    populateTeamProfileSection();
  if ($("profileSavedNote")) $("profileSavedNote").textContent = "";
}
function openProfile(from, first) {
  opener = { button: from, near: from?.closest?.("#applyKit, #detail") };
  if (tab !== "profileTab") previousTab = tab;
  if ($("mobile").open) $("mobile").close();
  navigate("profileTab");
  if (first && $(first)) {
    $(first).focus({ preventScroll: true });
    if (first in kitFields || first.startsWith("tp"))
      $(first).closest("section")?.scrollIntoView({ behavior: "smooth" });
    else window.scrollTo(0, 0);
  }
}
function applyPrefs(next, { stayOnPage = true } = {}) {
  const changed = JSON.stringify(next) !== JSON.stringify(prefs);
  if (matcher && changed) {
    prefs = next;
    if (!matcher.save(prefs))
      storageWarning = "Changes are kept for this tab only.";
    showPrefs();
    $("sort").value = defaultSort();
    if (!opener?.near) chosen = null;
    refilter();
  }
  if (!stayOnPage) navigate(previousTab || "browse");
}

// Answers a student types into every application form. They are copied by hand,
// one at a time, and never leave this browser.
const kitKey = "haktwo.kit.v1";
const kitFields = {
  kitName: "Name",
  kitEmail: "Email",
  kitSchool: "School",
  kitProgram: "Program",
  kitYear: "Year",
  kitGithub: "GitHub",
  kitLinkedin: "LinkedIn",
  kitResume: "Résumé",
  kitAbout: "Why attend",
  kitProject: "Project",
};
let kit = {};
const kitSet = () => Object.values(kit).some(Boolean);
function readKit() {
  const stored = load(kitKey, {});
  kit = {};
  for (const id of Object.keys(kitFields))
    if (typeof stored?.[id] === "string")
      kit[id] = stored[id].slice(0, $(id).maxLength);
  drawKits();
}
function saveKit() {
  for (const id of Object.keys(kitFields)) kit[id] = $(id).value.trim();
  store(kitKey, kit);
  $("kitClear").hidden = !kitSet();
  drawKits();
}
const drawKits = () => document.querySelectorAll(".kit").forEach(drawKit);
function drawKit(el) {
  el.replaceChildren();
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", "Your details");
  const edit = (label) => {
    const btn = add(el, "button", label, "kitEdit link");
    btn.onclick = () => openProfile(btn, "kitName");
    return btn;
  };
  if (!kitSet()) return edit("Save your details to copy into forms");
  const lead = add(el, "span", "Copy", "lead");
  const said = document.createElement("span");
  said.className = "unseen";
  said.setAttribute("role", "status");
  for (const [id, label] of Object.entries(kitFields)) {
    if (!kit[id]) continue;
    const btn = add(el, "button", label, "quiet");
    btn.setAttribute("aria-label", "Copy " + label);
    btn.onclick = async () => {
      const done = await copy(kit[id], el);
      for (const b of el.querySelectorAll(".quiet"))
        b.classList.toggle("yes", b === btn && done);
      lead.textContent = done ? "Copied" : "Blocked";
      lead.classList.toggle("yes", done);
      said.textContent = done
        ? label + " copied"
        : "This browser blocked copying " + label;
    };
  }
  edit("Edit").setAttribute("aria-label", "Edit your details");
  el.append(said);
}
async function copy(text, near) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Plain http pages have no clipboard API. Stay inside the open dialog.
    const back = document.activeElement;
    const box = add(near, "textarea", "", "unseen");
    box.value = text;
    box.select();
    const done = document.execCommand("copy");
    box.remove();
    back?.focus({ preventScroll: true });
    return done;
  }
}
// Typed answers take effort, so clearing them asks once more on the button.
let armed = false;
function armClear(on) {
  armed = on;
  $("kitClear").textContent = on ? "Clear all details?" : "Clear";
}

// match.js lists blockers first, then matches, then caveats. Application
// wording is left out here because every row and detail already carries it.
const BLOCKED = ["Outside your dates", "Runs past your dates"];
function reasonsFor(e) {
  if (!ranked()) return { list: [] };
  const { score, reasons } = matcher.score(e, prefs);
  const list = reasons.filter((r) => !/applications|cutoff|has ended/i.test(r));
  return { list, blocked: BLOCKED.includes(list[0]), matched: score > 0 };
}
const defaultSort = () => (view ? "date" : ranked() ? "match" : "cutoff");

function toggle(id) {
  if (saved.has(id)) {
    saved.delete(id);
    delete marks[id];
    store(markKey, marks);
    if (priority === id) {
      priority = "";
      savePlan();
    }
  } else saved.add(id);
  store(savedKey, [...saved]);
  render();
  const next = $(
    compact.matches && $("mobile").open ? "sheet" : "list",
  ).querySelector('.save[data-id="' + id + '"]');
  if (next) next.focus({ preventScroll: true });
  else $("saved").focus({ preventScroll: true });
}
function mark(id, value) {
  if (marks[id] === value) delete marks[id];
  else marks[id] = value;
  if (marks[id] === "skipped" && priority === id) {
    priority = "";
    savePlan();
  }
  store(markKey, marks);
  render();
}
function star(parent, e) {
  const on = saved.has(e.id);
  const btn = add(parent, "button", "", "save");
  btn.dataset.id = e.id;
  btn.setAttribute("aria-label", (on ? "Remove " : "Save ") + e.title);
  btn.setAttribute("aria-pressed", on);
  btn.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14v18l-7-5-7 5z" fill="' +
    (on ? "currentColor" : "none") +
    '" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7"/></svg>';
  btn.onclick = () => toggle(e.id);
}

// Application state and "today" come from the server clock.
const applicationOf = (e) =>
  e.application || { state: "unknown", next: null, windows: {} };
const isPast = (e) => Date.parse(e.endUTC) <= clock;
const isOn = (e) => Date.parse(e.startUTC) <= clock && !isPast(e);
const possible = (state) =>
  ["open", "before", "check", "upcoming"].includes(state);
const bucket = (e) => {
  const { state } = applicationOf(e);
  return possible(state) ? "possible" : state;
};
const nextWindow = (e, a = applicationOf(e)) =>
  (e.cutoffs || []).find((c) => c.id === a.next);
const exportable = (e) =>
  (e.cutoffs || []).some(
    (c) => c.closes && applicationOf(e).windows[c.id] !== "closed",
  );

function zoneName(zone, instant) {
  if (zone === "Etc/GMT+12") return "AoE";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "short",
    })
      .formatToParts(instant ? new Date(instant) : new Date())
      .find((p) => p.type === "timeZoneName").value;
  } catch {
    return zone;
  }
}
// The organizer's wall clock, exactly as published.
function published(c, field, year) {
  const value = c[field];
  if (!value) return "";
  const timed = value.length > 10;
  const text = new Date(
    value + (timed ? ":00Z" : "T12:00Z"),
  ).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(year ? { year: "numeric" } : {}),
    ...(timed ? { hour: "numeric", minute: "2-digit" } : {}),
  });
  return c.zone ? text + " " + zoneName(c.zone, c[field + "From"]) : text;
}
function missing(c, field) {
  if (!c?.[field]) return "";
  const gaps = [];
  if (c[field].length === 10) gaps.push("time");
  if (!c.zone) gaps.push("zone");
  return gaps.length ? gaps.join(" and ") + " not published" : "";
}
function phrase(c, state, year) {
  if (state === "closed")
    return {
      head: "Applications closed",
      when: c ? published(c, "closes", year) : "",
      gap: c && !c.closes ? "close date not published" : "",
    };
  if (state === "unknown" || !c)
    return { head: "Cutoff not published", when: "", gap: "" };
  const field = state === "upcoming" ? "opens" : "closes";
  return {
    head: {
      open: "Open · closes",
      before: "Closes",
      check: "May have closed · check organizer",
      upcoming: "Opens",
    }[state],
    when: published(c, field, year),
    gap: missing(c, field),
  };
}
function status(parent, c, state, year) {
  const { head, when, gap } = phrase(c, state, year);
  const el = add(parent, "span", "", "status " + state);
  add(el, "span", head, "head");
  if (when) {
    el.append(" ");
    add(el, "b", when);
  }
  if (gap) {
    el.append(" ");
    add(el, "span", gap, "gap");
  }
  return el;
}
// One short line for lists. The selected event carries the full wording.
function brief(e, a = applicationOf(e)) {
  const c = nextWindow(e, a);
  const day = (field) => date(c[field].slice(0, 10));
  if (a.state === "closed") return ["Applications closed", ""];
  if (a.state === "check") return ["May have closed", "act"];
  if (a.state === "upcoming" && c?.opens) return ["Opens " + day("opens"), ""];
  if (possible(a.state) && c?.closes)
    return ["Apply by " + day("closes"), "act"];
  return null;
}
function localTime(c) {
  if (!c.zone || c.closes.length <= 10 || !c.closesFrom) return "";
  const opt = {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  };
  const at = new Date(c.closesFrom);
  const here = at.toLocaleString("en-US", opt);
  const there = new Date(c.closes + ":00Z").toLocaleString("en-US", {
    ...opt,
    timeZone: "UTC",
  });
  return here === there
    ? ""
    : "Your time: " +
        at.toLocaleString("en-US", { ...opt, timeZoneName: "short" });
}
const stale = (checked) => (clock - Date.parse(checked)) / D > 31;
const range = (e) =>
  date(e.start) + (e.end !== e.start ? " – " + date(e.end) : "");

// Places, links and listing sources
const web = (url) => (/^https?:\/\//i.test(url || "") ? url : "");
const host = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const names = new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (code) => {
  try {
    return names.of(code);
  } catch {
    return code;
  }
};
function place(e) {
  if (e.city === "Online") return "Online";
  const local = !e.country || ["CA", "US"].includes(e.country);
  const area =
    local && e.region !== e.country ? e.region : countryName(e.country);
  return [...new Set([e.city, area].filter(Boolean))].join(", ");
}
const topics = (e) =>
  e.topic
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
// "General" only means no theme was listed, so it is never shown as one.
const theme = (e) => (e.topic === "General" ? "" : e.topic);
// Rows checked by hand on the organizer's page have no directory to credit.
const OWN = "Organizers’ own sites";
const directory = (e) =>
  ["", "Organizer", "Haktwo"].includes(e.provider || "") ? "" : e.provider;
// Some listings only exist on the directory, so their link is that page.
const onDirectory = (e) =>
  !!directory(e) &&
  (e.url === e.source ||
    (e.provider === "MLH" && /(^|\.)mlh\.(com|io)$/.test(host(e.url))));
const listedBy = (e) => directory(e) || OWN;
const external = (parent, label, url) => {
  const a = add(parent, "a", label);
  a.href = web(url);
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
};

// Artwork comes from skyline.js. Rows only hold pixels while near the screen.
const artwork = new WeakMap();
function paint(canvas, e) {
  canvas.width = 240;
  canvas.height = 101;
  window.paintSkyline?.(canvas, e);
}
const gallery = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries)
      if (!isIntersecting) target.width = target.height = 0;
      else if (!target.width) paint(target, artwork.get(target));
  },
  { rootMargin: "400px 0px" },
);
function print(parent, e, lazy) {
  const canvas = add(parent, "canvas", "", "print");
  canvas.setAttribute("aria-hidden", "true");
  if (!lazy) return paint(canvas, e);
  canvas.width = canvas.height = 0;
  artwork.set(canvas, e);
  gallery.observe(canvas);
}

function detail(el, e) {
  el.classList.toggle("fresh", !!e && el.dataset.event !== e.id);
  if (el.dataset.event !== e?.id) el.scrollTop = 0;
  el.dataset.event = e?.id || "";
  el.replaceChildren();
  if (!e) return;
  const { state, windows } = applicationOf(e);
  print(el, e);
  const banner = add(el, "div", "", "logo");
  add(banner, "small", theme(e) || place(e));
  star(banner, e);
  add(el, "h3", e.title);
  add(
    el,
    "p",
    range(e) + ", " + e.end.slice(0, 4) + " · " + e.mode + (isOn(e) ? " · On now" : ""),
    "when",
  );
  const dl = add(el, "dl");
  function field(label, text = "") {
    add(dl, "dt", label);
    return add(dl, "dd", text);
  }
  const cutoffs = e.cutoffs || [];
  if (!cutoffs.length) status(field("Apply"), null, "unknown");
  for (const c of cutoffs) {
    const kind = windows[c.id] || "unknown";
    const cell = field(cutoffs.length > 1 ? c.label : "Apply");
    status(cell, c, kind, true);
    if (kind !== "upcoming" && c.opens)
      add(cell, "span", "Opens " + published(c, "opens", true), "gap");
    if (kind === "upcoming" && c.closes)
      add(cell, "span", "Closes " + published(c, "closes", true), "gap");
    const mine = localTime(c);
    if (mine) add(cell, "span", mine, "gap");
  }
  field(
    "Location",
    [e.venue === e.city ? "" : e.venue, place(e)].filter(Boolean).join(", "),
  );
  if (e.eligibility) field("Eligibility", e.eligibility);
  const other = items.filter(
    (x) => saved.has(x.id) && marks[x.id] !== "skipped" && overlap(x, e),
  );
  if (other.length)
    field("Overlaps your saved dates", other.map((x) => x.title).join(", "));
  const insight = e.insight || {};
  if (levelOf(e)) {
    const cell = field("Level");
    add(cell, "span", LEVELS[levelOf(e)], "tag");
    if (insight.levelWhy) add(cell, "span", insight.levelWhy, "why");
  }
  const offers = [
    { covered: "Travel covered", partial: "Some travel covered" }[
      insight.travel
    ],
    insight.prizes,
    insight.size && "About " + insight.size.toLocaleString("en-US") + " people",
  ].filter(Boolean);
  if (offers.length) field("Offers", offers.join(" · "));
  const fit = fitOf(e);
  const reasons = fit.roi ? fit.reasons : reasonsFor(e).list;
  if (reasons.length) {
    const cell = field("For you");
    if (fit.roi) add(cell, "span", ROI[fit.roi], "tag " + fit.roi);
    add(cell, "span", reasons.join(" · "), "why");
  }
  if (directory(e) && !onDirectory(e)) {
    const cell = field("Listed by");
    if (web(e.source)) external(cell, directory(e) + " ↗", e.source);
    else cell.textContent = directory(e);
  }
  const prior = feedByHost.get(host(e.url));
  if (prior)
    external(
      field("Same site in source sheet"),
      prior.label + " ↗",
      feed.source + "&range=A" + prior.line + ":C" + prior.line,
    );

  // Apply goes straight to the form when a source gives one, and says where.
  const actions = add(el, "div", "", "actions");
  const form = web(e.applyUrl);
  const away = form && host(form) !== host(e.url);
  const canApply = form && !isPast(e) && !["closed", "upcoming"].includes(state);
  const site = web(e.url);
  if (canApply)
    external(actions, "Apply" + (away ? " on " + host(form) : "") + " ↗", form)
      .className = "cta";
  else if (site)
    external(
      actions,
      onDirectory(e) ? "View on " + e.provider + " ↗" : "Event site ↗",
      site,
    ).className = "cta";
  const links = add(actions, "span", "", "links");
  if (canApply && site && site !== form) external(links, "Event site ↗", site);
  const calendar = add(links, "a", "Add to calendar ↓");
  calendar.href = ics([e.id]);
  calendar.download = "";
  if (exportable(e)) {
    const deadlines = add(links, "a", "Add deadlines ↓");
    deadlines.href = cutoffIcs([e.id]);
    deadlines.download = "";
  }
  if (!isPast(e) && !["closed", "upcoming"].includes(state))
    drawKit(add(el, "div", "", "kit"));
  if (saved.has(e.id)) {
    const row = add(el, "div", "", "marks");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "My application");
    for (const [value, label] of [
      ["applied", "I applied"],
      ["skipped", "Skip"],
    ]) {
      const btn = add(row, "button", label);
      btn.dataset.mark = value;
      btn.setAttribute("aria-pressed", marks[e.id] === value);
      btn.onclick = () => {
        mark(e.id, value);
        el.querySelector('[data-mark="' + value + '"]')?.focus({
          preventScroll: true,
        });
      };
    }
  }
  if (!isPast(e) && window.HaktwoAuth) drawTeamBox(el, e);
  for (const c of cutoffs)
    if (c.note)
      add(el, "p", (cutoffs.length > 1 ? c.label + ": " : "") + c.note, "fine");
  // One line for where this was read and when, using the oldest check.
  const pages = new Map(onDirectory(e) ? [] : [[host(e.url), e.url]]);
  for (const c of cutoffs)
    if (web(c.source)) pages.set(host(c.source), c.source);
  if (web(insight.url)) pages.set(host(insight.url), insight.url);
  const checked = [
    e.checked,
    ...cutoffs.map((c) => c.checked),
    insight.checked || e.checked,
  ].sort()[0];
  const stamp = add(el, "p", "", "stamp");
  for (const [name, url] of pages) {
    external(stamp, name + " ↗", url);
    stamp.append(" · ");
  }
  stamp.append(
    "Checked " +
      checked +
      (stale(checked) ? " · Recheck" : "") +
      (e.rev ? " · Corrected" : ""),
  );
}

function select(e) {
  chosen = e.id;
  for (const r of document.querySelectorAll("#list .row")) {
    const on = r.dataset.id === e.id;
    r.classList.toggle("selected", on);
    r.firstElementChild.setAttribute(
      "aria-expanded",
      String(on && !compact.matches),
    );
  }
  detail($("detail"), e);
  $("detail").hidden = false;
  if (compact.matches) {
    detail($("sheet"), e);
    if (!$("mobile").open) $("mobile").showModal();
  }
}

// Weeks run from the current one. A long event counts for its first two weeks,
// so a season-long online hackathon does not fill the strip.
function drawWeeks(filtered) {
  const floor = $("past").checked ? "" : monday(iso(clock));
  const keys = new Set();
  for (const e of filtered) {
    let m = monday(e.start);
    if (m < floor) m = floor;
    for (const last = plus(m, 7); m <= e.end && m <= last; m = plus(m, 7))
      keys.add(m);
  }
  const allWeeks = [...keys].sort();
  if (!allWeeks.includes(week)) week = "";
  const strip = $("weeks"),
    scroll = strip.scrollLeft,
    seen = new Set();
  strip.replaceChildren();
  for (const m of ["", ...allWeeks]) {
    const end = m && plus(m, 6);
    const inside = m
      ? filtered.filter((e) => e.start <= end && e.end >= m)
      : filtered;
    const button = add(strip, "button");
    add(
      button,
      "span",
      m
        ? date(m) +
            "–" +
            (m.slice(0, 7) === end.slice(0, 7)
              ? Number(end.slice(-2))
              : date(end))
        : "All weeks",
    );
    // Name the year where it turns, not on every week.
    const year = m.slice(0, 4);
    if (m && allWeeks[0].slice(0, 4) !== year && !seen.has(year))
      add(button, "small", " " + year);
    seen.add(year);
    // The dot marks a busy week in Saved, and a week with a save in Explore.
    const kept = inside.filter((e) => saved.has(e.id)).length;
    if (m && kept > (view ? 1 : 0)) add(button, "b");
    button.title = count(inside.length) + (kept && !view ? ", " + kept + " saved" : "");
    button.setAttribute("aria-label", button.textContent + ", " + button.title);
    button.setAttribute("aria-pressed", m === week);
    button.onclick = () => {
      week = m;
      refilter();
      strip.querySelector("[aria-pressed=true]").focus();
    };
  }
  strip.scrollLeft = scroll;
}

// One programme can run in dozens of cities on the same dates through one form.
// Without a place in mind those hubs are one row that opens; a search, a chosen
// country or city, or a nearby match lists them directly.
const placeless = () =>
  !view && !$("search").value.trim() && !$("country").value && !$("region").value;
const nearby = (e) =>
  $("sort").value === "match" &&
  reasonsFor(e).list.some((r) => r === "In your country" || r === "In " + e.city);
function sharedTitle(list) {
  const [first, ...rest] = list.map((e) => e.title.split(" "));
  let n = 0;
  while (first[n] && rest.every((words) => words[n] === first[n])) n++;
  return first.slice(0, n).join(" ").replace(/[\s,:–—-]+$/, "");
}
function layout() {
  const sets = new Map(),
    listed = new Set();
  if (placeless())
    for (const e of shown) {
      if (!web(e.applyUrl)) continue;
      const key = [e.applyUrl, e.start, e.end].join(" ");
      if (nearby(e)) {
        listed.add(key);
        continue;
      }
      sets.set(key, [...(sets.get(key) || []), e]);
    }
  const owner = new Map();
  for (const [key, list] of sets) {
    const title = list.length > 4 && sharedTitle(list);
    if (!title) continue;
    const group = { key, title, list, more: listed.has(key), drawn: false };
    for (const e of list) owner.set(e, group);
  }
  rows = [];
  for (const e of shown) {
    const group = owner.get(e);
    if (!group) rows.push({ e });
    else if (!group.drawn) {
      group.drawn = true;
      rows.push({ e, group });
      if (opened.has(group.key))
        for (const hub of [...group.list].sort((a, b) =>
          a.title.localeCompare(b.title),
        ))
          rows.push({ e: hub, hub: true });
    }
  }
}
function drawRow({ e, group, hub }) {
  const row = add(
    $("list"),
    "div",
    "",
    "row" +
      (group ? " group" : hub ? " hub" : "") +
      (!group && chosen === e.id ? " selected" : ""),
  );
  const pick = add(row, "button", "", "pick");
  pick.setAttribute(
    "aria-expanded",
    String(
      group ? opened.has(group.key) : chosen === e.id && !compact.matches,
    ),
  );
  const year = e.start.slice(0, 4);
  const dt = add(pick, "span", "", "date");
  add(
    dt,
    "small",
    date(e.start, { month: "short" }) +
      (year !== shown[0].start.slice(0, 4) ? " " + year : ""),
  );
  const crosses = e.start.slice(0, 7) !== e.end.slice(0, 7);
  add(
    dt,
    "span",
    Number(e.start.slice(-2)) +
      (e.start === e.end
        ? ""
        : (crosses ? " – " : "–") +
          (crosses
            ? date(e.end).replace(" ", "\u00a0")
            : Number(e.end.slice(-2)))),
    crosses ? "long" : "",
  );
  print(add(pick, "span", "", "thumbnail"), e, true);
  const mid = add(pick, "span", "", "title");
  add(mid, "strong", group ? group.title : e.title);
  const sub = add(mid, "span", "", "sub");
  add(sub, "span", "", "phoneCity");
  add(sub, "span", "", "topic");
  drawTags(mid, group ? group.list : [e]);
  const side = add(pick, "span", "", "where");
  add(side, "span", group ? spots(group) : place(e), "city");
  const line = brief(e);
  if (!group && saved.has(e.id) && marks[e.id])
    add(
      side,
      "span",
      marks[e.id] === "applied" ? "✓ Applied" : "Skipped",
      "apply" + (marks[e.id] === "applied" ? " yes" : ""),
    );
  else if (line) add(side, "span", line[0], "apply " + line[1]);
  else if (directory(e)) add(side, "span", directory(e), "via");
  pick.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown" && !row.nextElementSibling) more();
    const byKey = {
      ArrowDown: row.nextElementSibling,
      ArrowUp: row.previousElementSibling,
      Home: $("list").firstElementChild,
      End: $("list").lastElementChild,
    };
    const target = byKey[event.key]?.querySelector?.(".pick");
    if (!target) return;
    event.preventDefault();
    target.focus();
    if (!compact.matches && target.parentElement.dataset.id) target.click();
  };
  if (group) {
    row.dataset.group = group.key;
    annotate(row, e, group);
    const flip = () => {
      if (!opened.delete(group.key)) opened.add(group.key);
      render();
      [...$("list").children]
        .find((r) => r.dataset.group === group.key)
        ?.firstElementChild.focus({ preventScroll: true });
    };
    pick.onclick = flip;
    const caret = add(row, "span", "", "caret");
    caret.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    caret.onclick = flip;
    return;
  }
  row.dataset.id = e.id;
  annotate(row, e);
  pick.onclick = () => select(e);
  star(row, e);
}
// Level and ROI, each only when known. A folded set needs every hub to agree.
function drawTags(parent, list) {
  const same = (read) =>
    list.every((e) => read(e) === read(list[0])) ? read(list[0]) : "";
  const level = same(levelOf),
    roi = same((e) => fitOf(e).roi);
  if (!level && !roi) return;
  const line = add(parent, "span", "", "tags");
  if (level) add(line, "span", LEVELS[level], "tag");
  if (roi) {
    const tag = add(line, "span", ROI[roi], "tag " + roi);
    add(tag, "span", " for you", "mine");
  }
}
// Two hubs can share a city, so only call them cities when each has its own.
const spots = ({ list, more }) =>
  list.length +
  (more ? " more" : "") +
  (new Set(list.map(place)).size === list.length ? " cities" : " locations");
// The line under a title: the plan in Saved, otherwise a match, the theme or
// the venue.
function annotate(row, e, group) {
  const line = row.querySelector(".topic");
  const note = view && planNotes.get(e.id);
  row.classList.toggle("excluded", !!note?.excluded);
  let text = note?.text,
    good = !!note?.fits,
    bad = false;
  if (!note && $("sort").value === "match") {
    let { list, blocked, matched } = reasonsFor(e);
    if (group) {
      // A folded set only claims what holds for every hub in it.
      const all = group.list.map((x) => reasonsFor(x).list);
      list = list.filter(
        (r) => !/not (listed|confirmed)/.test(r) && all.every((l) => l.includes(r)),
      );
    }
    good = matched && !blocked && list.length > 0;
    bad = !!blocked && list.length > 0;
    if (good || bad) text = (good ? "✓ " : "") + list[0];
  }
  const venue = !group && e.venue !== e.city ? e.venue : "";
  text ||= [
    isOn(e) ? "On now" : "",
    row.classList.contains("hub") ? venue || theme(e) : theme(e) || venue,
    e.mode === "In person" || e.mode === place(e) ? "" : e.mode,
  ]
    .filter(Boolean)
    .join(" · ");
  const abroad = e.country && !["CA", "US"].includes(e.country);
  row.querySelector(".phoneCity").textContent =
    (group ? spots(group) : abroad ? place(e) : e.city) +
    (text ? " · " : "");
  line.classList.toggle("yes", good);
  line.classList.toggle("clash", bad);
  line.textContent = text;
}
// Large catalogs fill in a page at a time, on request, so the footer stays
// reachable and nothing moves under the pointer.
function fill() {
  for (const entry of rows.slice($("list").querySelectorAll(".row").length, limit))
    drawRow(entry);
  const visible = covered();
  $("more").hidden = limit >= rows.length;
  $("moreCount").textContent = "Showing " + visible + " of " + shown.length;
  drawTally();
}
// Events on screen, counting every hub a folded row stands for once.
const covered = () =>
  rows
    .slice(0, limit)
    .reduce((n, { group, hub }) => n + (hub ? 0 : group ? group.list.length : 1), 0);
function more() {
  if (limit >= rows.length) return;
  limit += PAGE;
  fill();
}
function drawTally() {
  const years = [...new Set(shown.map((e) => e.start.slice(0, 4)))].sort();
  $("dates").textContent = view
    ? shown.length
      ? "Planning " + count(shown.filter((e) => marks[e.id] !== "skipped").length)
      : ""
    : limit < rows.length
      ? covered() + " of " + shown.length + " shown"
      : years.join(" / ");
}

// Filter menus list only what the current view holds, with counts.
let menuKey = "";
function fillMenus() {
  const key = [
    view && [...saved].join(),
    $("past").checked,
    $("country").value,
    loadedAt,
  ].join("|");
  if (key === menuKey) return;
  menuKey = key;
  const base = items.filter(
    (e) => (!view || saved.has(e.id)) && ($("past").checked || !isPast(e)),
  );
  function menu(id, source, values, label = (v) => v, counted = true, order) {
    const select = $(id),
      value = select.value,
      tally = new Map();
    for (const e of source)
      for (const v of values(e)) tally.set(v, (tally.get(v) || 0) + 1);
    select.length = 1;
    for (const [name, v, n] of [...tally]
      .map(([v, n]) => [label(v), v, n])
      .sort((a, b) =>
        order
          ? order.indexOf(a[1]) - order.indexOf(b[1])
          : a[0].localeCompare(b[0]),
      ))
      select.append(new Option(counted ? name + " (" + n + ")" : name, v));
    select.value = value;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
    select.hidden = !tally.size;
  }
  const country = (e) => e.country || (e.city === "Online" ? "*" : "");
  menu(
    "country",
    base,
    (e) => [country(e)].filter(Boolean),
    (v) => (v === "*" ? "Online, no country" : countryName(v)),
  );
  const chosenCountry = $("country").value;
  menu(
    "region",
    base.filter((e) => !chosenCountry || country(e) === chosenCountry),
    (e) => [e.city],
    undefined,
    false,
  );
  menu("topic", base, topics, (v) => (v === "General" ? "No theme listed" : v));
  menu("mode", base, (e) => [e.mode], undefined, false);
  menu(
    "level",
    base,
    (e) => [levelOf(e)].filter(Boolean),
    (v) => LEVELS[v],
    true,
    Object.keys(LEVELS),
  );
  $("roi").hidden = !matcher?.fit;
  menu("provider", base, (e) => [listedBy(e)]);
}

const shortlisted = () =>
  items.filter((e) => saved.has(e.id) && ($("past").checked || !isPast(e)));

// Sort by the day a row shows. closesFrom is an early bound when only a date was
// published, so it can only break ties within that day.
function dueDay(e, a = applicationOf(e)) {
  const c = possible(a.state) && nextWindow(e, a);
  const day = c && (a.state === "upcoming" ? c.opens : c.closes);
  if (day) return day.slice(0, 10);
  return a.state === "closed" ? "9999" : isOn(e) ? "9998b" : "9998a";
}

const refilter = () => {
  limit = PAGE;
  render();
};
function render() {
  $("savedCount").textContent = items.filter((e) => saved.has(e.id)).length;
  if (tab === "archive" || tab === "projects") return;
  const shortlist = shortlisted();
  $("headline").textContent = view ? "Saved weekends" : "Hackathons";
  const clash = [];
  const going = shortlist.filter((e) => marks[e.id] !== "skipped");
  going.forEach((a, i) => {
    for (const b of going.slice(i + 1))
      if (overlap(a, b)) clash.push(a.title + " + " + b.title);
  });
  $("notice").textContent = [
    storageWarning,
    clash.length && !view
      ? "Saved weekends clash · " +
        clash.slice(0, 2).join(" / ") +
        (clash.length > 2 ? " and " + (clash.length - 2) + " more" : "")
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  fillMenus();
  const terms = fold($("search").value.trim()).split(/\s+/);
  const pickedCountry = $("country").value;
  const roi = ranked() && $("roi").value;
  const matched = items.filter(
    (e) =>
      (!view || saved.has(e.id)) &&
      ($("past").checked || !isPast(e)) &&
      (!pickedCountry ||
        (pickedCountry === "*"
          ? !e.country && e.city === "Online"
          : e.country === pickedCountry)) &&
      (!$("region").value || e.city === $("region").value) &&
      (!$("mode").value || e.mode === $("mode").value) &&
      (!$("topic").value || topics(e).includes($("topic").value)) &&
      (!$("level").value || levelOf(e) === $("level").value) &&
      (!roi || fitOf(e).roi === roi) &&
      (!$("provider").value || listedBy(e) === $("provider").value) &&
      terms.every((term) => haystack(e).includes(term)),
  );
  for (const btn of $("application").children) {
    btn.dataset.count = btn.dataset.value
      ? matched.filter((e) => bucket(e) === btn.dataset.value).length
      : matched.length;
    btn.setAttribute("aria-pressed", btn.dataset.value === wanted);
  }
  const filtered = matched.filter((e) => !wanted || bucket(e) === wanted);
  drawWeeks(filtered);
  shown = filtered.filter(
    (e) => !week || (e.start <= plus(week, 6) && e.end >= week),
  );
  const cutoff = (e) => dueDay(e) + "T" + (nextWindow(e)?.closesFrom || "");
  const by = {
    cutoff: (a, b) =>
      cutoff(a).localeCompare(cutoff(b)) || a.start.localeCompare(b.start),
    date: (a, b) => a.start.localeCompare(b.start),
    az: (a, b) => a.title.localeCompare(b.title),
    checked: (a, b) => b.checked.localeCompare(a.checked),
  }[$("sort").value];
  if (by) shown.sort(by);
  else if (ranked()) shown = matcher.rank(shown, prefs);
  $("result").textContent = count(shown.length) + (view ? " saved" : "");
  $("forYou").hidden = view || !matcher;
  drawHint();
  const active =
    ["country", "region", "mode", "topic", "level", "roi", "provider"].filter(
      (id) => $(id).value,
    ).length +
    !!wanted +
    $("past").checked +
    ($("sort").value !== defaultSort());
  $("forYou").classList.toggle(
    "filtered",
    ranked() && $("sort").value === "match",
  );
  $("filtersBtn").classList.toggle("filtered", !!active);
  $("filterCount").hidden = !active;
  $("filterCount").textContent = active;
  layout();
  let selected = shown.find((e) => e.id === chosen);
  if (!selected) {
    if ($("mobile").open) $("mobile").close();
    selected = (rows.find((r) => !r.group) || rows[0])?.e;
    chosen = selected?.id;
  }
  gallery.disconnect();
  $("list").replaceChildren();
  if (!shown.length) {
    const empty = add(
      $("list"),
      "p",
      view && !shortlist.length
        ? "Choose the bookmark beside a hackathon to save it here. "
        : "No matches. ",
      "empty",
    );
    if (!view || shortlist.length)
      add(empty, "button", "Reset filters", "link").onclick = reset;
  }
  fill();
  detail($("detail"), selected);
  $("detail").hidden = !selected;
  if ($("mobile").open) detail($("sheet"), selected);
  $("export").textContent =
    shown.length === shortlist.length ? "All saved ↓" : "All results ↓";
  $("export").href = ics(shown.map((e) => e.id));
  drawPlan(shown);
}
function drawHint() {
  const hint = $("hint");
  hint.hidden = view || !bare();
  hint.replaceChildren();
  if (hint.hidden) return;
  const btn = add(hint, "button", "Add interests or free dates", "link");
  btn.onclick = () => openProfile(btn, "prefInterests");
  hint.append(" to rate ROI for you.");
}
const hay = new WeakMap();
function haystack(e) {
  if (!hay.has(e))
    hay.set(
      e,
      fold(
        [
          e.title,
          theme(e),
          e.mode,
          e.city,
          e.region,
          e.country && countryName(e.country),
          e.venue,
          e.eligibility,
          e.provider,
        ]
          .filter(Boolean)
          .join(" "),
      ),
    );
  return hay.get(e);
}
function reset() {
  for (const id of [
    "search",
    "country",
    "region",
    "mode",
    "topic",
    "level",
    "roi",
    "provider",
  ])
    $(id).value = "";
  $("sort").value = defaultSort();
  $("past").checked = false;
  wanted = "";
  week = "";
  chosen = null;
  opened.clear();
  refilter();
}

async function drawSources() {
  drawProviders({});
  drawSheet();
  try {
    const { sources = {} } = await json("/catalog-health");
    const label = {
      mlh: "MLH",
      globalfeed: "Hack Club Hackathons",
      organizer: OWN,
    };
    drawProviders(
      Object.fromEntries(
        Object.entries(sources).map(([k, v]) => [label[k] || k, v]),
      ),
    );
  } catch {
    // The list above already works from the loaded catalog.
  }
}
function drawProviders(health) {
  const groups = Map.groupBy
    ? Map.groupBy(items, listedBy)
    : items.reduce(
        (m, e) => m.set(listedBy(e), [...(m.get(listedBy(e)) || []), e]),
        new Map(),
      );
  const reports = new Map(Object.entries(health));
  $("providerCount").textContent = count(items.length);
  $("catalogDate").textContent =
    "Checked " + (items.map((e) => e.checked).sort().at(-1) || "never");
  $("providers").replaceChildren();
  function line(name, list, report) {
    const row = add($("providers"), "div", "", "providerRow");
    // Organizer listings span many sites, so only a shared one gets a link.
    const cell = add(row, "div");
    const origins = new Set(list.map((e) => web(e.source) && new URL(e.source).origin));
    const home = { MLH: "https://www.mlh.com/events" }[name];
    const origin = home || (origins.size === 1 && [...origins][0]);
    if (name === OWN) {
      add(cell, "strong", name);
      add(cell, "p", "Dates and links checked on each event’s page", "sub");
    } else {
      const title = add(cell, "strong");
      if (origin) external(title, name + " ↗", origin);
      else title.textContent = name;
      add(cell, "p", "Public hackathon directory", "sub");
    }
    const live = list.filter((e) => !isPast(e)).length;
    if (live) {
      const btn = add(row, "button", count(live) + " →");
      btn.onclick = () => {
        navigate("browse");
        $("provider").value = name;
        refilter();
        window.scrollTo(0, 0);
      };
    } else add(row, "span", "None upcoming");
    const read =
      report?.fetched ||
      report?.checked ||
      list.map((e) => e.checked).sort().at(-1);
    const note = add(
      row,
      "small",
      read ? "Read " + String(read).slice(0, 10) : "Not read yet",
    );
    if (report?.error) {
      note.textContent += " · Last refresh failed";
      note.title = String(report.error);
      note.classList.add("clash");
    }
  }
  for (const [name, list] of [...groups].sort(
    (a, b) => b[1].length - a[1].length,
  )) {
    line(name, list, reports.get(name));
    reports.delete(name);
  }
  // A source that never delivered still says so.
  for (const [name, report] of reports)
    if (report?.error) line(name, [], report);
}
function drawSheet() {
  $("sheetArchive").hidden = !feed.rows.length;
  if (!feed.rows.length) return;
  const q = fold($("lookup").value.trim());
  const rows = feed.rows.filter(
    (r) =>
      (!$("partial").checked || !r.start) &&
      fold(r.org + " " + r.host).includes(q),
  );
  $("sourceCount").textContent =
    rows.length + (rows.length === 1 ? " listing" : " listings");
  $("sourceLink").hidden = !feed.source;
  if (feed.source) $("sourceLink").href = feed.source;
  $("fetchDate").textContent = feed.fetched
    ? "Read " + feed.fetched.slice(0, 10)
    : "";
  $("byline").textContent =
    "Nathan Yan and Adam Issa’s public sheet. Only dates checked with organizers appear in Explore.";
  $("history").replaceChildren();
  for (const r of rows) {
    const line = add($("history"), "div", "", "archiveRow");
    external(
      line,
      "@" + r.org,
      feed.source + "&range=A" + r.line + ":C" + r.line,
    );
    add(line, "span", r.label);
    const e = r.host && itemByHost.get(r.host);
    if (e) {
      const btn = add(line, "button", e.title + " →");
      btn.onclick = () => {
        navigate("browse");
        $("search").value = e.title;
        $("past").checked = true;
        refilter();
        window.scrollTo(0, 0);
      };
    } else add(line, "small", r.host || "");
  }
}
async function searchProjects() {
  const seq = ++searchVersion;
  $("matches").textContent = "Searching…";
  $("hits").replaceChildren();
  $("pager").hidden = true;
  const query = $("idea").value,
    event = $("competition").value;
  try {
    const res = await fetch("/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query,
        event,
        mode: $("matchMode").value,
        offset: page * 10,
      }),
    });
    if (!res.ok) throw Error();
    const data = await res.json();
    if (seq !== searchVersion) return;
    const options = $("competition");
    options.replaceChildren(new Option("All hackathons", ""));
    for (const f of data.events)
      options.append(new Option(f.title + " (" + f.count + ")", f.id));
    options.value = event;
    $("matches").textContent =
      data.total + " project" + (data.total === 1 ? "" : "s");
    if (!data.total)
      add(
        $("hits"),
        "p",
        "No matching projects in this archive. Try fewer words.",
        "empty",
      );
    for (const [i, r] of data.projects.entries()) {
      const row = external($("hits"), "", r.url);
      row.className = "hit";
      add(row, "small", String(i + 1 + page * 10).padStart(2, "0"));
      const body = add(row, "div");
      const matches = new Set(r.matches);
      for (const [tag, text] of [
        ["strong", r.name],
        ["p", r.tagline],
      ]) {
        const target = add(body, tag);
        for (const segment of text.split(/([\p{L}\p{N}\p{M}]+)/u)) {
          if (matches.has(segment)) add(target, "mark", segment);
          else target.append(segment);
        }
      }
      add(row, "span", r.event, "sourceName");
      add(row, "span", "↗", "arrow");
    }
    $("pager").hidden = data.total <= 10;
    $("prev").disabled = page === 0;
    $("next").disabled = (page + 1) * 10 >= data.total;
  } catch {
    if (seq === searchVersion)
      $("matches").textContent = "Project search unavailable. Reload to retry.";
  }
}
function slideTab() {
  const active = $(tab),
    bar = active.parentElement.querySelector("i");
  bar.style.width = active.offsetWidth + "px";
  bar.style.transform = "translateX(" + active.offsetLeft + "px)";
}
function navigate(to) {
  if (to !== "profileTab") previousTab = to;
  tab = to;
  for (const btn of document.querySelectorAll("nav button"))
    btn.setAttribute("aria-pressed", String(btn.id === tab));
  $("catalog").hidden =
    tab === "projects" ||
    tab === "archive" ||
    tab === "profileTab" ||
    tab === "teamsTab" ||
    tab === "applyTab";
  $("research").hidden = tab !== "projects";
  $("sources").hidden = tab !== "archive";
  $("profilePage").hidden = tab !== "profileTab";
  $("teamsPage").hidden = tab !== "teamsTab";
  $("applyPage").hidden = tab !== "applyTab";
  $("note").textContent =
    tab === "projects"
      ? "Local archive · Devpost links open externally"
      : tab === "profileTab"
        ? "Résumé and application essays stay in this browser"
        : tab === "teamsTab"
          ? "Contacts stay hidden until both teammates accept"
          : tab === "applyTab"
            ? "1-click quickfill from your Haktwo profile"
            : "Confirm dates with organizers";
  if (tab === "projects") {
    searchProjects();
    $("idea").focus({ preventScroll: true });
  } else if (tab === "archive") drawSources();
  else if (tab === "profileTab") {
    populateProfileForm();
    window.scrollTo(0, 0);
  } else if (tab === "teamsTab") {
    drawTeamsPage();
    window.scrollTo(0, 0);
  } else if (tab === "applyTab") {
    drawApplyPage();
    window.scrollTo(0, 0);
  } else {
    view = tab === "saved";
    reset();
  }
  slideTab();
}

function drawApply(shortlist, plan) {
  const list = $("apply");
  list.replaceChildren();
  const local = new Map(shortlist.map((e) => [e.id, e]));
  const due = (id) => dueDay(local.get(id), plan.applications?.[id]);
  const queue = (plan.applyOrder || [])
    .filter((id) => local.has(id) && !marks[id])
    .sort((a, b) => due(a).localeCompare(due(b)));
  for (const id of queue) {
    const e = local.get(id),
      a = plan.applications?.[id] || applicationOf(e);
    const item = add(list, "li");
    const pick = add(item, "button", "", "applyPick");
    add(pick, "strong", e.title);
    const line = status(pick, nextWindow(e, a), a.state);
    line.classList.add("act");
    pick.onclick = () => select(e);
    const actions = add(item, "span", "", "applyActions");
    const form = a.state !== "upcoming" && web(e.applyUrl);
    external(
      actions,
      form ? "Apply ↗" : (onDirectory(e) ? e.provider : "Site") + " ↗",
      form || e.url,
    ).className = "quiet";
    for (const [value, label] of [
      ["applied", "Applied"],
      ["skipped", "Skip"],
    ]) {
      const btn = add(actions, "button", label, "quiet");
      btn.setAttribute("aria-label", label + ": " + e.title);
      btn.onclick = () => {
        applyFocus = queue.indexOf(id);
        mark(id, value);
      };
    }
  }
  $("applySection").hidden = !queue.length;
  if (applyFocus >= 0) {
    const buttons = list.querySelectorAll(".applyPick");
    (buttons[Math.min(applyFocus, buttons.length - 1)] || $("saved")).focus({
      preventScroll: true,
    });
    applyFocus = -1;
  }
}

function drawNotes(notes) {
  planNotes = new Map(notes);
  for (const row of document.querySelectorAll("#list .row[data-id]"))
    annotate(row, byId.get(row.dataset.id));
}
async function drawPlan(results) {
  const version = ++planVersion;
  $("planning").hidden = !view || !results.length;
  if ($("planning").hidden) {
    $("applySection").hidden = true;
    $("planExport").hidden = true;
    return;
  }
  const plannable = results.filter((e) => marks[e.id] !== "skipped");
  const skipped = results
    .filter((e) => marks[e.id] === "skipped")
    .map((e) => [e.id, { text: "Outside your plan" }]);
  const pin = $("pin");
  pin.replaceChildren(new Option("No preference", ""));
  for (const e of plannable) pin.append(new Option(e.title, e.id));
  pin.value = plannable.some((e) => e.id === priority) ? priority : "";
  const pending = plannable.filter((e) => !marks[e.id] && exportable(e));
  $("cutoffExport").hidden = !pending.length;
  if (pending.length)
    $("cutoffExport").href = cutoffIcs(pending.map((e) => e.id));
  if (!plannable.length) {
    $("planExport").hidden = true;
    $("export").hidden = false;
    drawNotes(skipped);
    drawApply([], {});
    return;
  }
  const params = query(plannable.map((e) => e.id));
  params.set("hours", $("gap").value);
  params.set("pin", pin.value);
  try {
    const plan = await json("/plan?" + params);
    if (version !== planVersion) return;
    const link = $("planExport");
    link.hidden = false;
    link.href = ics(plan.keep);
    link.textContent = "Export " + count(plan.keep.length) + " ↓";
    $("export").hidden = plan.keep.length === results.length;
    drawNotes([
      ...skipped,
      ...plan.keep.map((id) => [id, { text: "✓ In plan", fits: true }]),
      ...Object.entries(plan.excluded).map(([id, reasons]) => [
        id,
        {
          excluded: true,
          text: reasons
            .map(
              (r) =>
                (r.reason === "dates" ? "Overlaps " : "Too close to ") +
                byId.get(r.id).title,
            )
            .join(" · "),
        },
      ]),
    ]);
    drawApply(plannable, plan);
  } catch {
    if (version !== planVersion) return;
    drawNotes(skipped);
    $("planExport").hidden = true;
    $("export").hidden = false;
    $("applySection").hidden = false;
    $("cutoffExport").hidden = true;
    $("apply").replaceChildren();
    const error = add($("apply"), "li", "Couldn’t load your plan. ", "empty");
    const retry = add(error, "button", "Try again", "link");
    retry.id = "retryPlan";
    retry.onclick = () => {
      render();
      $("saved").focus({ preventScroll: true });
    };
    $("notice").textContent =
      "Schedule unavailable. All saved hackathons can still be exported.";
  }
}

function setItems(data) {
  items = data;
  loadedAt = Date.now();
  clock = Date.parse(items[0]?.application?.asOf) || loadedAt;
  byId = new Map(items.map((e) => [e.id, e]));
  itemByHost = new Map();
  for (const e of items)
    if (!itemByHost.has(host(e.url))) itemByHost.set(host(e.url), e);
}
async function json(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error();
  return r.json();
}
// The server clock moves on while a tab sits in the background.
async function refresh() {
  if (
    document.visibilityState !== "visible" ||
    !items.length ||
    Date.now() - loadedAt < 60000
  )
    return;
  try {
    const data = await json("/events");
    const facts = (v) =>
      JSON.stringify(v, (k, x) => (k === "asOf" ? undefined : x));
    const changed = facts(data) !== facts(items);
    setItems(data);
    if (!changed) return;
    readStorage();
    render();
  } catch {
    $("notice").textContent = "Could not refresh. Showing the last loaded list.";
  }
}

for (const btn of document.querySelectorAll("nav button"))
  btn.onclick = () => navigate(btn.id);
$("filtersBtn").onclick = () => {
  $("filters").hidden = !$("filters").hidden;
  $("filtersBtn").setAttribute("aria-expanded", !$("filters").hidden);
};
$("idea").oninput = () => {
  page = 0;
  searchVersion++;
  clearTimeout(timer);
  $("competition").value = "";
  timer = setTimeout(searchProjects, 140);
};
$("matchMode").onchange = () => {
  clearTimeout(timer);
  page = 0;
  $("competition").value = "";
  searchProjects();
};
$("competition").onchange = () => {
  page = 0;
  searchProjects();
};
for (const id of ["prev", "next"])
  $(id).onclick = () => {
    page += id === "prev" ? -1 : 1;
    searchProjects();
    window.scrollTo(0, 0);
  };
$("lookup").oninput = drawSources;
$("lookup").oninput = drawSheet;
$("partial").onchange = drawSheet;
$("forYou").onclick = () => openProfile($("forYou"), "prefCountry");
$("profileBack").onclick = () => navigate(previousTab || "browse");
$("prefs").onsubmit = (event) => {
  event.preventDefault();
  saveKit();
  applyPrefs(
    Object.fromEntries(
      Object.entries(prefFields).map(([id, key]) => [key, $(id).value.trim()]),
    ),
    { stayOnPage: true },
  );
  if (typeof saveTeamProfileFromPage === "function") {
    saveTeamProfileFromPage();
  }
  if ($("roi").value && !ranked()) {
    $("roi").value = "";
    refilter();
  }
  $("profileSavedNote").textContent = currentSession()
    ? "Saved to your account profile."
    : "Saved in this browser. Sign in above to share your team profile.";
};
// Details save as you type, so leaving the page never loses a written answer.
$("prefs").oninput = (event) => {
  if (event.target.id in kitFields) saveKit();
};
$("prefClear").onclick = () => {
  for (const id of Object.keys(prefFields)) $(id).value = "";
  applyPrefs(
    Object.fromEntries(Object.values(prefFields).map((key) => [key, ""])),
    { stayOnPage: true },
  );
  $("profileSavedNote").textContent = "Preferences cleared.";
};
$("kitClear").onclick = () => {
  if (!armed) return armClear(true);
  for (const id of Object.keys(kitFields)) $(id).value = "";
  saveKit();
  armClear(false);
  $("kitName").focus();
};
$("kitClear").onblur = () => armClear(false);
// An end date before the start would match nothing.
$("prefFrom").onchange = () => ($("prefUntil").min = $("prefFrom").value);
$("moreBtn").onclick = () => {
  const next = $("list").children.length;
  more();
  $("list").children[next]?.querySelector(".pick").focus();
};
const tabs = new ResizeObserver(slideTab);
for (const el of document.querySelectorAll("nav,nav button")) tabs.observe(el);

// Account creation, sign-in (Google, GitHub, Devpost, Email), and team profile onboarding.
const authApi = window.HaktwoAuth;
let authClient = authApi ? authApi.createClient() : null;
let authTab = "signup";
let authContextEvent = null;
let activeProvider = "";
let deleteArmed = false;

function currentSession() {
  return authClient ? authClient.getSession() : null;
}

function currentTeamProfile() {
  const s = currentSession();
  return s && authClient ? authClient.getProfile(s.user.id) : null;
}

function drawAccountButton() {
  const btn = $("accountBtn");
  if (!btn || !authApi) return;
  const session = currentSession();
  btn.replaceChildren();
  if (!session) {
    btn.classList.remove("signed-in");
    btn.textContent = "Sign in";
    btn.title = "Sign in or create an account";
    return;
  }
  btn.classList.add("signed-in");
  const profile = currentTeamProfile();
  const displayName =
    profile?.name || session.user.name || session.user.email.split("@")[0];
  add(
    btn,
    "span",
    authApi.initialsOf(displayName, session.user.email),
    "account-avatar",
  );
  add(btn, "span", displayName.split(/\s+/)[0]);
  btn.title = "Account · " + session.user.email;
}

function drawTeamBox(el, e) {
  const box = add(el, "div", "", "team-box");
  const info = add(box, "div");
  const session = currentSession();
  add(info, "strong", "Teams & Quickfill");
  add(
    info,
    "small",
    session
      ? "Find matched teammates or 1-click quickfill apply to " + e.title + "."
      : "Find teammates or apply via Haktwo quickfill for " + e.title + ".",
  );
  const btns = add(box, "div", "", "profile-card-actions");
  const btn = add(btns, "button", "Find a team", "team-btn");
  btn.type = "button";
  btn.onclick = () => openTeamsForEvent(e.id);
  const appBtn = add(btns, "button", "Quickfill apply", "filter");
  appBtn.type = "button";
  appBtn.style.height = "36px";
  appBtn.onclick = () => openApplyForEvent(e.id);
}

function setAuthMessage(error = "", status = "") {
  const errEl = $("authError");
  const okEl = $("authStatus");
  errEl.textContent = error;
  errEl.hidden = !error;
  okEl.textContent = status;
  okEl.hidden = !status;
}

function setAuthTab(mode) {
  authTab = mode === "signin" ? "signin" : "signup";
  $("authTabSignup").setAttribute("aria-selected", String(authTab === "signup"));
  $("authTabSignin").setAttribute("aria-selected", String(authTab === "signin"));
  $("authTitle").textContent =
    authTab === "signup" ? "Create account" : "Sign in";
  $("authSubtitle").textContent = authContextEvent
    ? (authTab === "signup" ? "Create an account" : "Sign in") +
      " to find teammates for " +
      authContextEvent.title +
      "."
    : authTab === "signup"
      ? "Build your hacker profile and form teams before the hackathon starts."
      : "Welcome back. Sign in with Google, GitHub, Devpost, or email.";
  $("authNameWrap").hidden = authTab !== "signup";
  $("authSubmitBtn").textContent =
    authTab === "signup" ? "Create account" : "Sign in";
  $("authPassword").autocomplete =
    authTab === "signup" ? "new-password" : "current-password";
  $("authMagicBtn").hidden = authTab !== "signin";
  $("authProviderForm").hidden = true;
  activeProvider = "";
  setAuthMessage();
}

function openProviderStep(provider) {
  if (!authClient) return;
  setAuthMessage();
  if (
    authClient.mode === "supabase" &&
    (provider === "google" || provider === "github")
  ) {
    location.assign(authClient.buildOAuthUrl(provider));
    return;
  }
  activeProvider = provider;
  const meta = {
    google: {
      label: "Continue with Google",
      hint: "Enter your Google email to sign in. Accounts with the same verified email merge automatically.",
      handle: "",
    },
    github: {
      label: "Continue with GitHub",
      hint: "Connect your GitHub username to pre-fill your repo link and starter skills.",
      handle: "GitHub username",
      placeholder: "octocat",
    },
    devpost: {
      label: "Continue with Devpost",
      hint:
        authClient.mode === "supabase"
          ? "Enter your Devpost username and email. We'll send you a Supabase sign-in link and attach your Devpost showcase."
          : "Link your Devpost profile (devpost.com/username) with your email so teammates can see your past hacks.",
      handle: "Devpost username",
      placeholder: "your-handle",
    },
  }[provider];
  $("authProviderLabel").textContent = meta.label;
  $("authProviderHint").textContent = meta.hint;
  $("authProviderHandleWrap").hidden = !meta.handle;
  if (meta.handle) {
    $("authProviderHandleLabel").textContent = meta.handle;
    $("authProviderHandle").placeholder = meta.placeholder || "";
    $("authProviderHandle").value =
      provider === "github" ? authApi.normalizeHandle(kit.kitGithub || "") : "";
  }
  $("authProviderEmail").value = kit.kitEmail || "";
  $("authProviderName").value = kit.kitName || "";
  $("authProviderForm").hidden = false;
  (meta.handle ? $("authProviderHandle") : $("authProviderEmail")).focus();
}

function syncContactPlaceholder() {
  if (!authApi) return;
  const kind = $("tpContactType").value;
  const meta = authApi.CONTACT_TYPES.find((c) => c.id === kind);
  $("tpContactValue").placeholder = meta?.placeholder || "";
}

function drawProfileAccountBanner() {
  const banner = $("profileAccountBanner");
  const bar = $("profileAccountBar");
  if (!banner || !bar || !authApi) return;
  banner.replaceChildren();
  bar.replaceChildren();
  deleteArmed = false;

  const session = currentSession();
  const profile = currentTeamProfile();
  if (!session) {
    const left = add(banner, "div");
    add(left, "h2", "Not signed in");
    add(
      left,
      "p",
      "Your preferences and application details stay in this browser. Sign in to sync your team profile and match with teammates.",
      "auth-sub",
    );
    const viewPubBtn = add(bar, "button", "View public profile", "filter");
  viewPubBtn.type = "button";
  viewPubBtn.onclick = () => openPublicProfile(readProfileFormSnapshot());

  const actions = add(banner, "div", "", "profile-card-actions");
    const signup = add(actions, "button", "Create account", "cta");
    signup.type = "button";
    signup.onclick = () => openAuthDialog({ mode: "signup" });
    const signin = add(actions, "button", "Sign in", "filter");
    signin.type = "button";
    signin.onclick = () => openAuthDialog({ mode: "signin" });
    return;
  }

  const displayName = profile?.name || kit.kitName || session.user.name || "Hacker";
  const left = add(banner, "div", "", "profile-card-left");
  add(
    left,
    "div",
    authApi.initialsOf(displayName, session.user.email),
    "auth-avatar",
  );
  const info = add(left, "div");
  add(info, "h2", displayName);
  add(info, "p", session.user.email, "auth-sub");
  const tags = add(info, "div", "", "tags");
  const labels = {
    google: "Google",
    github: "GitHub",
    devpost: "Devpost",
    email: "Email",
  };
  for (const p of session.user.providers || [session.user.provider]) {
    add(tags, "span", labels[p] || p, "tag");
  }
  if (session.mode === "local") add(tags, "span", "Local preview", "tag low");
  else if (session.mode === "supabase") add(tags, "span", "Supabase Synced", "tag high");

  const viewPubBtn = add(bar, "button", "View public profile", "filter");
  viewPubBtn.type = "button";
  viewPubBtn.onclick = () => openPublicProfile(readProfileFormSnapshot());

  const actions = add(banner, "div", "", "profile-card-actions");
  const signOutBtn = add(actions, "button", "Sign out", "filter");
  signOutBtn.type = "button";
  signOutBtn.onclick = async () => {
    await authClient.signOut();
    remoteDirectoryHackers = [];
    drawAccountButton();
    populateProfileForm();
    render();
  };
  const delBtn = add(actions, "button", "Delete account", "link");
  delBtn.type = "button";
  delBtn.onclick = async () => {
    if (!deleteArmed) {
      deleteArmed = true;
      delBtn.textContent = "Confirm delete?";
      return;
    }
    await authClient.deleteAccount();
    remoteDirectoryHackers = [];
    deleteArmed = false;
    drawAccountButton();
    populateProfileForm();
    render();
  };
  delBtn.onblur = () => {
    deleteArmed = false;
    delBtn.textContent = "Delete account";
  };
}

let editingProjects = [];
let editingGithubLanguages = [];
let editingGithubRepos = [];
let editingGithubStats = null;

const GH_LANG_COLORS = {
  Python: "#3572A5",
  TypeScript: "#3178C6",
  JavaScript: "#e5c644",
  Go: "#00ADD8",
  Rust: "#dea584",
  "C++": "#f34b7d",
  C: "#555555",
  Java: "#b07219",
  Swift: "#F05138",
  Kotlin: "#A97BFF",
  HTML: "#e34c26",
  CSS: "#563d7c",
  "Jupyter Notebook": "#DA5B0B",
};

function ghLangColor(lang) {
  return GH_LANG_COLORS[lang] || "#8b897e";
}

function readProfileFormSnapshot() {
  const roles = [...$("tpRoles").querySelectorAll('[aria-pressed="true"]')].map(
    (b) => b.dataset.role,
  );
  const goalBtn = $("tpGoal").querySelector('[aria-pressed="true"]');
  const ghRaw = $("tpGithubSyncInput")?.value || $("kitGithub").value;
  const githubHandle = authApi ? authApi.normalizeHandle(ghRaw) : "";
  const devpostRaw = $("tpDevpost").value;
  const devpostHandle = authApi ? authApi.normalizeHandle(devpostRaw) : "";
  return {
    name: $("kitName").value,
    city: $("prefCity").value,
    country: $("prefCountry").value,
    school: $("kitSchool").value,
    program: $("kitProgram").value,
    yearOfEducation: $("kitYear").value,
    stage: $("prefStage").value,
    level: $("prefLevel").value,
    interests: $("prefInterests").value,
    roles,
    goal: goalBtn ? goalBtn.dataset.goal : "",
    skills: authApi ? authApi.parseSkills($("tpSkills").value) : [],
    hackathonYears: $("tpExpYears").value,
    hackathonsAttended: Number($("tpAttended").value) || 0,
    winsCount: Number($("tpWinsCount").value) || 0,
    wonHackathons: authApi ? authApi.parseList($("tpWonHackathons").value) : [],
    achievements: authApi ? authApi.parseList($("tpAchievements").value, 10, 60) : [],
    projects: editingProjects.slice(),
    github: githubHandle ? "https://github.com/" + githubHandle : $("kitGithub").value,
    githubHandle,
    githubConnected: Boolean(githubHandle && (editingGithubRepos.length || editingGithubLanguages.length)),
    githubLanguages: editingGithubLanguages.slice(),
    githubRepos: editingGithubRepos.slice(),
    githubStats: editingGithubStats ? { ...editingGithubStats } : null,
    linkedin: $("kitLinkedin").value,
    devpost: devpostHandle ? "https://devpost.com/" + devpostHandle : "",
    devpostHandle,
    devpostConnected: Boolean(devpostHandle),
    contactType: $("tpContactType").value,
    contactValue: $("tpContactValue").value,
    availableFrom: $("prefFrom")?.value || "",
    availableUntil: $("prefUntil")?.value || "",
    openToAnyEvent: $("tpOpenAny").checked,
  };
}

function renderGithubShowcaseInto(container, { languages = [], repos = [], stats = null, handle = "" } = {}) {
  if (stats && (stats.publicRepos || stats.totalStars || stats.followers)) {
    const line = add(container, "p", "", "wins-line");
    line.textContent = [
      stats.publicRepos ? stats.publicRepos + " public repos" : "",
      stats.totalStars ? "★ " + stats.totalStars + " stars" : "",
      stats.followers ? stats.followers + " followers" : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (languages.length) {
    const bar = add(container, "div", "", "gh-lang-bar");
    bar.style.marginTop = "8px";
    for (const l of languages) {
      const seg = add(bar, "span");
      seg.style.width = l.pct + "%";
      seg.style.background = ghLangColor(l.name);
      seg.title = l.name + " (" + l.pct + "%)";
    }
    const leg = add(container, "div", "", "tags");
    leg.style.marginTop = "8px";
    for (const l of languages) {
      const pill = add(leg, "span", "", "tag low");
      const dot = add(pill, "span", "", "gh-lang-dot");
      dot.style.background = ghLangColor(l.name);
      pill.append(l.name + " " + l.pct + "%");
    }
  }
  if (repos.length) {
    const grid = add(container, "div", "", "projects-grid");
    for (const r of repos) {
      const card = add(grid, "article", "", "project-card");
      const head = add(card, "div", "", "project-card-head");
      add(head, "strong", r.name);
      if (r.stars > 0) add(head, "span", "★ " + r.stars, "project-prize");
      if (r.description) add(card, "p", r.description, "auth-sub");
      const tags = add(card, "div", "", "tags");
      if (r.language) {
        const lp = add(tags, "span", "", "tag");
        const dot = add(lp, "span", "", "gh-lang-dot");
        dot.style.background = ghLangColor(r.language);
        lp.append(r.language);
      }
      for (const t of r.topics || []) add(tags, "span", t, "tag low");
      if (r.url) {
        const foot = add(card, "div", "", "project-card-foot");
        external(foot, "View repo ↗", r.url);
        if (r.updatedAt) add(foot, "small", r.updatedAt);
      }
    }
  } else if (handle) {
    add(container, "p", "GitHub @" + handle + " linked. Click Sync from GitHub to pull public repos & top languages.", "auth-sub");
  }
}

function drawGithubEditorState() {
  if (!authApi) return;
  const handle = authApi.normalizeHandle($("tpGithubSyncInput")?.value || $("kitGithub").value);
  const badge = $("githubConnBadge");
  if (badge) {
    if (handle && (editingGithubRepos.length || editingGithubLanguages.length)) {
      badge.textContent = "Synced · @" + handle;
      badge.className = "tag high";
    } else if (handle) {
      badge.textContent = "Linked · @" + handle;
      badge.className = "tag";
    } else {
      badge.textContent = "Not synced";
      badge.className = "tag low";
    }
  }
  const langWrap = $("githubLangBarWrap");
  const langBar = $("githubLangBar");
  const langLeg = $("githubLangLegend");
  const repoList = $("githubReposList");
  if (!langWrap || !langBar || !langLeg || !repoList) return;

  langWrap.hidden = !editingGithubLanguages.length;
  langBar.replaceChildren();
  langLeg.replaceChildren();
  for (const l of editingGithubLanguages) {
    const seg = add(langBar, "span");
    seg.style.width = l.pct + "%";
    seg.style.background = ghLangColor(l.name);
    seg.title = l.name + " (" + l.pct + "%)";
    const pill = add(langLeg, "span", "", "tag low");
    const dot = add(pill, "span", "", "gh-lang-dot");
    dot.style.background = ghLangColor(l.name);
    pill.append(l.name + " " + l.pct + "%");
  }

  repoList.replaceChildren();
  if (!editingGithubRepos.length) {
    add(
      repoList,
      "p",
      "Enter your GitHub username and click Sync from GitHub to auto-import your top languages and public repositories.",
      "auth-sub",
    );
    return;
  }
  for (const r of editingGithubRepos) {
    const card = add(repoList, "article", "", "project-card");
    const head = add(card, "div", "", "project-card-head");
    add(head, "strong", r.name);
    if (r.stars > 0) add(head, "span", "★ " + r.stars, "project-prize");
    if (r.description) add(card, "p", r.description, "auth-sub");
    const tags = add(card, "div", "", "tags");
    if (r.language) {
      const lp = add(tags, "span", "", "tag");
      const dot = add(lp, "span", "", "gh-lang-dot");
      dot.style.background = ghLangColor(r.language);
      lp.append(r.language);
    }
    for (const t of r.topics || []) add(tags, "span", t, "tag low");
    const foot = add(card, "div", "", "project-card-foot");
    if (r.url) external(foot, "View on GitHub ↗", r.url);
    if (r.updatedAt) add(foot, "small", r.updatedAt);
  }
}

async function syncGithubAccount(rawHandle) {
  const statusEl = $("githubSyncStatus");
  const handle = authApi.normalizeHandle(rawHandle || $("tpGithubSyncInput").value || $("kitGithub").value);
  if (!handle) {
    if (statusEl) {
      statusEl.textContent = "Enter your GitHub username or URL first (e.g. rayanali2).";
      statusEl.hidden = false;
    }
    return { ok: false };
  }
  const ghUrl = "https://github.com/" + handle;
  $("kitGithub").value = ghUrl;
  if ($("tpGithubSyncInput")) $("tpGithubSyncInput").value = ghUrl;
  if (statusEl) {
    statusEl.textContent = "Syncing public repos & languages for @" + handle + "…";
    statusEl.hidden = false;
  }
  try {
    const res = await json("/github-profile?handle=" + encodeURIComponent(handle));
    if (!res.ok) {
      if (statusEl) {
        statusEl.textContent = res.message || "Could not sync GitHub profile.";
        statusEl.hidden = false;
      }
      drawGithubEditorState();
      return res;
    }
    editingGithubLanguages = authApi.sanitizeGithubLanguages(res.languages);
    editingGithubRepos = authApi.sanitizeGithubRepos(res.repos);
    editingGithubStats = res.stats || null;

    if (res.skills?.length) {
      const merged = authApi.parseSkills([
        ...authApi.parseSkills($("tpSkills").value),
        ...res.skills,
      ]);
      $("tpSkills").value = merged.join(", ");
    }
    if (!$("kitName").value && res.name) $("kitName").value = res.name;
    if (!$("prefCity").value && res.location)
      $("prefCity").value = res.location.split(",")[0].trim();

    // Auto-select inferred roles only if user has none chosen yet
    const anyRoles = [...$("tpRoles").querySelectorAll('[aria-pressed="true"]')].length > 0;
    if (!anyRoles && res.suggestedRoles?.length) {
      for (const r of res.suggestedRoles) {
        const btn = $("tpRoles").querySelector('[data-role="' + r + '"]');
        if (btn) btn.setAttribute("aria-pressed", "true");
      }
    }

    if (statusEl) {
      statusEl.textContent =
        "Synced @" +
        res.handle +
        " · " +
        editingGithubRepos.length +
        " top repos & " +
        editingGithubLanguages.length +
        " languages imported into your skills.";
      statusEl.hidden = false;
    }
    saveKit();
    saveTeamProfileFromPage();
    drawGithubEditorState();
    drawDevpostEditorState();
    drawAccuracyCard();
    return res;
  } catch {
    if (statusEl) {
      statusEl.textContent = "Could not reach GitHub sync right now.";
      statusEl.hidden = false;
    }
    return { ok: false };
  }
}

function drawDevpostEditorState() {
  if (!authApi) return;
  const snap = readProfileFormSnapshot();
  const badge = $("devpostConnBadge");
  if (badge) {
    if (snap.devpostHandle) {
      badge.textContent = "Connected · @" + snap.devpostHandle;
      badge.className = "tag high";
    } else {
      badge.textContent = "Not connected";
      badge.className = "tag low";
    }
  }

  const derived = $("tpDerivedBadges");
  if (derived) {
    derived.replaceChildren();
    for (const label of authApi.deriveAchievements(snap)) {
      const cls =
        label === "Devpost Connected"
          ? "achievement-pill devpost"
          : "achievement-pill";
      add(derived, "span", label, cls);
    }
  }

  const list = $("tpProjectsList");
  if (!list) return;
  list.replaceChildren();
  if (!editingProjects.length) {
    add(
      list,
      "p",
      "No Devpost projects added yet. Connect your handle above or click + Add project to showcase what you've built and won.",
      "auth-sub",
    );
    return;
  }
  for (const p of editingProjects) {
    const card = add(list, "article", "", "project-card");
    const head = add(card, "div", "", "project-card-head");
    const left = add(head, "div");
    add(left, "strong", p.title);
    if (p.hackathon) add(left, "div", p.hackathon, "hacker-meta");
    if (p.prize || p.winner) {
      add(head, "span", p.prize || "Winner", "project-prize");
    }
    if (p.tagline) add(card, "p", p.tagline, "auth-sub");
    if (p.builtWith?.length) {
      const tags = add(card, "div", "", "tags");
      for (const tech of p.builtWith) add(tags, "span", tech, "tag low");
    }
    const foot = add(card, "div", "", "project-card-foot");
    if (p.url) external(foot, "View on Devpost ↗", p.url);
    else add(foot, "span", "");
    const rm = add(foot, "button", "Remove", "link");
    rm.type = "button";
    rm.onclick = () => {
      editingProjects = editingProjects.filter((x) => x.id !== p.id);
      drawDevpostEditorState();
      drawAccuracyCard();
    };
  }
}

function openPublicProfile(person, matchInfo = null) {
  const dlg = $("publicProfileDialog");
  const body = $("publicProfileBody");
  if (!dlg || !body || !authApi) return;
  body.replaceChildren();

  const name = person.name || "Hacker";
  const devpostHandle = authApi.normalizeHandle(person.devpost || person.devpostHandle || "");
  const devpostUrl = devpostHandle ? "https://devpost.com/" + devpostHandle : "";
  const achievements = authApi.deriveAchievements(person);
  const projects = Array.isArray(person.projects) ? person.projects : [];
  const wins = Array.isArray(person.wonHackathons) ? person.wonHackathons : [];

  // Hero
  const hero = add(body, "div", "", "pub-profile-hero");
  const left = add(hero, "div", "", "profile-card-left");
  add(left, "div", authApi.initialsOf(name, ""), "auth-avatar");
  const info = add(left, "div");
  const h2 = add(info, "h2", name);
  h2.id = "pubProfileName";
  const subtitle = [
    person.school,
    [person.program, person.yearOfEducation].filter(Boolean).join(" · "),
    person.city,
  ]
    .filter(Boolean)
    .join(" — ");
  if (subtitle) add(info, "p", subtitle, "auth-sub");

  const linksRow = add(hero, "div", "", "tags");
  if (matchInfo?.proximity?.badge) {
    add(linksRow, "span", matchInfo.proximity.badge, "tag high");
  }
  if (devpostUrl) external(linksRow, "Devpost @" + devpostHandle + " ↗", devpostUrl).className = "achievement-pill devpost";
  if (person.github && /^https?:\/\//i.test(person.github))
    external(linksRow, "GitHub ↗", person.github).className = "tag";
  if (person.linkedin && /^https?:\/\//i.test(person.linkedin))
    external(linksRow, "LinkedIn ↗", person.linkedin).className = "tag";

  // Why you match (when viewing another hacker)
  if (matchInfo?.reasons?.length) {
    const sec = add(body, "section", "", "pub-section");
    add(sec, "h3", "Why you match");
    const ul = add(sec, "ul", "", "match-reasons");
    for (const r of matchInfo.reasons) add(ul, "li", r);
  }

  // Achievements & Badges
  if (achievements.length) {
    const sec = add(body, "section", "", "pub-section");
    add(sec, "h3", "Achievements & badges");
    const wrap = add(sec, "div", "", "tags");
    for (const a of achievements) {
      add(
        wrap,
        "span",
        a,
        a === "Devpost Connected" ? "achievement-pill devpost" : "achievement-pill",
      );
    }
  }

  // Hackathon Wins & Track Record
  const expSummary = [];
  if (person.hackathonsAttended)
    expSummary.push(
      person.hackathonsAttended +
        (person.hackathonsAttended === 1 ? " hackathon attended" : " hackathons attended"),
    );
  if (person.winsCount)
    expSummary.push(
      person.winsCount + (person.winsCount === 1 ? " hackathon win" : " hackathon wins"),
    );
  if (expSummary.length || wins.length) {
    const sec = add(body, "section", "", "pub-section");
    add(sec, "h3", "Hackathon track record");
    if (expSummary.length) add(sec, "p", expSummary.join(" · "), "wins-line");
    if (wins.length) {
      const wrap = add(sec, "div", "", "tags");
      wrap.style.marginTop = "8px";
      for (const w of wins) add(wrap, "span", "🏆 " + w, "project-prize");
    }
  }

  // GitHub Live Repos & Languages Showcase
  const ghLangs = Array.isArray(person.githubLanguages) ? person.githubLanguages : [];
  const ghRepos = Array.isArray(person.githubRepos) ? person.githubRepos : [];
  const ghHandle = authApi.normalizeHandle(person.github || person.githubHandle || "");
  if (ghLangs.length || ghRepos.length) {
    const ghSec = add(body, "section", "", "pub-section");
    add(ghSec, "h3", "GitHub · Verified languages & top repos");
    renderGithubShowcaseInto(ghSec, {
      languages: ghLangs,
      repos: ghRepos,
      stats: person.githubStats || null,
      handle: ghHandle,
    });
  }

  // Devpost Projects Showcase
  const projSec = add(body, "section", "", "pub-section");
  add(
    projSec,
    "h3",
    "Projects" + (devpostHandle ? " · Devpost" : ""),
  );
  if (!projects.length) {
    add(
      projSec,
      "p",
      devpostHandle
        ? "Devpost @" + devpostHandle + " is linked. Add shipped projects in Profile to showcase them here."
        : "No public projects linked yet.",
      "auth-sub",
    );
  } else {
    const grid = add(projSec, "div", "", "projects-grid");
    for (const p of projects) {
      const card = add(grid, "article", "", "project-card");
      const head = add(card, "div", "", "project-card-head");
      const titleWrap = add(head, "div");
      add(titleWrap, "strong", p.title);
      if (p.hackathon) add(titleWrap, "div", p.hackathon, "hacker-meta");
      if (p.prize || p.winner) add(head, "span", p.prize || "Winner", "project-prize");
      if (p.tagline) add(card, "p", p.tagline, "auth-sub");
      if (p.builtWith?.length) {
        const t = add(card, "div", "", "tags");
        for (const tech of p.builtWith) add(t, "span", tech, "tag low");
      }
      if (p.url) {
        const f = add(card, "div", "", "project-card-foot");
        external(f, "View on Devpost ↗", p.url);
      }
    }
  }

  // Roles, Skills & Goal
  if (person.roles?.length || person.skills?.length || person.goal) {
    const sec = add(body, "section", "", "pub-section");
    add(sec, "h3", "Roles & tech stack");
    const wrap = add(sec, "div", "", "tags");
    for (const r of person.roles || [])
      add(wrap, "span", teamsApi?.ROLE_LABELS?.[r] || r, "tag");
    if (person.goal)
      add(wrap, "span", "Goal: " + (teamsApi?.GOAL_LABELS?.[person.goal] || person.goal), "tag");
    for (const s of person.skills || []) add(wrap, "span", s, "tag low");
  }

  add(
    body,
    "p",
    "Public Haktwo profile · Résumé, application essays, and private email are never shown here.",
    "auth-privacy",
  );

  if (!dlg.open) dlg.showModal();
}

function drawAccuracyCard() {
  const el = $("profileAccuracyCard");
  if (!el || !authApi?.profileCompleteness) return;
  const stats = authApi.profileCompleteness(readProfileFormSnapshot());
  el.replaceChildren();
  const top = add(el, "div", "", "accuracy-top");
  add(
    top,
    "strong",
    "Team matching accuracy · " + stats.tier + " (" + stats.filled + "/" + stats.total + " signals)",
  );
  add(top, "small", stats.percent + "% complete");
  const bar = add(el, "div", "", "accuracy-bar");
  const fill = add(bar, "span");
  fill.style.width = stats.percent + "%";
  add(
    el,
    "p",
    stats.missing.length
      ? "The more you fill out, the more accurate your teammate matches get. Still missing: " +
          stats.missing.join(", ") +
          "."
      : "All matching checkpoints filled! Your teammate rankings use your roles, tech stack, campus proximity, experience, wins, and goals.",
    "auth-sub",
  );
}

function populateTeamProfileSection() {
  if (!authApi) return;
  drawProfileAccountBanner();
  const session = currentSession();
  const existing = currentTeamProfile();
  const draft =
    existing ||
    authApi.draftProfileFromBrowser({
      prefs,
      kit,
      user: session?.user || {},
    });

  $("teamProfileStatus").textContent = session
    ? existing?.confirmed
      ? "Confirmed · visible to signed-in hackers"
      : "Ready to confirm"
    : "Sign in to publish for team matching";
  $("authPrefillNote").textContent = session
    ? "Pre-filled from your account and browser preferences. Save below to confirm — your résumé and essays stay local."
    : "You can fill this out now; sign in above whenever you're ready to match with teammates.";

  if (!$("kitName").value && draft.name) $("kitName").value = draft.name;
  if (!$("kitEmail").value && session?.user?.email)
    $("kitEmail").value = session.user.email;
  if (!$("kitGithub").value && draft.github) $("kitGithub").value = draft.github;

  $("tpSkills").value = (draft.skills || []).join(", ");
  $("tpExpYears").value = draft.hackathonYears || "";
  $("tpAttended").value = draft.hackathonsAttended ? String(draft.hackathonsAttended) : "";
  $("tpWinsCount").value = draft.winsCount ? String(draft.winsCount) : "";
  $("tpWonHackathons").value = (draft.wonHackathons || []).join(", ");
  $("tpAchievements").value = (draft.achievements || []).join(", ");
  editingProjects = Array.isArray(draft.projects)
    ? draft.projects.map((p) => ({ ...p }))
    : [];
  editingGithubLanguages = Array.isArray(draft.githubLanguages)
    ? draft.githubLanguages.map((l) => ({ ...l }))
    : [];
  editingGithubRepos = Array.isArray(draft.githubRepos)
    ? draft.githubRepos.map((r) => ({ ...r }))
    : [];
  editingGithubStats = draft.githubStats ? { ...draft.githubStats } : null;
  if ($("tpGithubSyncInput")) {
    $("tpGithubSyncInput").value = $("kitGithub").value || draft.github || "";
  }
  $("tpDevpost").value = draft.devpost || "";
  $("tpContactType").value = draft.contactType || "discord";
  $("tpContactValue").value = draft.contactValue || "";
  $("tpOpenAny").checked = Boolean(draft.openToAnyEvent);
  syncContactPlaceholder();
  drawGithubEditorState();
  drawDevpostEditorState();

  const rolesWrap = $("tpRoles");
  rolesWrap.replaceChildren();
  const chosenRoles = new Set(draft.roles || []);
  for (const r of authApi.ROLES) {
    const b = add(rolesWrap, "button", r.label, "pill-btn");
    b.type = "button";
    b.dataset.role = r.id;
    b.setAttribute("aria-pressed", String(chosenRoles.has(r.id)));
    b.onclick = () => {
      b.setAttribute(
        "aria-pressed",
        String(b.getAttribute("aria-pressed") !== "true"),
      );
      drawAccuracyCard();
    };
  }

  const goalWrap = $("tpGoal");
  goalWrap.replaceChildren();
  for (const g of authApi.GOALS) {
    const b = add(goalWrap, "button", g.label, "pill-btn");
    b.type = "button";
    b.dataset.goal = g.id;
    b.setAttribute("aria-pressed", String(draft.goal === g.id));
    b.onclick = () => {
      const was = b.getAttribute("aria-pressed") === "true";
      for (const other of goalWrap.children)
        other.setAttribute("aria-pressed", "false");
      if (!was) b.setAttribute("aria-pressed", "true");
      drawAccuracyCard();
    };
  }
  drawAccuracyCard();
}

function saveTeamProfileFromPage() {
  const session = currentSession();
  const snap = readProfileFormSnapshot();
  drawAccuracyCard();
  if (!session || !authClient) return;
  authClient.saveProfile(session.user.id, {
    ...snap,
    name: snap.name || session.user.name,
  });
  drawAccountButton();
  drawProfileAccountBanner();
  $("teamProfileStatus").textContent = "Confirmed · visible to signed-in hackers";
}

function openAuthDialog({ mode = "signup", event = null } = {}) {
  if (!authClient) return;
  authContextEvent = event;
  const badge = $("authModeBadge");
  badge.textContent =
    authClient.mode === "supabase" ? "Supabase Auth" : "Local preview";
  badge.hidden = false;

  setAuthTab(mode);
  $("authEmail").value = kit.kitEmail || "";
  $("authName").value = kit.kitName || "";
  $("authPassword").value = "";
  if (!$("authDialog").open) $("authDialog").showModal();
  $("accountBtn")?.setAttribute("aria-expanded", "true");
}

function afterAuthSuccess() {
  if ($("authDialog").open) $("authDialog").close();
  drawAccountButton();
  refreshRemoteSupabaseData();
  render();
  navigate("profileTab");
}

if (authApi) {
  $("accountBtn").onclick = () => {
    if (currentSession()) navigate("profileTab");
    else openAuthDialog({ mode: "signup" });
  };
  $("authTabSignup").onclick = () => setAuthTab("signup");
  $("authTabSignin").onclick = () => setAuthTab("signin");
  for (const btn of document.querySelectorAll(".oauth-btn[data-provider]")) {
    btn.onclick = () => openProviderStep(btn.dataset.provider);
  }
  $("authProviderBack").onclick = () => {
    $("authProviderForm").hidden = true;
    activeProvider = "";
    setAuthMessage();
  };
  $("authProviderForm").onsubmit = async (ev) => {
    ev.preventDefault();
    setAuthMessage();
    try {
      const result = await authClient.signInProvider(activeProvider, {
        email: $("authProviderEmail").value,
        name: $("authProviderName").value,
        handle: $("authProviderHandle").value,
      });
      if (result.redirectUrl) {
        location.assign(result.redirectUrl);
        return;
      }
      if (result.sent) {
        if (result.devpostHandle && $("tpDevpost")) {
          $("tpDevpost").value = "https://devpost.com/" + result.devpostHandle;
        }
        setAuthMessage(
          "",
          "Supabase sign-in link sent to " + result.email + ". Open it to sign in and connect Devpost.",
        );
        return;
      }
      afterAuthSuccess(result);
    } catch (err) {
      setAuthMessage(err.message || "Could not sign in.");
    }
  };
  $("authEmailForm").onsubmit = async (ev) => {
    ev.preventDefault();
    setAuthMessage();
    const email = $("authEmail").value;
    const password = $("authPassword").value;
    const name = $("authName").value;
    try {
      const result =
        authTab === "signup"
          ? await authClient.signUpEmail({ email, password, name })
          : await authClient.signInEmail({ email, password });
      if (result.pendingVerification) {
        setAuthMessage(
          "",
          "Check " + result.email + " for your confirmation link.",
        );
        return;
      }
      afterAuthSuccess(result);
    } catch (err) {
      setAuthMessage(err.message || "Could not complete request.");
    }
  };
  $("authMagicBtn").onclick = async () => {
    setAuthMessage();
    try {
      const res = await authClient.sendMagicLink($("authEmail").value);
      if (res.sent) {
        setAuthMessage("", "Sign-in link sent to " + res.email + ".");
      } else if (res.session) {
        afterAuthSuccess(res);
      }
    } catch (err) {
      setAuthMessage(err.message || "Enter your email first.");
    }
  };
  $("tpContactType").onchange = syncContactPlaceholder;
  $("authDialog").onclick = (ev) => {
    if (ev.target === $("authDialog")) $("authDialog").close();
  };
  $("authDialog").onclose = () => {
    $("accountBtn")?.setAttribute("aria-expanded", "false");
  };
  $("prefs").addEventListener("input", () => {
    if (tab === "profileTab") {
      drawAccuracyCard();
      drawDevpostEditorState();
    }
  });
  $("prefs").addEventListener("change", () => {
    if (tab === "profileTab") {
      drawAccuracyCard();
      drawDevpostEditorState();
    }
  });

  // GitHub live repo & language sync
  if ($("githubSyncBtn")) {
    $("githubSyncBtn").onclick = () => syncGithubAccount($("tpGithubSyncInput").value);
  }
  if ($("tpGithubSyncInput")) {
    $("tpGithubSyncInput").oninput = () => {
      $("kitGithub").value = $("tpGithubSyncInput").value.trim();
      saveKit();
      drawGithubEditorState();
    };
  }

  // Devpost sync, sample showcase loader, and manual project editor
  $("devpostSyncBtn").onclick = async () => {
    const statusEl = $("devpostSyncStatus");
    const handle = authApi.normalizeHandle($("tpDevpost").value);
    if (!handle) {
      statusEl.textContent = "Enter your Devpost username or profile URL first (e.g. your-handle).";
      statusEl.hidden = false;
      $("tpDevpost").focus();
      return;
    }
    $("tpDevpost").value = "https://devpost.com/" + handle;
    statusEl.textContent = "Checking Devpost profile @" + handle + "…";
    statusEl.hidden = false;
    try {
      const res = await json("/devpost-profile?handle=" + encodeURIComponent(handle));
      if (res.ok && res.projects?.length) {
        editingProjects = authApi.sanitizeProjects([
          ...res.projects,
          ...editingProjects,
        ]);
        if (res.wonHackathons?.length) {
          const merged = authApi.parseList([
            ...authApi.parseList($("tpWonHackathons").value),
            ...res.wonHackathons,
          ]);
          $("tpWonHackathons").value = merged.join(", ");
          $("tpWinsCount").value = String(
            Math.max(Number($("tpWinsCount").value) || 0, res.winsCount || merged.length),
          );
        }
        if (res.achievements?.length) {
          $("tpAchievements").value = authApi
            .parseList([...authApi.parseList($("tpAchievements").value), ...res.achievements], 10, 60)
            .join(", ");
        }
        if (res.skills?.length) {
          $("tpSkills").value = authApi
            .parseSkills([...authApi.parseSkills($("tpSkills").value), ...res.skills])
            .join(", ");
        }
        statusEl.textContent =
          "Imported " + res.projects.length + " Devpost projects for @" + handle + ". Click Save profile to publish.";
      } else {
        statusEl.textContent =
          res.message ||
          "Devpost @" + handle + " is linked! Add your projects & wins below to showcase them on your public profile.";
      }
    } catch {
      statusEl.textContent =
        "Devpost @" + handle + " is linked! Add your projects & wins below to showcase them on your public profile.";
    }
    drawDevpostEditorState();
    drawAccuracyCard();
  };

  $("devpostDemoBtn").onclick = () => {
    const handle =
      authApi.normalizeHandle($("tpDevpost").value) ||
      (currentSession()?.user?.name || "hacker").toLowerCase().replace(/[^a-z0-9]+/g, "");
    $("tpDevpost").value = "https://devpost.com/" + handle;
    editingProjects = authApi.sanitizeProjects([
      {
        title: "AgentFlow Studio",
        hackathon: "Hack the North",
        tagline: "Visual workflow debugger for multi-agent LLM apps built in 36 hours.",
        prize: "Best AI / ML Hack",
        winner: true,
        builtWith: ["Python", "PyTorch", "React", "FastAPI"],
        url: "https://devpost.com/" + handle,
      },
      {
        title: "CampusPulse",
        hackathon: "UofTHacks",
        tagline: "Crowdsourced study-space and lab-queue tracker for university campuses.",
        prize: "2nd Place Overall",
        winner: true,
        builtWith: ["TypeScript", "Next.js", "Supabase"],
        url: "https://devpost.com/" + handle,
      },
    ]);
    $("tpWonHackathons").value = "Hack the North, UofTHacks";
    $("tpWinsCount").value = "2";
    if (!Number($("tpAttended").value)) $("tpAttended").value = "5";
    if (!$("tpExpYears").value) $("tpExpYears").value = "1-2";
    $("tpAchievements").value = "Best AI / ML Hack, 2nd Place Overall";
    const statusEl = $("devpostSyncStatus");
    statusEl.textContent =
      "Loaded sample Devpost showcase for @" + handle + " — click View public profile above or Save profile below.";
    statusEl.hidden = false;
    drawDevpostEditorState();
    drawAccuracyCard();
  };

  $("toggleAddProjectBtn").onclick = () => {
    $("addProjectForm").hidden = !$("addProjectForm").hidden;
    if (!$("addProjectForm").hidden) $("newProjTitle").focus();
  };
  $("cancelNewProjectBtn").onclick = () => {
    $("addProjectForm").hidden = true;
  };
  $("saveNewProjectBtn").onclick = () => {
    const title = $("newProjTitle").value.trim();
    if (!title) {
      $("newProjTitle").focus();
      return;
    }
    const hackathon = $("newProjHackathon").value.trim();
    const prize = $("newProjPrize").value.trim();
    const added = authApi.sanitizeProjects([
      {
        title,
        hackathon,
        prize,
        winner: Boolean(prize),
        tagline: $("newProjTagline").value.trim(),
        builtWith: $("newProjTech").value,
        url: $("newProjUrl").value.trim() || $("tpDevpost").value.trim(),
      },
    ]);
    if (added.length) {
      editingProjects.unshift(added[0]);
      if (prize && hackathon) {
        const wins = authApi.parseList([
          ...authApi.parseList($("tpWonHackathons").value),
          hackathon,
        ]);
        $("tpWonHackathons").value = wins.join(", ");
        $("tpWinsCount").value = String(
          Math.max(Number($("tpWinsCount").value) || 0, wins.length),
        );
      }
      if (prize) {
        const ach = authApi.parseList(
          [...authApi.parseList($("tpAchievements").value), prize],
          10,
          60,
        );
        $("tpAchievements").value = ach.join(", ");
      }
    }
    for (const id of [
      "newProjTitle",
      "newProjHackathon",
      "newProjPrize",
      "newProjUrl",
      "newProjTagline",
      "newProjTech",
    ]) {
      $(id).value = "";
    }
    $("addProjectForm").hidden = true;
    drawDevpostEditorState();
    drawAccuracyCard();
  };
  $("publicProfileDialog").onclick = (ev) => {
    if (ev.target === $("publicProfileDialog")) $("publicProfileDialog").close();
  };
}

// Smart teammate matching, open teams, and friends controller.
const teamsApi = window.HaktwoTeams;
const teamsStore = teamsApi ? teamsApi.createStore() : null;
let teamsEventId = "";
let teamsSubtab = "find";
let noteOpenFor = "";

function viewerId() {
  return currentSession()?.user?.id || "guest_local";
}

function viewerProfile() {
  const session = currentSession();
  const savedProf = currentTeamProfile() || {};
  return {
    id: viewerId(),
    name: savedProf.name || kit.kitName || session?.user?.name || "You",
    school: savedProf.school || kit.kitSchool || "",
    program: savedProf.program || kit.kitProgram || "",
    yearOfEducation: savedProf.yearOfEducation || kit.kitYear || "",
    city: savedProf.city || prefs.city || "",
    country: savedProf.country || prefs.country || "",
    stage: savedProf.stage || prefs.stage || "",
    level: savedProf.level || prefs.level || "",
    interests: savedProf.interests || prefs.interests || "",
    roles: savedProf.roles || [],
    skills: savedProf.skills || [],
    goal: savedProf.goal || "",
    hackathonYears: savedProf.hackathonYears || "",
    hackathonsAttended: savedProf.hackathonsAttended || 0,
    winsCount: savedProf.winsCount || 0,
    wonHackathons: savedProf.wonHackathons || [],
    contactType: savedProf.contactType || "discord",
    contactValue: savedProf.contactValue || "",
    openToAnyEvent: Boolean(savedProf.openToAnyEvent),
  };
}

function featuredEventIds() {
  const upcoming = items.filter((e) => !isPast(e));
  return upcoming.slice(0, 4).map((e) => e.id);
}

let remoteDirectoryHackers = [];

async function refreshRemoteSupabaseData() {
  if (!authClient || authClient.mode !== "supabase" || !currentSession()) return;
  try {
    const [remoteProf, dir, workspace] = await Promise.all([
      authClient.loadRemoteProfile(),
      authClient.fetchRemoteDirectory(),
      authClient.loadRemoteWorkspace(),
    ]);
    remoteDirectoryHackers = Array.isArray(dir) ? dir : [];

    // Hydrate teamsStore with real Supabase data while keeping local fallback data
    if (workspace && teamsStore) {
      const state = teamsStore.load();
      const me = viewerProfile();
      const byUid = new Map(remoteDirectoryHackers.map((h) => [h.id, h]));
      byUid.set(me.id, remoteProf ? { id: me.id, ...remoteProf } : me);

      state.statuses = { ...state.statuses, ...workspace.statuses };
      state.verifiedAccepted = { ...state.verifiedAccepted, ...workspace.verifiedAccepted };
      state.hostedApps = { ...state.hostedApps, ...workspace.hostedApps };

      if (workspace.teams.length) {
        const hydratedTeams = workspace.teams.map((t) => ({
          ...t,
          members: (t.members || []).map((m) => {
            const p = byUid.get(m.id) || {};
            return {
              id: m.id,
              name: p.name || "Hacker",
              school: p.school || "",
              program: p.program || "",
              yearOfEducation: p.yearOfEducation || "",
              status: m.status || "applied",
              roles: m.roles?.length ? m.roles : p.roles || [],
              skills: p.skills || [],
              winsCount: Number(p.winsCount) || 0,
              hackathonsAttended: Number(p.hackathonsAttended) || 0,
              wonHackathons: p.wonHackathons || [],
            };
          }),
        }));
        const remoteTeamIds = new Set(hydratedTeams.map((t) => t.id));
        state.teams = [
          ...hydratedTeams,
          ...state.teams.filter((t) => !t.fromSupabase && !remoteTeamIds.has(t.id)),
        ];
      }

      if (workspace.requests.length) {
        const hydratedReqs = workspace.requests.map((r) => ({
          ...r,
          fromName: byUid.get(r.fromId)?.name || "Hacker",
          toName: byUid.get(r.toId)?.name || "Hacker",
        }));
        const remoteReqIds = new Set(hydratedReqs.map((r) => r.id));
        state.requests = [
          ...hydratedReqs,
          ...state.requests.filter((r) => !r.fromSupabase && !remoteReqIds.has(r.id)),
        ];
      }

      if (workspace.friends.length) {
        const hydratedFriends = workspace.friends.map((f) => {
          const p = byUid.get(f.id) || {};
          return {
            ...f,
            name: p.name || "Hacker",
            school: p.school || "",
            roles: p.roles || [],
          };
        });
        const remoteFriendIds = new Set(hydratedFriends.map((f) => f.id));
        state.friends = [
          ...hydratedFriends,
          ...state.friends.filter((f) => !f.fromSupabase && !remoteFriendIds.has(f.id)),
        ];
      }

      if (workspace.blocks.length) {
        state.blocks = [...new Set([...state.blocks, ...workspace.blocks])];
      }

      if (workspace.submissions.length) {
        const remoteSubIds = new Set(workspace.submissions.map((s) => s.id));
        state.submissions = [
          ...workspace.submissions,
          ...state.submissions.filter((s) => !s.fromSupabase && !remoteSubIds.has(s.id)),
        ];
      }

      teamsStore.save(state);
    }

    drawAccountButton();
    if (tab === "profileTab") populateProfileForm();
    if (tab === "teamsTab") drawTeamsContent();
    if (tab === "applyTab") drawApplyContent();
  } catch {
    // Keep local cache if offline.
  }
}

function allDirectoryHackers() {
  if (!teamsApi) return [];
  const samples = teamsApi.sampleHackers(featuredEventIds());
  if (!remoteDirectoryHackers.length) return samples;
  const seen = new Set(remoteDirectoryHackers.map((h) => h.id));
  return [...remoteDirectoryHackers, ...samples.filter((s) => !seen.has(s.id))];
}

function openTeamsForEvent(eventId) {
  teamsEventId = eventId || "";
  teamsSubtab = "find";
  if ($("mobile").open) $("mobile").close();
  navigate("teamsTab");
}

function setTeamsSubtab(which) {
  teamsSubtab = which;
  $("teamsSubFind").setAttribute("aria-selected", String(which === "find"));
  $("teamsSubOpen").setAttribute("aria-selected", String(which === "open"));
  $("teamsSubPlanner").setAttribute("aria-selected", String(which === "planner"));
  $("teamsSubFriends").setAttribute("aria-selected", String(which === "friends"));
  $("teamsFindSection").hidden = which !== "find";
  $("teamsOpenSection").hidden = which !== "open";
  $("teamsPlannerSection").hidden = which !== "planner";
  $("teamsFriendsSection").hidden = which !== "friends";
  drawTeamsContent();
}

function drawTeamsEventSelect() {
  const select = $("teamsEventSelect");
  if (!select) return;
  const current = teamsEventId;
  select.replaceChildren(new Option("Open to any event (all hackathons)", ""));
  const upcoming = items.filter((e) => !isPast(e));
  const prioritized = [
    ...upcoming.filter((e) => saved.has(e.id)),
    ...upcoming.filter((e) => !saved.has(e.id)),
  ].slice(0, 80);
  for (const e of prioritized) {
    const label =
      (saved.has(e.id) ? "★ " : "") +
      e.title +
      " · " +
      (e.city === "Online" ? "Online" : e.city);
    select.append(new Option(label, e.id));
  }
  if (current && ![...select.options].some((o) => o.value === current)) {
    const ev = byId.get(current);
    if (ev) select.append(new Option(ev.title, ev.id));
  }
  select.value = current;
}

function drawTeamsStatusBar(state) {
  const bar = $("teamsStatusBar");
  if (!bar || !teamsApi) return;
  if (!teamsEventId) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const ev = byId.get(teamsEventId);
  const currentStatus =
    state.statuses[teamsEventId] ||
    (marks[teamsEventId] === "applied" ? "applied" : "");
  $("teamsStatusHeading").textContent =
    "Your status for " + (ev ? ev.title : "this hackathon");
  $("teamsStatusHint").textContent =
    currentStatus === "accepted"
      ? "Matched with other accepted hackers first · teams turn Confirmed when everyone is accepted."
      : currentStatus === "applied"
        ? "You can form or join a Planned team right away."
        : currentStatus === "not_going"
          ? "Marked not going — any team spot you held has reopened."
          : "Pick your status so teammates know where you are in the process.";
  const group = $("teamsStatusButtons");
  group.replaceChildren();
  for (const st of teamsApi.EVENT_STATUSES) {
    const b = add(group, "button", st.label, "pill-btn");
    b.type = "button";
    b.title = st.desc;
    b.setAttribute("aria-pressed", String(currentStatus === st.id));
    b.onclick = () => {
      const next = currentStatus === st.id ? "" : st.id;
      teamsStore.setEventStatus(teamsEventId, next, viewerId());
      authClient?.syncEventStatus?.(teamsEventId, next).catch(() => {});
      if (next === "applied" || next === "accepted") {
        marks[teamsEventId] = "applied";
        store(markKey, marks);
      }
      drawTeamsContent();
    };
  }
}

function drawTeamsAccuracyNudge() {
  const box = $("teamsAccuracyNudge");
  if (!box || !authApi?.profileCompleteness) return;
  const stats = authApi.profileCompleteness(viewerProfile());
  box.replaceChildren();
  if (stats.filled >= 6) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const left = add(box, "div");
  add(
    left,
    "strong",
    "Sharpen your matches (" + stats.filled + "/" + stats.total + " signals filled)",
  );
  add(
    left,
    "small",
    "Add " + stats.missing.slice(0, 3).join(", ") + " in your Profile for smarter sorting by campus proximity, tech stack, and wins.",
  );
  const btn = add(box, "button", "Complete profile →", "filter");
  btn.type = "button";
  btn.onclick = () => openPersonalizationMode();
}

function statusBadgeLabel(st) {
  return (
    {
      accepted: "Says they're accepted",
      applied: "Says they're applied",
      interested: "Interested",
      open_any: "Open to any event",
    }[st] || ""
  );
}

function drawTeamsFindSection(state) {
  const container = $("teamsPeopleList");
  if (!container || !teamsApi) return;
  const me = viewerProfile();
  const candidates = allDirectoryHackers();
  const myTeamsForEvent = state.teams.filter(
    (t) =>
      (!teamsEventId || t.eventId === teamsEventId) &&
      (t.members || []).some((m) => m.id === me.id),
  );
  const coveredRoles = myTeamsForEvent.length
    ? [...new Set(myTeamsForEvent.flatMap((t) => t.members.flatMap((m) => m.roles || [])))]
    : me.roles;
  const friendIds = new Set(state.friends.map((f) => f.id));
  const myStatus =
    state.statuses[teamsEventId] || (marks[teamsEventId] === "applied" ? "applied" : "");

  const ranked = teamsApi.rankCandidates(me, candidates, {
    eventId: teamsEventId,
    myStatus,
    teamCoveredRoles: coveredRoles,
    blocked: state.blocks,
    friends: friendIds,
    sortBy: $("teamsSort").value,
    role: $("teamsRoleFilter").value,
    proximity: $("teamsProxFilter").value,
    goal: $("teamsGoalFilter").value,
    query: $("teamsSearch").value,
  });

  const evTitle = teamsEventId ? byId.get(teamsEventId)?.title || "this event" : "all events";
  $("teamsResultCount").textContent =
    ranked.length +
    (ranked.length === 1 ? " person looking" : " people looking") +
    " · " +
    evTitle;

  container.replaceChildren();
  if (!ranked.length) {
    const empty = add(container, "div", "", "team-card");
    add(empty, "strong", "No matching hackers for these filters yet");
    add(
      empty,
      "p",
      "Try clearing a filter, switching to Open to any event, or sharing an invite link in your hackathon's Discord.",
      "auth-sub",
    );
    return;
  }

  for (const item of ranked) {
    const c = item.candidate;
    const card = add(container, "article", "", "hacker-card");
    const head = add(card, "div", "", "hacker-head");
    const idWrap = add(head, "div", "", "hacker-id");
    add(idWrap, "div", authApi ? authApi.initialsOf(c.name, "") : "H", "auth-avatar");
    const titleBox = add(idWrap, "div");
    const nameBtn = add(titleBox, "button", c.name, "hacker-name-btn");
    nameBtn.type = "button";
    nameBtn.onclick = () => openPublicProfile(c, item);
    add(
      titleBox,
      "div",
      [c.school, c.yearOfEducation || c.program, c.city].filter(Boolean).join(" · "),
      "hacker-meta",
    );

    const badgeWrap = add(head, "div", "", "tags");
    if (item.proximity?.badge) {
      add(badgeWrap, "span", item.proximity.badge, "tag high");
    }
    if (c.projects?.length) {
      add(
        badgeWrap,
        "span",
        "Devpost · " + c.projects.length + (c.projects.length === 1 ? " project" : " projects"),
        "achievement-pill devpost",
      );
    }
    if (item.eventStatus) {
      add(badgeWrap, "span", statusBadgeLabel(item.eventStatus), "tag");
    }

    // Plain-English match reasons (no percentages!)
    const reasonList = add(card, "ul", "", "match-reasons");
    for (const r of item.reasons) add(reasonList, "li", r);

    // Roles & skills tags
    const tags = add(card, "div", "", "tags");
    for (const r of c.roles || []) {
      add(tags, "span", teamsApi.ROLE_LABELS[r] || r, "tag");
    }
    if (c.goal) {
      add(tags, "span", "Goal: " + (teamsApi.GOAL_LABELS[c.goal] || c.goal), "tag");
    }
    for (const s of (c.skills || []).slice(0, 6)) {
      add(tags, "span", s, "tag low");
    }

    // Hackathon experience & wins checkpoint line
    const expParts = [];
    if (c.hackathonsAttended)
      expParts.push(c.hackathonsAttended + (c.hackathonsAttended === 1 ? " hackathon" : " hackathons"));
    else if (c.hackathonYears === "first") expParts.push("First hackathon");
    if (c.winsCount) expParts.push(c.winsCount + (c.winsCount === 1 ? " win" : " wins"));
    if (expParts.length || (c.wonHackathons || []).length) {
      const winsEl = add(card, "div", "", "wins-line");
      winsEl.textContent = expParts.join(" · ");
      if ((c.wonHackathons || []).length) {
        add(winsEl, "small", " — Won: " + c.wonHackathons.join(", "));
      }
    }

    // Contact visibility (strictly unlocked only when matched!)
    const unlocked = teamsApi.canViewContact(me.id, c.id, state);
    const contactEl = add(
      card,
      "div",
      unlocked
        ? "Contact unlocked · " + c.contactType + ": " + c.contactValue
        : "Contact hidden until both accept",
      "contact-pill" + (unlocked ? " unlocked" : ""),
    );
    contactEl.setAttribute("data-contact-unlocked", String(unlocked));

    // Actions row
    const actions = add(card, "div", "", "card-actions");
    const pendingReq = state.requests.find(
      (r) =>
        r.fromId === me.id &&
        r.toId === c.id &&
        r.eventId === (teamsEventId || "open_any") &&
        r.status === "pending",
    );

    if (unlocked) {
      add(actions, "span", "Matched ✓", "tag high");
    } else if (pendingReq) {
      add(actions, "span", "Request sent", "tag");
      const simBtn = add(actions, "button", "Simulate accept", "filter");
      simBtn.type = "button";
      simBtn.title = "Preview mode: accept this match to reveal contact and share a team";
      simBtn.onclick = () => {
        teamsStore.respondTeamRequest(pendingReq.id, "accepted", {
          viewerProfile: me,
          otherProfile: { ...c, eventStatus: item.eventStatus },
        });
        authClient?.syncRespondRequest?.(pendingReq.id, "accepted", {
          teamId: pendingReq.teamId,
          memberId: c.id,
        }).catch(() => {});
        drawTeamsContent();
      };
    } else {
      const teamUpBtn = add(actions, "button", "Team up", "cta");
      teamUpBtn.type = "button";
      teamUpBtn.onclick = () => {
        if (!currentSession()) {
          openAuthDialog({ mode: "signup", event: byId.get(teamsEventId) || null });
          return;
        }
        noteOpenFor = noteOpenFor === c.id ? "" : c.id;
        drawTeamsFindSection(teamsStore.load());
      };
    }

    const isFr = friendIds.has(c.id);
    const friendBtn = add(
      actions,
      "button",
      isFr ? "Friends ✓" : "+ Add friend",
      "filter",
    );
    friendBtn.type = "button";
    friendBtn.onclick = () => {
      if (isFr) {
        teamsStore.removeFriend(c.id);
        authClient?.syncFriend?.(c.id, false).catch(() => {});
      } else {
        teamsStore.addFriend({
          id: c.id,
          name: c.name,
          school: c.school,
          roles: c.roles,
        });
        authClient?.syncFriend?.(c.id, true).catch(() => {});
      }
      drawTeamsContent();
    };

    const viewBtn = add(actions, "button", "Public profile", "filter");
    viewBtn.type = "button";
    viewBtn.onclick = () => openPublicProfile(c, item);

    const blockBtn = add(actions, "button", "Block", "link");
    blockBtn.type = "button";
    blockBtn.onclick = () => {
      teamsStore.blockUser(c.id);
      authClient?.syncBlock?.(c.id, true).catch(() => {});
      drawTeamsContent();
    };

    if (noteOpenFor === c.id && !unlocked && !pendingReq) {
      const form = add(card, "form", "", "note-form");
      const input = add(form, "input");
      input.maxLength = 160;
      input.placeholder = "Add a quick line (e.g. 'Love your AI/design stack — want to build together?')";
      const send = add(form, "button", "Send", "cta");
      send.type = "submit";
      form.onsubmit = (ev) => {
        ev.preventDefault();
        const reqEventId = teamsEventId || "open_any";
        teamsStore.sendTeamRequest({
          fromId: me.id,
          fromName: me.name,
          toId: c.id,
          toName: c.name,
          eventId: reqEventId,
          note: input.value,
        });
        authClient?.syncSendRequest?.({
          toId: c.id,
          eventId: reqEventId,
          note: input.value,
        }).catch(() => {});
        noteOpenFor = "";
        drawTeamsContent();
      };
      setTimeout(() => input.focus(), 10);
    }
  }
}

function renderTeamCard(parent, t, { isMine, state, directoryById, me }) {
  const card = add(parent, "article", "", "team-card");
  const rep = teamsApi.teamReputation(t, directoryById);
  const allAccepted =
    rep.members.length > 0 && rep.members.every((m) => m.status === "accepted");
  const spots = Math.max(0, (t.maxSize || 4) - rep.members.length);

  // Header
  const head = add(card, "div", "", "hacker-head");
  const titleBox = add(head, "div");
  add(titleBox, "strong", t.name);
  add(
    titleBox,
    "div",
    (byId.get(t.eventId)?.title || "Open to any event") +
      " · " +
      (isMine
        ? rep.members.length + "/" + (t.maxSize || 4) + " spots filled"
        : spots + (spots === 1 ? " open spot" : " open spots")),
    "hacker-meta",
  );
  const statusBadges = add(head, "div", "", "tags");
  add(
    statusBadges,
    "span",
    isMine ? (allAccepted ? "Confirmed" : "Planned") : "Open spots",
    isMine && !allAccepted ? "tag" : "tag high",
  );
  if (t.goal) {
    add(
      statusBadges,
      "span",
      "Goal: " + (teamsApi.GOAL_LABELS[t.goal] || t.goal),
      "tag",
    );
  }

  // Reputation & combined hackathon wins / experience bar
  const repBar = add(card, "div", "", "team-rep-bar");
  add(repBar, "span", rep.tier, "team-rep-tier");
  const statParts = [];
  if (rep.totalWins)
    statParts.push(
      "🏆 " + rep.totalWins + (rep.totalWins === 1 ? " combined win" : " combined wins"),
    );
  if (rep.totalHackathons)
    statParts.push(
      rep.totalHackathons +
        (rep.totalHackathons === 1 ? " hackathon" : " hackathons") +
        " experience",
    );
  if (rep.schools.length) statParts.push(rep.schools.join(" · "));
  if (statParts.length) add(repBar, "span", statParts.join(" · "));
  if (rep.wonHackathons.length) {
    const winsRow = add(card, "div", "", "tags");
    for (const w of rep.wonHackathons.slice(0, 5)) {
      add(winsRow, "span", "🏆 " + w, "project-prize");
    }
  }

  // Project description / what they want to build
  if (t.pitch) {
    const pitchBox = add(card, "div", "", "team-pitch-box");
    add(pitchBox, "span", "What they want to build", "team-pitch-label");
    pitchBox.append(t.pitch);
  }

  // Needed roles & combined skills
  const tags = add(card, "div", "", "tags");
  for (const r of t.neededRoles || []) {
    add(tags, "span", "Needs " + (teamsApi.ROLE_LABELS[r] || r), "tag high");
  }
  for (const s of rep.skills.slice(0, 8)) {
    add(tags, "span", s, "tag low");
  }

  // Detailed member roster (university, program/year, roles, wins — clickable to view Public Profile)
  if (rep.members.length) {
    const roster = add(card, "div", "", "team-roster");
    for (const m of rep.members) {
      const row = add(roster, "div", "", "team-member-row");
      const left = add(row, "div");
      const btn = add(left, "button", m.name, "team-member-btn");
      btn.type = "button";
      btn.onclick = () => openPublicProfile(directoryById.get(m.id) || m);
      const subParts = [
        m.school,
        [m.program, m.yearOfEducation].filter(Boolean).join(" · "),
      ].filter(Boolean);
      if (subParts.length) add(left, "div", subParts.join(" — "), "team-member-sub");

      const right = add(row, "div", "", "tags");
      for (const r of (m.roles || []).slice(0, 2)) {
        add(right, "span", teamsApi.ROLE_LABELS[r] || r, "tag");
      }
      if (m.winsCount || m.hackathonsAttended) {
        add(
          right,
          "span",
          [
            m.winsCount ? m.winsCount + (m.winsCount === 1 ? " win" : " wins") : "",
            m.hackathonsAttended ? m.hackathonsAttended + " hacks" : "",
          ]
            .filter(Boolean)
            .join(" · "),
          "tag low",
        );
      }
    }
  }

  // Team Skill-Gap Radar & Auto-Suggested Gap-Fillers (when spots are open)
  if (teamsApi.matchCandidatesForTeam) {
    const { gaps, matches: gapMatches } = teamsApi.matchCandidatesForTeam(
      t,
      allDirectoryHackers(),
      { profilesById: directoryById, blocked: state.blocks, limit: 3 },
    );
    const radar = add(card, "div", "", "gap-radar");
    const rTop = add(radar, "div", "", "gap-radar-top");
    add(rTop, "strong", "Skill-gap radar");
    add(rTop, "small", gaps.summary);
    const bar = add(radar, "div", "", "accuracy-bar");
    bar.style.margin = "0";
    const fill = add(bar, "span");
    fill.style.width = gaps.balanceScore + "%";

    const rPills = add(radar, "div", "", "tags");
    for (const r of gaps.coveredRoles) {
      add(rPills, "span", "✓ " + (teamsApi.ROLE_LABELS[r] || r), "tag gap-pill-covered");
    }
    for (const r of gaps.missingRoles) {
      add(rPills, "span", "+ Needs " + (teamsApi.ROLE_LABELS[r] || r), "tag gap-pill-missing");
    }

    if (spots > 0 && gapMatches.length) {
      const sugWrap = add(radar, "div", "", "gap-suggestions");
      add(sugWrap, "small", "Top matches to fill open spots:");
      for (const gm of gapMatches) {
        const c = gm.candidate;
        const row = add(sugWrap, "div", "", "gap-match-row");
        const left = add(row, "div");
        const nameBtn = add(left, "button", c.name, "team-member-btn");
        nameBtn.type = "button";
        nameBtn.onclick = () => openPublicProfile(c);
        add(left, "div", gm.reasons.join(" · "), "team-member-sub");
        const sent = state.requests.some(
          (r) => r.fromId === me.id && r.toId === c.id && r.status === "pending",
        );
        const invBtn = add(row, "button", sent ? "Invited ✓" : "Invite", "filter");
        invBtn.type = "button";
        invBtn.disabled = sent;
        invBtn.onclick = () => {
          if (!currentSession()) {
            openAuthDialog({ mode: "signup" });
            return;
          }
          teamsStore.sendTeamRequest({
            fromId: me.id,
            fromName: me.name,
            toId: c.id,
            toName: c.name,
            eventId: t.eventId || "open_any",
            teamId: isMine ? t.id : "",
            note: "You'd fill our " + gm.fillsRoles.map((r) => teamsApi.ROLE_LABELS[r] || r).join(" / ") + " gap on " + t.name + "!",
          });
          authClient?.syncSendRequest?.({
            toId: c.id,
            eventId: t.eventId || "open_any",
            teamId: isMine ? t.id : "",
            note: "You'd fill our " + gm.fillsRoles.map((r) => teamsApi.ROLE_LABELS[r] || r).join(" / ") + " gap on " + t.name + "!",
          }).catch(() => {});
          drawTeamsContent();
        };
      }
    }
  }

  // Actions
  const actions = add(card, "div", "", "card-actions");
  if (isMine) {
    const shareBtn = add(actions, "button", "Copy invite link", "filter");
    shareBtn.type = "button";
    shareBtn.onclick = () => {
      const url = location.origin + "/#team=" + encodeURIComponent(t.id);
      navigator.clipboard?.writeText(url).catch(() => {});
      shareBtn.textContent = "Copied ✓";
      setTimeout(() => (shareBtn.textContent = "Copy invite link"), 1500);
    };
    const leaveBtn = add(actions, "button", "Leave team", "link");
    leaveBtn.type = "button";
    leaveBtn.onclick = () => {
      teamsStore.leaveTeam(t.id, me.id);
      authClient?.syncLeaveTeam?.(t.id).catch(() => {});
      drawTeamsContent();
    };
  } else {
    const already = state.requests.some(
      (r) => r.fromId === me.id && r.teamId === t.id && r.status === "pending",
    );
    const joinBtn = add(
      actions,
      "button",
      already ? "Join request sent ✓" : "Request to join",
      already ? "filter" : "cta",
    );
    joinBtn.type = "button";
    joinBtn.disabled = already;
    joinBtn.onclick = () => {
      if (!currentSession()) {
        openAuthDialog({ mode: "signup" });
        return;
      }
      teamsStore.sendTeamRequest({
        fromId: me.id,
        fromName: me.name,
        toId: t.members[0]?.id || t.id,
        toName: t.name,
        eventId: t.eventId,
        teamId: t.id,
        note: "Would love to join " + t.name + "!",
      });
      authClient?.syncSendRequest?.({
        toId: t.members[0]?.id || t.id,
        eventId: t.eventId,
        teamId: t.id,
        note: "Would love to join " + t.name + "!",
      }).catch(() => {});
      drawTeamsContent();
    };
  }
}

function drawTeamsOpenSection(state) {
  const myWrap = $("myTeamsList");
  const openWrap = $("openTeamsList");
  if (!myWrap || !openWrap || !teamsApi) return;
  const me = viewerProfile();
  const sampleTeams = teamsApi.sampleOpenTeams(featuredEventIds());
  const directoryById = new Map(allDirectoryHackers().map((h) => [h.id, h]));
  directoryById.set(me.id, me);

  // Populate needed-roles pills inside Create team form if empty
  const roleBox = $("newTeamRoles");
  if (roleBox && !roleBox.children.length && authApi) {
    for (const r of authApi.ROLES) {
      const b = add(roleBox, "button", r.label, "pill-btn");
      b.type = "button";
      b.dataset.role = r.id;
      b.setAttribute("aria-pressed", "false");
      b.onclick = () =>
        b.setAttribute(
          "aria-pressed",
          String(b.getAttribute("aria-pressed") !== "true"),
        );
    }
  }

  const myTeams = state.teams.filter(
    (t) =>
      (!teamsEventId || t.eventId === teamsEventId) &&
      (t.members || []).some((m) => m.id === me.id),
  );
  myWrap.replaceChildren();
  if (!myTeams.length) {
    const empty = add(myWrap, "div", "", "team-card");
    add(empty, "strong", "You're not on a team yet");
    add(
      empty,
      "p",
      "Create a team above or send a Team up request from Find teammates.",
      "auth-sub",
    );
  } else {
    for (const t of myTeams) {
      renderTeamCard(myWrap, t, { isMine: true, state, directoryById, me });
    }
  }

  const remoteOpenTeams = state.teams.filter(
    (t) =>
      (!teamsEventId || t.eventId === teamsEventId) &&
      !(t.members || []).some((m) => m.id === me.id),
  );
  const remoteOpenIds = new Set(remoteOpenTeams.map((t) => t.id));
  const openTeams = [
    ...remoteOpenTeams,
    ...sampleTeams.filter(
      (t) =>
        !remoteOpenIds.has(t.id) &&
        (!teamsEventId || t.eventId === teamsEventId) &&
        !(t.members || []).some((m) => m.id === me.id),
    ),
  ];
  openWrap.replaceChildren();
  if (!openTeams.length) {
    const empty = add(openWrap, "div", "", "team-card");
    add(empty, "strong", "No open teams listed for this hackathon yet");
    add(
      empty,
      "p",
      "Be the first to start one using + Create team above, or switch to Open to any event.",
      "auth-sub",
    );
  } else {
    for (const t of openTeams) {
      renderTeamCard(openWrap, t, { isMine: false, state, directoryById, me });
    }
  }
}

function drawTeamsFriendsSection(state) {
  const fWrap = $("friendsList");
  const rWrap = $("requestsList");
  const bWrap = $("blockedWrap");
  const bList = $("blockedList");
  if (!fWrap || !rWrap) return;
  const me = viewerProfile();
  const directoryById = new Map(allDirectoryHackers().map((h) => [h.id, h]));

  const badge = $("friendsBadge");
  const pendingCount = state.requests.filter((r) => r.status === "pending").length;
  badge.textContent = String(pendingCount || state.friends.length || "");
  badge.hidden = !pendingCount && !state.friends.length;

  fWrap.replaceChildren();
  if (!state.friends.length) {
    add(
      fWrap,
      "p",
      "No friends added yet. Click + Add friend on any hacker card or add someone above.",
      "auth-sub",
    );
  } else {
    for (const f of state.friends) {
      const row = add(fWrap, "div", "", "friend-row");
      const info = add(row, "div");
      add(info, "strong", f.name);
      add(
        info,
        "small",
        [
          f.school,
          (f.roles || []).map((r) => teamsApi.ROLE_LABELS[r] || r).join(", "),
        ]
          .filter(Boolean)
          .join(" · ") || "Haktwo friend",
      );
      const acts = add(row, "div", "", "profile-card-actions");
      const inviteBtn = add(acts, "button", "Invite to team", "filter");
      inviteBtn.type = "button";
      inviteBtn.onclick = () => {
        const reqEventId = teamsEventId || "open_any";
        teamsStore.sendTeamRequest({
          fromId: me.id,
          fromName: me.name,
          toId: f.id,
          toName: f.name,
          eventId: reqEventId,
          note: "Want to team up together?",
        });
        authClient?.syncSendRequest?.({
          toId: f.id,
          eventId: reqEventId,
          note: "Want to team up together?",
        }).catch(() => {});
        drawTeamsContent();
      };
      const rmBtn = add(acts, "button", "Remove", "link");
      rmBtn.type = "button";
      rmBtn.onclick = () => {
        teamsStore.removeFriend(f.id);
        authClient?.syncFriend?.(f.id, false).catch(() => {});
        drawTeamsContent();
      };
    }
  }

  rWrap.replaceChildren();
  if (!state.requests.length) {
    add(
      rWrap,
      "p",
      "No team requests yet. Press Team up on a match in Find teammates.",
      "auth-sub",
    );
  } else {
    for (const req of state.requests) {
      const incoming = req.toId === me.id;
      const otherId = incoming ? req.fromId : req.toId;
      const otherName = incoming ? req.fromName : req.toName;
      const row = add(rWrap, "div", "", "friend-row");
      const info = add(row, "div");
      const evName = byId.get(req.eventId)?.title || "Open to any event";
      add(info, "strong", (incoming ? "From " : "To ") + otherName + " · " + evName);
      add(
        info,
        "small",
        (req.note ? '"' + req.note + '" · ' : "") + "Status: " + req.status,
      );
      const other = directoryById.get(otherId);
      if (req.status === "accepted" && other?.contactValue) {
        add(
          info,
          "small",
          "Contact unlocked: " + other.contactType + " — " + other.contactValue,
          "yes",
        );
      }
      const acts = add(row, "div", "", "profile-card-actions");
      if (req.status === "pending") {
        const accBtn = add(
          acts,
          "button",
          incoming ? "Accept" : "Simulate accept",
          "cta",
        );
        accBtn.type = "button";
        accBtn.onclick = () => {
          teamsStore.respondTeamRequest(req.id, "accepted", {
            viewerProfile: me,
            otherProfile: other || { id: otherId, name: otherName },
          });
          authClient?.syncRespondRequest?.(req.id, "accepted", {
            teamId: req.teamId,
            memberId: incoming ? me.id : otherId,
          }).catch(() => {});
          drawTeamsContent();
        };
        const decBtn = add(acts, "button", incoming ? "Decline" : "Cancel", "link");
        decBtn.type = "button";
        decBtn.onclick = () => {
          teamsStore.respondTeamRequest(req.id, "declined");
          authClient?.syncRespondRequest?.(req.id, "declined").catch(() => {});
          drawTeamsContent();
        };
      } else {
        add(
          acts,
          "span",
          req.status === "accepted" ? "Accepted ✓" : "Declined",
          req.status === "accepted" ? "tag high" : "tag low",
        );
      }
    }
  }

  bWrap.hidden = !state.blocks.length;
  bList.replaceChildren();
  for (const id of state.blocks) {
    const h = directoryById.get(id);
    const row = add(bList, "div", "", "friend-row");
    add(row, "strong", h ? h.name : id);
    const unb = add(row, "button", "Unblock", "link");
    unb.type = "button";
    unb.onclick = () => {
      teamsStore.unblockUser(id);
      authClient?.syncBlock?.(id, false).catch(() => {});
      drawTeamsContent();
    };
  }
}

let plannerSquadChoice = "custom";
let plannerCustomIds = new Set();
let plannerCustomDates = {};

function drawTeamsPlannerSection(state) {
  const squadSel = $("plannerSquadSelect");
  const membersBar = $("plannerMembersBar");
  const schedList = $("plannerScheduleList");
  const clashWrap = $("plannerClashesWrap");
  const clashList = $("plannerClashesList");
  const partWrap = $("plannerPartialWrap");
  const partList = $("plannerPartialList");
  const exportLink = $("plannerExportIcs");
  if (!squadSel || !membersBar || !schedList || !teamsApi?.planSquadWeekends) return;

  const me = viewerProfile();
  const directory = allDirectoryHackers();
  const directoryById = new Map(directory.map((h) => [h.id, h]));
  const myTeams = state.teams.filter((t) => (t.members || []).some((m) => m.id === me.id));

  // Populate squad picker
  const prevChoice = plannerSquadChoice;
  squadSel.replaceChildren(new Option("Custom squad (pick teammates & friends)", "custom"));
  for (const t of myTeams) {
    squadSel.append(new Option("Team: " + t.name + " (" + t.members.length + ")", "team:" + t.id));
  }
  if ([...squadSel.options].some((o) => o.value === prevChoice)) {
    squadSel.value = prevChoice;
  } else {
    plannerSquadChoice = squadSel.value = myTeams.length ? "team:" + myTeams[0].id : "custom";
  }

  // Build active squad members with editable free date windows
  const myEntry = {
    id: me.id,
    name: (me.name || "You") + " (You)",
    availableFrom: plannerCustomDates[me.id]?.from ?? prefs.availableFrom ?? "",
    availableUntil: plannerCustomDates[me.id]?.until ?? prefs.availableUntil ?? "",
  };

  let activeMembers = [myEntry];
  let poolForCustom = [];
  if (plannerSquadChoice.startsWith("team:")) {
    const tid = plannerSquadChoice.slice(5);
    const team = myTeams.find((t) => t.id === tid);
    if (team) {
      for (const m of team.members || []) {
        if (m.id === me.id) continue;
        const full = directoryById.get(m.id) || {};
        activeMembers.push({
          id: m.id,
          name: m.name,
          availableFrom: plannerCustomDates[m.id]?.from ?? full.availableFrom ?? "",
          availableUntil: plannerCustomDates[m.id]?.until ?? full.availableUntil ?? "",
        });
      }
    }
  } else {
    const friendEntries = state.friends.map((f) => directoryById.get(f.id) || f);
    poolForCustom = friendEntries.length ? friendEntries : directory.slice(0, 4);
    if (!plannerCustomIds.size && poolForCustom.length) {
      plannerCustomIds.add(poolForCustom[0].id);
    }
    for (const p of poolForCustom) {
      if (!plannerCustomIds.has(p.id)) continue;
      activeMembers.push({
        id: p.id,
        name: p.name,
        availableFrom: plannerCustomDates[p.id]?.from ?? p.availableFrom ?? "",
        availableUntil: plannerCustomDates[p.id]?.until ?? p.availableUntil ?? "",
      });
    }
  }

  // Render squad member picker & inline date windows
  membersBar.replaceChildren();
  if (plannerSquadChoice === "custom" && poolForCustom.length) {
    const pickRow = add(membersBar, "div", "", "tags");
    add(pickRow, "small", "Toggle squad members:");
    for (const p of poolForCustom) {
      const on = plannerCustomIds.has(p.id);
      const b = add(pickRow, "button", (on ? "✓ " : "+ ") + p.name, "pill-btn");
      b.type = "button";
      b.setAttribute("aria-pressed", String(on));
      b.onclick = () => {
        if (plannerCustomIds.has(p.id)) plannerCustomIds.delete(p.id);
        else plannerCustomIds.add(p.id);
        drawTeamsPlannerSection(teamsStore.load());
      };
    }
  }

  for (const m of activeMembers) {
    const row = add(membersBar, "div", "", "planner-member-row");
    add(row, "strong", m.name);
    const dates = add(row, "div", "", "planner-dates");
    add(dates, "small", "Free:");
    const fromIn = add(dates, "input");
    fromIn.type = "date";
    fromIn.value = m.availableFrom || "";
    fromIn.setAttribute("aria-label", m.name + " free from");
    fromIn.onchange = () => {
      plannerCustomDates[m.id] = {
        ...(plannerCustomDates[m.id] || {}),
        from: fromIn.value,
      };
      drawTeamsPlannerSection(teamsStore.load());
    };
    add(dates, "small", "to");
    const toIn = add(dates, "input");
    toIn.type = "date";
    toIn.value = m.availableUntil || "";
    toIn.setAttribute("aria-label", m.name + " free until");
    toIn.onchange = () => {
      plannerCustomDates[m.id] = {
        ...(plannerCustomDates[m.id] || {}),
        until: toIn.value,
      };
      drawTeamsPlannerSection(teamsStore.load());
    };
  }

  const result = teamsApi.planSquadWeekends(items, activeMembers, {
    bufferHours: Number($("plannerBufferSelect").value) || 0,
    mode: $("plannerModeSelect").value,
    nowMs: clock,
  });

  $("plannerScheduleTitle").textContent =
    result.schedule.length +
    " conflict-free " +
    (result.schedule.length === 1 ? "hackathon" : "hackathons") +
    " for your squad of " +
    activeMembers.length;
  $("plannerScheduleSub").textContent =
    result.compatible.length + " total hackathons where everyone is free";

  exportLink.hidden = !result.exportIds.length;
  if (result.exportIds.length) {
    exportLink.href = ics(result.exportIds);
    exportLink.textContent = "Export " + count(result.exportIds.length) + " (.ics) ↓";
  }

  schedList.replaceChildren();
  if (!result.schedule.length) {
    const empty = add(schedList, "div", "", "team-card");
    add(empty, "strong", "No overlapping weekends found");
    add(
      empty,
      "p",
      "Try widening a teammate's free date range or switching Format to Any format.",
      "auth-sub",
    );
  } else {
    for (const item of result.schedule.slice(0, 12)) {
      const ev = item.event;
      const card = add(schedList, "article", "", "team-card");
      const head = add(card, "div", "", "hacker-head");
      const left = add(head, "div");
      add(left, "strong", ev.title);
      add(
        left,
        "div",
        range(ev) + " · " + (ev.city === "Online" ? "Online" : place(ev)) + " · " + ev.mode,
        "hacker-meta",
      );
      add(head, "span", "All " + item.totalMembers + " free", "tag high");

      const checkTags = add(card, "div", "", "tags");
      for (const ch of item.checks) {
        add(checkTags, "span", "✓ " + ch.member.name.replace(" (You)", ""), "tag");
      }
      const actions = add(card, "div", "", "card-actions");
      const teamBtn = add(actions, "button", "Form team here", "filter");
      teamBtn.type = "button";
      teamBtn.onclick = () => openTeamsForEvent(ev.id);
      const appBtn = add(actions, "button", "Quickfill apply", "cta");
      appBtn.type = "button";
      appBtn.onclick = () => openApplyForEvent(ev.id);
    }
  }

  clashWrap.hidden = !result.clashes.length;
  clashList.replaceChildren();
  for (const cl of result.clashes.slice(0, 8)) {
    const row = add(clashList, "div", "", "friend-row");
    const info = add(row, "div");
    add(info, "strong", cl.event.title + " · " + range(cl.event));
    add(info, "small", cl.reason, "clash");
    const btn = add(row, "button", "Quickfill apply", "filter");
    btn.type = "button";
    btn.onclick = () => openApplyForEvent(cl.event.id);
  }

  partWrap.hidden = !result.partial.length;
  partList.replaceChildren();
  for (const pt of result.partial.slice(0, 6)) {
    const row = add(partList, "div", "", "friend-row");
    const info = add(row, "div");
    add(info, "strong", pt.event.title + " · " + range(pt.event));
    const missing = pt.checks
      .filter((c) => !c.ok)
      .map((c) => c.member.name.replace(" (You)", "") + " (" + c.reason + ")");
    add(
      info,
      "small",
      pt.freeCount + "/" + pt.totalMembers + " free · Busy: " + missing.join(", "),
    );
  }
}

function drawTeamsContent() {
  if (!teamsStore) return;
  const state = teamsStore.load();
  drawTeamsStatusBar(state);
  drawTeamsAccuracyNudge();
  drawTeamsFindSection(state);
  drawTeamsOpenSection(state);
  drawTeamsPlannerSection(state);
  drawTeamsFriendsSection(state);
}

function drawTeamsPage() {
  if (!teamsStore) return;
  drawTeamsEventSelect();
  setTeamsSubtab(teamsSubtab);
}

if (teamsApi) {
  $("teamsEventSelect").onchange = () => {
    teamsEventId = $("teamsEventSelect").value;
    drawTeamsContent();
  };
  $("teamsSubFind").onclick = () => setTeamsSubtab("find");
  $("teamsSubOpen").onclick = () => setTeamsSubtab("open");
  $("teamsSubPlanner").onclick = () => setTeamsSubtab("planner");
  $("teamsSubFriends").onclick = () => setTeamsSubtab("friends");
  $("plannerSquadSelect").onchange = () => {
    plannerSquadChoice = $("plannerSquadSelect").value;
    drawTeamsPlannerSection(teamsStore.load());
  };
  $("plannerModeSelect").onchange = () => drawTeamsPlannerSection(teamsStore.load());
  $("plannerBufferSelect").onchange = () => drawTeamsPlannerSection(teamsStore.load());
  for (const id of [
    "teamsSort",
    "teamsRoleFilter",
    "teamsProxFilter",
    "teamsGoalFilter",
  ]) {
    $(id).onchange = () => drawTeamsFindSection(teamsStore.load());
  }
  $("teamsSearch").oninput = () => drawTeamsFindSection(teamsStore.load());
  $("toggleCreateTeamBtn").onclick = () => {
    if (!currentSession()) {
      openAuthDialog({ mode: "signup" });
      return;
    }
    $("createTeamForm").hidden = !$("createTeamForm").hidden;
    if (!$("createTeamForm").hidden) $("newTeamName").focus();
  };
  $("cancelCreateTeamBtn").onclick = () => {
    $("createTeamForm").hidden = true;
  };
  $("createTeamForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const me = viewerProfile();
    const neededRoles = [
      ...$("newTeamRoles").querySelectorAll('[aria-pressed="true"]'),
    ].map((b) => b.dataset.role);
    const payload = {
      name: $("newTeamName").value,
      eventId: teamsEventId || "open_any",
      maxSize: $("newTeamSize").value,
      neededRoles,
      pitch: $("newTeamPitch").value,
      creator: me,
    };
    const nextState = teamsStore.createTeam(payload);
    if (authClient?.mode === "supabase" && currentSession()) {
      const createdUuid = await authClient
        .syncCreateTeam({
          ...payload,
          goal: me.goal,
          roles: me.roles,
          status: nextState.statuses[payload.eventId] || "applied",
        })
        .catch(() => null);
      if (createdUuid && nextState.teams[0]) {
        nextState.teams[0].id = createdUuid;
        nextState.teams[0].fromSupabase = true;
        teamsStore.save(nextState);
      }
    }
    $("newTeamName").value = "";
    $("newTeamPitch").value = "";
    $("createTeamForm").hidden = true;
    drawTeamsContent();
  };
  $("addFriendForm").onsubmit = (ev) => {
    ev.preventDefault();
    const raw = $("addFriendInput").value.trim();
    if (!raw) return;
    const match = allDirectoryHackers().find(
      (h) =>
        h.name.toLowerCase().includes(raw.toLowerCase()) ||
        (h.contactValue || "").toLowerCase() === raw.toLowerCase(),
    );
    const target = match
      ? { id: match.id, name: match.name, school: match.school, roles: match.roles }
      : { id: "fr_" + Date.now().toString(36), name: raw, school: "", roles: [] };
    teamsStore.addFriend(target);
    authClient?.syncFriend?.(target.id, true).catch(() => {});
    $("addFriendInput").value = "";
    drawTeamsContent();
  };
}

// Full-screen immersive Profile Personalization mode with instant autosave,
// resume-where-you-left-off, and an auto-hiding cursor-reactive progress timeline.
const PZ_STEP_KEY = "haktwo.personalize.step.v1";
const PZ_STEPS = [
  {
    id: "name",
    short: "You",
    title: "What should teammates call you",
    desc: "Just your name and where you are in school — takes 5 seconds.",
    done: (s) => Boolean(s.name && s.stage),
  },
  {
    id: "campus",
    short: "Campus",
    title: "Where do you study & live",
    desc: "We match nearby campuses too (like Waterloo & Wilfrid Laurier, UofT, Western).",
    done: (s) => Boolean(s.school || s.city),
  },
  {
    id: "studies",
    short: "Studies",
    title: "What are you studying",
    desc: "Your program and year of education — also ready for hackathon application quickfill.",
    done: (s) => Boolean(s.program || s.yearOfEducation),
  },
  {
    id: "roles",
    short: "Roles",
    title: "What roles do you play",
    desc: "Pick everything you enjoy owning so we pair you with complementary builders.",
    done: (s) => Boolean(s.roles?.length),
  },
  {
    id: "skills",
    short: "Tech",
    title: "What tech do you build with",
    desc: "Choose up to 8 tools, languages, or frameworks you reach for at hackathons.",
    done: (s) => Boolean(s.skills?.length),
  },
  {
    id: "goal",
    short: "Vibe",
    title: "What's your hackathon vibe",
    desc: "Pick your main goal and comfort level so you team up with people on the same wavelength.",
    done: (s) => Boolean(s.goal || s.level),
  },
  {
    id: "wins",
    short: "Wins",
    title: "Your hackathon track record",
    desc: "Experience and past wins help sharpen your match accuracy and build team reputation.",
    done: (s) =>
      Boolean(
        s.hackathonYears ||
          s.hackathonsAttended > 0 ||
          s.winsCount > 0 ||
          s.wonHackathons?.length,
      ),
  },
  {
    id: "accounts",
    short: "Accounts",
    title: "Link & sync your profiles",
    desc: "Connect GitHub, Devpost (wins & projects), or LinkedIn to enrich your public profile.",
    done: (s) => Boolean(s.github || s.devpostHandle || s.linkedin),
  },
  {
    id: "contact",
    short: "Contact",
    title: "Contact & quickfill kit",
    desc: "How matched teammates reach you (hidden until both accept), plus optional application quickfill.",
    done: (s) => Boolean(s.contactValue || kit.kitEmail),
  },
];

const PZ_ROLE_SUBS = {
  frontend: "UI, React, Next.js, mobile",
  backend: "APIs, databases, infra",
  ai: "LLMs, vision, agents, ML",
  hardware: "ESP32, Arduino, robotics",
  design: "Figma, UX, branding",
  pitch: "Demo, slides, storytelling",
};

const PZ_GOAL_SUBS = {
  win: "Aiming for tracks & prizes",
  learn: "Explore new tech & ship",
  fun: "Chill build & meet people",
};

const PZ_STAGE_CARDS = [
  { id: "university", label: "University", sub: "Undergrad, college, or grad" },
  { id: "school", label: "High school", sub: "Matched only with high schoolers" },
  { id: "other", label: "Neither", sub: "Self-taught, gap year, or pro" },
];

const PZ_YEAR_CHIPS = [
  "1st year",
  "2nd year",
  "3rd year",
  "4th year",
  "Masters",
  "Grade 11",
  "Grade 12",
];

const PZ_QUICK_SCHOOLS = [
  { school: "University of Waterloo", city: "Waterloo", country: "CA" },
  { school: "Wilfrid Laurier University", city: "Waterloo", country: "CA" },
  { school: "University of Toronto", city: "Toronto", country: "CA" },
  { school: "Western University", city: "London", country: "CA" },
  { school: "McMaster University", city: "Hamilton", country: "CA" },
  { school: "McGill University", city: "Montréal", country: "CA" },
  { school: "MIT", city: "Cambridge", country: "US" },
];

const PZ_QUICK_SKILLS = [
  "Python",
  "React",
  "TypeScript",
  "PyTorch",
  "Figma",
  "FastAPI",
  "Next.js",
  "Supabase",
  "Node.js",
  "Tailwind",
  "C++",
  "ESP32",
];

let pzStep = 0;
let pzDirection = "next";
let pzIdleTimer = null;
let pzTimelineHovered = false;

function readSavedPersonalizeStep() {
  const raw = load(PZ_STEP_KEY, 0);
  const idx = Number.parseInt(String(raw), 10);
  return Number.isFinite(idx) && idx >= 0 && idx < PZ_STEPS.length ? idx : 0;
}

function savePersonalizeStep(idx) {
  store(PZ_STEP_KEY, idx);
  syncPersonalizeLaunchLabel();
}

function syncPersonalizeLaunchLabel() {
  const btn = $("enterPersonalizeBtn");
  if (!btn) return;
  const savedIdx = readSavedPersonalizeStep();
  btn.textContent =
    savedIdx > 0
      ? "Resume personalization (Step " + (savedIdx + 1) + "/" + PZ_STEPS.length + ") →"
      : "Enter profile personalization →";
}

function persistAllProfileData() {
  saveKit();
  const nextPrefs = Object.fromEntries(
    Object.entries(prefFields).map(([id, key]) => [key, $(id).value.trim()]),
  );
  if (matcher) {
    prefs = nextPrefs;
    matcher.save(prefs);
    showPrefs();
  }
  saveTeamProfileFromPage();
  drawAccuracyCard();
  drawDevpostEditorState();
  const badge = $("pzAutosaveBadge");
  if (badge) {
    badge.textContent = "Autosaved ✓";
    badge.classList.remove("pulse");
    void badge.offsetWidth;
    badge.classList.add("pulse");
  }
}

function showTimelineBar() {
  const bar = $("pzTimeline");
  if (!bar) return;
  bar.classList.remove("idle-hidden");
  clearTimeout(pzIdleTimer);
  pzIdleTimer = setTimeout(() => {
    if (!$("personalizeOverlay").hidden && !pzTimelineHovered) {
      bar.classList.add("idle-hidden");
    }
  }, 3200);
}

function updatePersonalizeTimeline() {
  const snap = readProfileFormSnapshot();
  const doneFlags = PZ_STEPS.map((st) => st.done(snap));
  const doneCount = doneFlags.filter(Boolean).length;
  const pct = Math.round((doneCount / PZ_STEPS.length) * 100);

  $("pzPercentPill").textContent = pct + "%";
  $("pzThinProgress").style.width =
    Math.max(pct, Math.round(((pzStep + 1) / PZ_STEPS.length) * 100)) + "%";

  const bar = $("pzStepsBar");
  bar.replaceChildren();
  PZ_STEPS.forEach((st, idx) => {
    const li = add(bar, "li");
    const btn = add(
      li,
      "button",
      "",
      "pz-step-node" + (doneFlags[idx] ? " done" : ""),
    );
    btn.type = "button";
    btn.title = "Step " + (idx + 1) + ": " + st.short;
    if (idx === pzStep) btn.setAttribute("aria-current", "step");
    add(btn, "span", doneFlags[idx] ? "✓" : String(idx + 1), "pz-step-dot");
    add(btn, "span", st.short, "pz-step-label");
    btn.onclick = () => goPersonalizeStep(idx);
  });
}

function pzBigField(
  parent,
  labelText,
  sourceId,
  { type = "text", placeholder = "", options = null, rows = 0, idx = 0, advanceOnEnter = true } = {},
) {
  const wrap = add(parent, "label", labelText, "pz-big-field pz-stagger");
  wrap.style.setProperty("--i", String(idx));
  let ctrl;
  if (options) {
    ctrl = add(wrap, "select");
    for (const [val, txt] of options) ctrl.append(new Option(txt, val));
    ctrl.value = $(sourceId).value;
    ctrl.onchange = () => {
      $(sourceId).value = ctrl.value;
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
  } else if (rows > 0) {
    ctrl = add(wrap, "textarea");
    ctrl.rows = rows;
    ctrl.value = $(sourceId).value;
    ctrl.placeholder = placeholder;
    ctrl.oninput = () => {
      $(sourceId).value = ctrl.value;
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
  } else {
    ctrl = add(wrap, "input");
    ctrl.type = type;
    if (type === "number") {
      ctrl.min = "0";
      ctrl.max = "99";
    }
    ctrl.value = $(sourceId).value;
    ctrl.placeholder = placeholder;
    ctrl.oninput = () => {
      $(sourceId).value = ctrl.value;
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
    if (advanceOnEnter) {
      ctrl.onkeydown = (ev) => {
        if (ev.key === "Enter" && !ev.shiftKey) {
          ev.preventDefault();
          if (pzStep < PZ_STEPS.length - 1) goPersonalizeStep(pzStep + 1);
          else exitPersonalizationMode({ resetProgress: true });
        }
      };
    }
  }
  return ctrl;
}

function renderPersonalizeStep() {
  const step = PZ_STEPS[pzStep];
  const card = $("pzCard");
  card.classList.remove("step-next", "step-prev");
  void card.offsetWidth;
  card.classList.add(pzDirection === "prev" ? "step-prev" : "step-next");

  $("pzStepCounter").textContent = "Step " + (pzStep + 1) + " of " + PZ_STEPS.length;
  $("pzStepTitle").textContent = step.title;
  $("pzStepDesc").textContent = step.desc;
  $("pzPrevBtn").disabled = pzStep === 0;
  $("pzNextBtn").textContent =
    pzStep === PZ_STEPS.length - 1 ? "Finish & view profile ✓" : "Continue →";

  const body = $("pzStepContent");
  body.replaceChildren();
  let focusTarget = null;

  if (step.id === "name") {
    focusTarget = pzBigField(body, "Your name", "kitName", {
      placeholder: "Alex Rivera",
      idx: 0,
    });
    const stageWrap = add(body, "div", "", "pz-stagger");
    stageWrap.style.setProperty("--i", "1");
    add(stageWrap, "small", "Where are you in school?");
    const stageGrid = add(stageWrap, "div", "", "pz-role-grid three-col");
    stageGrid.style.marginTop = "10px";
    PZ_STAGE_CARDS.forEach((st, i) => {
      const btn = add(stageGrid, "button", "", "pz-float-card pz-stagger");
      btn.type = "button";
      btn.style.setProperty("--i", String(i + 2));
      btn.setAttribute("aria-pressed", String($("prefStage").value === st.id));
      add(btn, "strong", st.label);
      add(btn, "small", st.sub);
      btn.onclick = () => {
        $("prefStage").value = $("prefStage").value === st.id ? "" : st.id;
        persistAllProfileData();
        renderPersonalizeStep();
      };
    });
  } else if (step.id === "campus") {
    const schoolInput = pzBigField(body, "University or school", "kitSchool", {
      placeholder: "University of Waterloo",
      idx: 0,
    });
    focusTarget = schoolInput;

    const trayWrap = add(body, "div", "", "pz-stagger");
    trayWrap.style.setProperty("--i", "1");
    add(trayWrap, "small", "Quick-pick a campus (auto-fills city & country)");
    const tray = add(trayWrap, "div", "", "pz-chip-tray");
    tray.style.marginTop = "8px";
    for (const item of PZ_QUICK_SCHOOLS) {
      const chip = add(
        tray,
        "button",
        item.school,
        "pz-chip" + ($("kitSchool").value === item.school ? " active" : ""),
      );
      chip.type = "button";
      chip.onclick = () => {
        $("kitSchool").value = item.school;
        $("prefCity").value = item.city;
        if ([...$("prefCountry").options].some((o) => o.value === item.country)) {
          $("prefCountry").value = item.country;
        }
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }

    const pair = add(body, "div", "", "pz-pair");
    pzBigField(pair, "City", "prefCity", { placeholder: "Waterloo", idx: 2 });
    const countryOpts = [...$("prefCountry").options].map((o) => [o.value, o.textContent]);
    pzBigField(pair, "Country", "prefCountry", { options: countryOpts, idx: 3 });
  } else if (step.id === "studies") {
    focusTarget = pzBigField(body, "Program or major", "kitProgram", {
      placeholder: "Computer Science",
      idx: 0,
    });
    pzBigField(body, "Year of education", "kitYear", {
      placeholder: "e.g. 2nd year, Grade 11, Masters",
      idx: 1,
    });
    const trayWrap = add(body, "div", "", "pz-stagger");
    trayWrap.style.setProperty("--i", "2");
    add(trayWrap, "small", "Quick-pick your year");
    const tray = add(trayWrap, "div", "", "pz-chip-tray");
    tray.style.marginTop = "8px";
    for (const yr of PZ_YEAR_CHIPS) {
      const on = $("kitYear").value.toLowerCase() === yr.toLowerCase();
      const chip = add(tray, "button", yr, "pz-chip" + (on ? " active" : ""));
      chip.type = "button";
      chip.onclick = () => {
        $("kitYear").value = on ? "" : yr;
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }
  } else if (step.id === "roles") {
    const roleGrid = add(body, "div", "", "pz-role-grid");
    const activeRoles = new Set(
      [...$("tpRoles").querySelectorAll('[aria-pressed="true"]')].map(
        (b) => b.dataset.role,
      ),
    );
    authApi.ROLES.forEach((r, i) => {
      const cardBtn = add(roleGrid, "button", "", "pz-float-card pz-stagger");
      cardBtn.type = "button";
      cardBtn.style.setProperty("--i", String(i));
      cardBtn.setAttribute("aria-pressed", String(activeRoles.has(r.id)));
      add(cardBtn, "strong", r.label);
      add(cardBtn, "small", PZ_ROLE_SUBS[r.id] || "");
      cardBtn.onclick = () => {
        const next = cardBtn.getAttribute("aria-pressed") !== "true";
        cardBtn.setAttribute("aria-pressed", String(next));
        const real = $("tpRoles").querySelector('[data-role="' + r.id + '"]');
        if (real) real.setAttribute("aria-pressed", String(next));
        persistAllProfileData();
        updatePersonalizeTimeline();
      };
    });
  } else if (step.id === "skills") {
    const currentSkills = authApi.parseSkills($("tpSkills").value);
    const stat = add(body, "div", "", "pz-mini-stat pz-stagger");
    stat.style.setProperty("--i", "0");
    add(stat, "span", "Tap chips or type your own");
    add(stat, "span", currentSkills.length + " / 8 selected");

    focusTarget = pzBigField(body, "Your tech stack", "tpSkills", {
      placeholder: "Python, React, PyTorch, Figma",
      idx: 1,
    });

    const tray = add(body, "div", "", "pz-chip-tray pz-stagger");
    tray.style.setProperty("--i", "2");
    const currentLower = new Set(currentSkills.map((s) => s.toLowerCase()));
    for (const sk of PZ_QUICK_SKILLS) {
      const on = currentLower.has(sk.toLowerCase());
      const chip = add(
        tray,
        "button",
        (on ? "✓ " : "+ ") + sk,
        "pz-chip" + (on ? " active" : ""),
      );
      chip.type = "button";
      chip.onclick = () => {
        const list = authApi.parseSkills($("tpSkills").value);
        const idx = list.findIndex((x) => x.toLowerCase() === sk.toLowerCase());
        if (idx >= 0) list.splice(idx, 1);
        else if (list.length < 8) list.push(sk);
        $("tpSkills").value = list.join(", ");
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }
  } else if (step.id === "goal") {
    const goalGrid = add(body, "div", "", "pz-role-grid three-col");
    const activeGoalBtn = $("tpGoal").querySelector('[aria-pressed="true"]');
    const activeGoal = activeGoalBtn ? activeGoalBtn.dataset.goal : "";
    authApi.GOALS.forEach((g, i) => {
      const cardBtn = add(goalGrid, "button", "", "pz-float-card pz-stagger");
      cardBtn.type = "button";
      cardBtn.style.setProperty("--i", String(i));
      cardBtn.setAttribute("aria-pressed", String(activeGoal === g.id));
      add(cardBtn, "strong", g.label);
      add(cardBtn, "small", PZ_GOAL_SUBS[g.id] || "");
      cardBtn.onclick = () => {
        const was = cardBtn.getAttribute("aria-pressed") === "true";
        for (const other of goalGrid.children) other.setAttribute("aria-pressed", "false");
        for (const real of $("tpGoal").children) real.setAttribute("aria-pressed", "false");
        if (!was) {
          cardBtn.setAttribute("aria-pressed", "true");
          const target = $("tpGoal").querySelector('[data-goal="' + g.id + '"]');
          if (target) target.setAttribute("aria-pressed", "true");
        }
        persistAllProfileData();
        updatePersonalizeTimeline();
      };
    });

    const lvWrap = add(body, "div", "", "pz-stagger");
    lvWrap.style.setProperty("--i", "3");
    add(lvWrap, "small", "Your experience level");
    const lvTray = add(lvWrap, "div", "", "pz-chip-tray");
    lvTray.style.marginTop = "8px";
    for (const [id, label] of [
      ["beginner", "Beginner"],
      ["intermediate", "Intermediate"],
      ["advanced", "Advanced"],
    ]) {
      const on = $("prefLevel").value === id;
      const chip = add(lvTray, "button", label, "pz-chip" + (on ? " active" : ""));
      chip.type = "button";
      chip.onclick = () => {
        $("prefLevel").value = on ? "" : id;
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }
  } else if (step.id === "wins") {
    const durWrap = add(body, "div", "", "pz-stagger");
    durWrap.style.setProperty("--i", "0");
    add(durWrap, "small", "How long have you been doing hackathons?");
    const durTray = add(durWrap, "div", "", "pz-chip-tray");
    durTray.style.marginTop = "8px";
    for (const item of authApi.EXPERIENCE_YEARS) {
      const on = $("tpExpYears").value === item.id;
      const chip = add(durTray, "button", item.label, "pz-chip" + (on ? " active" : ""));
      chip.type = "button";
      chip.onclick = () => {
        $("tpExpYears").value = on ? "" : item.id;
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }

    const pair = add(body, "div", "", "pz-pair");
    pzBigField(pair, "Hackathons attended", "tpAttended", {
      type: "number",
      placeholder: "0",
      idx: 1,
    });
    pzBigField(pair, "Hackathon wins", "tpWinsCount", {
      type: "number",
      placeholder: "0",
      idx: 2,
    });
    pzBigField(body, "Hackathons you've won (comma separated)", "tpWonHackathons", {
      placeholder: "Hack the North, UofTHacks, DeltaHacks",
      idx: 3,
    });
  } else if (step.id === "accounts") {
    const grid = add(body, "div", "", "pz-connect-grid");

    // GitHub
    const ghHandlePz = authApi.normalizeHandle($("tpGithubSyncInput")?.value || $("kitGithub").value);
    const ghCard = add(
      grid,
      "div",
      "",
      "pz-connect-card pz-stagger" + (ghHandlePz ? " connected" : ""),
    );
    ghCard.style.setProperty("--i", "0");
    const ghHead = add(ghCard, "div", "", "pz-connect-head");
    add(ghHead, "strong", "GitHub · live repos & languages");
    add(
      ghHead,
      "span",
      ghHandlePz && editingGithubRepos.length
        ? "@" + ghHandlePz + " · " + editingGithubRepos.length + " repos ✓"
        : ghHandlePz
          ? "@" + ghHandlePz
          : "Optional",
      ghHandlePz ? "tag high" : "tag low",
    );
    const ghRow = add(ghCard, "div", "", "pz-connect-row");
    const ghIn = add(ghRow, "input");
    ghIn.placeholder = "https://github.com/your-username";
    ghIn.value = $("tpGithubSyncInput")?.value || $("kitGithub").value;
    ghIn.oninput = () => {
      $("kitGithub").value = ghIn.value.trim();
      if ($("tpGithubSyncInput")) $("tpGithubSyncInput").value = ghIn.value.trim();
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
    const ghSyncBtn = add(ghRow, "button", "Sync GitHub", "filter");
    ghSyncBtn.type = "button";
    ghSyncBtn.onclick = async () => {
      ghSyncBtn.textContent = "Syncing…";
      ghSyncBtn.disabled = true;
      await syncGithubAccount(ghIn.value.trim());
      persistAllProfileData();
      renderPersonalizeStep();
    };
    if (!$("githubSyncStatus").hidden && $("githubSyncStatus").textContent) {
      add(ghCard, "small", $("githubSyncStatus").textContent);
    }
    if (editingGithubLanguages.length) {
      const lTags = add(ghCard, "div", "", "tags");
      for (const l of editingGithubLanguages.slice(0, 5)) {
        const pill = add(lTags, "span", "", "tag low");
        const dot = add(pill, "span", "", "gh-lang-dot");
        dot.style.background = ghLangColor(l.name);
        pill.append(l.name + " " + l.pct + "%");
      }
    }

    // Devpost
    const dpHandle = authApi.normalizeHandle($("tpDevpost").value);
    const dpCard = add(
      grid,
      "div",
      "",
      "pz-connect-card pz-stagger" + (dpHandle ? " connected" : ""),
    );
    dpCard.style.setProperty("--i", "1");
    const dpHead = add(dpCard, "div", "", "pz-connect-head");
    add(dpHead, "strong", "Devpost · achievements & projects");
    add(
      dpHead,
      "span",
      dpHandle ? "@" + dpHandle + " ✓" : "Optional",
      dpHandle ? "tag high" : "tag low",
    );
    const dpRow = add(dpCard, "div", "", "pz-connect-row");
    const dpIn = add(dpRow, "input");
    dpIn.placeholder = "https://devpost.com/your-handle";
    dpIn.value = $("tpDevpost").value;
    dpIn.oninput = () => {
      $("tpDevpost").value = dpIn.value.trim();
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
    const syncBtn = add(dpRow, "button", "Sync", "filter");
    syncBtn.type = "button";
    syncBtn.onclick = async () => {
      $("tpDevpost").value = dpIn.value.trim();
      await $("devpostSyncBtn").onclick();
      persistAllProfileData();
      renderPersonalizeStep();
    };
    const demoBtn = add(dpRow, "button", "Sample showcase", "quiet");
    demoBtn.type = "button";
    demoBtn.onclick = () => {
      $("tpDevpost").value = dpIn.value.trim();
      $("devpostDemoBtn").onclick();
      persistAllProfileData();
      renderPersonalizeStep();
    };
    if (!$("devpostSyncStatus").hidden && $("devpostSyncStatus").textContent) {
      add(dpCard, "small", $("devpostSyncStatus").textContent);
    }
    if (editingProjects.length) {
      const pTags = add(dpCard, "div", "", "tags");
      for (const p of editingProjects.slice(0, 4)) {
        add(pTags, "span", (p.prize ? "🏆 " : "") + p.title, "project-prize");
      }
    }

    // LinkedIn
    const liCard = add(
      grid,
      "div",
      "",
      "pz-connect-card pz-stagger" + ($("kitLinkedin").value ? " connected" : ""),
    );
    liCard.style.setProperty("--i", "2");
    const liHead = add(liCard, "div", "", "pz-connect-head");
    add(liHead, "strong", "LinkedIn");
    add(
      liHead,
      "span",
      $("kitLinkedin").value ? "Connected ✓" : "Optional",
      $("kitLinkedin").value ? "tag high" : "tag low",
    );
    const liRow = add(liCard, "div", "", "pz-connect-row");
    const liIn = add(liRow, "input");
    liIn.placeholder = "https://linkedin.com/in/your-handle";
    liIn.value = $("kitLinkedin").value;
    liIn.oninput = () => {
      $("kitLinkedin").value = liIn.value.trim();
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
  } else if (step.id === "contact") {
    const typeWrap = add(body, "div", "", "pz-stagger");
    typeWrap.style.setProperty("--i", "0");
    add(typeWrap, "small", "Preferred contact (hidden until both teammates accept)");
    const typeTray = add(typeWrap, "div", "", "pz-chip-tray");
    typeTray.style.marginTop = "8px";
    for (const ct of authApi.CONTACT_TYPES) {
      const on = $("tpContactType").value === ct.id;
      const chip = add(typeTray, "button", ct.label, "pz-chip" + (on ? " active" : ""));
      chip.type = "button";
      chip.onclick = () => {
        $("tpContactType").value = ct.id;
        syncContactPlaceholder();
        persistAllProfileData();
        renderPersonalizeStep();
      };
    }

    const activeCt = authApi.CONTACT_TYPES.find((c) => c.id === $("tpContactType").value);
    focusTarget = pzBigField(body, (activeCt?.label || "Contact") + " handle", "tpContactValue", {
      placeholder: activeCt?.placeholder || "username",
      idx: 1,
    });

    const openAnyLabel = add(body, "label", "", "tick auth-open-any pz-stagger");
    openAnyLabel.style.setProperty("--i", "2");
    const chk = add(openAnyLabel, "input");
    chk.type = "checkbox";
    chk.checked = $("tpOpenAny").checked;
    chk.onchange = () => {
      $("tpOpenAny").checked = chk.checked;
      persistAllProfileData();
      updatePersonalizeTimeline();
    };
    openAnyLabel.append(" Open to any event (match with people free on similar dates)");

    // Optional minimalist expandable drawer for application quickfill & event preferences
    const drawer = add(body, "details", "", "pz-optional-drawer pz-stagger");
    drawer.style.setProperty("--i", "3");
    add(drawer, "summary", "Optional · Event preferences & application quickfill kit");
    const inner = add(drawer, "div", "", "pz-optional-body");
    pzBigField(inner, "Topics & interests", "prefInterests", {
      placeholder: "AI, health, fintech, robotics",
      advanceOnEnter: false,
    });
    const prefPair = add(inner, "div", "", "pz-pair");
    pzBigField(prefPair, "Format", "prefMode", {
      options: [
        ["", "Any format"],
        ["In person", "In person"],
        ["Hybrid", "Hybrid"],
        ["Online", "Online"],
      ],
    });
    pzBigField(prefPair, "Travel distance", "prefTravel", {
      options: [
        ["", "Not set"],
        ["city", "My city"],
        ["country", "My country"],
        ["anywhere", "Anywhere"],
      ],
    });
    const kitPair = add(inner, "div", "", "pz-pair");
    pzBigField(kitPair, "Application email", "kitEmail", {
      type: "email",
      placeholder: "you@university.edu",
      advanceOnEnter: false,
    });
    pzBigField(kitPair, "Résumé link (stays local)", "kitResume", {
      type: "url",
      placeholder: "https://drive.google.com/…",
      advanceOnEnter: false,
    });
    pzBigField(inner, "Why I want to attend (stays in this browser)", "kitAbout", {
      rows: 2,
      placeholder: "Short blurb for hackathon quickfill…",
    });
    pzBigField(inner, "A project I'm proud of (stays in this browser)", "kitProject", {
      rows: 2,
      placeholder: "What you built and your part…",
    });
  }

  updatePersonalizeTimeline();
  showTimelineBar();
  if (focusTarget && !compact.matches) {
    setTimeout(() => focusTarget.focus({ preventScroll: true }), 40);
  }
}

function goPersonalizeStep(nextIdx) {
  const clamped = Math.max(0, Math.min(PZ_STEPS.length - 1, nextIdx));
  pzDirection = clamped < pzStep ? "prev" : "next";
  pzStep = clamped;
  savePersonalizeStep(pzStep);
  renderPersonalizeStep();
}

function openPersonalizationMode(startIdx = null) {
  populateProfileForm();
  pzDirection = "next";
  pzStep = startIdx !== null ? startIdx : readSavedPersonalizeStep();
  savePersonalizeStep(pzStep);
  $("personalizeOverlay").hidden = false;
  document.body.classList.add("pz-open");
  renderPersonalizeStep();
  showTimelineBar();
}

function exitPersonalizationMode({ resetProgress = false } = {}) {
  persistAllProfileData();
  if (resetProgress) savePersonalizeStep(0);
  else savePersonalizeStep(pzStep);
  clearTimeout(pzIdleTimer);
  $("personalizeOverlay").hidden = true;
  document.body.classList.remove("pz-open");
  syncPersonalizeLaunchLabel();
  if (tab === "teamsTab") drawTeamsContent();
  else if (tab === "profileTab") {
    populateProfileForm();
    $("profileSavedNote").textContent = "Progress autosaved — resume anytime.";
  }
  render();
}

if ($("personalizeOverlay")) {
  syncPersonalizeLaunchLabel();
  $("enterPersonalizeBtn").onclick = () => openPersonalizationMode();
  $("pzExitBtn").onclick = () => exitPersonalizationMode();
  $("pzPrevBtn").onclick = () => goPersonalizeStep(pzStep - 1);
  $("pzNextBtn").onclick = () => {
    if (pzStep >= PZ_STEPS.length - 1) exitPersonalizationMode({ resetProgress: true });
    else goPersonalizeStep(pzStep + 1);
  };
  document.addEventListener(
    "mousemove",
    () => {
      if (!$("personalizeOverlay").hidden) showTimelineBar();
    },
    { passive: true },
  );
  $("personalizeOverlay").addEventListener("pointermove", showTimelineBar, {
    passive: true,
  });
  $("personalizeOverlay").addEventListener("touchstart", showTimelineBar, {
    passive: true,
  });
  $("pzTimeline").addEventListener("mouseenter", () => {
    pzTimelineHovered = true;
    clearTimeout(pzIdleTimer);
    $("pzTimeline").classList.remove("idle-hidden");
  });
  $("pzTimeline").addEventListener("mouseleave", () => {
    pzTimelineHovered = false;
    showTimelineBar();
  });
  $("pzTimeline").addEventListener("focusin", () => {
    pzTimelineHovered = true;
    clearTimeout(pzIdleTimer);
    $("pzTimeline").classList.remove("idle-hidden");
  });
  $("pzTimeline").addEventListener("focusout", () => {
    pzTimelineHovered = false;
    showTimelineBar();
  });
  document.addEventListener("keydown", (ev) => {
    if ($("personalizeOverlay").hidden) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      exitPersonalizationMode();
    }
  });
}

// Hosted Organizer Application Page (1-Click Hacker Quickfill + Organizer Portal)
let applyEventId = "";
let applyMode = "hacker";
let orgEditingQuestions = [];

function openApplyForEvent(eventId, mode = "hacker") {
  applyEventId = eventId || "";
  applyMode = mode === "organizer" ? "organizer" : "hacker";
  if ($("mobile").open) $("mobile").close();
  navigate("applyTab");
}

function setApplyMode(which) {
  applyMode = which === "organizer" ? "organizer" : "hacker";
  $("applyModeHacker").setAttribute("aria-selected", String(applyMode === "hacker"));
  $("applyModeOrganizer").setAttribute("aria-selected", String(applyMode === "organizer"));
  $("applyHackerView").hidden = applyMode !== "hacker";
  $("applyOrganizerView").hidden = applyMode !== "organizer";
  drawApplyContent();
}

function drawApplyEventSelect() {
  const select = $("applyEventSelect");
  if (!select) return;
  const upcoming = items.filter((e) => !isPast(e));
  const prioritized = [
    ...upcoming.filter((e) => saved.has(e.id)),
    ...upcoming.filter((e) => !saved.has(e.id)),
  ].slice(0, 80);
  select.replaceChildren();
  for (const e of prioritized) {
    select.append(
      new Option(
        (saved.has(e.id) ? "★ " : "") +
          e.title +
          " · " +
          (e.city === "Online" ? "Online" : e.city),
        e.id,
      ),
    );
  }
  if (!applyEventId || ![...select.options].some((o) => o.value === applyEventId)) {
    applyEventId = select.options[0]?.value || "";
  }
  select.value = applyEventId;
}

function quickfillHostedForm() {
  const me = viewerProfile();
  const state = teamsStore.load();
  $("haName").value = kit.kitName || me.name || "";
  $("haEmail").value = kit.kitEmail || currentSession()?.user?.email || "";
  $("haSchool").value = kit.kitSchool || me.school || "";
  $("haProgram").value = kit.kitProgram || me.program || "";
  $("haYear").value = kit.kitYear || me.yearOfEducation || "";
  $("haGithub").value = kit.kitGithub || me.github || "";
  $("haDevpost").value = me.devpost || "";
  $("haLinkedin").value = kit.kitLinkedin || me.linkedin || "";
  $("haResume").value = kit.kitResume || "";
  $("haWhy").value = kit.kitAbout || "";
  $("haProject").value = kit.kitProject || "";

  const myTeam = state.teams.find(
    (t) =>
      (t.eventId === applyEventId || t.eventId === "open_any") &&
      (t.members || []).some((m) => m.id === me.id),
  );
  if (myTeam) {
    $("haTeamName").value = myTeam.name;
    $("haTeammates").value = (myTeam.members || []).map((m) => m.name).join(", ");
  }
  $("haSubmitNote").textContent = "⚡ Quickfilled from your Haktwo profile & team.";
}

function drawApplyHackerView(ev, appCfg, state) {
  const banner = $("applyEventBanner");
  const receipt = $("applyReceiptBanner");
  const customWrap = $("haCustomFields");
  if (!banner || !receipt || !customWrap) return;

  banner.replaceChildren();
  const left = add(banner, "div");
  add(left, "h2", ev ? ev.title : "Hosted Application");
  if (ev) {
    add(
      left,
      "p",
      range(ev) + " · " + (ev.city === "Online" ? "Online" : place(ev)) + " · " + ev.mode,
      "hacker-meta",
    );
  }
  if (appCfg.welcomeNote) add(left, "p", appCfg.welcomeNote, "auth-sub");
  const badges = add(banner, "div", "", "tags");
  add(badges, "span", "Hosted on Haktwo", "tag high");
  add(badges, "span", "Max team: " + appCfg.teamSizeLimit, "tag");
  if (appCfg.requireResume) add(badges, "span", "Résumé required", "tag");

  $("haTeamLimitNote").textContent = "Up to " + appCfg.teamSizeLimit + " members";
  $("haResume").required = Boolean(appCfg.requireResume);

  // Show submission receipt if already applied
  const me = viewerProfile();
  const existing = state.submissions.find(
    (s) => s.eventId === applyEventId && s.applicantId === me.id,
  );
  receipt.hidden = !existing;
  receipt.replaceChildren();
  if (existing) {
    const top = add(receipt, "div", "", "accuracy-top");
    add(
      top,
      "strong",
      existing.status === "accepted"
        ? "✓ Organizer confirmed: You're accepted to " + (ev?.title || "this hackathon") + "!"
        : "Application submitted · Status: " + existing.status,
    );
    add(
      top,
      "span",
      existing.status === "accepted" ? "Accepted ✓" : existing.status,
      existing.status === "accepted" ? "tag high" : "tag",
    );
    add(
      receipt,
      "p",
      "Submitted as " +
        existing.name +
        (existing.teamName ? " with team " + existing.teamName : " (solo)") +
        ". You can update and resubmit below anytime, or preview acceptance in the Organizer Portal tab.",
      "auth-sub",
    );
  }

  // Render dynamic organizer custom questions
  customWrap.replaceChildren();
  $("haCustomSection").hidden = !(appCfg.customQuestions || []).length;
  for (const q of appCfg.customQuestions || []) {
    const lbl = add(customWrap, "label", q.label, "wide");
    const input = add(lbl, "input");
    input.dataset.qid = q.id;
    input.placeholder = q.placeholder || "";
    input.required = Boolean(q.required);
    if (existing?.customAnswers?.[q.id]) input.value = existing.customAnswers[q.id];
  }

  if (!$("haName").value) quickfillHostedForm();
}

function drawOrgQuestionsEditor() {
  const list = $("orgQuestionsList");
  if (!list) return;
  list.replaceChildren();
  if (!orgEditingQuestions.length) {
    add(list, "p", "No custom questions yet. Add one below.", "auth-sub");
    return;
  }
  for (const q of orgEditingQuestions) {
    const row = add(list, "div", "", "friend-row");
    add(row, "span", q.label);
    const rm = add(row, "button", "Remove", "link");
    rm.type = "button";
    rm.onclick = () => {
      orgEditingQuestions = orgEditingQuestions.filter((x) => x.id !== q.id);
      drawOrgQuestionsEditor();
    };
  }
}

function drawApplyOrganizerView(ev, appCfg, state) {
  $("orgWelcome").value = appCfg.welcomeNote || "";
  $("orgTeamLimit").value = String(appCfg.teamSizeLimit || 4);
  $("orgRequireResume").checked = Boolean(appCfg.requireResume);
  orgEditingQuestions = (appCfg.customQuestions || []).map((q) => ({ ...q }));
  drawOrgQuestionsEditor();

  const list = $("orgApplicantsList");
  if (!list) return;
  const realSubs = state.submissions.filter((s) => s.eventId === applyEventId);
  const sampleSubs = teamsApi
    .sampleSubmissionsForEvent(applyEventId)
    .filter((ss) => !realSubs.some((rs) => rs.applicantId === ss.applicantId));
  const allSubs = [...realSubs, ...sampleSubs];

  $("orgApplicantsHeading").textContent =
    "Applicants (" + allSubs.length + ") · " + (ev?.title || "");

  list.replaceChildren();
  for (const sub of allSubs) {
    const isReal = realSubs.some((r) => r.id === sub.id);
    const card = add(list, "article", "", "applicant-card");
    const head = add(card, "div", "", "hacker-head");
    const left = add(head, "div");
    add(left, "strong", sub.name);
    add(
      left,
      "div",
      [sub.school, [sub.program, sub.yearOfEducation].filter(Boolean).join(" · ")].filter(Boolean).join(" — "),
      "hacker-meta",
    );
    add(
      head,
      "span",
      sub.status === "accepted" ? "Accepted ✓" : sub.status,
      sub.status === "accepted" ? "tag high" : "tag",
    );

    const tags = add(card, "div", "", "tags");
    if (sub.teamName) add(tags, "span", "Team: " + sub.teamName, "tag");
    if (sub.winsCount) add(tags, "span", "🏆 " + sub.winsCount + " wins", "project-prize");
    for (const s of (sub.skills || []).slice(0, 5)) add(tags, "span", s, "tag low");

    const answers = Object.values(sub.customAnswers || {}).filter(Boolean);
    if (answers.length) {
      add(card, "small", "Answers: " + answers.join(" · "));
    }

    const acts = add(card, "div", "", "card-actions");
    const acceptBtn = add(
      acts,
      "button",
      sub.status === "accepted" ? "Confirmed Accepted ✓" : "Accept & Confirm ✓",
      sub.status === "accepted" ? "filter" : "cta",
    );
    acceptBtn.type = "button";
    acceptBtn.disabled = sub.status === "accepted";
    acceptBtn.onclick = () => {
      if (!isReal) {
        teamsStore.submitHostedApplication(sub);
        const latest = teamsStore.load().submissions.find((x) => x.applicantId === sub.applicantId && x.eventId === applyEventId);
        if (latest) {
          teamsStore.reviewSubmission(latest.id, "accepted");
          authClient?.syncReviewSubmission?.(latest.id, "accepted").catch(() => {});
        }
      } else {
        teamsStore.reviewSubmission(sub.id, "accepted");
        authClient?.syncReviewSubmission?.(sub.id, "accepted").catch(() => {});
      }
      drawApplyContent();
      drawTeamsContent();
    };
    const waitBtn = add(acts, "button", "Waitlist", "filter");
    waitBtn.type = "button";
    waitBtn.onclick = () => {
      if (isReal) {
        teamsStore.reviewSubmission(sub.id, "waitlisted");
        authClient?.syncReviewSubmission?.(sub.id, "waitlisted").catch(() => {});
      }
      drawApplyContent();
    };
  }
}

function drawApplyContent() {
  if (!teamsStore || !applyEventId) return;
  const state = teamsStore.load();
  const ev = byId.get(applyEventId) || null;
  const appCfg = teamsStore.getHostedApp(applyEventId, ev);
  drawApplyHackerView(ev, appCfg, state);
  drawApplyOrganizerView(ev, appCfg, state);
}

function drawApplyPage() {
  if (!teamsStore) return;
  drawApplyEventSelect();
  setApplyMode(applyMode);
}

if (teamsApi && $("applyPage")) {
  $("applyEventSelect").onchange = () => {
    applyEventId = $("applyEventSelect").value;
    $("haSubmitNote").textContent = "";
    drawApplyContent();
  };
  $("applyModeHacker").onclick = () => setApplyMode("hacker");
  $("applyModeOrganizer").onclick = () => setApplyMode("organizer");
  $("quickfillNowBtn").onclick = quickfillHostedForm;
  $("applyCopyLinkBtn").onclick = () => {
    const url = location.origin + "/#apply=" + encodeURIComponent(applyEventId);
    navigator.clipboard?.writeText(url).catch(() => {});
    $("applyCopyLinkBtn").textContent = "Link copied ✓";
    setTimeout(() => ($("applyCopyLinkBtn").textContent = "Copy link"), 1500);
  };
  $("hostedApplyForm").onsubmit = (ev) => {
    ev.preventDefault();
    const me = viewerProfile();
    const customAnswers = {};
    for (const input of $("haCustomFields").querySelectorAll("input[data-qid]")) {
      customAnswers[input.dataset.qid] = input.value.trim();
    }
    const teammates = $("haTeammates")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      eventId: applyEventId,
      applicantId: me.id,
      name: $("haName").value,
      email: $("haEmail").value,
      school: $("haSchool").value,
      program: $("haProgram").value,
      yearOfEducation: $("haYear").value,
      github: $("haGithub").value,
      devpost: $("haDevpost").value,
      linkedin: $("haLinkedin").value,
      resume: $("haResume").value,
      whyAttend: $("haWhy").value,
      proudProject: $("haProject").value,
      teamName: $("haTeamName").value,
      teammates,
      winsCount: me.winsCount,
      skills: me.skills,
      customAnswers,
    };
    teamsStore.submitHostedApplication(payload);
    authClient?.syncSubmission?.(payload).catch(() => {});
    authClient?.syncEventStatus?.(applyEventId, "applied").catch(() => {});
    marks[applyEventId] = "applied";
    store(markKey, marks);
    $("haSubmitNote").textContent = "Application submitted! Marked Applied on Haktwo.";
    drawApplyContent();
  };
  $("orgAddQuestionBtn").onclick = () => {
    const txt = $("orgNewQuestionInput").value.trim();
    if (!txt) return;
    orgEditingQuestions.push({
      id: "q_" + Date.now().toString(36),
      label: txt,
      placeholder: "",
      required: false,
    });
    $("orgNewQuestionInput").value = "";
    drawOrgQuestionsEditor();
  };
  $("orgConfigForm").onsubmit = (ev) => {
    ev.preventDefault();
    const cfg = {
      welcomeNote: $("orgWelcome").value,
      teamSizeLimit: $("orgTeamLimit").value,
      requireResume: $("orgRequireResume").checked,
      customQuestions: orgEditingQuestions,
    };
    teamsStore.saveHostedApp(applyEventId, cfg);
    authClient?.syncHostedApp?.(applyEventId, cfg).catch(() => {});
    $("orgSaveNote").textContent = "Hosted application saved ✓";
    drawApplyContent();
  };
}

Promise.all([
  ...["/events", "/features", "/archive"].map(json),
  json("/auth-config").catch(() => ({ mode: "local" })),
])
  .then(async ([data, features, archive, authCfg]) => {
    if (authApi) {
      authClient = authApi.createClient({ config: authCfg });
      if (location.hash && location.hash.includes("access_token=")) {
        try {
          const session = await authClient.handleOAuthCallback(location.hash);
          history.replaceState(null, "", location.pathname + location.search);
          if (session && !currentTeamProfile()) {
            setTimeout(() => navigate("profileTab"), 50);
          }
        } catch {
          // Ignore malformed callback hash.
        }
      }
      drawAccountButton();
      refreshRemoteSupabaseData();
    }
    $("projects").hidden = !features.search;
    feed = archive;
    feedByHost = new Map(
      feed.rows
        .filter((r) => r.host)
        .reverse()
        .map((r) => [r.host, r]),
    );
    setItems(data);
    readStorage();
    $("search").oninput = refilter;
    for (const name of [
      "region",
      "mode",
      "topic",
      "provider",
      "past",
      "sort",
      "country",
    ])
      $(name).onchange = refilter;
    $("level").onchange = refilter;
    // ROI is personal, so choosing one without a profile asks for it first.
    $("roi").onchange = () => {
      refilter();
      if ($("roi").value && !ranked()) openProfile($("roi"), "prefInterests");
    };
    for (const btn of $("application").children)
      btn.onclick = () => {
        wanted = btn.dataset.value;
        refilter();
      };
    $("pin").onchange = () => {
      priority = $("pin").value;
      savePlan();
      render();
    };
    $("gap").onchange = () => {
      savePlan();
      render();
    };
    $("clear").onclick = reset;
    $("mobile").onclick = (ev) => {
      if (ev.target === $("mobile")) $("mobile").close();
    };
    $("mobile").onclose = () => {
      for (const b of document.querySelectorAll("#list .pick"))
        b.setAttribute(
          "aria-expanded",
          String(
            !compact.matches && b.parentElement.classList.contains("selected"),
          ),
        );
    };
    compact.onchange = () => {
      if (!compact.matches) $("mobile").close();
      render();
    };
    document.addEventListener("keydown", (ev) => {
      if (
        ev.key !== "/" ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey ||
        $("catalog").hidden ||
        document.querySelector("dialog[open]") ||
        ev.target.matches("input,select,textarea")
      )
        return;
      ev.preventDefault();
      $("search").focus();
    });
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("storage", (ev) => {
      if (ev.key === null || ev.key.startsWith("haktwo.")) {
        readStorage();
        render();
      }
    });
    reset();
    if (location.hash.startsWith("#apply=")) {
      const targetId = decodeURIComponent(location.hash.slice(7));
      if (byId.has(targetId)) openApplyForEvent(targetId);
    }
  })
  .catch(() => {
    $("result").textContent =
      "Catalog unavailable. Restart the local app and reload.";
  });
