"use strict";
// Match, assignment, clusters, survivorship, resolve, and evaluate.
const fs = require("node:fs");
const path = require("node:path");
const { InputError, readCsv, readHeader, writeCsv, isFile } = require("./csv");
const { candidatePairs, reductionRatio, cmp } = require("./blocking");
const { prepare } = require("./normalize");
const { decide, scorePair } = require("./scoring");
const { fixed, roundTo, Float, toJson } = require("./pyfmt");

const COLUMNS = {
  customer: ["id", "name", "address1", "city", "state", "postal", "phone", "email", "tax_id", "created"],
  item: ["id", "description", "mfr_part", "uom", "created"],
};
const SURVIVOR_FIELDS = {
  customer: ["name", "address1", "city", "state", "postal", "phone", "email", "tax_id"],
  item: ["description", "mfr_part", "uom"],
};
const PAIR_HEADER = ["pair_id", "id_a", "id_b", "score", "name_sim", "addr_sim", "phone_sim", "components", "decision", "reasons"];
const REVIEW_HEADER = ["pair_id", "id_a", "id_b", "score", "name_sim", "addr_sim", "phone_sim", "reasons"];
const MATCH_HEADER = ["pair_id", "id_a", "id_b", "score", "reasons"];
const MERGE_HEADER = ["cluster_id", "survivor_id", "member_id", "action", "fields_taken_from_others"];
const MERGE_HEADER_SHARED = [...MERGE_HEADER.slice(0, 3), "list", ...MERGE_HEADER.slice(3)];

// Record keys. With shared ids a key is "A\u0001<id>" or "B\u0001<id>"; sort order equals (list, id).
const keyOf = (tag, id) => (tag ? tag + "\u0001" + id : id);
const plainId = (key) => (key.includes("\u0001") ? key.slice(2) : key);
const tagOf = (key) => key[0];

function writeJson(file, data) {
  fs.writeFileSync(file, toJson(data) + "\n", "utf8");
}

// Read one list. With tag ("A" or "B"), each record key carries the list.
function loadRecords(file, kind, opts = {}, tag = null) {
  const rows = readCsv(file, COLUMNS[kind]);
  const seen = new Set();
  return rows.map((row) => {
    const raw = {};
    for (const c of COLUMNS[kind]) raw[c] = (row[c] || "").trim();
    if (!raw.id) throw new InputError(`${file}: empty id`);
    if (seen.has(raw.id)) throw new InputError(`${file}: duplicate id ${raw.id}`);
    seen.add(raw.id);
    const rec = prepare(raw, kind, opts);
    rec.id = keyOf(tag, raw.id);
    return rec;
  });
}

const fmt = (x) => (x === null ? "" : fixed(x, 4));

function scoreCandidates(pairs, recs, kind, auto, review, blankCity) {
  const scored = pairs.map(([ia, ib]) => {
    const sc = scorePair(recs.get(ia), recs.get(ib), kind, blankCity);
    const [decision, reasons] = decide(sc, auto, review);
    return { ...sc, id_a: ia, id_b: ib, decision, reasons };
  });
  scored.sort((p, q) => q.score - p.score || cmp(p.id_a, q.id_a) || cmp(p.id_b, q.id_b));
  return scored;
}

// Keep AUTO pairs one-to-one. The input is sorted by (score desc, id_a, id_b).
function assignOneToOne(scored) {
  const usedA = new Set();
  const usedB = new Set();
  for (const p of scored) {
    if (p.decision !== "AUTO") continue;
    if (usedA.has(p.id_a) || usedB.has(p.id_b)) {
      p.decision = "REVIEW";
      p.reasons.push("LOST_ASSIGNMENT");
    } else {
      usedA.add(p.id_a);
      usedB.add(p.id_b);
    }
  }
}

// Union-find over edges. Returns sorted clusters of 2 or more ids.
function clusters(edges) {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const [x, y] of edges) {
    const rx = find(x), ry = find(y);
    if (rx !== ry) parent.set(rx > ry ? rx : ry, rx > ry ? ry : rx);
  }
  const groups = new Map();
  for (const x of [...parent.keys()]) {
    const root = find(x);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(x);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort(cmp)).sort((p, q) => cmp(p[0], q[0]));
}

