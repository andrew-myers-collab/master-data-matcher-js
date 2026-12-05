"use strict";
// Normalization rules NRM01-NRM04 and American Soundex.

const NAME_EXPAND = { intl: "international", mfg: "manufacturing", dist: "distribution", svc: "services", svcs: "services", assoc: "associates" };
const LEGAL_SUFFIXES = new Set("inc incorporated llc ltd limited corp corporation co company lp llp".split(" "));
const ADDR_EXPAND = {
  st: "street", ave: "avenue", rd: "road", blvd: "boulevard", dr: "drive", ln: "lane", ct: "court",
  hwy: "highway", pkwy: "parkway", n: "north", s: "south", e: "east", w: "west",
  ste: "suite", apt: "suite", unit: "suite",
};
const BAD_LAST7 = new Set(["5550000", "0000000"]);

const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
const expand = (map, t) => (has(map, t) ? map[t] : t);

// Fold accents, lower case, "&" to "and", punctuation to space; return tokens.
function cleanTokens(text) {
  const t = (text || "").normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/&/g, " and ");
  return t.replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
}

function joinDottedLetters(text) {
  return (text || "").replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replace(/\./g, ""));
}

function nameKey(text, joinDotted = false) {
  if (joinDotted) text = joinDottedLetters(text);
  return cleanTokens(text).map((t) => expand(NAME_EXPAND, t)).filter((t) => !LEGAL_SUFFIXES.has(t)).join(" ");
}

// NRM02: returns [street key, house number].
function addressKeys(text) {
  const tokens = cleanTokens(text).map((t) => expand(ADDR_EXPAND, t));
  const kept = [];
  let skip = false;
  for (const t of tokens) {
    if (skip) skip = false;
    else if (t === "suite") skip = true;
    else kept.push(t);
  }
  const houseNo = kept.length && /^\d+$/.test(kept[0]) ? kept[0] : "";
  return [kept.join(" "), houseNo];
}

const cityKey = (text) => cleanTokens(text).join(" ");

// NRM03: 10 valid digits or "".
function phoneKey(text) {
  let digits = (text || "").replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "1") digits = digits.slice(1);
  if (digits.length !== 10 || new Set(digits).size === 1 || BAD_LAST7.has(digits.slice(-7))) return "";
  return digits;
}

// NRM04: first 5 digits.
function postal5(text) {
  const digits = (text || "").replace(/\D/g, "");
  return digits.length >= 5 ? digits.slice(0, 5) : "";
}

function postalCa(text) {
  const code = (text || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(code) ? code : "";
}

function stateKey(text) {
  const letters = (text || "").replace(/[^A-Za-z]/g, "").toUpperCase();
  return letters.length === 2 ? letters : "";
}

function taxKey(text) {
  const digits = (text || "").replace(/\D/g, "");
  return digits.length >= 9 ? digits : "";
}

const partKey = (text) => (text || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

const SOUNDEX_CODES = {};
for (const [digit, letters] of Object.entries({ 1: "BFPV", 2: "CGJKQSXZ", 3: "DT", 4: "L", 5: "MN", 6: "R" })) {
  for (const c of letters) SOUNDEX_CODES[c] = digit;
}

// American Soundex: keep the first letter, skip H and W, vowels reset, pad to 4.
function soundex(text) {
  const letters = [...(text || "").toUpperCase()].filter((c) => c >= "A" && c <= "Z");
  if (!letters.length) return "";
  let out = letters[0];
  let prev = SOUNDEX_CODES[letters[0]] || "";
  for (const c of letters.slice(1)) {
    if (c === "H" || c === "W") continue;
    const code = SOUNDEX_CODES[c] || "";
    if (code && code !== prev) out += code;
    prev = code;
  }
  return (out + "000").slice(0, 4);
}

// Add normalized keys to a raw record. The raw values stay unchanged.
function prepare(raw, kind, opts = {}) {
  const rec = { ...raw };
  if (kind === "customer") {
    rec.name_key = nameKey(raw.name, !!opts.dotted_suffix);
    [rec.street_key, rec.house_no] = addressKeys(raw.address1);
    rec.city_key = cityKey(raw.city);
    rec.state_key = stateKey(raw.state);
    rec.postal5 = (opts.country === "ca" ? postalCa : postal5)(raw.postal);
    rec.phone_key = phoneKey(raw.phone);
    rec.tax_key = taxKey(raw.tax_id);
  } else {
    rec.name_key = nameKey(raw.description, !!opts.dotted_suffix);
    rec.part_key = partKey(raw.mfr_part);
    rec.uom_key = raw.uom.trim().toUpperCase();
  }
  return rec;
}

module.exports = { cleanTokens, joinDottedLetters, nameKey, addressKeys, cityKey, phoneKey, postal5, postalCa, stateKey, taxKey, partKey, soundex, prepare };
