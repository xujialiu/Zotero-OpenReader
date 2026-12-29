import { readDefaultVoice, writeDefaultVoice } from '../../src/core/document-voices';
import { describe, expect, it, vi } from 'vitest';
import type { ProviderId } from '../../src/core/providers/types';
import { audioSetup, DEFAULTS, PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { READ_ALOUD_VOICES_PREF } from '../../src/core/read-aloud-speed';
import { sampleTextForLocale } from '../../src/core/sample-text';
import type { CatalogEntry } from '../../src/read-aloud/catalog';
import type { SpeedManagerLike } from '../../src/read-aloud/default-speed';
import { parseFavoriteVoices } from '../../src/read-aloud/favorites';
import { READ_ALOUD_MEMORY_PREF, readMemory, SPEED_PERCENT_PREF } from '../../src/read-aloud/read-aloud-memory';
import { languageNames } from '../../src/read-aloud/language-dropdown';
import { encodeVoiceId } from '../../src/read-aloud/voice-catalog';
import type { ZoteroVoice } from '../../src/read-aloud/zotero-voices';
import {
  blobToDataURL,
  browserVoices,
  createSamplePlayer,
  defaultVoiceRows,
  GLYPHS,
  groupVoicesByTier,
  initVoiceBrowserRows,
  listBrowserVoices,
  listedColumns,
  scrollTopToReveal,
  statusLine,
  VOICE_BROWSER_IDS,
  type StatusInput,
  type TierColumn,
  type VoiceBrowserDeps,
} from '../../src/ui/voice-browser-rows';

const FAVORITES_PREF = PREF_PREFIX + 'readAloud.favoriteVoices';
const FAVORITES_ONLY_PREF = PREF_PREFIX + 'readAloud.favoritesOnly';
// The two "everywhere" switches of the Reading group
const SAME_VOICE_PREF = PREF_PREFIX + 'readAloud.sameForAllDocuments';
const GLOBAL_SPEED_PREF = PREF_PREFIX + 'readAloud.globalSpeed';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  const memory = initial[READ_ALOUD_MEMORY_PREF];
  // A fixture's memory in one JSON: the voice becomes the default voice, the speed the global speed (issue #82)
  if (typeof memory === 'string') {
    const parsed = JSON.parse(memory);
    store[PREF_PREFIX + 'readAloud.defaultVoice'] = JSON.stringify(parsed.voice);
    if (typeof parsed.speed === 'number') store[SPEED_PERCENT_PREF] = Math.round(parsed.speed * 100);
  }
  return { store, get: (k) => store[k], set: (k, v) => void (store[k] = v) };
}

function setRemembered(prefs: PrefsBackend, memory: { speed: number | null; voice: { id: string; lang: string } | null }): void {
  writeDefaultVoice(prefs, memory.voice);
  if (memory.speed !== null) prefs.set(SPEED_PERCENT_PREF, Math.round(memory.speed * 100));
  prefs.set(READ_ALOUD_MEMORY_PREF, JSON.stringify({ voice: null }));
}

/** A column shows four rows of this height: the fake's layout (issue #33). */
const ROW = 25;

class FakeElement {
  attrs = new Map<string, string>();
  listeners = new Map<string, Array<() => unknown>>();
  children: FakeElement[] = [];
  /** The column's viewport, and an entry's place in its column — laid out by replaceChildren, ROW per entry. */
  scrollTop = 0;
  clientHeight = 0;
  offsetTop = 0;
  offsetHeight = 0;
  textContent = '';
  /** An <input>'s value; the slider is one. */
  value = '';
  constructor(public tag = '') {}
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  addEventListener(type: string, fn: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }
  appendChild(child: FakeElement) {
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes: FakeElement[]) {
    this.children = nodes;
    nodes.forEach((node, i) => {
      node.offsetTop = i * ROW;
      node.offsetHeight = ROW;
    });
  }
  async fire(type: string) {
    await Promise.all((this.listeners.get(type) ?? []).map((fn) => fn()));
  }
}

