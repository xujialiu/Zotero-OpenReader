import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { FAVORITES_ONLY_OBSERVER } from '../../src/read-aloud/favorites';
import { initGuardedReadingSwitches, unmarkedDefaultMessage, GUARDED_READING_SWITCHES } from '../../src/ui/guarded-reading-switches';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  return { store, get: (k) => store[k], set: (k, v) => void (store[k] = v) };
}

/** A XUL checkbox: the click flips `checked` itself, then `command` fires. */
class FakeCheckbox {
  checked = false;
  listeners = new Map<string, Array<() => unknown>>();
  addEventListener(type: string, fn: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }
  click() {
    this.checked = !this.checked;
    return Promise.all((this.listeners.get('command') ?? []).map((fn) => fn()));
  }
}

const FAVORITES = GUARDED_READING_SWITCHES.find((s) => s.pref === 'readAloud.favoritesOnly')!;

function setup(
  options: {
    prefs?: Record<string, unknown>;
    reading?: string[];
    watch?: boolean;
    unmarkedDefault?: () => string | null;
    /** The guard's question (issue #160); with it the reading tabs come with a close each, which takes the tab off `reading`. */
    askToClose?: (message: string) => Promise<boolean>;
  } = {},
) {
  const boxes = new Map(GUARDED_READING_SWITCHES.map((s) => [s.id, new FakeCheckbox()]));
  const doc = { getElementById: (id: string) => boxes.get(id) ?? null };
  const prefs = fakePrefs(options.prefs);
  const warn = vi.fn((_message: string) => {});
  const watchers: Array<{ name: string; onChange: () => void }> = [];
  const reading = options.reading ?? [];
  const rows = initGuardedReadingSwitches(doc, {
    prefs,
    readingTabs: () => reading,
    warn,
    ...(options.askToClose
      ? {
          askToClose: options.askToClose,
          affectedPlayers: () => reading.map((title) => ({ title, close: () => void reading.splice(reading.indexOf(title), 1) })),
        }
      : {}),
    unmarkedDefault: options.unmarkedDefault,
    watch:
      options.watch === false
        ? undefined
        : (name, onChange) => {
            const entry = { name, onChange };
            watchers.push(entry);
            return () => void watchers.splice(watchers.indexOf(entry), 1);
          },
  });
  return {
    prefs,
    rows,
    warn,
    watchers,
    box: (id: string) => boxes.get(id)!,
    value: (pref: string) => prefs.store[PREF_PREFIX + pref],
    /** What an observer of `pref` firing does — a settings restore. */
    notify: (pref: string) => watchers.filter((w) => w.name === `zotero-tts.${pref}`).forEach((w) => w.onChange()),
  };
}