// Most common non-empty value. A tie goes to the smallest string.
function fillValue(members, field) {
  const counts = new Map();
  for (const r of members) if (r[field]) counts.set(r[field], (counts.get(r[field]) || 0) + 1);
  let best = "";
  let bestCount = 0;
  for (const [v, n] of counts) if (n > bestCount || (n === bestCount && v < best)) [best, bestCount] = [v, n];
  return best;
}

// Returns [survivor id, {field: value filled from other members}].
function survivorship(members, kind) {
  const fields = SURVIVOR_FIELDS[kind];
  const rank = (r) => [-fields.filter((f) => r[f]).length, r.created || "9999-99-99", r.id];
  const less = (a, b) => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return false;
  };
  const survivor = members.reduce((best, m) => (less(m, best) ? m : best));
  const taken = [];
  for (const f of fields) {
    if (!survivor[f]) {
      const value = fillValue(members, f);
      if (value) taken.push(f);
    }
  }
  return [survivor.id, taken];
}

// One row per record in each cluster. With shared, a list column follows member_id.
function mergePlan(edges, recs, kind, shared = false) {
  const row = (cid, survivor, member, action, taken) =>
    shared ? [cid, plainId(survivor), plainId(member), tagOf(member), action, taken] : [cid, survivor, member, action, taken];
  const rows = [];
  clusters(edges).forEach((group, i) => {
    const [survivor, taken] = survivorship(group.map((x) => recs.get(x)), kind);
    const cid = "C" + String(i + 1).padStart(5, "0");
    rows.push(row(cid, survivor, survivor, "KEEP", taken.join(";")));
    for (const m of group) if (m !== survivor) rows.push(row(cid, survivor, m, "MERGE", ""));
  });
  return rows;
}

function runMatch(aPath, bPath, kind, out, o = {}) {
  const { auto = 92.0, review = 75.0, maxBlockPairs = 5000, dottedSuffix = false, blankCity = "legacy", allowSharedIds = false, country = "us" } = o;
  if (!COLUMNS[kind]) throw new InputError("kind must be customer or item");
  if (blankCity !== "legacy" && blankCity !== "exclude") throw new InputError("--blank-city must be legacy or exclude");
  if (country !== "us" && country !== "ca") throw new InputError("--country must be us or ca");
  if (!(0 <= review && review <= auto && auto <= 100)) throw new InputError("thresholds must satisfy 0 <= review <= auto <= 100");
  if (maxBlockPairs < 1) throw new InputError("--max-block-pairs must be 1 or more");
  const shared = !!(allowSharedIds && bPath);
  const opts = { dotted_suffix: dottedSuffix, country };
  const recsA = loadRecords(aPath, kind, opts, shared ? "A" : null);
  const recsB = bPath ? loadRecords(bPath, kind, opts, shared ? "B" : null) : null;
  if (recsB !== null && !shared) {
    const idsA = new Set(recsA.map((r) => r.id));
    const overlap = recsB.map((r) => r.id).filter((id) => idsA.has(id)).sort(cmp);
    if (overlap.length) throw new InputError(`ids must be unique across both lists, e.g. ${overlap[0]}`);
  }
  const recs = new Map([...recsA, ...(recsB || [])].map((r) => [r.id, r]));
  const { pairs, skipped } = candidatePairs(recsA, recsB, kind, maxBlockPairs);
  const scored = scoreCandidates(pairs, recs, kind, auto, review, blankCity);
  if (recsB !== null) assignOneToOne(scored);
  const kept = scored.filter((p) => p.score >= 50 || p.decision !== "NONMATCH");
  kept.forEach((p, i) => {
    p.pair_id = "P" + String(i + 1).padStart(6, "0");
  });
  const edges = kept.filter((p) => p.decision === "AUTO").map((p) => [p.id_a, p.id_b]);
  if (shared) {
    // Outputs show the plain ids. The keys stay for the merge plan only.
    for (const p of scored) [p.id_a, p.id_b] = [plainId(p.id_a), plainId(p.id_b)];
  }
  const autoPairs = kept.filter((p) => p.decision === "AUTO");
  const reviewPairs = kept.filter((p) => p.decision === "REVIEW");

  fs.mkdirSync(out, { recursive: true });
  writeCsv(path.join(out, "scored_pairs.csv"), PAIR_HEADER, kept.map((p) => [
    p.pair_id, p.id_a, p.id_b, fixed(p.score, 1), fmt(p.name_sim), fmt(p.addr_sim), fmt(p.phone_sim),
    p.components, p.decision, p.reasons.join(";")]));
  writeCsv(path.join(out, "matches.csv"), MATCH_HEADER, autoPairs.map((p) => [p.pair_id, p.id_a, p.id_b, fixed(p.score, 1), p.reasons.join(";")]));
  writeCsv(path.join(out, "review_queue.csv"), REVIEW_HEADER, reviewPairs.map((p) => [
    p.pair_id, p.id_a, p.id_b, fixed(p.score, 1), fmt(p.name_sim), fmt(p.addr_sim), fmt(p.phone_sim), p.reasons.join(";")]));
  const plan = mergePlan(edges, recs, kind, shared);
  writeCsv(path.join(out, "merge_plan.csv"), shared ? MERGE_HEADER_SHARED : MERGE_HEADER, plan);

  const nA = recsA.length;
  const nB = recsB === null ? null : recsB.length;
  const stats = {
    kind,
    mode: recsB === null ? "dedupe" : "two-list",
    inputs: { a: path.resolve(aPath), b: bPath ? path.resolve(bPath) : "" },
    n_a: nA,
    n_b: nB,
    candidates: pairs.length,
    reduction_ratio: new Float(roundTo(reductionRatio(pairs.length, nA, nB), 6)),
    blocks_skipped: skipped,
    thresholds: { auto: new Float(auto), review: new Float(review), max_block_pairs: maxBlockPairs },
    auto: autoPairs.length,
    review: reviewPairs.length,
    nonmatch: pairs.length - autoPairs.length - reviewPairs.length,
    scored_pairs: kept.length,
    clusters: new Set(plan.map((r) => r[0])).size,
  };
  const options = {};
  if (shared) options.allow_shared_ids = true;
  if (blankCity !== "legacy") options.blank_city = blankCity;
  if (country !== "us") options.country = country;
  if (dottedSuffix) options.dotted_suffix = true;
  if (Object.keys(options).length) stats.options = options;
  writeJson(path.join(out, "stats.json"), stats);
  return { stats, pairs: kept, scored, candidates: pairs };
}

