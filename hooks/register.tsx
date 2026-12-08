import { atom, read, update } from 'claude-code'
import type {
  Register,
  SessionContextUsage,
  SessionPromptCache,
  SessionRateLimit,
} from 'claude-code'

import type { Limit, Reading } from '../types'

// Every figure drawn is one Claude reported: the rate-limit windows, the
// context window and the prompt cache of `$.session.usage()` (also pushed as
// `session.measure`). Nothing is estimated: a figure the engine leaves out is
// drawn as "n/a" and the missing source is named.
//
// Drawn in two places: one line above the prompt, and a "Usage" card (a pane,
// a small widget beside the chat in the desktop app).

const REFRESH_MS = 30_000
const CARD = 'usage-meter'
const CARD_TITLE = 'Usage'

// Change the tag when a Reading's fields change: it declines what an earlier
// version stored, which outlives a reload.
const reading = atom({ plugin: 'usage-meter', key: 'reading' } as const, null, {
  shape: 'reading-2',
})
// The minute the timer last saw: a draw reads it, so each new minute redraws
// the countdowns.
const minute = atom({ plugin: 'usage-meter', key: 'minute' } as const, 0)

const toReading = (
  rateLimits: readonly SessionRateLimit[],
  context: SessionContextUsage,
  promptCache: SessionPromptCache | undefined,
): Reading => ({
  limits: rateLimits.map(one => ({
    kind: one.kind,
    percentUsed: one.percentUsed,
    ...(one.resetsAt === undefined ? {} : { resetsAt: one.resetsAt }),
  })),
  ...(context.tokens === undefined ? {} : { tokens: context.tokens }),
  window: context.window,
  ...(promptCache === undefined
    ? {}
    : {
        cache: {
          ttl: promptCache.ttl,
          ...(promptCache.expiresAt === undefined
            ? {}
            : { expiresAt: promptCache.expiresAt }),
        },
      }),
})

const isSame = (a: Reading | null, b: Reading) =>
  a !== null && JSON.stringify(a) === JSON.stringify(b)

// Green under 50%, yellow 50 to 80%, red over 80%.
const tone = (percent: number) =>
  percent > 80 ? 'error' : percent >= 50 ? 'warning' : 'success'

const countdown = (ms: number) => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60

  if (days > 0) {
    return `${days}d ${hours}h`
  }

  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`
}

// 182825 -> "182,825": the exact count, grouped.
const grouped = (count: number) =>
  String(Math.round(count)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// The model's window: 1000000 -> "1M", 200000 -> "200k".
const windowText = (size: number) => {
  if (size >= 1_000_000) {
    return size % 1_000_000 === 0
      ? `${size / 1_000_000}M`
      : `${(size / 1_000_000).toFixed(1)}M`
  }

  return size >= 1000 && size % 1000 === 0 ? `${size / 1000}k` : grouped(size)
}

const NAMES: Record<string, string> = { five_hour: 'Session', seven_day: 'Week' }

type Cell = {
  label: string
  percent?: number
  reset: string
  missing?: string
}

const cellOf = (
  limit: Limit | undefined,
  kind: string,
  now: number,
): Cell => {
  const label = NAMES[kind] ?? kind.replace(/_/g, ' ')
  const name = label.toLowerCase()

  if (limit === undefined) {
    return {
      label,
      reset: '',
      missing: `${name} limit (no "${kind}" rate-limit window reported)`,
    }
  }

  const resetsAt =
    limit.resetsAt === undefined ? Number.NaN : Date.parse(limit.resetsAt)

  if (Number.isNaN(resetsAt)) {
    return {
      label,
      percent: limit.percentUsed,
      reset: 'reset n/a',
      missing: `${name} reset time ("${kind}" window has no resetsAt)`,
    }
  }

  if (resetsAt <= now) {
    // The window rolled over after the last response: the old percentage is
    // no longer the account's, and no new one has been reported yet.
    return {
      label,
      reset: 'window has reset',
      missing: `${name} limit (window reset; the new figure comes with Claude's next response)`,
    }
  }

  return {
    label,
    percent: limit.percentUsed,
    reset: `resets in ${countdown(resetsAt - now)}`,
  }
}

type View = {
  cells: Cell[]
  // "182,825 / 1M tokens", or undefined while no count has been reported.
  chat?: string
  cache: string
  missing: string[]
}

