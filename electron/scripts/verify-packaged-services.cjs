"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

module.exports = function verifyPackagedServices({ appOutDir, electronPlatformName }) {
  if (electronPlatformName !== "win32") return;

  const resources = path.join(appOutDir, "resources");
  const service = path.join(resources, "whatsapp-service");
  for (const file of [
    path.join(resources, "backend", "IStoreBackend.exe"),
    ...["server.js", "portal-bridge.js", "sender-watchdog.js", "package.json"].map((name) => path.join(service, name)),
  ]) {
    if (!fs.existsSync(file)) throw new Error(`Missing packaged service file: ${file}`);
  }

  const requireFromService = createRequire(path.join(service, "server.js"));
  const manifest = requireFromService("./package.json");
  const modules = path.join(service, "node_modules") + path.sep;
  for (const name of Object.keys(manifest.dependencies)) {
    let resolved;
    try {
      resolved = requireFromService.resolve(name);
    } catch (error) {
      throw new Error(`Missing packaged WhatsApp dependency: ${name}`, { cause: error });
    }
    if (!resolved.startsWith(modules)) throw new Error(`WhatsApp dependency resolved outside the package: ${name}`);
  }
};
