"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Auth = require("../static/auth.js");

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

test("email signup validates inputs and prevents duplicate accounts", async () => {
  const client = Auth.createClient({ config: { mode: "local" }, storage: memoryStorage() });
  await assert.rejects(
    () => client.signUpEmail({ email: "bad-email", password: "password123" }),
    /valid email/i,
  );
  await assert.rejects(
    () => client.signUpEmail({ email: "alex@example.com", password: "short" }),
    /at least 8/i,
  );

  const created = await client.signUpEmail({
    email: "Alex@Example.com",
    password: "password123",
    name: "Alex Rivera",
  });
  assert.equal(created.session.user.email, "alex@example.com");
  assert.equal(created.isNew, true);

  await assert.rejects(
    () =>
      client.signUpEmail({
        email: "alex@example.com",
        password: "password123",
      }),
    /already exists/i,
  );
});

test("email sign out and sign in checks password", async () => {
  const client = Auth.createClient({ config: { mode: "local" }, storage: memoryStorage() });
  await client.signUpEmail({
    email: "sam@example.com",
    password: "supersecret",
    name: "Sam",
  });
  await client.signOut();
  assert.equal(client.getSession(), null);

  await assert.rejects(
    () => client.signInEmail({ email: "sam@example.com", password: "wrongpass" }),
    /incorrect password/i,
  );

  const signedIn = await client.signInEmail({
    email: "sam@example.com",
    password: "supersecret",
  });
  assert.equal(signedIn.session.user.email, "sam@example.com");
});

test("Google, GitHub, and Devpost merge accounts with the same verified email", async () => {
  const client = Auth.createClient({ config: { mode: "local" }, storage: memoryStorage() });
  const g = await client.signInProvider("google", {
    email: "maya@uwaterloo.ca",
    name: "Maya Chen",
  });
  const gh = await client.signInProvider("github", {
    email: "MAYA@uwaterloo.ca",
    handle: "mayachen",
  });
  const dp = await client.signInProvider("devpost", {
    email: "maya@uwaterloo.ca",
    handle: "maya-dev",
  });

  assert.equal(g.session.user.id, gh.session.user.id);
  assert.equal(gh.session.user.id, dp.session.user.id);
  assert.equal(dp.merged, true);
  assert.deepEqual(dp.session.user.providers, ["google", "github", "devpost"]);
  assert.equal(dp.session.user.githubHandle, "mayachen");
  assert.equal(dp.session.user.devpostHandle, "maya-dev");
});

test("profile draft pre-fills from browser data and excludes résumé and essays", () => {
  const draft = Auth.draftProfileFromBrowser({
    prefs: { city: "Toronto", stage: "university", level: "intermediate", interests: "AI" },
    kit: {
      kitName: "Jordan Lee",
      kitSchool: "UofT",
      kitProgram: "Computer Science",
      kitYear: "3rd year",
      kitGithub: "https://github.com/jlee",
      kitLinkedin: "https://linkedin.com/in/jlee",
      kitResume: "https://secret.example/resume.pdf",
      kitAbout: "Private essay text",
      kitProject: "Private project writeup",
    },
    user: { provider: "github", devpostHandle: "jlee-hacks" },
  });

  assert.equal(draft.name, "Jordan Lee");
  assert.equal(draft.program, "Computer Science");
  assert.equal(draft.yearOfEducation, "3rd year");
  assert.equal(draft.city, "Toronto");
  assert.equal(draft.github, "https://github.com/jlee");
  assert.equal(draft.devpost, "https://devpost.com/jlee-hacks");
  assert.equal("kitResume" in draft, false);
  assert.equal("kitAbout" in draft, false);
  assert.equal("kitProject" in draft, false);
  // Never guess starter skills even for GitHub users
  assert.deepEqual(draft.skills, []);
  assert.equal(draft.confirmed, false);
});