const viewOf = (last: Reading | null, now: number): View => {
  const limits = last?.limits ?? []
  // The session and weekly windows always have a cell; any other window the
  // account reports (a per-model weekly limit, say) gets one under its own name.
  const kinds = [
    'five_hour',
    'seven_day',
    ...limits
      .map(one => one.kind)
      .filter(kind => kind !== 'five_hour' && kind !== 'seven_day'),
  ]
  const cells = kinds.map(kind =>
    cellOf(
      limits.find(one => one.kind === kind),
      kind,
      now,
    ),
  )
  const missing = cells.flatMap(one =>
    one.missing === undefined ? [] : [one.missing],
  )

  const tokens = last?.tokens
  const size = last?.window
  const chat =
    tokens === undefined
      ? undefined
      : `${grouped(tokens)}${size === undefined ? '' : ` / ${windowText(size)}`} tokens`

  if (chat === undefined) {
    missing.push(
      'chat tokens (no context-window count until Claude answers in this chat)',
    )
  }

  const expiresAt = last?.cache?.expiresAt
  let cache = 'n/a'

  if (last?.cache === undefined) {
    missing.push('prompt cache (not reported until Claude answers in this chat)')
  } else {
    cache =
      expiresAt !== undefined && expiresAt > now
        ? `cached for ${countdown(expiresAt - now)}`
        : 'not cached'
  }

  return { cells, ...(chat === undefined ? {} : { chat }), cache, missing }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const refresh = async () => {
      try {
        const usage = await $.session.usage()
        const fresh = toReading(
          usage.rateLimits,
          usage.context,
          usage.promptCache,
        )
        const nowMinute = Math.floor((await $.clock.now()) / 60_000)

        if (!isSame(await read($, reading), fresh)) {
          await update($, reading, () => fresh)
        }

        if ((await read($, minute)) !== nowMinute) {
          await update($, minute, () => nowMinute)
        }
      } catch {
        // No reading this time: the line keeps the last one the engine gave.
      }
    }

    // Awaited, so the first draw already has the engine's figures.
    await refresh()
    $.clock.every(REFRESH_MS, () => void refresh())

    try {
      await $.command.register({
        name: 'usage-meter',
        description: 'Show the Usage card (limits, resets, chat tokens)',
      })
    } catch {
      // Without the command the line and the card still draw.
    }

    // The card opens by itself except in a terminal, where the line above the
    // prompt is enough and /usage-meter opens the card when wanted.
    if (e.surface !== 'terminal') {
      void $.ui
        .open({ id: CARD, title: CARD_TITLE, placement: 'widget' })
        .catch(() => undefined)
    }

    return next(e)
  })

  on('command.run', { command: 'usage-meter' }, async $ => {
    await $.ui.open({ id: CARD, title: CARD_TITLE })

    return { text: 'Usage card opened.' }
  })

  // Pushed by the engine after each turn and whenever a limit moves a point.
  on('session.measure', async ($, e, next) => {
    const fresh = toReading(e.rateLimits, e.context, e.promptCache)

    if (!isSame(await read($, reading), fresh)) {
      await update($, reading, () => fresh)
    }

    return next(e)
  })

  // The line above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Text } = $.ui.resolve(e)
    const last = await read($, reading)
    await read($, minute)
    const view = viewOf(last, await $.clock.now())

    return (
      <Box flexDirection="column">
        <Text>
          {view.cells.map(cell => (
            <Text>
              <Text dimColor>{`${cell.label} `}</Text>
              {cell.percent === undefined ? (
                <Text dimColor>n/a</Text>
              ) : (
                <Text color={tone(cell.percent)}>{`${cell.percent}%`}</Text>
              )}
              <Text dimColor>
                {cell.reset === '' ? '   ' : ` · ${cell.reset}   `}
              </Text>
            </Text>
          ))}
          <Text dimColor>{'Chat '}</Text>
          {view.chat === undefined ? (
            <Text dimColor>n/a</Text>
          ) : (
            <Text>{view.chat}</Text>
          )}
          <Text dimColor>
            {` · ${view.cache === 'n/a' ? 'cache n/a' : view.cache}`}
          </Text>
        </Text>
        {view.missing.length > 0 && (
          <Text dimColor>{`n/a, missing data: ${view.missing.join('; ')}`}</Text>
        )}
      </Box>
    )
  })

  // The Usage card: one row and one bar per limit, then the chat's figures.
  on('ui.render', { component: 'Pane', requestId: CARD }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const last = await read($, reading)
    await read($, minute)
    const view = viewOf(last, await $.clock.now())
    const width = Math.max(10, Math.min(28, e.props.bodyColumns - 2))

    return (
      <Box flexDirection="column">
        {view.cells.map(cell => {
          const filled =
            cell.percent === undefined || cell.percent <= 0
              ? 0
              : Math.max(
                  1,
                  Math.min(width, Math.round((cell.percent / 100) * width)),
                )

          return (
            <Box flexDirection="column">
              <Text>
                <Text dimColor>{`${cell.label}: `}</Text>
                {cell.percent === undefined ? (
                  <Text dimColor>n/a</Text>
                ) : (
                  <Text color={tone(cell.percent)}>{`${cell.percent}%`}</Text>
                )}
                {cell.reset !== '' && <Text dimColor>{` · ${cell.reset}`}</Text>}
              </Text>
              {cell.percent !== undefined && (
                <Text>
                  <Text color={tone(cell.percent)}>{'█'.repeat(filled)}</Text>
                  <Text dimColor>{'░'.repeat(width - filled)}</Text>
                </Text>
              )}
            </Box>
          )
        })}
        <Text>
          <Text dimColor>{'Chat: '}</Text>
          {view.chat === undefined ? (
            <Text dimColor>n/a</Text>
          ) : (
            <Text>{view.chat}</Text>
          )}
        </Text>
        <Text>
          <Text dimColor>{'Cache: '}</Text>
          <Text dimColor={view.cache === 'n/a'}>{view.cache}</Text>
        </Text>
        {view.missing.length > 0 && (
          <Text dimColor>{`n/a, missing data: ${view.missing.join('; ')}`}</Text>
        )}
      </Box>
    )
  })
}
