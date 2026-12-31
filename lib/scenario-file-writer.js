"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { resolveProjectPath } = require("./project-path");

function existingFile(target, io) {
  const stats = io.lstatSync(target, { throwIfNoEntry: false });
  if (!stats) return null;
  if (!stats.isFile()) throw new Error(`场景输出必须是普通文件：${target}`);
  return { bytes: io.readFileSync(target), mode: stats.mode & 0o777 };
}

function prepareFiles(root, files, force, io) {
  const seen = new Set();
  return files.map((file) => {
    const target = resolveProjectPath(root, file.name);
    if (seen.has(target)) throw new Error(`场景输出路径重复：${file.name}`);
    seen.add(target);
    const original = existingFile(target, io);
    const content = Buffer.from(file.content, "utf8");
    const changed = !original || !original.bytes.equals(content);
    if (original && changed && !force) {
      throw new Error(`输出已存在且内容不同：${file.name}；确认覆盖请加 --force`);
    }
    return { ...file, target, original, content, changed };
  });
}

function makeParentDirectories(root, target, created, io) {
  const missing = [];
  let dir = path.dirname(target);
  while (dir !== root && !io.existsSync(dir)) {
    missing.push(dir);
    dir = path.dirname(dir);
  }
  for (const item of missing.reverse()) {
    io.mkdirSync(item);
    created.push(item);
  }
}

function cleanTemporary(files, created, io) {
  for (const file of files) {
    if (file.temp && io.existsSync(file.temp)) io.rmSync(file.temp, { force: true });
  }
  for (const dir of created.reverse()) {
    try { io.rmdirSync(dir); } catch { /* Only remove directories left empty by this run. */ }
  }
}

function sameFile(left, right) {
  return left?.isFile() && right?.isFile() && left.dev === right.dev && left.ino === right.ino;
}

function restoreOne(file, io) {
  const target = io.lstatSync(file.target, { throwIfNoEntry: false });
  if (target) {
    const staged = io.lstatSync(file.temp, { throwIfNoEntry: false });
    if (!file.installed || !sameFile(staged, target) || !io.readFileSync(file.target).equals(file.content)) {
      throw new Error(`保留了生成期间改动的目标${file.backup ? `；原文件备份：${file.backup}` : ""}`);
    }
    io.unlinkSync(file.target);
  }
  if (file.backup) {
    io.linkSync(file.backup, file.target);
    io.unlinkSync(file.backup);
  }
}

function restoreFiles(applied, io) {
  const failures = [];
  for (const file of applied.reverse()) {
    try { restoreOne(file, io); }
    catch (error) { failures.push(`${file.name}: ${error.message}`); }
  }
  return failures;
}

function stageFiles(root, planned, created, io) {
  for (const file of planned) {
    makeParentDirectories(root, file.target, created, io);
    file.temp = `${file.target}.tmp.${crypto.randomUUID()}`;
    io.writeFileSync(file.temp, file.content, { flag: "wx" });
    if (file.original) io.chmodSync(file.temp, file.original.mode);
  }
}

function backupOriginal(file, stamp, applied, io) {
  const current = existingFile(file.target, io);
  if (!current || !current.bytes.equals(file.original.bytes) || current.mode !== file.original.mode) {
    throw new Error(`输出在前置检查后发生变更：${file.name}；请重新检查生成范围`);
  }
  const backup = `${file.target}.bak.${stamp}-${crypto.randomUUID()}`;
  io.renameSync(file.target, backup);
  file.backup = backup;
  applied.push(file);
  const moved = existingFile(backup, io);
  if (!moved || !moved.bytes.equals(file.original.bytes) || moved.mode !== file.original.mode) {
    throw new Error(`备份内容与生成前校验不一致：${file.name}`);
  }
}

function commitFiles(planned, applied, io) {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  for (const file of planned) {
    if (file.original) backupOriginal(file, stamp, applied, io);
    try {
      // Same-directory hard-link publishes the full staged bytes without replacing a concurrent file.
      io.linkSync(file.temp, file.target);
    } catch (error) {
      if (error.code === "EEXIST") throw new Error(`生成期间出现同名文件：${file.name}；已保留现有文件`);
      throw error;
    }
    file.installed = true;
    if (!file.original) applied.push(file);
  }
}

function writeScenarioFiles(rootInput, files, options = {}) {
  const root = path.resolve(rootInput);
  const io = options.fs || fs;
  const planned = prepareFiles(root, files, options.force === true, io);
  const changed = planned.filter((file) => file.changed);
  const created = [];
  const applied = [];
  try {
    stageFiles(root, changed, created, io);
    commitFiles(changed, applied, io);
  } catch (error) {
    const failures = restoreFiles(applied, io);
    if (failures.length) throw new Error(`${error.message}；回滚未完成：${failures.join("；")}`);
    throw error;
  } finally {
    cleanTemporary(changed, created, io);
  }
  return planned.map((file) => path.relative(root, file.target).replace(/\\/g, "/"));
}

module.exports = { writeScenarioFiles };
