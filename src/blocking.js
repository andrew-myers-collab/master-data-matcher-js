"use strict";
const { soundex } = require("./normalize");

// Blocking keys: BLK1-BLK3 for customers, IBLK1-IBLK2 for items.
function blockKeys(rec, kind) {
  const keys = [];
  const first = rec.name_key ? rec.name_key.split(" ")[0] : "";
  const sx = soundex(first);
  if (kind === "customer") {
    if (rec.postal5 && rec.name_key) keys.push(`BLK1|${rec.postal5}|${rec.name_key.slice(0, 4)}`);
    if (rec.phone_key) keys.push("BLK2|" + rec.phone_key.slice(-7));
    if (sx && rec.state_key) keys.push(`BLK3|${sx}|${rec.state_key}`);
  } else {
    if (rec.part_key) keys.push("IBLK1|" + rec.part_key.slice(0, 4));
    if (sx) keys.push(`IBLK2|${sx}|${rec.uom_key}`);
  }
  return keys;
}

const SEP = "\u0000";
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// Return {pairs: sorted [idA, idB] list, skipped}. recsB null means dedupe of recsA.
function candidatePairs(recsA, recsB, kind, maxBlockPairs = 5000) {
  const blocks = new Map();
  const slot = (k) => {
    if (!blocks.has(k)) blocks.set(k, [[], []]);
    return blocks.get(k);
  };
  for (const r of recsA) for (const k of blockKeys(r, kind)) slot(k)[0].push(r.id);
  for (const r of recsB || []) for (const k of blockKeys(r, kind)) slot(k)[1].push(r.id);
  const found = new Set();
  let skipped = 0;
  for (const [idsA, idsB] of blocks.values()) {
    const size = recsB === null ? (idsA.length * (idsA.length - 1)) / 2 : idsA.length * idsB.length;
    if (size === 0) continue;
    if (size > maxBlockPairs) {
      skipped++;
      continue;
    }
    if (recsB === null) {
      const ids = [...idsA].sort(cmp);
      ids.forEach((x, i) => ids.slice(i + 1).forEach((y) => found.add(x + SEP + y)));
    } else {
      for (const x of idsA) for (const y of idsB) found.add(x + SEP + y);
    }
  }
  const pairs = [...found].map((s) => s.split(SEP)).sort((p, q) => cmp(p[0], q[0]) || cmp(p[1], q[1]));
  return { pairs, skipped };
}

function reductionRatio(candidates, nA, nB = null) {
  const total = nB === null ? (nA * (nA - 1)) / 2 : nA * nB;
  return total ? 1 - candidates / total : 0.0;
}

module.exports = { blockKeys, candidatePairs, reductionRatio, cmp };
