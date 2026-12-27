"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const requests = [];
const modules = {
  os: { hostname: () => "test-pc" },
  crypto: require("crypto"),
  fs: {},
  path,
  electron: {
    app: { getVersion: () => "1.1.127" },
    net: { fetch: async (url) => {
      requests.push(url);
      return { ok: false, status: 400, json: async () => ({ detail: "Machine limit reached (1)" }) };
    } },
  },
  "./master-access": require("./master-access"),
  "./hardware-fingerprint": { getHardwareFingerprint: () => "stable-device-id" },
};
const context = {
  require: (name) => modules[name],
  module: { exports: {} },
  process: { env: { ESTORE_LICENSE_SERVER_URL: "https://control.example" } },
  console,
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "license-manager.js"), "utf8"), context);

// Uses a throwaway key pair, so the real master key is not needed here.
async function testMasterKey() {
  const master = require("./master-access");
  const realFs = require("fs");
  const dataRoot = realFs.mkdtempSync(path.join(require("os").tmpdir(), "estore-master-"));
  const day = 24 * 60 * 60 * 1000;
  const now = Date.UTC(2026, 0, 1);
  const masterKey = "ISTORE-MASTER-TEST-TEST-TEST";
  const trustedKey = master.publicKeyB64(await master.signingKeyFrom(masterKey));
  const license = { tenant_code: "SHOP-A", entitlements: ["core_pos"], grace_period_days: 30, expires_at: "2020-01-01T00:00:00Z" };
  const options = { machine: "pc-1", license, dataRoot, now, trustedKey };
  const read = (machine, at) => master.readPass(dataRoot, machine, { now: at, trustedKey });

  assert.equal(await master.createPass({ ...options, masterKey: "ISTORE-MASTER-TEST-TEST-WRNG" }), null);
  assert.equal(read("pc-1", now), null, "a wrong key must not leave a pass behind");
  assert.ok(await master.createPass({ ...options, masterKey: " istore-master-test-test-test " }));
  assert.ok(await master.createPass({ ...options, masterKey: "ESTORE-MASTER-TEST-TEST-TEST" }), "the E Store spelling opens it too");
  assert.equal(read("pc-1", now + 6.9 * day).payload.tenant_code, "SHOP-A");
  assert.deepEqual(read("pc-1", now).payload.entitlements, ["core_pos"]);
  assert.ok(read("pc-1", now + 36500 * day), "it never ends");
  assert.equal(read("pc-2", now), null, "it cannot be copied to another machine");
  assert.equal(read("pc-1", now - day), null, "turning the clock back before the unlock does not work");
  assert.equal(master.readPass(dataRoot, "pc-1", { now }), null, "another signer is not trusted");

  const file = path.join(dataRoot, "master_access.json");
  const edited = JSON.parse(realFs.readFileSync(file, "utf8"));
  edited.payload.machine_fingerprint = "pc-2";
  realFs.writeFileSync(file, JSON.stringify(edited));
  assert.equal(read("pc-2", now), null, "an edited pass is refused");

  const old = { ...edited.payload, machine_fingerprint: "pc-1", expires_at: new Date(now + 7 * day).toISOString() };
  const signature = require("crypto").sign(null, Buffer.from(master.canonicalize(old), "utf8"), await master.signingKeyFrom(masterKey));
  realFs.writeFileSync(file, JSON.stringify({ payload: old, signature: signature.toString("base64") }));
  assert.ok(read("pc-1", now + 6 * day));
  assert.equal(read("pc-1", now + 7 * day), null, "a 7-day pass from 1.1.131 still ends");
  realFs.rmSync(dataRoot, { recursive: true });
}

(async () => {
  const result = await context.module.exports.activatePOSDevice("  example-key  ");
  assert.equal(result.success, false);
  assert.equal(result.error, "Machine limit reached (1)");
  assert.deepEqual(requests, ["https://control.example/license/activate"]);
  await testMasterKey();
  assert.deepEqual((await context.module.exports.activatePOSDevice("istore-master-aaaa-bbbb-cccc")).success, false);
  assert.equal(requests.length, 1, "a master key must never be sent to the license server");
  console.log("License activation error propagation tests passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