// Three providers: the browser's first column is one entry per provider
// (issue #110) beside Zotero's two, so each provider's voices are its own
// column — Azure (4), Kokoro (1), OpenAI Compatible (1)
const CATALOG: CatalogEntry[] = [
  {
    provider: 'azure',
    voices: [
      { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓', locale: 'zh-CN' },
      { id: 'en-US-AvaMultilingualNeural', label: 'Ava Multilingual', locale: 'mul' },
      { id: 'en-US-BrianMultilingualNeural', label: 'Brian Multilingual', locale: 'mul' },
      { id: 'en-US-JennyNeural', label: 'Jenny', locale: 'en-US' },
    ],
  },
  { provider: 'compatible', voices: [{ id: 'alloy', label: 'alloy', locale: 'mul' }] },
  { provider: 'local', name: 'Kokoro', voices: [{ id: 'af_bella', label: 'af_bella', locale: 'en-US' }] },
];

/** The first column as the pane hands it over (read-aloud/catalog.ts providerTierColumns): every enabled provider and Zotero's two, unsorted. */
const PANE_COLUMNS: TierColumn[] = [
  { tier: 'compatible', label: 'OpenAI Compatible' },
  { tier: 'azure', label: 'Azure' },
  { tier: 'fish', label: 'Fish Audio' },
  { tier: 'kokoro', label: 'Kokoro' },
  { tier: 'system', label: 'System' },
  { tier: 'standard', label: 'Zotero Standard' },
  { tier: 'premium', label: 'Zotero Premium' },
];

// Zotero's own cloud voices, as its tts/voices catalog publishes them
const ZOTERO_VOICES: ZoteroVoice[] = [
  { id: 'zotero-premium-aria', label: 'Aria', locale: 'en-US', tier: 'premium' },
  { id: 'zotero-standard-ava', label: 'Ava', locale: 'en-US', tier: 'standard' },
  { id: 'zotero-standard-andrew', label: 'Andrew', locale: 'en-US', tier: 'standard' },
  { id: 'zotero-standard-ben', label: 'Ben', locale: 'de-DE', tier: 'standard' },
];

// Names as the player's dropdown writes them (read-aloud/language-dropdown.ts), in English
const namesInEnglish = (locales: readonly string[]) => languageNames(locales, { locale: 'en' });

function setup(
  options: {
    prefs?: Record<string, unknown>;
    catalog?: CatalogEntry[] | Error;
    zotero?: ZoteroVoice[] | Error;
    /** The ReadAloudManager of every open reader. */
    managers?: SpeedManagerLike[];
    /** The "one speed everywhere" switch; on unless said otherwise (a pref, so a test can flip it too). */
    globalSpeed?: boolean;
    /** The "one voice everywhere" switch; on unless said otherwise (a pref, so a test can flip it too). */
    sameVoice?: boolean;
    /** The "offer only favorite voices" switch (a pref, so a test can flip it); off unless said otherwise. */
    favoritesOnly?: boolean;
    /** The tabs Read Aloud is open in; none unless said otherwise. */
    readingTabs?: string[];
    /** The setup the samples are made with (issue #190); omitted, the dep is left out. */
    sampleSetup?: (provider: ProviderId) => string;
    /** How the languages are named; English, as the player's dropdown writes them, unless said otherwise. */
    languageNames?: (locales: readonly string[]) => Map<string, string>;
    /** The first column as the pane hands it over; absent, the providers that listed and Zotero's two. */
    tierColumns?: TierColumn[];
    /** The reading guard's question and its Stop (issue #71); absent, the guard only refuses. */
    /** The guard's question (issue #160); with it the reading tabs come with a close each, which takes the tab off `readingTabs`. */
    askToClose?: (message: string) => Promise<boolean>;
  } = {},
) {
  const els = new Map((Object.values(VOICE_BROWSER_IDS) as string[]).map((id) => [id, new FakeElement()]));
  for (const id of [VOICE_BROWSER_IDS.locales, VOICE_BROWSER_IDS.voices]) els.get(id)!.clientHeight = 4 * ROW;
  const doc = {
    getElementById: (id: string) => els.get(id) ?? null,
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  };
  const prefs = fakePrefs({
    ...(options.favoritesOnly ? { [FAVORITES_ONLY_PREF]: true } : {}),
    ...(options.sameVoice === false ? { [SAME_VOICE_PREF]: false } : {}),
    ...(options.globalSpeed === false ? { [GLOBAL_SPEED_PREF]: false } : {}),
    ...options.prefs,
  });
  // Zotero.Prefs in miniature: an observer of a pref fires synchronously inside set()
  const watchers: Array<{ onSpeed(): void; onVoice(): void }> = [];
  const favoritesOnlyWatchers: Array<() => void> = [];
  const favoriteWatchers: Array<() => void> = [];
  const switchWatchers: Array<() => void> = [];
  const rawSet = prefs.set;
  prefs.set = (k, v) => {
    rawSet(k, v);
    if (k === SPEED_PERCENT_PREF) for (const watch of [...watchers]) watch.onSpeed();
    if (k === READ_ALOUD_MEMORY_PREF || k === PREF_PREFIX + 'readAloud.defaultVoice') for (const watch of [...watchers]) watch.onVoice();
    if (k === FAVORITES_PREF) for (const fn of [...favoriteWatchers]) fn();
    if (k === FAVORITES_ONLY_PREF) for (const fn of [...favoritesOnlyWatchers]) fn();
    if (k === SAME_VOICE_PREF || k === GLOBAL_SPEED_PREF) for (const fn of [...switchWatchers]) fn();
  };
  const player = { play: vi.fn(async (_audio: Blob, _rate: number, _onDone: (error: Error | null) => void) => {}), stop: vi.fn(), setRate: vi.fn() };
  const deps = {
    prefs,
    listCatalog: vi.fn(async () => {
      if (options.catalog instanceof Error) throw options.catalog;
      return options.catalog ?? CATALOG;
    }),
    synthesizeSample: vi.fn(async (_provider: ProviderId, _voice: string, text: string) => new Blob([`audio:${text}`])),
    listZoteroVoices: vi.fn(async () => {
      if (options.zotero instanceof Error) throw options.zotero;
      return options.zotero ?? ZOTERO_VOICES;
    }),
    sampleZoteroVoice: vi.fn(async (voiceId: string) => new Blob([`zotero:${voiceId}`])),
    player,
    languageNames: options.languageNames ?? namesInEnglish,
    readAloudManagers: vi.fn(() => options.managers ?? []),
    globalSpeed: vi.fn(() => prefs.store[GLOBAL_SPEED_PREF] !== false),
    sameVoice: vi.fn(() => prefs.store[SAME_VOICE_PREF] !== false),
    watchSwitches: vi.fn((onChange: () => void) => {
      switchWatchers.push(onChange);
      return () => void switchWatchers.splice(switchWatchers.indexOf(onChange), 1);
    }),
    log: vi.fn(),
    watchMemory: vi.fn((onSpeed: () => void, onVoice: () => void) => {
      const watch = { onSpeed, onVoice };
      watchers.push(watch);
      return () => void watchers.splice(watchers.indexOf(watch), 1);
    }),
    favoritesOnly: vi.fn(() => prefs.store[FAVORITES_ONLY_PREF] === true),
    watchFavoritesOnly: vi.fn((onChange: () => void) => {
      favoritesOnlyWatchers.push(onChange);
      return () => void favoritesOnlyWatchers.splice(favoritesOnlyWatchers.indexOf(onChange), 1);
    }),
    watchFavorites: (changed: () => void) => { favoriteWatchers.push(changed); return () => { favoriteWatchers.splice(favoriteWatchers.indexOf(changed), 1); }; },
    readingTabs: vi.fn(() => options.readingTabs ?? []),
    warn: vi.fn((_message: string) => {}),
    ...(options.tierColumns ? { tierColumns: vi.fn(() => options.tierColumns!) } : {}),
    ...(options.sampleSetup ? { sampleSetup: options.sampleSetup } : {}),
    ...(options.askToClose
      ? {
          askToClose: vi.fn(options.askToClose),
          affectedPlayers: () => {
            const reading = options.readingTabs ?? [];
            return reading.map((title) => ({ title, close: () => void reading.splice(reading.indexOf(title), 1) }));
          },
        }
      : {}),
  } satisfies VoiceBrowserDeps;
  const rows = initVoiceBrowserRows(doc, deps);
  const el = (id: string) => els.get(id)!;
  const texts = (nodes: FakeElement[]) => nodes.map((n) => n.textContent);
  return {
    prefs,
    deps,
    player,
    rows,
    el,
    watchers,
    favoritesOnlyWatchers,
    switchWatchers,
    status: () => el(VOICE_BROWSER_IDS.status).textContent,
    tierButtons: () => el(VOICE_BROWSER_IDS.tiers).children,
    tiers: () => texts(el(VOICE_BROWSER_IDS.tiers).children),
    localeButtons: () => el(VOICE_BROWSER_IDS.locales).children,
    locales: () => texts(el(VOICE_BROWSER_IDS.locales).children),
    voiceRows: () => el(VOICE_BROWSER_IDS.voices).children,
    labels: () => el(VOICE_BROWSER_IDS.voices).children.map((r) => r.children[2].textContent),
    // A row is [play, heart, label]
    play: (i: number) => el(VOICE_BROWSER_IDS.voices).children[i].children[0],
    heart: (i: number) => el(VOICE_BROWSER_IDS.voices).children[i].children[1],
    label: (i: number) => el(VOICE_BROWSER_IDS.voices).children[i].children[2],
    /** The column entries and the default voice's row are painted with the system's selection colors. */
    selectedTier: () => el(VOICE_BROWSER_IDS.tiers).children.find((b) => b.attrs.get('style')?.includes('SelectedItem'))?.textContent,
    selectedLocale: () => el(VOICE_BROWSER_IDS.locales).children.find((b) => b.attrs.get('style')?.includes('SelectedItem'))?.textContent,
    highlighted: () =>
      el(VOICE_BROWSER_IDS.voices)
        .children.filter((r) => r.attrs.get('style')?.includes('SelectedItem'))
        .map((r) => r.children[2].textContent),
    /** Click a column entry by its label, whatever its position. */
    pickTier: (label: string) => el(VOICE_BROWSER_IDS.tiers).children.find((b) => b.textContent.startsWith(label))!.fire('click'),
    pickLocale: (name: string) => el(VOICE_BROWSER_IDS.locales).children.find((b) => b.textContent.startsWith(name))!.fire('click'),
    speedSlider: () => el(VOICE_BROWSER_IDS.speed).value,
    speedLabel: () => el(VOICE_BROWSER_IDS.speedValue).textContent,
    /** Drag the slider: the input's value changes and it fires `input`, as a range input does. */
    dragSpeed: async (value: string) => {
      el(VOICE_BROWSER_IDS.speed).value = value;
      await el(VOICE_BROWSER_IDS.speed).fire('input');
    },
    /** Drag and release: the `input` ticks, then the one `change` a range input fires on release (or per key press). */
    releaseSpeed: async (value: string) => {
      el(VOICE_BROWSER_IDS.speed).value = value;
      await el(VOICE_BROWSER_IDS.speed).fire('input');
      await el(VOICE_BROWSER_IDS.speed).fire('change');
    },
    memory: () => ({ ...readMemory(prefs), voice: readDefaultVoice(prefs) }),
    zoteroVoices: () => (prefs.store[READ_ALOUD_VOICES_PREF] ? JSON.parse(prefs.store[READ_ALOUD_VOICES_PREF] as string) : undefined),
  };
}

describe('the first column', () => {
  // One entry per provider that listed, beside Zotero's two, sorted by
  // displayed name like the player's first dropdown (issue #110); Zotero's
  // two always, an empty one reading "(0)" instead of disappearing and
  // shifting the others under the pointer
  it('lists every provider that listed and Zotero’s two, sorted by name, with their voice counts', async () => {
    const t = setup();
    await t.rows.load();
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
  });

  // The pane hands over every enabled provider: one that lists nothing
  // right now — server down, listing failed — keeps its column at (0)
  it('lists every enabled provider the pane names, (0) for one that lists nothing, and any provider that listed all the same', async () => {
    const t = setup({ tierColumns: PANE_COLUMNS.filter((c) => c.tier !== 'compatible') });
    await t.rows.load();
    expect(t.tiers()).toEqual(['Azure (4)', 'Fish Audio (0)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'System (0)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
    expect(t.deps.tierColumns).toHaveBeenCalled();
    await t.pickTier('Fish Audio');
    expect(t.locales()).toEqual([]);
    expect(t.labels()).toEqual([]);
  });

  // The voice list's collation: Han by pinyin, before Latin
  it('sorts the entries as the voice list sorts labels, Han first', async () => {
    const t = setup({ tierColumns: PANE_COLUMNS.map((c) => (c.tier === 'system' ? { ...c, label: '系统' } : c)) });
    await t.rows.load();
    expect(t.tiers()).toEqual(['系统 (0)', 'Azure (4)', 'Fish Audio (0)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
  });

  it('starts on the first entry that has voices', async () => {
    const t = setup();
    await t.rows.load();
    expect(t.selectedTier()).toBe('Azure (4)');
    expect(t.locales()).toEqual(['Multilingual (2)', 'Chinese (1)', 'English (1)']);
    expect(t.labels()).toEqual(['Ava Multilingual', 'Brian Multilingual']);
  });

  it('starts on the first entry that has voices when the plugin publishes none', async () => {
    const t = setup({ catalog: [] });
    await t.rows.load();
    expect(t.tiers()).toEqual(['Zotero Premium (1)', 'Zotero Standard (3)']);
    expect(t.locales()).toEqual(['English (1)']);
    expect(t.labels()).toEqual(['Aria']);
  });

  // A provider switched off between two listings takes its column with it;
  // the browser then opens on the default voice's provider, else the first
  // entry with voices
  it('moves off an entry the new listing no longer has', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('OpenAI Compatible');
    expect(t.labels()).toEqual(['alloy']);
    t.deps.listCatalog.mockResolvedValueOnce(CATALOG.filter((entry) => entry.provider !== 'compatible'));
    await t.rows.load();
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
    expect(t.selectedTier()).toBe('Azure (4)');
  });

  it('switches languages and voices when a tier is clicked', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('Zotero Premium');
    expect(t.locales()).toEqual(['English (1)']);
    expect(t.labels()).toEqual(['Aria']);
  });

  // Standard and Premium mostly speak the same languages; landing back on the
  // tier's first language after every switch would make comparing two tiers
  // in one language tedious.
  it('keeps the chosen language across a tier switch when the new tier has it', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('English');
    await t.pickTier('Zotero Standard');
    expect(t.labels()).toEqual(['Andrew', 'Ava']);
    await t.pickTier('Zotero Premium');
    expect(t.labels()).toEqual(['Aria']);
  });

  it('falls back to the new tier’s first language when it lacks the chosen one', async () => {
    const t = setup();
    await t.rows.load();
    expect(t.labels()).toEqual(['Ava Multilingual', 'Brian Multilingual']);
    await t.pickTier('Zotero Standard');
    expect(t.locales()[0]).toBe('English (2)');
    expect(t.labels()).toEqual(['Andrew', 'Ava']);
  });

  it('shows an empty tier as empty, without breaking', async () => {
    const t = setup({ zotero: [] });
    await t.rows.load();
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (0)', 'Zotero Standard (0)']);
    await t.pickTier('Zotero Premium');
    expect(t.locales()).toEqual([]);
    expect(t.labels()).toEqual([]);
  });
});

describe('loading the catalog', () => {
  it('groups an entry’s voices by locale, Multilingual first, the rest by display name', async () => {
    const t = setup();
    await t.rows.load();
    expect(t.locales()).toEqual(['Multilingual (2)', 'Chinese (1)', 'English (1)']);
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 1.0×');
  });

  // The column is the popup's dropdown for the tier: an entry carries its
  // region only where the tier holds the language in several regions
  // (LanguageRegionSelect), so Zotero's tiers, English in one region, say
  // "English" where the plugin's, in two, says "English (United States)"
  it('names a language with its region only where the tier lists it in several, as the popup does', async () => {
    const t = setup({
      catalog: [...CATALOG, { provider: 'azure', voices: [{ id: 'en-GB-SoniaNeural', label: 'Sonia', locale: 'en-GB' }] }],
      prefs: { [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: null, voice: { id: encodeVoiceId('azure', 'en-US-JennyNeural'), lang: 'en' } }) },
    });
    await t.rows.load();
    expect(t.locales()).toEqual(['Multilingual (2)', 'Chinese (1)', 'English (United Kingdom) (1)', 'English (United States) (1)']);
    expect(t.status()).toBe('Default voice: Azure | English (United States) | Jenny | Global speed: 1.0×');
    await t.pickTier('Zotero Standard');
    expect(t.locales()).toEqual(['English (2)', 'German (1)']);
  });

  // Issue #223: every locale is its own language, as on the phone — Zotero's
  // own dropdown merged the Chinese regions into one "Chinese"; a dialect is
  // named by its place, Hong Kong as Hong Kong
  it('lists each Chinese region as its own language, named by what tells it apart', async () => {
    const t = setup({
      catalog: [...CATALOG, {
        provider: 'azure',
        voices: [
          { id: 'zh-TW-YunJheNeural', label: '雲哲', locale: 'zh-TW' },
          { id: 'zh-HK-HiuMaanNeural', label: '曉曼', locale: 'zh-HK' },
          { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北', locale: 'zh-CN-liaoning' },
          { id: 'yue-CN-XiaoMinNeural', label: '晓敏', locale: 'yue-CN' },
        ],
      }],
    });
    await t.rows.load();
    expect(t.locales()).toEqual([
      'Multilingual (2)', 'Cantonese (1)', 'Chinese (China) (1)', 'Chinese (Hong Kong) (1)', 'Chinese (Liaoning) (1)',
      'Chinese (Taiwan) (1)', 'English (1)',
    ]);
    await t.pickLocale('Chinese (Taiwan)');
    expect(t.labels()).toEqual(['雲哲']);
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: encodeVoiceId('azure', 'zh-TW-YunJheNeural'), lang: 'zh-TW' });
    expect(t.zoteroVoices()).toBeUndefined();
    expect(t.selectedLocale()).toBe('Chinese (Taiwan) (1)');
    expect(t.status()).toBe('Default voice: Azure | Chinese (Taiwan) | 雲哲 | Global speed: 1.0×');
  });

  // The provider is the entry the voice sits under (issue #110): no prefix
  // in the label, here as in the player
  it('shows the voices sorted by label, the plugin’s named without any provider prefix', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('English');
    expect(t.labels()).toEqual(['Jenny']);
    await t.pickTier('Kokoro');
    expect(t.locales()).toEqual(['English (1)']);
    expect(t.labels()).toEqual(['af_bella']);
  });

  it('reports a catalog that could not be listed', async () => {
    const t = setup({ catalog: new Error('server down'), zotero: [] });
    await t.rows.load();
    expect(t.status()).toContain('server down');
    expect(t.localeButtons()).toEqual([]);
  });

  // Either side may fail alone: a provider that cannot list must not hide
  // Zotero's voices, and Zotero being unreachable must not hide the plugin's.
  it('keeps the plugin’s voices and says so when Zotero’s cannot be listed', async () => {
    const t = setup({ zotero: new Error('not signed in') });
    await t.rows.load();
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (0)', 'Zotero Standard (0)']);
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 1.0× — not signed in');
  });

  it('keeps Zotero’s voices and says so when the plugin catalog fails', async () => {
    const t = setup({ catalog: new Error('server down') });
    await t.rows.load();
    expect(t.tiers()).toEqual(['Zotero Premium (1)', 'Zotero Standard (3)']);
    expect(t.labels()).toEqual(['Aria']);
    // The pane's columns keep every enabled provider on screen, empty
    const named = setup({ catalog: new Error('server down'), tierColumns: PANE_COLUMNS });
    await named.rows.load();
    expect(named.tiers()).toEqual(['Azure (0)', 'Fish Audio (0)', 'Kokoro (0)', 'OpenAI Compatible (0)', 'System (0)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
  });

  it('points at the provider sections when there are no voices at all', async () => {
    const t = setup({ catalog: [], zotero: [] });
    await t.rows.load();
    expect(t.status()).toMatch(/provider/i);
  });

  // The pane lists again on every provider switch; two in a row must end
  // with the second one's voices in the columns, not the first's
  it('lists once more after a load() asked for while one was running', async () => {
    const t = setup();
    let release!: (catalog: CatalogEntry[]) => void;
    t.deps.listCatalog.mockImplementationOnce(() => new Promise<CatalogEntry[]>((resolve) => (release = resolve)));
    const running = t.rows.load();
    await t.rows.load();
    expect(t.deps.listCatalog).toHaveBeenCalledTimes(1);
    release([]);
    await running;
    expect(t.deps.listCatalog).toHaveBeenCalledTimes(2);
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (1)', 'Zotero Standard (3)']);
  });

  it('works without the Zotero deps at all', async () => {
    const t = setup();
    const rows = initVoiceBrowserRows(
      { getElementById: (id: string) => t.el(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) },
      { ...t.deps, listZoteroVoices: undefined, sampleZoteroVoice: undefined, readAloudManagers: undefined, log: undefined },
    );
    await rows.load();
    expect(t.status()).toMatch(/^Default voice: /);
    expect(t.tiers()).toEqual(['Azure (4)', 'Kokoro (1)', 'OpenAI Compatible (1)', 'Zotero Premium (0)', 'Zotero Standard (0)']);
    await t.releaseSpeed('1.8');
    expect(t.memory().speed).toBe(1.8);
  });

  it('tolerates a pane that lacks the rows', () => {
    const doc = { getElementById: () => null, createElementNS: () => new FakeElement() };
    expect(() => initVoiceBrowserRows(doc, setup().deps)).not.toThrow();
  });
});

describe('favorites', () => {
  const jenny = encodeVoiceId('azure', 'en-US-JennyNeural');

  it('repaints hearts changed by a player without reloading the catalog', async () => {
    const t = setup(); await t.rows.load();
    const before = t.deps.listCatalog.mock.calls.length;
    await t.heart(0).fire('click');
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
    t.prefs.set(FAVORITES_PREF, '[]');
    expect(t.heart(0).textContent).toBe(GLYPHS.notFavorite);
    expect(t.deps.listCatalog.mock.calls.length).toBe(before);
    t.rows.dispose();
  });

  it('paints the hearts from the pref', async () => {
    const t = setup({ prefs: { [FAVORITES_PREF]: JSON.stringify([jenny]) } });
    await t.rows.load();
    await t.pickLocale('English');
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
    await t.pickLocale('Multilingual');
    expect(t.heart(0).textContent).toBe(GLYPHS.notFavorite);
  });

  it('toggles the pref when a heart is clicked', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('English');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([jenny]);
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([]);
    expect(t.heart(0).textContent).toBe(GLYPHS.notFavorite);
  });

  // Zotero's voices are marked by their own ids, which never decode as ours
  // (read-aloud/voice-catalog.ts) — the same ids the popup and getAudio use.
  it('marks one of Zotero’s own voices by its Zotero id', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('Zotero Premium');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual(['zotero-premium-aria']);
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
  });

  it('repaints from the pref on refresh, for a settings restore', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('English');
    t.prefs.set(FAVORITES_PREF, JSON.stringify([jenny]));
    t.rows.refresh();
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
  });
});