test("skills parser deduplicates and caps at 8 skills", () => {
  const skills = Auth.parseSkills(
    "React, python, react, Go, Rust, SQL, Docker, Figma, PyTorch, C++, Swift",
  );
  assert.equal(skills.length, 8);
  assert.deepEqual(skills, [
    "React",
    "python",
    "Go",
    "Rust",
    "SQL",
    "Docker",
    "Figma",
    "PyTorch",
  ]);
});

test("deleteAccount removes account, session, and saved team profile", async () => {
  const client = Auth.createClient({ config: { mode: "local" }, storage: memoryStorage() });
  const { session } = await client.signUpEmail({
    email: "temp@example.com",
    password: "password123",
    name: "Temp User",
  });
  client.saveProfile(session.user.id, {
    name: "Temp User",
    roles: ["backend", "ai"],
    goal: "win",
    contactType: "discord",
    contactValue: "temp#1234",
  });
  assert.ok(client.getProfile(session.user.id)?.confirmed);

  await client.deleteAccount();
  assert.equal(client.getSession(), null);
  assert.equal(client.getProfile(session.user.id), null);
});

test("supabase mode builds OAuth URLs and parses OAuth callback hashes", async () => {
  const client = Auth.createClient({
    config: {
      mode: "supabase",
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: "anon-key-123",
    },
    storage: memoryStorage(),
    fetchImpl: async (url) => {
      assert.equal(url, "https://demo.supabase.co/auth/v1/user");
      return {
        ok: true,
        json: async () => ({
          id: "sb-user-1",
          email: "dev@example.com",
          user_metadata: { full_name: "Dev Hacker", user_name: "devhacker" },
          app_metadata: { provider: "github", providers: ["github"] },
        }),
      };
    },
  });

  const url = client.buildOAuthUrl("google", "https://haktwo.vercel.app/");
  assert.match(url, /^https:\/\/demo\.supabase\.co\/auth\/v1\/authorize\?/);
  assert.match(url, /provider=google/);

  const session = await client.handleOAuthCallback(
    "#access_token=tok_123&refresh_token=ref_456&token_type=bearer",
  );
  assert.equal(session.user.id, "sb-user-1");
  assert.equal(session.user.githubHandle, "devhacker");
  assert.equal(client.getSession().accessToken, "tok_123");
});

test("profileCompleteness scores filled checkpoints accurately", () => {
  const empty = Auth.profileCompleteness({});
  assert.equal(empty.filled, 0);
  assert.equal(empty.tier, "Basic matching");

  const full = Auth.profileCompleteness({
    roles: ["backend", "ai"],
    skills: ["Python", "PyTorch"],
    school: "University of Waterloo",
    hackathonYears: "1-2",
    hackathonsAttended: 5,
    winsCount: 2,
    wonHackathons: ["Hack the North"],
    goal: "win",
    interests: "AI",
    contactValue: "alex_dev",
  });
  assert.equal(full.filled, full.total);
  assert.equal(full.percent, 100);
  assert.equal(full.tier, "High accuracy");
  assert.deepEqual(full.missing, []);
});

test("Devpost portfolio sanitizes projects, derives achievement badges, and syncs wins", () => {
  const clean = Auth.sanitizeProfile({
    name: "Priya",
    devpost: "https://devpost.com/priyanair",
    projects: [
      {
        title: "PulseLedger",
        hackathon: "Hack the North",
        prize: "Best FinTech Hack",
        tagline: "AI budget copilot",
        builtWith: "React, Python, Figma",
        url: "https://devpost.com/software/pulseledger",
      },
      {
        title: "BadLinkProj",
        url: "javascript:alert(1)",
      },
    ],
    achievements: ["Best Design Award"],
  });

  assert.equal(clean.devpostConnected, true);
  assert.equal(clean.devpostHandle, "priyanair");
  assert.equal(clean.projects.length, 2);
  assert.equal(clean.projects[1].url, "");
  assert.equal(clean.winsCount, 1);
  assert.deepEqual(clean.wonHackathons, ["Hack the North"]);

  const badges = Auth.deriveAchievements(clean);
  assert.ok(badges.includes("Devpost profile linked"));
  assert.ok(badges.includes("Hackathon Winner"));
  assert.ok(badges.includes("Best Design Award"));
});

