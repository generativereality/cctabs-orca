// The plugin's worker: runs the cctabs command line for the panel, with CCTABS_TERMINAL=orca so
// cctabs drives Orca's own tabs. One process per call, no shell, bounded time and output.
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  candidatePaths,
  forkArgs,
  lastLine,
  looksLikeTabby,
  newArgs,
  parseAccounts,
  parseSessions,
  parseVersion,
  pathFor,
  problemFor,
  restoreArgs,
  sendArgs,
  supportsOrca,
  windowsEntriesFor
} from './cctabs'
import type { CctabsState, OpResult } from './protocol'

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/** Process access, replaced by the tests. */
export const sys = {
  platform: process.platform as string,
  arch: process.arch as string,
  env: process.env as Record<string, string | undefined>,
  exists: (path: string) => existsSync(path),
  now: () => Date.now(),
  run(file: string, args: string[], env: Record<string, string | undefined>, timeoutMs: number): Promise<RunResult> {
    return new Promise((resolve) => {
      execFile(
        file,
        args,
        { env: env as NodeJS.ProcessEnv, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => {
          const err = error as (Error & { code?: unknown; killed?: boolean }) | null
          const code = !err ? 0 : typeof err.code === 'number' ? err.code : err.killed ? 124 : 127
          resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (err && code === 127 ? err.message : '') })
        }
      )
    })
  }
}

const READ_TIMEOUT_MS = 60_000
/** wake and new wait for the agent's ready prompt (up to 120 s in cctabs). */
const VERB_TIMEOUT_MS = 180_000
/** restore starts every stopped agent in turn and checks each came back: allow a whole fleet. */
const RESTORE_TIMEOUT_MS = 20 * 60_000

interface Resolved {
  file: string
  prefix: string[]
}

async function resolveCctabs(orca: OrcaWorkerApi): Promise<Resolved | null> {
  let configured: string | undefined
  try {
    const value = await orca.settings.get('cctabsPath')
    if (typeof value === 'string') configured = value
  } catch {
    configured = undefined
  }
  for (const path of candidatePaths(sys.env, sys.platform, configured)) {
    if (!sys.exists(path)) continue
    if (sys.platform === 'win32') {
      const entries = windowsEntriesFor(path, sys.arch)
      const entry = entries.find((e) => sys.exists(e.prefix[0] ?? e.file))
      if (entry) return entry
      if (entries.length) continue
    }
    return { file: path, prefix: [] }
  }
  return null
}

function envFor(bin: Resolved): Record<string, string | undefined> {
  const anchor = bin.prefix[0] ?? bin.file
  return { ...sys.env, CCTABS_TERMINAL: 'orca', NO_COLOR: '1', PATH: pathFor(anchor, sys.env, sys.platform) }
}

async function cctabs(orca: OrcaWorkerApi, args: string[], timeoutMs: number): Promise<RunResult | null> {
  const bin = await resolveCctabs(orca)
  if (!bin) return null
  return sys.run(bin.file, [...bin.prefix, ...args], envFor(bin), timeoutMs)
}

export async function readState(orca: OrcaWorkerApi): Promise<CctabsState> {
  const base = { workspaces: [], accounts: [], readAt: sys.now() }
  const v = await cctabs(orca, ['--version'], READ_TIMEOUT_MS)
  if (!v || v.code === 127) return { ok: false, problem: problemFor('not-installed'), version: null, ...base }
  const version = parseVersion(v.stdout + v.stderr)
  if (!version) return { ok: false, problem: problemFor('failed', lastLine(v.stderr + v.stdout) || 'cctabs --version printed no version'), version: null, ...base }
  if (!supportsOrca(version)) return { ok: false, problem: problemFor('no-orca-support', version), version, ...base }

  const [sessions, accounts] = await Promise.all([
    cctabs(orca, ['sessions', '--json'], READ_TIMEOUT_MS),
    cctabs(orca, ['account', 'list'], READ_TIMEOUT_MS)
  ])
  if (!sessions || sessions.code !== 0)
    return { ok: false, problem: problemFor('failed', lastLine((sessions?.stderr ?? '') + (sessions?.stdout ?? ''))), version, ...base }
  let workspaces
  try {
    workspaces = parseSessions(sessions.stdout)
  } catch (e) {
    return { ok: false, problem: problemFor('failed', (e as Error).message), version, ...base }
  }
  if (looksLikeTabby(workspaces)) return { ok: false, problem: problemFor('no-orca-support', version), version, ...base }
  return {
    ok: true,
    problem: null,
    version,
    workspaces,
    accounts: accounts && accounts.code === 0 ? parseAccounts(accounts.stdout) : [],
    readAt: sys.now()
  }
}

/** Runs one verb in the background: answers the panel at once, posts busy, done and a fresh state. */
function startVerb(orca: OrcaWorkerApi, op: string, tab: string | null, args: string[], okMessage: string): { started: true } {
  const timeoutMs = op === 'restore' ? RESTORE_TIMEOUT_MS : VERB_TIMEOUT_MS
  orca.panels.post('cctabs.busy', { op, tab })
  void (async () => {
    let result: OpResult
    try {
      const r = await cctabs(orca, args, timeoutMs)
      if (!r) result = { op, tab, ok: false, message: problemFor('not-installed').message }
      else if (r.code === 0) result = { op, tab, ok: true, message: okMessage }
      else result = { op, tab, ok: false, message: lastLine(r.stderr + '\n' + r.stdout) || `cctabs ${args[0]} failed (exit ${r.code})` }
    } catch (e) {
      result = { op, tab, ok: false, message: (e as Error).message }
    }
    orca.panels.post('cctabs.done', result)
    orca.panels.post('cctabs.state', await readState(orca))
  })()
  return { started: true }
}

function required(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    const err = new Error(`${what} is required`) as Error & { code: string }
    err.code = 'invalid_params'
    throw err
  }
  return value
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('cctabs.state', () => readState(orca))

  orca.panels.handle('cctabs.new', (input) => {
    const name = required(input.name, 'A tab name')
    const dir = required(input.dir, 'A folder')
    return startVerb(orca, 'new', null, newArgs({ ...input, name, dir }), `Opened “${name}”`)
  })
  orca.panels.handle('cctabs.send', ({ tab, text }) =>
    startVerb(orca, 'send', tab, sendArgs(required(tab, 'A tab'), required(text, 'A message')), 'Sent')
  )
  orca.panels.handle('cctabs.suspend', ({ tab }) =>
    startVerb(orca, 'suspend', tab, ['suspend', required(tab, 'A tab')], 'Suspended')
  )
  orca.panels.handle('cctabs.wake', ({ tab }) => startVerb(orca, 'wake', tab, ['wake', required(tab, 'A tab')], 'Awake'))
  orca.panels.handle('cctabs.fork', ({ tab, account, name }) =>
    startVerb(
      orca,
      'fork',
      tab,
      forkArgs(required(tab, 'A tab'), required(account, 'An account'), required(name, 'A name')),
      `Continued as “${name}”`
    )
  )
  orca.panels.handle('cctabs.restore', ({ suspended }) =>
    startVerb(orca, 'restore', null, restoreArgs(Boolean(suspended)), 'Restored')
  )

  orca.commands.register('restore', () => {
    startVerb(orca, 'restore', null, restoreArgs(false), 'Restored')
  })
  orca.commands.register('restoreSuspended', () => {
    startVerb(orca, 'restore', null, restoreArgs(true), 'Restored, suspended')
  })
}
