/**
 * master-access.js - opens any terminal for 7 days with the owner's master key.
 *
 * The master key itself is never stored here. A private signing key is worked out from what is typed, and only the
 * matching public key is in the code, so reading the source does not reveal it. The result is a signed pass for this
 * one machine, kept beside the normal license, which is not touched. To cancel a master key, ship a new public key.
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { promisify } = require("util");

const scrypt = promisify(crypto.scrypt);

// Keep MASTER_PUBLIC_KEY_B64 the same as in backend/app/core/license_guard.py.
const MASTER_PUBLIC_KEY_B64 = "B4UPEXQRscvMEmOSTd+mxb97DP/L62fesuMai3J9Xt8=";
const MASTER_KEY_ID = "estore-master-access";
// The key was made as ISTORE-MASTER-...; the shown name is ESTORE-MASTER-... and both open the terminal.
const MASTER_PREFIX = /^(?:ESTORE|ISTORE)-MASTER-/;
const cleanKey = (key) => String(key || "").trim().toUpperCase().replace(/^ESTORE-/, "ISTORE-");
const PASS_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOCK_SLACK_MS = 5 * 60 * 1000;
const PRIVATE_KEY_HEADER = Buffer.from("302e020100300506032b657004220420", "hex");

function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const isMasterKey = (key) => MASTER_PREFIX.test(String(key || "").trim().toUpperCase());
const passPath = (dataRoot) => path.join(dataRoot, "master_access.json");

async function signingKeyFrom(masterKey) {
  const seed = await scrypt(cleanKey(masterKey), "estore-master-access-v2", 32, { N: 131072, r: 8, p: 4, maxmem: 256 * 1024 * 1024 });
  return crypto.createPrivateKey({ key: Buffer.concat([PRIVATE_KEY_HEADER, seed]), format: "der", type: "pkcs8" });
}

function publicKeyB64(privateKey) {
  return crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
}

function readPass(dataRoot, machine, { now = Date.now(), trustedKey = MASTER_PUBLIC_KEY_B64 } = {}) {
  try {
    const pass = JSON.parse(fs.readFileSync(passPath(dataRoot), "utf8"));
    const { payload } = pass;
    const publicKey = crypto.createPublicKey({
      key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(trustedKey, "base64")]), format: "der", type: "spki",
    });
    if (!crypto.verify(null, Buffer.from(canonicalize(payload), "utf8"), publicKey, Buffer.from(pass.signature, "base64"))) return null;
    const from = Date.parse(payload.issued_at);
    const until = Date.parse(payload.expires_at);
    const good = payload.key_id === MASTER_KEY_ID && payload.machine_fingerprint === machine
      && until - from <= PASS_DAYS * DAY_MS && now >= from - CLOCK_SLACK_MS && now < until;
    return good ? pass : null;
  } catch (_error) {
    return null;
  }
}

/**
 * `license` is the signed payload already on this machine, if any. The pass keeps its shop, so the terminal opens the
 * same shop's data and features. A machine that never had a license gets every feature.
 */
async function createPass({ masterKey, machine, license, dataRoot, now = Date.now(), trustedKey = MASTER_PUBLIC_KEY_B64 }) {
  const privateKey = await signingKeyFrom(masterKey);
  if (publicKeyB64(privateKey) !== trustedKey) return null;
  const payload = {
    ...(license || { package_code: "FOREVER", entitlements: ["all"], capabilities: ["all"] }),
    license_id: "MASTER-ACCESS",
    key_id: MASTER_KEY_ID,
    machine_fingerprint: machine,
    issued_at: new Date(now).toISOString(),
    starts_at: new Date(now).toISOString(),
    expires_at: new Date(now + PASS_DAYS * DAY_MS).toISOString(),
    grace_period_days: 0,
  };
  const signature = crypto.sign(null, Buffer.from(canonicalize(payload), "utf8"), privateKey).toString("base64");
  const pass = { payload, signature, signature_algorithm: "Ed25519", key_id: MASTER_KEY_ID };
  fs.mkdirSync(dataRoot, { recursive: true });
  fs.writeFileSync(passPath(dataRoot), JSON.stringify(pass, null, 2), "utf8");
  return pass;
}

module.exports = { canonicalize, createPass, isMasterKey, publicKeyB64, readPass, signingKeyFrom };
