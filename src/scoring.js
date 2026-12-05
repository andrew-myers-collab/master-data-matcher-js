"use strict";
const { ratio } = require("./difflib");
const { floatSum } = require("./pyfmt");

const W_NAME = 0.5, W_ADDR = 0.35, W_PHONE = 0.15;
const W_DESC = 0.5, W_PART = 0.5;
const NAME_GUARD = 0.85;

function jaccard(a, b) {
  const sa = new Set(a.split(" ").filter(Boolean));
  const sb = new Set(b.split(" ").filter(Boolean));
  const union = new Set([...sa, ...sb]);
  if (!union.size) return 0.0;
  let common = 0;
  for (const t of sa) if (sb.has(t)) common++;
  return common / union.size;
}

// SCR01
const nameSim = (a, b) => 0.6 * ratio(a, b) + 0.4 * jaccard(a, b);

// Round half up to 1 decimal.
const round1 = (x) => Math.floor(x * 10 + 0.5) / 10;

function postalSim(a, b) {
  if (!a || !b) return 0.0;
  if (a === b) return 1.0;
  return a.slice(0, 3) === b.slice(0, 3) ? 0.5 : 0.0;
}

// SCR02. Returns null when either street key is empty.
function addrSim(a, b, blankCity = "legacy") {
  if (!a.street_key || !b.street_key) return null;
  const r = ratio(a.street_key, b.street_key);
  let street = r;
  if (a.house_no && b.house_no) street = 0.7 * r + 0.3 * (a.house_no === b.house_no ? 1 : 0);
  const postal = postalSim(a.postal5, b.postal5);
  let sim;
  if (blankCity === "exclude" && !(a.city_key && b.city_key)) sim = (0.6 * street + 0.25 * postal) / 0.85;
  else sim = 0.6 * street + 0.15 * ratio(a.city_key, b.city_key) + 0.25 * postal;
  if (a.state_key && b.state_key && a.state_key !== b.state_key) sim *= 0.5;
  return sim;
}

// SCR03. Returns null when either phone is invalid.
function phoneSim(a, b) {
  const pa = a.phone_key, pb = b.phone_key;
  if (!pa || !pb) return null;
  if (pa === pb) return 1.0;
  return pa.slice(-7) === pb.slice(-7) ? 0.6 : 0.0;
}

// SCR04. parts is a list of [weight, sim or null].
function combine(parts) {
  const present = parts.filter(([, s]) => s !== null);
  const total = floatSum(present.map(([w, s]) => w * s));
  return [round1((100 * total) / floatSum(present.map(([w]) => w))), present.length];
}

function scoreCustomer(a, b, blankCity = "legacy") {
  const n = nameSim(a.name_key, b.name_key);
  const ad = addrSim(a, b, blankCity);
  const ph = phoneSim(a, b);
  let [s, comps] = combine([[W_NAME, n], [W_ADDR, ad], [W_PHONE, ph]]);
  const reasons = [];
  if (ph === 1.0 && postalSim(a.postal5, b.postal5) === 1.0) {
    s = Math.max(s, 75.0);
    reasons.push("PHONE_POSTAL");
  }
  const ta = a.tax_key, tb = b.tax_key;
  if (ta && tb && ta === tb) {
    s = Math.max(s, 75.0);
    reasons.push("TAXID_EQUAL");
  }
  if (ta && tb && ta !== tb) {
    s = Math.min(s, 60.0);
    reasons.push("TAXID_CONFLICT");
  }
  return { score: s, name_sim: n, addr_sim: ad, phone_sim: ph, components: comps, reasons };
}

// Item profile: 1.0 if equal, the ratio if 0.9 or more, else 0. Null when either part is empty.
function partSim(a, b) {
  const pa = a.part_key, pb = b.part_key;
  if (!pa || !pb) return null;
  if (pa === pb) return 1.0;
  const r = ratio(pa, pb);
  return r >= 0.9 ? r : 0.0;
}

function scoreItem(a, b) {
  const n = nameSim(a.name_key, b.name_key);
  const p = partSim(a, b);
  const [s, comps] = combine([[W_DESC, n], [W_PART, p]]);
  return { score: s, name_sim: n, addr_sim: p, phone_sim: null, components: comps, reasons: [] };
}

const scorePair = (a, b, kind, blankCity = "legacy") => (kind === "customer" ? scoreCustomer(a, b, blankCity) : scoreItem(a, b));

// DEC01-DEC03. Returns [decision, reasons].
function decide(sc, auto = 92.0, review = 75.0) {
  const s = sc.score;
  const reasons = [...sc.reasons];
  const veto = reasons.includes("TAXID_CONFLICT");
  const nameOk = sc.name_sim >= NAME_GUARD;
  const compsOk = sc.components >= 2;
  if (s >= auto && nameOk && compsOk && !veto) return ["AUTO", reasons];
  if (s >= review) {
    if (s >= auto && !veto) {
      if (compsOk && !nameOk) reasons.push("NAME_GUARD");
      else if (nameOk && !compsOk) reasons.push("FEW_COMPONENTS");
    }
    return ["REVIEW", reasons];
  }
  return ["NONMATCH", reasons];
}

module.exports = { jaccard, nameSim, round1, postalSim, addrSim, phoneSim, combine, scoreCustomer, partSim, scoreItem, scorePair, decide, NAME_GUARD };
