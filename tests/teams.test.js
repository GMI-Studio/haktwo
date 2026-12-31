"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Teams = require("../static/teams.js");

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

// Test-only fixtures (production static/teams.js never ships invented users or teams).
const FIXTURE_TEAM = {
  id: "team_kw_ship",
  name: "KW Shippers",
  eventId: "ev1",
  maxSize: 4,
  goal: "win",
  neededRoles: ["backend", "ai"],
  members: [
    {
      id: "hkr_priya",
      name: "Priya Nair",
      school: "Wilfrid Laurier University",
      city: "Waterloo",
      country: "CA",
      stage: "university",
      roles: ["design", "frontend", "pitch"],
      winsCount: 3,
      hackathonsAttended: 7,
      wonHackathons: ["Hack the North", "UofTHacks", "DeltaHacks"],
      skills: ["Figma", "React", "TypeScript"],
    },
    {
      id: "hkr_devon",
      name: "Devon Brooks",
      school: "Western University",
      city: "London",
      country: "CA",
      stage: "university",
      roles: ["frontend", "design"],
      winsCount: 1,
      hackathonsAttended: 3,
      wonHackathons: ["Hack Western"],
      skills: ["React", "TypeScript", "Supabase"],
    },
  ],
};

const FIXTURE_CANDIDATES = [
  {
    id: "hkr_marcus",
    name: "Marcus Tan",
    school: "University of Waterloo",
    city: "Waterloo",
    country: "CA",
    stage: "university",
    roles: ["backend", "ai"],
    skills: ["Python", "PyTorch", "React", "FastAPI"],
    goal: "win",
    winsCount: 2,
    hackathonsAttended: 6,
  },
  {
    id: "hkr_maya_hs",
    name: "Maya Patel",
    school: "Waterloo Collegiate Institute",
    city: "Waterloo",
    country: "CA",
    stage: "school",
    roles: ["backend", "ai"],
    skills: ["Python", "React"],
    goal: "win",
    winsCount: 2,
  },
];

test("no invented sample data is exported by production teams.js", () => {
  assert.equal(Teams.sampleHackers, undefined);
  assert.equal(Teams.sampleOpenTeams, undefined);
  assert.equal(Teams.sampleSubmissionsForEvent, undefined);
  assert.equal(Teams.defaultHostedApp, undefined);
  assert.equal(Teams.planSquadWeekends, undefined);
});

test("university proximity recognizes Waterloo <-> Wilfrid Laurier as nearby campus and UofT/Western as regional corridor", () => {
  const waterloo = { school: "University of Waterloo", city: "Waterloo", country: "CA" };
  const laurier = { school: "Wilfrid Laurier University", city: "Waterloo", country: "CA" };
  const uoft = { school: "University of Toronto", city: "Toronto", country: "CA" };
  const western = { school: "Western University", city: "London", country: "CA" };
  const mit = { school: "MIT", city: "Cambridge", country: "US" };

  const pSame = Teams.evaluateProximity(waterloo, waterloo);
  assert.equal(pSame.tier, "same_school");
  assert.equal(pSame.distanceKm, 0);

  const pLaurier = Teams.evaluateProximity(waterloo, laurier);
  assert.equal(pLaurier.tier, "nearby_campus");
  assert.ok(pLaurier.distanceKm <= 5);
  assert.match(pLaurier.reason, /Wilfrid Laurier/i);

  const pUofT = Teams.evaluateProximity(waterloo, uoft);
  assert.equal(pUofT.tier, "regional_corridor");
  assert.ok(pUofT.distanceKm > 50 && pUofT.distanceKm < 130);

  const pWestern = Teams.evaluateProximity(waterloo, western);
  assert.equal(pWestern.tier, "regional_corridor");

  const pMit = Teams.evaluateProximity(waterloo, mit);
  assert.equal(pMit.tier, "remote");

  assert.ok(pSame.score > pLaurier.score);
  assert.ok(pLaurier.score > pUofT.score);
  assert.ok(pUofT.score > pMit.score);
});

