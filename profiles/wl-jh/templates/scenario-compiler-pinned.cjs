"use strict";

const legacy = require("./scenario-compiler.js");
const { CODEGEN_RENDER_REVISION, wlGeneratorMarker } = require("../../../lib/scenario-template.js");

module.exports = {
  ...legacy,
  compileScenario(doc, options) {
    const input = doc?.renderTrack === "codegen" && doc.renderRevision === undefined
      ? { ...doc, renderRevision: CODEGEN_RENDER_REVISION }
      : doc;
    const result = legacy.compileScenario(input, { ...options, nativeRequestMethod: true });
    if (result.ok) {
      result.files["index.vue"] = `${wlGeneratorMarker(doc.generator.revision)}\n${result.files["index.vue"]}`;
    }
    return result;
  },
};