function runResolve(out, decisionsPath) {
  const statsPath = path.join(out, "stats.json");
  if (!isFile(statsPath)) throw new InputError(`file not found: ${statsPath} (run match first)`);
  const stats = JSON.parse(fs.readFileSync(statsPath, "utf8"));
  const kind = stats.kind;
  const shared = !!(stats.options && stats.options.allow_shared_ids);
  const recs = new Map(loadRecords(stats.inputs.a, kind, {}, shared ? "A" : null).map((r) => [r.id, r]));
  if (stats.inputs.b) for (const r of loadRecords(stats.inputs.b, kind, {}, shared ? "B" : null)) recs.set(r.id, r);
  const scored = readCsv(path.join(out, "scored_pairs.csv"), PAIR_HEADER);
  const queue = new Map(readCsv(path.join(out, "review_queue.csv"), REVIEW_HEADER).map((r) => [r.pair_id, r]));
  const decisions = readCsv(decisionsPath, ["pair_id", "decision"]);
  const accepted = [];
  for (const d of decisions) {
    const pid = d.pair_id.trim();
    const choice = d.decision.trim().toLowerCase();
    if (!queue.has(pid)) throw new InputError(`${decisionsPath}: pair_id ${pid} is not in review_queue.csv`);
    if (choice !== "accept" && choice !== "reject") throw new InputError(`${decisionsPath}: decision for ${pid} must be accept or reject`);
    if (choice === "accept") accepted.push(pid);
  }
  const rows = scored.filter((p) => p.decision === "AUTO").map((p) => [p.pair_id, p.id_a, p.id_b, p.score, p.reasons]);
  for (const pid of [...new Set(accepted)].sort(cmp)) {
    const q = queue.get(pid);
    rows.push([pid, q.id_a, q.id_b, q.score, [q.reasons, "ACCEPTED"].filter(Boolean).join(";")]);
  }
  rows.sort((p, q) => cmp(p[0], q[0]));
  writeCsv(path.join(out, "matches.csv"), MATCH_HEADER, rows);
  const edges = rows.map((r) => (shared ? [keyOf("A", r[1]), keyOf("B", r[2])] : [r[1], r[2]]));
  const plan = mergePlan(edges, recs, kind, shared);
  writeCsv(path.join(out, "merge_plan.csv"), shared ? MERGE_HEADER_SHARED : MERGE_HEADER, plan);
  return {
    accepted: new Set(accepted).size,
    rejected: decisions.length - accepted.length,
    matches: rows.length,
    clusters: new Set(plan.map((r) => r[0])).size,
  };
}