describe('initGuardedReadingSwitches', () => {
  // Issue #17 retired the second one, *Hide System Local voices*: hiding
  // Zotero's own Local voices is unconditional now and has no setting.
  it('covers the settings with guarded checkbox writes and names Zotero’s favorites observer', () => {
    expect(GUARDED_READING_SWITCHES.map((s) => s.pref)).toEqual([
      'readAloud.favoritesOnly',
      'readAloud.skipEpubFootnoteMarkers', 'readAloud.skipEpubFootnotes', 'readAloud.skipEpubCitationMarkers', 'readAloud.skipEpubTables', 'readAloud.skipEpubFigures',
      'readAloud.skipPdfFootnoteMarkers', 'readAloud.skipPdfFootnotes', 'readAloud.skipPdfTables', 'readAloud.skipPdfFigures',
    ]);
    expect(FAVORITES.observer).toBe(FAVORITES_ONLY_OBSERVER);
    expect('extensions.zotero.' + FAVORITES_ONLY_OBSERVER).toBe(PREF_PREFIX + 'readAloud.favoritesOnly');
  });

  it.each(GUARDED_READING_SWITCHES.slice(1))('guards $pref before writing and reflects Cancel', async row => {
    const reading = ['Book'];
    let close = false;
    const t = setup({ reading, askToClose: async () => close });
    await t.box(row.id).click();
    expect(t.value(row.pref)).toBeUndefined();
    expect(t.box(row.id).checked).toBe(false);
    close = true;
    await t.box(row.id).click();
    expect(t.value(row.pref)).toBe(true);
    expect(reading).toEqual([]);
  });

  it('paints every box from its pref on load', () => {
    const t = setup({ prefs: { [PREF_PREFIX + FAVORITES.pref]: true } });
    expect(t.box(FAVORITES.id).checked).toBe(true);
    expect(setup().box(FAVORITES.id).checked).toBe(false);
  });

  it('writes the pref while nothing is reading, in both directions', async () => {
    const t = setup();
    await t.box(FAVORITES.id).click();
    expect(t.value(FAVORITES.pref)).toBe(true);
    expect(t.warn).not.toHaveBeenCalled();
    await t.box(FAVORITES.id).click();
    expect(t.value(FAVORITES.pref)).toBe(false);
  });

  // The list is rebuilt only when the player opens, so a switch that moved
  // now would leave the tabs listing different voices (ui/reading-guard.ts)
  it('refuses both directions while a tab is reading: the pref stays, the box goes back, the user is told where', async () => {
    const on = setup({ reading: ['Deep learning'] });
    await on.box(FAVORITES.id).click();
    expect(on.value(FAVORITES.pref)).toBeUndefined();
    expect(on.box(FAVORITES.id).checked).toBe(false);
    expect(on.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));

    const off = setup({ prefs: { [PREF_PREFIX + FAVORITES.pref]: true }, reading: ['Deep learning', 'Attention'] });
    expect(off.box(FAVORITES.id).checked).toBe(true);
    await off.box(FAVORITES.id).click();
    expect(off.value(FAVORITES.pref)).toBe(true);
    expect(off.box(FAVORITES.id).checked).toBe(true);
    expect(off.warn).toHaveBeenCalledWith(expect.stringContaining('Attention'));
  });

  // Issue #160: Close and continue closes the listed players, and the write follows
  it('writes the pref once the user closes the listed players, the box staying where it was put', async () => {
    const reading = ['Deep learning'];
    const askToClose = vi.fn(async (_message: string) => true);
    const t = setup({ reading, askToClose });
    await t.box(FAVORITES.id).click();
    expect(askToClose).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(reading).toEqual([]);
    expect(t.value(FAVORITES.pref)).toBe(true);
    expect(t.box(FAVORITES.id).checked).toBe(true);
    expect(t.warn).not.toHaveBeenCalled();
  });

  it('leaves the pref alone and puts the box back on Cancel, no player touched', async () => {
    const reading = ['Deep learning'];
    const t = setup({ reading, askToClose: async () => false });
    await t.box(FAVORITES.id).click();
    expect(reading).toEqual(['Deep learning']);
    expect(t.value(FAVORITES.pref)).toBeUndefined();
    expect(t.box(FAVORITES.id).checked).toBe(false);
    expect(t.warn).not.toHaveBeenCalled();
  });

  // Issue #35: a default that is not a favorite is never offered while only
  // favorites are, and Read Aloud falls back — in the reported case to
  // Zotero's metered voice, silently. The switch does not go on over such a
  // default; off narrows nothing and is never asked about.
  it('refuses to go on while the default voice is not a favorite, naming the voice and what to do', async () => {
    const t = setup({ unmarkedDefault: () => 'Kokoro-am_puck' });
    await t.box(FAVORITES.id).click();
    expect(t.value(FAVORITES.pref)).toBeUndefined();
    expect(t.box(FAVORITES.id).checked).toBe(false);
    expect(t.warn).toHaveBeenCalledWith(unmarkedDefaultMessage('Kokoro-am_puck'));
    expect(unmarkedDefaultMessage('Kokoro-am_puck')).toBe(
      'Kokoro-am_puck is the default voice but not a favorite.\n\nWhile only favorites are offered, Read Aloud could not start with it. Mark it ♥, or make a favorite the default, then switch this on.',
    );
  });

  it('goes off whatever the default is, and on once the default is a favorite', async () => {
    const blocker = vi.fn<() => string | null>(() => 'Kokoro-am_puck');
    const t = setup({ prefs: { [PREF_PREFIX + FAVORITES.pref]: true }, unmarkedDefault: blocker });
    await t.box(FAVORITES.id).click();
    expect(t.value(FAVORITES.pref)).toBe(false);
    expect(blocker).not.toHaveBeenCalled();
    blocker.mockReturnValue(null);
    await t.box(FAVORITES.id).click();
    expect(t.value(FAVORITES.pref)).toBe(true);
    expect(t.warn).not.toHaveBeenCalled();
  });

  it('asks about the reading tabs first: a tab reading is the message, and the default is not looked at', async () => {
    const blocker = vi.fn<() => string | null>(() => 'Kokoro-am_puck');
    const t = setup({ reading: ['Deep learning'], unmarkedDefault: blocker });
    await t.box(FAVORITES.id).click();
    expect(t.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(blocker).not.toHaveBeenCalled();
  });

  it('says nothing and writes nothing when the box already holds the pref', async () => {
    const t = setup({ prefs: { [PREF_PREFIX + FAVORITES.pref]: true }, reading: ['Deep learning'] });
    t.box(FAVORITES.id).checked = true;
    await Promise.all((t.box(FAVORITES.id).listeners.get('command') ?? []).map((fn) => fn()));
    expect(t.warn).not.toHaveBeenCalled();
  });

  // The box is no longer `preference=`-bound, so nothing redraws it for us:
  // a settings restore writes the pref from elsewhere
  it('follows a pref written elsewhere, through the observer and through refresh()', () => {
    const t = setup();
    expect(t.watchers.map((w) => w.name)).toEqual(GUARDED_READING_SWITCHES.map(row => row.observer));
    t.prefs.store[PREF_PREFIX + FAVORITES.pref] = true;
    t.notify(FAVORITES.pref);
    expect(t.box(FAVORITES.id).checked).toBe(true);

    t.prefs.store[PREF_PREFIX + FAVORITES.pref] = false;
    t.rows.refresh();
    expect(t.box(FAVORITES.id).checked).toBe(false);
  });

  it('dispose unregisters every observer', () => {
    const t = setup();
    expect(t.watchers).toHaveLength(GUARDED_READING_SWITCHES.length);
    t.rows.dispose();
    expect(t.watchers).toHaveLength(0);
  });

  it('works without a watch dep and without the boxes', () => {
    expect(() => setup({ watch: false }).rows.refresh()).not.toThrow();
    const bare = initGuardedReadingSwitches({ getElementById: () => null }, { prefs: fakePrefs(), readingTabs: () => [], warn: () => {} });
    expect(() => {
      bare.refresh();
      bare.dispose();
    }).not.toThrow();
  });
});

