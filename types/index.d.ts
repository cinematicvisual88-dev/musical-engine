/** One rate-limit window as Claude reported it. */
export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** The chat's prompt cache as Claude reported it. */
export type Cache = { expiresAt?: number; ttl: string }

/**
 * The last figures Claude reported: every field is the engine's own, copied
 * from `$.session.usage()` or `session.measure`. A figure it left out is
 * absent here too, never filled in.
 */
export type Reading = {
  limits: Limit[]
  tokens?: number
  window?: number
  cache?: Cache
}

declare module 'claude-code' {
  interface PluginState {
    'usage-meter': { reading: Shaped<Reading | null>; minute: number }
  }
}
