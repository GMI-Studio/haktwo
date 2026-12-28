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
