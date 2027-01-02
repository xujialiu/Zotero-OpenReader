import { expect, it, onTestFinished, vi } from 'vitest';
import { createDocumentVoices } from '../../src/core/document-voices';
import { DEFAULTS } from '../../src/core/settings';
import { createPlayerController } from '../../src/read-aloud/player-controller';
import { catalogStatus, createReadingStart } from '../../src/read-aloud/reading-start';
import { createResumeGuard } from '../../src/read-aloud/resume-guard';
import { createReadAloudShortcuts } from '../../src/ui/read-aloud-shortcuts';
import { VirtualClock } from '../core/engine/harness';
import { loadZoteroReadAloud } from './engine/zotero';

const azure = { id: 'azure::ava', language: 'en-US', tier: 'azure', label: 'Ava', segmentGranularity: 'sentence', sentenceDelay: 0 };
const choice = { id: azure.id, lang: azure.language };

function reader() {
  const { ReadAloudManager } = loadZoteroReadAloud();
  const manager = new ReadAloudManager({ onStateChange() {} });
  return { _internalReader: {
    _readAloudManager: manager,
    toggleReadAloudPaused: () => manager.togglePaused(),
    startReadAloudAtPosition() { if (manager.active) manager.play(); },
  } };
}

it.each(['Retry', 'Play', 'listing', 'resume lookup', 'sole reader', 'both paused', 'Player', 'shortcut', 'document'])(
  'guards a direct media Play without blocking explicit takeover — %s (#626)', async mode => {
    const a = reader(), b = reader();
    const old = a._internalReader._readAloudManager;
    const current = b._internalReader._readAloudManager;
    const resumes = vi.fn();
    old._active = true;
    old._paused = false;
    old._controller = { clearFailures() {}, set paused(value: boolean) { if (!value) resumes(); } };
    current._active = mode !== 'listing';
    current._paused = true;
    current._error = mode === 'Retry' ? 'network' : null;
    current._controller = { retry() {}, clearFailures() {} };
    const readers = () => mode === 'sole reader' ? [a] : [a, b];
    const guard = createResumeGuard({ beforeResume: r => r === b && mode === 'resume lookup', error(e) { throw e; } });
    const start = createReadingStart({
      clock: new VirtualClock(), readers, ownsCatalog: () => true, choice: () => choice,
      resuming: guard.pending, cancelResume: guard.cancel, catalog: () => null,
      error(e) { throw e; }, report() {},
    });
    onTestFinished(() => { start.dispose(); guard.dispose(); });
    for (const tab of readers()) {
      guard.attach(tab);
      start.attach(tab);
    }
    const prefs = { get() {}, set() {} };
    const player = createPlayerController({
      prefs, labels: () => ({}), clone: (_, value) => value, message: key => key,
      start: r => r._internalReader.startReadAloudAtPosition(), close() {},
      togglePaused: r => r._internalReader.toggleReadAloudPaused(),
      rememberSpeed() {}, follow() {}, navigate() {}, followMode: () => 'A', manual() {}, anyReading: () => true,
      beforePlaybackRetry: start.takeOver,
    });
    if (mode === 'sole reader') old.pause();
    else if (mode === 'Retry') await player.command(b, 'retry', 'playback');
    else await player.command(b, 'play');
    if (mode === 'both paused') current.pause();
    expect(old.paused).toBe(true);
    if (mode === 'Player') await player.command(a, 'play');
    else if (mode === 'document') a._internalReader.startReadAloudAtPosition();
    else if (mode === 'shortcut') {
      const keys = createReadAloudShortcuts({
        prefs, getBindings: () => DEFAULTS.shortcuts, getManager: () => old, canReadAloud: () => true,
        startReadAloud: () => a._internalReader.startReadAloudAtPosition(),
        togglePaused: () => a._internalReader.toggleReadAloudPaused(),
      });
      try { expect(keys.smartPlay(a)).toBe(true); } finally { keys.dispose(); }
    } else old.play();
    const blocked = ['Retry', 'Play', 'listing', 'resume lookup'].includes(mode);
    expect(resumes).toHaveBeenCalledTimes(blocked ? 0 : 1);
    expect(old.paused).toBe(blocked);
    expect(current.paused).toBe(!['Retry', 'Play'].includes(mode));
    expect(start.waiting(b)).toBe(mode === 'listing' ? 'azure' : null);
    expect(guard.pending(b)).toBe(mode === 'resume lookup');
  });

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

// A reader can expose a different wrapper for an exported function (#695).
// Only the waived identity tells us whether we still own the method.
it.each(['inherited', 'earlier extension', 'later extension'])('undoes a rewrapped Play without losing the %s method (#695)', mode => {
  const tab = reader();
  const ir = tab._internalReader;
  const manager = ir._readAloudManager;
  const extension = vi.fn();
  if (mode === 'earlier extension') {
    Object.defineProperty(manager, 'play', { value: extension, configurable: true, writable: true });
  }
  const before = Object.getOwnPropertyDescriptor(manager, 'play');
  const native = manager.play;
  const wrappers = new WeakMap<object, object>();
  const waive = <T>(value: T): T => (wrappers.get(value as object) as T | undefined) ?? value;
  ir._readAloudManager = new Proxy(manager, {
    set(target, key, value) {
      if (key !== 'play') return Reflect.set(target, key, value);
      const wrapped = new Proxy(value, {});
      wrappers.set(wrapped, value);
      return Reflect.set(target, key, wrapped);
    },
  });
  const guard = createReadingStart({
    ownsCatalog: () => true, readers: () => [tab], choice: () => choice, catalog: () => null,
    exportFunction: fn => fn, waiveXrays: waive, error(e) { throw e; }, report() {},
  });
  expect(guard.attach(tab)).toBe(true);
  const installed = manager.play;
  expect(waive(installed)).not.toBe(installed);
  if (mode === 'later extension') manager.play = extension;
  guard.dispose();
  if (mode === 'later extension') {
    expect(manager.play).toBe(extension);
  } else {
    expect(manager.play).toBe(native);
    expect(Object.getOwnPropertyDescriptor(manager, 'play')).toEqual(before);
  }
});

it('starts one Follow check before a Position lookup and preserves it through delivery (#697)', () => {
  const a = reader();
  const requested = vi.fn();
  const start = createReadingStart({
    clock: new VirtualClock(), readers: () => [a], ownsCatalog: () => true, choice: () => choice,
    catalog: () => null, playbackRequested: requested, error(e) { throw e; }, report() {},
  });
  onTestFinished(() => start.dispose());
  start.prepare(a);
  expect(requested).toHaveBeenCalledExactlyOnceWith(a);
  start.continueAt(a, () => a._internalReader.startReadAloudAtPosition());
  expect(requested).toHaveBeenCalledOnce();
  const manager = a._internalReader._readAloudManager;
  manager._active = true;
  manager._paused = true;
  a._internalReader.toggleReadAloudPaused();
  expect(requested).toHaveBeenCalledTimes(2);
  a._internalReader.toggleReadAloudPaused();
  expect(requested).toHaveBeenCalledTimes(2);
  a._internalReader.startReadAloudAtPosition();
  expect(requested).toHaveBeenCalledTimes(3);
});