describe('playing a sample', () => {
  it('synthesizes the locale’s sample text with the voice and plays it', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledWith('azure', 'zh-CN-XiaoxiaoNeural', sampleTextForLocale('zh-CN'), expect.any(Function));
    expect(t.player.play).toHaveBeenCalledOnce();
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('gives multilingual voices the English-plus-Chinese sample', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const text = t.deps.synthesizeSample.mock.calls[0][2];
    expect(text).toMatch(/Hello/);
    expect(text).toMatch(/你好/);
  });

  // Zotero's voices are sampled through Zotero's own free sample endpoint,
  // which speaks a text of its own — core/sample-text.ts is the plugin's.
  it('plays one of Zotero’s own voices through Zotero’s sample', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('Zotero Premium');
    await t.play(0).fire('click');
    expect(t.deps.sampleZoteroVoice).toHaveBeenCalledWith('zotero-premium-aria');
    expect(t.deps.synthesizeSample).not.toHaveBeenCalled();
    expect(await t.player.play.mock.calls[0][0].text()).toBe('zotero:zotero-premium-aria');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('replays a Zotero sample from the session cache', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('Zotero Premium');
    await t.play(0).fire('click');
    t.player.play.mock.calls[0][2](null);
    await t.play(0).fire('click');
    expect(t.deps.sampleZoteroVoice).toHaveBeenCalledTimes(1);
    expect(t.player.play).toHaveBeenCalledTimes(2);
  });

  it('returns the button to play when the sample ends, and says nothing', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const onDone = t.player.play.mock.calls[0][2];
    onDone(null);
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.status()).not.toContain('Sample failed');
  });

  // A failure the element reports after play() resolved — an output device
  // it cannot open, a stream it cannot finish decoding — comes through the
  // same callback as the end, with the reason. Issue #48 was that one
  // ending the sample like a success: the glyph came back, the status line
  // kept its default line, and nothing had been heard.
  it('says so, and restores the button, when the sample fails after it started', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const onDone = t.player.play.mock.calls[0][2];
    onDone(new Error('decoding or output failed (OnMediaSinkAudioError)'));
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.status()).toBe('Sample failed: the audio arrived, but playback stopped: decoding or output failed (OnMediaSinkAudioError)');
  });

  it('ignores a late failure of a sample another one has replaced', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const first = t.player.play.mock.calls[0][2];
    await t.play(1).fire('click');
    first(new Error('decoding or output failed (OnMediaSinkAudioError)'));
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
    expect(t.status()).not.toContain('Sample failed');
  });

  it('keeps the replacement sample and its stop button after a stale decoder error', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const stale = t.player.play.mock.calls[0][2];
    // Stop and replay the same cached audio. Its second play discovers the damage.
    await t.play(0).fire('click');
    await t.play(0).fire('click');
    const failure = new DOMException('Bad frame', 'EncodingError');
    t.player.play.mock.calls[1][2](failure);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    const status = t.status();
    stale(new DOMException('Old failure', 'EncodingError'));
    expect(t.status()).toBe(status);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
    await t.play(0).fire('click');
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    expect(t.player.play.mock.calls[3][0]).toBe(t.player.play.mock.calls[2][0]);
  });

  it('stops when the playing voice is clicked again, without a second synthesis', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    await t.play(0).fire('click');
    expect(t.player.stop).toHaveBeenCalled();
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
  });

  it('replays from the session cache instead of paying twice', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    t.player.play.mock.calls[0][2](null);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    expect(t.player.play).toHaveBeenCalledTimes(2);
  });

  // Issue #190: a Model changed with Settings open (Disable, choose, Enable)
  // replayed the previous Model's sample, found by voice and text alone
  it('makes the sample anew once the setup it was made with has changed', async () => {
    let model = 's2.1-pro-free';
    const t = setup({ sampleSetup: () => model });
    await t.rows.load();
    await t.play(0).fire('click');
    t.player.play.mock.calls[0][2](null);

    model = 'drama-3';
    await t.play(0).fire('click');
    t.player.play.mock.calls[1][2](null);
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);

    // The new setup's sample is kept like any other
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    expect(t.player.play).toHaveBeenCalledTimes(3);
  });

  it('plays the new Fish Speech server’s sample for a same-named voice (#222)', async () => {
    const settings = { ...DEFAULTS, fishspeech: { ...DEFAULTS.fishspeech, baseURL: 'http://a.test' } };
    const t = setup({
      catalog: [{ provider: 'fishspeech', voices: [{ id: 'bella', label: 'Bella', locale: 'mul' }] }],
      sampleSetup: provider => audioSetup(settings, provider),
    });
    t.deps.synthesizeSample.mockImplementation(async () => new Blob([settings.fishspeech.baseURL]));
    await t.rows.load();
    await t.pickTier('Fish Speech');
    const preview = async () => {
      await t.play(0).fire('click');
      const [audio, , ended] = t.player.play.mock.calls.at(-1)!;
      ended(null);
      return audio.text();
    };

    expect(await preview()).toBe('http://a.test');
    settings.mimo = { ...settings.mimo, model: 'unrelated' };
    expect(await preview()).toBe('http://a.test');
    settings.fishspeech.baseURL = 'http://b.test';
    expect(await preview()).toBe('http://b.test');
    expect(await preview()).toBe('http://b.test');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
  });

  it('stops the current sample when another voice is played', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    await t.play(1).fire('click');
    expect(t.player.stop).toHaveBeenCalled();
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
  });

  it('says what failed and restores the button', async () => {
    const t = setup();
    t.deps.synthesizeSample.mockRejectedValueOnce(new Error('quota exhausted'));
    await t.rows.load();
    await t.play(0).fire('click');
    expect(t.status()).toContain('quota exhausted');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
  });

  it('keeps the stop glyph on the playing voice across a locale switch and back', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    await t.pickLocale('Chinese');
    await t.pickLocale('Multilingual');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('keeps playing across a tier switch and back', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    const stopped = t.player.stop.mock.calls.length;
    await t.pickTier('Zotero Premium');
    expect(t.player.stop.mock.calls.length).toBe(stopped);
    // Back on the entry the sample belongs to — the language is kept across
    // the switch, so its own one has to be picked again
    await t.pickTier('Azure');
    await t.pickLocale('Multilingual');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });
});

// Issue #61: a click supersedes everything before it — the sample playing
// stops at the click, not when the next one has arrived; the sample loading
// is dropped on arrival, into the cache and never the player; a click on the
// loading row cancels it. At most one row is active at a time.
describe('switching samples (issue #61)', () => {
  /** A synthesis that resolves when the test says so. */
  const deferred = () => {
    let resolve!: (audio: Blob) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<Blob>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  };
  /** Lets a settled fetch run through onPlay's awaits. */
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('rejoins the pending OpenAI sample after a cancel and a third click (#290)', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('OpenAI Compatible');
    const first = deferred();
    t.deps.synthesizeSample.mockImplementation(() => first.promise);
    await t.play(0).fire('click');
    await t.play(0).fire('click');
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    const audio = new Blob(['first']);
    first.resolve(audio);
    await settle();
    expect(t.player.play).toHaveBeenCalledTimes(1);
    expect(t.player.play.mock.calls[0][0]).toBe(audio);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('keeps pending samples separate across setups and panes', async () => {
    let model = 'first';
    const first = setup({ sampleSetup: () => model });
    const other = setup({ sampleSetup: () => model });
    await first.rows.load();
    await other.rows.load();
    const old = deferred();
    const current = deferred();
    first.deps.synthesizeSample.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    await first.play(0).fire('click');
    await first.play(0).fire('click');
    model = 'second';
    await first.play(0).fire('click');
    await other.play(0).fire('click');
    expect(other.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    expect(first.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    const audio = new Blob(['second model']);
    current.resolve(audio);
    old.resolve(new Blob(['first model']));
    await settle();
    expect(first.player.play).toHaveBeenCalledTimes(1);
    expect(first.player.play.mock.calls[0][0]).toBe(audio);
    await first.play(0).fire('click');
    await first.play(0).fire('click');
    expect(first.player.play.mock.calls[1][0]).toBe(audio);
    expect(first.deps.synthesizeSample).toHaveBeenCalledTimes(2);
  });

  it('releases a failed shared request for the next explicit play', async () => {
    const t = setup();
    await t.rows.load();
    const first = deferred();
    t.deps.synthesizeSample.mockReturnValueOnce(first.promise);
    await t.play(0).fire('click');
    await t.play(1).fire('click');
    await t.play(0).fire('click');
    first.reject(new Error('Provider unavailable'));
    await settle();
    expect(t.status()).toContain('Provider unavailable');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(3);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('stops the playing sample at the click on another voice, before that one’s synthesis has resolved', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
    const next = deferred();
    t.deps.synthesizeSample.mockImplementationOnce(() => next.promise);
    const stops = t.player.stop.mock.calls.length;
    await t.play(1).fire('click');
    expect(t.player.stop.mock.calls.length).toBe(stops + 1);
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.loading);
    expect(t.player.play).toHaveBeenCalledTimes(1);
    next.resolve(new Blob(['second']));
    await settle();
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
    expect(t.player.play).toHaveBeenCalledTimes(2);
  });

  it('a click on a third voice while one loads supersedes it: the first arrival is cached, never played', async () => {
    const t = setup();
    await t.rows.load();
    const first = deferred();
    const second = deferred();
    t.deps.synthesizeSample.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    await t.play(0).fire('click');
    await t.play(1).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.loading);
    first.resolve(new Blob(['first']));
    await settle();
    expect(t.player.play).not.toHaveBeenCalled();
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.loading);
    second.resolve(new Blob(['second']));
    await settle();
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
    expect(t.player.play).toHaveBeenCalledTimes(1);
    // The superseded sample was paid for: it plays from the cache now
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    expect(t.player.play).toHaveBeenCalledTimes(2);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
    expect(t.play(1).textContent).toBe(GLYPHS.play);
  });

  it('a click on the loading row cancels it, and the arrival goes to the cache', async () => {
    const t = setup();
    await t.rows.load();
    const first = deferred();
    t.deps.synthesizeSample.mockImplementationOnce(() => first.promise);
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.loading);
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    first.resolve(new Blob(['first']));
    await settle();
    expect(t.player.play).not.toHaveBeenCalled();
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    expect(t.player.play).toHaveBeenCalledTimes(1);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('a superseded sample’s failure is nobody’s news', async () => {
    const t = setup();
    await t.rows.load();
    const first = deferred();
    t.deps.synthesizeSample.mockImplementationOnce(() => first.promise);
    await t.play(0).fire('click');
    await t.play(1).fire('click');
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
    const line = t.status();
    first.reject(new Error('quota exhausted'));
    await settle();
    expect(t.status()).toBe(line);
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
  });

  // The element rejects a play() that a pause() interrupted; a stop or a
  // switch during the player's own start provokes exactly that
  it('a stop during the player’s own start is not a failure', async () => {
    const t = setup();
    await t.rows.load();
    let abort!: (error: Error) => void;
    t.player.play.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (abort = reject)));
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    abort(new Error('AbortError: The play() request was interrupted by a call to pause()'));
    await settle();
    expect(t.status()).not.toContain('Sample failed');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
  });

  it('a click on another voice during the player’s own start is not dropped, and the abort it provokes is not a failure', async () => {
    const t = setup();
    await t.rows.load();
    let abort!: (error: Error) => void;
    t.player.play.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (abort = reject)));
    await t.play(0).fire('click');
    await t.play(1).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
    expect(t.player.play).toHaveBeenCalledTimes(2);
    abort(new Error('AbortError: The play() request was interrupted by a call to pause()'));
    await settle();
    expect(t.status()).not.toContain('Sample failed');
    expect(t.play(1).textContent).toBe(GLYPHS.stop);
  });

  it('does not play a sample that arrives after the pane is disposed', async () => {
    const t = setup();
    await t.rows.load();
    const first = deferred();
    t.deps.synthesizeSample.mockImplementationOnce(() => first.promise);
    await t.play(0).fire('click');
    t.rows.dispose();
    first.resolve(new Blob(['first']));
    await settle();
    expect(t.player.play).not.toHaveBeenCalled();
  });
});

