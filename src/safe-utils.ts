/**
 * Shared defensive utilities (v0.45):
 * Replaces silent empty `catch {}` blocks with structured non-fatal warnings
 * so operational failures (Vault, MCP, DB, Git, JSON) never hide silently.
 */

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name
  return String(err ?? 'unknown error')
}

export function warnNonFatal(context: string, err: unknown): void {
  const msg = formatErrorMessage(err)
  if (!msg) return
  console.warn(`[bench-warn][${context}] ${msg.slice(0, 260)}`)
}

export function safeJsonParse<T>(raw: unknown, fallback: T, context?: string): T {
  if (raw === null || raw === undefined) return fallback
  const text = String(raw).trim()
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch (err) {
    if (context) warnNonFatal(context, err)
    return fallback
  }
}
