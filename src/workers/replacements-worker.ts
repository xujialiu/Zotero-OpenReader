import { findReplacements } from '../core/replacements';

/**
 * The replacement passes off the main thread (ADR 0024,
 * read-aloud/replacement-runner.ts): one job at a time, saying which
 * pattern row it starts, so a row that never ends is known.
 */
declare const self: { postMessage(message: unknown): void; onmessage: ((event: { data: any }) => void) | null };

self.onmessage = (event) => {
  const { id, text, rows, skip, range } = event.data ?? {};
  try {
    if (event.data.type === 'validate') {
      const { row } = event.data;
      const empty = new RegExp(row.text, row.matchCase ? 'u' : 'iu').test('');
      self.postMessage({ type: 'checked', problem: empty ? { reason: 'empty-match' } : null });
      return;
    }
    const { spans } = findReplacements(String(text), rows, {
      range,
      skip: new Set<number>(skip),
      onRow: (row) => self.postMessage({ type: 'row', id, row }),
      onExact: () => self.postMessage({ type: 'exact', id }),
    });
    self.postMessage({ type: 'done', id, spans });
  } catch (e) {
    self.postMessage({ type: 'error', id, message: e instanceof Error ? e.message : String(e) });
  }
};

self.postMessage({ type: 'ready' });
