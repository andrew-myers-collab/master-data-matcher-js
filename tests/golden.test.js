"use strict";
// Each golden case runs the same steps as the original and compares every output file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, tmpDir, runCli } = require("./helpers");

const GOLDEN = path.join(ROOT, "golden");
const cases = fs.readdirSync(GOLDEN).filter((n) => fs.statSync(path.join(GOLDEN, n)).isDirectory()).sort();

const jsonText = (s) => JSON.stringify(s);

for (const name of cases) {
  test(`golden case ${name}`, () => {
    const dir = path.join(GOLDEN, name);
    const out = path.join(tmpDir(), "out");
    const { steps } = JSON.parse(fs.readFileSync(path.join(dir, "case.json"), "utf8"));
    let stdout = "";
    for (const step of steps) {
      const args = step.map((a) => (a === "out" ? out : a.startsWith("input/") ? path.join(dir, a) : a));
      const res = runCli(args);
      assert.equal(res.code, 0, res.stderr);
      stdout += res.stdout;
    }
    const expDir = path.join(dir, "expected");
    const files = fs.readdirSync(expDir).filter((f) => f !== "stdout.txt").sort();
    assert.deepEqual(fs.readdirSync(out).sort(), files);
    assert.equal(stdout.split(out).join("out"), fs.readFileSync(path.join(expDir, "stdout.txt"), "utf8"));
    for (const f of files) {
      let actual = fs.readFileSync(path.join(out, f), "utf8");
      if (f === "stats.json") {
        for (const input of ["a.csv", "b.csv"]) {
          const abs = path.resolve(dir, "input", input);
          actual = actual.split(jsonText(abs).slice(1, -1)).join("input/" + input);
        }
      }
      assert.equal(actual, fs.readFileSync(path.join(expDir, f), "utf8"), f);
    }
  });
}

test("golden has at least 3 cases", () => {
  assert.ok(cases.length >= 3);
});