describe('the speed slider', () => {
  // The slider is Zotero's own popup slider (0.5–3.0 by 0.1, "1.0×"), set
  // to the speed Read Aloud will start with: the one remembered across
  // documents, else the one Zotero itself last persisted, else 1.
  it('starts at the speed remembered across documents', async () => {
    const t = setup({ prefs: { [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: 1.5, voice: null }) } });
    expect(t.speedSlider()).toBe('1.5');
    expect(t.speedLabel()).toBe('1.5×');
  });

  it("falls back to Zotero's own persisted speed, then to 1", async () => {
    const t = setup({ prefs: { [READ_ALOUD_VOICES_PREF]: JSON.stringify({ en: { voice: 'x', speed: 2 } }) } });
    expect(t.speedSlider()).toBe('2');
    expect(t.speedLabel()).toBe('2.0×');
    expect(setup().speedLabel()).toBe('1.0×');
  });

  it('plays the sample at the speed on the slider', async () => {
    const t = setup();
    await t.rows.load();
    await t.dragSpeed('1.8');
    expect(t.speedLabel()).toBe('1.8×');
    await t.play(0).fire('click');
    expect(t.player.play.mock.calls[0][1]).toBe(1.8);
  });

  it('changes the speed of the sample being played', async () => {
    const t = setup();
    await t.rows.load();
    await t.play(0).fire('click');
    await t.dragSpeed('1.3');
    expect(t.player.setRate).toHaveBeenCalledWith(1.3);
  });

  it("keeps a stray value on Zotero's range", async () => {
    const t = setup();
    await t.dragSpeed('9');
    expect(t.speedSlider()).toBe('3');
    expect(t.speedLabel()).toBe('3.0×');
    await t.dragSpeed('nonsense');
    expect(t.speedLabel()).toBe('1.0×');
  });

  it('is synthesized at the natural pace whatever the speed: the cache is keyed without it', async () => {
    const t = setup();
    await t.rows.load();
    await t.dragSpeed('2');
    await t.play(0).fire('click');
    t.player.play.mock.calls[0][2](null);
    await t.dragSpeed('0.5');
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    expect(t.player.play.mock.calls[1][1]).toBe(0.5);
  });

  it('re-reads the remembered speed on refresh', async () => {
    const t = setup();
    await t.dragSpeed('2.5');
    setRemembered(t.prefs, { speed: 1.2, voice: null });
    t.rows.refresh();
    expect(t.speedSlider()).toBe('1.2');
    expect(t.speedLabel()).toBe('1.2×');
  });

  it('tolerates a pane without the slider', async () => {
    const els = new Map(
      (Object.values(VOICE_BROWSER_IDS) as string[]).filter((id) => id !== VOICE_BROWSER_IDS.speed && id !== VOICE_BROWSER_IDS.speedValue).map((id) => [id, new FakeElement()]),
    );
    const doc = { getElementById: (id: string) => els.get(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) };
    const t = setup();
    const rows = initVoiceBrowserRows(doc, t.deps);
    await rows.load();
    await els.get(VOICE_BROWSER_IDS.voices)!.children[0].children[0].fire('click');
    expect(t.player.play.mock.calls[0][1]).toBe(1);
  });
});

describe('the slider as the default speed', () => {
  // Releasing the slider — `change`; the popup persists on pointer-up too —
  // makes its value the speed Read Aloud starts with, everywhere at once
  // (read-aloud/default-speed.ts): the memory kept across documents, and
  // Zotero's own entry for every language it has seen.
  it('makes the released value the default: the memory and Zotero’s every language', async () => {
    const t = setup({
      prefs: {
        [READ_ALOUD_VOICES_PREF]: JSON.stringify({ en: { voice: 'x', speed: 1 }, zh: { speed: 1 } }),
        [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: 1, voice: { id: 'compatible::alloy', lang: 'mul' } }),
      },
    });
    await t.releaseSpeed('1.8');
    expect(t.speedLabel()).toBe('1.8×');
    expect(t.memory()).toEqual({ speed: 1.8, voice: { id: 'compatible::alloy', lang: 'mul' } });
    expect(t.zoteroVoices()).toEqual({ en: { voice: 'x', speed: 1.8 }, zh: { speed: 1.8 } });
  });

  it('writes nothing while the slider is still being dragged', async () => {
    const t = setup();
    await t.dragSpeed('1.8');
    expect(t.prefs.store[READ_ALOUD_MEMORY_PREF]).toBeUndefined();
    expect(t.zoteroVoices()).toBeUndefined();
  });

  it('changes the pace of a reader that is playing at once, and never persists through an idle one', async () => {
    const playing = { active: true, selectedVoiceID: 'v', setSpeed: vi.fn() };
    const idle = { active: false, selectedVoiceID: 'v', setSpeed: vi.fn() };
    const t = setup({ managers: [playing, idle] });
    await t.releaseSpeed('1.8');
    expect(playing.setSpeed).toHaveBeenCalledWith(1.8, true);
    expect(idle.setSpeed).toHaveBeenCalledWith(1.8, false);
    // The readers are looked up on release, not when the pane opened
    expect(t.deps.readAloudManagers).toHaveBeenCalledTimes(1);
  });

  it('reports a reader that throws and still stores the speed', async () => {
    const broken = {
      active: true,
      selectedVoiceID: 'v',
      setSpeed: vi.fn(() => {
        throw new Error('gone');
      }),
    };
    const t = setup({ managers: [broken] });
    await t.releaseSpeed('1.8');
    expect(t.deps.log).toHaveBeenCalledWith(expect.any(Error));
    expect(t.memory().speed).toBe(1.8);
  });

  it('commits a value the slider clamped, so a key press past the end stores the end', async () => {
    const t = setup();
    await t.releaseSpeed('9');
    expect(t.memory().speed).toBe(3);
    expect(t.speedLabel()).toBe('3.0×');
  });

  // Off, Zotero keeps a speed per document language, and the slider is
  // what it was in 1.7.1: the samples' pace
  it('drives the samples only while global speed is off', async () => {
    const playing = { active: true, selectedVoiceID: 'v', setSpeed: vi.fn() };
    const t = setup({ globalSpeed: false, managers: [playing] });
    await t.rows.load();
    await t.releaseSpeed('1.8');
    expect(t.speedLabel()).toBe('1.8×');
    await t.play(0).fire('click');
    expect(t.player.play.mock.calls[0][1]).toBe(1.8);
    expect(t.prefs.store[READ_ALOUD_MEMORY_PREF]).toBeUndefined();
    expect(t.zoteroVoices()).toBeUndefined();
    expect(playing.setSpeed).not.toHaveBeenCalled();
    // The switch is read on release, so flipping it applies at once
    expect(t.deps.globalSpeed).toHaveBeenCalled();
  });
});

describe('the slider follows the memory', () => {
  // The popup's slider and the shortcuts move the memory (memory-sync
  // learns them); the pane observes the pref and follows without a
  // reopen — and so does a sample that is playing.
  it('moves the slider and the playing sample when the memory changes elsewhere', async () => {
    const t = setup({ prefs: { [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: 1.8, voice: null }) } });
    await t.rows.load();
    await t.play(0).fire('click');
    setRemembered(t.prefs, { speed: 2.1, voice: null });
    expect(t.speedSlider()).toBe('2.1');
    expect(t.speedLabel()).toBe('2.1×');
    expect(t.player.setRate).toHaveBeenCalledWith(2.1);
  });

  it('takes its own write in stride', async () => {
    const t = setup();
    await t.releaseSpeed('1.8');
    expect(t.speedLabel()).toBe('1.8×');
    // The `input` tick and the `change` re-reading the slider set the rate;
    // the write coming back through the observer found the slider there already
    expect(t.player.setRate.mock.calls).toEqual([[1.8], [1.8]]);
  });

  it('stops following, and playing, when the pane is disposed', async () => {
    const t = setup();
    expect(t.watchers).toHaveLength(1);
    t.rows.dispose();
    expect(t.watchers).toHaveLength(0);
    expect(t.player.stop).toHaveBeenCalled();
    setRemembered(t.prefs, { speed: 2.1, voice: null });
    expect(t.speedLabel()).toBe('1.0×');
  });

  it('works without an observer to register', async () => {
    const t = setup();
    const rows = initVoiceBrowserRows(
      { getElementById: (id: string) => t.el(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) },
      { ...t.deps, watchMemory: undefined },
    );
    expect(() => rows.dispose()).not.toThrow();
  });
});

describe('the default voice', () => {
  // The voice Read Aloud starts with is the one remembered across documents
  // (read-aloud/read-aloud-memory.ts: `{ id, lang }`, the popup's last pick
  // under the key Zotero persists it by). The browser opens on its row,
  // paints it like a selected column entry, and names it in the status line.
  const remembered = (id: string, lang: string, speed: number | null = null) => ({
    [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed, voice: { id, lang } }),
  });
  const xiaoxiao = encodeVoiceId('azure', 'zh-CN-XiaoxiaoNeural');

  it('opens on the remembered voice’s provider and language, with its row highlighted', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    expect(t.selectedTier()).toBe('Azure (4)');
    expect(t.selectedLocale()).toBe('Chinese (1)');
    expect(t.highlighted()).toEqual(['晓晓']);
    expect(t.label(0).attrs.get('title')).toMatch(/default/i);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.8×');
  });

  it('finds one of Zotero’s own voices by its Zotero id', async () => {
    const t = setup({ prefs: remembered('zotero-premium-aria', 'en') });
    await t.rows.load();
    expect(t.selectedTier()).toBe('Zotero Premium (1)');
    expect(t.selectedLocale()).toBe('English (1)');
    expect(t.highlighted()).toEqual(['Aria']);
    expect(t.status()).toBe('Default voice: Zotero Premium | English | Aria | Global speed: 1.0×');
  });

  it('finds a voice chosen under Multilingual, and only that one', async () => {
    const t = setup({ prefs: remembered(encodeVoiceId('compatible', 'alloy'), 'mul') });
    await t.rows.load();
    expect(t.selectedTier()).toBe('OpenAI Compatible (1)');
    expect(t.selectedLocale()).toBe('Multilingual (1)');
    expect(t.highlighted()).toEqual(['alloy']);
    expect(t.label(0).attrs.get('title')).toMatch(/click to clear/i);
    // The other multilingual voices, under their own provider, are nobody's default
    await t.pickTier('Azure');
    expect(t.highlighted()).toEqual([]);
    expect(t.label(0).attrs.get('title')).toMatch(/make it the default/i);
  });

  // The removed multilingualEverywhere switch had multilingual voices chosen
  // under concrete languages; such a choice is still applied everywhere
  // (read-aloud-memory.ts isMultilingualVoiceId), so its row is the default
  it('finds a multilingual voice remembered under a concrete language', async () => {
    const t = setup({ prefs: remembered(encodeVoiceId('azure', 'en-US-AvaMultilingualNeural'), 'en') });
    await t.rows.load();
    expect(t.selectedLocale()).toBe('Multilingual (2)');
    expect(t.highlighted()).toEqual(['Ava Multilingual']);
  });

  // A single-language voice is the default only for documents in the
  // language it was chosen under; under another key it is nobody's default
  it('does not mark a single-language voice remembered under another language', async () => {
    const t = setup({ prefs: remembered(encodeVoiceId('local', 'af_bella'), 'zh') });
    await t.rows.load();
    await t.pickLocale('English');
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: local::af_bella (not listed now) | Global speed: 1.0×');
  });

  it('says so when the remembered voice is not listed, and opens as usual', async () => {
    const t = setup({ prefs: remembered(encodeVoiceId('azure', 'fr-FR-DeniseNeural'), 'fr', 1.2) });
    await t.rows.load();
    expect(t.selectedTier()).toBe('Azure (4)');
    expect(t.selectedLocale()).toBe('Multilingual (2)');
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: azure::fr-FR-DeniseNeural (not listed now) | Global speed: 1.2×');
  });

  it('reads as Zotero’s own choice when no voice is remembered', async () => {
    const t = setup({ prefs: { [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: 2, voice: null }) } });
    await t.rows.load();
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 2.0×');
  });

  it('keeps the highlight and the status line while browsing elsewhere and back', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    await t.pickTier('Zotero Standard');
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
    await t.pickTier('Azure');
    await t.pickLocale('Chinese');
    expect(t.highlighted()).toEqual(['晓晓']);
  });

  it('keeps the tier and language being browsed across a new listing', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    await t.pickTier('Zotero Standard');
    await t.pickLocale('German');
    await t.rows.load();
    expect(t.selectedTier()).toBe('Zotero Standard (3)');
    expect(t.selectedLocale()).toBe('German (1)');
  });

  it('shows the speed on the slider', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    await t.dragSpeed('2.5');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 2.5×');
  });

  // The popup's slider and the shortcuts move the memory; the slider
  // follows (the slider follows the memory, above) and so must the line
  it('follows the speed the memory takes elsewhere', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    setRemembered(t.prefs, { speed: 2.1, voice: { id: xiaoxiao, lang: 'zh' } });
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 2.1×');
  });

  // Off, Zotero keeps a speed per document language and the slider only
  // paces the samples — so its value is not the default speed
  it('names no default speed while global speed is off', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8), globalSpeed: false });
    await t.rows.load();
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓');
    await t.dragSpeed('2.5');
    expect(t.speedLabel()).toBe('2.5×');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓');
  });

  // Off, Zotero keeps a voice per document language and the remembered
  // voice is applied nowhere — the row stays highlighted as the last pick,
  // but the line names the speed alone
  it('names no default voice while one voice everywhere is off', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8), sameVoice: false });
    await t.rows.load();
    expect(t.status()).toBe('Global speed: 1.8×');
    expect(t.highlighted()).toEqual(['晓晓']);
    await t.dragSpeed('2.5');
    expect(t.status()).toBe('Global speed: 2.5×');
  });

  it('names no default at all while both switches are off, and still reports a listing that failed', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8), sameVoice: false, globalSpeed: false, zotero: new Error('not signed in') });
    await t.rows.load();
    expect(t.status()).toBe('No default voice or global speed: Zotero keeps both per language — not signed in');
  });

  // The warning is about the voice the line names; a line without one has nothing to warn about
  it('does not warn about a default that is not a favorite while one voice everywhere is off', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8), sameVoice: false, favoritesOnly: true });
    await t.rows.load();
    expect(t.status()).toBe('Global speed: 1.8×');
  });

  // Both switches are checkboxes of the same pane: the line follows them at once
  it('repaints the line as soon as either switch flips', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.8×');
    t.prefs.set(SAME_VOICE_PREF, false);
    expect(t.status()).toBe('Global speed: 1.8×');
    t.prefs.set(GLOBAL_SPEED_PREF, false);
    expect(t.status()).toBe('No default voice or global speed: Zotero keeps both per language');
    t.prefs.set(SAME_VOICE_PREF, true);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓');
    t.prefs.set(GLOBAL_SPEED_PREF, true);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.8×');
  });

  it('stops watching the switches when disposed', () => {
    const t = setup();
    expect(t.switchWatchers).toHaveLength(1);
    t.rows.dispose();
    expect(t.switchWatchers).toHaveLength(0);
  });

  it('reports a listing that failed beside the default', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh'), zotero: new Error('not signed in') });
    await t.rows.load();
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0× — not signed in');
    await t.dragSpeed('1.5');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.5× — not signed in');
  });

  // A settings restore may bring another memory; the rows and the status
  // follow it, the tier and language being browsed stay
  it('follows the memory on refresh without moving the selection', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    await t.pickLocale('English');
    setRemembered(t.prefs, { speed: 1.3, voice: { id: encodeVoiceId('azure', 'en-US-JennyNeural'), lang: 'en' } });
    t.rows.refresh();
    expect(t.selectedTier()).toBe('Azure (4)');
    expect(t.selectedLocale()).toBe('English (1)');
    expect(t.highlighted()).toEqual(['Jenny']);
    expect(t.status()).toBe('Default voice: Azure | English | Jenny | Global speed: 1.3×');
  });

  it('leaves the status line alone on refresh before the voices are listed', () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    t.rows.refresh();
    expect(t.status()).toBe('');
  });
});

