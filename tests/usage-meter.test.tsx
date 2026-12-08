import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionUsage } from 'claude-code'

const NOON = Date.parse('2026-12-08T12:00:00Z')

const BAND = {
  plugin: 'usage-meter',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const CARD = {
  plugin: 'usage-meter',
  component: 'Pane',
  requestId: 'usage-meter',
  props: {
    title: 'Usage',
    isFocused: false,
    bodyColumns: 22,
    placement: 'widget',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

// Nothing sits beneath the plugin in a test: these stand for the engine.
const engine = (on: On, usage: SessionUsage) => {
  const opened: unknown[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({ value: usage }))
  on('command.register', () => ({ value: { command: 'usage-meter' } }))
  on('ui.open', (_, e) => {
    opened.push(e)

    return { value: { isPlaced: true } }
  })

  return opened
}

const texts = (node: unknown): { text: string; color?: string }[] => {
  if (typeof node === 'string') {
    return [{ text: node }]
  }
  if (node === null || typeof node !== 'object') {
    return []
  }
  if (Array.isArray(node)) {
    return node.flatMap(texts)
  }
  const { props, children } = node as {
    props?: { color?: string }
    children?: unknown
  }
  const below = texts(children)
  const color = props?.color

  return color === undefined ? below : below.map(one => ({ ...one, color }))
}

const lineOf = (tree: unknown) =>
  texts(tree)
    .map(one => one.text)
    .join('')

const FULL: SessionUsage = {
  startedAt: NOON,
  context: { window: 1_000_000, tokens: 182_825, percent: 18 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-12-08T14:14:00Z' },
    { kind: 'seven_day', percentUsed: 85, resetsAt: '2026-12-11T16:00:00Z' },
  ],
  promptCache: { isWarm: true, expiresAt: NOON + 42 * 60_000, ttl: '1h' },
}

test('the line shows real figures, colored by the thresholds', async ($, on) => {
  mock.clock(on, { now: NOON })
  engine(on, FULL)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const runs = texts(await ui.drawn())

    expect(runs.map(one => one.text).join('')).toBe(
      'Session 23.5% · resets in 2h 14m   Week 85% · resets in 3d 4h   ' +
        'Chat 182,825 / 1M tokens · cached for 42m',
    )
    expect(runs.find(one => one.text === '23.5%')?.color).toBe('success')
    expect(runs.find(one => one.text === '85%')?.color).toBe('error')
    await ui.unmount()
  }
})

test('the card shows the same figures with a bar for each limit', async ($, on) => {
  mock.clock(on, { now: NOON })
  const opened = engine(on, FULL)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  // It opens by itself as a widget beside the chat.
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ id: 'usage-meter', placement: 'widget' })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...CARD, surface })
    const runs = texts(await ui.drawn())
    const line = runs.map(one => one.text).join('|')

    expect(line).toContain('Session: |23.5%| · resets in 2h 14m')
    expect(line).toContain('Week: |85%| · resets in 3d 4h')
    expect(line).toContain('Chat: |182,825 / 1M tokens')
    expect(line).toContain('Cache: |cached for 42m')
    // 20 cells across: 23.5% fills 5 of them, 85% fills 17.
    expect(runs.find(one => one.text === '█'.repeat(5))?.color).toBe('success')
    expect(runs.find(one => one.text === '█'.repeat(17))?.color).toBe('error')
    expect(line).toContain('░'.repeat(15))
    await ui.unmount()
  }
})

test('in a terminal the card waits for /usage-meter', async ($, on) => {
  mock.clock(on, { now: NOON })
  const opened = engine(on, FULL)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(opened).toHaveLength(0)

  await $.command.run({ command: 'usage-meter', args: '' })
  expect(opened).toHaveLength(1)
})

