// The cctabs panel: the agent tabs cctabs sees in Orca, and its verbs on them.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Button,
  Callout,
  Card,
  Code,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  on,
  plugin,
  read,
  Row,
  Select,
  set,
  Skeleton,
  Stack,
  Table,
  Text,
  Textarea,
  type PanelContext
} from 'orca'
import type { CctabsState, OpResult, TabRow, WorkspaceRow } from './protocol'

const state = atom<CctabsState | null>(null)
const reading = atom(false)
/** Verbs in flight, by `op:tab`. */
const busy = atom<string[]>([])
const lastResult = atom<OpResult | null>(null)

const pickedWorkspace = atom<string | null>(null)
const pickedTab = atom<string | null>('pickedTab', null, { persist: 'workspace' })
const message = atom('')
const forkAccount = atom('anthropic')
const forkName = atom('')

const newName = atom('')
const newDir = atom('')
const newEngine = atom('newEngine', 'claude', { persist: 'plugin' })
const newAccount = atom('anthropic')
const newPrompt = atom('')
const newOpen = atom('newOpen', false, { persist: 'plugin' })

const ENGINES = ['claude', 'codex', 'opencode', 'pi', 'grok']

export const STATUS_LABEL: Record<string, string> = {
  active: 'working',
  idle: 'idle',
  suspended: 'suspended',
  terminal: 'no agent',
  unreadable: 'unknown'
}

function key(op: string, tab: string | null): string {
  return `${op}:${tab ?? ''}`
}

let inFlight = false
let again = false

/**
 * Reads the tabs again. Orca's workspaces change often (every tab opened, closed, renamed), so a
 * call while a read is running asks for one more read after it, never a pile of them. (No
 * timers: a components panel that waits on setTimeout stops answering Orca.)
 */
export async function refresh(): Promise<void> {
  if (inFlight) {
    again = true
    return
  }
  inFlight = true
  set(reading, true)
  try {
    do {
      again = false
      set(state, await plugin.request('cctabs.state', undefined as never, { timeoutMs: 90_000 }))
    } while (again)
  } finally {
    inFlight = false
    set(reading, false)
  }
}

export function setup(ctx: PanelContext): void {
  let heardFirst = false
  ctx.subscriptions.push(
    plugin.on('cctabs.state', (next) => set(state, next)),
    plugin.on('cctabs.busy', ({ op, tab }) => set(busy, [...read(busy), key(op, tab)])),
    plugin.on('cctabs.done', (result) => {
      set(busy, read(busy).filter((k) => k !== key(result.op, result.tab)))
      set(lastResult, result)
    }),
    on('workspace.changed', () => {
      // Orca sends one right away on subscribe; the read below covers it.
      if (!heardFirst) {
        heardFirst = true
        return
      }
      void refresh()
    })
  )
  void refresh()
}

function workspaceShown(s: CctabsState): WorkspaceRow | null {
  const picked = read(pickedWorkspace)
  return (
    s.workspaces.find((w) => w.id === picked) ??
    s.workspaces.find((w) => w.current) ??
    s.workspaces[0] ??
    null
  )
}

function accountOptions(s: CctabsState) {
  return [{ value: 'anthropic', label: 'Default account' }, ...s.accounts.map((a) => ({ value: a, label: a }))]
}

function contextCell(tab: TabRow): string {
  return tab.contextPercent === null ? '' : `${tab.contextPercent}%`
}

async function run(op: 'send' | 'suspend' | 'wake' | 'fork' | 'new' | 'restore', input: never): Promise<void> {
  set(lastResult, null)
  await plugin.request(`cctabs.${op}` as 'cctabs.send', input)
}

