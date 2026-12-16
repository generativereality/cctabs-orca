// Everything the worker knows about the cctabs command line: where it is, how to run it so it
// drives Orca, and how to read what it prints. Pure functions, so tests need no cctabs.
import type { CctabsProblem, TabRow, WorkspaceRow } from './protocol'

/** The last cctabs release without Orca support. Anything newer drives Orca. */
export const LAST_WITHOUT_ORCA = '0.8.1'

export const INSTALL_HINT = 'npm install -g @generativereality/cctabs'

/** Compares two x.y.z versions; a prerelease (`0.9.0-rc.1`) counts as its x.y.z. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/, '').split('-')[0].split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pa = parts(a)
  const pb = parts(b)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/** Picks the version out of `cctabs --version` output. */
export function parseVersion(out: string): string | null {
  const m = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(out)
  return m ? m[1] : null
}

/** True when this cctabs drives Orca: newer than 0.8.1, or a build from main (a prerelease of 0.8.2+). */
export function supportsOrca(version: string): boolean {
  return compareVersions(version, LAST_WITHOUT_ORCA) > 0
}

/**
 * Where to look for `cctabs`, in order. Orca starts from the Dock with a short PATH, so the
 * places npm, bun and Homebrew put global commands are added after it. `platform` and `env`
 * come from the caller so the answer does not depend on the machine that runs the tests.
 */
export function candidatePaths(
  env: Record<string, string | undefined>,
  platform: string,
  configured?: string
): string[] {
  const out: string[] = []
  if (configured && configured.trim()) out.push(configured.trim())
  const win = platform === 'win32'
  const sep = win ? '\\' : '/'
  const delim = win ? ';' : ':'
  const names = win ? ['cctabs.cmd', 'cctabs.exe', 'cctabs'] : ['cctabs']
  const home = env.HOME ?? env.USERPROFILE ?? ''
  const dirs = (env.PATH ?? env.Path ?? '').split(delim).filter(Boolean)
  if (win) {
    if (env.APPDATA) dirs.push(`${env.APPDATA}\\npm`)
    if (home) dirs.push(`${home}\\.bun\\bin`, `${home}\\scoop\\shims`)
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin')
    if (home) {
      dirs.push(`${home}/.bun/bin`, `${home}/.local/bin`, `${home}/.npm-global/bin`, `${home}/.volta/bin`)
      dirs.push(`${home}/.local/share/pnpm`, `${home}/Library/pnpm`)
    }
  }
  for (const dir of dirs) for (const name of names) out.push(`${dir.replace(/[\\/]+$/, '')}${sep}${name}`)
  return [...new Set(out)]
}

/**
 * On Windows, npm's `cctabs.cmd` is a batch file: Node will not start one without a shell, and a
 * shell passes every argument through cmd.exe's parser (a message with `&` or `%` in it would
 * break). Start what the batch file starts instead, which takes the arguments as they are: the
 * package's own native build (cctabs as one Rust program), else its Node entry run with node
 * (cctabs 0.9 and earlier, or the launcher). Returns the candidates in that order.
 */
export function windowsEntriesFor(cmdPath: string, arch: string): { file: string; prefix: string[] }[] {
  if (!/\.cmd$/i.test(cmdPath)) return []
  const dir = cmdPath.replace(/[\\/][^\\/]+$/, '')
  const pkg = `${dir}\\node_modules\\@generativereality\\cctabs`
  return [
    { file: `${pkg}\\dist\\win32-${arch}\\cctabs.exe`, prefix: [] },
    { file: 'node', prefix: [`${pkg}\\dist\\index.js`] },
    { file: 'node', prefix: [`${pkg}\\npm\\cctabs.js`] }
  ]
}

