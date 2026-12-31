'use strict'

const fs = require('fs')
const path = require('path')

/**
 * 优先读取项目 compact 凭据，兼容旧版 sync/env.local.json。
 * 项目根目录由所选宿主的原生 MCP 配置通过 WL_PROJECT_ROOT 传入。
 */
function readRawConfig(configPath) {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch {
    throw new Error('配置文件解析失败，请检查本地配置的 JSON 格式和读取权限')
  }
}

function validateGateway(value) {
  const gatewayPath = String(value || '').trim()
  if (!gatewayPath || /你的网关|请填/i.test(gatewayPath)) {
    throw new Error('请在 env.local.json 中填写真实的 gatewayPath（当前为占位值）')
  }
  let gatewayUrl
  try {
    gatewayUrl = new URL(gatewayPath)
  } catch {
    throw new Error('env.local.json 的 gatewayPath 不是合法 URL')
  }
  if (!['http:', 'https:'].includes(gatewayUrl.protocol)) {
    throw new Error('env.local.json 的 gatewayPath 仅支持 http/https')
  }
  return gatewayPath.replace(/\/+$/, '')
}

function validateToken(value) {
  const token = String(value || '').trim()
  if (!token || /Bearer Token|请填|你的|实际登录凭据/i.test(token)) {
    throw new Error('请在 env.local.json 中填写真实的 token（当前为占位值）')
  }
  if (/^bearer\s+/i.test(token)) {
    throw new Error('env.local.json 的 token 只填纯 JWT/Token，不含 bearer 前缀')
  }
  return token
}

function syncConfigPath(root) {
  const projectRoot = path.resolve(root || process.env.WL_PROJECT_ROOT || process.cwd())
  const compactPath = path.join(projectRoot, '.wl-skills/config/kit-sync.local.json')
  const legacyPath = path.join(projectRoot, '.wl-skills/skills/sync/env.local.json')
  return [compactPath, legacyPath].find(file => fs.existsSync(file))
}

function loadConfig(root) {
  const configPath = syncConfigPath(root)
  if (!configPath) {
    throw new Error('当前业务操作需要连接后台。请执行 wl-skills update --mcp 生成模板，在本机填写 .wl-skills/config/kit-sync.local.json。无需发送凭据。')
  }
  try {
    return resolveSettings(readRawConfig(configPath))
  } catch (error) {
    throw new Error(error.message.replace('env.local.json', path.basename(configPath)))
  }
}

function resolveSettings(raw) {
  return {
    gatewayPath: validateGateway(raw.gatewayPath),
    token: validateToken(process.env.WL_SKILLS_TOKEN || raw.token),
    sysAppNo: raw.sysAppNo || '',
    ...(raw.tenantId != null ? { tenantId: raw.tenantId } : {}),
    menu: raw.menu || {},
    dict: raw.dict || {},
    network: raw.network || {},
    environment: raw.environment || "",
    allowProductionWrites: raw.allowProductionWrites === true,
  }
}

module.exports = { loadConfig, syncConfigPath, _internal: { validateGateway, validateToken } }