test("smart matching prioritizes complementary roles, shared tech, nearby campus, and event participation", () => {
  const me = {
    id: "me",
    school: "University of Waterloo",
    city: "Waterloo",
    country: "CA",
    stage: "university",
    level: "advanced",
    roles: ["backend", "ai"],
    skills: ["Python", "PyTorch", "React", "FastAPI"],
    goal: "win",
    interests: "AI, fintech",
    hackathonYears: "1-2",
    hackathonsAttended: 6,
    winsCount: 2,
    wonHackathons: ["Hack the North", "UofTHacks"],
  };

  const strongMatch = {
    id: "priya",
    name: "Priya",
    school: "Wilfrid Laurier University",
    city: "Waterloo",
    country: "CA",
    stage: "university",
    level: "advanced",
    roles: ["design", "frontend", "pitch"],
    skills: ["Figma", "React", "TypeScript"],
    goal: "win",
    interests: "AI, fintech",
    hackathonYears: "1-2",
    hackathonsAttended: 7,
    winsCount: 3,
    wonHackathons: ["Hack the North", "DeltaHacks"],
    openToAnyEvent: true,
    eventStatuses: { ev1: "accepted" },
  };

  const weakMatch = {
    id: "far",
    name: "Remote Beginner",
    school: "UT Austin",
    city: "Austin",
    country: "US",
    stage: "university",
    level: "beginner",
    roles: ["backend"],
    skills: ["Ruby"],
    goal: "fun",
    interests: "gaming",
    hackathonYears: "first",
    hackathonsAttended: 0,
    winsCount: 0,
    wonHackathons: [],
    openToAnyEvent: true,
    eventStatuses: { ev1: "interested" },
  };

  const ranked = Teams.rankCandidates(me, [weakMatch, strongMatch], {
    eventId: "ev1",
    myStatus: "accepted",
  });
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].candidate.id, "priya");
  assert.ok(ranked[0].score > ranked[1].score + 30);
  assert.ok(ranked[0].reasons.some((r) => /Wilfrid Laurier/i.test(r)));
  const classmate = { ...strongMatch, id: "classmate", school: "Waterloo", winsCount: 0 };
  const local = Teams.rankCandidates(me, [strongMatch, classmate], { eventId: "ev1", proximity: "school" });
  assert.deepEqual(local.map((item) => item.candidate.id), ["classmate"]);
});

test("high school safety rule requires a stage and strictly separates high school from university/other", () => {
  const unstaged = { id: "u0", stage: "", roles: ["backend"], openToAnyEvent: true };
  const uni = { id: "u1", stage: "university", roles: ["backend"], openToAnyEvent: true };
  const hs1 = { id: "hs1", name: "HS A", stage: "school", roles: ["design"], openToAnyEvent: true };
  const hs2 = { id: "hs2", name: "HS B", stage: "school", roles: ["frontend"], openToAnyEvent: true };

  assert.equal(Teams.scoreCandidate(unstaged, uni).eligible, false);
  assert.equal(Teams.scoreCandidate(uni, unstaged).eligible, false);
  assert.equal(Teams.scoreCandidate(unstaged, hs1).eligible, false);
  assert.equal(Teams.scoreCandidate(uni, hs1).eligible, false);
  assert.equal(Teams.scoreCandidate(hs1, uni).eligible, false);
  assert.equal(Teams.scoreCandidate(hs1, hs2).eligible, true);
});

test("contacts are visible only while sharing an active team and revoke when leaving or marking not_going", () => {
  const store = Teams.createStore({ storage: memoryStorage() });
  const a = { id: "user_a", name: "Alice", roles: ["backend"] };
  const b = { id: "user_b", name: "Bob", roles: ["design"] };
  const c = { id: "user_c", name: "Charlie", roles: ["frontend"] };

  let state = store.sendTeamRequest({
    fromId: a.id,
    fromName: a.name,
    toId: b.id,
    toName: b.name,
    eventId: "hackcanada27",
    note: "Let's build!",
  });

  // Pending request does NOT unlock contacts
  assert.equal(Teams.canViewContact(a.id, b.id, state), false);
  assert.equal(Teams.canViewContact(c.id, b.id, state), false);

  // Accepting places both on a team -> unlocks contact for A and B only, never for C
  state = store.respondTeamRequest(state.requests[0].id, "accepted", {
    viewerProfile: b,
    otherProfile: a,
  });
  assert.equal(Teams.canViewContact(a.id, b.id, state), true);
  assert.equal(Teams.canViewContact(b.id, a.id, state), true);
  assert.equal(Teams.canViewContact(c.id, a.id, state), false);
  assert.equal(Teams.canViewContact(c.id, b.id, state), false);
  assert.equal(state.teams[0].members.length, 2);

  // Marking not_going removes user_a from team, reopens the spot, and revokes contact access immediately
  state = store.setEventStatus("hackcanada27", "not_going", a.id);
  assert.equal(state.teams[0].members.length, 1);
  assert.equal(state.teams[0].members[0].id, b.id);
  assert.equal(Teams.canViewContact(a.id, b.id, state), false);
  assert.equal(Teams.canViewContact(b.id, a.id, state), false);
});

