"use strict";
// Preference matching for "For you". Everything stays in this browser.
// Scores and ROI tags only reflect what a listing says. They never judge
// chance of acceptance or money value.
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
  const LEVELS = ["beginner", "intermediate", "advanced"];
  const STAGES = ["school", "university", "other"];
  const TRAVEL = ["city", "country", "anywhere"];
  const ROI_ORDER = { high: 0, medium: 1, "": 2, low: 3 };
  const LARGE = 200; // people
  const SOON = 3; // days left to apply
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
      level: LEVELS.includes(p.level) ? p.level : "",
      travel: TRAVEL.includes(p.travel) ? p.travel : "",
      stage: STAGES.includes(p.stage) ? p.stage : "",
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
        p.availableUntil ||
        p.level ||
        p.travel ||
        p.stage,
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
    const exact = e.dateKind === "submission" ? NaN : Date.parse(e.endUTC);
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
      warnings.push(
        e.dateKind === "submission" ? "Submission window has ended" : "Event has ended",
      );
    } else if (state === "closed") {
      tier = 2;
      warnings.push("Applications closed");
    }

    const { availableFrom: from, availableUntil: until } = p;
    if (from || until) {
      if (e.dateKind === "submission") {
        caveats.push("Attendance dates unconfirmed");
      } else if (!isDay(e.start) || !isDay(e.end) || e.start > e.end) {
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

  // Who the organizer lets in. "no": you are outside it. "ask": your profile
  // does not say, so the event can never be rated high.
  function entry(e, insight, p) {
    const listed = str(e.eligibility);
    const school =
      insight.stage === "school" ||
      /high school students only/i.test(listed) ||
      (/^high school students\b/i.test(listed) &&
        !/college|universit|c[eé]gep/i.test(listed));
    if (school && p.stage !== "school")
      return [p.stage ? "no" : "ask", "High school students only"];
    if (insight.stage === "university" && p.stage !== "university")
      return p.stage === "school"
        ? ["no", "University students only"]
        : ["ask", "For university students"];
    const only = Array.isArray(insight.countries) ? insight.countries : [];
    if (only.length && !only.includes(p.country)) {
      const where = only.length === 1 ? region(only[0]) : "";
      return [
        p.country ? "no" : "ask",
        where ? "Only for people in " + where : "Only for some countries",
      ];
    }
    if (p.stage === "school" && /\b18 ?(\+|or (older|over))/i.test(listed))
      return ["ask", "Ages 18 and up"];
    const group =
      str(insight.group, 60) || (/women only/i.test(listed) && "Women only");
    if (group) return ["ask", group];
    // Most events are for university students, so silence is not a yes.
    if (!listed && ["school", "other"].includes(p.stage))
      return ["ask", "Check who can enter"];
    if (
      p.stage === "other" &&
      /student|school/i.test(listed) &&
      !/anyone|everyone|open to all|professional|developer/i.test(listed)
    )
      return ["ask", "Mainly for students"];
    return null;
  }
  function region(code) {
    try {
      return new Intl.DisplayNames("en", { type: "region" }).of(code);
    } catch {
      return "";
    }
  }

  // Each known fact is for you, against you, or a blocker (also against).
  // Fewer than two facts: no rating. A blocker, or more against than for: low.
  // Two or more for and none against: high. Anything else: medium.
  // judged is judge()'s result: it already covers ended, closed and date clashes.
  function assess(event, p, judged) {
    const none = { roi: "", reasons: [] };
    if (!isSet(p) || judged.tier >= 2) return none;
    const e = event && typeof event === "object" ? event : {};
    const facts = [];
    const add = (side, reason, block = false) =>
      facts.push({ side, reason, block });
    const insight =
      e.insight && typeof e.insight === "object" ? e.insight : {};

    const door = entry(e, insight, p);
    if (door?.[0] === "no") add(-1, door[1], true);
    let doubt =
      door?.[0] === "ask"
        ? door[1]
        : e.dateKind === "submission"
          ? "Attendance dates unconfirmed"
          : "";

    if (judged.tier === 1) add(-1, judged.reasons[0], true);
    else if (judged.reasons.includes("Fits your dates"))
      add(1, "Fits your dates");

    const online = e.mode === "Online";
    const country = str(e.country, 8).toUpperCase();
    const abroad = Boolean(p.country && country && country !== p.country);
    const local = !online && !abroad && sameCity(e.city, p.city);
    const away = !online && !local;
    if (away && country && !p.country && !doubt)
      doubt = "Add your country to compare travel";
    if (online) add(1, "Online, no travel");
    else if (local) add(1, "In " + str(e.city, 80));
    else if (e.mode === "In person") {
      const home = Boolean(p.country && country === p.country);
      // Without a home to compare with, distance is unknown.
      const beyond =
        (p.travel === "city" && fold(p.city) && (country || !p.country)) ||
        (p.travel === "country" && abroad);
      if (beyond) add(-1, "Beyond your travel range", true);
      else if (home) add(1, "In your country");
    }
    if (away && MODES.includes(e.mode)) {
      const abroadOnly = abroad && e.mode === "In person";
      if (insight.travel === "covered") add(1, "Travel covered");
      else if (insight.travel === "none")
        add(-1, abroad ? "Far, travel not covered" : "Travel not covered");
      else {
        // A trip abroad costs something even when the organizer is silent.
        if (abroadOnly && !facts.some((f) => f.block))
          add(-1, "Outside your country");
        if (abroad && e.mode === "Hybrid") add(-1, "On-site part is abroad");
        if (insight.travel === "partial") add(1, "Travel partly covered");
      }
    }

    const theirs = LEVELS.indexOf(insight.level);
    const yours = LEVELS.indexOf(p.level);
    if (theirs >= 0 && yours >= 0) {
      const gap = theirs - yours;
      if (gap > 0)
        add(
          -1,
          theirs === 2 ? "Expects specialist skill" : "Expects experience",
          gap === 2,
        );
      else if (theirs === 0 && yours === 0) add(1, "Beginner friendly");
      // An event below your level counts neither way.
      else if (gap === 0) add(1, "Matches your level");
    }

    const wanted = terms(p.interests);
    if (wanted.length) {
      const topic = fold(e.topic);
      const hit = wanted.find(
        ([term]) => mentions(topic, term) || mentions(fold(e.title), term),
      );
      if (hit) add(1, "Matches " + hit[1]);
      else if (topic && topic !== "general") add(-1, "Not one of your topics");
    }

    if (str(insight.prizes, 60)) add(1, "Prizes listed");
    if (
      Number.isInteger(insight.size) &&
      insight.size >= LARGE &&
      insight.size <= 1e6
    )
      add(1, "Large event");

    const a = e.application;
    if ((a?.state === "open" || a?.state === "before") && a.next) {
      const next = Array.isArray(e.cutoffs)
        ? e.cutoffs.find((c) => c?.id === a.next)
        : null;
      const left = (Date.parse(next?.closesTo) - Date.parse(a.asOf)) / DAY;
      if (left >= 0 && left <= SOON) {
        const days = Math.max(1, Math.ceil(left));
        add(-1, "Closes within " + days + (days === 1 ? " day" : " days"));
      }
    }

    if (facts.length < 2) return none;
    const total = (side) => facts.filter((f) => f.side === side).length;
    const good = total(1);
    const bad = total(-1);
    const roi =
      facts.some((f) => f.block) || bad > good
        ? "low"
        : good >= 2 && !bad && !doubt
          ? "high"
          : "medium";
    // Blockers first, then the side that decided it.
    const lead = roi === "low" ? -1 : 1;
    const order = (f) => (f.block ? 0 : f.side === lead ? 1 : 2);
    facts.sort((x, y) => order(x) - order(y));
    const reasons = facts.map((f) => f.reason);
    if (doubt) reasons.unshift(doubt);
    return { roi, reasons: reasons.slice(0, 3) };
  }

  function fit(event, prefs) {
    const p = clean(prefs);
    return assess(event, p, judge(event, p));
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
      .map((event) => {
        const judged = judge(event, p);
        const { roi } = assess(event, p, judged);
        return { event, ...judged, roi: ROI_ORDER[roi] };
      })
      .sort(
        (a, b) =>
          a.tier - b.tier ||
          a.roi - b.roi ||
          b.score - a.score ||
          text(str(a.event?.start) || "9999", str(b.event?.start) || "9999") ||
          text(str(a.event?.id), str(b.event?.id)),
      )
      .map((row) => row.event);
  }

  window.HaktwoMatch = Object.freeze({ load, save, active, score, rank, fit });
})();
