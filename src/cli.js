"use strict";
// Command line: match, resolve, evaluate, demo.
const fs = require("node:fs");
const path = require("node:path");
const { InputError, readCsv, writeCsv } = require("./csv");
const { MERGE_HEADER_SHARED, runEvaluate, runMatch, runResolve } = require("./engine");
const { fixed } = require("./pyfmt");

const SAMPLES = path.join(__dirname, "..", "samples");
const ROUND1_SEED = 21;

class UsageError extends Error {}

const FLOAT_RE = /^\s*[+-]?(\d+\.?\d*([eE][+-]?\d+)?|\.\d+([eE][+-]?\d+)?|inf|infinity|nan)\s*$/i;
const INT_RE = /^\s*[+-]?\d+\s*$/;

// Option tables. type: "str", "float", "int", or "flag".
const COMMANDS = {
  match: {
    a: { type: "str", required: true },
    b: { type: "str" },
    kind: { type: "str", required: true, choices: ["customer", "item"] },
    out: { type: "str", required: true },
    auto: { type: "float", default: 92.0 },
    review: { type: "float", default: 75.0 },
    "max-block-pairs": { type: "int", default: 5000 },
    "dotted-suffix": { type: "flag" },
    "blank-city": { type: "str", choices: ["legacy", "exclude"], default: "legacy" },
    "allow-shared-ids": { type: "flag" },
    country: { type: "str", choices: ["us", "ca"], default: "us" },
  },
  resolve: { out: { type: "str", required: true }, decisions: { type: "str", required: true } },
  evaluate: { out: { type: "str", required: true }, truth: { type: "str", required: true } },
  demo: { out: { type: "str", default: "demo_out" }, extended: { type: "flag" } },
};

function convert(name, spec, text) {
  if (spec.type === "float") {
    if (!FLOAT_RE.test(text)) throw new UsageError(`argument --${name}: invalid float value: '${text}'`);
    return Number(text.trim().replace(/^([+-]?)inf$/i, "$1Infinity"));
  }
  if (spec.type === "int") {
    if (!INT_RE.test(text)) throw new UsageError(`argument --${name}: invalid int value: '${text}'`);
    return parseInt(text, 10);
  }
  if (spec.choices && !spec.choices.includes(text)) {
    throw new UsageError(`argument --${name}: invalid choice: '${text}' (choose from ${spec.choices.map((c) => `'${c}'`).join(", ")})`);
  }
  return text;
}

// Parse the options of one command. Long options only. A unique prefix is accepted.
function parseOptions(command, argv) {
  const table = COMMANDS[command];
  const values = {};
  for (const [name, spec] of Object.entries(table)) if ("default" in spec) values[name] = spec.default;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new UsageError(`unrecognized arguments: ${arg}`);
    const eq = arg.indexOf("=");
    const given = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    let name = given in table ? given : null;
    if (!name) {
      const found = Object.keys(table).filter((n) => n.startsWith(given));
      if (found.length > 1) throw new UsageError(`ambiguous option: --${given} could match ${found.map((n) => "--" + n).join(", ")}`);
      if (!found.length) throw new UsageError(`unrecognized arguments: ${arg}`);
      name = found[0];
    }
    const spec = table[name];
    if (spec.type === "flag") {
      if (eq >= 0) throw new UsageError(`argument --${name}: ignored explicit argument '${arg.slice(eq + 1)}'`);
      values[name] = true;
      continue;
    }
    let text;
    if (eq >= 0) text = arg.slice(eq + 1);
    else {
      const next = argv[i + 1];
      const isValue = next !== undefined && (!next.startsWith("-") || /^-\d+$|^-\d*\.\d+$/.test(next));
      if (!isValue) throw new UsageError(`argument --${name}: expected one argument`);
      text = next;
      i++;
    }
    values[name] = convert(name, spec, text);
  }
  const missing = Object.entries(table).filter(([n, s]) => s.required && !(n in values)).map(([n]) => "--" + n);
  if (missing.length) throw new UsageError(`the following arguments are required: ${missing.join(", ")}`);
  return values;
}

function printMatch(res, out) {
  const s = res.stats;
  console.log(`mode ${s.mode}, kind ${s.kind}: A=${s.n_a} rows${s.n_b === null ? "" : `, B=${s.n_b} rows`}`);
  console.log(`candidates ${s.candidates}, reduction ratio ${fixed(s.reduction_ratio.value, 4)}, blocks skipped ${s.blocks_skipped}`);
  console.log(`AUTO ${s.auto}, REVIEW ${s.review}, NONMATCH ${s.nonmatch}, clusters ${s.clusters}`);
  console.log(`wrote scored_pairs.csv, matches.csv, review_queue.csv, merge_plan.csv, stats.json to ${out}`);
}

function printEval(res) {
  if (res.mode === "dedupe") {
    console.log(`dedupe groups found ${res.groups_found} of ${res.groups_expected}, false merges ${res.false_merges}`);
  }
  console.log(`auto precision ${fixed(res.auto_precision, 4)}, recall (AUTO+REVIEW) ${fixed(res.recall, 4)}, review rate ${fixed(res.review_rate, 4)}`);
}

function showPairs(title, pairs) {
  console.log(title);
  for (const p of pairs) {
    console.log(`  ${p.pair_id}  ${p.id_a} ~ ${p.id_b}  score ${fixed(p.score, 1).padStart(5)}  ${p.reasons.join(";") || "-"}`);
  }
}

function copySample(from, to, names) {
  fs.mkdirSync(to, { recursive: true });
  for (const n of names) fs.copyFileSync(path.join(SAMPLES, from, n), path.join(to, n));
}

