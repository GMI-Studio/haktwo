"use strict";
// Preference matching for "For you". Everything stays in this browser.
// Scores only reflect what a listing says; they never judge eligibility.
(() => {
  const KEY = "haktwo.prefs.v1";
  const MODES = ["In person", "Online", "Hybrid"];
  const DAY = 86400000;
  // Points per match. rank() sorts by availability first, then by points.
  const POINTS = {
    interest: 30, // per topic match, two at most
    title: 15, // per title-only match
    city: 25,
    country: 15,
    mode: 15,
    hybrid: 8, // hybrid listing for an in-person or online preference
    dates: 20,
  };
  const ALIASES = {
    ai: ["artificial intelligence"],
    "artificial intelligence": ["ai"],
    ml: ["machine learning"],
    "machine learning": ["ml"],
  };

  const str = (v, max = 350) =>
    typeof v === "string"
      ? v
          .slice(0, max)
          .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
          .trim()
      : "";
  // Lowercase, accent-free words separated by single spaces.
  const fold = (v) =>
    str(v)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}+#]+/gu, " ")
      .trim();
  const isDay = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const t = Date.parse(v + "T00:00Z");
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
  };

  function terms(text) {
    const seen = new Map();
    for (const part of str(text, 200).split(",")) {
      const label = part.trim().slice(0, 40).trim();
      const key = fold(label);
      if (key && !seen.has(key)) seen.set(key, label);
      if (seen.size === 10) break;
    }
    return [...seen];
  }

  function clean(raw) {
    const p = raw && typeof raw === "object" ? raw : {};
    const country = str(p.country, 8).toUpperCase();
    let from = isDay(p.availableFrom) ? p.availableFrom : "";
    let until = isDay(p.availableUntil) ? p.availableUntil : "";
    if (from && until && from > until) from = until = "";
    return {
      country: /^[A-Z]{2}$/.test(country) ? country : "",
      city: str(p.city, 80),
      mode: MODES.includes(p.mode) ? p.mode : "",
      interests: str(p.interests, 200),
      availableFrom: from,
      availableUntil: until,
    };
  }

  function load() {
    try {
      const text = localStorage.getItem(KEY);
      return clean(text && text.length <= 4000 ? JSON.parse(text) : null);
    } catch {
      return clean(null);
    }
  }

  // False when nothing was stored: blocked storage or a reversed date range.
  function save(prefs) {
    const { availableFrom: from, availableUntil: until } = prefs || {};
    if (isDay(from) && isDay(until) && from > until) return false;
    try {
      localStorage.setItem(KEY, JSON.stringify(clean(prefs)));
      return true;
    } catch {
      return false;
    }
  }

  const isSet = (p) =>
    Boolean(
      p.country ||
        fold(p.city) ||
        p.mode ||
        terms(p.interests).length ||
        p.availableFrom ||
        p.availableUntil,
    );
  const active = (prefs) => isSet(clean(prefs));

  // A whole word or phrase. Longer terms also match a prefix: health, healthcare.
  function mentions(text, term) {
    const hay = " " + text + " ";
    return [term, ...(Object.hasOwn(ALIASES, term) ? ALIASES[term] : [])].some(
      (t) => hay.includes(" " + t + (t.length >= 5 ? "" : " ")),
    );
  }

  function sameCity(listed, wanted) {
    const want = fold(str(wanted, 80).split(",")[0]);
    const whole = str(listed);
    return (
      Boolean(want) &&
      [whole, ...whole.split(/[-/,;]/)].some((part) => fold(part) === want)
    );
  }

  const applicationState = (e) => {
    if (e.application?.state) return e.application.state;
    const windows = Array.isArray(e.cutoffs) ? e.cutoffs : [];
    return windows.length && windows.every((c) => c?.status === "closed")
      ? "closed"
      : "unknown";
  };

  function ended(e) {
    const now = Date.parse(e.application?.asOf) || Date.now();
    const exact = Date.parse(e.endUTC);
    if (!Number.isNaN(exact)) return exact <= now;
    // Without a zone, wait until the last date is over everywhere.
    return isDay(e.end) && Date.parse(e.end + "T00:00Z") + 1.5 * DAY <= now;
  }

  // tier: 0 possible, 1 outside your dates, 2 applications closed, 3 ended.
  function judge(event, p) {
    const e = event && typeof event === "object" ? event : {};
    const warnings = [];
    const matches = [];
    const caveats = [];
    let tier = 0;
    const match = (points, reason) => matches.push({ points, reason });

    const over = ended(e);
    const state = applicationState(e);
    if (over) {
      tier = 3;
      warnings.push("Event has ended");
    } else if (state === "closed") {
      tier = 2;
      warnings.push("Applications closed");
    }

    const { availableFrom: from, availableUntil: until } = p;
    if (from || until) {
      if (!isDay(e.start) || !isDay(e.end) || e.start > e.end) {
        caveats.push("Event dates not confirmed");
      } else if ((from && e.end < from) || (until && e.start > until)) {
        tier = Math.max(tier, 1);
        warnings.push("Outside your dates");
      } else if ((from && e.start < from) || (until && e.end > until)) {
        tier = Math.max(tier, 1);
        warnings.push("Runs past your dates");
      } else match(POINTS.dates, "Fits your dates");
    }

    const topic = fold(e.topic);
    const title = fold(e.title);
    let interests = 0;
    // Topic matches count before title matches.
    const wanted = terms(p.interests);
    for (const [field, text, points, label] of [
      ["topic", topic, POINTS.interest, "Topic: "],
      ["title", title, POINTS.title, "Title mentions "],
    ]) {
      for (const [term, name] of wanted) {
        if (interests === 2 || !mentions(text, term)) continue;
        if (field === "title" && mentions(topic, term)) continue;
        interests++;
        match(points, label + name);
      }
    }

    const online = e.mode === "Online";
    const country = str(e.country, 8).toUpperCase();
    const abroad = p.country && country && country !== p.country;
    if (!online) {
      if (!abroad && sameCity(e.city, p.city))
        match(POINTS.city, "In " + str(e.city, 80));
      if (p.country && country === p.country)
        match(POINTS.country, "In your country");
      else if (p.country && !country) caveats.push("Country not listed");
    }

    if (p.mode) {
      if (e.mode === p.mode) match(POINTS.mode, p.mode + " format");
      else if (e.mode === "Hybrid")
        match(POINTS.hybrid, "Hybrid · check remote and on-site options");
      else if (!MODES.includes(e.mode)) caveats.push("Format not listed");
    }

    if (!over) {
      if (state === "check")
        caveats.push("Applications may have closed · check organizer");
      else if (state === "upcoming") caveats.push("Applications not open yet");
      else if (state === "unknown") caveats.push("Cutoff not published");
    }

    matches.sort((a, b) => b.points - a.points);
    return {
      tier,
      score: matches.reduce((sum, m) => sum + m.points, 0),
      reasons: [...warnings, ...matches.map((m) => m.reason), ...caveats],
    };
  }

  // reasons[0] is the one to show: any blocker first, then the strongest match.
  function score(event, prefs) {
    const p = clean(prefs);
    if (!isSet(p)) return { score: 0, reasons: [] };
    const { score: points, reasons } = judge(event, p);
    return { score: points, reasons };
  }

  // A sorted copy. With no preferences set, the given order is kept.
  function rank(events, prefs) {
    const list = Array.isArray(events) ? [...events] : [];
    const p = clean(prefs);
    if (!isSet(p)) return list;
    const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return list
      .map((event) => ({ event, ...judge(event, p) }))
      .sort(
        (a, b) =>
          a.tier - b.tier ||
          b.score - a.score ||
          text(str(a.event?.start) || "9999", str(b.event?.start) || "9999") ||
          text(str(a.event?.id), str(b.event?.id)),
      )
      .map((row) => row.event);
  }

  window.HaktwoMatch = Object.freeze({ load, save, active, score, rank });
})();