describe('the highlight follows the memory', () => {
  const remembered = (id: string, lang: string, speed: number | null = null) => ({
    [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed, voice: { id, lang } }),
  });
  const xiaoxiao = encodeVoiceId('azure', 'zh-CN-XiaoxiaoNeural');
  const alloy = encodeVoiceId('compatible', 'alloy');
  const picked = (t: ReturnType<typeof setup>, voice: { id: string; lang: string } | null, speed: number | null = null) =>
    setRemembered(t.prefs, { speed, voice });

  // The popup of some tab picked another voice and memory-sync learned it.
  // The pane, open beside it, moves the highlight there and opens the
  // columns on it, the way the first listing opens on the default.
  it('moves the highlight and the columns to a voice picked elsewhere', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    picked(t, { id: alloy, lang: 'mul' }, 1.8);
    expect(t.selectedTier()).toBe('OpenAI Compatible (1)');
    expect(t.selectedLocale()).toBe('Multilingual (1)');
    expect(t.highlighted()).toEqual(['alloy']);
    expect(t.status()).toBe('Default voice: OpenAI Compatible | Multilingual | alloy | Global speed: 1.8×');
  });

  it('follows to one of Zotero’s own voices, in its tier', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    picked(t, { id: 'zotero-standard-ben', lang: 'de' });
    expect(t.selectedTier()).toBe('Zotero Standard (3)');
    expect(t.selectedLocale()).toBe('German (1)');
    expect(t.highlighted()).toEqual(['Ben']);
  });

  it('drops the highlight and stays put when the default is cleared', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    picked(t, null);
    expect(t.selectedLocale()).toBe('Chinese (1)');
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 1.0×');
  });

  it('stays put when the new default is not listed, and says so', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    picked(t, { id: 'azure::fr-FR-DeniseNeural', lang: 'fr' });
    expect(t.selectedLocale()).toBe('Chinese (1)');
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default voice: azure::fr-FR-DeniseNeural (not listed now) | Global speed: 1.0×');
  });

  it('leaves the columns where they are when only the speed moved', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh', 1.8) });
    await t.rows.load();
    await t.pickTier('Zotero Standard');
    picked(t, { id: xiaoxiao, lang: 'zh' }, 2.1);
    expect(t.selectedTier()).toBe('Zotero Standard (3)');
    expect(t.speedLabel()).toBe('2.1×');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 2.1×');
  });

  it('keeps a playing sample’s stop glyph across the move', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    await t.play(0).fire('click');
    // Starting a sample stops whatever played before; the move must not stop this one
    const stops = t.player.stop.mock.calls.length;
    picked(t, { id: alloy, lang: 'mul' });
    expect(t.player.stop.mock.calls.length).toBe(stops);
    await t.pickTier('Azure');
    await t.pickLocale('Chinese');
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it('takes a change made before the voices are listed into account once they are', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    picked(t, { id: alloy, lang: 'mul' });
    await t.rows.load();
    expect(t.selectedLocale()).toBe('Multilingual (1)');
    expect(t.highlighted()).toEqual(['alloy']);
  });
});

describe('a row click sets the default', () => {
  const remembered = (id: string, lang: string, speed: number | null = null) => ({
    [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed, voice: { id, lang } }),
  });
  const xiaoxiao = encodeVoiceId('azure', 'zh-CN-XiaoxiaoNeural');
  const alloy = encodeVoiceId('compatible', 'alloy');
  const bella = encodeVoiceId('local', 'af_bella');

  // The memory, Zotero's entry for the voice's language as its own pick
  // would write it (read-aloud/default-voice.ts), and the tabs that are
  // reading through memory-sync; the row is the default now, and says so
  it('makes the clicked voice the default without changing native entries or open tabs', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: xiaoxiao, lang: 'zh-CN' });
    // The tier is the provider's own (issue #110): what the player's memory per provider is keyed by
    expect(t.zoteroVoices()).toBeUndefined();
    expect(t.highlighted()).toEqual(['晓晓']);
    expect(t.label(0).attrs.get('title')).toMatch(/click to clear/i);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
  });

  it('files a multilingual voice under Multilingual, with no region', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('OpenAI Compatible');
    expect(t.labels()).toEqual(['alloy']);
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: alloy, lang: 'mul' });
    expect(t.zoteroVoices()).toBeUndefined();
  });

  it('files one of Zotero’s own voices under its tier', async () => {
    const t = setup();
    await t.rows.load();
    await t.pickTier('Zotero Premium');
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: 'zotero-premium-aria', lang: 'en-US' });
    expect(t.zoteroVoices()).toBeUndefined();
    expect(t.highlighted()).toEqual(['Aria']);
  });

  // Zotero's own entry survives: its speed, and the other tiers' voices —
  // an old entry's `local` key included, since nothing is migrated (issue
  // #110); the picked tier goes to the end, where Zotero's fallback looks first
  it('keeps the native entry untouched', async () => {
    const t = setup({
      prefs: { [READ_ALOUD_VOICES_PREF]: JSON.stringify({ en: { region: 'GB', voice: 'x', speed: 1.7, tierVoices: { local: 'k', standard: 's' } } }) },
    });
    await t.rows.load();
    await t.pickTier('Kokoro');
    await t.pickLocale('English');
    expect(t.labels()).toEqual(['af_bella']);
    await t.label(0).fire('click');
    expect(t.zoteroVoices().en).toEqual({ region: 'GB', voice: 'x', speed: 1.7, tierVoices: { local: 'k', standard: 's' } });
    expect(Object.keys(t.zoteroVoices().en.tierVoices)).toEqual(['local', 'standard']);
  });

  it('keeps the remembered speed without creating a native entry', async () => {
    const t = setup({ prefs: { [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: 1.8, voice: null }) } });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.label(0).fire('click');
    expect(t.memory().speed).toBe(1.8);
    expect(t.zoteroVoices()).toBeUndefined();
  });

  it('clears the default when its row is clicked again, leaving Zotero’s entry and the tabs alone', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    expect(t.highlighted()).toEqual(['晓晓']);
    await t.label(0).fire('click');
    expect(t.memory().voice).toBeNull();
    expect(t.zoteroVoices()).toBeUndefined();
    expect(t.highlighted()).toEqual([]);
    expect(t.label(0).attrs.get('title')).toMatch(/make it the default/i);
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 1.0×');
    expect(t.selectedLocale()).toBe('Chinese (1)');
  });

  it('keeps the columns on the clicked row, and moves the highlight from the old default', async () => {
    const t = setup({ prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    await t.pickTier('Zotero Standard');
    expect(t.labels()).toEqual(['Andrew', 'Ava']);
    await t.label(0).fire('click');
    expect(t.selectedTier()).toBe('Zotero Standard (3)');
    expect(t.selectedLocale()).toBe('English (2)');
    expect(t.highlighted()).toEqual(['Andrew']);
    await t.pickTier('Azure');
    await t.pickLocale('Chinese');
    expect(t.highlighted()).toEqual([]);
  });

  it('works without a memory observer, and without a way to reach the tabs', async () => {
    const t = setup();
    const rows = initVoiceBrowserRows(
      { getElementById: (id: string) => t.el(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) },
      { ...t.deps, watchMemory: undefined },
    );
    await rows.load();
    await t.pickLocale('Chinese');
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: xiaoxiao, lang: 'zh-CN' });
    expect(t.highlighted()).toEqual(['晓晓']);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
  });
});

