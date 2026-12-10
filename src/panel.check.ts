// `orca plugin check` renders the panel once per scenario; `orca plugin shot --scenario` draws
// one for the listing images. Sample data only: never real tabs or accounts.
import { defineCheck } from 'orca/testing'

const tabs = [
  { id: 't1', name: 'api: auth refactor', engine: 'claude', status: 'active', cwd: '~/code/shop', contextPercent: 38, sessionId: 's1' },
  { id: 't2', name: 'tests', engine: 'claude', status: 'idle', cwd: '~/code/shop', contextPercent: 12, sessionId: 's2' },
  { id: 't3', name: 'review', engine: 'codex', status: 'idle', cwd: '~/code/shop', contextPercent: 21, sessionId: 's3' },
  { id: 't4', name: 'docs', engine: 'claude', status: 'suspended', cwd: '~/code/shop', contextPercent: 64, sessionId: 's4' },
  { id: 't5', name: 'release notes', engine: 'claude', status: 'idle', cwd: '~/code/shop', contextPercent: 7, sessionId: 's5' }
]

const fleet = {
  ok: true,
  problem: null,
  version: '0.9.0',
  workspaces: [
    { id: 'w1', name: 'shop', current: true, tabs },
    { id: 'w2', name: 'site', current: false, tabs: tabs.slice(0, 2).map((t) => ({ ...t, id: `${t.id}s`, cwd: '~/code/site' })) }
  ],
  accounts: ['work', 'client'],
  readAt: 0
}

export default defineCheck({
  fleet: { requests: { 'cctabs.state': () => fleet } },
  'tab picked': { requests: { 'cctabs.state': () => fleet }, persisted: { workspace: { pickedTab: 't1' } } },
  'new tab': { requests: { 'cctabs.state': () => fleet }, persisted: { plugin: { newOpen: true } } },
  empty: { requests: { 'cctabs.state': () => ({ ...fleet, workspaces: [{ id: 'w1', name: 'shop', current: true, tabs: [] }] }) } },
  'not installed': {
    requests: {
      'cctabs.state': () => ({
        ok: false,
        problem: {
          kind: 'not-installed',
          message: 'cctabs is not installed, or not where Orca can find it. Install it with npm install -g @generativereality/cctabs, or set its path in this plugin\'s settings.'
        },
        version: null,
        workspaces: [],
        accounts: [],
        readAt: 0
      })
    }
  }
})