test('any other window the account reports gets a cell of its own', async ($, on) => {
  mock.clock(on, { now: NOON })
  engine(on, {
    ...FULL,
    rateLimits: [
      ...FULL.rateLimits,
      { kind: 'seven_day_fable', percentUsed: 10, resetsAt: '2026-12-13T23:00:00Z' },
    ],
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect(lineOf(await ui.drawn())).toContain(
    'seven day fable 10% · resets in 5d 11h',
  )
  await ui.unmount()
})

test('a figure the engine does not report is n/a, its source named', async ($, on) => {
  mock.clock(on, { now: NOON })
  engine(on, { startedAt: NOON, context: { window: 200_000 }, rateLimits: [] })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const site of [BAND, CARD]) {
    const ui = await $.ui.mount({ ...site, surface: 'desktop' })
    const line = lineOf(await ui.drawn())

    expect(line).toContain('"five_hour" rate-limit window')
    expect(line).toContain('"seven_day" rate-limit window')
    expect(line).toContain('chat tokens')
    expect(line).toContain('prompt cache')
    expect(line).not.toContain('%')
    expect(line).not.toContain('█')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(lineOf(await ui.drawn())).toContain(
    'Session n/a   Week n/a   Chat n/a · cache n/a',
  )
  await ui.unmount()
})

test('a pushed measurement and the clock both refresh the line', async ($, on) => {
  const clock = mock.clock(on, { now: NOON })
  engine(on, {
    startedAt: NOON,
    context: { window: 200_000, tokens: 900 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 49.9, resetsAt: '2026-12-08T12:30:00Z' },
      { kind: 'seven_day', percentUsed: 50, resetsAt: '2026-12-09T12:00:00Z' },
    ],
    promptCache: { isWarm: true, expiresAt: NOON + 5 * 60_000, ttl: '5m' },
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const colorOf = async (text: string) =>
    texts(await ui.drawn()).find(one => one.text === text)?.color

  expect(lineOf(await ui.drawn())).toBe(
    'Session 49.9% · resets in 30m   Week 50% · resets in 1d 0h   ' +
      'Chat 900 / 200k tokens · cached for 5m',
  )
  expect(await colorOf('49.9%')).toBe('success')
  expect(await colorOf('50%')).toBe('warning')

  // The timer alone moves the countdowns, with no reload and no new turn.
  await clock.advance(10 * 60_000)
  expect(lineOf(await ui.drawn())).toContain('Session 49.9% · resets in 20m')
  expect(lineOf(await ui.drawn())).toContain('· not cached')

  // The engine pushes a new measurement: the line follows it.
  await $.session.measure({
    context: { window: 200_000, tokens: 12_345 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 80, resetsAt: '2026-12-08T12:30:00Z' },
      { kind: 'seven_day', percentUsed: 80.1, resetsAt: '2026-12-09T12:00:00Z' },
    ],
    promptCache: { isWarm: true, expiresAt: NOON + 70 * 60_000, ttl: '1h' },
    changed: ['context', 'rateLimits', 'promptCache'],
  })
  expect(lineOf(await ui.drawn())).toContain(
    'Session 80% · resets in 20m   Week 80.1%',
  )
  expect(lineOf(await ui.drawn())).toContain(
    'Chat 12,345 / 200k tokens · cached for 1h 0m',
  )
  expect(await colorOf('80%')).toBe('warning')
  expect(await colorOf('80.1%')).toBe('error')

  await ui.unmount()
})

test('a window past its reset shows n/a, not the stale percentage', async ($, on) => {
  mock.clock(on, { now: NOON })
  engine(on, {
    startedAt: NOON,
    context: { window: 1_000_000, tokens: 10 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 97, resetsAt: '2026-12-08T11:00:00Z' },
      { kind: 'seven_day', percentUsed: 12 },
    ],
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const line = lineOf(await ui.drawn())

  expect(line).toContain('Session n/a · window has reset   Week 12% · reset n/a')
  expect(line).not.toContain('97')
  expect(line).toContain('session limit (window reset')
  expect(line).toContain('week reset time')
  await ui.unmount()
})
