"use strict";
// Input and option errors give exit code 2. Normal runs give 0.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, tmpDir, runCli, write, CUSTOMER_HEADER } = require("./helpers");

const A = path.join(ROOT, "samples", "customer", "customers_a.csv");
const B = path.join(ROOT, "samples", "customer", "customers_b.csv");
const match = (extra = [], a = A, b = B) => {
  const out = path.join(tmpDir(), "out");
  return runCli(["match", "--a", a, "--b", b, "--kind", "customer", "--out", out, ...extra]);
};

test("missing file gives exit code 2", () => {
  const res = match([], path.join(tmpDir(), "nope.csv"));
  assert.equal(res.code, 2);
  assert.match(res.stderr, /^error: file not found:/);
});

test("empty file gives exit code 2 with the missing columns", () => {
  const f = path.join(tmpDir(), "empty.csv");
  write(f, "");
  const res = match([], f);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /missing column\(s\) id, name/);
});

test("missing column gives exit code 2", () => {
  const f = path.join(tmpDir(), "c.csv");
  write(f, "id,name\nA,B\n");
  assert.equal(match([], f).code, 2);
});

test("duplicate id inside a list gives exit code 2", () => {
  const f = path.join(tmpDir(), "d.csv");
  write(f, CUSTOMER_HEADER + "A-1,N,,,,,,,,\nA-1,M,,,,,,,,\n");
  const res = match([], f);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /duplicate id A-1/);
});

test("empty id gives exit code 2", () => {
  const f = path.join(tmpDir(), "e.csv");
  write(f, CUSTOMER_HEADER + ",N,,,,,,,,\n");
  assert.match(match([], f).stderr, /empty id/);
});

test("ids shared across two lists give exit code 2 unless --allow-shared-ids is set", () => {
  const dir = tmpDir();
  write(path.join(dir, "a.csv"), CUSTOMER_HEADER + "K-1,Demo Co,1 Main St,Town,ZZ,12345,,,,\n");
  write(path.join(dir, "b.csv"), CUSTOMER_HEADER + "K-1,Demo Co,1 Main St,Town,ZZ,12345,,,,\n");
  const bad = match([], path.join(dir, "a.csv"), path.join(dir, "b.csv"));
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /ids must be unique across both lists, e.g. K-1/);
  assert.equal(match(["--allow-shared-ids"], path.join(dir, "a.csv"), path.join(dir, "b.csv")).code, 0);
});

test("bad threshold gives exit code 2", () => {
  assert.equal(match(["--auto", "70", "--review", "80"]).code, 2);
  assert.equal(match(["--auto", "101"]).code, 2);
  assert.equal(match(["--review", "-5"]).code, 2);
});

test("bad --max-block-pairs gives exit code 2", () => {
  assert.equal(match(["--max-block-pairs", "0"]).code, 2);
});

test("wrong option value or unknown option gives exit code 2", () => {
  assert.equal(match(["--country", "mx"]).code, 2);
  assert.equal(match(["--blank-city", "maybe"]).code, 2);
  assert.equal(match(["--auto", "high"]).code, 2);
  assert.equal(match(["--bogus"]).code, 2);
  assert.equal(match(["--max-block-pairs", "1.5"]).code, 2);
});

test("missing required option and unknown command give exit code 2", () => {
  assert.equal(runCli(["match", "--a", A]).code, 2);
  assert.equal(runCli(["frobnicate"]).code, 2);
  assert.equal(runCli([]).code, 2);
  assert.equal(runCli(["generate-sample", "--out", "x"]).code, 2);
});

test("a unique option prefix is accepted", () => {
  assert.equal(match(["--max-block", "5000"]).code, 0);
  assert.equal(match(["--max-block-pairs=5000"]).code, 0);
});

test("resolve without a prior match gives exit code 2", () => {
  const dir = tmpDir();
  write(path.join(dir, "d.csv"), "pair_id,decision\n");
  assert.equal(runCli(["resolve", "--out", path.join(dir, "none"), "--decisions", path.join(dir, "d.csv")]).code, 2);
});

test("resolve rejects an unknown pair id and a bad decision", () => {
  const dir = tmpDir();
  const out = path.join(dir, "out");
  assert.equal(runCli(["match", "--a", A, "--b", B, "--kind", "customer", "--out", out]).code, 0);
  write(path.join(dir, "d1.csv"), "pair_id,decision\nP999999,accept\n");
  const r1 = runCli(["resolve", "--out", out, "--decisions", path.join(dir, "d1.csv")]);
  assert.equal(r1.code, 2);
  assert.match(r1.stderr, /not in review_queue.csv/);
  const pid = fs.readFileSync(path.join(out, "review_queue.csv"), "utf8").split("\n")[1].split(",")[0];
  write(path.join(dir, "d2.csv"), `pair_id,decision\n${pid},maybe\n`);
  assert.equal(runCli(["resolve", "--out", out, "--decisions", path.join(dir, "d2.csv")]).code, 2);
});

test("evaluate with a missing truth file gives exit code 2", () => {
  const out = path.join(tmpDir(), "out");
  runCli(["match", "--a", A, "--b", B, "--kind", "customer", "--out", out]);
  assert.equal(runCli(["evaluate", "--out", out, "--truth", path.join(tmpDir(), "none.csv")]).code, 2);
});

test("the input files are never written", () => {
  const before = fs.readFileSync(A, "utf8");
  match();
  assert.equal(fs.readFileSync(A, "utf8"), before);
});

test("the demo exits 0, prints the summary, and writes the files", () => {
  const out = path.join(tmpDir(), "demo_out");
  const res = runCli(["demo", "--out", out]);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /AUTO 81, REVIEW 69, NONMATCH 732, clusters 81/);
  assert.match(res.stdout, /dedupe groups found 14 of 14, false merges 0/);
  assert.match(res.stdout, /accepted 69, rejected 0, matches now 150, clusters 150/);
  assert.ok(fs.existsSync(path.join(out, "match", "merge_plan.csv")));
});

test("the extended demo runs the Round 1 options", () => {
  const res = runCli(["demo", "--out", path.join(tmpDir(), "d"), "--extended"]);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /default options: error: ids must be unique across both lists, e\.g\. K-0001/);
  assert.match(res.stdout, /\+ blank city exclude\s+AUTO\s+29, REVIEW\s+1, precision 1\.0000, recall 1\.0000/);
});

test("committed sample files are the same files the golden cases use", () => {
  const g = (n) => fs.readFileSync(path.join(ROOT, "golden", "defects", "input", n), "utf8");
  assert.equal(g("a.csv"), fs.readFileSync(A, "utf8"));
  assert.equal(g("b.csv"), fs.readFileSync(B, "utf8"));
});