describe('only a favorite can be the default while the switch is on', () => {
  const remembered = (id: string, lang: string) => ({ [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: null, voice: { id, lang } }) });
  const favorites = (...ids: string[]) => ({ [FAVORITES_PREF]: JSON.stringify(ids) });
  const xiaoxiao = encodeVoiceId('azure', 'zh-CN-XiaoxiaoNeural');
  const alloy = encodeVoiceId('compatible', 'alloy');
  const WARNING = ' — not a favorite, while only favorites are offered: Read Aloud cannot start with it';

  it('recognizes a tagged default and favorite on the surviving Settings row without rewriting either (#602)', async () => {
    const server = '@' + 'a'.repeat(24), pair = '@model/demo-tts/eve';
    const saved = 'compatible::' + server + '~' + pair;
    const t = setup({
      favoritesOnly: true, prefs: { ...remembered(saved, 'mul'), ...favorites(saved, xiaoxiao) },
      catalog: [{ provider: 'compatible', voices: [{ id: server + ':' + pair, label: 'demo-tts · eve', locale: 'mul' }] }],
    });
    await t.rows.load();
    expect.soft(t.rows.labelOf(saved)).toBe('demo-tts · eve');
    expect.soft(t.highlighted()).toEqual(['demo-tts · eve']);
    expect.soft(t.heart(0).textContent).toBe(GLYPHS.favorite);
    expect(readDefaultVoice(t.prefs)?.id).toBe(saved);
    expect(t.prefs.store[FAVORITES_PREF]).toBe(JSON.stringify([saved, xiaoxiao]));
    await t.heart(0).fire('click');
    expect(t.prefs.store[FAVORITES_PREF]).toBe(JSON.stringify([xiaoxiao]));
    expect(readDefaultVoice(t.prefs)).toBeNull();
    t.rows.dispose();
  });

  // The popup offers only the favorites then; another default would never be offered
  it('grays a row that is not a favorite, which does not react, and says why', async () => {
    const t = setup({ favoritesOnly: true, prefs: favorites(alloy) });
    await t.rows.load();
    await t.pickLocale('Chinese');
    expect(t.label(0).attrs.get('style')).toContain('opacity: 0.5');
    expect(t.label(0).attrs.get('title')).toMatch(/only a favorite/i);
    await t.label(0).fire('click');
    expect(t.memory().voice).toBeNull();
  });

  it('lets a favorite be picked', async () => {
    const t = setup({ favoritesOnly: true, prefs: favorites(xiaoxiao) });
    await t.rows.load();
    await t.pickLocale('Chinese');
    expect(t.label(0).attrs.get('style')).not.toContain('opacity');
    expect(t.label(0).attrs.get('title')).toMatch(/make it the default/i);
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: xiaoxiao, lang: 'zh-CN' });
  });

  it('lets a default that is no favorite be cleared, and warns about it meanwhile', async () => {
    const t = setup({ favoritesOnly: true, prefs: remembered(xiaoxiao, 'zh') });
    await t.rows.load();
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×' + WARNING);
    expect(t.label(0).attrs.get('title')).toMatch(/click to clear/i);
    await t.label(0).fire('click');
    expect(t.memory().voice).toBeNull();
    expect(t.status()).toBe('Default voice: Choose a default voice | Global speed: 1.0×');
  });

  it('clears the default when its heart is unmarked, and the status line says so', async () => {
    const t = setup({ favoritesOnly: true, prefs: { ...remembered(xiaoxiao, 'zh'), ...favorites(xiaoxiao, alloy) } });
    await t.rows.load();
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([alloy]);
    expect(t.memory().voice).toBeNull();
    expect(t.highlighted()).toEqual([]);
    expect(t.status()).toBe('Default cleared: 晓晓 is no longer a favorite, and only favorites are offered');
    // The row is grayed now like any other non-favorite
    expect(t.label(0).attrs.get('title')).toMatch(/only a favorite/i);
  });

  it('keeps the default when its heart is unmarked while the switch is off', async () => {
    const t = setup({ prefs: { ...remembered(xiaoxiao, 'zh'), ...favorites(xiaoxiao) } });
    await t.rows.load();
    await t.heart(0).fire('click');
    expect(t.memory().voice).toEqual({ id: xiaoxiao, lang: 'zh' });
    expect(t.highlighted()).toEqual(['晓晓']);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
  });

  it('warns when the switch goes on with a default that is no favorite, grays the rows, and stops once it is marked', async () => {
    const ava = encodeVoiceId('azure', 'en-US-AvaMultilingualNeural');
    const t = setup({ prefs: { ...remembered(xiaoxiao, 'zh'), ...favorites(ava) } });
    await t.rows.load();
    await t.pickLocale('Multilingual');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
    expect(t.label(1).attrs.get('title')).toMatch(/make it the default/i);
    t.prefs.set(FAVORITES_ONLY_PREF, true);
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×' + WARNING);
    // Ava is a favorite and can be picked; Brian is not and cannot
    expect(t.label(0).attrs.get('title')).toMatch(/make it the default/i);
    expect(t.label(1).attrs.get('title')).toMatch(/only a favorite/i);
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(t.status()).toBe('Default voice: Azure | Chinese | 晓晓 | Global speed: 1.0×');
    t.prefs.set(FAVORITES_ONLY_PREF, false);
    await t.pickLocale('Multilingual');
    expect(t.label(1).attrs.get('title')).toMatch(/make it the default/i);
  });

  it('stops watching the switch when disposed', () => {
    const t = setup();
    expect(t.favoritesOnlyWatchers).toHaveLength(1);
    t.rows.dispose();
    expect(t.favoritesOnlyWatchers).toHaveLength(0);
  });

  it('works without the switch deps at all', async () => {
    const t = setup({ prefs: favorites(alloy) });
    const rows = initVoiceBrowserRows(
      { getElementById: (id: string) => t.el(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) },
      { ...t.deps, favoritesOnly: undefined, watchFavoritesOnly: undefined },
    );
    await rows.load();
    await t.pickLocale('Chinese');
    await t.label(0).fire('click');
    expect(t.memory().voice).toEqual({ id: xiaoxiao, lang: 'zh-CN' });
    expect(() => rows.dispose()).not.toThrow();
  });
});

describe('marking a favorite while a tab is reading', () => {
  const favorites = (...ids: string[]) => ({ [FAVORITES_PREF]: JSON.stringify(ids) });
  const xiaoxiao = encodeVoiceId('azure', 'zh-CN-XiaoxiaoNeural');

  // Only favorites are offered, so the mark would add the voice to the
  // popup — which the reading tab lists only when Read Aloud reopens there
  it('is refused, and the user is told which tabs, while only favorites are offered', async () => {
    const t = setup({ favoritesOnly: true, readingTabs: ['Deep learning'] });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(t.prefs.store[FAVORITES_PREF]).toBeUndefined();
    expect(t.heart(0).textContent).toBe(GLYPHS.notFavorite);
    expect(t.deps.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
  });

  // Unmarking takes the voice out of the popup, and unmarking the last one
  // listed puts every voice back into it: both edit the list (issue #11)
  it('is refused for unmarking too, the heart left as it was', async () => {
    const t = setup({ favoritesOnly: true, readingTabs: ['Deep learning'], prefs: favorites(xiaoxiao) });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([xiaoxiao]);
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
    expect(t.deps.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
  });

  // Issue #160: Close and continue closes the listed players, and the mark follows
  it('goes through once the user closes the listed players, the heart marked', async () => {
    const reading = ['Deep learning'];
    const t = setup({ favoritesOnly: true, readingTabs: reading, askToClose: async () => true });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(t.deps.askToClose).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(reading).toEqual([]);
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([xiaoxiao]);
    expect(t.heart(0).textContent).toBe(GLYPHS.favorite);
    expect(t.deps.warn).not.toHaveBeenCalled();
  });

  it('is refused on Cancel, no player touched', async () => {
    const reading = ['Deep learning'];
    const t = setup({ favoritesOnly: true, readingTabs: reading, askToClose: async () => false });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(reading).toEqual(['Deep learning']);
    expect(t.prefs.store[FAVORITES_PREF]).toBeUndefined();
    expect(t.heart(0).textContent).toBe(GLYPHS.notFavorite);
    expect(t.deps.warn).not.toHaveBeenCalled();
  });

  it('goes through while the switch is off — the popup offers every voice regardless', async () => {
    const t = setup({ readingTabs: ['Deep learning'] });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([xiaoxiao]);
    expect(t.deps.warn).not.toHaveBeenCalled();
  });

  it('goes through while nothing is reading', async () => {
    const t = setup({ favoritesOnly: true });
    await t.rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([xiaoxiao]);
    expect(t.deps.warn).not.toHaveBeenCalled();
  });

  it('works without the guard deps at all', async () => {
    const t = setup({ favoritesOnly: true, readingTabs: ['Deep learning'] });
    const rows = initVoiceBrowserRows(
      { getElementById: (id: string) => t.el(id) ?? null, createElementNS: (_ns: string, tag: string) => new FakeElement(tag) },
      { ...t.deps, readingTabs: undefined, warn: undefined },
    );
    await rows.load();
    await t.pickLocale('Chinese');
    await t.heart(0).fire('click');
    expect(parseFavoriteVoices(t.prefs.store[FAVORITES_PREF])).toEqual([xiaoxiao]);
  });
});

describe('blobToDataURL', () => {
  it('encodes the bytes and the type', async () => {
    const url = await blobToDataURL(new Blob(['hi'], { type: 'audio/wav' }));
    expect(url).toBe(`data:audio/wav;base64,${Buffer.from('hi').toString('base64')}`);
  });

  it('falls back to audio/mpeg when the blob has no type', async () => {
    expect(await blobToDataURL(new Blob(['x']))).toMatch(/^data:audio\/mpeg;base64,/);
  });
});

describe('createSamplePlayer', () => {
  function fakeAudio() {
    const el = new FakeElement('audio') as FakeElement & {
      src?: string;
      playbackRate: number;
      defaultPlaybackRate: number;
      preservesPitch?: boolean;
      play: () => Promise<void>;
      pause: () => void;
      removeAttribute: (k: string) => void;
      /** What the element knows about its failure: its MediaError, or null */
      error: { code: number; message: string } | null;
    };
    el.error = null;
    el.play = vi.fn(async () => {});
    el.pause = vi.fn();
    el.removeAttribute = vi.fn();
    el.playbackRate = 1;
    el.defaultPlaybackRate = 1;
    // What a real element does: setting src runs the media element load
    // algorithm, whose step 7 sets playbackRate back to defaultPlaybackRate.
    // The first build set the rate before the source and played at 1×.
    let src: string | undefined;
    Object.defineProperty(el, 'src', {
      get: () => src,
      set: (value: string) => {
        src = value;
        el.playbackRate = el.defaultPlaybackRate;
      },
    });
    return el;
  }

  /** `prepare` gets every element before the player touches it: a test can make its play() fail. */
  function playerWithElements(prepare: (el: ReturnType<typeof fakeAudio>) => void = () => {}) {
    const created: ReturnType<typeof fakeAudio>[] = [];
    const player = createSamplePlayer(() => {
      const el = fakeAudio();
      prepare(el);
      created.push(el);
      return el as unknown as HTMLAudioElement;
    });
    return { created, player };
  }

  it.each([
    ['early', 3, 'NS_ERROR_DOM_MEDIA_DECODE_ERR', 2],
    ['late', 3, 'NS_ERROR_DOM_MEDIA_DECODE_ERR', 2],
    ['early', 4, 'NS_ERROR_DOM_MEDIA_METADATA_ERR', 2],
    ['late', 4, 'NS_ERROR_DOM_MEDIA_METADATA_ERR', 2],
    ['early', 3, 'OnMediaSinkAudioError', 1],
    ['late', 3, 'NS_ERROR_DOM_MEDIA_MEDIASINK_ERR', 1],
    ['late', 1, 'aborted', 1],
  ] as const)('after %s media error %i (%s), a second click totals %i requests', async (when, code, message, requests) => {
    const t = setup();
    const { created, player } = playerWithElements(el => {
      el.play = async () => {
        if (created.length === 1 && when === 'early') {
          el.error = { code, message };
          await el.fire('error');
          throw new DOMException('Could not start playback', 'NotSupportedError');
        }
      };
    });
    t.player.play.mockImplementation(player.play);
    t.player.stop.mockImplementation(player.stop);
    await t.rows.load();
    await t.play(0).fire('click');
    await new Promise(resolve => setTimeout(resolve, 0));
    if (when === 'late') {
      created[0].error = { code, message };
      await created[0].fire('error');
    }
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.status()).toContain('Sample failed');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(requests);
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
  });

  it.each([
    [new Error('Cannot decode sample'), 1],
    [new DOMException('Access denied', 'NotAllowedError'), 1],
    [new DOMException('Interrupted', 'AbortError'), 1],
    [new DOMException('Unsupported resource', 'NotSupportedError'), 2],
    [new DOMException('Invalid data', 'EncodingError'), 2],
  ] as const)('when the element rejects with %s and no MediaError, two clicks total %i requests', async (error, requests) => {
    const t = setup();
    const { player } = playerWithElements(el => {
      el.play = async () => { throw error; };
    });
    t.player.play.mockImplementation(player.play);
    t.player.stop.mockImplementation(player.stop);
    await t.rows.load();
    await t.play(0).fire('click');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(t.status()).toContain(error.message);
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
    await t.play(0).fire('click');
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(requests);
  });

  it('reuses healthy audio when stopping the element interrupts its start', async () => {
    const t = setup();
    let rejectStart!: (error: DOMException) => void;
    const { player } = playerWithElements(el => {
      el.play = () => new Promise<void>((_, reject) => { rejectStart = reject; });
      el.pause = () => rejectStart(new DOMException('Interrupted by pause', 'AbortError'));
    });
    t.player.play.mockImplementation(player.play);
    t.player.stop.mockImplementation(player.stop);
    await t.rows.load();
    await t.play(0).fire('click');
    await new Promise(resolve => setTimeout(resolve, 0));
    await t.play(0).fire('click');
    expect(t.play(0).textContent).toBe(GLYPHS.play);
    expect(t.status()).not.toContain('Sample failed');
    await t.play(0).fire('click');
    expect(t.player.play.mock.calls[1][0]).toBe(t.player.play.mock.calls[0][0]);
    expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(1);
  });

  it('plays at the Read Aloud volume, a fraction of the element’s full level, capped at 1 (issue #62)', async () => {
    let level = 60;
    const created: ReturnType<typeof fakeAudio>[] = [];
    const player = createSamplePlayer(() => {
      const el = fakeAudio();
      created.push(el);
      return el as unknown as HTMLAudioElement;
    }, () => level);
    await player.play(new Blob(['x']), 1, () => {});
    expect((created[0] as any).volume).toBe(0.6);
    level = 150;
    await player.play(new Blob(['x']), 1, () => {});
    expect((created[1] as any).volume).toBe(1);
    level = NaN;
    await player.play(new Blob(['x']), 1, () => {});
    expect((created[2] as any).volume).toBeUndefined();
  });

  it('leaves the element’s own level when no volume is wired', async () => {
    const { created, player } = playerWithElements();
    await player.play(new Blob(['x']), 1, () => {});
    expect((created[0] as any).volume).toBeUndefined();
  });

  it('plays the blob through a fresh element and reports the end once, with no error', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x'], { type: 'audio/wav' }), 1, onDone);
    expect(created[0].src).toMatch(/^data:audio\/wav/);
    expect(created[0].play).toHaveBeenCalledOnce();
    await created[0].fire('ended');
    await created[0].fire('ended');
    expect(onDone).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledWith(null);
  });

  // play() settles when playback starts; a failure after that — an output
  // device the element cannot open, a stream it cannot finish decoding —
  // is the error event and rejects nothing (issue #48). The element keeps
  // the reason in its MediaError: the code, and Gecko's own message.
  it('reports an error raised after playback started, in the MediaError’s words', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x']), 1, onDone);
    created[0].error = { code: 3, message: 'OnMediaSinkAudioError' };
    await created[0].fire('error');
    expect(onDone).toHaveBeenCalledOnce();
    const error = onDone.mock.calls[0][0];
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('decoding or output failed (OnMediaSinkAudioError)');
  });

  it.each([
    [1, 'playback aborted (x)'],
    [2, 'a network error (x)'],
    [4, 'format not supported (x)'],
    [9, 'media error 9 (x)'],
  ])('names MediaError code %i in plain words, the engine’s message kept', async (code, words) => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x']), 1, onDone);
    created[0].error = { code, message: 'x' };
    await created[0].fire('error');
    expect(onDone.mock.calls[0][0].message).toBe(words);
  });

  it('reports an error event the element holds no MediaError for as unknown', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x']), 1, onDone);
    await created[0].fire('error');
    expect(onDone.mock.calls[0][0].message).toBe('unknown error');
  });

  // Measured: error at 11 ms, pause and ended at 16 ms — the failure ends
  // the element too, and a stop follows from the caller
  it('the ended and the stop that follow an error are not a second call', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x']), 1, onDone);
    created[0].error = { code: 3, message: 'OnMediaSinkAudioError' };
    await created[0].fire('error');
    await created[0].fire('ended');
    player.stop();
    expect(onDone).toHaveBeenCalledOnce();
  });

  // Before play() has settled, the element's error rejects play() itself
  // (NotSupportedError while the source is still being selected), and the
  // caller's catch has it: the callback must not report it a second time,
  // then or at the next stop
  it('leaves an error raised before play() settled to play()’s rejection, and never calls back for it', async () => {
    const { player } = playerWithElements((el) => {
      el.play = vi.fn(async () => {
        el.error = { code: 4, message: 'NS_ERROR_DOM_MEDIA_METADATA_ERR' };
        await el.fire('error');
        throw new Error('The media resource was not suitable.');
      });
    });
    const onDone = vi.fn();
    await expect(player.play(new Blob(['x']), 1, onDone)).rejects.toThrow('not suitable');
    expect(onDone).not.toHaveBeenCalled();
    player.stop();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ignores a late event of an element a newer sample has replaced', async () => {
    const { created, player } = playerWithElements();
    const first = vi.fn();
    const second = vi.fn();
    await player.play(new Blob(['x']), 1, first);
    await player.play(new Blob(['y']), 1, second);
    created[0].error = { code: 3, message: 'OnMediaSinkAudioError' };
    await created[0].fire('error');
    await created[0].fire('ended');
    expect(first).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledWith(null);
    expect(second).not.toHaveBeenCalled();
  });

  // Read Aloud time-stretches its audio with the pitch kept (the reader's
  // stretchAudioBuffer); the element's playbackRate with preservesPitch is
  // the same operation, so a sample sounds as reading at that speed will.
  it('plays at the given rate with the pitch preserved, the rate surviving the load of the source', async () => {
    const { created, player } = playerWithElements();
    await player.play(new Blob(['x']), 1.5, vi.fn());
    expect(created[0].playbackRate).toBe(1.5);
    // The default too, so a reload of the element would come back at the same rate
    expect(created[0].defaultPlaybackRate).toBe(1.5);
    expect(created[0].preservesPitch).toBe(true);
  });

  it('setRate changes the element that is playing, and nothing once stopped', async () => {
    const { created, player } = playerWithElements();
    await player.play(new Blob(['x']), 1, vi.fn());
    player.setRate(2);
    expect(created[0].playbackRate).toBe(2);
    player.stop();
    player.setRate(3);
    expect(created[0].playbackRate).toBe(2);
  });

  it('stop() silences the element and reports the end, with no error', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    await player.play(new Blob(['x']), 1, onDone);
    player.stop();
    expect(created[0].pause).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledWith(null);
    player.stop();
    expect(onDone).toHaveBeenCalledOnce();
  });

  // A stop while the blob is still being read — a click on another voice in
  // the milliseconds after a cached sample's start (issue #61) — must leave
  // the abandoned element silent: no source, no play(). The busy guard that
  // dropped such clicks was, by accident, what kept this unreachable.
  it('a stop during the blob read leaves the element silent', async () => {
    const { created, player } = playerWithElements();
    const onDone = vi.fn();
    const starting = player.play(new Blob(['x']), 1.5, onDone);
    player.stop();
    await starting;
    expect(created[0].src).toBeUndefined();
    expect(created[0].play).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(null);
    // The next sample is unaffected
    const second = vi.fn();
    await player.play(new Blob(['y']), 1, second);
    expect(created[1].play).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });

  it('a second play stops the first', async () => {
    const { created, player } = playerWithElements();
    const first = vi.fn();
    const second = vi.fn();
    await player.play(new Blob(['x']), 1, first);
    await player.play(new Blob(['y']), 1, second);
    expect(created[0].pause).toHaveBeenCalled();
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });
});

