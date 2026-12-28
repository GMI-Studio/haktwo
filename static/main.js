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
let items = [],
  saved = new Set(),
  marks = {},
  view = false,
  chosen,
  week = "",
  wanted = "",
  priority = "",
  storageWarning = "",
  applyFocus = -1;

// Browser storage. Ids missing from this catalog are kept for later.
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
  const ids = load(savedKey, []);
  saved = new Set(Array.isArray(ids) ? ids : []);
  const plan = load(planKey, {});
  priority = saved.has(plan?.pin) ? plan.pin : "";
  const hours = String(plan?.hours);
  $("gap").value = Array.from($("gap").options).some((o) => o.value === hours)
    ? hours
    : "0";
  const stored = load(markKey, {});
  marks =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? stored
      : {};
}
const savePlan = () =>
  store(planKey, { pin: priority, hours: $("gap").value });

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
  if (view) setItems(items);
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
const now = () => Date.parse(applicationOf(items[0] || {}).asOf) || Date.now();
const isPast = (e) => Date.parse(e.endUTC) <= now();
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
function summary(parent, e, a = applicationOf(e)) {
  const windows = e.cutoffs || [];
  let c = nextWindow(e, a);
  if (!c && a.state === "closed")
    c = [...windows].sort((x, y) => x.closes.localeCompare(y.closes)).at(-1);
  const el = status(parent, c, a.state);
  if (windows.length > 1) {
    el.append(" ");
    add(
      el,
      "span",
      (a.next && c ? c.label + " · " : "") + windows.length + " windows",
      "gap",
    );
  }
  return el;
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
const stale = (checked) => (now() - Date.parse(checked)) / D > 31;
const range = (e) =>
  date(e.start) + (e.end !== e.start ? " – " + date(e.end) : "");

function windowsList(el, e) {
  const section = add(el, "section", "", "windows");
  add(section, "h4", "Applications");
  const windows = e.cutoffs || [];
  if (!windows.length) {
    status(section, null, "unknown");
    add(section, "p", "Check the organizer’s site before planning on it.");
  }
  for (const c of windows) {
    const state = applicationOf(e).windows[c.id] || "unknown";
    const item = add(section, "div", "", "window");
    add(item, "strong", c.label);
    status(item, c, state, true);
    if (state !== "upcoming" && c.opens)
      add(item, "p", "Opens " + published(c, "opens", true));
    if (state === "upcoming" && c.closes)
      add(item, "p", "Closes " + published(c, "closes", true));
    if (state === "check" && missing(c, "closes") === "")
      add(item, "p", "Confirm the cutoff with the organizer.");
    const mine = localTime(c);
    if (mine) add(item, "p", mine);
    if (c.note) add(item, "p", c.note);
    const source = add(item, "p", "", "source");
    external(source, new URL(c.source).hostname + " ↗", c.source);
    source.append(
      " · checked " + c.checked + (stale(c.checked) ? " · recheck" : ""),
    );
  }
}

function detail(el, e) {
  el.replaceChildren();
  if (!e) return;
  const top = add(el, "div", "", "detailHead");
  add(top, "small", e.topic + " · " + e.mode);
  star(top, e);
  add(el, "h3", e.title);
  const when = add(el, "p", "", "attend");
  add(when, "span", "Hackathon ");
  add(when, "b", range(e) + ", " + e.end.slice(0, 4));
  const actions = add(el, "div", "", "actions");
  external(actions, "Organizer ↗", e.url).className = "cta";
  const download = add(actions, "a", "Add dates ↓", "control");
  download.href = ics([e.id]);
  download.download = "";
  if (exportable(e)) {
    const cutoffs = add(actions, "a", "Add deadlines ↓", "control");
    cutoffs.href = cutoffIcs([e.id]);
    cutoffs.download = "";
  }
  if (saved.has(e.id)) {
    const row = add(el, "div", "", "marks");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "My application");
    for (const [value, label] of [
      ["applied", "I applied"],
      ["skipped", "Skip hackathon"],
    ]) {
      const btn = add(row, "button", label, "control");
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
  windowsList(el, e);
  const dl = add(el, "dl");
  function field(label, text) {
    add(dl, "dt", label);
    return add(dl, "dd", text);
  }
  field("Location", [e.venue, e.city, e.region].filter(Boolean).join(", "));
  field("Eligibility", e.eligibility || "Check the organizer’s requirements.");
  const other = items.filter((x) => saved.has(x.id) && marks[x.id] !== "skipped" && overlap(x, e));
  if (other.length)
    field("Same weekend", other.map((x) => x.title).join(", ") + " (saved)");
  const prior = feed.rows.find((r) => matchedEvent(r)?.id === e.id);
  if (prior)
    external(
      field("Same site in source sheet", ""),
      prior.label + " ↗",
      feed.source + "&range=A" + prior.line + ":C" + prior.line,
    );
  add(
    el,
    "p",
    new URL(e.url).hostname +
      " · Checked " +
      e.checked +
      (stale(e.checked) ? " · Recheck dates" : "") +
      (e.rev ? " · Listing corrected" : ""),
    "stamp",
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

function drawWeeks(filtered) {
  const allWeeks = [
    ...new Set(
      filtered.flatMap((e) => {
        const keys = [];
        for (let m = monday(e.start); m <= e.end; m = plus(m, 7)) keys.push(m);
        return keys;
      }),
    ),
  ].sort();
  if (!allWeeks.includes(week)) week = "";
  const scroll = $("weeks").scrollLeft;
  $("weeks").replaceChildren();
  for (const m of ["", ...allWeeks]) {
    const total = m
      ? filtered.filter((e) => e.start <= plus(m, 6) && e.end >= m).length
      : filtered.length;
    const button = add($("weeks"), "button");
    add(
      button,
      "span",
      m
        ? date(m) +
            "–" +
            (m.slice(0, 7) === plus(m, 6).slice(0, 7)
              ? Number(plus(m, 6).slice(-2))
              : date(plus(m, 6)))
        : "Any week",
    );
    if (m && new Set(allWeeks.map((v) => v.slice(0, 4))).size > 1)
      add(button, "small", " " + m.slice(0, 4));
    if (m && total > 1) add(button, "small", " ×" + total);
    button.setAttribute(
      "aria-label",
      button.firstChild.textContent + ", " + count(total),
    );
    button.setAttribute("aria-pressed", m === week);
    button.onclick = () => {
      week = m;
      render();
      $("weeks").querySelector("[aria-pressed=true]").focus();
    };
  }
  $("weeks").scrollLeft = scroll;
}

function drawRow(e, firstYear) {
  const row = add(
    $("list"),
    "div",
    "",
    "row" + (chosen === e.id ? " selected" : ""),
  );
  row.dataset.id = e.id;
  const pick = add(row, "button", "", "pick");
  pick.setAttribute(
    "aria-expanded",
    String(chosen === e.id && !compact.matches),
  );
  const dt = add(pick, "span", "", "date");
  add(
    dt,
    "small",
    date(e.start, { month: "short" }) +
      (e.start.slice(0, 4) !== firstYear ? " " + e.start.slice(0, 4) : ""),
  );
  add(
    dt,
    "span",
    Number(e.start.slice(-2)) +
      (e.start === e.end
        ? ""
        : "–" +
          (e.start.slice(0, 7) === e.end.slice(0, 7)
            ? Number(e.end.slice(-2))
            : date(e.end))),
  );
  const mid = add(pick, "span", "", "name");
  add(mid, "strong", e.title);
  add(
    mid,
    "span",
    [e.city, e.mode === "In person" ? "" : e.mode, e.topic]
      .filter(Boolean)
      .join(" · "),
    "sub",
  );
  add(mid, "span", "", "planNote");
  const apply = add(pick, "span", "", "apply");
  summary(apply, e);
  if (saved.has(e.id) && marks[e.id])
    add(apply, "span", marks[e.id] === "applied" ? "Applied" : "Skipped", "gap");
  pick.onkeydown = (event) => {
    const byKey = {
      ArrowDown: row.nextElementSibling,
      ArrowUp: row.previousElementSibling,
      Home: $("list").firstElementChild,
      End: $("list").lastElementChild,
    };
    const target = byKey[event.key]?.querySelector?.(".pick");
    if (!target || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    target.focus();
    if (!compact.matches) target.click();
  };
  pick.onclick = () => select(e);
  star(row, e);
}

const shortlisted = () =>
  items.filter((e) => saved.has(e.id) && ($("past").checked || !isPast(e)));

function render() {
  $("savedCount").textContent = items.filter((e) => saved.has(e.id)).length;
  if (tab === "archive" || tab === "projects") return;
  const shortlist = shortlisted();
  $("headline").textContent = view ? "Saved" : "Hackathons";
  const clash = [];
  shortlist.forEach((a, i) => {
    for (const b of shortlist.slice(i + 1))
      if (marks[a.id] !== "skipped" && marks[b.id] !== "skipped" && overlap(a, b)) clash.push(a.title + " + " + b.title);
  });
  $("notice").textContent = [
    storageWarning,
    clash.length && !view
      ? "Saved weekends clash: " +
        clash.slice(0, 2).join(", ") +
        (clash.length > 2 ? " and " + (clash.length - 2) + " more" : "")
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const terms = fold($("search").value.trim()).split(/\s+/);
  const matched = items.filter(
    (e) =>
      (!view || saved.has(e.id)) &&
      ($("past").checked || !isPast(e)) &&
      (!$("region").value || e.city === $("region").value) &&
      (!$("mode").value || e.mode === $("mode").value) &&
      terms.every((term) =>
        fold([e.title, e.topic, e.city, e.region, e.venue, e.eligibility].join(" ")).includes(term)
      ),
  );
  for (const btn of $("application").children) {
    btn.dataset.count = btn.dataset.value
      ? matched.filter((e) => bucket(e) === btn.dataset.value).length
      : matched.length;
    btn.setAttribute("aria-pressed", btn.dataset.value === wanted);
  }
  const filtered = matched.filter((e) => !wanted || bucket(e) === wanted);
  drawWeeks(filtered);
  const shown = filtered.filter(
    (e) => !week || (e.start <= plus(week, 6) && e.end >= week),
  );
  const cutoff = (e) =>
    (possible(applicationOf(e).state) && nextWindow(e)?.closesFrom) || (bucket(e) === "closed" ? "9999" : "9998");
  if ($("sort").value === "cutoff")
    shown.sort((a, b) => cutoff(a).localeCompare(cutoff(b)));
  if ($("sort").value === "az")
    shown.sort((a, b) => a.title.localeCompare(b.title));
  if ($("sort").value === "checked")
    shown.sort((a, b) => b.checked.localeCompare(a.checked));
  $("result").textContent = view
    ? "Weekend plan · " + count(shown.length)
    : count(shown.length);
  $("filtersBtn").classList.toggle(
    "filtered",
    $("past").checked || $("sort").value !== "cutoff",
  );
  const inView = (e) => shown.includes(e);
  let selected = items.find((e) => e.id === chosen);
  if (!selected || !inView(selected)) {
    if ($("mobile").open) $("mobile").close();
    selected = shown[0];
    chosen = selected?.id;
  }
  $("list").replaceChildren();
  document.querySelector(".columns").hidden = !shown.length;
  if (!shown.length) {
    const empty = add(
      $("list"),
      "p",
      view && !shortlist.length
        ? "Nothing saved yet. Use the bookmark beside a hackathon."
        : "No hackathons match. ",
      "empty",
    );
    if (!view || shortlist.length) {
      const clear = add(empty, "button", "Reset filters", "control");
      clear.onclick = reset;
    }
  }
  for (const e of shown) drawRow(e, shown[0].start.slice(0, 4));
  detail($("detail"), selected);
  $("detail").hidden = !selected;
  if ($("mobile").open) detail($("sheet"), selected);
  const filteredPlan = view && shown.length !== shortlist.length;
  if (filteredPlan) $("result").textContent = "Filtered plan · " + count(shown.length);
  $("export").textContent = filteredPlan ? "All results ↓" : "All saved ↓";
  $("export").hidden = !view || !shown.length;
  $("export").href = ics(shown.map((e) => e.id));
  drawPlan(shown.filter((e) => marks[e.id] !== "skipped"));
}
function reset() {
  $("search").value = "";
  $("region").value = "";
  $("mode").value = "";
  $("sort").value = "cutoff";
  $("past").checked = false;
  wanted = "";
  week = "";
  chosen = null;
  render();
}
let feed = { rows: [] },
  tab = "browse",
  planVersion = 0,
  searchVersion = 0,
  page = 0,
  timer;
const matchedEvent = (r) =>
  items.find(
    (e) => r.host && new URL(e.url).hostname.replace(/^www\./, "") === r.host,
  );
const external = (parent, label, url) => {
  const a = add(parent, "a", label);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
};
function drawSources() {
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
  $("byline").textContent = feed.fetched
    ? "Nathan Yan and Adam Issa’s public sheet. Only dates checked with organizers appear in Explore."
    : "No sheet loaded. Run python3 app.py sync in the app folder, then reload.";
  $("history").replaceChildren();
  for (const r of rows) {
    const line = add($("history"), "div", "", "archiveRow");
    external(
      line,
      "@" + r.org,
      feed.source + "&range=A" + r.line + ":C" + r.line,
    );
    add(line, "span", r.label);
    const e = matchedEvent(r);
    if (e) {
      const btn = add(line, "button", e.title + " →");
      btn.onclick = () => {
        navigate("browse");
        $("search").value = e.title;
        $("past").checked = true;
        render();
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
    setItems(items);
    reset();
  }
}

function drawApply(shortlist, plan) {
  const list = $("apply");
  list.replaceChildren();
  const byId = new Map(shortlist.map((e) => [e.id, e]));
  const queue = (plan.applyOrder || []).filter(
    (id) => byId.has(id) && !marks[id],
  );
  for (const id of queue) {
    const e = byId.get(id),
      a = plan.applications?.[id] || applicationOf(e);
    const item = add(list, "li");
    const pick = add(item, "button", "", "applyPick");
    add(pick, "strong", e.title);
    summary(pick, e, a);
    pick.onclick = () => select(e);
    const actions = add(item, "span", "", "applyActions");
    external(actions, "Site ↗", e.url).className = "control";
    for (const [value, label] of [
      ["applied", "Applied"],
      ["skipped", "Skip"],
    ]) {
      const btn = add(actions, "button", label, "control");
      btn.setAttribute("aria-label", label + ": " + e.title);
      btn.onclick = () => {
        applyFocus = queue.indexOf(id);
        mark(id, value);
      };
    }
  }
  if (!queue.length) {
    const marked = shortlist.filter((e) => marks[e.id]).length;
    add(
      list,
      "li",
      "No upcoming cutoffs left to act on." +
        (marked ? " " + marked + " marked applied or skipped." : ""),
      "empty",
    );
  }
  if (applyFocus >= 0) {
    const buttons = list.querySelectorAll(".applyPick");
    (buttons[Math.min(applyFocus, buttons.length - 1)] || $("saved")).focus({
      preventScroll: true,
    });
    applyFocus = -1;
  }
}

async function drawPlan(shortlist) {
  const version = ++planVersion;
  const active = view && shortlist.length > 0;
  if (view) {
    for (const row of document.querySelectorAll("#list .row"))
      if (marks[row.dataset.id] === "skipped")
        row.querySelector(".planNote").textContent = "Outside your plan";
  }
  $("planning").hidden = !active;
  $("applySection").hidden = !active;
  $("planExport").hidden = true;
  const pending = shortlist.filter((e) => !marks[e.id] && exportable(e));
  $("cutoffExport").hidden = !active || !pending.length;
  if (!active) return;
  $("cutoffExport").href = cutoffIcs(pending.map((e) => e.id));
  const pin = $("pin");
  pin.replaceChildren(new Option("No preference", ""));
  for (const e of shortlist) pin.append(new Option(e.title, e.id));
  pin.value = shortlist.some((e) => e.id === priority) ? priority : "";
  const params = query(shortlist.map((e) => e.id));
  params.set("hours", $("gap").value);
  params.set("pin", pin.value);
  try {
    const res = await fetch("/plan?" + params);
    if (!res.ok) throw Error();
    const plan = await res.json();
    if (version !== planVersion) return;
    const link = $("planExport");
    link.hidden = false;
    link.href = ics(plan.keep);
    link.textContent = "Export " + count(plan.keep.length) + " ↓";
    $("export").hidden = plan.keep.length === document.querySelectorAll("#list .row").length;
    for (const row of document.querySelectorAll("#list .row")) {
      const reasons = plan.excluded[row.dataset.id];
      const note = row.querySelector(".planNote");
      row.classList.toggle("excluded", !!reasons);
      note.textContent = reasons
        ? reasons
            .map(
              (r) =>
                (r.reason === "dates" ? "Same weekend as " : "Too close to ") +
                items.find((e) => e.id === r.id).title,
            )
            .join(" · ")
        : plan.keep.includes(row.dataset.id)
          ? "✓ Fits your plan"
          : "";
    }
    drawApply(shortlist, plan);
  } catch {
    if (version !== planVersion) return;
    $("apply").replaceChildren();
    const error = add($("apply"), "li", "Couldn’t load your plan. ", "empty");
    const retry = add(error, "button", "Try again", "control");
    retry.id = "retryPlan";
    retry.onclick = () => {
      render();
      $("applyTitle").focus();
    };
    $("notice").textContent =
      "Schedule unavailable. All saved hackathons can still be exported.";
  }
}

function setItems(data) {
  items = data;
  for (const [id, key] of [
    ["region", "city"],
    ["mode", "mode"],
  ]) {
    const select = $(id),
      value = select.value;
    select.length = 1;
    for (const v of [...new Set(items.filter((e) => !view || saved.has(e.id)).map((e) => e[key]))].sort())
      select.append(new Option(v, v));
    select.value = value;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }
}
async function json(path) {
  const r = await fetch(path);
  if (!r.ok) throw Error();
  return r.json();
}
// The server clock moves on while a tab sits in the background.
async function refresh() {
  if (document.visibilityState !== "visible" || !items.length) return;
  try {
    const data = await json("/events");
    const facts = (v) =>
      JSON.stringify(v, (k, x) => (k === "asOf" ? undefined : x));
    const changed = facts(data) !== facts(items);
    setItems(data);
    if (changed) render();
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
$("partial").onchange = drawSources;

Promise.all(["/events", "/features", "/archive"].map(json))
  .then(([data, features, archive]) => {
    $("projects").hidden = !features.search;
    feed = archive;
    setItems(data);
    readStorage();
    $("search").oninput = render;
    for (const name of ["region", "mode", "past", "sort"])
      $(name).onchange = render;
    for (const btn of $("application").children)
      btn.onclick = () => {
        wanted = btn.dataset.value;
        render();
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
        $("mobile").open ||
        ev.target.matches("input,select,textarea")
      )
        return;
      ev.preventDefault();
      $("search").focus();
    });
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("storage", (ev) => {
      if ([savedKey, planKey, markKey, null].includes(ev.key)) {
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
