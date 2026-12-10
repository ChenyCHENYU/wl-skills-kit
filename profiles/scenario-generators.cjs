"use strict";

const path = require("node:path");
const { PROFILE_ROOT, registeredKitProfile } = require("../lib/project/kit-profile.cjs");
const { resolveProjectPath } = require("../lib/project-path.js");

// 按场景固定的修订选择实现；项目预设约束新生成的工作。
function historicalGenerator(profileId) {
  if (profileId && profileId !== "wl-jh") {
    return { error: `预设 ${profileId} 的场景必须明确声明自己的 generator；历史 WL 场景可使用 scenario verify 核对产物` };
  }
  return registeredGenerator("wl-jh", 1);
}

function registeredGenerator(id, revision) {
  const manifest = registeredKitProfile(id);
  const declared = manifest?.generators.find(entry => entry.revision === revision);
  if (!Number.isInteger(revision) || !declared) {
    return { error: "generator 必须声明已登记的 profile 和整数 revision" };
  }
  try {
    const modulePath = resolveProjectPath(path.join(PROFILE_ROOT, id), declared.module);
    return { generator: require(modulePath) };
  } catch (error) {
    return { error: `无法加载 ${id} 生成器 revision ${revision}：${error.message}` };
  }
}

function scenarioGenerator(doc, profileId) {
  if (profileId === "common") return { error: "common 预设提供通用检查；场景生成需要绑定已支持的项目预设" };
  const declared = doc?.generator;
  if (declared === undefined) return historicalGenerator(profileId);
  const id = declared?.profile;
  if (profileId && id !== profileId) {
    return { error: `场景使用 ${id} 生成器，当前项目预设为 ${profileId}` };
  }
  return registeredGenerator(id, declared?.revision);
}

module.exports = { scenarioGenerator };
