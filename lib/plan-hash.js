"use strict";

const crypto = require("crypto");

const PLAN_SCHEMA_VERSION = 1;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
  }
  return value;
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

function createPlanHash(kind, value) {
  const envelope = { planSchemaVersion: PLAN_SCHEMA_VERSION, kind, value };
  return crypto.createHash("sha256").update(stableStringify(envelope)).digest("hex");
}

// Bind remote operations to the effective actor and deployment. Receipts contain
// only this opaque fingerprint, never the raw origin, credentials or tenant.
function backendIdentity(config) {
  return createPlanHash("kit-backend", {
    gateway: String(config.gatewayPath || "").replace(/\/+$/, ""),
    environment: config.environment || "", application: config.sysAppNo || "",
    tenant: config.tenantId || "", domain: config.menu?.domainId || "",
    currentApp: Boolean(config.sysOnlyCurrentApp || config.dict?.sysOnlyCurrentApp),
    actor: config.token || "",
  });
}

function backendPlanHash(kind, value, config) {
  return createPlanHash(kind, { backend: backendIdentity(config), value });
}

module.exports = { backendIdentity, backendPlanHash, PLAN_SCHEMA_VERSION, canonicalize, createPlanHash, stableStringify };
