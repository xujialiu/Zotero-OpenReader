import { describe, expect, it, vi } from 'vitest';
import { createVoicePick } from '../../../src/read-aloud/engine/voice-pick';
import { createEngine } from '../../../src/read-aloud/engine';
import { VirtualClock } from '../../core/engine/harness';
import { fakeAudio, FakeAudioContext, loadZoteroReadAloud, readerWindow, voicesResponse } from './zotero';

const ALLOY = 'compatible::alloy';
const NOVA = 'compatible::nova';

/**
 * Issue #194: one reader tab with Zotero 10.0.7's own manager (verbatim
 * excerpt), the real Engine and the real voice pick. `failAlloy` makes
 * ALLOY's audio for that text fail; NOVA always answers.
 */
async function setup(texts: string[], failAlloy?: string, start = 0) {
  const clock = new VirtualClock();
  FakeAudioContext.made = [];
  const window = readerWindow(clock);
  const { ReadAloudManager } = loadZoteroReadAloud();
  const remote = {
    getVoices: async () => ({ voices: voicesResponse([ALLOY, NOVA]) }),
  };
  const selected = vi.fn();
  const manager = new ReadAloudManager({
    onSetVoice: selected,
    remoteInterface: remote,
    onStateChange: () => {},
    onRequestSegments: () => {},
  });
  const reader = { _internalReader: { _readAloudManager: manager, _syncPersistedVoicesToManager() {} }, _iframeWindow: window };
  const source = {
    getAudio: vi.fn(async (segment: { text: string }, voice: { id: string }, options?: { held?: boolean }) => {
      if (options?.held) return { audio: null, error: 'not-held' };
      if (voice.id === ALLOY && segment.text === failAlloy) return { audio: null, error: 'network' };
      return { audio: fakeAudio(segment.text.length * 0.05), voice: voice.id };
    }),
  };
  const errors: unknown[] = [];
  const engine = createEngine({
    exportFunction: (fn) => fn,
    waiveXrays: (value) => value,
    isDead: () => false,
    cloneInto: (value) => value,
    toLocal: (value) => new Float32Array(value),
    audioSource: () => source,
    isPluginVoice: (id) => id.includes('::'),
    pauses: () => ({ sentence: { enabled: true, ms: 0 }, paragraph: { enabled: true, ms: 200 } }),
    volume: () => 100,
    notice: () => {},
    error: (e) => errors.push(e),
    clock,
  });
  engine.attach(reader);
  await manager.loadVoices(true);
  manager.setLanguage('en');
  const notices: string[] = [];
  const pick = createVoicePick({ engine, notice: (_reader, kind) => notices.push(kind), error: (e) => errors.push(e) });
  const segments = texts.map((text, i) => ({ text, anchor: i === 0 ? 'paragraphStart' : null }));
  manager.activate();
  manager.setSegments(segments, start, null);
  pick.attach(reader);
  return { clock, manager, notices, errors, source, selected, session: () => engine.session(reader)! };
}

it.each([
  { start: 0, when: 'before' }, { start: 1, when: 'before' }, { start: 3, when: 'before' },
  { start: 0, when: 'after' }, { start: 1, when: 'held' }, { start: 1, when: 'stop' },
])('prepares the replay start at $start when the pick meets completion ($when, #481)', async ({ start, when }) => {
  const texts = ['First line.', 'Second line.', 'Third line.', 'Final line.'];
  const t = await setup(texts, undefined, start);
  const end = texts.slice(start).reduce((sum, text) => sum + text.length * 50, 0);
  const original = t.source.getAudio.getMockImplementation()!;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  t.source.getAudio.mockImplementation(async (segment, voice, options) => {
    if (voice.id === NOVA && segment.text === texts[3] && (when === 'held' || when === 'stop')) await wait;
    return original(segment, voice, options);
  });
  await t.clock.advance(end + (when === 'after' ? 20 : -300));
  t.selected.mockClear();
  t.manager.selectVoice(NOVA);
  await t.clock.advance(305);
  expect(t.session().completed).toBe(true);
  expect(t.session().position).toBe(start);
  if (when === 'stop') t.manager.deactivate();
  release();
  await t.clock.advance(when === 'before' && start === 0 ? 130_000 : 500);
  const asked = () => t.source.getAudio.mock.calls.filter(([, v, opt]) => v.id === NOVA && !opt?.held).map(([seg]) => seg.text);
  expect(t.selected).not.toHaveBeenCalled();
  expect(t.manager.paused).toBe(true);
  expect(FakeAudioContext.made[0].sources).toHaveLength(4 - start);
  if (when === 'stop') {
    expect(asked()).toEqual([texts[3]]);
    return;
  }
  expect(t.notices.at(-1)).toBe('ready');
  expect(asked().filter(text => text === texts[start])).toHaveLength(1);
  t.manager.play();
  await t.clock.advance(1);
  expect(t.manager.selectedVoiceID).toBe(NOVA);
  expect(t.manager.activeSegment.text).toBe(texts[start]);
  expect(t.selected).toHaveBeenCalledOnce();
  expect(FakeAudioContext.made[0].sources.at(-1)?.offset).toBe(0);
  expect(asked().filter(text => text === texts[3])).toHaveLength(1);
  t.manager.deactivate();
});

describe('a voice picked while the player shows the play arrow after an error or the end of the document (#194)', () => {
  it.each([
    { name: 'a failed sentence', texts: ['One two three.', 'Four five.'], failAlloy: 'Four five.', expectPaused: 'error' },
    { name: 'the end of the document', texts: ['One.', 'Two.'], failAlloy: undefined, expectPaused: 'complete' },
  ])('is ready, is not failed after two minutes, and Play reads in it: $name', async ({ texts, failAlloy, expectPaused }) => {
    const t = await setup(texts, failAlloy);
    await t.clock.advance(5000);
    // Zotero's manager paused itself (Error and Complete handlers); the player shows the play arrow
    expect(t.manager.paused).toBe(true);
    if (expectPaused === 'error') expect(t.manager.error).toBe('network');

    t.manager.selectVoice(NOVA);
    await t.clock.advance(3000);
    // #119: a paused switch's notice goes once Play can use the prepared voice
    expect(t.notices.at(-1)).toMatch(/^(ready|selected)$/);

    await t.clock.advance(130_000);
    expect(t.notices).not.toContain('failed');
    expect(t.errors.map((e) => String((e as Error).message))).not.toContain('OpenReader: no prepared handoff boundary was reached');

    // Play carries on in the picked voice
    t.manager.play();
    await t.clock.advance(3000);
    expect(t.session().voice?.id).toBe(NOVA);
  }, 60_000);

  it('control: the same stopped reading with the session itself paused is ready and never fails', async () => {
    const t = await setup(['One two three.', 'Four five.'], 'Four five.');
    await t.clock.advance(5000);
    expect(t.manager.error).toBe('network');
    t.manager.pause();
    expect(t.session().paused).toBe(true);
    t.manager.selectVoice(NOVA);
    await t.clock.advance(3000);
    expect(t.notices.at(-1)).toBe('ready');
    await t.clock.advance(130_000);
    expect(t.notices).not.toContain('failed');
  }, 60_000);
});
