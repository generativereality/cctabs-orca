// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

/** One terminal tab cctabs sees in Orca. */
export interface TabRow {
  /** Orca's terminal id; cctabs takes it (or a prefix) wherever it takes a tab name. */
  id: string
  name: string
  /** claude, codex, opencode, … */
  engine: string
  /** idle, working, suspended, terminal (no agent running), … as cctabs reports it */
  status: string
  cwd: string
  /** Share of the context window used, 0–100, when cctabs could read it. */
  contextPercent: number | null
  /** The agent's session id, when cctabs found it. */
  sessionId: string | null
}

export interface WorkspaceRow {
  id: string
  name: string
  /** The workspace focused in Orca. */
  current: boolean
  tabs: TabRow[]
}

export interface CctabsProblem {
  kind: 'not-installed' | 'no-orca-support' | 'failed'
  message: string
}

export interface CctabsState {
  /** False when cctabs could not be run or could not reach Orca; `problem` says why. */
  ok: boolean
  problem: CctabsProblem | null
  version: string | null
  workspaces: WorkspaceRow[]
  /** Claude accounts cctabs knows (`cctabs account list`), besides the default one. */
  accounts: string[]
  /** When the worker read this, ms since the epoch. */
  readAt: number
}

/** What a verb did, posted when it finishes. */
export interface OpResult {
  op: string
  tab: string | null
  ok: boolean
  message: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Reads every tab cctabs sees in Orca, and the accounts it knows. */
    'cctabs.state': { output: CctabsState }
    /** Opens a new agent tab, in the background. Answers at once; `cctabs.done` follows. */
    'cctabs.new': {
      input: { name: string; dir: string; engine?: string; account?: string; prompt?: string }
      output: { started: true }
    }
    /** Sends a message to a tab's agent (and presses Enter). */
    'cctabs.send': { input: { tab: string; text: string }; output: { started: true } }
    /** Stops a tab's agent and leaves a placeholder that knows its session. */
    'cctabs.suspend': { input: { tab: string }; output: { started: true } }
    /** Wakes a suspended tab. */
    'cctabs.wake': { input: { tab: string }; output: { started: true } }
    /** Continues a tab's conversation in a new tab, on another account. */
    'cctabs.fork': { input: { tab: string; account: string; name: string }; output: { started: true } }
    /** Brings back the agents of tabs whose agent stopped (after a crash or a restart). */
    'cctabs.restore': { input: { suspended: boolean }; output: { started: true } }
  }
  interface PluginPanelEvents {
    /** A fresh read, posted after every verb and when Orca's workspaces change. */
    'cctabs.state': CctabsState
    /** A verb started. */
    'cctabs.busy': { op: string; tab: string | null }
    /** A verb finished. */
    'cctabs.done': OpResult
  }
}
