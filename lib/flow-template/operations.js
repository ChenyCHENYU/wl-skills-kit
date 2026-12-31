"use strict";

const LOCAL_OPERATIONS = Object.freeze(["generate", "validate", "diff"]);
const QUERY_OPERATIONS = Object.freeze(["query", "probe", "rpc-query"]);
const CHANGE_OPERATIONS = Object.freeze(["import", "update-params", "activate", "canvas-save", "delete", "rpc-register"]);
const PLAN_OPERATION = "plan-status";
const PAGE_LIMITS = Object.freeze({ maxPage: 1000, maxSize: 20 });
const QUERY_MODES = Object.freeze(["list", "detail", "export", "map"]);
const PROBE_MODES = Object.freeze([...QUERY_MODES, "rpc-query"]);

module.exports = { LOCAL_OPERATIONS, QUERY_OPERATIONS, CHANGE_OPERATIONS, PLAN_OPERATION, PAGE_LIMITS, QUERY_MODES, PROBE_MODES };
