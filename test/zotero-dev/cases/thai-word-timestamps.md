[Checklist index](../README.md) · [Baseline](../baseline.md) · [Cleanup](../cleanup.md)

## Thai word timestamps without spaces (#303)

1. **Word alignment (local).** The [alignment tests](../../core/align.test.ts)
   supply `ฉัน`, `ชอบ`, `อ่าน` and `หนังสือ` at 0, 1, 2 and 3 seconds
   with half-second durations. Expect UTF-16 spans 0–3, 3–6, 6–10 and
   10–17 without spaces, or 0–3, 4–7, 8–12 and 13–20 with spaces.

   **Reader integration.** When the change affects how the installed
   reader receives timestamps, use the [snapshot kit](../scripts/thai-word-timestamps/README.md)
   on a muted fixture with WebDAV off. Inspect the actual reader response
   for its source text and four timestamp ranges. Restore the Provider,
   remove the fixtures and stop the loopback service.
