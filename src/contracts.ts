import { createHash } from 'node:crypto'
import { isAbsolute, posix } from 'node:path'

export type Input = Record<string, unknown>
export type Check = { repoId: string; id: string; version: number }
export type Rule = { repoId: string; baseline: string; paths: string[]; anchors: { file: string; sha256: string }[]; checks: Check[] }
export type Spec = { description: string; rules: Rule[]; scenarios: string[] }
export type Command = Check & { executable: string; args: string[]; directory: string; timeout: number }

export function object(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要对象格式的字段')
  return value as Input
}

export function text(value: unknown, name: string, max = 4000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new Error(`${name}不能为空且最多 ${max} 个字符`)
  }
  return value.trim()
}

export function id(value: unknown): string {
  const key = text(value, '标识', 100)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(key)) throw new Error('标识只支持字母、数字、点、横线和下划线')
  return key
}

export function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`数值需在 ${min} 至 ${max} 之间`)
  }
  return value
}

export function list(value: unknown, max = 100): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`需要数组，最多 ${max} 项`)
  return value
}

export function ids(value: unknown) {
  return Array.from(new Set(list(value).map(id))).sort()
}

export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new Error(`允许值为 ${choices.join('、')}`)
  return value as T
}

export function relativePath(value: unknown, allowRoot = false): string {
  const path = text(value, '相对路径', 600)
  if (allowRoot && path === '.') return path
  if (isAbsolute(path) || path.includes('\\') || posix.normalize(path) !== path ||
      path.split('/').some(part => !part || part === '..' || part === '.' || part.toLowerCase() === '.git')) {
    throw new Error('需要工作区内的规范相对路径')
  }
  return path
}

export function absolutePath(value: unknown): string {
  const path = text(value, '绝对路径', 1000)
  if (!isAbsolute(path)) throw new Error('请输入绝对路径')
  return path
}

export function sha(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex')
}

export function parse<T>(value: unknown): T {
  return JSON.parse(String(value)) as T
}
