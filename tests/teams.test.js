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

test("smart matching prioritizes complementary roles, shared tech, nearby campus, and shared hackathon wins", () => {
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
  assert.ok(ranked[0].reasons.some((r) => /Hack the North/i.test(r)));
});

test("high school safety rule strictly separates high school and university hackers", () => {
  const uni = { id: "u1", stage: "university", roles: ["backend"], openToAnyEvent: true };
  const hs1 = { id: "hs1", name: "HS A", stage: "school", roles: ["design"], openToAnyEvent: true };
  const hs2 = { id: "hs2", name: "HS B", stage: "school", roles: ["frontend"], openToAnyEvent: true };

  assert.equal(Teams.scoreCandidate(uni, hs1).eligible, false);
  assert.equal(Teams.scoreCandidate(hs1, uni).eligible, false);
  assert.equal(Teams.scoreCandidate(hs1, hs2).eligible, true);
});

test("contacts stay hidden until accepted, third party cannot read contact, and not_going reopens spot", () => {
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

  // Accepting unlocks contact for A and B only, never for C
  state = store.respondTeamRequest(state.requests[0].id, "accepted", {
    viewerProfile: a,
    otherProfile: b,
  });
  assert.equal(Teams.canViewContact(a.id, b.id, state), true);
  assert.equal(Teams.canViewContact(b.id, a.id, state), true);
  assert.equal(Teams.canViewContact(c.id, a.id, state), false);
  assert.equal(Teams.canViewContact(c.id, b.id, state), false);
  assert.equal(state.teams[0].members.length, 2);

  // Marking not_going removes user_a from team and reopens the spot
  state = store.setEventStatus("hackcanada27", "not_going", a.id);
  assert.equal(state.teams[0].members.length, 1);
  assert.equal(state.teams[0].members[0].id, b.id);
});

test("friends and blocking update matching eligibility and state cleanly", () => {
  const store = Teams.createStore({ storage: memoryStorage() });
  const me = { id: "me", stage: "university", roles: ["backend"] };
  const target = { id: "hkr_1", name: "Sam", stage: "university", roles: ["design"], openToAnyEvent: true };

  let state = store.addFriend(target);
  assert.equal(state.friends.length, 1);
  const scoredFriend = Teams.scoreCandidate(me, target, {
    friends: new Set(state.friends.map((f) => f.id)),
  });
  assert.equal(scoredFriend.isFriend, true);
  assert.match(scoredFriend.reasons[0], /Already friends/i);

  state = store.blockUser(target.id);
  assert.equal(state.friends.length, 0);
  assert.equal(
    Teams.scoreCandidate(me, target, { blocked: state.blocks }).eligible,
    false,
  );
});

test("teamReputation aggregates member wins, hackathons, won events, skills, and schools", () => {
  const sampleTeams = Teams.sampleOpenTeams(["ev1", "ev2", "ev3"]);
  const kwShippers = sampleTeams[0];
  const rep = Teams.teamReputation(kwShippers);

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

test("Skill-Gap Matcher identifies missing roles and recommends best gap-filling hackers", () => {
  const sampleTeams = Teams.sampleOpenTeams(["ev1", "ev2", "ev3"]);
  const kwShippers = sampleTeams[0]; // Has Design & Frontend; needs Backend & AI
  const hackers = Teams.sampleHackers(["ev1", "ev2", "ev3"]);

  const { gaps, matches } = Teams.matchCandidatesForTeam(kwShippers, hackers, { limit: 3 });
  assert.ok(gaps.coveredRoles.includes("frontend"));
  assert.ok(gaps.coveredRoles.includes("design"));
  assert.ok(gaps.missingRoles.includes("backend"));
  assert.ok(gaps.missingRoles.includes("ai"));
  assert.ok(matches.length >= 1);
  // Top gap-filler should cover backend/ai (Marcus Tan at Waterloo!)
  assert.equal(matches[0].candidate.id, "hkr_marcus");
  assert.ok(matches[0].fillsRoles.includes("backend"));
  assert.ok(matches[0].fillsRoles.includes("ai"));
});

test("Squad Weekend Overlap Planner intersects member windows and enforces buffer", () => {
  const events = [
    {
      id: "ev_jan_a",
      title: "Winter Hack A",
      start: "2027-01-16",
      end: "2027-01-17",
      startUTC: "2027-01-16T05:00:00Z",
      endUTC: "2027-01-18T05:00:00Z",
      mode: "In person",
    },
    {
      id: "ev_jan_clash",
      title: "Clashing Hack B",
      start: "2027-01-17",
      end: "2027-01-18",
      startUTC: "2027-01-17T05:00:00Z",
      endUTC: "2027-01-19T05:00:00Z",
      mode: "In person",
    },
    {
      id: "ev_feb_ok",
      title: "Feb Hack C",
      start: "2027-02-06",
      end: "2027-02-07",
      startUTC: "2027-02-06T05:00:00Z",
      endUTC: "2027-02-08T05:00:00Z",
      mode: "In person",
    },
    {
      id: "ev_mar_busy",
      title: "March Hack D",
      start: "2027-03-20",
      end: "2027-03-21",
      startUTC: "2027-03-20T05:00:00Z",
      endUTC: "2027-03-22T05:00:00Z",
      mode: "In person",
    },
  ];

  const squad = [
    { id: "m1", name: "Alice", availableFrom: "2027-01-10", availableUntil: "2027-03-30" },
    { id: "m2", name: "Bob", availableFrom: "2027-01-10", availableUntil: "2027-02-20" },
  ];

  const plan = Teams.planSquadWeekends(events, squad, {
    bufferHours: 48,
    nowMs: Date.parse("2026-12-28T12:00:00Z"),
  });
  assert.deepEqual(plan.exportIds, ["ev_jan_a", "ev_feb_ok"]);
  assert.equal(plan.clashes.length, 1);
  assert.equal(plan.clashes[0].event.id, "ev_jan_clash");
  assert.equal(plan.partial.length, 1);
  assert.equal(plan.partial[0].event.id, "ev_mar_busy");
});

test("Hosted Organizer Application submits quickfill and organizer acceptance confirms team status", () => {
  const store = Teams.createStore({ storage: memoryStorage() });
  store.saveHostedApp("hackcanada27", {
    welcomeNote: "Welcome to Hack Canada!",
    teamSizeLimit: 4,
    requireResume: true,
    customQuestions: [{ id: "q1", label: "Favorite track?", required: true }],
  });
  const cfg = store.getHostedApp("hackcanada27");
  assert.equal(cfg.welcomeNote, "Welcome to Hack Canada!");
  assert.equal(cfg.requireResume, true);

  store.createTeam({
    name: "Waterloo Crew",
    eventId: "hackcanada27",
    creator: { id: "u1", name: "Ahaan", roles: ["ai"] },
  });

  let state = store.submitHostedApplication({
    eventId: "hackcanada27",
    applicantId: "u1",
    name: "Ahaan",
    email: "ahaan@uwaterloo.ca",
    school: "University of Waterloo",
    teamName: "Waterloo Crew",
    customAnswers: { q1: "AI Agents" },
  });
  assert.equal(state.submissions.length, 1);
  assert.equal(state.statuses.hackcanada27, "applied");

  state = store.reviewSubmission(state.submissions[0].id, "accepted");
  assert.equal(state.submissions[0].status, "accepted");
  assert.equal(state.statuses.hackcanada27, "accepted");
  assert.equal(state.verifiedAccepted.hackcanada27, true);
  assert.equal(state.teams[0].members[0].status, "accepted");
});