function listFiles(folders) {
  for (const folder of folders) for (const name of fs.readdirSync(folder).sort()) console.log("  " + path.join(folder, name));
}

function demo(out) {
  const sample = path.join(out, "sample");
  const two = path.join(out, "match");
  const dedupe = path.join(out, "dedupe");
  const decisions = path.join(out, "decisions.csv");
  console.log("== 1. load sample (seed 11, committed files)");
  copySample("customer", sample, ["customers_a.csv", "customers_b.csv", "truth.csv", "truth_dedupe.csv"]);
  const a = path.join(sample, "customers_a.csv");
  const b = path.join(sample, "customers_b.csv");
  console.log(`input sizes: A=${readCsv(a).length} rows, B=${readCsv(b).length} rows`);
  console.log("\n== 2. match A to B");
  const res = runMatch(a, b, "customer", two);
  printMatch(res, two);
  showPairs("sample AUTO pairs:", res.pairs.filter((p) => p.decision === "AUTO").slice(0, 5));
  showPairs("top REVIEW pairs:", res.pairs.filter((p) => p.decision === "REVIEW").slice(0, 5));
  printEval(runEvaluate(two, path.join(sample, "truth.csv")));
  console.log("\n== 3. match A to itself (dedupe)");
  printMatch(runMatch(a, null, "customer", dedupe), dedupe);
  printEval(runEvaluate(dedupe, path.join(sample, "truth_dedupe.csv")));
  console.log("\n== 4. resolve (scripted steward: accept TAXID_EQUAL or PHONE_POSTAL, reject the rest)");
  const queue = res.pairs.filter((p) => p.decision === "REVIEW");
  writeCsv(decisions, ["pair_id", "decision"], queue.map((p) => [
    p.pair_id, p.reasons.includes("TAXID_EQUAL") || p.reasons.includes("PHONE_POSTAL") ? "accept" : "reject"]));
  const r = runResolve(two, decisions);
  console.log(`accepted ${r.accepted}, rejected ${r.rejected}, matches now ${r.matches}, clusters ${r.clusters}`);
  console.log("\n== 5. evaluate after resolve");
  printEval(runEvaluate(two, path.join(sample, "truth.csv")));
  console.log("\nfiles written:");
  listFiles([sample, two, dedupe]);
  console.log("  " + decisions);
}

// Round 1 options on a small Canadian sample.
function demoExtended(out) {
  const sample = path.join(out, "sample_round1");
  const resDir = path.join(out, "round1");
  console.log(`\n== extended: Round 1 options (Canadian sample, seed ${ROUND1_SEED})`);
  copySample("round1", sample, ["round1_a.csv", "round1_b.csv", "round1_truth.csv"]);
  const a = path.join(sample, "round1_a.csv");
  const b = path.join(sample, "round1_b.csv");
  const truth = path.join(sample, "round1_truth.csv");
  console.log(`input sizes: A=${readCsv(a).length} rows, B=${readCsv(b).length} rows; both lists use the ids K-0001 and up`);
  try {
    runMatch(a, b, "customer", resDir, { country: "ca" });
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    console.log(`default options: error: ${err.message}`);
  }
  const steps = [
    ["shared ids + country ca", {}],
    ["+ dotted suffix", { dottedSuffix: true }],
    ["+ blank city exclude", { dottedSuffix: true, blankCity: "exclude" }],
  ];
  for (const [label, extra] of steps) {
    const res = runMatch(a, b, "customer", resDir, { country: "ca", allowSharedIds: true, ...extra });
    const ev = runEvaluate(resDir, truth);
    console.log(`${label.padEnd(26)} AUTO ${String(res.stats.auto).padStart(3)}, REVIEW ${String(res.stats.review).padStart(3)}, precision ${fixed(ev.auto_precision, 4)}, recall ${fixed(ev.recall, 4)}`);
  }
  console.log("merge_plan.csv header: " + MERGE_HEADER_SHARED.join(","));
  console.log("files written:");
  listFiles([resDir]);
}

const USAGE = "usage: cli.js {match,resolve,evaluate,demo} [options]";

// Run one command line. Returns the exit code: 0 = OK, 2 = usage or input error.
function main(argv) {
  const [command, ...rest] = argv;
  if (command === "-h" || command === "--help") {
    console.log(USAGE);
    return 0;
  }
  try {
    if (command === "generate-sample") throw new UsageError("generate-sample is not ported; use the files in samples/");
    if (!command || !(command in COMMANDS)) {
      throw new UsageError(command ? `argument command: invalid choice: '${command}' (choose from 'match', 'resolve', 'evaluate', 'demo')` : "the following arguments are required: command");
    }
    const o = parseOptions(command, rest);
    if (command === "match") {
      printMatch(runMatch(o.a, o.b, o.kind, o.out, {
        auto: o.auto, review: o.review, maxBlockPairs: o["max-block-pairs"], dottedSuffix: !!o["dotted-suffix"],
        blankCity: o["blank-city"], allowSharedIds: !!o["allow-shared-ids"], country: o.country,
      }), o.out);
    } else if (command === "resolve") {
      const r = runResolve(o.out, o.decisions);
      console.log(`accepted ${r.accepted}, rejected ${r.rejected}, matches ${r.matches}, clusters ${r.clusters}`);
    } else if (command === "evaluate") {
      printEval(runEvaluate(o.out, o.truth));
    } else {
      demo(o.out);
      if (o.extended) demoExtended(o.out);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(USAGE + "\nmaster_data_matcher: error: " + err.message);
      return 2;
    }
    if (err instanceof InputError) {
      console.error("error: " + err.message);
      return 2;
    }
    throw err;
  }
  return 0;
}

module.exports = { main, parseOptions };
