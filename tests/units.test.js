"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const N = require("../src/normalize");
const S = require("../src/scoring");
const { ratio } = require("../src/difflib");
const { fixed, roundTo, toJson, Float, floatSum } = require("../src/pyfmt");
const { parseCsv } = require("../src/csv");
const { candidatePairs, reductionRatio } = require("../src/blocking");
const { clusters, fillValue } = require("../src/engine");
const { cust } = require("./helpers");

test("NRM01 name key drops legal suffixes and expands abbreviations", () => {
  assert.equal(N.nameKey("Acme Intl & Sons, Inc."), "acme international and sons");
  assert.equal(N.nameKey("Café Dist LLC"), "cafe distribution");
});

test("NRM01 dotted suffix is off by default and joins with the option", () => {
  assert.equal(N.nameKey("A.B.C. Supply, L.L.C.", true), "abc supply");
  assert.equal(N.nameKey("A.B.C. Supply, L.L.C."), "a b c supply l l c");
});

test("NRM02 address key expands words and drops the suite", () => {
  assert.deepEqual(N.addressKeys("12 N Main St Ste 4"), ["12 north main street", "12"]);
  assert.deepEqual(N.addressKeys("PO Box"), ["po box", ""]);
});

test("NRM03 phone key accepts 11 digits and rejects fake numbers", () => {
  assert.equal(N.phoneKey("1 (770) 555-0143"), "7705550143");
  assert.equal(N.phoneKey("111-111-1111"), "");
  assert.equal(N.phoneKey("770-555-0000"), "");
  assert.equal(N.phoneKey("12345"), "");
});

test("NRM04 postal keys for US and CA", () => {
  assert.equal(N.postal5("26573-8229"), "26573");
  assert.equal(N.postal5("2657"), "");
  assert.equal(N.postalCa("k1a 0b1"), "K1A0B1");
  assert.equal(N.postalCa("12345"), "");
});

test("state, tax and part keys", () => {
  assert.equal(N.stateKey("m.n."), "MN");
  assert.equal(N.stateKey("Minn"), "");
  assert.equal(N.taxKey("42-8901415"), "428901415");
  assert.equal(N.taxKey("42-890"), "");
  assert.equal(N.partKey("dmq-61 13"), "DMQ6113");
});

test("American Soundex", () => {
  assert.deepEqual(["Robert", "Tymczak", "Pfister", "Ashcraft", ""].map(N.soundex), ["R163", "T522", "P236", "A261", ""]);
});

test("sequence ratio matches the original", () => {
  assert.equal(ratio("abcd", "bcde"), 0.75);
  assert.equal(ratio("acme supply", "acme suply"), 0.9523809523809523);
  assert.equal(ratio("", "x"), 0.0);
  assert.equal(ratio("", ""), 1.0);
});

test("SCR01 name similarity", () => {
  assert.equal(S.nameSim("acme supply", "acme suply"), 0.7047619047619047);
  assert.equal(S.jaccard("", ""), 0.0);
});

test("SCR04 rounds half up to one decimal", () => {
  assert.equal(S.round1(92.25), 92.3);
  assert.equal(S.round1(74.95), 75.0);
});

test("SCR03 phone similarity: equal, same last 7, other, invalid", () => {
  const p = (phone) => cust({ phone });
  assert.equal(S.phoneSim(p("770-555-0143"), p("7705550143")), 1.0);
  assert.equal(S.phoneSim(p("770-555-0143"), p("404-555-0143")), 0.6);
  assert.equal(S.phoneSim(p("770-555-0143"), p("770-555-0188")), 0.0);
  assert.equal(S.phoneSim(p("770-555-0143"), p("")), null);
});

test("SCR02 address similarity is null without a street and halves for a state change", () => {
  const a = cust({ address1: "1 Main St", city: "Town", state: "MN", postal: "11111" });
  assert.equal(S.addrSim(a, cust({ city: "Town" })), null);
  assert.equal(S.addrSim(a, a), 1.0);
  assert.equal(S.addrSim(a, cust({ address1: "1 Main St", city: "Town", state: "WA", postal: "11111" })), 0.5);
});

