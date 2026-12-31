# Zotero on the development Mac

## Choose the target

**Test on Zotero 11 by default.** Use Zotero 10 when a compatibility
check requires it or the user requests it. Each has its own launcher,
profile, library and MCP Bridge for Zotero.

The user reads in `Zotero.app`. Only connect to that app or use its profile
when the user explicitly names it as the target. A link to an item or
a file in `~/Zotero` identifies the document. Use a copy for live work
in the test library. **Never fall back to port 6100.**

## Connect to a persistent instance

| Target | Open with | MCP `port` | HTTP | Data directory |
| --- | --- | --- | --- | --- |
| Test 11 (default) | `open "/Applications/Zotero 11.app"` | `6101` | `23120` | `~/zotero-dev-instances/zotero11/data` |
| Test 10 | `open "/Applications/Zotero 10.app"` | `6102` | Off (`23121` reserved) | `~/zotero-dev-instances/zotero10/data` |
| Personal (explicit request only) | `open "/Applications/Zotero.app"` | `6100` | `23119` | `~/Zotero` |

Use the numbered launchers above. Opening an inner app directly can
select the personal library. Both launchers pass `-profile` and
`-no-remote`. Each test instance keeps `profile/` next to `data/`.
The Zotero 10 launcher also passes `-datadir`.
`zotero_instance_list` reports configured paths and ports even when
Zotero is closed. The personal profile is the default in
`~/Library/Application Support/Zotero/profiles.ini`.

1. Call `zotero_ping` with `{"port":6101}` for 11 or `{"port":6102}` for
   10. If the test app is closed, start its launcher and retry on the
   same port. If the bridge answers without a Zotero window, reopen that
   test instance's main window and retry.
2. Match the version, RDP port, profile and data directory to the target.
   Stop on a mismatch and report what answered. The apps can update
   independently.
3. Pass the same `port` on **every** instance call, including installs and
   cleanup. A ping does not change the default for subsequent calls.

## Source inspection and disposable tests

Use the [selected test version](#choose-the-target) for source
inspection, offline replays and disposable tests. Pass
the selected executable to `scripts/test-zotero.mjs start` with the
disposable fixtures. Use the recorded session command and assigned port
throughout.

- `$HOME/Library/Application Support/Zotero 11/Zotero.app/Contents/MacOS/zotero`
- `$HOME/Library/Application Support/Zotero 10/Zotero.app/Contents/MacOS/zotero`

Quote paths in the shell. Check `Contents/Resources/app/application.ini`
in the selected bundle for the version and read source from
`Contents/Resources/app/omni.ja`.

Automatic app updates are off in the persistent Zotero 10 profile.
The script sets `app.update.auto=false` before each fresh profile's first
launch. Update prompts and manual updates remain possible.

## Check the MCP configuration

The `zotero-dev` entry runs `npx -y @introfini/mcp-server-zotero-dev@1.4.0`.
Set `ZOTERO_RDP_PORT=6101` and `ZOTERO_RDP_PORTS=6101,6102,6100`. Set
`ZOTERO_PROFILE_PATH` and `ZOTERO_DATA_DIR` to the absolute paths of
`profile/` and `data/` under `~/zotero-dev-instances/zotero11/` so the
server defaults to the test library.

Each test profile has `extensions/mcp-rdp@zotero.org.xpi` and sets
`extensions.mcp-rdp.port` in `user.js`. Bridge 1.0.8 works on both
versions. If a newly installed bridge does not answer, check that
*MCP Bridge for Zotero* is enabled in Tools → Plugins in the test app.

After a configuration change, reconnect the client and check that
`zotero_ping` offers both test ports and defaults to `6101`. Older
sessions may still default to the personal app.

- Shared MCP configuration lives in `~/.config/mcp/mcp.json`.
- Under `~/Library/Application Support/`, Orca uses
  `orca/mcp-servers/.orca/bot-tools.json` for this workspace. Check
  `orca/codex-runtime-home/home/config.toml` for its Codex configuration.
  Claude Desktop uses `Claude/claude_desktop_config.json`.
