# Thai word timestamps without spaces (#303)

[Case](../../cases/thai-word-timestamps.md) · [Checklist index](../../README.md) · [Tester workflow](../../../../.agents/zotero-tester.md)

Use this kit for the case's reader integration check. For a change
confined to word alignment, run [the local tests](../../../core/align.test.ts).

| Script | What it checks | Expected output | Params |
|---|---|---|---|
| `303-thai-live-timestamps.js` | Real imported snapshots and reader audio response for spaced/unspaced Thai via the loopback Kokoro-shaped fixture | Four original Provider times retained; spans match the source text including spaces | `state.sixFix`, `fixturesDir` |
| `fake-kokoro-server.mjs` | Loopback Kokoro-FastAPI-shaped voice list and silent captioned speech fixture | Voice `af_bella`; Thai tokens `ฉัน`, `ชอบ`, `อ่าน`, `หนังสือ` carry starts 0/1/2/3 and durations 0.5 s; ordinary text gets per-token timestamps | `ZTTS_FAKE_PORT`, `ZTTS_FAKE_LOG` |

Before you start: install and identify the requested beta; WebDAV folder off; plugin volume 0; System enabled and paid tiers off. Run the fake server only on `127.0.0.1`, set `local.engine=kokoro`, and restore Local settings, `readAloud.defaultVoice`, `readAloud.memory` (last), fixture readers/items and the server. Use real imported snapshot attachments and inspect the reader audio response. No paid provider is needed.

Limits: All synthesis used the local `127.0.0.1` fake server; no paid provider was enabled or called. The server was stopped after the run, and Local settings plus fixture items/readers were restored.

Runs:

| Date/build | Coverage and result | Run |
|---|---|---|
| 2026-12-04 / 1.17.7-beta4 | #303 PASS. Unspaced `ฉันชอบอ่านหนังสือ`: spans 0–3, 3–6, 6–10, 10–17 at 0/1/2/3 seconds; spaced `ฉัน ชอบ อ่าน หนังสือ`: spans 0–3, 4–7, 8–12, 13–20 at the same times. Both reader responses preserved source/speech text and returned 136,044 audio bytes with four exact timestamps. | `2026-12-04-1.17.7-beta4-sixfix-thai303-pass` |
| 2026-12-04 / 1.17.7-beta5 | #303 PASS with the same two real snapshots and local Kokoro-shaped provider: unspaced spans 0–3, 3–6, 6–10, 10–17; spaced spans 0–3, 4–7, 8–12, 13–20; starts 0/1/2/3 s, four exact timings and 136,044 audio bytes each. | `2026-12-04-1.17.7-beta5-sixfix-session89603-thai303` [#303](https://github.com/xujialiu/Zotero-OpenReader/issues/303#issuecomment-7394019961) |
