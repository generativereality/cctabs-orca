// Runs src/worker.ts's activate(orca) over a mock host, with cctabs replaced by a stand-in.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { sys } from './worker'

const SESSIONS = JSON.stringify({
  workspaces: [
    {
      id: 'w1::/r/app',
      name: 'app',
      current: true,
      sessions: [{ engine: 'claude', tab_id: 't1', name: 'api', cwd: '/r/app', status: 'idle', session_id: 's1', context: { percent: 42 } }]
    }
  ]
})

interface Call {
  file: string
  args: string[]
  env: Record<string, string | undefined>
}

function standIn(opts: { version?: string; sessions?: string; fail?: Record<string, string> } = {}): Call[] {
  const calls: Call[] = []
  sys.platform = 'darwin'
  sys.env = { PATH: '/usr/bin', HOME: '/Users/a' }
  sys.exists = (p: string) => p === '/opt/homebrew/bin/cctabs'
  sys.now = () => 1000
  sys.run = async (file, args, env) => {
    calls.push({ file, args, env })
    const verb = args[0]
    if (opts.fail && verb in opts.fail) return { code: 1, stdout: '', stderr: `boom\n${opts.fail[verb]}\n` }
    if (verb === '--version') return { code: 0, stdout: `${opts.version ?? '0.9.0'}\n`, stderr: '' }
    if (verb === 'sessions') return { code: 0, stdout: opts.sessions ?? SESSIONS, stderr: '' }
    if (verb === 'account') return { code: 0, stdout: '  work   /Users/a/.claude-work\n', stderr: '' }
    return { code: 0, stdout: 'ok\n', stderr: '' }
  }
  return calls
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

test('reads the tabs through cctabs, told to drive Orca', async () => {
  const calls = standIn()
  const worker = await mountWorker(main, { host: mockHost() })
  const state = await worker.request('cctabs.state')
  assert.equal(state.ok, true)
  assert.equal(state.version, '0.9.0')
  assert.deepEqual(state.accounts, ['work'])
  assert.equal(state.workspaces[0].tabs[0].name, 'api')
  assert.equal(calls[0].file, '/opt/homebrew/bin/cctabs')
  for (const c of calls) assert.equal(c.env.CCTABS_TERMINAL, 'orca')
  assert.ok(String(calls[0].env.PATH).split(':').includes('/opt/homebrew/bin'))
  await worker.deactivate()
})

test('says how to install cctabs when it is missing', async () => {
  standIn()
  sys.exists = () => false
  const worker = await mountWorker(main, { host: mockHost() })
  const state = await worker.request('cctabs.state')
  assert.equal(state.ok, false)
  assert.equal(state.problem?.kind, 'not-installed')
  assert.match(state.problem?.message ?? '', /npm install -g @generativereality\/cctabs/)
  await worker.deactivate()
})

test('refuses a cctabs without Orca support, before it can touch another terminal', async () => {
  const calls = standIn({ version: '0.8.1' })
  const worker = await mountWorker(main, { host: mockHost() })
  const state = await worker.request('cctabs.state')
  assert.equal(state.problem?.kind, 'no-orca-support')
  assert.deepEqual(calls.map((c) => c.args[0]), ['--version'])
  await worker.deactivate()
})

test('refuses an answer from Tabby, should a cctabs fall back to it', async () => {
  standIn({ sessions: '{"workspaces":[{"id":"tabby","name":"tabby","current":true,"sessions":[]}]}' })
  const worker = await mountWorker(main, { host: mockHost() })
  const state = await worker.request('cctabs.state')
  assert.equal(state.problem?.kind, 'no-orca-support')
  await worker.deactivate()
})

test('uses the path set in the plugin settings first', async () => {
  const calls = standIn()
  sys.exists = (p: string) => p === '/custom/cctabs' || p === '/opt/homebrew/bin/cctabs'
  const worker = await mountWorker(main, { host: mockHost({ settings: { cctabsPath: '/custom/cctabs' } }) })
  await worker.request('cctabs.state')
  assert.equal(calls[0].file, '/custom/cctabs')
  await worker.deactivate()
})

test('sends a message, then posts done and a fresh read', async () => {
  const calls = standIn()
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('cctabs.send', { tab: 't1', text: 'run the tests & report' }), { started: true })
  await settle()
  assert.deepEqual(calls[0].args, ['send', 't1', 'run the tests & report'])
  const events = worker.posts.map((p: { event: string }) => p.event)
  assert.deepEqual(events, ['cctabs.busy', 'cctabs.done', 'cctabs.state'])
  assert.deepEqual(worker.posts[1].payload, { op: 'send', tab: 't1', ok: true, message: 'Sent' })
  await worker.deactivate()
})

test('reports the last line of a failed verb', async () => {
  standIn({ fail: { wake: 'No suspended tab matches "t9"' } })
  const worker = await mountWorker(main, { host: mockHost() })
  await worker.request('cctabs.wake', { tab: 't9' })
  await settle()
  assert.deepEqual(worker.posts[1].payload, { op: 'wake', tab: 't9', ok: false, message: 'No suspended tab matches "t9"' })
  await worker.deactivate()
})

test('opens a tab in the background and continues one on another account', async () => {
  const calls = standIn()
  const worker = await mountWorker(main, { host: mockHost() })
  await worker.request('cctabs.new', { name: 'tests', dir: '/r/app', engine: 'claude', account: 'work', prompt: 'hi' })
  await worker.request('cctabs.fork', { tab: 't1', account: 'work', name: 'api (work)' })
  await worker.request('cctabs.suspend', { tab: 't1' })
  await worker.request('cctabs.restore', { suspended: true })
  await settle()
  const verbs = calls.filter((c) => !['--version', 'sessions', 'account'].includes(c.args[0])).map((c) => c.args)
  assert.deepEqual(verbs, [
    ['new', 'tests', '/r/app', '--background', '--backend', 'work', '--prompt', 'hi'],
    ['fork', 't1', '--backend', 'work', '--name', 'api (work)', '--background'],
    ['suspend', 't1'],
    ['restore', '--suspended']
  ])
  await worker.deactivate()
})

test('refuses a verb with nothing to act on', async () => {
  standIn()
  const worker = await mountWorker(main, { host: mockHost() })
  await assert.rejects(() => worker.request('cctabs.send', { tab: 't1', text: '  ' }))
  await assert.rejects(() => worker.request('cctabs.new', { name: '', dir: '/r' }))
  await worker.deactivate()
})