describe('addon/content/preferences.xhtml', () => {
  const xhtml = readFileSync(new URL('../../addon/content/preferences.xhtml', import.meta.url), 'utf8');
  const checkboxes = [...xhtml.matchAll(/<checkbox\b[^>]*>/g)].map((match) => match[0]);

  // A bound checkbox has already written the pref by the time any listener
  // runs (preferences.js:465), so there would be nothing left to refuse
  it('gives each switch its id and leaves it unbound, so the rows own the write', () => {
    for (const s of GUARDED_READING_SWITCHES) {
      const box = checkboxes.find((markup) => markup.includes(`id="${s.id}"`));
      expect(box, s.id).toBeDefined();
      expect(box, s.id).not.toContain('preference=');
      expect(xhtml).not.toContain(`preference="${PREF_PREFIX}${s.pref}"`);
    }
  });

  // Issue #17: the switch is gone from the pane, and so is the pref behind it
  it('has no Hide System Local voices row left', () => {
    expect(xhtml).not.toContain('ztts-hide-system-voices');
    expect(xhtml).not.toContain('hideZoteroLocalVoices');
    expect(xhtml).not.toContain('Hide System Local voices');
  });
});

it('avoids closing a Player for a switch blocked by the default (#400)', async () => {
  const reading = ['Book'];
  const t = setup({ reading, askToClose: async () => true, unmarkedDefault: () => 'Alice' });
  await t.box(FAVORITES.id).click();
  expect(reading).toEqual(['Book']);
  expect(t.warn).toHaveBeenCalledWith(unmarkedDefaultMessage('Alice'));
});

it('keeps Book open if the default loses its favorite mark while confirmation is pending (#686)', async () => {
  const reading = ['Book'];
  let unmarked: string | null = null;
  const t = setup({
    reading, unmarkedDefault: () => unmarked,
    askToClose: async () => { unmarked = 'Alice'; return true; },
  });
  await t.box(FAVORITES.id).click();
  expect(t.warn).toHaveBeenCalledOnce();
  expect(t.warn).toHaveBeenCalledWith(unmarkedDefaultMessage('Alice'));
  expect(t.value(FAVORITES.pref)).toBeUndefined();
  expect(t.box(FAVORITES.id).checked).toBe(false);
  expect(reading).toEqual(['Book']);
});