test("GitHub live sync data sanitizes languages/repos and adds GitHub stats imported badge", () => {
  const clean = Auth.sanitizeProfile({
    name: "Marcus",
    github: "https://github.com/marcustan",
    githubStats: { publicRepos: 20, totalStars: 45, followers: 18 },
    githubLanguages: [
      { name: "Python", count: 10, pct: 60 },
      { name: "TypeScript", count: 6, pct: 40 },
    ],
    githubRepos: [
      {
        name: "tracemind",
        description: "Agent runner",
        language: "Python",
        stars: 30,
        url: "https://github.com/marcustan/tracemind",
      },
      {
        name: "unsafe-repo",
        url: "javascript:alert(1)",
      },
    ],
  });

  assert.equal(clean.githubConnected, true);
  assert.equal(clean.githubHandle, "marcustan");
  assert.equal(clean.githubLanguages.length, 2);
  assert.equal(clean.githubRepos.length, 2);
  assert.equal(clean.githubRepos[1].url, "");
  assert.ok(Auth.deriveAchievements(clean).includes("GitHub stats imported"));
});

test("disabled mode blocks unverified sign-in when Supabase is not configured", async () => {
  const client = Auth.createClient({
    config: { mode: "disabled", enabled: false },
    storage: memoryStorage(),
  });
  assert.equal(client.mode, "disabled");
  await assert.rejects(
    () => client.signInProvider("google", { email: "spoof@example.com" }),
    /not enabled/i,
  );
  await assert.rejects(
    () => client.signUpEmail({ email: "a@example.com", password: "password123" }),
    /not enabled/i,
  );
});

