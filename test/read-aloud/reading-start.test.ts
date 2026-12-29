import { expect, it, onTestFinished, vi } from 'vitest';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { createReadingStart } from '../../src/read-aloud/reading-start';
import { VirtualClock } from '../core/engine/harness';
import { loadZoteroReadAloud } from './engine/zotero';

const azure = { id: 'azure::ava', language: 'en-US', tier: 'azure', label: 'Ava', segmentGranularity: 'sentence', sentenceDelay: 0 };
const choice = { id: azure.id, lang: azure.language };

function reader() {
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({ onStateChange() {} });
  return { _internalReader: { _readAloudManager: manager, startReadAloudAtPosition() {} } };
}

it.each(['listing', 'Position', 'playing', 'catalog Retry', 'stale click', 'draft'])(
  'only playback Retry supersedes the other tab — %s (#551)', async mode => {
    const a = reader(), b = reader();
    const other = a._internalReader._readAloudManager;
    other._voiceID = azure.id;
    other._voice = azure;
    const failed = b._internalReader._readAloudManager;
    failed._active = true;
    failed._paused = true;
    failed._error = mode === 'catalog Retry' ? null : 'network';
    const retry = vi.fn(), retryCatalog = vi.fn();
    failed._controller = { retry };
    let ready = false;
    const start = createReadingStart({
      clock: new VirtualClock(), readers: () => [a, b], ownsCatalog: () => true, choice: () => choice,
      catalog: () => ready ? { offered: [azure], published: [azure], sources: {}, rejectedKeys: [], zotero: null } : null,
      error(e) { throw e; }, report() {},
    });
    onTestFinished(() => start.dispose());
    start.attach(a);
    start.attach(b);
    const player = createPlayerController({
      prefs: { get() {}, set() {} }, labels: () => ({}), clone: (_, value) => value, message: key => key,
      start() {}, close() {}, togglePaused() {}, rememberSpeed() {}, follow() {}, navigate() {},
      followMode: () => 'A', manual() {}, anyReading: () => true, needsVoice: () => mode === 'draft',
      retryCatalog, catalogStatus: () => ({ error: 'listing failed', retry: 'catalog' }),
      beforePlaybackRetry: start.takeOver,
    });
    if (mode === 'playing') {
      other._active = true;
      other._paused = false;
    } else if (mode === 'Position') start.prepare(a);
    else a._internalReader.startReadAloudAtPosition();
    const token = start.token(a);
    await player.command(b, 'retry', mode === 'stale click' ? 'catalog' : player.snapshot(b).retry);
    const tookOver = ['listing', 'Position', 'playing'].includes(mode);
    expect(retry).toHaveBeenCalledTimes(tookOver ? 1 : 0);
    expect(retryCatalog).toHaveBeenCalledTimes(mode === 'catalog Retry' ? 1 : 0);
    if (mode === 'playing') expect(other.paused).toBe(true);
    else if (mode === 'Position') expect(start.current(a, token)).toBe(false);
    else {
      ready = true;
      start.catalogChanged(a);
      expect(start.mayActivate(a, choice)).toBe(!tookOver);
    }
  });
