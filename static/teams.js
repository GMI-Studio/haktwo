"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HaktwoTeams = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const STATE_KEY = "haktwo.teams.state.v1";

  const EVENT_STATUSES = [
    { id: "interested", label: "Interested", desc: "Browsing open teams & people" },
    { id: "applied", label: "Applied", desc: "Team shows as Planned" },
    { id: "accepted", label: "Accepted", desc: "Matched with accepted hackers first" },
    { id: "not_going", label: "Not going", desc: "Leaves team & reopens spot" },
  ];

  const ROLE_LABELS = {
    frontend: "Frontend",
    backend: "Backend",
    ai: "AI / ML",
    hardware: "Hardware",
    design: "Design",
    pitch: "Pitch",
  };

  const GOAL_LABELS = {
    win: "Win",
    learn: "Learn",
    fun: "Have fun",
  };

  // Campus & university coordinate index for real proximity matching
  // (e.g. Waterloo <-> Wilfrid Laurier ~1.4km, Waterloo <-> UofT / Western / McMaster).
  const UNIVERSITIES = [
    {
      id: "uwaterloo",
      name: "University of Waterloo",
      aliases: ["waterloo", "uwaterloo", "uw", "u of w"],
      city: "Waterloo",
      region: "ON",
      country: "CA",
      lat: 43.4723,
      lon: -80.5449,
    },
    {
      id: "wlu",
      name: "Wilfrid Laurier University",
      aliases: ["wilfrid laurier", "laurier", "wlu"],
      city: "Waterloo",
      region: "ON",
      country: "CA",
      lat: 43.4738,
      lon: -80.5275,
    },
    {
      id: "conestoga",
      name: "Conestoga College",
      aliases: ["conestoga"],
      city: "Kitchener",
      region: "ON",
      country: "CA",
      lat: 43.3897,
      lon: -80.4046,
    },
    {
      id: "guelph",
      name: "University of Guelph",
      aliases: ["guelph", "uofg", "u of g"],
      city: "Guelph",
      region: "ON",
      country: "CA",
      lat: 43.5327,
      lon: -80.2262,
    },
    {
      id: "mcmaster",
      name: "McMaster University",
      aliases: ["mcmaster", "mac"],
      city: "Hamilton",
      region: "ON",
      country: "CA",
      lat: 43.2609,
      lon: -79.9192,
    },
    {
      id: "western",
      name: "Western University",
      aliases: ["western", "uwo", "western ontario", "university of western ontario"],
      city: "London",
      region: "ON",
      country: "CA",
      lat: 43.0096,
      lon: -81.2737,
    },
    {
      id: "uoft",
      name: "University of Toronto",
      aliases: ["uoft", "u of t", "university of toronto", "utm", "utsc"],
      city: "Toronto",
      region: "ON",
      country: "CA",
      lat: 43.6629,
      lon: -79.3957,
    },
    {
      id: "tmu",
      name: "Toronto Metropolitan University",
      aliases: ["tmu", "toronto metropolitan", "ryerson"],
      city: "Toronto",
      region: "ON",
      country: "CA",
      lat: 43.6577,
      lon: -79.3788,
    },
    {
      id: "york",
      name: "York University",
      aliases: ["york", "lassonde"],
      city: "Toronto",
      region: "ON",
      country: "CA",
      lat: 43.7735,
      lon: -79.5019,
    },
    {
      id: "queens",
      name: "Queen's University",
      aliases: ["queens", "queen's"],
      city: "Kingston",
      region: "ON",
      country: "CA",
      lat: 44.2253,
      lon: -76.4951,
    },
    {
      id: "uottawa",
      name: "University of Ottawa",
      aliases: ["uottawa", "ottawa"],
      city: "Ottawa",
      region: "ON",
      country: "CA",
      lat: 45.4231,
      lon: -75.6831,
    },
    {
      id: "carleton",
      name: "Carleton University",
      aliases: ["carleton"],
      city: "Ottawa",
      region: "ON",
      country: "CA",
      lat: 45.3876,
      lon: -75.696,
    },
    {
      id: "mcgill",
      name: "McGill University",
      aliases: ["mcgill"],
      city: "Montréal",
      region: "QC",
      country: "CA",
      lat: 45.5048,
      lon: -73.5772,
    },
    {
      id: "concordia",
      name: "Concordia University",
      aliases: ["concordia"],
      city: "Montréal",
      region: "QC",
      country: "CA",
      lat: 45.4972,
      lon: -73.5789,
    },
    {
      id: "ubc",
      name: "University of British Columbia",
      aliases: ["ubc", "british columbia"],
      city: "Vancouver",
      region: "BC",
      country: "CA",
      lat: 49.2606,
      lon: -123.246,
    },
    {
      id: "sfu",
      name: "Simon Fraser University",
      aliases: ["sfu", "simon fraser"],
      city: "Burnaby",
      region: "BC",
      country: "CA",
      lat: 49.2781,
      lon: -122.9199,
    },
    {
      id: "mit",
      name: "MIT",
      aliases: ["mit", "massachusetts institute of technology"],
      city: "Cambridge",
      region: "MA",
      country: "US",
      lat: 42.3601,
      lon: -71.0942,
    },
    {
      id: "harvard",
      name: "Harvard University",
      aliases: ["harvard"],
      city: "Cambridge",
      region: "MA",
      country: "US",
      lat: 42.377,
      lon: -71.1167,
    },
    {
      id: "northeastern",
      name: "Northeastern University",
      aliases: ["northeastern", "neu"],
      city: "Boston",
      region: "MA",
      country: "US",
      lat: 42.3398,
      lon: -71.0892,
    },
    {
      id: "stanford",
      name: "Stanford University",
      aliases: ["stanford"],
      city: "Stanford",
      region: "CA",
      country: "US",
      lat: 37.4275,
      lon: -122.1697,
    },
    {
      id: "berkeley",
      name: "UC Berkeley",
      aliases: ["berkeley", "uc berkeley", "ucb", "cal"],
      city: "Berkeley",
      region: "CA",
      country: "US",
      lat: 37.8719,
      lon: -122.2585,
    },
    {
      id: "upenn",
      name: "University of Pennsylvania",
      aliases: ["upenn", "penn", "university of pennsylvania"],
      city: "Philadelphia",
      region: "PA",
      country: "US",
      lat: 39.9522,
      lon: -75.1932,
    },
    {
      id: "drexel",
      name: "Drexel University",
      aliases: ["drexel"],
      city: "Philadelphia",
      region: "PA",
      country: "US",
      lat: 39.9566,
      lon: -75.1899,
    },
    {
      id: "uiuc",
      name: "University of Illinois Urbana-Champaign",
      aliases: ["uiuc", "illinois", "urbana-champaign"],
      city: "Urbana-Champaign",
      region: "IL",
      country: "US",
      lat: 40.102,
      lon: -88.2272,
    },
    {
      id: "umich",
      name: "University of Michigan",
      aliases: ["umich", "michigan"],
      city: "Ann Arbor",
      region: "MI",
      country: "US",
      lat: 42.278,
      lon: -83.7382,
    },
    {
      id: "caltech",
      name: "Caltech",
      aliases: ["caltech", "california institute of technology"],
      city: "Pasadena",
      region: "CA",
      country: "US",
      lat: 34.1377,
      lon: -118.1253,
    },
    {
      id: "ucla",
      name: "UCLA",
      aliases: ["ucla"],
      city: "Los Angeles",
      region: "CA",
      country: "US",
      lat: 34.0689,
      lon: -118.4452,
    },
    {
      id: "columbia",
      name: "Columbia University",
      aliases: ["columbia"],
      city: "New York",
      region: "NY",
      country: "US",
      lat: 40.8075,
      lon: -73.9626,
    },
    {
      id: "nyu",
      name: "NYU",
      aliases: ["nyu", "new york university"],
      city: "New York",
      region: "NY",
      country: "US",
      lat: 40.7295,
      lon: -73.9965,
    },
    {
      id: "gatech",
      name: "Georgia Tech",
      aliases: ["georgia tech", "gatech", "gt"],
      city: "Atlanta",
      region: "GA",
      country: "US",
      lat: 33.7756,
      lon: -84.3963,
    },
    {
      id: "cmu",
      name: "Carnegie Mellon University",
      aliases: ["cmu", "carnegie mellon"],
      city: "Pittsburgh",
      region: "PA",
      country: "US",
      lat: 40.4433,
      lon: -79.9436,
    },
    {
      id: "ut_austin",
      name: "UT Austin",
      aliases: ["ut austin", "university of texas"],
      city: "Austin",
      region: "TX",
      country: "US",
      lat: 30.2849,
      lon: -97.7341,
    },
  ];

  const CITIES = {
    waterloo: { city: "Waterloo", region: "ON", country: "CA", lat: 43.4643, lon: -80.5204 },
    kitchener: { city: "Kitchener", region: "ON", country: "CA", lat: 43.4516, lon: -80.4925 },
    guelph: { city: "Guelph", region: "ON", country: "CA", lat: 43.5448, lon: -80.2482 },
    hamilton: { city: "Hamilton", region: "ON", country: "CA", lat: 43.2557, lon: -79.8711 },
    london: { city: "London", region: "ON", country: "CA", lat: 42.9849, lon: -81.2453 },
    toronto: { city: "Toronto", region: "ON", country: "CA", lat: 43.6532, lon: -79.3832 },
    mississauga: { city: "Mississauga", region: "ON", country: "CA", lat: 43.589, lon: -79.6441 },
    markham: { city: "Markham", region: "ON", country: "CA", lat: 43.8561, lon: -79.337 },
    ottawa: { city: "Ottawa", region: "ON", country: "CA", lat: 45.4215, lon: -75.6972 },
    kingston: { city: "Kingston", region: "ON", country: "CA", lat: 44.2312, lon: -76.486 },
    montreal: { city: "Montréal", region: "QC", country: "CA", lat: 45.5017, lon: -73.5673 },
    vancouver: { city: "Vancouver", region: "BC", country: "CA", lat: 49.2827, lon: -123.1207 },
    cambridge: { city: "Cambridge", region: "MA", country: "US", lat: 42.3736, lon: -71.1097 },
    boston: { city: "Boston", region: "MA", country: "US", lat: 42.3601, lon: -71.0589 },
    "new york": { city: "New York", region: "NY", country: "US", lat: 40.7128, lon: -74.006 },
    nyc: { city: "New York", region: "NY", country: "US", lat: 40.7128, lon: -74.006 },
    philadelphia: { city: "Philadelphia", region: "PA", country: "US", lat: 39.9526, lon: -75.1652 },
    "san francisco": { city: "San Francisco", region: "CA", country: "US", lat: 37.7749, lon: -122.4194 },
    berkeley: { city: "Berkeley", region: "CA", country: "US", lat: 37.8715, lon: -122.273 },
    stanford: { city: "Stanford", region: "CA", country: "US", lat: 37.4275, lon: -122.1697 },
    "los angeles": { city: "Los Angeles", region: "CA", country: "US", lat: 34.0522, lon: -118.2437 },
    pasadena: { city: "Pasadena", region: "CA", country: "US", lat: 34.1478, lon: -118.1445 },
    chicago: { city: "Chicago", region: "IL", country: "US", lat: 41.8781, lon: -87.6298 },
    seattle: { city: "Seattle", region: "WA", country: "US", lat: 47.6062, lon: -122.3321 },
    austin: { city: "Austin", region: "TX", country: "US", lat: 30.2672, lon: -97.7431 },
    atlanta: { city: "Atlanta", region: "GA", country: "US", lat: 33.749, lon: -84.388 },
  };

  // Tech ecosystems for smarter tech-similarity scoring beyond exact string match
  const TECH_FAMILIES = {
    ai_ml: ["pytorch", "tensorflow", "python", "llm", "langchain", "openai", "huggingface", "rag", "cv", "ml", "ai", "transformers", "cuda", "scikit-learn", "agents"],
    frontend: ["react", "next.js", "nextjs", "typescript", "javascript", "tailwind", "vue", "svelte", "html", "css", "three.js", "swift", "flutter", "react native"],
    backend: ["node", "node.js", "fastapi", "django", "flask", "go", "rust", "postgres", "postgresql", "supabase", "firebase", "graphql", "docker", "aws", "sql", "express"],
    design: ["figma", "framer", "ui/ux", "ux", "ui", "blender", "photoshop", "illustrator", "prototyping", "design systems"],
    hardware: ["arduino", "raspberry pi", "esp32", "c++", "embedded", "pcb", "ros", "cad", "solidworks", "fpga", "iot", "sensors"],
  };

  function fold(s) {
    return typeof s === "string"
      ? s
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .trim()
      : "";
  }

  function haversineKm(a, b) {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function resolveUniversity(schoolText) {
    const f = fold(schoolText);
    if (!f) return null;
    for (const u of UNIVERSITIES) {
      if (fold(u.name) === f) return u;
      for (const alias of u.aliases) {
        if (f === alias || (alias.length >= 4 && f.includes(alias))) return u;
      }
    }
    return null;
  }

  function resolveLocation(profile = {}) {
    const uni = resolveUniversity(profile.school);
    if (uni) {
      return {
        university: uni,
        city: profile.city || uni.city,
        region: uni.region,
        country: (profile.country || uni.country || "").toUpperCase(),
        lat: uni.lat,
        lon: uni.lon,
      };
    }
    const cityKey = fold(profile.city);
    const cityHit = CITIES[cityKey];
    if (cityHit) {
      return {
        university: null,
        city: cityHit.city,
        region: cityHit.region,
        country: (profile.country || cityHit.country || "").toUpperCase(),
        lat: cityHit.lat,
        lon: cityHit.lon,
      };
    }
    return {
      university: null,
      city: profile.city || "",
      region: "",
      country: (profile.country || "").toUpperCase(),
      lat: null,
      lon: null,
    };
  }

  function evaluateProximity(me, other) {
    const a = resolveLocation(me);
    const b = resolveLocation(other);
    const schoolA = fold(me.school);
    const schoolB = fold(other.school);

    if (
      (a.university && b.university && a.university.id === b.university.id) ||
      (schoolA && schoolB && schoolA === schoolB)
    ) {
      return {
        tier: "same_school",
        score: 22,
        distanceKm: 0,
        badge: "Same school",
        reason: "Both at " + (a.university?.name || me.school),
      };
    }

    if (a.lat !== null && b.lat !== null) {
      const km = Math.round(haversineKm(a, b));
      const sameRegion = a.region && b.region && a.region === b.region;
      const sameCountry = a.country && b.country && a.country === b.country;

      if (km <= 30) {
        const label =
          a.university && b.university
            ? "Nearby campus: " + b.university.name + " (~" + Math.max(1, km) + " km away)"
            : "Both in " + (b.city || a.city) + " area (~" + Math.max(1, km) + " km)";
        return {
          tier: "nearby_campus",
          score: 18,
          distanceKm: km,
          badge: "Nearby campus · ~" + Math.max(1, km) + " km",
          reason: label,
        };
      }
      if (km <= 160 && (sameRegion || sameCountry)) {
        const label = b.university
          ? "Nearby region: " + b.university.name + " (" + b.region + ", ~" + km + " km)"
          : "Same corridor: " + b.city + ", " + b.region + " (~" + km + " km)";
        return {
          tier: "regional_corridor",
          score: 14,
          distanceKm: km,
          badge: "Regional · ~" + km + " km",
          reason: label,
        };
      }
      if (sameRegion && sameCountry) {
        return {
          tier: "same_region",
          score: 9,
          distanceKm: km,
          badge: "Same " + (a.country === "CA" ? "province" : "state"),
          reason: "Both in " + a.region + ", " + a.country,
        };
      }
      if (sameCountry) {
        return {
          tier: "same_country",
          score: 5,
          distanceKm: km,
          badge: "Same country",
          reason: "Both based in " + a.country,
        };
      }
      return { tier: "remote", score: 0, distanceKm: km, badge: "", reason: "" };
    }

    if (a.city && b.city && fold(a.city) === fold(b.city)) {
      return {
        tier: "nearby_campus",
        score: 17,
        distanceKm: 0,
        badge: "Same city",
        reason: "Both in " + a.city,
      };
    }
    if (a.country && b.country && a.country === b.country) {
      return {
        tier: "same_country",
        score: 5,
        distanceKm: null,
        badge: "Same country",
        reason: "Both in " + a.country,
      };
    }
    return { tier: "remote", score: 0, distanceKm: null, badge: "", reason: "" };
  }

  function techFamiliesOf(skills = []) {
    const out = new Set();
    for (const raw of skills) {
      const s = fold(raw);
      for (const [fam, list] of Object.entries(TECH_FAMILIES)) {
        if (list.some((item) => s === item || s.includes(item))) out.add(fam);
      }
    }
    return out;
  }

  function tokenizeWords(text) {
    return new Set(
      fold(text)
        .split(/[^a-z0-9+#.]+/)
        .filter((w) => w.length >= 2),
    );
  }

  function experienceIndex(profile = {}) {
    const levelMap = { beginner: 1, intermediate: 2, advanced: 3 };
    const yearsMap = { first: 0.5, "<1": 1.2, "1-2": 2.1, "3+": 3.2 };
    const lv = levelMap[profile.level] || 0;
    const yr = yearsMap[profile.hackathonYears] || 0;
    const attended = Number(profile.hackathonsAttended) || 0;
    const wins = Number(profile.winsCount) || 0;
    if (!lv && !yr && !attended && !wins) return null;
    const attScore = attended >= 8 ? 3.2 : attended >= 4 ? 2.4 : attended >= 1 ? 1.5 : 0.6;
    const winScore = wins >= 3 ? 3.4 : wins >= 1 ? 2.4 : 1.0;
    const pieces = [lv, yr, attended ? attScore : 0, wins ? winScore : 0].filter(Boolean);
    return pieces.reduce((a, b) => a + b, 0) / pieces.length;
  }

  // Deterministic, explainable matching algorithm.
  // Never exposes a raw percentage score to UI — returns ranked order + plain-English reasons.
  function scoreCandidate(me = {}, candidate = {}, options = {}) {
    const blocked = options.blocked instanceof Set ? options.blocked : new Set(options.blocked || []);
    if (!candidate || candidate.id === me.id || blocked.has(candidate.id)) {
      return { eligible: false, score: -1, reasons: [], checkpoints: {} };
    }

    // Spec rule: Student stage is required before matching, and high school students
    // match ONLY with high school students.
    if (!me.stage || !candidate.stage) {
      return { eligible: false, score: -1, reasons: [], checkpoints: {} };
    }
    if (me.stage === "school" || candidate.stage === "school") {
      if (me.stage !== candidate.stage) {
        return { eligible: false, score: -1, reasons: [], checkpoints: {} };
      }
    }

    const eventId = options.eventId || "";
    const myStatus = eventId ? options.myStatus || "interested" : "";
    const theirStatus = eventId
      ? candidate.eventStatuses?.[eventId] || (candidate.openToAnyEvent ? "open_any" : "")
      : candidate.openToAnyEvent
        ? "open_any"
        : "interested";

    if (eventId && !theirStatus) {
      return { eligible: false, score: -1, reasons: [], checkpoints: {} };
    }
    if (theirStatus === "not_going") {
      return { eligible: false, score: -1, reasons: [], checkpoints: {} };
    }

    const reasons = [];
    const checkpoints = {};
    let total = 0;

    // 1. Roles & Tech Stack (up to 30 pts)
    const myRoles = new Set(options.teamCoveredRoles || me.roles || []);
    const theirRoles = Array.isArray(candidate.roles) ? candidate.roles : [];
    const neededRoles = theirRoles.filter((r) => !myRoles.has(r));
    let roleScore = 0;
    if (myRoles.size && neededRoles.length) {
      roleScore = Math.min(20, 12 + (neededRoles.length - 1) * 5);
      const mineLabel = [...myRoles]
        .slice(0, 2)
        .map((r) => ROLE_LABELS[r] || r)
        .join("/");
      const theirsLabel = neededRoles
        .slice(0, 2)
        .map((r) => ROLE_LABELS[r] || r)
        .join(" & ");
      reasons.push("You do " + mineLabel + ", they cover " + theirsLabel);
    } else if (!myRoles.size && theirRoles.length) {
      roleScore = 8;
    } else if (theirRoles.length) {
      roleScore = 5;
    }

    const mySkills = (me.skills || []).map(fold).filter(Boolean);
    const theirSkillsRaw = candidate.skills || [];
    const sharedSkills = theirSkillsRaw.filter((s) => mySkills.includes(fold(s)));
    const sharedFams = [...techFamiliesOf(me.skills)].filter((f) =>
      techFamiliesOf(theirSkillsRaw).has(f),
    );
    let techScore = 0;
    if (sharedSkills.length) {
      techScore = Math.min(10, 5 + sharedSkills.length * 2.5);
      reasons.push("Shared stack: " + sharedSkills.slice(0, 3).join(", "));
    } else if (sharedFams.length) {
      techScore = Math.min(6, sharedFams.length * 3);
    }
    checkpoints.tech = Math.round(roleScore + techScore);
    total += roleScore + techScore;

    // 2. University & Geographic Proximity (up to 22 pts)
    const prox = evaluateProximity(me, candidate);
    checkpoints.proximity = prox.score;
    total += prox.score;
    if (prox.reason) reasons.push(prox.reason);

    // 3. Hackathon Experience & Wins (up to 20 pts)
    const myExp = experienceIndex(me);
    const theirExp = experienceIndex(candidate);
    let expScore = 0;
    if (myExp !== null && theirExp !== null) {
      const diff = Math.abs(myExp - theirExp);
      expScore += Math.max(2, Math.round(10 - diff * 3.5));
    }
    const myWins = Number(me.winsCount) || 0;
    const theirWins = Number(candidate.winsCount) || 0;
    const myWon = new Set((me.wonHackathons || []).map(fold).filter(Boolean));
    const sharedWins = (candidate.wonHackathons || []).filter((h) => myWon.has(fold(h)));

    if (sharedWins.length) {
      expScore += 10;
      reasons.push("Both won at " + sharedWins[0]);
    } else if (myWins > 0 && theirWins > 0) {
      const winDiff = Math.abs(myWins - theirWins);
      expScore += Math.max(4, 8 - winDiff);
      reasons.push(
        "Proven builders (" +
          theirWins +
          (theirWins === 1 ? " win" : " wins") +
          (candidate.hackathonsAttended ? ", " + candidate.hackathonsAttended + " hacks" : "") +
          ")",
      );
    } else if (
      myExp !== null &&
      theirExp !== null &&
      Math.abs(myExp - theirExp) <= 0.8
    ) {
      expScore += 5;
      if ((candidate.hackathonsAttended || 0) <= 1 && (me.hackathonsAttended || 0) <= 1) {
        reasons.push("Both newer to hackathons");
      } else if (candidate.hackathonsAttended) {
        reasons.push("Similar experience (" + candidate.hackathonsAttended + " hackathons)");
      }
    }
    expScore = Math.min(20, expScore);
    checkpoints.experience = expScore;
    total += expScore;

    // 4. Goal Alignment (up to 14 pts)
    let goalScore = 0;
    if (me.goal && candidate.goal) {
      if (me.goal === candidate.goal) {
        goalScore = 14;
        const phrase = {
          win: "Both want to win",
          learn: "Both here to learn",
          fun: "Both building for fun",
        }[me.goal];
        if (phrase) reasons.push(phrase);
      } else if (
        (me.goal === "win" && candidate.goal === "learn") ||
        (me.goal === "learn" && candidate.goal === "win") ||
        (me.goal === "learn" && candidate.goal === "fun") ||
        (me.goal === "fun" && candidate.goal === "learn")
      ) {
        goalScore = 6;
      }
    }
    checkpoints.goal = goalScore;
    total += goalScore;

    // 5. Event Status & Shared Interests (up to 14 pts)
    let statusScore = 0;
    if (eventId) {
      if (theirStatus === "accepted" && myStatus === "accepted") {
        statusScore = 8;
        reasons.push("Both accepted");
      } else if (theirStatus === "accepted") {
        statusScore = 6;
      } else if (theirStatus === "applied" && myStatus === "applied") {
        statusScore = 6;
        reasons.push("Both applied");
      } else if (theirStatus === "applied") {
        statusScore = 4;
      } else if (theirStatus === "open_any") {
        statusScore = 3;
      } else {
        statusScore = 2;
      }
    }

    const myInt = tokenizeWords(me.interests);
    const theirInt = tokenizeWords(candidate.interests);
    const sharedInt = [...myInt].filter((w) => theirInt.has(w));
    let intScore = 0;
    if (sharedInt.length) {
      intScore = Math.min(6, sharedInt.length * 3);
      reasons.push("Shared interest in " + sharedInt.slice(0, 2).join(" & "));
    }
    checkpoints.statusInterests = statusScore + intScore;
    total += statusScore + intScore;

    if (!reasons.length) {
      reasons.push(
        theirStatus === "open_any"
          ? "Open to picking a hackathon together"
          : "Looking for teammates",
      );
    }

    return {
      eligible: true,
      score: Math.round(total),
      proximity: prox,
      eventStatus: theirStatus,
      reasons: reasons.slice(0, 4),
      checkpoints,
    };
  }

  function rankCandidates(me, candidates, options = {}) {
    const sortBy = options.sortBy || "best";
    const roleFilter = options.role || "";
    const goalFilter = options.goal || "";
    const proximityFilter = options.proximity || "";
    const searchQuery = fold(options.query || "");

    const results = [];
    for (const c of candidates) {
      if (roleFilter && !(c.roles || []).includes(roleFilter)) continue;
      if (goalFilter && c.goal !== goalFilter) continue;

      const evaluated = scoreCandidate(me, c, options);
      if (!evaluated.eligible) continue;

      if (
        proximityFilter === "nearby" &&
        !["same_school", "nearby_campus"].includes(evaluated.proximity.tier)
      ) {
        continue;
      }
      if (
        proximityFilter === "region" &&
        !["same_school", "nearby_campus", "regional_corridor", "same_region"].includes(
          evaluated.proximity.tier,
        )
      ) {
        continue;
      }

      if (searchQuery) {
        const hay = fold(
          [
            c.name,
            c.school,
            c.program,
            c.city,
            ...(c.skills || []),
            ...(c.roles || []),
            ...(c.wonHackathons || []),
            c.interests,
          ].join(" "),
        );
        if (!hay.includes(searchQuery)) continue;
      }

      results.push({ candidate: c, ...evaluated });
    }

    const statusWeight = { accepted: 4, applied: 3, open_any: 2, interested: 1 };
    results.sort((a, b) => {
      if (sortBy === "nearby") {
        const da = a.proximity.distanceKm ?? 99999;
        const db = b.proximity.distanceKm ?? 99999;
        if (da !== db) return da - db;
      } else if (sortBy === "wins") {
        const wa = Number(a.candidate.winsCount) || 0;
        const wb = Number(b.candidate.winsCount) || 0;
        if (wb !== wa) return wb - wa;
        const ha = Number(a.candidate.hackathonsAttended) || 0;
        const hb = Number(b.candidate.hackathonsAttended) || 0;
        if (hb !== ha) return hb - ha;
      } else if (sortBy === "status") {
        const sa = statusWeight[a.eventStatus] || 0;
        const sb = statusWeight[b.eventStatus] || 0;
        if (sb !== sa) return sb - sa;
      }
      if (b.score !== a.score) return b.score - a.score;
      return (a.candidate.name || "").localeCompare(b.candidate.name || "");
    });

    return results;
  }

  // Contacts are strictly hidden unless both teammates share an active team right now.
  function canViewContact(viewerId, targetId, state = {}) {
    if (!viewerId || !targetId) return false;
    if (viewerId === targetId) return true;
    const teams = Array.isArray(state.teams) ? state.teams : [];
    return teams.some((t) => {
      const ids = (t.members || []).map((m) => m.id);
      return ids.includes(viewerId) && ids.includes(targetId);
    });
  }

  // Three weeks (21 days) before an event, ask anyone still on "applied": "Did you get in?"
  function daysUntilEvent(ev, nowMs = Date.now()) {
    if (!ev || (!ev.startUTC && !ev.start)) return null;
    const startMs = Date.parse(ev.startUTC || ev.start + "T00:00:00Z");
    if (!Number.isFinite(startMs)) return null;
    return Math.ceil((startMs - nowMs) / 86400000);
  }

  function needsCheckInReminder(ev, status, nowMs = Date.now()) {
    if (status !== "applied") return false;
    const days = daysUntilEvent(ev, nowMs);
    return days !== null && days >= 0 && days <= 21;
  }

  function teamReputation(team = {}, profilesById = new Map()) {
    const members = Array.isArray(team.members) ? team.members : [];
    const lookup =
      profilesById instanceof Map
        ? profilesById
        : new Map(Object.entries(profilesById || {}));
    let totalWins = 0;
    let totalHackathons = 0;
    const wonSet = new Set();
    const wonHackathons = [];
    const skillSet = new Set();
    const skills = [];
    const schoolSet = new Set();
    const schools = [];
    const enrichedMembers = [];

    for (const m of members) {
      const full = lookup.get(m.id) || {};
      const wins = Number(m.winsCount ?? full.winsCount) || 0;
      const hacks = Number(m.hackathonsAttended ?? full.hackathonsAttended) || 0;
      const mWon = Array.isArray(m.wonHackathons)
        ? m.wonHackathons
        : Array.isArray(full.wonHackathons)
          ? full.wonHackathons
          : [];
      const mSkills = Array.isArray(m.skills)
        ? m.skills
        : Array.isArray(full.skills)
          ? full.skills
          : [];
      const school = m.school || full.school || "";
      totalWins += wins;
      totalHackathons += hacks;
      if (school && !schoolSet.has(fold(school))) {
        schoolSet.add(fold(school));
        schools.push(school);
      }
      for (const h of mWon) {
        if (h && !wonSet.has(fold(h))) {
          wonSet.add(fold(h));
          wonHackathons.push(h);
        }
      }
      for (const s of mSkills) {
        if (s && !skillSet.has(fold(s))) {
          skillSet.add(fold(s));
          skills.push(s);
        }
      }
      enrichedMembers.push({
        ...full,
        ...m,
        school,
        program: m.program || full.program || "",
        yearOfEducation: m.yearOfEducation || full.yearOfEducation || "",
        winsCount: wins,
        hackathonsAttended: hacks,
        wonHackathons: mWon,
        skills: mSkills,
      });
    }

    const tier =
      totalWins >= 3
        ? "Proven winners"
        : totalWins >= 1
          ? "Past winners"
          : totalHackathons >= 4
            ? "Experienced crew"
            : "Rising builders";

    return {
      totalWins,
      totalHackathons,
      wonHackathons: wonHackathons.slice(0, 8),
      skills: skills.slice(0, 12),
      schools,
      tier,
      members: enrichedMembers,
    };
  }

  // Team Skill-Gap Matcher: analyzes covered vs missing roles and ranks top gap-fillers.
  const CORE_ROLES = ["frontend", "backend", "ai", "design", "pitch", "hardware"];
  const ESSENTIAL_ROLES = ["frontend", "backend", "ai", "design"];

  function analyzeTeamGaps(team = {}, profilesById = new Map()) {
    const rep = teamReputation(team, profilesById);
    const roleCounts = Object.fromEntries(CORE_ROLES.map((r) => [r, 0]));
    for (const m of rep.members) {
      for (const r of m.roles || []) {
        if (r in roleCounts) roleCounts[r] += 1;
      }
    }
    const coveredRoles = CORE_ROLES.filter((r) => roleCounts[r] > 0);
    const explicitNeeded = (team.neededRoles || []).filter(
      (r) => CORE_ROLES.includes(r) && roleCounts[r] === 0,
    );
    const missingCore = ESSENTIAL_ROLES.filter(
      (r) => roleCounts[r] === 0 && !explicitNeeded.includes(r),
    );
    const missingRoles = [...explicitNeeded, ...missingCore];
    const coveredEssentials = ESSENTIAL_ROLES.filter((r) => roleCounts[r] > 0).length;
    const balanceScore = Math.min(
      100,
      Math.round((coveredEssentials / ESSENTIAL_ROLES.length) * 80 + (coveredRoles.length >= 4 ? 20 : coveredRoles.length * 5)),
    );
    const strongLabel = coveredRoles.length
      ? "Covered: " + coveredRoles.slice(0, 3).map((r) => ROLE_LABELS[r] || r).join(", ")
      : "No roles assigned yet";
    const gapLabel = missingRoles.length
      ? "Missing: " + missingRoles.slice(0, 3).map((r) => ROLE_LABELS[r] || r).join(" & ")
      : "Well-balanced across core roles";

    return {
      roleCounts,
      coveredRoles,
      missingRoles,
      neededRoles: explicitNeeded,
      coveredSkills: rep.skills,
      balanceScore,
      summary: strongLabel + " · " + gapLabel,
    };
  }

  function matchCandidatesForTeam(team = {}, candidates = [], options = {}) {
    const profilesById = options.profilesById || new Map();
    const gaps = analyzeTeamGaps(team, profilesById);
    const rep = teamReputation(team, profilesById);
    const memberIds = new Set(rep.members.map((m) => m.id));
    const blocked = options.blocked instanceof Set ? options.blocked : new Set(options.blocked || []);
    const teamStages = new Set(rep.members.map((m) => m.stage).filter(Boolean));
    const teamIsHighSchool = teamStages.has("school");
    const teamSkillSet = new Set(rep.skills.map(fold).filter(Boolean));
    const missingSet = new Set(gaps.missingRoles);
    const explicitSet = new Set(gaps.neededRoles);
    const results = [];

    for (const c of candidates) {
      if (!c || memberIds.has(c.id) || blocked.has(c.id)) continue;
      if (!c.stage || !teamStages.size) continue;
      if (teamIsHighSchool || c.stage === "school") {
        if (!(teamIsHighSchool && c.stage === "school")) continue;
      }

      const theirRoles = Array.isArray(c.roles) ? c.roles : [];
      const fillsExplicit = theirRoles.filter((r) => explicitSet.has(r));
      const fillsMissing = theirRoles.filter((r) => missingSet.has(r));
      if (!fillsMissing.length && gaps.missingRoles.length > 0) continue;

      let score = 0;
      const reasons = [];

      // 1. Exact gap fill (up to 45 pts)
      if (fillsExplicit.length) {
        score += Math.min(45, 28 + (fillsExplicit.length - 1) * 12);
        reasons.push(
          "Fills needed " + fillsExplicit.map((r) => ROLE_LABELS[r] || r).join(" & "),
        );
      } else if (fillsMissing.length) {
        score += Math.min(36, 22 + (fillsMissing.length - 1) * 10);
        reasons.push(
          "Covers missing " + fillsMissing.map((r) => ROLE_LABELS[r] || r).join(" & "),
        );
      }

      // 2. Tech stack synergy (up to 18 pts)
      const sharedSkills = (c.skills || []).filter((s) => teamSkillSet.has(fold(s)));
      if (sharedSkills.length) {
        score += Math.min(18, 8 + sharedSkills.length * 3);
        reasons.push("Shared stack with team: " + sharedSkills.slice(0, 3).join(", "));
      }

      // 3. Best campus proximity to any current team member (up to 20 pts)
      let bestProx = { score: 0, reason: "", badge: "", tier: "remote", distanceKm: null };
      let closestMember = null;
      for (const m of rep.members) {
        const p = evaluateProximity(m, c);
        if (p.score > bestProx.score) {
          bestProx = p;
          closestMember = m;
        }
      }
      if (bestProx.score > 0) {
        score += Math.round((bestProx.score / 22) * 20);
        if (bestProx.tier === "same_school") {
          reasons.push("Same school as " + closestMember.name + " (" + c.school + ")");
        } else if (bestProx.tier === "nearby_campus") {
          reasons.push("Nearby campus to " + closestMember.name + " (~" + Math.max(1, bestProx.distanceKm || 1) + " km)");
        } else if (bestProx.reason) {
          reasons.push(bestProx.reason);
        }
      }

      // 4. Goal & experience reputation alignment (up to 17 pts)
      if (team.goal && c.goal === team.goal) {
        score += 10;
        reasons.push("Same goal (" + (GOAL_LABELS[c.goal] || c.goal) + ")");
      }
      if (Number(c.winsCount) > 0) {
        score += Math.min(7, 3 + Number(c.winsCount));
        reasons.push(c.winsCount + (c.winsCount === 1 ? " hackathon win" : " hackathon wins"));
      }

      results.push({
        candidate: c,
        score,
        fillsRoles: fillsMissing,
        proximity: bestProx,
        reasons: reasons.slice(0, 3),
      });
    }

    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.candidate.name || "").localeCompare(b.candidate.name || "");
    });
    return { gaps, matches: results.slice(0, options.limit || 3) };
  }

  function defaultState() {
    return {
      statuses: {},
      verifiedAccepted: {},
      requests: [],
      teams: [],
      alerts: [],
      blocks: [],
    };
  }

  function createStore({ storage } = {}) {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);

    function load() {
      if (!store) return defaultState();
      try {
        const raw = store.getItem(STATE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== "object") return defaultState();
        return {
          statuses: parsed.statuses && typeof parsed.statuses === "object" ? parsed.statuses : {},
          verifiedAccepted:
            parsed.verifiedAccepted && typeof parsed.verifiedAccepted === "object"
              ? parsed.verifiedAccepted
              : {},
          requests: Array.isArray(parsed.requests) ? parsed.requests : [],
          teams: Array.isArray(parsed.teams) ? parsed.teams : [],
          alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
          blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
        };
      } catch {
        return defaultState();
      }
    }

    function save(state) {
      if (!store) return false;
      try {
        store.setItem(STATE_KEY, JSON.stringify(state));
        return true;
      } catch {
        return false;
      }
    }

    function setEventStatus(eventId, status, userId) {
      const state = load();
      if (!status || !EVENT_STATUSES.some((s) => s.id === status)) {
        delete state.statuses[eventId];
      } else {
        state.statuses[eventId] = status;
      }
      // Spec rule: "Not going" leaves any team for that event and reopens the spot.
      if (status === "not_going" && userId) {
        for (const t of state.teams) {
          if (t.eventId === eventId) {
            t.members = (t.members || []).filter((m) => m.id !== userId);
          }
        }
        state.teams = state.teams.filter((t) => (t.members || []).length > 0);
      } else if (userId && ["interested", "applied", "accepted"].includes(status)) {
        for (const t of state.teams) {
          if (t.eventId === eventId) {
            for (const m of t.members || []) {
              if (m.id === userId) m.status = status;
            }
          }
        }
      }
      save(state);
      return state;
    }

    function sendTeamRequest({ id = "", fromId, fromName, toId, toName, eventId, note = "", teamId = "" }) {
      const state = load();
      const existing = state.requests.find(
        (r) =>
          r.fromId === fromId &&
          r.toId === toId &&
          r.eventId === eventId &&
          r.status === "pending",
      );
      if (existing) return state;
      state.requests.unshift({
        id: id || "req_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
        fromId,
        fromName,
        toId,
        toName,
        eventId,
        teamId,
        note: String(note || "").trim().slice(0, 200),
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      save(state);
      return state;
    }

    function respondTeamRequest(reqId, decision, { viewerProfile, otherProfile } = {}) {
      const state = load();
      const req = state.requests.find((r) => r.id === reqId);
      if (!req) return state;
      req.status =
        decision === "accepted"
          ? "accepted"
          : decision === "cancelled"
            ? "cancelled"
            : "declined";
      if (req.status === "accepted") {
        let team = req.teamId
          ? state.teams.find((t) => t.id === req.teamId)
          : state.teams.find(
              (t) =>
                t.eventId === req.eventId &&
                (t.members || []).some((m) => m.id === req.fromId || m.id === req.toId),
            );
        if (!team) {
          team = {
            id: "team_" + Date.now().toString(36),
            name: (viewerProfile?.name?.split(" ")[0] || "Team") + " + " + (otherProfile?.name?.split(" ")[0] || "Crew"),
            eventId: req.eventId,
            maxSize: 4,
            neededRoles: [],
            pitch: req.note || "Building together on Haktwo.",
            members: [],
          };
          state.teams.unshift(team);
        }
        const addMember = (prof, fallbackId, fallbackName) => {
          if (!fallbackId) return;
          if (team.members.some((m) => m.id === fallbackId)) return;
          if (team.members.length >= (team.maxSize || 4)) return;
          team.members.push({
            id: fallbackId,
            name: prof?.name || fallbackName || "Hacker",
            school: prof?.school || "",
            program: prof?.program || "",
            yearOfEducation: prof?.yearOfEducation || "",
            status: prof?.eventStatus || state.statuses[req.eventId] || "applied",
            roles: prof?.roles || [],
            skills: prof?.skills || [],
            winsCount: Number(prof?.winsCount) || 0,
            hackathonsAttended: Number(prof?.hackathonsAttended) || 0,
            wonHackathons: Array.isArray(prof?.wonHackathons) ? prof.wonHackathons : [],
          });
        };
        addMember(viewerProfile, req.toId, req.toName);
        addMember(otherProfile, req.fromId, req.fromName);
      }
      save(state);
      return state;
    }

    function createTeam({ id = "", name, eventId, maxSize = 4, neededRoles = [], pitch = "", goal = "", creator }) {
      const state = load();
      const size = Math.max(2, Math.min(8, Number.parseInt(String(maxSize), 10) || 4));
      const team = {
        id: id || "team_" + Date.now().toString(36),
        name: String(name || "Untitled team").trim().slice(0, 60),
        eventId,
        maxSize: size,
        goal: goal || creator.goal || "",
        neededRoles: [...new Set(neededRoles)],
        pitch: String(pitch || "").trim().slice(0, 300),
        createdBy: creator.id,
        members: [
          {
            id: creator.id,
            name: creator.name || "You",
            school: creator.school || "",
            program: creator.program || "",
            yearOfEducation: creator.yearOfEducation || "",
            status: state.statuses[eventId] || "applied",
            roles: creator.roles || [],
            skills: creator.skills || [],
            winsCount: Number(creator.winsCount) || 0,
            hackathonsAttended: Number(creator.hackathonsAttended) || 0,
            wonHackathons: Array.isArray(creator.wonHackathons) ? creator.wonHackathons : [],
          },
        ],
      };
      state.teams.unshift(team);
      save(state);
      return state;
    }

    function leaveTeam(teamId, userId) {
      const state = load();
      for (const t of state.teams) {
        if (t.id === teamId) {
          t.members = (t.members || []).filter((m) => m.id !== userId);
        }
      }
      state.teams = state.teams.filter((t) => (t.members || []).length > 0);
      save(state);
      return state;
    }

    function setAlert(eventId, enabled) {
      const state = load();
      if (!eventId) return state;
      if (enabled) {
        if (!state.alerts.includes(eventId)) state.alerts.push(eventId);
      } else {
        state.alerts = state.alerts.filter((id) => id !== eventId);
      }
      save(state);
      return state;
    }

    function blockUser(targetId) {
      const state = load();
      if (!state.blocks.includes(targetId)) state.blocks.push(targetId);
      state.requests = state.requests.filter((r) => r.fromId !== targetId && r.toId !== targetId);
      save(state);
      return state;
    }

    function unblockUser(targetId) {
      const state = load();
      state.blocks = state.blocks.filter((id) => id !== targetId);
      save(state);
      return state;
    }

    return {
      load,
      save,
      setEventStatus,
      sendTeamRequest,
      respondTeamRequest,
      createTeam,
      leaveTeam,
      setAlert,
      blockUser,
      unblockUser,
    };
  }

  return {
    STATE_KEY,
    EVENT_STATUSES,
    ROLE_LABELS,
    GOAL_LABELS,
    UNIVERSITIES,
    resolveUniversity,
    resolveLocation,
    evaluateProximity,
    scoreCandidate,
    rankCandidates,
    canViewContact,
    daysUntilEvent,
    needsCheckInReminder,
    teamReputation,
    analyzeTeamGaps,
    matchCandidatesForTeam,
    createStore,
  };
});
