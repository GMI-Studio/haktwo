"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../static/match.js"), "utf8");
const KEY = "haktwo.prefs.v1";

function start(localStorage = memory()) {
  const window = {};
  vm.runInNewContext(source, { window, localStorage });
  return window.HaktwoMatch;
}
function memory(data = {}) {
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => void (data[k] = String(v)),
  };
}
const M = start();
const same = (actual, expected) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
const empty = {
  country: "",
  city: "",
  mode: "",
  interests: "",
  availableFrom: "",
  availableUntil: "",
  level: "",
  travel: "",
  stage: "",
};
const prefs = (changes) => ({ ...empty, ...changes });
const event = (changes) => ({
  id: "a",
  title: "Build Weekend",
  start: "2027-02-06",
  end: "2027-02-07",
  endUTC: "2027-02-08T05:00:00+00:00",
  city: "Montréal",
  country: "CA",
  mode: "In person",
  topic: "General",
  application: { state: "open", asOf: "2026-12-28T12:00:00+00:00" },
  ...changes,
});
const reasons = (e, p) => [...M.score(event(e), prefs(p)).reasons];
const order = (events, p) => [...M.rank(events, prefs(p))].map((e) => e.id);

test("empty preferences rank and claim nothing", () => {
  same(M.load(), empty);
  assert.equal(M.active(empty), false);
  assert.equal(M.active(prefs({ city: " -- ", interests: ", ," })), false);
  same(M.score(event(), empty), { score: 0, reasons: [] });
  const list = [event({ id: "z" }), event({ id: "b" })];
  const ranked = M.rank(list, empty);
  assert.notEqual(ranked, list);
  assert.deepEqual([...ranked].map((e) => e.id), ["z", "b"]);
});

test("saves locally and reloads only clean values", () => {
  const storage = memory();
  const match = start(storage);
  const wanted = prefs({ country: "ca", city: " Montréal ", mode: "Online" });
  assert.equal(match.save({ ...wanted, extra: "x" }), true);
  same(match.load(), { ...wanted, country: "CA", city: "Montréal" });
});

test("bounds and validates hostile storage", () => {
  const load = (text) => start(memory({ [KEY]: text })).load();
  for (const text of ["{", "null", "[1]", '"x"', "x".repeat(5000)])
    same(load(text), empty);
  const p = load(
    JSON.stringify({
      country: "Canada",
      city: "c".repeat(500),
      mode: "Remote",
      interests: 7,
      availableFrom: "2027-02-30",
      availableUntil: "soon",
    }),
  );
  same(p, prefs({ city: "c".repeat(80) }));
});

test("blocked storage and reversed ranges report failure", () => {
  const blocked = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("full");
    },
  };
  same(start(blocked).load(), empty);
  assert.equal(start(blocked).save(empty), false);
  const storage = memory();
  const reversed = prefs({
    availableFrom: "2027-03-01",
    availableUntil: "2027-02-01",
  });
  assert.equal(start(storage).save(reversed), false);
  same(storage.data, {});
  assert.equal(M.active(reversed), false);
});

test("city and interests ignore accents and match whole words", () => {
  assert.deepEqual(reasons({}, { city: "montreal, QC" }), ["In Montréal"]);
  assert.deepEqual(reasons({ city: "New York" }, { city: "York" }), []);
  assert.deepEqual(reasons({ topic: "Maintenance" }, { interests: "ai" }), []);
  assert.deepEqual(reasons({ topic: "constructor" }, { interests: "x" }), []);
  assert.deepEqual(
    reasons({ topic: "Healthcare" }, { interests: "health, HEALTH" }),
    ["Topic: health"],
  );
  assert.deepEqual(
    reasons({ topic: "Artificial Intelligence" }, { interests: "AI" }),
    ["Topic: AI"],
  );
  assert.deepEqual(reasons({ title: "Santé Hacks" }, { interests: "sante" }), [
    "Title mentions sante",
  ]);
});

test("a city in another country does not match", () => {
  const p = { country: "CA", city: "London" };
  assert.deepEqual(reasons({ city: "London", country: "GB" }, p), []);
  assert.deepEqual(reasons({ city: "London" }, p), [
    "In London",
    "In your country",
  ]);
});

test("unknowns are stated, not guessed", () => {
  assert.deepEqual(
    reasons(
      { country: "", start: "", mode: "", application: undefined },
      { country: "CA", mode: "Online", availableFrom: "2027-01-01" },
    ),
    [
      "Event dates not confirmed",
      "Country not listed",
      "Format not listed",
      "Cutoff not published",
    ],
  );
  assert.deepEqual(reasons({ mode: "Hybrid" }, { mode: "Online" }), [
    "Hybrid · check remote and on-site options",
  ]);
});

