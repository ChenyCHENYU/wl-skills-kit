"use strict";

const { scenarioGenerator } = require("../profiles/scenario-generators.cjs");

/** 新生成通过 profileId 约束；历史核验按场景中固定的生成器独立分派。 */
function validateScenarioForProfile(doc, options = {}) {
  const { generator, error } = scenarioGenerator(doc, options.profileId);
  return error ? [error] : generator.validateScenario(doc, options);
}

function compileScenario(doc, options = {}) {
  const { generator, error } = scenarioGenerator(doc, options.profileId);
  return error ? { ok: false, errors: [error] } : generator.compileScenario(doc, options);
}

function scenarioProjectRequirements(doc, options = {}) {
  const { generator } = scenarioGenerator(doc, options.profileId);
  return generator?.projectRequirements?.(doc, options) || [];
}

function scenarioGenerationGaps(doc, options = {}) {
  const { generator } = scenarioGenerator(doc, options.profileId);
  return generator?.generationGaps?.(doc, options) || [];
}

function verifyScenarioRender(doc, io, { scenarioRef, outputDir, profileId } = {}) {
  const { generator, error } = scenarioGenerator(doc, profileId);
  if (error) return { ok: false, errors: [error], issues: [] };
  const compiled = generator.compileScenario(doc, { scenarioRef, outputDir });
  if (!compiled.ok) return { ok: false, errors: compiled.errors, issues: [] };
  const errors = generator.verificationErrors?.(doc, compiled) || [];
  if (errors.length) return { ok: false, errors, issues: [] };
  const issues = compareGeneratedFiles(compiled.files, io);
  return { ok: issues.length === 0, errors: [], issues };
}

function compareGeneratedFiles(files, io) {
  const issues = [];
  for (const [name, expected] of Object.entries(files)) {
    const actual = io.readFile(name);
    if (actual === null || actual === undefined) issues.push({ file: name, kind: "missing" });
    else if (actual !== expected) issues.push({ file: name, kind: "drift" });
  }
  return issues;
}

function buildApiConfig(doc) {
  return scenarioGenerator({}).generator.buildApiConfig(doc);
}

function buildTableCid(doc, options) {
  return scenarioGenerator({}).generator.buildTableCid(doc, options);
}

function buildDeliveryProfile(doc) {
  return scenarioGenerator({}).generator.buildDeliveryProfile(doc);
}

function buildDefinitionObject(doc) {
  return scenarioGenerator({}).generator.buildDefinitionObject(doc);
}

module.exports = {
  compileScenario, validateScenarioForProfile, scenarioProjectRequirements, scenarioGenerationGaps, verifyScenarioRender,
  buildApiConfig, buildTableCid, buildDeliveryProfile, buildDefinitionObject,
};
