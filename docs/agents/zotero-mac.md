# Zotero on the development Mac

## Choose the target

**By default, run only the highest supported version of the installed
`Zotero <version>.app` test apps.** With Zotero 10 and 11 installed,
run only Zotero 11. Use another version only when a compatibility
check requires it or the user requests it.

The user reads in `Zotero.app`. Only connect to that app or use its profile
when the user explicitly names it as the target. A link to an item or
a file in `~/Zotero` identifies the document. Use a copy for live work
in the test library. If port 6101 is unavailable, start the dedicated
launcher and retry there. Never fall back to 6100.

The two installations update independently. Verify the version before
each use. Ports identify profiles.

| Target | Open with | MCP `port` | HTTP | Data directory |
| --- | --- | --- | --- | --- |
| Dedicated 11 | `open "/Applications/Zotero 11.app"` | `6101` | `23120` | `~/zotero-dev-instances/zotero11/data` |
| Personal (explicit request only) | `open "/Applications/Zotero.app"` | `6100` | `23119` | `~/Zotero` |

Use the Zotero 11 launcher above. It supplies
`-profile` for `~/zotero-dev-instances/zotero11/profile`. Opening the inner
app directly can select the default library. The default profile is the
one marked in `~/Library/Application Support/Zotero/profiles.ini`.
`zotero_instance_list` reports the configured paths and ports even when
Zotero is closed.

1. Call `zotero_ping` with the selected port, e.g. `{"port":6101}` for
   dedicated 11. Match the version, RDP port, profile and data directory.
   Stop on a mismatch and report what answered.
2. Pass that same `port` on **every** instance call, including installs and
   cleanup. Omitting it targets the default even after a ping on 6101.

## Isolated older versions (issue #666)

Use the separately signed launchers `/Applications/Zotero 10.app` and
`/Applications/Zotero 9.app` for the persistent copies. They pass
`-profile`, `-no-remote` and `-datadir` with separate `profile/` and `data/`
directories under `~/zotero-dev-instances/zotero10/` and
`~/zotero-dev-instances/zotero9/`, respectively. Neither profile has a
bridge, HTTP server or sync. Never open a personal library with either
older version. Launch checks passed on 10.0.12 and 9.0.6.

## Source inspection and disposable tests

Use the [selected test version](#choose-the-target) for source
inspection, offline replays and disposable tests. Pass
the selected executable to `scripts/test-zotero.mjs start` with the
disposable fixtures. Use the recorded session command and assigned port
throughout.

- 10: `$HOME/Library/Application Support/Zotero 10/Zotero.app/Contents/MacOS/zotero`
- Dedicated 11: `$HOME/Library/Application Support/Zotero 11/Zotero.app/Contents/MacOS/zotero`
- Personal 11 (explicit request only): `/Applications/Zotero.app/Contents/MacOS/zotero`

Quote paths in the shell. For source inspection, the 9 bundle is
`~/Library/Application Support/Zotero 9/Zotero.app`. In each bundle,
check `Contents/Resources/app/application.ini` for the version and read
source from `Contents/Resources/app/omni.ja`.

Automatic app updates are off in the persistent 9 and 10 profiles.
The script sets `app.update.auto=false` before each fresh profile's first
launch. Update prompts and manual updates remain possible.

## Check the MCP configuration

The `zotero-dev` entry runs `npx -y @introfini/mcp-server-zotero-dev@1.4.0`
with `ZOTERO_RDP_PORT=6100` and `ZOTERO_RDP_PORTS=6100,6101`. Each persistent
profile has its own MCP Bridge for Zotero. Use a bridge whose XPI
declares support for `11.*` (1.0.8 does). If `zotero_ping` lacks the `port`
argument, check the client's entry and reconnect in a new session. Confirm
that the tool lists both ports before targeting dedicated 11.

- Shared MCP configuration lives in `~/.config/mcp/mcp.json`.
- Under `~/Library/Application Support/`, Orca uses
  `orca/mcp-servers/.orca/bot-tools.json` for this workspace. Check
  `orca/codex-runtime-home/home/config.toml` for its Codex configuration.
  Claude Desktop uses `Claude/claude_desktop_config.json`.
