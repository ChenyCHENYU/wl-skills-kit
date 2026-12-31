"use strict";

// Preserve the 2.36.0 module path for callers with a historical wl-jh draft.
const pinned = require("./scenario-compiler-pinned.cjs");

module.exports = {
  ...pinned,
  compileScenario(doc, options) {
    if (doc?.generator && (doc.generator.profile !== "wl-jh" || doc.generator.revision !== 2)) {
      return { ok: false, errors: ["该历史入口仅处理 wl-jh 修订 2"] };
    }
    const input = doc && !doc.generator ? { ...doc, generator: { profile: "wl-jh", revision: 2 } } : doc;
    return pinned.compileScenario(input, options);
  },
};
