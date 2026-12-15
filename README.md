# cctabs for Orca

![cctabs for Orca](images/cover.jpg)

Make Claude Code aware of the other tabs in your terminal, so it can message them and hand out
work. This plugin brings [cctabs](https://cctabs.com) into [Orca](https://github.com/stablyai/orca)'s
right sidebar: every agent tab in the workspace, and the cctabs verbs on them.

- **See every agent tab**: Claude Code, Codex and the rest, working, idle or suspended, with how
  full each one's context is.
- **Message a tab**: typed into its prompt and sent, the way `cctabs send` does it.
- **Suspend and wake**: stop a tab's agent and keep a placeholder that knows its conversation; it
  wakes on Enter or from the panel.
- **Continue on another account**: a new tab on the Claude account you pick, with the whole
  conversation in it. The old tab stays as it was.
- **Open agent tabs** behind the one you are in, with a first message.
- **Restore the fleet** after a crash, an update or a reboot: every tab whose agent stopped gets
  it back, on its own conversation (or suspended, in seconds).

Your agents get the same verbs from the command line: `cctabs new`, `cctabs send`,
`cctabs suspend`, `cctabs fork`, `cctabs restore`. See the [cctabs guide](https://cctabs.com/guide/getting-started).

## Install

1. Install cctabs 0.9.0 or newer (the first release that drives Orca):

   ```sh
   npm install -g @generativereality/cctabs
   ```

2. Install the plugin from Orca's plugin directory:
   [cctabs on orca.dev](https://orca.dev/plugins/generativereality.cctabs?catalog=community), or

   ```sh
   orca plugin install https://github.com/generativereality/cctabs-orca
   ```

3. Orca lists the access it asks for and a fingerprint to approve:
   - it runs its own code in a separate process (it starts the `cctabs` command);
   - it reads your workspace list, so the panel updates when tabs open, close or are renamed;
   - its own settings (the path to cctabs, if Orca can't find it).
4. Open **cctabs** in the right sidebar.

If the panel says cctabs is missing, set **Path to cctabs** in the plugin's settings
(`which cctabs` prints it). If it says your cctabs predates Orca support, update it with the
command in step 1: an older cctabs would drive another terminal, so the panel refuses it.

## How it works

The panel asks the plugin's worker, and the worker runs the `cctabs` command line with
`CCTABS_TERMINAL=orca`, one process per action, with no shell. cctabs drives Orca through Orca's
own `orca` command line. Nothing is sent anywhere else, and the plugin keeps no data of its own.

On Windows the worker starts what npm's `cctabs.cmd` would start (cctabs's own program, or its
entry with `node`) rather than the batch file itself, so a message with `&` or `%` in it reaches
the tab as written.

## Develop

```sh
orca plugin validate .
orca plugin test .          # worker and helper tests, cctabs replaced by a stand-in
orca plugin check .         # renders the panel scenarios in src/panel.check.ts
orca plugin dev load .      # then approve with the fingerprint it prints
orca plugin dev request local.cctabs cctabs.state
```

Listing images: shoot the sample scenarios with Orca's window hidden
(`orca plugin shot . --scenario "tab picked" --theme dark --width 380`), never the live panel,
which shows your own tabs. `images/` holds what the listing uses.

## License

MIT
