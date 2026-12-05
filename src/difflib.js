"use strict";

// Similarity ratio of two strings: 2 * matched characters / total characters.
// It finds the longest common block, then repeats on the left and right parts.
function ratio(a, b) {
  const la = a.length;
  const lb = b.length;
  if (la + lb === 0) return 1.0;
  const b2j = new Map();
  for (let j = 0; j < lb; j++) {
    const list = b2j.get(b[j]);
    if (list) list.push(j);
    else b2j.set(b[j], [j]);
  }
  let matched = 0;
  const todo = [[0, la, 0, lb]];
  while (todo.length) {
    const [alo, ahi, blo, bhi] = todo.pop();
    let besti = alo;
    let bestj = blo;
    let bestsize = 0;
    let j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const next = new Map();
      for (const j of b2j.get(a[i]) || []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) || 0) + 1;
        next.set(j, k);
        if (k > bestsize) {
          besti = i - k + 1;
          bestj = j - k + 1;
          bestsize = k;
        }
      }
      j2len = next;
    }
    if (bestsize) {
      matched += bestsize;
      if (alo < besti && blo < bestj) todo.push([alo, besti, blo, bestj]);
      if (besti + bestsize < ahi && bestj + bestsize < bhi) todo.push([besti + bestsize, ahi, bestj + bestsize, bhi]);
    }
  }
  return (2.0 * matched) / (la + lb);
}

module.exports = { ratio };