function runEvaluate(out, truthPath) {
  if (!isFile(truthPath)) throw new InputError(`file not found: ${truthPath}`);
  const header = readHeader(truthPath);
  const scored = readCsv(path.join(out, "scored_pairs.csv"), PAIR_HEADER);
  const matches = readCsv(path.join(out, "matches.csv"), MATCH_HEADER);
  const queue = readCsv(path.join(out, "review_queue.csv"), REVIEW_HEADER);
  const nAuto = scored.filter((p) => p.decision === "AUTO").length;
  const nReview = scored.filter((p) => p.decision === "REVIEW").length;
  const reviewRate = nAuto + nReview ? nReview / (nAuto + nReview) : 0.0;
  let shared = false;
  const statsPath = path.join(out, "stats.json");
  if (isFile(statsPath)) {
    const st = JSON.parse(fs.readFileSync(statsPath, "utf8"));
    shared = !!(st.options && st.options.allow_shared_ids);
  }
  // With shared ids a pair is ordered (id in A, id in B). Otherwise the order does not matter.
  const key = shared ? (x, y) => x + "\u0000" + y : (x, y) => (x <= y ? x + "\u0000" + y : y + "\u0000" + x);
  const auto = new Set(matches.map((m) => key(m.id_a, m.id_b)));
  const flagged = new Set([...auto, ...queue.map((q) => key(q.id_a, q.id_b))]);
  let truth;
  let result;
  if (header.includes("cluster")) {
    const rows = readCsv(truthPath, ["id", "cluster"]);
    const groups = new Map();
    for (const r of rows) {
      if (!groups.has(r.cluster)) groups.set(r.cluster, new Set());
      groups.get(r.cluster).add(r.id);
    }
    truth = new Set();
    for (const g of groups.values()) for (const x of g) for (const y of g) if (x < y) truth.add(key(x, y));
    const plan = readCsv(path.join(out, "merge_plan.csv"), MERGE_HEADER);
    const found = new Map();
    for (const r of plan) {
      if (!found.has(r.cluster_id)) found.set(r.cluster_id, new Set());
      found.get(r.cluster_id).add(r.member_id);
    }
    const truthSets = [...groups.values()];
    const same = (g, t) => g.size === t.size && [...g].every((x) => t.has(x));
    const inside = (g, t) => [...g].every((x) => t.has(x));
    const foundSets = [...found.values()];
    result = {
      mode: "dedupe",
      groups_expected: truthSets.length,
      groups_found: foundSets.filter((g) => truthSets.some((t) => same(g, t))).length,
      false_merges: foundSets.filter((g) => !truthSets.some((t) => inside(g, t))).length,
    };
  } else {
    const rows = readCsv(truthPath, ["id_a", "id_b", "label"]);
    truth = new Set(rows.filter((r) => r.label === "match").map((r) => key(r.id_a, r.id_b)));
    result = { mode: "two-list" };
  }
  const inter = (s) => [...s].filter((x) => truth.has(x)).length;
  return {
    ...result,
    auto_pairs: auto.size,
    auto_precision: auto.size ? inter(auto) / auto.size : 1.0,
    recall: truth.size ? inter(flagged) / truth.size : 1.0,
    review_rate: reviewRate,
  };
}

module.exports = {
  COLUMNS, MERGE_HEADER, MERGE_HEADER_SHARED, InputError, readCsv, writeCsv, loadRecords, scoreCandidates,
  assignOneToOne, clusters, survivorship, mergePlan, fillValue, runMatch, runResolve, runEvaluate,
};