function TabActions({ tab, s }: { tab: TabRow; s: CctabsState }) {
  const suspended = tab.status === 'suspended'
  const sending = read(busy).includes(key('send', tab.id))
  const toggling = read(busy).includes(key(suspended ? 'wake' : 'suspend', tab.id))
  const forking = read(busy).includes(key('fork', tab.id))
  const text = read(message)
  const send = (value: string) => {
    if (!value.trim()) return
    void run('send', { tab: tab.id, text: value } as never)
    set(message, '')
  }
  return (
    <Card title={tab.name} description={`${tab.engine} · ${STATUS_LABEL[tab.status] ?? tab.status} · ${tab.cwd}`}>
      <Stack gap="sm">
        <Textarea
          label={`Message to ${tab.name}`}
          rows={3}
          value={text}
          placeholder="Typed into the tab and sent (Cmd+Enter)"
          onChange={(v) => set(message, v)}
          onSubmit={send}
        />
        <Row gap="xs" wrap>
          <Button disabled={sending || !text.trim()} onPress={() => send(read(message))}>
            {sending ? 'Sending…' : 'Send'}
          </Button>
          {tab.status === 'terminal' ? null : (
            <Button
              variant="outline"
              disabled={toggling}
              onPress={() => run(suspended ? 'wake' : 'suspend', { tab: tab.id } as never)}
            >
              {toggling ? (suspended ? 'Waking…' : 'Suspending…') : suspended ? 'Wake' : 'Suspend'}
            </Button>
          )}
        </Row>
        {tab.engine === 'claude' && tab.sessionId ? (
          <Stack gap="xs">
            <Select
              label="Continue this conversation on"
              value={read(forkAccount)}
              options={accountOptions(s)}
              onChange={(v) => set(forkAccount, v)}
            />
            <Row gap="xs">
              <Input
                label="Name of the new tab"
                labelHidden
                placeholder={`${tab.name} (${read(forkAccount) === 'anthropic' ? 'default' : read(forkAccount)})`}
                value={read(forkName)}
                onChange={(v) => set(forkName, v)}
              />
              <Button
                variant="outline"
                disabled={forking}
                onPress={() => {
                  const account = read(forkAccount)
                  const name = read(forkName).trim() || `${tab.name} (${account === 'anthropic' ? 'default' : account})`
                  void run('fork', { tab: tab.id, account, name } as never)
                  set(forkName, '')
                }}
              >
                {forking ? 'Opening…' : 'Continue'}
              </Button>
            </Row>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  )
}

function NewTab({ s, ws, tab }: { s: CctabsState; ws: WorkspaceRow | null; tab: TabRow | null }) {
  const opening = read(busy).includes(key('new', null))
  const folderGuess = tab?.cwd || ws?.tabs[0]?.cwd || ''
  const name = read(newName)
  const dir = read(newDir) || folderGuess
  return (
    <Collapsible
      title="New agent tab"
      description="Opens behind the tab you are in"
      open={read(newOpen)}
      onChange={(open) => set(newOpen, open)}
    >
      <Stack gap="sm">
        <Input label="Name" value={name} placeholder="e.g. tests" onChange={(v) => set(newName, v)} />
        <Input label="Folder" value={dir} placeholder="/path/to/repo" onChange={(v) => set(newDir, v)} />
        <Row gap="xs">
          <Select
            label="Agent"
            value={read(newEngine)}
            options={ENGINES.map((e) => ({ value: e, label: e }))}
            onChange={(v) => set(newEngine, v)}
          />
          {read(newEngine) === 'claude' ? (
            <Select label="Account" value={read(newAccount)} options={accountOptions(s)} onChange={(v) => set(newAccount, v)} />
          ) : null}
        </Row>
        <Textarea label="First message (optional)" rows={2} value={read(newPrompt)} onChange={(v) => set(newPrompt, v)} />
        <Button
          disabled={opening || !name.trim() || !dir.trim()}
          onPress={() => {
            const engine = read(newEngine)
            const account = engine === 'claude' && read(newAccount) !== 'anthropic' ? read(newAccount) : undefined
            void run('new', { name: name.trim(), dir: dir.trim(), engine, account, prompt: read(newPrompt) } as never)
            set(newName, '')
            set(newPrompt, '')
          }}
        >
          {opening ? 'Opening…' : 'Open tab'}
        </Button>
      </Stack>
    </Collapsible>
  )
}

function Restore() {
  const restoring = read(busy).includes(key('restore', null))
  return (
    <Collapsible title="Restore" description="After a crash, an update or a reboot">
      <Stack gap="sm">
        <Text muted size="sm">
          Starts the agent again, on its own conversation, in every tab whose agent stopped. Suspended brings them back
          as placeholders that wake on Enter: seconds for a whole fleet.
        </Text>
        <Row gap="xs">
          <Button disabled={restoring} onPress={() => run('restore', { suspended: false } as never)}>
            {restoring ? 'Restoring…' : 'Restore'}
          </Button>
          <Button variant="outline" disabled={restoring} onPress={() => run('restore', { suspended: true } as never)}>
            Restore suspended
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

export default function Panel() {
  const s = read(state)
  const result = read(lastResult)
  const header = (
    <Row justify="between">
      <Heading>Agent tabs</Heading>
      <IconButton icon="refresh" label="Read the tabs again" variant="ghost" disabled={read(reading)} onPress={refresh} />
    </Row>
  )
  if (!s) {
    return (
      <Stack gap="md">
        {header}
        <Skeleton shape="text" lines={4} label="Reading the tabs" />
      </Stack>
    )
  }
  if (!s.ok || s.problem) {
    return (
      <Stack gap="md">
        {header}
        <Callout tone="warning" title="cctabs can't reach Orca's tabs">
          <Stack gap="sm">
            <Text>{s.problem?.message ?? 'cctabs failed.'}</Text>
            {s.problem?.kind === 'failed' ? null : <Code block>npm install -g @generativereality/cctabs</Code>}
          </Stack>
        </Callout>
      </Stack>
    )
  }
  const ws = workspaceShown(s)
  const tabs = ws?.tabs ?? []
  const tab = tabs.find((t) => t.id === read(pickedTab)) ?? null
  return (
    <Stack gap="md">
      {header}
      {s.workspaces.length > 1 ? (
        <Select
          label="Workspace"
          value={ws?.id ?? ''}
          options={s.workspaces.map((w) => ({ value: w.id, label: `${w.name}${w.current ? ' (focused)' : ''} · ${w.tabs.length}` }))}
          onChange={(v) => {
            set(pickedWorkspace, v)
            set(pickedTab, null)
          }}
        />
      ) : null}
      {tabs.length ? (
        <Table
          label="Tabs"
          columns={[
            { key: 'name', label: 'Tab', minWidth: 'sm' },
            { key: 'agent', label: 'Agent', hideBelow: 'sm' },
            { key: 'status', label: 'Status' },
            { key: 'context', label: 'Context', align: 'end', hideBelow: 'sm' }
          ]}
          rows={tabs.map((t) => ({
            key: t.id,
            cells: { name: t.name, agent: t.engine, status: STATUS_LABEL[t.status] ?? t.status, context: contextCell(t) }
          }))}
          selectionMode="single"
          selected={tab ? [tab.id] : []}
          onSelectionChange={({ keys }) => set(pickedTab, keys[0] ?? null)}
          maxHeight="md"
        />
      ) : (
        <EmptyState title="No agent tabs here" description="Open one below, or with cctabs new in any tab." icon="terminal" />
      )}
      {tab ? <TabActions tab={tab} s={s} /> : tabs.length ? <Text muted size="sm">Pick a tab to message it, suspend it or continue it on another account.</Text> : null}
      {result ? (
        <Callout tone={result.ok ? 'success' : 'danger'} title={result.ok ? result.message : `cctabs ${result.op} failed`}>
          {result.ok ? null : <Text>{result.message}</Text>}
        </Callout>
      ) : null}
      <NewTab s={s} ws={ws} tab={tab} />
      <Restore />
      <Text muted size="xs">cctabs {s.version}</Text>
    </Stack>
  )
}
