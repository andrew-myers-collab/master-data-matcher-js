"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { main } = require("../src/cli");

const ROOT = path.join(__dirname, "..");

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mdm-js-"));
}

// Run the CLI in process. Returns {code, stdout, stderr}.
function runCli(args) {
  const out = [];
  const err = [];
  const realLog = console.log;
  const realErr = console.error;
  console.log = (...a) => out.push(a.join(" "));
  console.error = (...a) => err.push(a.join(" "));
  let code;
  try {
    code = main(args);
  } finally {
    console.log = realLog;
    console.error = realErr;
  }
  return { code, stdout: out.map((l) => l + "\n").join(""), stderr: err.map((l) => l + "\n").join("") };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const CUSTOMER_HEADER = "id,name,address1,city,state,postal,phone,email,tax_id,created\n";

// Build a customer record with a prepared key set.
function cust(fields = {}, opts = {}) {
  const { prepare } = require("../src/normalize");
  const { COLUMNS } = require("../src/engine");
  const raw = {};
  for (const c of COLUMNS.customer) raw[c] = "";
  raw.id = "X-1";
  return prepare({ ...raw, ...fields }, "customer", opts);
}

module.exports = { ROOT, tmpDir, runCli, write, CUSTOMER_HEADER, cust };