/** The PATH cctabs runs with: the worker's, plus the directory cctabs itself lives in. */
export function pathFor(bin: string, env: Record<string, string | undefined>, platform: string): string {
  const delim = platform === 'win32' ? ';' : ':'
  const dir = bin.replace(/[\\/][^\\/]+$/, '')
  const extra = platform === 'win32' ? [dir] : [dir, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
  const current = (env.PATH ?? env.Path ?? '').split(delim).filter(Boolean)
  return [...new Set([...current, ...extra])].join(delim)
}

interface RawSession {
  engine?: string
  tab_id?: string
  block_id?: string
  name?: string
  cwd?: string
  status?: string
  session_id?: string | null
  context?: { percent?: number } | null
}
interface RawWorkspace {
  id?: string
  name?: string
  current?: boolean
  sessions?: RawSession[]
}

/** Reads `cctabs sessions --json`. Throws when the output is not that shape. */
export function parseSessions(out: string): WorkspaceRow[] {
  const data = JSON.parse(out) as { workspaces?: RawWorkspace[] }
  if (!data || !Array.isArray(data.workspaces)) throw new Error('cctabs sessions --json printed no workspaces')
  return data.workspaces.map((w) => ({
    id: String(w.id ?? ''),
    name: String(w.name ?? w.id ?? ''),
    current: Boolean(w.current),
    tabs: (w.sessions ?? []).map(
      (s): TabRow => ({
        id: String(s.tab_id ?? s.block_id ?? ''),
        name: String(s.name ?? ''),
        engine: String(s.engine ?? 'claude'),
        status: String(s.status ?? 'unreadable'),
        cwd: String(s.cwd ?? ''),
        contextPercent: typeof s.context?.percent === 'number' ? s.context.percent : null,
        sessionId: s.session_id ?? null
      })
    )
  }))
}

/** A cctabs that does not know Orca falls back to Tabby, whose one workspace is called `tabby`. */
export function looksLikeTabby(workspaces: WorkspaceRow[]): boolean {
  return workspaces.some((w) => w.id === 'tabby')
}

/**
 * Reads `cctabs account list`: one indented `name  config-dir` line per account. Anything else is
 * a notice (on Windows its icon prints as a plain `i`, which must not read as an account).
 */
export function parseAccounts(out: string): string[] {
  return out
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .filter((line) => /^\s+\S+\s+\S/.test(line))
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((name) => /^[A-Za-z0-9][\w.-]*$/.test(name))
}

/** The last useful line of what a failed cctabs run printed, for the panel. */
export function lastLine(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter(Boolean)
  return lines.length ? lines[lines.length - 1].slice(0, 300) : ''
}

/**
 * What a finished cctabs process means: its exit code, and a reason the panel can show. A run that
 * hit the time limit says so (exit 124), instead of failing with nothing to read; a busy or slow
 * machine is where that happens.
 */
export function runResultFor(
  err: { code?: unknown; killed?: boolean; message?: string } | null,
  stdout: string,
  stderr: string,
  timeoutMs: number
): { code: number; stdout: string; stderr: string } {
  if (!err) return { code: 0, stdout, stderr }
  if (typeof err.code === 'number') return { code: err.code, stdout, stderr }
  if (err.killed)
    return { code: 124, stdout, stderr: stderr || `cctabs did not answer within ${Math.round(timeoutMs / 1000)} s and was stopped. The computer may be busy; try again.` }
  return { code: 127, stdout, stderr: stderr || err.message || '' }
}

export function problemFor(kind: CctabsProblem['kind'], detail?: string): CctabsProblem {
  if (kind === 'not-installed')
    return { kind, message: `cctabs is not installed, or not where Orca can find it. Install it with ${INSTALL_HINT}, or set its path in this plugin's settings.` }
  if (kind === 'no-orca-support')
    return { kind, message: `This cctabs${detail ? ` (${detail})` : ''} predates Orca support. Update it with ${INSTALL_HINT}.` }
  return { kind, message: detail || 'cctabs failed.' }
}

/** Tab names cctabs accepts: what a person would type, without line breaks. */
export function cleanName(name: string): string {
  return name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80)
}

export function newArgs(input: { name: string; dir: string; engine?: string; account?: string; prompt?: string }): string[] {
  const args = ['new', cleanName(input.name), input.dir, '--background']
  if (input.engine && input.engine !== 'claude') args.push('--engine', input.engine)
  if (input.account) args.push('--backend', input.account)
  if (input.prompt && input.prompt.trim()) args.push('--prompt', input.prompt)
  return args
}

export function sendArgs(tab: string, text: string): string[] {
  return ['send', tab, text]
}

export function forkArgs(tab: string, account: string, name: string): string[] {
  return ['fork', tab, '--backend', account, '--name', cleanName(name), '--background']
}

export function restoreArgs(suspended: boolean): string[] {
  return suspended ? ['restore', '--suspended'] : ['restore']
}
