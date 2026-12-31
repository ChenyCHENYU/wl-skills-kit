/** 每次打开编辑器创建一个会话。请求、字段映射和冲突处理由当前页面提供。 */
import { computed, shallowRef } from 'vue'

type Phase = 'idle' | 'validating' | 'invalid' | 'changed' | 'saving' | 'rejected' | 'unknown'
  | 'checking' | 'unconfirmed' | 'verified' | 'observed' | 'closed'

interface Editor<Command, Expected, Row> {
  /** 从打开时的记录版本和本次输入构造普通 DTO，独立保留回读所需的非敏感字段。 */
  snapshot(): { command: Command; expected: Expected }
  current(): boolean
  validate(command: Command): Promise<boolean> | boolean
  save(command: Command): Promise<'accepted' | 'rejected' | 'unknown'>
  read(expected: Expected): Promise<Row>
  /** 同时核对记录标识、提交字段、版本及相关模块。 */
  matches(expected: Expected, row: Row): boolean
  apply(row: Row): void | Promise<void>
}

function negativeWrite(data: unknown) {
  if (data === false) return true
  return !!data && typeof data === 'object' && 'affectedRows' in data && data.affectedRows !== 1
}

/** 仅用于约定 code + data 的单条写接口，在快捷函数丢弃响应体之前判定。 */
export function writeOutcome(body: unknown, success: readonly (string | number)[],
  rejected: readonly (string | number)[] = []) {
  if (body == null || !Object.prototype.hasOwnProperty.call(body, 'code')) return 'unknown'
  const { code, data } = body as { code: unknown; data?: unknown }
  if (typeof code !== 'number' && typeof code !== 'string') return 'unknown'
  if (success.includes(code)) return negativeWrite(data) || rejected.includes(code) ? 'unknown' : 'accepted'
  return rejected.includes(code) ? 'rejected' : 'unknown'
}

function sameShape(a: object, b: object) {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length
  return [a, b].every(v => [null, Object.prototype].includes(Object.getPrototypeOf(v)))
}

/** 普通表单 DTO 按值核对，保留零、空值、数组次序和字段存在性。 */
function unchanged(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (!sameShape(a, b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k =>
    Object.prototype.hasOwnProperty.call(b, k) && unchanged(Reflect.get(a, k), Reflect.get(b, k)))
}

/** 确定未写入才允许再次保存。未知结果和回读失败都只重查。 */
export function useVerifiedEdit<Command, Expected, Row>(editor: Editor<Command, Expected, Row>) {
  const phase = shallowRef<Phase>('idle')
  const paused = shallowRef(false)
  const editable = computed(() => !paused.value && ['idle', 'invalid', 'changed', 'rejected'].includes(phase.value))
  const canRecheck = computed(() => !paused.value && ['unknown', 'unconfirmed'].includes(phase.value))
  let pending: { expected: Expected; accepted: boolean } | undefined
  let generation = 0

  function close() {
    pending = undefined
    phase.value = 'closed'
  }

  function active() {
    if (phase.value === 'closed') return false
    try {
      if (editor.current() === true) return true
    } catch { /* 无法确认身份时不使用原会话。 */ }
    close()
    return false
  }

  /** KeepAlive 隐藏时取消尚未发出的提交，保留已发出的写入结果。 */
  function suspend() {
    paused.value = true
    generation++
    if (phase.value === 'validating') phase.value = 'idle'
  }
  function resume() {
    if (paused.value && active()) paused.value = false
  }

  function current(start: number) {
    return start === generation && active()
  }

  async function applyRead(expected: Expected, start: number) {
    const row = await editor.read(structuredClone(expected))
    if (!current(start) || editor.matches(structuredClone(expected), row) !== true) return false
    if (!unchanged(expected, editor.snapshot().expected)) return false
    await editor.apply(row)
    return current(start)
  }

  async function recheck() {
    if (!pending || !canRecheck.value || !active()) return
    const { expected, accepted } = pending
    const start = generation
    phase.value = 'checking'
    try {
      if (await applyRead(expected, start) && current(start)) {
        phase.value = accepted ? 'verified' : 'observed'
        pending = undefined
        return
      }
    } catch {
      // 回读或本地回填失败都不能再次写入。
    }
    if (active()) phase.value = accepted ? 'unconfirmed' : 'unknown'
  }

  async function submit() {
    if (!editable.value || !active()) return
    const start = generation
    phase.value = 'validating'
    let snapshot
    try {
      const { command, expected } = editor.snapshot()
      snapshot = { command: structuredClone(command), expected: structuredClone(expected) }
      const valid = await editor.validate(structuredClone(snapshot.command))
      if (!current(start)) return
      if (valid !== true || !unchanged(snapshot, editor.snapshot())) {
        phase.value = valid === true ? 'changed' : 'invalid'
        return
      }
    } catch {
      if (current(start)) phase.value = 'invalid'
      return
    }
    return commit(snapshot, start)
  }

  async function commit(snapshot: { command: Command; expected: Expected }, start: number) {
    phase.value = 'saving'
    let outcome
    try {
      outcome = await editor.save(snapshot.command)
    } catch {
      outcome = 'unknown'
    }
    if (!active()) return
    if (outcome === 'rejected') {
      phase.value = 'rejected'
      return
    }
    pending = { expected: snapshot.expected, accepted: outcome === 'accepted' }
    phase.value = pending.accepted ? 'unconfirmed' : 'unknown'
    if (pending.accepted && start === generation) await recheck()
  }

  return { phase: computed(() => phase.value), editable, canRecheck, submit, recheck, suspend, resume, close }
}
