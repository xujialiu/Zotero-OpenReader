import { expect, it, onTestFinished, vi } from 'vitest';
import { createDocumentVoices } from '../../src/core/document-voices';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { catalogStatus, createReadingStart } from '../../src/read-aloud/reading-start';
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

it.each(['failed', 'missing', 'timeout', 'Language', 'unchanged'])(
  'binds Retry to the failed Document voice across windows — %s (#561)', async mode => {
    const clock = new VirtualClock();
    const values = new Map<string, unknown>();
    const prefs = { get: (key: string) => values.get(key), set: (key: string, value: unknown) => { values.set(key, value); } };
    const first = createDocumentVoices(prefs), second = createDocumentVoices(prefs);
    const key = 'user/RETRY001';
    first.choose(key, choice);
    const saved = () => first.get(key)!.voice;
    const tab = reader();
    const next = { ...azure, id: mode === 'Language' ? azure.id : 'premium', language: 'en-GB' };
    const catalog = {
      offered: [next], published: [next], rejectedKeys: [], zotero: null,
      sources: { azure: mode === 'timeout' ? 'loading' as const : mode === 'failed' ? 'failed' as const : 'ready' as const },
    };
    const start = createReadingStart({
      clock, timeoutMs: 100, readers: () => [tab], ownsCatalog: () => true,
      choice: saved, catalog: () => catalog, report() {}, error(e) { throw e; },
    });
    onTestFinished(() => start.dispose());
    start.attach(tab);
    const requests: string[] = [];
    const player = createPlayerController({
      prefs, labels: () => ({}), clone: (_, value) => value, message: name => name,
      start: () => { requests.push(saved().id); }, close() {}, togglePaused() {}, rememberSpeed() {}, follow() {}, navigate() {},
      followMode: () => 'A', manual() {}, anyReading: () => false,
      catalogStatus: () => catalogStatus(catalog, saved(), [], start.error(tab), problem => problem.kind),
    });
    tab._internalReader.startReadAloudAtPosition();
    await clock.advance(101);
    const shown = player.snapshot(tab);
    expect(shown.retry).toBe('start');
    second.choose(key, mode === 'unchanged' ? choice : { id: next.id, lang: next.language });
    await player.command(tab, 'retry', shown.retry);
    if (mode === 'unchanged') expect(requests).toEqual([choice.id]);
    else {
      expect(requests).toEqual([]);
      expect(player.snapshot(tab).error).toBeNull();
      await player.command(tab, 'play');
      expect(requests).toEqual([next.id]);
    }
  });
