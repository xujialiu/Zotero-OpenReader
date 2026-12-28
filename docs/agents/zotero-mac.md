# Zotero on the development Mac

## Choose the target

Both installations update automatically. The default profile keeps port
6100 even if Zotero 10 updates to 11. Verify the version before use.

| Target | Open with | MCP `port` | HTTP | Data directory |
| --- | --- | --- | --- | --- |
| Default (Zotero 10) | `open "/Applications/Zotero.app"` | `6100` | `23119` | `~/Zotero` |
| Zotero 11 | `open "/Applications/Zotero 11.app"` | `6101` | `23120` | `~/zotero-dev-instances/zotero11/data` |

**Personal installations.** Use the Zotero 11 launcher above. It supplies
`-profile` for `~/zotero-dev-instances/zotero11/profile`. Opening the inner
app directly can select the default library. The default profile is the
one marked in `~/Library/Application Support/Zotero/profiles.ini`.
`zotero_instance_list` reports the configured paths and ports even when
Zotero is closed.

1. Call `zotero_ping` with the selected port, e.g. `{"port":6101}` for
   Zotero 11. Match the version, RDP port, profile and data directory.
   Stop on a mismatch and report what answered.
2. Pass that same `port` on **every** instance call, including installs and
   cleanup. Omitting it targets the default even after a ping on 6101.

**Source inspection and disposable tests.** The default bundle is
`/Applications/Zotero.app`. For Zotero 11 use the bundle at
`~/Library/Application Support/Zotero 11/Zotero.app`. Check
`Contents/Resources/app/application.ini` for the version. Read source from
`Contents/Resources/app/omni.ja` or pass `Contents/MacOS/zotero` to
`scripts/test-zotero.mjs start`. Disposable runs use their own session
command and assigned port throughout.

## Check the MCP configuration

The `zotero-dev` entry runs `npx -y @introfini/mcp-server-zotero-dev@1.4.0`
with `ZOTERO_RDP_PORT=6100` and `ZOTERO_RDP_PORTS=6100,6101`. Each profile
has its own MCP Bridge for Zotero. For Zotero 11 use a bridge whose XPI
declares support for `11.*` (1.0.8 does). If `zotero_ping` lacks the `port`
argument, check the client's entry and reconnect in a new session. Confirm
that the tool lists both ports before targeting Zotero 11.

- Shared MCP configuration lives in `~/.config/mcp/mcp.json`.
- Under `~/Library/Application Support/`, Orca uses
  `orca/mcp-servers/.orca/bot-tools.json` for this workspace. Check
  `orca/codex-runtime-home/home/config.toml` for its Codex configuration.
  Claude Desktop uses `Claude/claude_desktop_config.json`.
