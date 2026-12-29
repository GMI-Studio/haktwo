"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HaktwoAuth = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const SESSION_KEY = "haktwo.session.v1";
  const ACCOUNTS_KEY = "haktwo.accounts.v1";
  const PROFILES_KEY = "haktwo.teamProfiles.v1";

  const ROLES = [
    { id: "frontend", label: "Frontend" },
    { id: "backend", label: "Backend" },
    { id: "ai", label: "AI / ML" },
    { id: "hardware", label: "Hardware" },
    { id: "design", label: "Design" },
    { id: "pitch", label: "Pitch" },
  ];

  const GOALS = [
    { id: "win", label: "Win" },
    { id: "learn", label: "Learn" },
    { id: "fun", label: "Have fun" },
  ];

  const CONTACT_TYPES = [
    { id: "discord", label: "Discord", placeholder: "username" },
    { id: "instagram", label: "Instagram", placeholder: "@handle" },
    { id: "email", label: "Email", placeholder: "you@example.com" },
  ];

  const EXPERIENCE_YEARS = [
    { id: "first", label: "First hackathon" },
    { id: "<1", label: "Less than 1 year" },
    { id: "1-2", label: "1–2 years" },
    { id: "3+", label: "3+ years" },
  ];

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function isUuid(value) {
    return typeof value === "string" && UUID_RE.test(value.trim());
  }

  function sanitizeDate(value) {
    const raw = cleanText(value, 16);
    return ISO_DATE_RE.test(raw) ? raw : "";
  }

  function cleanText(value, max = 120) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }

  function normalizeEmail(email) {
    return cleanText(email, 254).toLowerCase();
  }

  function isValidEmail(email) {
    return EMAIL_RE.test(normalizeEmail(email));
  }

  function normalizeHandle(value, prefix = "") {
    let raw = cleanText(value, 120);
    if (!raw) return "";
    raw = raw.replace(/^https?:\/\/(www\.)?(github\.com|devpost\.com)\//i, "");
    raw = raw.replace(/^@+/, "").split(/[/?#]/)[0];
    if (!raw) return "";
    return prefix ? prefix + raw : raw;
  }

  function parseSkills(raw) {
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(",")
        : [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const cleaned = cleanText(item, 32);
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= 8) break;
    }
    return out;
  }

  function sanitizeRoles(roles) {
    const allowed = new Set(ROLES.map((r) => r.id));
    if (!Array.isArray(roles)) return [];
    return [...new Set(roles.filter((r) => allowed.has(r)))];
  }

  function sanitizeGoal(goal) {
    return GOALS.some((g) => g.id === goal) ? goal : "";
  }

  function sanitizeContactType(kind) {
    return CONTACT_TYPES.some((c) => c.id === kind) ? kind : "discord";
  }

  function sanitizeExperienceYears(value) {
    return EXPERIENCE_YEARS.some((x) => x.id === value) ? value : "";
  }

  function sanitizeCount(value, max = 99) {
    if (value === "" || value === null || value === undefined) return 0;
    const n = Number.parseInt(String(value), 10);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(n, max);
  }

  function parseList(raw, maxItems = 8, maxLen = 60) {
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(",")
        : [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const cleaned = cleanText(item, maxLen);
      const key = cleaned.toLowerCase();
      if (!cleaned || seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= maxItems) break;
    }
    return out;
  }

  function sanitizeUrl(value) {
    const raw = cleanText(value, 300);
    if (!raw) return "";
    return /^https?:\/\/[^\s]+$/i.test(raw) ? raw : "";
  }

  function sanitizeProjects(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const title = cleanText(item.title, 100);
      if (!title) continue;
      const prize = cleanText(item.prize, 100);
      out.push({
        id: cleanText(item.id, 40) || randomId("prj"),
        title,
        hackathon: cleanText(item.hackathon, 100),
        tagline: cleanText(item.tagline, 200),
        prize,
        winner: Boolean(item.winner || prize),
        builtWith: parseList(item.builtWith, 6, 30),
        url: sanitizeUrl(item.url),
      });
      if (out.length >= 12) break;
    }
    return out;
  }

  function sanitizeGithubLanguages(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const name = cleanText(item.name, 40);
      if (!name) continue;
      out.push({
        name,
        count: sanitizeCount(item.count, 999),
        pct: Math.max(1, Math.min(100, sanitizeCount(item.pct, 100))),
      });
      if (out.length >= 8) break;
    }
    return out;
  }

  function sanitizeGithubRepos(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const name = cleanText(item.name, 80);
      if (!name) continue;
      out.push({
        name,
        description: cleanText(item.description, 180),
        language: cleanText(item.language, 40),
        stars: sanitizeCount(item.stars, 999999),
        forks: sanitizeCount(item.forks, 999999),
        topics: parseList(item.topics, 4, 30),
        url: sanitizeUrl(item.url),
        updatedAt: cleanText(item.updatedAt, 16),
      });
      if (out.length >= 6) break;
    }
    return out;
  }

  function sanitizeGithubStats(raw) {
    if (!raw || typeof raw !== "object") return null;
    const publicRepos = sanitizeCount(raw.publicRepos, 9999);
    const totalStars = sanitizeCount(raw.totalStars, 999999);
    const followers = sanitizeCount(raw.followers, 999999);
    if (!publicRepos && !totalStars && !followers) return null;
    return { publicRepos, totalStars, followers };
  }

  function deriveAchievements(profile = {}) {
    const badges = [];
    const addBadge = (b) => {
      if (!b) return;
      if (!badges.some((x) => x.toLowerCase() === b.toLowerCase())) badges.push(b);
    };
    const ghHandle = normalizeHandle(profile.github || profile.githubHandle || "");
    if (ghHandle && (profile.githubRepos?.length || profile.githubLanguages?.length)) {
      addBadge("GitHub Verified");
    }
    const devpostHandle = normalizeHandle(profile.devpost || profile.devpostHandle || "");
    if (devpostHandle) addBadge("Devpost Connected");
    const projects = Array.isArray(profile.projects) ? profile.projects : [];
    const projectWins = projects.filter((p) => p.winner || p.prize).length;
    const wins = Math.max(Number(profile.winsCount) || 0, projectWins);
    if (wins >= 1) {
      addBadge(wins === 1 ? "Hackathon Winner" : wins + "x Hackathon Winner");
    }
    const attended = Math.max(Number(profile.hackathonsAttended) || 0, projects.length);
    if (attended >= 5) addBadge("Veteran Builder (" + attended + "+ hacks)");
    else if (attended >= 2) addBadge("Repeat Hacker (" + attended + " hacks)");
    else if (projects.length >= 1) addBadge("Shipped on Devpost");

    for (const a of parseList(profile.achievements, 10, 60)) addBadge(a);
    return badges.slice(0, 12);
  }

  // Prefill team profile strictly from public-safe fields in browser storage.
  // Never reads kitResume, kitAbout, or kitProject (those stay in the browser).
  function draftProfileFromBrowser({ prefs = {}, kit = {}, user = {} } = {}) {
    const provider = user.provider || "email";
    const ghHandle = normalizeHandle(kit.kitGithub || user.githubHandle || "");
    const devpostHandle = normalizeHandle(user.devpostHandle || "");
    const suggestedSkills =
      provider === "github" ? ["JavaScript", "Python", "Git"] : [];
    return {
      name: cleanText(kit.kitName || user.name || "", 100),
      school: cleanText(kit.kitSchool || "", 120),
      program: cleanText(kit.kitProgram || "", 120),
      yearOfEducation: cleanText(kit.kitYear || "", 80),
      city: cleanText(prefs.city || "", 80),
      country: cleanText(prefs.country || "", 8).toUpperCase(),
      stage: ["school", "university", "other"].includes(prefs.stage)
        ? prefs.stage
        : "",
      level: ["beginner", "intermediate", "advanced"].includes(prefs.level)
        ? prefs.level
        : "",
      interests: cleanText(prefs.interests || "", 200),
      github: ghHandle ? "https://github.com/" + ghHandle : "",
      githubHandle: ghHandle,
      githubConnected: Boolean(ghHandle),
      githubLanguages: [],
      githubRepos: [],
      githubStats: null,
      linkedin: cleanText(kit.kitLinkedin || "", 300),
      devpost: devpostHandle ? "https://devpost.com/" + devpostHandle : "",
      devpostHandle,
      devpostConnected: Boolean(devpostHandle),
      roles: [],
      skills: suggestedSkills,
      goal: "",
      hackathonYears: "",
      hackathonsAttended: 0,
      winsCount: 0,
      wonHackathons: [],
      achievements: [],
      projects: [],
      contactType: "discord",
      contactValue: "",
      availableFrom: sanitizeDate(prefs.availableFrom),
      availableUntil: sanitizeDate(prefs.availableUntil),
      openToAnyEvent: false,
      confirmed: false,
    };
  }

  function sanitizeProfile(input = {}) {
    const ghHandle = normalizeHandle(input.github || input.githubHandle || "");
    const devpostHandle = normalizeHandle(input.devpost || input.devpostHandle || "");
    const githubLanguages = sanitizeGithubLanguages(input.githubLanguages);
    const githubRepos = sanitizeGithubRepos(input.githubRepos);
    const githubStats = sanitizeGithubStats(input.githubStats);
    const projects = sanitizeProjects(input.projects);
    const projectWonEvents = projects
      .filter((p) => (p.winner || p.prize) && p.hackathon)
      .map((p) => p.hackathon);
    const wonHackathons = parseList(
      [...(Array.isArray(input.wonHackathons) ? input.wonHackathons : parseList(input.wonHackathons)), ...projectWonEvents],
      8,
      60,
    );
    const projectWins = projects.filter((p) => p.winner || p.prize).length;
    return {
      name: cleanText(input.name, 100),
      school: cleanText(input.school, 120),
      program: cleanText(input.program, 120),
      yearOfEducation: cleanText(input.yearOfEducation, 80),
      city: cleanText(input.city, 80),
      country: cleanText(input.country, 8).toUpperCase(),
      stage: ["school", "university", "other"].includes(input.stage)
        ? input.stage
        : "",
      level: ["beginner", "intermediate", "advanced"].includes(input.level)
        ? input.level
        : "",
      interests: cleanText(input.interests, 200),
      github: ghHandle ? "https://github.com/" + ghHandle : "",
      githubHandle: ghHandle,
      githubConnected: Boolean(ghHandle && (githubRepos.length || githubLanguages.length)),
      githubLanguages,
      githubRepos,
      githubStats,
      linkedin: cleanText(input.linkedin, 300),
      devpost: devpostHandle ? "https://devpost.com/" + devpostHandle : "",
      devpostHandle,
      devpostConnected: Boolean(devpostHandle),
      roles: sanitizeRoles(input.roles),
      skills: parseSkills(input.skills),
      goal: sanitizeGoal(input.goal),
      hackathonYears: sanitizeExperienceYears(input.hackathonYears),
      hackathonsAttended: Math.max(sanitizeCount(input.hackathonsAttended), projects.length),
      winsCount: Math.max(sanitizeCount(input.winsCount), projectWins),
      wonHackathons,
      achievements: parseList(input.achievements, 10, 60),
      projects,
      contactType: sanitizeContactType(input.contactType),
      contactValue: cleanText(input.contactValue, 120),
      availableFrom: sanitizeDate(input.availableFrom),
      availableUntil: sanitizeDate(input.availableUntil),
      openToAnyEvent: Boolean(input.openToAnyEvent),
      confirmed: Boolean(input.confirmed),
    };
  }

  function profileCompleteness(profile = {}) {
    const checks = [
      { id: "roles", label: "Roles", ok: Array.isArray(profile.roles) && profile.roles.length > 0 },
      { id: "skills", label: "Tech skills", ok: Array.isArray(profile.skills) && profile.skills.length > 0 },
      { id: "school", label: "University or city", ok: Boolean(cleanText(profile.school) || cleanText(profile.city)) },
      {
        id: "experience",
        label: "Hackathon experience & wins",
        ok: Boolean(
          profile.hackathonYears ||
            Number(profile.hackathonsAttended) > 0 ||
            Number(profile.winsCount) > 0 ||
            (Array.isArray(profile.wonHackathons) && profile.wonHackathons.length > 0),
        ),
      },
      { id: "goal", label: "Goal", ok: Boolean(profile.goal) },
      { id: "interests", label: "Interests & stage", ok: Boolean(cleanText(profile.interests) || profile.stage) },
      { id: "contact", label: "Teammate contact", ok: Boolean(cleanText(profile.contactValue)) },
    ];
    const filled = checks.filter((c) => c.ok).length;
    const total = checks.length;
    const percent = Math.round((filled / total) * 100);
    const tier =
      filled >= 6 ? "High accuracy" : filled >= 4 ? "Good accuracy" : "Basic matching";
    return {
      filled,
      total,
      percent,
      tier,
      missing: checks.filter((c) => !c.ok).map((c) => c.label),
    };
  }

  function initialsOf(name, email) {
    const source = cleanText(name, 80) || normalizeEmail(email).split("@")[0] || "H";
    const parts = source.split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return source.slice(0, 2).toUpperCase();
  }

  async function hashPassword(password, salt) {
    const text = salt + ":" + password;
    if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Simple deterministic fallback for environments without SubtleCrypto.
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function randomId(prefix = "usr") {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return prefix + "_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    }
    return prefix + "_" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  }

  function createClient({ config = {}, storage, fetchImpl } = {}) {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const http = fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    const mode =
      config.mode === "supabase" && config.supabaseUrl && config.supabaseAnonKey
        ? "supabase"
        : "local";
    const supabaseUrl = (config.supabaseUrl || "").replace(/\/+$/, "");
    const supabaseAnonKey = config.supabaseAnonKey || "";

    function readJson(key, fallback) {
      if (!store) return fallback;
      try {
        const raw = store.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    }

    function writeJson(key, value) {
      if (!store) return false;
      try {
        store.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    }

    function removeKey(key) {
      if (!store) return;
      try {
        store.removeItem(key);
      } catch {
        // Ignore storage errors.
      }
    }

    function getSession() {
      const session = readJson(SESSION_KEY, null);
      if (!session || !session.user || !session.user.id) return null;
      return session;
    }

    function setSession(session) {
      if (!session) removeKey(SESSION_KEY);
      else writeJson(SESSION_KEY, session);
    }

    function getProfile(userId) {
      const all = readJson(PROFILES_KEY, {});
      return all && typeof all === "object" && all[userId] ? all[userId] : null;
    }

    function saveProfile(userId, profile) {
      const clean = sanitizeProfile({ ...profile, confirmed: true });
      const all = readJson(PROFILES_KEY, {});
      all[userId] = { ...clean, updatedAt: new Date().toISOString() };
      writeJson(PROFILES_KEY, all);
      if (mode === "supabase") {
        syncProfileToSupabase(userId, all[userId]).catch(() => {});
      }
      return all[userId];
    }

    function profileToDbRow(userId, p) {
      return {
        id: userId,
        name: p.name || "",
        school: p.school || "",
        program: p.program || "",
        year_of_education: p.yearOfEducation || "",
        city: p.city || "",
        country: p.country || "",
        stage: p.stage || "",
        level: p.level || "",
        interests: p.interests || "",
        roles: p.roles || [],
        skills: p.skills || [],
        goal: p.goal || "",
        hackathon_years: p.hackathonYears || "",
        hackathons_attended: Number(p.hackathonsAttended) || 0,
        wins_count: Number(p.winsCount) || 0,
        won_hackathons: p.wonHackathons || [],
        achievements: p.achievements || [],
        projects: p.projects || [],
        github: p.github || "",
        github_handle: p.githubHandle || "",
        github_languages: p.githubLanguages || [],
        github_repos: p.githubRepos || [],
        github_stats: p.githubStats || null,
        devpost: p.devpost || "",
        devpost_handle: p.devpostHandle || "",
        linkedin: p.linkedin || "",
        available_from: p.availableFrom || null,
        available_until: p.availableUntil || null,
        open_to_any_event: Boolean(p.openToAnyEvent),
        confirmed: Boolean(p.confirmed),
        updated_at: new Date().toISOString(),
      };
    }

    function dbRowToProfile(row = {}, contact = null) {
      return sanitizeProfile({
        name: row.name,
        school: row.school,
        program: row.program,
        yearOfEducation: row.year_of_education,
        city: row.city,
        country: row.country,
        stage: row.stage,
        level: row.level,
        interests: row.interests,
        roles: row.roles,
        skills: row.skills,
        goal: row.goal,
        hackathonYears: row.hackathon_years,
        hackathonsAttended: row.hackathons_attended,
        winsCount: row.wins_count,
        wonHackathons: row.won_hackathons,
        achievements: row.achievements,
        projects: row.projects,
        github: row.github,
        githubHandle: row.github_handle,
        githubLanguages: row.github_languages,
        githubRepos: row.github_repos,
        githubStats: row.github_stats,
        devpost: row.devpost,
        devpostHandle: row.devpost_handle,
        linkedin: row.linkedin,
        availableFrom: row.available_from || "",
        availableUntil: row.available_until || "",
        openToAnyEvent: row.open_to_any_event,
        contactType: contact?.contact_type || "discord",
        contactValue: contact?.contact_value || "",
        confirmed: row.confirmed,
      });
    }

    async function refreshSession() {
      const session = getSession();
      if (mode !== "supabase" || !http || !session?.refreshToken) return null;
      const res = await http(supabaseUrl + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: supabaseHeaders(),
        body: JSON.stringify({ refresh_token: session.refreshToken }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.access_token) return null;
      const updated = {
        ...session,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || session.refreshToken,
      };
      setSession(updated);
      return updated;
    }

    async function rest(path, { method = "GET", body = null, prefer = "" } = {}) {
      if (mode !== "supabase" || !http) return null;
      let session = getSession();
      const send = (token) => {
        const headers = supabaseHeaders(token);
        if (prefer) headers.Prefer = prefer;
        return http(supabaseUrl + "/rest/v1/" + path, {
          method,
          headers,
          body: body !== null ? JSON.stringify(body) : undefined,
        });
      };
      let res = await send(session?.accessToken || "");
      if (res.status === 401 && session?.refreshToken) {
        const refreshed = await refreshSession();
        if (refreshed?.accessToken) res = await send(refreshed.accessToken);
      }
      if (!res.ok) return null;
      const text = await res.text();
      return text ? JSON.parse(text) : true;
    }

    async function syncProfileToSupabase(userId, profile) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || session.user.id !== userId) {
        return false;
      }
      await rest("profiles?on_conflict=id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: profileToDbRow(userId, profile),
      });
      if (profile.contactValue) {
        await rest("contacts?on_conflict=user_id", {
          method: "POST",
          prefer: "resolution=merge-duplicates,return=minimal",
          body: {
            user_id: userId,
            contact_type: profile.contactType || "discord",
            contact_value: profile.contactValue,
            updated_at: new Date().toISOString(),
          },
        });
      }
      return true;
    }

    async function syncEventStatus(eventId, status) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !eventId) return false;
      const uid = session.user.id;
      if (!status) {
        await rest(
          "going?user_id=eq." + encodeURIComponent(uid) + "&event_id=eq." + encodeURIComponent(eventId),
          { method: "DELETE" },
        );
        return true;
      }
      await rest("going?on_conflict=user_id,event_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: {
          user_id: uid,
          event_id: eventId,
          status,
          looking: status !== "not_going",
          updated_at: new Date().toISOString(),
        },
      });
      return true;
    }

    async function syncCreateTeam({ name, eventId, maxSize = 4, goal = "", pitch = "", neededRoles = [], roles = [], status = "applied" }) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken) return null;
      const uid = session.user.id;
      const rows = await rest("teams", {
        method: "POST",
        prefer: "return=representation",
        body: {
          name: cleanText(name, 60) || "Untitled team",
          event_id: eventId || "open_any",
          max_size: Math.max(2, Math.min(8, Number.parseInt(String(maxSize), 10) || 4)),
          goal: sanitizeGoal(goal),
          pitch: cleanText(pitch, 300),
          needed_roles: sanitizeRoles(neededRoles),
          created_by: uid,
        },
      });
      const created = Array.isArray(rows) ? rows[0] : null;
      if (!created?.id) return null;
      await rest("team_members?on_conflict=team_id,user_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: {
          team_id: created.id,
          user_id: uid,
          roles: sanitizeRoles(roles),
          status: ["interested", "applied", "accepted"].includes(status) ? status : "applied",
        },
      });
      return created.id;
    }

    async function syncLeaveTeam(teamId) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(teamId)) return false;
      await rest(
        "team_members?team_id=eq." +
          encodeURIComponent(teamId) +
          "&user_id=eq." +
          encodeURIComponent(session.user.id),
        { method: "DELETE" },
      );
      return true;
    }

    async function syncSendRequest({ toId, eventId, teamId = "", note = "" }) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(toId)) return null;
      const rows = await rest("requests", {
        method: "POST",
        prefer: "return=representation",
        body: {
          from_id: session.user.id,
          to_id: toId,
          event_id: eventId || "open_any",
          team_id: isUuid(teamId) ? teamId : null,
          note: cleanText(note, 200),
          status: "pending",
        },
      });
      return Array.isArray(rows) && rows[0]?.id ? rows[0].id : null;
    }

    async function syncRespondRequest(reqId, decision, { teamId = "", memberId = "" } = {}) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(reqId)) return false;
      const status = decision === "accepted" ? "accepted" : "declined";
      await rest("requests?id=eq." + encodeURIComponent(reqId), {
        method: "PATCH",
        prefer: "return=minimal",
        body: { status },
      });
      if (status === "accepted" && isUuid(teamId) && isUuid(memberId)) {
        await rest("team_members?on_conflict=team_id,user_id", {
          method: "POST",
          prefer: "resolution=merge-duplicates,return=minimal",
          body: { team_id: teamId, user_id: memberId, roles: [], status: "applied" },
        });
      }
      return true;
    }

    async function syncFriend(friendId, isAdd = true) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(friendId)) return false;
      const uid = session.user.id;
      if (!isAdd) {
        await rest(
          "friends?user_id=eq." +
            encodeURIComponent(uid) +
            "&friend_id=eq." +
            encodeURIComponent(friendId),
          { method: "DELETE" },
        );
        return true;
      }
      await rest("friends?on_conflict=user_id,friend_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: { user_id: uid, friend_id: friendId, status: "friends" },
      });
      return true;
    }

    async function syncBlock(blockedId, isBlock = true) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(blockedId)) return false;
      const uid = session.user.id;
      if (!isBlock) {
        await rest(
          "blocks?blocker_id=eq." +
            encodeURIComponent(uid) +
            "&blocked_id=eq." +
            encodeURIComponent(blockedId),
          { method: "DELETE" },
        );
        return true;
      }
      await rest("blocks?on_conflict=blocker_id,blocked_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: { blocker_id: uid, blocked_id: blockedId },
      });
      return true;
    }

    async function syncHostedApp(eventId, cfg) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !eventId) return false;
      await rest("hosted_applications?on_conflict=event_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: {
          event_id: eventId,
          organizer_id: session.user.id,
          welcome_note: cleanText(cfg.welcomeNote, 400),
          team_size_limit: Math.max(2, Math.min(8, Number.parseInt(String(cfg.teamSizeLimit), 10) || 4)),
          require_resume: Boolean(cfg.requireResume),
          custom_questions: Array.isArray(cfg.customQuestions) ? cfg.customQuestions : [],
          updated_at: new Date().toISOString(),
        },
      });
      return true;
    }

    async function syncSubmission(payload) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !payload?.eventId) return null;
      const rows = await rest("application_submissions?on_conflict=event_id,applicant_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: {
          event_id: payload.eventId,
          applicant_id: session.user.id,
          name: cleanText(payload.name, 100),
          email: normalizeEmail(payload.email),
          school: cleanText(payload.school, 120),
          program: cleanText(payload.program, 120),
          year_of_education: cleanText(payload.yearOfEducation, 80),
          github: cleanText(payload.github, 300),
          devpost: cleanText(payload.devpost, 300),
          linkedin: cleanText(payload.linkedin, 300),
          resume: cleanText(payload.resume, 300),
          why_attend: cleanText(payload.whyAttend, 1500),
          proud_project: cleanText(payload.proudProject, 1500),
          team_name: cleanText(payload.teamName, 80),
          teammates: Array.isArray(payload.teammates) ? payload.teammates.slice(0, 8) : [],
          wins_count: sanitizeCount(payload.winsCount),
          skills: parseSkills(payload.skills),
          custom_answers: payload.customAnswers && typeof payload.customAnswers === "object" ? payload.customAnswers : {},
          status: "submitted",
        },
      });
      return Array.isArray(rows) && rows[0]?.id ? rows[0].id : null;
    }

    async function syncReviewSubmission(subId, decision) {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken || !isUuid(subId)) return false;
      const allowed = new Set(["submitted", "accepted", "waitlisted", "declined"]);
      if (!allowed.has(decision)) return false;
      await rest("application_submissions?id=eq." + encodeURIComponent(subId), {
        method: "PATCH",
        prefer: "return=minimal",
        body: { status: decision },
      });
      return true;
    }

    async function loadRemoteWorkspace() {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken) return null;
      const uid = session.user.id;
      const encUid = encodeURIComponent(uid);
      const [goingRows, teamRows, memberRows, reqRows, friendRows, blockRows, appRows, subRows] =
        await Promise.all([
          rest("going?user_id=eq." + encUid + "&limit=100"),
          rest("teams?order=created_at.desc&limit=50"),
          rest("team_members?limit=200"),
          rest("requests?order=created_at.desc&limit=50"),
          rest("friends?limit=100"),
          rest("blocks?blocker_id=eq." + encUid + "&limit=100"),
          rest("hosted_applications?limit=100"),
          rest("application_submissions?order=submitted_at.desc&limit=100"),
        ]);

      const statuses = {};
      const verifiedAccepted = {};
      for (const g of Array.isArray(goingRows) ? goingRows : []) {
        statuses[g.event_id] = g.status;
        if (g.verified_by_organizer) verifiedAccepted[g.event_id] = true;
      }

      const membersByTeam = new Map();
      for (const m of Array.isArray(memberRows) ? memberRows : []) {
        if (!membersByTeam.has(m.team_id)) membersByTeam.set(m.team_id, []);
        membersByTeam.get(m.team_id).push({
          id: m.user_id,
          roles: Array.isArray(m.roles) ? m.roles : [],
          status: m.status || "applied",
        });
      }
      const teams = (Array.isArray(teamRows) ? teamRows : []).map((t) => ({
        id: t.id,
        name: t.name,
        eventId: t.event_id,
        maxSize: t.max_size || 4,
        goal: t.goal || "",
        pitch: t.pitch || "",
        neededRoles: Array.isArray(t.needed_roles) ? t.needed_roles : [],
        createdBy: t.created_by,
        members: membersByTeam.get(t.id) || [],
        fromSupabase: true,
      }));

      const requests = (Array.isArray(reqRows) ? reqRows : []).map((r) => ({
        id: r.id,
        fromId: r.from_id,
        toId: r.to_id,
        eventId: r.event_id,
        teamId: r.team_id || "",
        note: r.note || "",
        status: r.status || "pending",
        createdAt: r.created_at,
        fromSupabase: true,
      }));

      const friends = (Array.isArray(friendRows) ? friendRows : []).map((f) => ({
        id: f.user_id === uid ? f.friend_id : f.user_id,
        status: f.status || "friends",
        addedAt: f.created_at,
        fromSupabase: true,
      }));

      const blocks = (Array.isArray(blockRows) ? blockRows : []).map((b) => b.blocked_id);

      const hostedApps = {};
      for (const a of Array.isArray(appRows) ? appRows : []) {
        hostedApps[a.event_id] = {
          eventId: a.event_id,
          enabled: true,
          teamSizeLimit: a.team_size_limit || 4,
          requireResume: Boolean(a.require_resume),
          welcomeNote: a.welcome_note || "",
          customQuestions: Array.isArray(a.custom_questions) ? a.custom_questions : [],
          organizerId: a.organizer_id,
        };
      }

      const submissions = (Array.isArray(subRows) ? subRows : []).map((s) => ({
        id: s.id,
        eventId: s.event_id,
        applicantId: s.applicant_id,
        name: s.name,
        email: s.email,
        school: s.school || "",
        program: s.program || "",
        yearOfEducation: s.year_of_education || "",
        github: s.github || "",
        devpost: s.devpost || "",
        linkedin: s.linkedin || "",
        resume: s.resume || "",
        whyAttend: s.why_attend || "",
        proudProject: s.proud_project || "",
        teamName: s.team_name || "",
        teammates: Array.isArray(s.teammates) ? s.teammates : [],
        winsCount: Number(s.wins_count) || 0,
        skills: Array.isArray(s.skills) ? s.skills : [],
        customAnswers: s.custom_answers || {},
        status: s.status || "submitted",
        submittedAt: s.submitted_at,
        fromSupabase: true,
      }));

      return { statuses, verifiedAccepted, teams, requests, friends, blocks, hostedApps, submissions };
    }

    async function loadRemoteProfile() {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken) return null;
      const uid = encodeURIComponent(session.user.id);
      const rows = await rest("profiles?id=eq." + uid + "&limit=1");
      if (!Array.isArray(rows) || !rows.length) return null;
      const contacts = await rest("contacts?user_id=eq." + uid + "&limit=1");
      const contact = Array.isArray(contacts) && contacts.length ? contacts[0] : null;
      const hydrated = dbRowToProfile(rows[0], contact);
      const all = readJson(PROFILES_KEY, {});
      all[session.user.id] = { ...hydrated, updatedAt: rows[0].updated_at || new Date().toISOString() };
      writeJson(PROFILES_KEY, all);
      return all[session.user.id];
    }

    async function fetchRemoteDirectory() {
      const session = getSession();
      if (mode !== "supabase" || !session?.accessToken) return [];
      const rows = await rest("profiles?confirmed=eq.true&order=updated_at.desc&limit=50");
      if (!Array.isArray(rows)) return [];
      const contacts = await rest("contacts?limit=50");
      const contactByUid = new Map(
        (Array.isArray(contacts) ? contacts : []).map((c) => [c.user_id, c]),
      );
      const goingRows = await rest("going?limit=200");
      const goingByUid = new Map();
      for (const g of Array.isArray(goingRows) ? goingRows : []) {
        if (!goingByUid.has(g.user_id)) goingByUid.set(g.user_id, {});
        goingByUid.get(g.user_id)[g.event_id] = g.status;
      }
      return rows
        .filter((r) => r.id !== session.user.id)
        .map((r) => ({
          id: r.id,
          ...dbRowToProfile(r, contactByUid.get(r.id) || null),
          eventStatuses: goingByUid.get(r.id) || {},
          fromSupabase: true,
        }));
    }

    function supabaseHeaders(accessToken) {
      const headers = {
        apikey: supabaseAnonKey,
        "Content-Type": "application/json",
      };
      if (accessToken) headers.Authorization = "Bearer " + accessToken;
      return headers;
    }

    function buildOAuthUrl(provider, redirectTo) {
      const params = new URLSearchParams({
        provider,
        redirect_to: redirectTo || (typeof location !== "undefined" ? location.origin + location.pathname : ""),
      });
      return supabaseUrl + "/auth/v1/authorize?" + params.toString();
    }

    async function handleOAuthCallback(hashString) {
      if (mode !== "supabase" || !hashString || !hashString.includes("access_token=")) {
        return null;
      }
      const params = new URLSearchParams(hashString.replace(/^#/, ""));
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token") || "";
      if (!accessToken || !http) return null;
      const res = await http(supabaseUrl + "/auth/v1/user", {
        headers: supabaseHeaders(accessToken),
      });
      if (!res.ok) throw new Error("Could not verify your sign-in session.");
      const data = await res.json();
      const meta = data.user_metadata || {};
      const provider = data.app_metadata?.provider || "oauth";
      const user = {
        id: data.id,
        email: normalizeEmail(data.email || ""),
        name: cleanText(meta.full_name || meta.name || meta.user_name || "", 100),
        avatarUrl: cleanText(meta.avatar_url || "", 500),
        provider,
        providers: Array.isArray(data.app_metadata?.providers)
          ? data.app_metadata.providers
          : [provider],
        githubHandle: provider === "github" ? normalizeHandle(meta.user_name || "") : "",
        createdAt: data.created_at || new Date().toISOString(),
      };
      const session = { user, accessToken, refreshToken, mode: "supabase" };
      setSession(session);
      return session;
    }

    async function signUpEmail({ email, password, name = "" }) {
      const normEmail = normalizeEmail(email);
      if (!isValidEmail(normEmail)) throw new Error("Enter a valid email address.");
      if (typeof password !== "string" || password.length < 8) {
        throw new Error("Password must be at least 8 characters.");
      }

      if (mode === "supabase") {
        if (!http) throw new Error("Network unavailable.");
        const res = await http(supabaseUrl + "/auth/v1/signup", {
          method: "POST",
          headers: supabaseHeaders(),
          body: JSON.stringify({
            email: normEmail,
            password,
            data: { full_name: cleanText(name, 100) },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.msg || data.error_description || "Could not create account.");
        }
        if (!data.access_token) {
          return { pendingVerification: true, email: normEmail };
        }
        const user = {
          id: data.user.id,
          email: normEmail,
          name: cleanText(name, 100),
          provider: "email",
          providers: ["email"],
          createdAt: data.user.created_at || new Date().toISOString(),
        };
        const session = {
          user,
          accessToken: data.access_token,
          refreshToken: data.refresh_token || "",
          mode: "supabase",
        };
        setSession(session);
        return { session, isNew: true };
      }

      // Local interactive mode
      const accounts = readJson(ACCOUNTS_KEY, {});
      if (accounts[normEmail] && accounts[normEmail].passwordHash) {
        throw new Error("An account with this email already exists. Sign in instead.");
      }
      const salt = randomId("slt");
      const passwordHash = await hashPassword(password, salt);
      const existing = accounts[normEmail];
      const providers = existing
        ? [...new Set([...(existing.providers || []), "email"])]
        : ["email"];
      const record = {
        id: existing?.id || randomId("usr"),
        email: normEmail,
        name: cleanText(name || existing?.name || "", 100),
        salt,
        passwordHash,
        provider: "email",
        providers,
        githubHandle: existing?.githubHandle || "",
        devpostHandle: existing?.devpostHandle || "",
        createdAt: existing?.createdAt || new Date().toISOString(),
      };
      accounts[normEmail] = record;
      writeJson(ACCOUNTS_KEY, accounts);
      const session = { user: publicUser(record), mode: "local" };
      setSession(session);
      return { session, isNew: !getProfile(record.id) };
    }

    async function signInEmail({ email, password }) {
      const normEmail = normalizeEmail(email);
      if (!isValidEmail(normEmail)) throw new Error("Enter a valid email address.");
      if (!password) throw new Error("Enter your password.");

      if (mode === "supabase") {
        if (!http) throw new Error("Network unavailable.");
        const res = await http(supabaseUrl + "/auth/v1/token?grant_type=password", {
          method: "POST",
          headers: supabaseHeaders(),
          body: JSON.stringify({ email: normEmail, password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error_description || data.msg || "Invalid email or password.");
        }
        const meta = data.user?.user_metadata || {};
        const user = {
          id: data.user.id,
          email: normEmail,
          name: cleanText(meta.full_name || meta.name || "", 100),
          provider: "email",
          providers: Array.isArray(data.user?.app_metadata?.providers)
            ? data.user.app_metadata.providers
            : ["email"],
          createdAt: data.user.created_at || new Date().toISOString(),
        };
        const session = {
          user,
          accessToken: data.access_token,
          refreshToken: data.refresh_token || "",
          mode: "supabase",
        };
        setSession(session);
        return { session, isNew: !getProfile(user.id) };
      }

      const accounts = readJson(ACCOUNTS_KEY, {});
      const record = accounts[normEmail];
      if (!record || !record.passwordHash) {
        throw new Error("No email/password account found. Create an account or use Google/GitHub.");
      }
      const attempt = await hashPassword(password, record.salt);
      if (attempt !== record.passwordHash) {
        throw new Error("Incorrect password.");
      }
      const session = { user: publicUser(record), mode: "local" };
      setSession(session);
      return { session, isNew: !getProfile(record.id) };
    }

    async function sendMagicLink(email) {
      const normEmail = normalizeEmail(email);
      if (!isValidEmail(normEmail)) throw new Error("Enter a valid email address.");
      if (mode === "supabase") {
        if (!http) throw new Error("Network unavailable.");
        const res = await http(supabaseUrl + "/auth/v1/otp", {
          method: "POST",
          headers: supabaseHeaders(),
          body: JSON.stringify({
            email: normEmail,
            options: {
              emailRedirectTo:
                typeof location !== "undefined" ? location.origin + location.pathname : undefined,
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || data.error_description || "Could not send sign-in link.");
        return { sent: true, email: normEmail, mode: "supabase" };
      }
      // Local mode: immediately sign in via verified email link simulation
      return signInProvider("email-link", { email: normEmail });
    }

    // Two sign-ins with the same verified email merge into one account (per spec).
    async function signInProvider(provider, { email, name = "", handle = "" } = {}) {
      if (mode === "supabase" && (provider === "google" || provider === "github")) {
        return { redirectUrl: buildOAuthUrl(provider) };
      }
      if (mode === "supabase" && provider === "devpost") {
        // Devpost does not offer native Supabase OAuth; send a real Supabase magic link
        // and stash the Devpost handle so it pre-fills once the user opens their link.
        const res = await sendMagicLink(email);
        return { ...res, devpostHandle: normalizeHandle(handle) };
      }
      const normEmail = normalizeEmail(email);
      if (!isValidEmail(normEmail)) throw new Error("Enter a valid email address.");
      const accounts = readJson(ACCOUNTS_KEY, {});
      const existing = accounts[normEmail];
      const providerTag = provider === "email-link" ? "email" : provider;
      const providers = existing
        ? [...new Set([...(existing.providers || []), providerTag])]
        : [providerTag];
      const ghHandle =
        provider === "github"
          ? normalizeHandle(handle)
          : existing?.githubHandle || "";
      const dpHandle =
        provider === "devpost"
          ? normalizeHandle(handle)
          : existing?.devpostHandle || "";
      const record = {
        id: existing?.id || randomId("usr"),
        email: normEmail,
        name: cleanText(name || existing?.name || handle || normEmail.split("@")[0], 100),
        salt: existing?.salt || "",
        passwordHash: existing?.passwordHash || "",
        provider: providerTag,
        providers,
        githubHandle: ghHandle,
        devpostHandle: dpHandle,
        createdAt: existing?.createdAt || new Date().toISOString(),
      };
      accounts[normEmail] = record;
      writeJson(ACCOUNTS_KEY, accounts);
      const session = { user: publicUser(record), mode: "local" };
      setSession(session);
      return { session, isNew: !getProfile(record.id), merged: Boolean(existing) };
    }

    async function signOut() {
      const current = getSession();
      if (mode === "supabase" && current?.accessToken && http) {
        try {
          await http(supabaseUrl + "/auth/v1/logout", {
            method: "POST",
            headers: supabaseHeaders(current.accessToken),
          });
        } catch {
          // Clear local session regardless.
        }
      }
      setSession(null);
    }

    async function deleteAccount() {
      const current = getSession();
      if (!current?.user) return;
      if (mode === "supabase" && current.accessToken && http) {
        try {
          await rest("rpc/delete_my_account", { method: "POST", body: {} });
        } catch {
          // Proceed with local cleanup.
        }
      }
      const accounts = readJson(ACCOUNTS_KEY, {});
      if (current.user.email && accounts[current.user.email]) {
        delete accounts[current.user.email];
        writeJson(ACCOUNTS_KEY, accounts);
      }
      const profiles = readJson(PROFILES_KEY, {});
      if (profiles[current.user.id]) {
        delete profiles[current.user.id];
        writeJson(PROFILES_KEY, profiles);
      }
      await signOut();
    }

    function publicUser(record) {
      return {
        id: record.id,
        email: record.email,
        name: record.name,
        provider: record.provider,
        providers: record.providers || [record.provider],
        githubHandle: record.githubHandle || "",
        devpostHandle: record.devpostHandle || "",
        createdAt: record.createdAt,
      };
    }

    return {
      mode,
      ROLES,
      GOALS,
      CONTACT_TYPES,
      getSession,
      getProfile,
      saveProfile,
      loadRemoteProfile,
      fetchRemoteDirectory,
      loadRemoteWorkspace,
      syncEventStatus,
      syncCreateTeam,
      syncLeaveTeam,
      syncSendRequest,
      syncRespondRequest,
      syncFriend,
      syncBlock,
      syncHostedApp,
      syncSubmission,
      syncReviewSubmission,
      refreshSession,
      rest,
      signUpEmail,
      signInEmail,
      sendMagicLink,
      signInProvider,
      handleOAuthCallback,
      buildOAuthUrl,
      signOut,
      deleteAccount,
    };
  }

  return {
    SESSION_KEY,
    ACCOUNTS_KEY,
    PROFILES_KEY,
    ROLES,
    GOALS,
    CONTACT_TYPES,
    EXPERIENCE_YEARS,
    isValidEmail,
    isUuid,
    normalizeEmail,
    normalizeHandle,
    parseSkills,
    parseList,
    sanitizeProjects,
    sanitizeGithubLanguages,
    sanitizeGithubRepos,
    deriveAchievements,
    draftProfileFromBrowser,
    sanitizeProfile,
    profileCompleteness,
    initialsOf,
    createClient,
  };
});
