"use strict";
// Helpers that give the same text and numbers as the original number handling.

// Fixed-point text. Rounds half to even on the exact value, like "%.Nf" in the original.
function fixed(x, d) {
  const neg = x < 0;
  const [ip, fp] = Math.abs(x).toFixed(60).split(".");
  const keep = fp.slice(0, d);
  const rest = fp.slice(d);
  let up = false;
  if (rest[0] > "5") up = true;
  else if (rest[0] === "5") {
    if (/[1-9]/.test(rest.slice(1))) up = true;
    else up = Number((ip + keep).slice(-1)) % 2 === 1;
  }
  let digits = BigInt(ip + keep);
  if (up) digits += 1n;
  let s = digits.toString().padStart(d + 1, "0");
  if (d > 0) s = s.slice(0, s.length - d) + "." + s.slice(s.length - d);
  return (neg ? "-" : "") + s;
}

// round(x, d) of the original: correct rounding, ties to even.
function roundTo(x, d) {
  return parseFloat(fixed(x, d));
}

// Marks a number that the JSON writer must print as a float (92.0, not 92).
class Float {
  constructor(value) {
    this.value = value;
  }
}

function floatRepr(x) {
  if (Number.isInteger(x) && Math.abs(x) < 1e16) return x.toFixed(1);
  return String(x).replace(/e([+-])(\d)$/, "e$10$2");
}

function jsonString(s) {
  return JSON.stringify(s).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

// JSON text with sorted keys and 2-space indent, like json.dumps(indent=2, sort_keys=True).
function toJson(v, level = 0) {
  const pad = "  ".repeat(level + 1);
  const end = "  ".repeat(level);
  if (v === null || v === undefined) return "null";
  if (v instanceof Float) return floatRepr(v.value);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return jsonString(v);
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return "[\n" + v.map((e) => pad + toJson(e, level + 1)).join(",\n") + "\n" + end + "]";
  }
  const keys = Object.keys(v).sort();
  if (!keys.length) return "{}";
  return "{\n" + keys.map((k) => pad + jsonString(k) + ": " + toJson(v[k], level + 1)).join(",\n") + "\n" + end + "}";
}

// sum() of floats with the compensated algorithm of the original runtime.
function floatSum(values) {
  let total = 0;
  let c = 0;
  for (const x of values) {
    const t = total + x;
    if (Math.abs(total) >= Math.abs(x)) c += (total - t) + x;
    else c += (x - t) + total;
    total = t;
  }
  return c && Number.isFinite(c) ? total + c : total;
}

module.exports = { fixed, roundTo, Float, toJson, floatSum };