test("date conflicts, closed and ended events sink", () => {
  const p = {
    interests: "ai",
    availableFrom: "2027-02-01",
    availableUntil: "2027-02-28",
  };
  const ai = { topic: "AI" };
  const list = [
    event({ ...ai, id: "ended", endUTC: "2026-12-01T00:00:00+00:00" }),
    event({
      ...ai,
      id: "closed",
      application: undefined,
      cutoffs: [{ status: "closed" }],
    }),
    event({ ...ai, id: "clash", start: "2027-02-28", end: "2027-03-01" }),
    event({ id: "open" }),
  ];
  assert.deepEqual(order(list, p), ["open", "clash", "closed", "ended"]);
  assert.equal(reasons(list[0], p)[0], "Event has ended");
  assert.equal(reasons(list[1], p)[0], "Applications closed");
  assert.equal(reasons(list[2], p)[0], "Runs past your dates");
  assert.equal(list[0].id, "ended", "input order is untouched");
});

test("ties are deterministic and bad input is survivable", () => {
  const list = [
    event({ id: "c" }),
    event({ id: "b" }),
    event({ id: "a", start: "2027-02-07" }),
  ];
  assert.deepEqual(order(list, { country: "CA" }), ["b", "c", "a"]);
  assert.deepEqual(order([...list].reverse(), { country: "CA" }), [
    "b",
    "c",
    "a",
  ]);
  assert.equal(M.rank(null, prefs({ country: "CA" })).length, 0);
  assert.equal(M.rank([null, {}], prefs({ country: "CA" })).length, 2);
});

const fit = (e, p) =>
  JSON.parse(JSON.stringify(M.fit(event(e), prefs(p))));
test("submission windows never establish attendance availability", () => {
  const listed = {
    dateKind: "submission",
    start: "2027-01-01",
    end: "2027-02-01",
    mode: "Online",
    topic: "Robotics",
  };
  const wanted = {
    interests: "Robotics",
    availableFrom: "2027-02-06",
    availableUntil: "2027-02-07",
  };
  assert.deepEqual(reasons(listed, wanted), [
    "Topic: Robotics",
    "Attendance dates unconfirmed",
  ]);
  assert.equal(fit(listed, wanted).roi, "medium");
});
const nothing = { roi: "", reasons: [] };
const beginner = {
  level: "beginner",
  travel: "city",
  city: "Waterloo",
  country: "CA",
};

test("old saved prefs load and new fields are validated", () => {
  const old = JSON.stringify({ country: "CA", city: "Waterloo" });
  same(
    start(memory({ [KEY]: old })).load(),
    prefs({ country: "CA", city: "Waterloo" }),
  );
  const storage = memory();
  const match = start(storage);
  assert.equal(match.save(prefs({ level: "advanced", travel: "moon" })), true);
  same(match.load(), prefs({ level: "advanced" }));
  assert.equal(M.active(prefs({ travel: "anywhere" })), true);
});

test("no profile, closed, ended or too little known gives no rating", () => {
  const rich = { city: "Waterloo", insight: { level: "beginner" } };
  assert.deepEqual(fit(rich, {}), nothing);
  assert.equal(fit(rich, beginner).roi, "high");
  assert.deepEqual(
    fit({ ...rich, application: { state: "closed" } }, beginner),
    nothing,
  );
  assert.deepEqual(
    fit({ ...rich, endUTC: "2026-12-01T00:00:00+00:00" }, beginner),
    nothing,
  );
  assert.deepEqual(fit({ city: "Waterloo" }, beginner), nothing);
  assert.deepEqual(fit({ city: "Boston", country: "US" }, beginner), nothing);
  assert.deepEqual(fit({}, { level: "beginner" }), nothing);
  assert.deepEqual(M.fit(null, prefs(beginner)).roi, "");
});

test("local beginner event beats a far advanced one", () => {
  const near = { city: "Waterloo", insight: { level: "beginner" } };
  const far = {
    city: "Zürich",
    country: "CH",
    insight: { level: "advanced", travel: "none" },
  };
  assert.deepEqual(fit(near, beginner), {
    roi: "high",
    reasons: ["In Waterloo", "Beginner friendly"],
  });
  assert.deepEqual(fit(far, beginner), {
    roi: "low",
    reasons: [
      "Beyond your travel range",
      "Expects specialist skill",
      "Far, travel not covered",
    ],
  });
});

test("travel covered or not changes the rating", () => {
  const p = { ...beginner, level: "advanced", travel: "anywhere" };
  const at = (travel) =>
    fit(
      {
        city: "Boston",
        country: "US",
        insight: { level: "advanced", travel },
      },
      p,
    );
  assert.deepEqual(at("covered"), {
    roi: "high",
    reasons: ["Travel covered", "Matches your level"],
  });
  assert.equal(at("none").roi, "medium");
  assert.equal(at("none").reasons[1], "Far, travel not covered");
  // Silence about travel is not free travel.
  assert.deepEqual(at(undefined), {
    roi: "medium",
    reasons: ["Matches your level", "Outside your country"],
  });
});

