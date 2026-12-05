"use strict";
// One or more tests per rule ID: FLR1, FLR2, VET1, AUTO, REVIEW, NAME_GUARD, FEW_COMPONENTS, LOST_ASSIGNMENT.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../src/scoring");
const { assignOneToOne, survivorship, mergePlan } = require("../src/engine");
const { tmpDir, runCli, write, CUSTOMER_HEADER, cust } = require("./helpers");

const base = { name: "Zed Corp", address1: "5 Main St", city: "Town", state: "MN", postal: "11111", phone: "770-555-0143" };

test("FLR1 PHONE_POSTAL fires when phone and ZIP are equal", () => {
  const a = cust({ ...base });
  const b = cust({ name: "Totally Other", address1: "9 Far Rd", city: "Elsewhere", state: "MN", postal: "11111", phone: "770-555-0143" });
  const sc = S.scoreCustomer(a, b);
  assert.ok(sc.reasons.includes("PHONE_POSTAL"));
  assert.ok(sc.score >= 75);
});

test("FLR1 does not fire when the ZIP differs", () => {
  const sc = S.scoreCustomer(cust({ ...base }), cust({ ...base, postal: "22222" }));
  assert.ok(!sc.reasons.includes("PHONE_POSTAL"));
});

test("FLR2 TAXID_EQUAL lifts the score to 75 and does not fire for different ids", () => {
  const a = cust({ name: "Alpha Co", tax_id: "11-1111111" });
  const b = cust({ name: "Zzzz Qqqq", tax_id: "111111111" });
  const sc = S.scoreCustomer(a, b);
  assert.deepEqual(sc.reasons, ["TAXID_EQUAL"]);
  assert.ok(sc.score >= 75);
  assert.deepEqual(S.scoreCustomer(a, cust({ name: "Zzzz", tax_id: "222222222" })).reasons, ["TAXID_CONFLICT"]);
});

test("VET1 TAXID_CONFLICT caps the score at 60 and blocks AUTO", () => {
  const a = cust({ ...base, tax_id: "11-1111111" });
  const b = cust({ ...base, tax_id: "22-2222222" });
  const sc = S.scoreCustomer(a, b);
  assert.ok(sc.score <= 60);
  assert.equal(S.decide(sc)[0], "NONMATCH");
});

test("AUTO needs S >= 92, name >= 0.85, two components, and no veto", () => {
  const sc = { score: 95, name_sim: 0.9, components: 2, reasons: [] };
  assert.deepEqual(S.decide(sc), ["AUTO", []]);
  assert.equal(S.decide({ ...sc, score: 91.9 })[0], "REVIEW");
});

test("REVIEW and NONMATCH thresholds follow the options", () => {
  const sc = { score: 80, name_sim: 0.5, components: 3, reasons: [] };
  assert.equal(S.decide(sc)[0], "REVIEW");
  assert.equal(S.decide(sc, 92, 85)[0], "NONMATCH");
  assert.equal(S.decide(sc, 80, 70)[0], "REVIEW");
});

test("NAME_GUARD tells why AUTO failed on a weak name", () => {
  assert.deepEqual(S.decide({ score: 95, name_sim: 0.5, components: 2, reasons: [] }), ["REVIEW", ["NAME_GUARD"]]);
});

test("FEW_COMPONENTS tells why AUTO failed with one component", () => {
  assert.deepEqual(S.decide({ score: 100, name_sim: 1, components: 1, reasons: [] }), ["REVIEW", ["FEW_COMPONENTS"]]);
});

test("LOST_ASSIGNMENT moves the second use of a record to REVIEW", () => {
  const mk = (id_a, id_b) => ({ id_a, id_b, decision: "AUTO", reasons: [] });
  const scored = [mk("A1", "B1"), mk("A1", "B2"), mk("A2", "B1")];
  assignOneToOne(scored);
  assert.deepEqual(scored.map((p) => p.decision), ["AUTO", "REVIEW", "REVIEW"]);
  assert.deepEqual(scored[1].reasons, ["LOST_ASSIGNMENT"]);
});

test("survivor has most filled fields, then earliest created, then lowest id", () => {
  const a = cust({ id: "X-2", name: "N", created: "2020-01-01" });
  const b = cust({ id: "X-1", name: "N", phone: "770-555-0143", created: "2021-01-01" });
  const c = cust({ id: "X-3", name: "N", phone: "770-555-0143", created: "2019-01-01" });
  assert.deepEqual(survivorship([a, b, c], "customer"), ["X-3", []]);
  const d = cust({ id: "X-0", name: "N", phone: "770-555-0143", created: "2019-01-01" });
  assert.equal(survivorship([c, d], "customer")[0], "X-0");
  assert.deepEqual(survivorship([a, c], "customer"), ["X-3", []]);
});

test("merge plan lists KEEP first, then MERGE rows, and the fields taken", () => {
  const a = cust({ id: "X-1", name: "N", created: "2020-01-01" });
  const b = cust({ id: "X-2", name: "N", phone: "770-555-0143", email: "e@example.test", created: "2021-01-01" });
  const recs = new Map([[a.id, a], [b.id, b]]);
  assert.deepEqual(mergePlan([["X-1", "X-2"]], recs, "customer"), [
    ["C00001", "X-2", "X-2", "KEEP", ""],
    ["C00001", "X-2", "X-1", "MERGE", ""],
  ]);
});

test("dedupe through the CLI finds a planted duplicate and writes the merge plan", () => {
  const dir = tmpDir();
  write(path.join(dir, "a.csv"), CUSTOMER_HEADER +
    "D-1,Demo Parts Inc,1 Test Way,Sampletown,ZZ,12345,555-555-0111,,,2020-01-01\n" +
    "D-2,DEMO PARTS,1 Test Way,Sampletown,ZZ,12345,555-555-0111,x@example.test,,2021-01-01\n" +
    "D-3,Other Thing Ltd,8 Odd Road,Elsewhere,YY,99999,555-555-0188,,,2021-01-01\n");
  const res = runCli(["match", "--a", path.join(dir, "a.csv"), "--kind", "customer", "--out", path.join(dir, "out")]);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /mode dedupe, kind customer: A=3 rows/);
  assert.match(fs.readFileSync(path.join(dir, "out", "merge_plan.csv"), "utf8"), /C00001,D-2,D-2,KEEP,/);
});