test("supabase mode syncs profile, deletes cleared contact, uses accept RPC, surfaces errors, and deletes via RPC", async () => {
  const calls = [];
  const uid = "11111111-1111-4111-8111-111111111111";
  const otherUid = "22222222-2222-4222-8222-222222222222";
  const teamUuid = "33333333-3333-4333-8333-333333333333";
  const reqUuid = "44444444-4444-4444-8444-444444444444";
  let failNext = false;
  let failDelete = true;

  const client = Auth.createClient({
    config: {
      mode: "supabase",
      supabaseUrl: "https://proj.supabase.co",
      supabaseAnonKey: "anon-pub-key",
    },
    storage: memoryStorage(),
    fetchImpl: async (url, opts = {}) => {
      calls.push({ url, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null });
      if (failNext) {
        failNext = false;
        return {
          ok: false,
          status: 403,
          text: async () => JSON.stringify({ message: "Student stage cannot be changed once set" }),
        };
      }
      if (url.endsWith("/auth/v1/signup")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: "jwt-tok",
            refresh_token: "ref-tok",
            user: { id: uid, email: "ahaan@uwaterloo.ca", created_at: "2026-12-28T00:00:00Z" },
          }),
        };
      }
      if (url.endsWith("/rest/v1/rpc/create_team")) {
        return new Response(JSON.stringify(teamUuid));
      }
      if (url.endsWith("/rest/v1/rpc/delete_my_account") && failDelete) {
        failDelete = false;
        return new Response(JSON.stringify({ message: "Temporarily unavailable" }), { status: 503 });
      }
      if (url.endsWith("/rest/v1/rpc/accept_team_request")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(teamUuid),
        };
      }
      if (url.endsWith("/rest/v1/rpc/team_candidates")) {
        const { p_event_id, p_offset, p_limit } = JSON.parse(opts.body);
        assert.equal(p_event_id, "hackcanada27");
        assert.equal(p_limit, 100);
        if (p_offset === 0) return new Response(JSON.stringify(Array.from({ length: 100 }, (_, i) =>
          ({ profile: { id: "fixture-" + i }, event_status: "interested" }))));
        assert.equal(p_offset, 100);
        return new Response(JSON.stringify([{
          profile: { id: otherUid, name: "Priya", school: "Wilfrid Laurier University", stage: "university", roles: ["design"] },
          event_status: "applied",
        }]));
      }
      if (url.includes("/rest/v1/profiles?id=in.")) {
        return new Response(JSON.stringify([{ id: otherUid, name: "Priya", stage: "university" }]));
      }
      if (url.includes("/rest/v1/contacts") && (!opts.method || opts.method === "GET")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify([{ user_id: otherUid, contact_type: "discord", contact_value: "priya#42" }]),
        };
      }
      return { ok: true, status: 200, text: async () => "[]" };
    },
  });

  await client.signUpEmail({ email: "ahaan@uwaterloo.ca", password: "password123", name: "Ahaan" });
  await client.saveProfileRemote(uid, {
    name: "Ahaan",
    school: "University of Waterloo",
    stage: "university",
    roles: ["ai", "backend"],
    skills: ["Python", "PyTorch"],
    contactType: "discord",
    contactValue: "ahaan#99",
    availableFrom: "2027-01-10",
    availableUntil: "2027-04-30",
  });

  // Clearing contact value must DELETE the saved contact row
  await client.saveProfileRemote(uid, {
    name: "Ahaan",
    school: "University of Waterloo",
    stage: "university",
    contactType: "discord",
    contactValue: "",
  });

  // Failed remote saves must surface errors rather than hiding them
  failNext = true;
  await assert.rejects(
    () => client.saveProfileRemote(uid, { name: "Ahaan", stage: "school" }),
    /stage cannot be changed/i,
  );

  const createdTeamId = await client.syncCreateTeam({
    name: "KW Builders",
    eventId: "hackcanada27",
    maxSize: 4,
    roles: ["ai"],
    neededRoles: ["design"],
  });
  assert.equal(createdTeamId, teamUuid);

  await client.syncEventStatus("hackcanada27", "accepted");
  const acceptedTeam = await client.syncAcceptRequest(reqUuid);
  assert.equal(acceptedTeam, teamUuid);
  await client.syncCancelRequest(reqUuid);
  await client.syncDeclineRequest(reqUuid);
  await client.syncAlert("hackcanada27", true);
  await client.syncReport({ targetId: otherUid, reason: "Spam", details: "Test" });

  const dir = await client.fetchRemoteDirectory("hackcanada27");
  assert.equal(dir.length, 101);
  assert.equal(dir.at(-1).id, otherUid);
  assert.equal(dir.at(-1).eventStatuses.hackcanada27, "applied");
  assert.equal(dir.at(-1).contactValue, "");
  const teammates = await client.loadTeammateProfiles([otherUid]);
  assert.equal(teammates[0].contactValue, "priya#42");

  await client.syncLeaveTeam(teamUuid);
  await client.syncConfirmTeamContactSharing(teamUuid);
  await assert.rejects(() => client.deleteAccount(), /temporarily unavailable/i);
  assert.equal(client.getSession().user.id, uid);
  await client.deleteAccount();
  assert.equal(client.getSession(), null);

  const urls = calls.map((c) => `${c.method} ${c.url.replace("https://proj.supabase.co", "")}`);
  assert.ok(urls.some((u) => u.startsWith("POST /rest/v1/profiles")));
  assert.ok(urls.some((u) => u.startsWith("POST /rest/v1/contacts")));
  assert.ok(urls.some((u) => u.startsWith("DELETE /rest/v1/contacts?user_id=eq.")));
  assert.ok(urls.includes("POST /rest/v1/rpc/create_team"));
  assert.ok(urls.includes("POST /rest/v1/rpc/leave_team"));
  assert.ok(urls.includes("POST /rest/v1/rpc/confirm_team_contact_sharing"));
  assert.ok(urls.some((u) => u.startsWith("POST /rest/v1/going")));
  assert.ok(urls.some((u) => u === "POST /rest/v1/rpc/accept_team_request"));
  assert.ok(urls.some((u) => u.startsWith("POST /rest/v1/alerts")));
  assert.ok(urls.some((u) => u.startsWith("POST /rest/v1/reports")));
  assert.ok(urls.some((u) => u === "POST /rest/v1/rpc/delete_my_account"));
});
