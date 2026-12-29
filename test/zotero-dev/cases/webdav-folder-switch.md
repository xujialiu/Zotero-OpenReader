[Checklist index](../README.md) · [Scripts](../scripts/webdav-folder-switch/README.md)

## The WebDAV folder has Enable / Disable, and an http:// folder is warned about, never refused (issues #172–#175, 1.16.7; #186, 1.16.12)

Since 1.16.7 the WebDAV folder has its own switch, `webdav.enabled`, run
like a provider's (`src/ui/webdav-rows.ts`). Enable runs the folder's
connection check and commits only on a pass; while the folder is on, its
three fields are locked and the password covered. While it is off, the
positions sync (both files), the settings sync and the settings
auto-upload do nothing whatever their switches say (`webdavSwitchOn` in
`src/core/settings.ts`), and the pane greys their three switches and the
server copy's two buttons. On an `http://` address Enable and Test
connection end their line with the warning `ztts-webdav-plain-http`, on a
failure too. The upgrade turns the folder on, once, where an address is
set (the marker `webdav.enabledMigrated`). A restore writes the folder's
switch off and turns it on only once the restored address passes Enable's
check. Since 1.16.12 Enable and that restore check create a folder the
server does not have yet (issue #186); Test connection creates nothing.
Decision: ADR 0015.

Item 14 has a separate loopback-only setup. For items 1–13 run the
baseline first. Put the test WebDAV configuration in place and suspend
every automatic sync and upload before installing the build so the
upgrade runs on the test address.
Items 6 and 7 point the URL at local addresses on `127.0.0.1` that hold no
data. Put the test configuration back after each of them and confirm it,
and restore the original configuration and switches at the end as the
baseline says. Item 8 goes through a native file dialog, so it is a human
check (`limitations.md` §8) and no bridge run attempts it: unit tests in
`test/ui/webdav-rows.test.ts` and `test/ui/backup-rows.test.ts` prove the
switch stays off during the restore's check.

1. **The upgrade turns the folder on, once.** Before the install, the
   profile has `extensions.zotero.zotero-tts.webdav.url` set (the test
   address) and no `webdav.enabled` or `webdav.enabledMigrated` user
   value. After `zotero_plugin_install` of 1.16.7-beta: the debug output
   holds `[zotero-tts] the WebDAV folder is on: its address was already
   set` once; `webdav.enabled` is `true` and `webdav.enabledMigrated`
   `true`; `diagnostics.positionSync()`, `settingsUpload()` and
   `settingsSync()` each report `"folder": true`.
2. **Disable survives a restart of the plugin, and Gecko drops the
   default.** Set `webdav.enabled` to `false` (or press Disable).
   `Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.webdav.enabled')`
   is `false`: the value equals the default, so no user value is kept,
   which is why the marker exists. Reinstall the same xpi: the debug line
   of item 1 does not appear, `webdav.enabled` stays `false`, and the three
   diagnostics report `"folder": false`.
3. **The pane, folder off.** In Settings → OpenReader, the WebDAV group
   shows **Enable** before **Test connection**. The URL, username and
   password inputs are editable (`disabled` false). *Sync reading
   positions between computers*, *Sync settings between computers*,
   *Keep a backup of this computer's settings on the server*, *Back up to
   the server now* and *Restore settings from server…* are `disabled`;
   the three switches' prefs are unchanged by the greying.
4. **Enable on the test folder.** Press Enable: the line shows
   `Checking…`, then `Connected to <test folder URL>.` with no warning
   (an `https://` address). `webdav.enabled` is `true`, the button reads
   **Disable**, the three inputs are `disabled`, the password is covered
   and its eye `disabled`, and the five rows of item 3 are enabled.
5. **The gate.** With the folder on, the positions sync on and the test
   configuration in place, a poke (opening the pane calls one) runs the
   positions transport against the test folder: `positionSync().transport`
   changes its last trigger/outcome. Press Disable: the line empties, the
   rows of item 3 grey, and a further poke records only a skipped attempt
   on `positionSync().transport` and `.shared.transport` — `lastOutcome`
   `skipped`, `lastError` null, `remoteEntries` / `adopted` / `uploaded`
   unchanged; `syncs`, `lastTrigger` and `lastAt` move, since a poke
   records the attempt before the gate (measured 2026-10-05). Press Enable
   again: within a few seconds the transport runs with trigger
   `switch-on`. Leave the switches as the isolation needs them
   afterwards.
6. **A failed Enable stays off; an http:// address is warned about.**
   With the folder off, set the URL to `http://127.0.0.1:9/dav/` (nothing
   listens there). Test connection: `Connection failed: …` followed by
   `Warning: http:// is not encrypted, so the password and the settings
   sent here, API keys included, can be read on the way. Use https:// if
   the server supports it.` Enable: the same line, and `webdav.enabled`
   stays `false`, the inputs open. Put the test URL back.
7. **A passing http:// Enable still goes on.** Serve a stub on
   `127.0.0.1` (an ephemeral port) that answers any PROPFIND with `207`
   and a DAV multistatus identifying the target as a collection. With the folder off and the URL at
   `http://127.0.0.1:<port>/dav/`, Enable: `Connected to
   http://127.0.0.1:<port>/dav/.` followed by the warning, and
   `webdav.enabled` is `true`. Disable, stop the stub, put the test URL
   back and confirm it.
8. **A restore re-checks the folder** (human check, never through the
   bridge). Save *Backup settings…* to a file
   (the profile's own settings, test configuration in place). In a copy,
   set `webdav.password` to a wrong value and `webdav.enabled` to `true`.
   Restore the copy (*Restore settings…*): while the line reads `Checking
   the providers and the WebDAV folder it turns on…`, `webdav.enabled` is
   `false` and no positions or settings sync starts; then the Backup line
   ends with `The WebDAV folder failed its check here, so it is off.`, the
   WebDAV line shows the server's refusal, `webdav.enabled` is `false` and
   the button reads **Enable**. Restore the untouched file: the folder is
   checked, passes, goes on, and the WebDAV line says connected. The test
   configuration and the password are then as they were.
9. **The zh-CN strings** (when the run can switch Zotero's locale, or by
   `diagnostics.l10n()`): the warning reads `注意：http:// 不加密，密码和发到这里的设置（含 API 密钥）在传输途中可能被他人看到。服务器支持的话，请改用 https://。`
   and the restore's sentence `WebDAV 文件夹在这台电脑上没通过检查，已关闭。`

10. **Test connection on a folder that does not exist yet creates
    nothing** (issue #186, 1.16.12-beta). With the folder off, set the URL
    to the test folder's URL plus a fresh subfolder,
    `zotero-openreader-186-<run id>/`; first confirm from chrome that a
    PROPFIND Depth 0 on it, with the test credentials, answers 404. Test
    connection: the line reads `Connection failed: The folder <that URL>
    does not exist yet. Enable creates it.`, `webdav.enabled` stays
    `false`, and the same PROPFIND still answers 404.
11. **Enable creates it.** Same URL, press Enable: `Checking…`, then
    `Connected to <that URL>.` with no warning; `webdav.enabled` is
    `true` and the button reads **Disable**. The PROPFIND of item 10 now
    answers 207, and a PROPFIND Depth 1 on the test folder lists the new
    subfolder. Cleanup: Disable, DELETE that subfolder (the run's own and
    nothing else), confirm the PROPFIND answers 404 again, put the test
    URL back and confirm it.
12. **A missing parent is refused, and nothing is created.** URL: the
    test folder plus `missing-186-<run id>/child/`, both absent (confirm
    404 on each first). Enable: `Connection failed: The folder <URL>
    cannot be created: the folder above it does not exist. Check the
    address.`, `webdav.enabled` stays `false`, and a PROPFIND on
    `missing-186-<run id>/` still answers 404. A server that answers MKCOL
    on a missing parent with a status other than 409 shows `Creating the
    folder <URL> failed: HTTP <status>.` instead: report that status, a
    finding about the server, not a failure of the build, so long as
    nothing was created and the folder stayed off. Put the test URL back
    and confirm it.

Only unit tests cover the rest of #186 (`test/core/webdav.test.ts`,
`test/ui/webdav-rows.test.ts`): a folder created by someone else between
the PROPFIND and the MKCOL (405 passes), a wrong password that creates
nothing, and a restore that turns a missing folder on and creates it,
which needs item 8's native dialog.

What only a human can judge: how the Enable button sits beside Test
connection, and whether the warning reads well where it wraps.

13. **An HTML page is not a folder (#269).** Let a local endpoint answer
    PROPFIND with a 200 HTML page. Test connection and Enable should
    both report the incorrect folder URL. The switch stays off.
    A restore listing of the page reports an error. A 207 reply naming
    the collection and reporting no children gives an empty file list.

### Local folder checks (issues #314, #328–#330, #404, #406)

- The main session uses `test/core/webdav.test.ts` for #328 and #329.
  Child filenames precede the tenant query, and the depth-zero reply
  must identify the requested collection, preserving path case and
  encoded separators. The same suite checks that an expired PUT's 409
  cannot start MKCOL (#314).
- For #314 and #330, `test/read-aloud/position-lifecycle.test.ts` exercises both
  Position transports. A held GET from a previous activation cannot
  adopt or upload. A new activation five seconds after a failure can
  sync immediately.
- For #404, `test/ui/webdav-rows.test.ts` disables the folder during
  backup discovery or upload and checks that the next request never
  starts. For #406, `test/core/settings-sync-transport.test.ts` and
  `test/core/settings-autoupload.test.ts` check that a late 409 cannot
  start MKCOL or a retry PUT against the previous folder.

### 14. Close Settings during Enable (#569)

Use a fresh offline READY profile, [baseline 0](../baseline.md) and
[isolation](../../../MEMORY/testing.md#protect-live-state-before-driving).
Proceed only if the dedicated test destination is verified as this
run's credential-free loopback fixture. Otherwise report NOT TESTABLE
before opening Settings. Do not use any external server. Keep all
automatic sync and backup off. Block outbound requests, including
background Model discovery, before opening the pane.

1. Use the pane controls from kit step 03 and the valid collection
   response from `html-dav-fixture.mjs`. In one bounded runner step
   hold the first Enable's depth-zero PROPFIND. Verify the
   `#ztts-webdav-enable` button says Checking. Close Settings,
   observe unload and open a new Settings window on
   the same folder. Require a different document.
2. Deliver the held 207 success before the 15 s timeout. After settlement
   `diagnostics.positionSync().folder` must remain false. The new
   window still shows Enable, an editable URL and disabled sync rows.
   A canceled request or timeout cannot establish late success.
3. With sync and backup still suspended, change only the disposable
   `webdav.enabled` preference externally to true, then false. The
   open pane must follow both writes without reopening. Expect Disable
   with the URL locked, then Enable with the URL editable again.
   This checks the installed preference observer. No restore is needed.

Always settle requests under isolation, close Settings, stop the stub
and restore the original folder configuration, switches, pane state,
hooks and preference flags. Verify idle transports, no uploads and
[cleanup 7](../cleanup.md). Keep the same-address switch cycle, restore
and delayed download in `test/ui/webdav-rows.test.ts`. Never open a
picker or confirmation to test them.