// The pane's refusal of *Offer only favorite voices* over a default that is
// not a favorite names the voice as the browser does (ui/guarded-reading-switches.ts,
// issue #35); a voice not listed now is named by its id there, as the status line names it
describe('labelOf', () => {
  it('names a listed voice by its label, the plugin’s and Zotero’s own alike, and nothing for one not listed', async () => {
    const t = setup();
    expect(t.rows.labelOf('local::af_bella')).toBeNull();
    await t.rows.load();
    expect(t.rows.labelOf('local::af_bella')).toBe('af_bella');
    expect(t.rows.labelOf('zotero-standard-ava')).toBe('Ava');
    expect(t.rows.labelOf('local::gone')).toBeNull();
  });
});

// The line the pane paints and the line diagnostics.defaultVoice() reports
// are one function (issue #32): the default voice and the speed, the
// not-a-favorite warning, and what failed to list — or, with nothing
// listed, why.
describe('statusLine', () => {
  const voices = browserVoices(CATALOG, ZOTERO_VOICES);
  const tiers = groupVoicesByTier(voices, namesInEnglish, listedColumns(CATALOG));
  const bella = encodeVoiceId('local', 'af_bella');
  const choice = { id: bella, lang: 'en' };
  const home = defaultVoiceRows(voices, choice)[0];
  const line = (over: Partial<StatusInput> = {}) =>
    statusLine({ voices, problems: [], choice, home, tiers, speed: 1.7, sameVoice: true, favoritesOnly: false, favorites: [], ...over });

  it('names the default voice by its provider’s entry, and the speed', () => {
    expect(line()).toBe('Default voice: Kokoro | English | af_bella | Global speed: 1.7×');
  });

  it('warns when the default is not a favorite while only favorites are offered', () => {
    expect(line({ favoritesOnly: true })).toBe(
      'Default voice: Kokoro | English | af_bella | Global speed: 1.7× — not a favorite, while only favorites are offered: Read Aloud cannot start with it',
    );
    expect(line({ favoritesOnly: true, favorites: [bella] })).toBe('Default voice: Kokoro | English | af_bella | Global speed: 1.7×');
    // With "one voice everywhere" off the line names no voice, so there is nothing to warn about
    expect(line({ favoritesOnly: true, sameVoice: false })).toBe('Global speed: 1.7×');
  });

  it('appends what failed to list, after the warning', () => {
    expect(line({ problems: ['the plugin’s voices: boom'] })).toBe(
      'Default voice: Kokoro | English | af_bella | Global speed: 1.7× — the plugin’s voices: boom',
    );
    expect(line({ favoritesOnly: true, problems: ['a', 'b'] })).toMatch(/cannot start with it — a; b$/);
  });

  it('says why when nothing is listed', () => {
    expect(line({ voices: [], home: null, problems: ['a', 'b'] })).toBe('Listing voices failed: a; b');
    expect(line({ voices: [], home: null })).toBe('No voices. Enable a provider above.');
    // No column at all: every provider and both of Zotero's tiers are off (issue #111)
    expect(line({ voices: [], home: null, tiers: [] })).toBe('No provider is on: enable one above.');
  });
});

// The pane's own listing, for the diagnostic to share: both catalogs, each
// failing on its own, the failure worded as the status line words it.
describe('listBrowserVoices', () => {
  it('lists both catalogs into one flat list, each plugin voice under its provider’s tier', async () => {
    const { voices, problems, columns } = await listBrowserVoices({ listCatalog: async () => CATALOG, listZoteroVoices: async () => ZOTERO_VOICES });
    expect(voices).toHaveLength(CATALOG.reduce((n, e) => n + e.voices.length, 0) + ZOTERO_VOICES.length);
    expect(voices.map((v) => v.tier)).toEqual(['azure', 'azure', 'azure', 'azure', 'compatible', 'kokoro', 'premium', 'standard', 'standard', 'standard']);
    expect(problems).toEqual([]);
    // Without the pane's columns: the providers that listed, named as their entries are, and Zotero's two
    expect(columns).toEqual([
      { tier: 'azure', label: 'Azure' },
      { tier: 'compatible', label: 'OpenAI Compatible' },
      { tier: 'kokoro', label: 'Kokoro' },
      { tier: 'standard', label: 'Zotero Standard' },
      { tier: 'premium', label: 'Zotero Premium' },
    ]);
  });

  it('leaves out a Zotero tier the pane’s columns leave out: a switched-off tier is hidden, not re-added (issue #111)', async () => {
    const hidden = new Set(['standard']);
    const { columns, voices } = await listBrowserVoices({
      listCatalog: async () => CATALOG,
      listZoteroVoices: async () => ZOTERO_VOICES.filter((voice) => !hidden.has(voice.tier)),
      tierColumns: () => PANE_COLUMNS.filter((column) => !hidden.has(column.tier)),
    });
    expect(columns.map((column) => column.tier)).not.toContain('standard');
    expect(columns.map((column) => column.tier)).toContain('premium');
    expect(voices.map((voice) => voice.tier)).not.toContain('standard');
    // Both off: no Zotero column at all, so the status line can say no provider is on
    const none = await listBrowserVoices({
      listCatalog: async () => [],
      listZoteroVoices: async () => [],
      tierColumns: () => [],
    });
    expect(none.columns).toEqual([]);
    expect(none.voices).toEqual([]);
  });

  it('takes the pane’s columns, and adds a provider that listed although the pane does not name it', async () => {
    const { columns } = await listBrowserVoices({
      listCatalog: async () => CATALOG,
      tierColumns: () => PANE_COLUMNS.filter((c) => c.tier !== 'kokoro'),
    });
    expect(columns.map((c) => c.tier)).toEqual(['compatible', 'azure', 'fish', 'system', 'standard', 'premium', 'kokoro']);
  });

  it('reports each catalog’s failure in the status line’s words, keeping the other', async () => {
    const plugin = await listBrowserVoices({
      listCatalog: async () => {
        throw new Error('boom');
      },
      listZoteroVoices: async () => ZOTERO_VOICES,
    });
    expect(plugin.voices.every((v) => v.provider === null)).toBe(true);
    expect(plugin.problems).toEqual(['the plugin’s voices: boom']);
    const zotero = await listBrowserVoices({
      listCatalog: async () => CATALOG,
      listZoteroVoices: async () => {
        throw new Error('Zotero cannot list its voices: offline');
      },
    });
    expect(zotero.voices.every((v) => v.provider !== null)).toBe(true);
    expect(zotero.problems).toEqual(['Zotero cannot list its voices: offline']);
  });

  it('works without Zotero to ask', async () => {
    const { voices, problems } = await listBrowserVoices({ listCatalog: async () => CATALOG });
    expect(voices.every((v) => v.provider !== null)).toBe(true);
    expect(problems).toEqual([]);
  });
});

