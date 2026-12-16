// The pure cctabs helpers: versions, where cctabs is looked for, what its output means.
import { assert, test } from 'orca/testing'
import {
  candidatePaths,
  compareVersions,
  forkArgs,
  lastLine,
  looksLikeTabby,
  newArgs,
  parseAccounts,
  parseSessions,
  parseVersion,
  pathFor,
  runResultFor,
  supportsOrca,
  windowsEntriesFor
} from './cctabs'

test('only a cctabs newer than 0.8.1 drives Orca', () => {
  assert.equal(supportsOrca('0.8.0'), false)
  assert.equal(supportsOrca('0.8.1'), false)
  assert.equal(supportsOrca('0.8.2'), true)
  assert.equal(supportsOrca('0.9.0'), true)
  assert.equal(supportsOrca('1.0.0'), true)
  assert.equal(supportsOrca('0.9.0-rc.1'), true)
  assert.equal(compareVersions('v0.10.0', '0.9.9'), 1)
})

test('reads the version cctabs prints', () => {
  assert.equal(parseVersion('0.9.0\n'), '0.9.0')
  assert.equal(parseVersion('@generativereality/cctabs v0.9.0-rc.2'), '0.9.0-rc.2')
  assert.equal(parseVersion('command not found'), null)
})

test('looks in the setting first, then PATH, then where npm, bun and Homebrew put commands', () => {
  const paths = candidatePaths({ PATH: '/usr/bin:/bin', HOME: '/Users/a' }, 'darwin', ' /x/cctabs ')
  assert.equal(paths[0], '/x/cctabs')
  assert.equal(paths[1], '/usr/bin/cctabs')
  assert.ok(paths.includes('/opt/homebrew/bin/cctabs'))
  assert.ok(paths.includes('/Users/a/.bun/bin/cctabs'))
  assert.equal(new Set(paths).size, paths.length)
})

test('on Windows, finds npm’s cctabs.cmd and runs its entry with node', () => {
  const paths = candidatePaths({ Path: 'C:\\Windows', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\a' }, 'win32')
  assert.ok(paths.includes('C:\\Users\\a\\AppData\\Roaming\\npm\\cctabs.cmd'))
  const pkg = 'C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@generativereality\\cctabs'
  assert.deepEqual(windowsEntriesFor('C:\\Users\\a\\AppData\\Roaming\\npm\\cctabs.cmd', 'arm64'), [
    { file: `${pkg}\\dist\\win32-arm64\\cctabs.exe`, prefix: [] },
    { file: 'node', prefix: [`${pkg}\\dist\\index.js`] },
    { file: 'node', prefix: [`${pkg}\\npm\\cctabs.js`] }
  ])
  assert.deepEqual(windowsEntriesFor('C:\\tools\\cctabs.exe', 'x64'), [])
  assert.equal(pathFor('C:\\npm\\cctabs.cmd', { Path: 'C:\\Windows' }, 'win32'), 'C:\\Windows;C:\\npm')
})

test('the PATH cctabs runs with can find orca, node and cctabs itself', () => {
  const p = pathFor('/Users/a/.bun/bin/cctabs', { PATH: '/usr/bin' }, 'darwin').split(':')
  assert.ok(p.includes('/Users/a/.bun/bin'))
  assert.ok(p.includes('/opt/homebrew/bin'))
})

const SESSIONS = JSON.stringify({
  workspaces: [
    {
      id: 'w1::/r/app',
      name: 'app',
      current: true,
      sessions: [
        { engine: 'claude', tab_id: 't1', name: 'api', cwd: '/r/app', status: 'idle', session_id: 's1', context: { percent: 42 } },
        { engine: 'codex', block_id: 't2', name: 'review', cwd: '/r/app', status: 'active', session_id: null },
        { engine: 'claude', tab_id: 't3', name: 'old', cwd: '/r/app', status: 'suspended', session_id: 's3', context: null }
      ]
    },
    { id: 'w2::/r/site', name: 'site', current: false, sessions: [] }
  ]
})

test('reads cctabs sessions --json', () => {
  const ws = parseSessions(SESSIONS)
  assert.equal(ws.length, 2)
  assert.deepEqual(ws[0].tabs[0], { id: 't1', name: 'api', engine: 'claude', status: 'idle', cwd: '/r/app', contextPercent: 42, sessionId: 's1' })
  assert.equal(ws[0].tabs[1].id, 't2')
  assert.equal(ws[0].tabs[2].contextPercent, null)
  assert.equal(looksLikeTabby(ws), false)
  assert.equal(looksLikeTabby(parseSessions('{"workspaces":[{"id":"tabby","name":"tabby","sessions":[]}]}')), true)
  assert.throws(() => parseSessions('{}'))
})

test('reads cctabs account list', () => {
  assert.deepEqual(parseAccounts('  work                   /Users/a/.claude-work\n  client-b               /Users/a/.claude-client-b\n'), ['work', 'client-b'])
  assert.deepEqual(parseAccounts(''), [])
  assert.deepEqual(parseAccounts('i No other Claude accounts yet. Add one: cctabs account add <name>\n'), [])
  assert.deepEqual(parseAccounts('\u2139 No other Claude accounts yet. Add one: cctabs account add <name>\n'), [])
})

test('builds the cctabs command lines', () => {
  assert.deepEqual(newArgs({ name: 'tests\n', dir: '/r', engine: 'claude' }), ['new', 'tests', '/r', '--background'])
  assert.deepEqual(newArgs({ name: 'x', dir: '/r', engine: 'codex', prompt: 'go' }), ['new', 'x', '/r', '--background', '--engine', 'codex', '--prompt', 'go'])
  assert.deepEqual(newArgs({ name: 'x', dir: '/r', account: 'work', prompt: '  ' }), ['new', 'x', '/r', '--background', '--backend', 'work'])
  assert.deepEqual(forkArgs('t1', 'work', 'api (work)'), ['fork', 't1', '--backend', 'work', '--name', 'api (work)', '--background'])
})

test('keeps the last line of an error, without colours', () => {
  assert.equal(lastLine('\u001b[31mfirst\u001b[0m\n\n  No tab matches "x"  \n'), 'No tab matches "x"')
})

test('a run that hit the time limit says so, rather than failing with nothing to read', () => {
  const r = runResultFor({ killed: true, code: null as unknown as undefined }, '', '', 60_000)
  assert.equal(r.code, 124)
  assert.match(r.stderr, /did not answer within 60 s/)
  assert.equal(runResultFor({ code: 2 }, 'out', 'why', 1000).stderr, 'why')
  assert.equal(runResultFor({ code: 'ENOENT', message: 'spawn cctabs ENOENT' }, '', '', 1000).code, 127)
  assert.equal(runResultFor(null, 'ok', '', 1000).code, 0)
})
