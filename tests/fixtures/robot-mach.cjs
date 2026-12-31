"use strict";
const fs = require("node:fs");
const path = require("node:path");

// An installed subpath can be checked without executing any project code.
module.exports = (root, { asyncEntry = true } = {}) => {
  const name = "@agile-team/mach-table-vue";
  const file = path.join(root, "package.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest.dependencies[name] = "*";
  fs.writeFileSync(file, JSON.stringify(manifest));
  const directory = path.join(root, "node_modules", name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "index.js"), 'throw Error("must not execute project code")');
  if (asyncEntry) fs.writeFileSync(path.join(directory, "async.js"), 'throw Error("must not execute project code")');
  fs.writeFileSync(path.join(directory, "styles.css"), "");
};