test("online events cost no travel", () => {
  const online = {
    mode: "Online",
    city: "Online",
    country: "",
    insight: { prizes: "$5,000 in prizes", travel: "none" },
  };
  assert.deepEqual(fit(online, beginner), {
    roi: "high",
    reasons: ["Online, no travel", "Prizes listed"],
  });
});

test("date clash and close deadline count against it", () => {
  const dated = {
    ...beginner,
    availableFrom: "2027-03-01",
    availableUntil: "2027-03-30",
  };
  assert.deepEqual(fit({ city: "Waterloo" }, dated), {
    roi: "low",
    reasons: ["Outside your dates", "In Waterloo"],
  });
  const closing = {
    city: "Waterloo",
    application: {
      state: "before",
      next: "hacker",
      asOf: "2026-12-28T12:00:00+00:00",
    },
    cutoffs: [{ id: "hacker", closesTo: "2026-12-30T04:59:00+00:00" }],
  };
  assert.deepEqual(fit(closing, beginner), {
    roi: "medium",
    reasons: ["In Waterloo", "Closes within 2 days"],
  });
});

test("rank follows the rating inside each group", () => {
  const p = { ...beginner, interests: "ai", travel: "country" };
  const list = [
    event({ id: "low", country: "US", topic: "Web3" }),
    event({ id: "unknown", country: "" }),
    event({ id: "medium", topic: "Web3" }),
    event({ id: "high", city: "Waterloo", topic: "AI" }),
    event({
      id: "closed",
      city: "Waterloo",
      topic: "AI",
      application: { state: "closed" },
    }),
  ];
  const ids = ["high", "medium", "unknown", "low", "closed"];
  assert.deepEqual(order(list, p), ids);
  assert.deepEqual(
    [...M.rank(list, prefs(p))].map((e) => M.fit(e, prefs(p)).roi),
    ["high", "medium", "", "low", ""],
  );
});

test("malformed insight is ignored field by field", () => {
  const p = { ...beginner, travel: "anywhere" };
  for (const insight of [
    null,
    undefined,
    "beginner",
    7,
    [],
    { level: "expert", travel: "free", prizes: 9, size: "500" },
    { size: Infinity },
    { size: -500 },
  ])
    assert.deepEqual(fit({ city: "Waterloo", insight }, p), nothing);
  assert.equal(
    fit({ city: "Waterloo", insight: { level: "x", size: 500 } }, p).roi,
    "high",
  );
});

test("who may enter decides the rating before anything else", () => {
  const p = { ...beginner, stage: "university" };
  const at = (insight, more = {}, by = p) =>
    fit(
      {
        eligibility: "Open to everyone",
        mode: "Online",
        city: "Online",
        ...more,
        insight: { level: "beginner", prizes: "Cash", ...insight },
      },
      by,
    );
  assert.equal(at({}).roi, "high");
  assert.deepEqual(at({ stage: "school" }).roi, "low");
  assert.equal(at({ stage: "school" }).reasons[0], "High school students only");
  assert.equal(at({ stage: "school" }, {}, { ...p, stage: "school" }).roi, "high");
  assert.equal(at({ stage: "university" }).roi, "high");
  assert.equal(at({ countries: ["IT"] }).reasons[0], "Only for people in Italy");
  assert.equal(at({ countries: ["IT"] }).roi, "low");
  assert.equal(at({ countries: ["CA", "US"] }).roi, "high");
  // Not knowing whether you can enter rules out a high rating.
  for (const doubt of [
    at({ stage: "school" }, {}, { ...p, stage: "" }),
    at({ stage: "university" }, {}, { ...p, stage: "" }),
    at({}, { eligibility: "Age 18+ from anywhere" }, { ...p, stage: "school" }),
    at({}, { eligibility: "" }, { ...p, stage: "school" }),
    at({}, { eligibility: "Any student" }, { ...p, stage: "other" }),
    at({ group: "Women and non-binary students" }),
    at({}, { eligibility: "MLH listing tags: Women Only" }),
  ])
    assert.equal(doubt.roi, "medium");
  assert.equal(at({}, { eligibility: "High school students" }).roi, "low");
  assert.equal(at({}, { eligibility: "Ages 13 to 18" }).roi, "high");
  assert.equal(at({ countries: "IT", group: 5 }).roi, "high");
  assert.deepEqual(
    at({}, { mode: "In person", city: "Lahore", country: "PK" }, { level: "beginner" })
      .reasons[0],
    "Add your country to compare travel",
  );
});

test("a hybrid event abroad is not rated as if it were local", () => {
  const abroad = {
    mode: "Hybrid",
    city: "Hong Kong",
    country: "HK",
    insight: { level: "beginner", prizes: "Cash" },
  };
  const { roi, reasons } = fit(abroad, { ...beginner, travel: "anywhere" });
  assert.equal(roi, "medium");
  assert.ok(reasons.includes("On-site part is abroad"));
});
