"use strict";
const fs = require("node:fs");

class InputError extends Error {}

// Parse CSV text into rows of fields. Handles quotes, doubled quotes, and CRLF.
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let started = false; // true when the current row has any character
  let inQuotes = false;
  let afterQuote = false;
  const endField = () => {
    row.push(field);
    field = "";
    afterQuote = false;
  };
  const endRow = () => {
    if (started) {
      endField();
      rows.push(row);
    }
    row = [];
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else field += ch;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === ",") {
      started = true;
      endField();
    } else if (ch === '"' && field === "" && !afterQuote) {
      started = true;
      inQuotes = true;
    } else {
      started = true;
      field += ch;
    }
  }
  endRow();
  return rows;
}

function isFile(path) {
  try {
    return fs.statSync(path).isFile();
  } catch {
    return false;
  }
}

// Read a CSV file as {header, rows} where each row is an object. Throws InputError.
function readCsv(path, required = []) {
  if (!isFile(path)) throw new InputError(`file not found: ${path}`);
  const all = parseCsv(fs.readFileSync(path, "utf8"));
  const header = all.length ? all[0] : [];
  const rows = all.slice(1).map((fields) => {
    const obj = {};
    header.forEach((name, i) => {
      if (i < fields.length) obj[name] = fields[i];
    });
    return obj;
  });
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length) throw new InputError(`${path}: missing column(s) ${missing.join(", ")}`);
  return rows;
}

function readHeader(path) {
  const all = parseCsv(fs.readFileSync(path, "utf8"));
  return all.length ? all[0] : [];
}

function quote(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function writeCsv(path, header, rows) {
  const lines = [header, ...rows].map((r) => r.map(quote).join(","));
  fs.writeFileSync(path, lines.join("\n") + "\n", "utf8");
}

module.exports = { InputError, parseCsv, readCsv, readHeader, writeCsv, isFile };
