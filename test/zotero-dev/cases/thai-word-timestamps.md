[Checklist index](../README.md) · [Baseline](../baseline.md) · [Cleanup](../cleanup.md)

## Thai word timestamps without spaces (#303)

1. With WebDAV off and a muted fixture reader, supply four timed words
   from a loopback Provider that uses the shared aligner. Request audio
   for `ฉันชอบอ่านหนังสือ`. Give `ฉัน`, `ชอบ`, `อ่าน` and `หนังสือ`
   start times 0, 1, 2 and 3 seconds and half-second durations. Inspect
   the reader audio response. Expect those four times over UTF-16 spans
   0–3, 3–6, 6–10 and 10–17. With spaces between words the four times
   should also survive. Restore the Provider, remove the fixture and
   stop the loopback service.