test("alerts, blocking, and 3-week check-in reminder work per spec", () => {
  const store = Teams.createStore({ storage: memoryStorage() });
  const me = { id: "me", stage: "university", roles: ["backend"] };
  const target = { id: "hkr_1", name: "Sam", stage: "university", roles: ["design"], openToAnyEvent: true };

  let state = store.setAlert("hackcanada27", true);
  assert.deepEqual(state.alerts, ["hackcanada27"]);
  state = store.setAlert("hackcanada27", false);
  assert.deepEqual(state.alerts, []);

  state = store.blockUser(target.id);
  assert.equal(
    Teams.scoreCandidate(me, target, { blocked: state.blocks }).eligible,
    false,
  );

  // Three weeks (21 days) before an event, applied users get "Did you get in?"
  const now = Date.parse("2027-01-01T12:00:00Z");
  const in20Days = { id: "ev_soon", start: "2027-01-21" };
  const in25Days = { id: "ev_later", start: "2027-01-26" };
  assert.equal(Teams.needsCheckInReminder(in20Days, "applied", now), true);
  assert.equal(Teams.needsCheckInReminder(in20Days, "accepted", now), false);
  assert.equal(Teams.needsCheckInReminder(in25Days, "applied", now), false);
});

test("teamReputation aggregates member wins, hackathons, won events, skills, and schools", () => {
  const rep = Teams.teamReputation(FIXTURE_TEAM);
  assert.equal(rep.totalWins, 4);
  assert.equal(rep.totalHackathons, 10);
  assert.equal(rep.tier, "Proven winners");
  assert.ok(rep.wonHackathons.includes("Hack the North"));
  assert.ok(rep.wonHackathons.includes("Hack Western"));
  assert.ok(rep.schools.includes("Wilfrid Laurier University"));
  assert.ok(rep.schools.includes("Western University"));
  assert.ok(rep.skills.includes("Figma"));
  assert.ok(rep.skills.includes("React"));
});

test("Skill-Gap Matcher identifies missing roles, enforces stage isolation, and recommends best gap-filler", () => {
  const { gaps, matches } = Teams.matchCandidatesForTeam(
    FIXTURE_TEAM,
    FIXTURE_CANDIDATES,
    { limit: 3 },
  );
  assert.ok(gaps.coveredRoles.includes("frontend"));
  assert.ok(gaps.coveredRoles.includes("design"));
  assert.ok(gaps.missingRoles.includes("backend"));
  assert.ok(gaps.missingRoles.includes("ai"));
  // High school candidate MUST be excluded from university team gap matches!
  assert.equal(matches.length, 1);
  assert.equal(matches[0].candidate.id, "hkr_marcus");
  assert.ok(matches[0].fillsRoles.includes("backend"));
  assert.ok(matches[0].fillsRoles.includes("ai"));
});

test("team workspace stays out of browser storage and legacy contacts require consent", () => {
  const workspace = Teams.createStore({ memoryOnly: true, storage: {
    getItem() { throw new Error("Unexpected browser storage read"); },
    setItem() { throw new Error("Unexpected browser storage write"); },
  } });
  const { statuses, requests, alerts, blocks, verifiedAccepted } = workspace.load();
  const teams = [{ members: [{ id: "a", contactConsent: true }, { id: "b", contactConsent: false }] }];
  workspace.save({ statuses, requests, alerts, blocks, verifiedAccepted, teams });
  assert.equal(Teams.canViewContact("a", "b", workspace.load()), false);
  workspace.clear();
  assert.deepEqual(workspace.load().teams, []);
});
