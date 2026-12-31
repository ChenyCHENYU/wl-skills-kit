"use strict";

const fs = require("node:fs");
const path = require("node:path");

const extensions = ["js", "mjs", "cjs", "ts", "mts", "cts"];
const eslintFiles = extensions.map(ext => "eslint.config." + ext);
const legacyEslintFiles = [".eslintrc", ...["js", "cjs", "yaml", "yml", "json"].map(ext => ".eslintrc." + ext)];
const prettierFiles = [
  ".prettierrc",
  ...["json", "json5", "yaml", "yml", "toml", ...extensions].map(ext => ".prettierrc." + ext),
  ...extensions.map(ext => "prettier.config." + ext),
];

// Static discovery only. Never execute a project's JS configuration in init/doctor.
function readManifest(root) {
  const manifest = path.join(root, "package.json");
  return fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")) : {};
}

function toolchainSources(root, pkg = readManifest(root)) {
  const existing = candidates => candidates.filter(file => fs.existsSync(path.join(root, file)));
  const eslint = existing(eslintFiles);
  const legacy = existing(legacyEslintFiles);
  const prettier = existing(prettierFiles);
  if (pkg.eslintConfig) legacy.push("package.json#eslintConfig");
  if (pkg.prettier) prettier.push("package.json#prettier");
  return { eslint, legacy, prettier };
}

// Git Standards 1.1.1 and Gate allow only these three local settings.
const pageFields = {
  eslintConfig: /^eslint\.config\.(?:mjs|cjs|js)$/,
  prettierConfig: /^\.prettierrc(?:\.(?:json|js|mjs|cjs))?$/,
  prettierVersion: /^\d+\.\d+\.\d+$/,
};

function validPageConfig(config) {
  return Boolean(config && typeof config === "object" && !Array.isArray(config)
    && Object.keys(config).length === Object.keys(pageFields).length
    && Object.entries(pageFields).every(([key, pattern]) => typeof config[key] === "string" && pattern.test(config[key])));
}

function pageConfig(pkg) {
  const { vuePage, vuePageConfig } = pkg.robotStandards ?? {};
  if (vuePage === undefined && vuePageConfig === undefined) return null;
  if (vuePage !== 1 || (vuePageConfig !== undefined && !validPageConfig(vuePageConfig))) {
    throw new Error("请核对 vuePage: 1 和 vuePageConfig 中登记的根目录配置及 Prettier 完整版本");
  }
  return vuePageConfig ?? {
    eslintConfig: "eslint.config.mjs",
    prettierConfig: pkg.type === "module" ? ".prettierrc.cjs" : ".prettierrc.js",
    prettierVersion: "3.10.3",
  };
}

module.exports = { toolchainSources, pageConfig };
