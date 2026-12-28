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
// One place for everything about you. It opens over the page so the event panel
// and Apply next can reach it too.
let opener;
function openProfile(from, first) {
  opener = { button: from, near: from.closest("#applyKit, #detail") };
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
  $("profile").showModal();
  $("forYou").setAttribute("aria-expanded", true);
  $(first).focus({ preventScroll: true });
  if (first in kitFields)
    $(first).closest(".ask").previousElementSibling.scrollIntoView();
  else $("profile").scrollTop = 0;
}
function applyPrefs(next) {
  const changed = JSON.stringify(next) !== JSON.stringify(prefs);
  $("profile").close();
  if (!matcher || !changed) return;
  prefs = next;
  if (!matcher.save(prefs))
    storageWarning = "Changes are kept for this tab only.";
  showPrefs();
  $("sort").value = defaultSort();
  if (!opener.near) chosen = null;
  refilter();
}
// The list and panel redraw on save, so find the control again by its place.
function refocus() {
  // This runs just after closing. Leave focus alone if it already moved on.
  if (![document.body, opener.button].includes(document.activeElement)) return;
  const place = $("mobile").open ? $("sheet") : opener.near;
  const at = opener.button.isConnected
    ? opener.button
    : place?.querySelector(".kitEdit") || $("forYou");
  at?.focus({ preventScroll: true });
}

// Answers a student types into every application form. They are copied by hand,
// one at a time, and never leave this browser.
const kitKey = "haktwo.kit.v1";
const kitFields = {
  kitName: "Name",
  kitEmail: "Email",
  kitSchool: "School",
  kitProgram: "Program",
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
  tab = to;
  for (const btn of document.querySelectorAll("nav button"))
    btn.setAttribute("aria-pressed", String(btn.id === tab));
  $("catalog").hidden = tab === "projects" || tab === "archive";
  $("research").hidden = tab !== "projects";
  $("sources").hidden = tab !== "archive";
  $("note").textContent =
    tab === "projects"
      ? "Local archive · Devpost links open externally"
      : "Confirm dates with organizers";
  if (tab === "projects") {
    searchProjects();
    $("idea").focus({ preventScroll: true });
  } else if (tab === "archive") drawSources();
  else {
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
$("prefs").onsubmit = (event) => {
  event.preventDefault();
  saveKit();
  applyPrefs(
    Object.fromEntries(
      Object.entries(prefFields).map(([id, key]) => [key, $(id).value.trim()]),
    ),
  );
};
// Details save as you type, so Escape never loses a written answer.
$("prefs").oninput = (event) => {
  if (event.target.id in kitFields) saveKit();
};
$("prefClear").onclick = () =>
  applyPrefs(
    Object.fromEntries(Object.values(prefFields).map((key) => [key, ""])),
  );
$("kitClear").onclick = () => {
  if (!armed) return armClear(true);
  for (const id of Object.keys(kitFields)) $(id).value = "";
  saveKit();
  armClear(false);
  $("kitName").focus();
};
$("kitClear").onblur = () => armClear(false);
$("profile").onclose = () => {
  if ($("roi").value && !ranked()) {
    $("roi").value = "";
    refilter();
  }
  $("forYou").setAttribute("aria-expanded", false);
  refocus();
};
// An end date before the start would match nothing.
$("prefFrom").onchange = () => ($("prefUntil").min = $("prefFrom").value);
$("moreBtn").onclick = () => {
  const next = $("list").children.length;
  more();
  $("list").children[next]?.querySelector(".pick").focus();
};
const tabs = new ResizeObserver(slideTab);
for (const el of document.querySelectorAll("nav,nav button")) tabs.observe(el);

Promise.all(["/events", "/features", "/archive"].map(json))
  .then(([data, features, archive]) => {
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
  })
  .catch(() => {
    $("result").textContent =
      "Catalog unavailable. Restart the local app and reload.";
  });