// The columns open on the default in view (issue #33): each scrolled just
// enough — an entry already inside its column's viewport leaves the column
// where it is, one outside is centered — and only the column, so the pane
// around it does not jump.
describe('scrollTopToReveal', () => {
  const view = { scrollTop: 100, clientHeight: 100 };

  it('leaves the scroll alone when the entry is in view', () => {
    expect(scrollTopToReveal(view, { offsetTop: 100, offsetHeight: 25 })).toBe(100);
    expect(scrollTopToReveal(view, { offsetTop: 175, offsetHeight: 25 })).toBe(100);
  });

  it('centers an entry below the viewport', () => {
    expect(scrollTopToReveal(view, { offsetTop: 500, offsetHeight: 25 })).toBe(462.5);
  });

  it('centers an entry above the viewport, no further up than the top', () => {
    expect(scrollTopToReveal(view, { offsetTop: 50, offsetHeight: 25 })).toBe(12.5);
    expect(scrollTopToReveal(view, { offsetTop: 0, offsetHeight: 25 })).toBe(0);
  });

  // A column that is not displayed measures everything as 0
  it('does nothing for a column that is not laid out', () => {
    expect(scrollTopToReveal({ scrollTop: 0, clientHeight: 0 }, { offsetTop: 0, offsetHeight: 0 })).toBe(0);
  });
});

describe('the columns open on the default in view', () => {
  // Twelve languages of one voice each, and twelve voices under two of
  // them: more than the four rows a column shows
  const LANGUAGES = ['aa', 'ab', 'ae', 'af', 'ak', 'am', 'an', 'ar', 'as', 'av', 'ay', 'az'];
  const eleven = (code: string) => Array.from({ length: 11 }, (_, i) => `${code}_${String(i + 1).padStart(2, '0')}`).map((id) => ({ id, label: id, locale: code }));
  const wide: CatalogEntry[] = [
    {
      provider: 'local',
      name: 'Kokoro',
      voices: [...LANGUAGES.map((code) => ({ id: `v_${code}`, label: `v_${code}`, locale: code })), ...eleven('as'), ...eleven('av')],
    },
  ];
  // Named by their codes, so the column's order is the codes'
  const codes = (locales: readonly string[]) => new Map(locales.map((locale) => [locale, locale]));
  const remembered = (id: string, lang: string) => ({ [READ_ALOUD_MEMORY_PREF]: JSON.stringify({ speed: null, voice: { id, lang } }) });
  // 'as' is the ninth language (index 8); its voices sort as_01 … as_11 then v_as, so as_10 is the tenth row (index 9)
  const deep = encodeVoiceId('local', 'as_10');
  const centered = (index: number) => index * ROW + ROW / 2 - (4 * ROW) / 2;

  it('scrolls both columns to the selection when it is out of view, centered', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(deep, 'as') });
    await t.rows.load();
    expect(t.selectedLocale()).toBe('as (12)');
    expect(t.highlighted()).toEqual(['as_10']);
    expect(t.el(VOICE_BROWSER_IDS.locales).scrollTop).toBe(centered(8));
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(centered(9));
  });

  it('leaves a column alone when the selection is in view already', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(deep, 'as') });
    await t.rows.load();
    const before = t.el(VOICE_BROWSER_IDS.voices).scrollTop;
    // A row inside the viewport clicked: the default moves there, and the list does not move under the pointer
    await t.label(10).fire('click');
    expect(t.highlighted()).toEqual(['as_11']);
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(before);
    expect(t.el(VOICE_BROWSER_IDS.locales).scrollTop).toBe(centered(8));
  });

  it('does not move the language column on a language click', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(deep, 'as') });
    await t.rows.load();
    const locales = t.el(VOICE_BROWSER_IDS.locales);
    // The user scrolled back to the top and clicks an entry there
    locales.scrollTop = 0;
    await t.pickLocale('aa');
    expect(t.selectedLocale()).toBe('aa (1)');
    expect(locales.scrollTop).toBe(0);
  });

  // The voice column on a tier or language click is a new list, and nothing
  // is under the pointer there: it opens at its top, or on the default row
  it('opens the voice list at its top for a language without the default, wherever the last list was scrolled', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(deep, 'as') });
    await t.rows.load();
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(centered(9));
    await t.pickLocale('av');
    expect(t.selectedLocale()).toBe('av (12)');
    expect(t.highlighted()).toEqual([]);
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(0);
  });

  it('opens the voice list on the default row when a language click returns to its language', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(deep, 'as') });
    await t.rows.load();
    await t.pickLocale('av');
    await t.pickLocale('as');
    expect(t.highlighted()).toEqual(['as_10']);
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(centered(9));
    // The language column stayed where it was: its entry was in view
    expect(t.el(VOICE_BROWSER_IDS.locales).scrollTop).toBe(centered(8));
  });

  it('opens the voice list at its top when the default row is within the first rows', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(encodeVoiceId('local', 'as_02'), 'as') });
    await t.rows.load();
    await t.pickLocale('av');
    await t.pickLocale('as');
    expect(t.highlighted()).toEqual(['as_02']);
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(0);
  });

  it('scrolls to a default picked elsewhere that is off screen', async () => {
    const t = setup({ catalog: wide, zotero: [], languageNames: codes, prefs: remembered(encodeVoiceId('local', 'as_01'), 'as') });
    await t.rows.load();
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(0);
    setRemembered(t.prefs, { speed: null, voice: { id: deep, lang: 'as' } });
    expect(t.highlighted()).toEqual(['as_10']);
    expect(t.el(VOICE_BROWSER_IDS.voices).scrollTop).toBe(centered(9));
  });
});

describe('voice browser settings changes', () => {
  it('shows the actual global speed after sample-only changes (#365)', async () => {
    const t = setup({ globalSpeed: false, prefs: { [SPEED_PERCENT_PREF]: 125 } });
    await t.rows.load();
    await t.releaseSpeed('2.5');
    t.prefs.set(GLOBAL_SPEED_PREF, true);
    expect(t.speedSlider()).toBe('1.25');
    expect(t.status()).toContain('1.25×');
    expect(t.player.setRate).toHaveBeenLastCalledWith(1.25);
  });

  it('names a failed listing and keeps the other provider usable (#336)', async () => {
    const failed: CatalogEntry = { provider: 'azure', failure: { reason: 'key', detail: 'rejected' }, voices: [] };
    const t = setup({ catalog: [failed], zotero: [] });
    await t.rows.load();
    expect(t.status()).toContain('Azure');
    expect(t.status()).toMatch(/key/i);
    t.deps.listCatalog.mockResolvedValueOnce([failed, CATALOG[2]]);
    await t.rows.load();
    expect(t.status()).toContain('Azure');
    expect(t.labels()).toEqual(['af_bella']);
  });

  it('ignores obsolete rows while reloading a changed catalog (#362)', async () => {
    const t = setup();
    await t.rows.load();
    const play = t.play(0), label = t.label(0), heart = t.heart(0);
    let release!: (rows: CatalogEntry[]) => void;
    t.deps.listCatalog.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const refresh = t.rows.load();
    await play.fire('click');
    await label.fire('click');
    await heart.fire('click');
    release([]);
    await refresh;
    expect(t.deps.synthesizeSample).not.toHaveBeenCalled();
    expect(t.memory().voice).toBeNull();
    expect(t.prefs.get(FAVORITES_PREF)).toBeUndefined();
  });

  it('preserves another heart edit made during the reading question (#402)', async () => {
    const first = encodeVoiceId('azure', CATALOG[0].voices[1].id);
    const t = setup({ favoritesOnly: true, prefs: { [FAVORITES_PREF]: JSON.stringify([first, 'b', 'c']) },
      readingTabs: ['Book'], askToClose: async () => {
        t.prefs.set(FAVORITES_PREF, JSON.stringify([first, 'b']));
        return true;
      } });
    await t.rows.load();
    await t.heart(0).fire('click');
    expect(t.prefs.get(FAVORITES_PREF)).toBe('["b"]');
  });
});

it('keeps the locale of a shared Zotero ID when choosing a Global default voice (#395)', async () => {
  const t = setup({ catalog: [], zotero: ['en-US', 'en-GB'].map(locale => ({ locale, label: 'Shared', id: 'same', tier: 'standard' })) });
  await t.rows.load();
  await t.pickLocale('English (United Kingdom)');
  await t.label(0).fire('click');
  expect(t.memory().voice).toEqual({ id: 'same', lang: 'en-GB' });
  await t.pickLocale('English (United States)');
  expect(t.highlighted()).toEqual([]);
  await t.label(0).fire('click');
  expect(t.memory().voice).toEqual({ id: 'same', lang: 'en-US' });
});

it('does not re-mark a voice already unmarked while awaiting confirmation (#402)', async () => {
  const first = encodeVoiceId('azure', CATALOG[0].voices[1].id);
  const t = setup({ favoritesOnly: true, prefs: { [FAVORITES_PREF]: JSON.stringify([first, 'b']) },
    readingTabs: ['Book'], askToClose: async () => {
      t.prefs.set(FAVORITES_PREF, '["b"]');
      return true;
    } });
  await t.rows.load();
  await t.heart(0).fire('click');
  expect(t.prefs.get(FAVORITES_PREF)).toBe('["b"]');
});

it('a pending preview does not start after its Provider is disabled (#362)', async () => {
  const columns = [...PANE_COLUMNS];
  const t = setup({ tierColumns: columns });
  await t.rows.load();
  let release!: (audio: Blob) => void;
  t.deps.synthesizeSample.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await t.play(0).fire('click');
  columns.splice(columns.findIndex(column => column.tier === 'azure'), 1);
  t.deps.listCatalog.mockResolvedValueOnce([]);
  await t.rows.load();
  release(new Blob(['late']));
  await new Promise(resolve => setImmediate(resolve));
  expect(t.player.play).not.toHaveBeenCalled();
});

it('drops a favorite action if its row is replaced during the Reading guard (#460)', async () => {
  const t = setup({
    favoritesOnly: true, readingTabs: ['Book'],
    askToClose: async () => { t.deps.listCatalog.mockResolvedValueOnce([]); await t.rows.load(); return true; },
  });
  await t.rows.load();
  await t.heart(0).fire('click');
  expect(t.prefs.get(FAVORITES_PREF)).toBeUndefined();
});

it('discards a listing invalidated before its coalesced reload starts (#460)', async () => {
  const t = setup({ zotero: [] });
  let finish!: (entries: CatalogEntry[]) => void;
  t.deps.listCatalog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const loading = t.rows.load();
  t.rows.invalidate();
  finish(CATALOG);
  await loading;
  expect(t.labels()).toEqual([]);
  await t.rows.load();
  expect(t.labels()).toContain('Ava Multilingual');
});

describe('a preview across a Model edit (#461)', () => {
  it.each(['arrive', 'fail', 'unchanged'])('same Fish Audio speaker after reload: %s', async outcome => {
    let model = 's2.1-pro-free';
    const t = setup({
      catalog: [{ provider: 'fish', voices: [{ id: 'mul/default', label: 'Default', locale: 'mul' }] }],
      zotero: [], sampleSetup: () => model,
    });
    const changed = outcome !== 'unchanged';
    let finish!: () => void;
    t.deps.synthesizeSample.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => outcome === 'fail' ? reject(Error('obsolete')) : resolve(new Blob(['old']));
    }));
    await t.rows.load();
    await t.play(0).fire('click');
    if (changed) model = 's3-pro-free';
    await t.rows.load();
    const waiting = t.play(0).textContent;
    finish();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(waiting).toBe(changed ? GLYPHS.play : GLYPHS.loading);
    expect(t.player.play).toHaveBeenCalledTimes(changed ? 0 : 1);
    expect(t.status()).not.toContain('obsolete');
    if (changed) {
      await t.play(0).fire('click');
      expect(t.deps.synthesizeSample).toHaveBeenCalledTimes(2);
    }
    expect(t.play(0).textContent).toBe(GLYPHS.stop);
    const stops = t.player.stop.mock.calls.length;
    await t.rows.load();
    expect(t.player.stop).toHaveBeenCalledTimes(stops);
    model = 'drama-3';
    await t.rows.load();
    expect(t.player.stop).toHaveBeenCalledTimes(stops + 1);
    expect(t.play(0).textContent).toBe(GLYPHS.play);
  });
});

it('keeps a playing sample at its chosen speed on local and external default picks (#627)', async () => {
  const t = setup({ globalSpeed: false, prefs: { [SPEED_PERCENT_PREF]: 125 } });
  await t.rows.load();
  await t.play(0).fire('click');
  await t.releaseSpeed('2.5');
  t.player.setRate.mockClear();
  await t.label(0).fire('click');
  expect(t.highlighted()).toEqual([t.labels()[0]]);
  expect(t.speedLabel()).toBe('2.5×');
  writeDefaultVoice(t.prefs, { id: 'compatible::alloy', lang: 'mul' });
  expect(t.highlighted()).toEqual(['alloy']);
  expect(t.speedSlider()).toBe('2.5');
  expect(t.player.setRate).not.toHaveBeenCalled();
  expect(t.memory().speed).toBe(1.25);
  t.prefs.set(GLOBAL_SPEED_PREF, true);
  expect(t.player.setRate).toHaveBeenCalledExactlyOnceWith(1.25);
  expect(t.speedLabel()).toBe('1.25×');
});