test("blank city option: legacy counts two blank cities as equal, exclude renormalizes", () => {
  const a = cust({ address1: "1 Main St", postal: "11111" });
  assert.equal(S.addrSim(a, a, "legacy"), 1.0);
  assert.equal(S.addrSim(a, a, "exclude"), 1.0);
  const b = cust({ address1: "1 Main St", postal: "22222" });
  assert.ok(Math.abs(S.addrSim(a, b, "legacy") - 0.75) < 1e-12);
  assert.ok(Math.abs(S.addrSim(a, b, "exclude") - 0.6 / 0.85) < 1e-12);
});

test("item part similarity: equal, close, far, missing", () => {
  const p = (mfr_part) => ({ part_key: N.partKey(mfr_part) });
  assert.equal(S.partSim(p("ABC-123"), p("abc123")), 1.0);
  assert.equal(S.partSim(p("ABCDEFGHIJ"), p("ABCDEFGHIK")), 0.9);
  assert.equal(S.partSim(p("ABC123"), p("XYZ789")), 0.0);
  assert.equal(S.partSim(p(""), p("XYZ789")), null);
});

test("parseCsv handles quotes, doubled quotes, CRLF, blank lines, and BOM", () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n1,\r\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'say "hi"'], ["1", ""]]);
});

test("fixed rounds half to even on the exact value", () => {
  assert.equal(fixed(0.03125, 4), "0.0312");
  assert.equal(fixed(0.09375, 4), "0.0938");
  assert.equal(fixed(0.5, 4), "0.5000");
  assert.equal(fixed(100, 1), "100.0");
  assert.equal(roundTo(0.9856, 6), 0.9856);
});

test("toJson sorts keys and prints floats like the original", () => {
  const text = toJson({ b: new Float(92), a: [1, null], c: {}, d: new Float(0.5) });
  assert.equal(text, '{\n  "a": [\n    1,\n    null\n  ],\n  "b": 92.0,\n  "c": {},\n  "d": 0.5\n}');
  assert.equal(toJson("é"), '"\\u00e9"');
});

test("floatSum is compensated", () => {
  assert.equal(floatSum([0.1, 0.2, 0.3]), 0.6);
});

test("blocking: candidates, skipped blocks, reduction ratio", () => {
  const mk = (id, fields) => ({ id, ...N.prepare({ id, name: "", address1: "", city: "", state: "", postal: "", phone: "", email: "", tax_id: "", created: "", ...fields }, "customer") });
  const a = [mk("A1", { name: "Acme", postal: "11111" }), mk("A2", { name: "Acme Two", postal: "11111" })];
  const b = [mk("B1", { name: "Acme", postal: "11111" })];
  const { pairs, skipped } = candidatePairs(a, b, "customer");
  assert.deepEqual(pairs, [["A1", "B1"], ["A2", "B1"]]);
  assert.equal(skipped, 0);
  assert.equal(candidatePairs(a, b, "customer", 1).skipped, 1);
  assert.equal(candidatePairs(a, null, "customer").pairs.length, 1);
  assert.equal(reductionRatio(2, 2, 1), 0);
  assert.equal(reductionRatio(0, 0, 0), 0.0);
});

test("clusters use union-find and keep only groups of 2 or more", () => {
  assert.deepEqual(clusters([["b", "c"], ["a", "b"], ["x", "y"]]), [["a", "b", "c"], ["x", "y"]]);
});

test("fillValue picks the most common value, then the smallest string", () => {
  assert.equal(fillValue([{ f: "b" }, { f: "a" }, { f: "b" }, { f: "" }], "f"), "b");
  assert.equal(fillValue([{ f: "b" }, { f: "a" }], "f"), "a");
  assert.equal(fillValue([{ f: "" }], "f"), "");
});
