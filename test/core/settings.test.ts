import { describe, expect, it, vi } from 'vitest';
import {
  audioSetup,
  DEFAULTS,
  enabledProviders,
  hiddenZoteroTiers,
  loadSettings,
  MAX_PAUSE_MS,
  migrateLegacyProviderPref,
  migrateSyncPositionsDefault,
  migrateWebDAVFolderSwitch,
  migrateFishFreeOnly,
  FISH_FREE_ONLY_PREF,
  PREF_PREFIX,
  prefetchOf,
  PROVIDER_IDS,
  saveSettings,
  SYNC_POSITIONS_MIGRATED_PREF,
  WEBDAV_FOLDER_MIGRATED_PREF,
  webdavSwitchOn,
  type PrefsBackend,
} from '../../src/core/settings';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown>; clear: ReturnType<typeof vi.fn> } {
  const store = { ...initial };
  return {
    store,
    get: (k) => store[k],
    set: (k, v) => {
      store[k] = v;
    },
    clear: vi.fn((k: string) => {
      delete store[k];
    }),
  };
}

describe('loadSettings', () => {
  it('offers only official Fish voices when no source preferences are saved', () => {
    expect(loadSettings(fakePrefs()).fish).toMatchObject({ includeOfficial: true, includeOwn: false, includeManual: false });
  });

  it('round-trips independent Fish source switches without erasing manual model IDs', () => {
    const prefs = fakePrefs({
      [PREF_PREFIX + 'fish.includeOfficial']: false,
      [PREF_PREFIX + 'fish.includeOwn']: true,
      [PREF_PREFIX + 'fish.includeManual']: false,
      [PREF_PREFIX + 'fish.voices']: 'a'.repeat(32),
    });
    const settings = loadSettings(prefs);
    expect(settings.fish).toMatchObject({ includeOfficial: false, includeOwn: true, includeManual: false, voices: 'a'.repeat(32) });
    const restored = fakePrefs();
    saveSettings(restored, settings);
    expect(loadSettings(restored).fish).toEqual(settings.fish);
  });

  it('returns the defaults when nothing is stored', () => {
    expect(loadSettings(fakePrefs())).toEqual(DEFAULTS);
  });

  // The plugin has exactly one way of working: it drives Zotero's built-in
  // Read Aloud player. The earlier "mode" switch (hijack vs. a standalone
  // player) was removed once the hijack was confirmed live in a real Zotero,
  // and a leftover pref from that era must be ignored, not surfaced.
  it('has no mode field, and ignores a stale mode pref from an older build', () => {
    const prefs = fakePrefs({ 'extensions.zotero.zotero-tts.mode': 'standalone' });
    const s = loadSettings(prefs);
    expect('mode' in s).toBe(false);
    expect('mode' in DEFAULTS).toBe(false);
  });

  // Providers are switched on independently; there is no single "provider"
  it('has no provider field either — each provider carries its own enabled flag', () => {
    expect('provider' in DEFAULTS).toBe(false);
    expect(DEFAULTS['openai-official'].enabled).toBe(false);
    expect(DEFAULTS.azure.enabled).toBe(false);
    expect(DEFAULTS.local.enabled).toBe(false);
  });

  it('reads stored values using the extensions.zotero.zotero-tts. prefix', () => {
    const prefs = fakePrefs({
      'extensions.zotero.zotero-tts.azure.enabled': true,
      'extensions.zotero.zotero-tts.azure.region': 'eastasia',
    });
    const s = loadSettings(prefs);
    expect(s.azure.enabled).toBe(true);
    expect(s.azure.region).toBe('eastasia');
  });

  it('falls back to the default when a stored value has the wrong type', () => {
    expect(loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.readAloud.prefetchSentences': 'many' })).readAloud.prefetchSentences).toBe(5);
    expect(loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.azure.enabled': 'yes' })).azure.enabled).toBe(false);
  });

  it('clamps the prefetch numbers into their ranges: 3 to 20 sentences, 1 to 5 requests (issue #166)', () => {
    const read = (key: string, value: number) => loadSettings(fakePrefs({ [`extensions.zotero.zotero-tts.readAloud.${key}`]: value })).readAloud;
    expect(read('prefetchSentences', 99).prefetchSentences).toBe(20);
    expect(read('prefetchSentences', 1).prefetchSentences).toBe(3);
    expect(read('prefetchRequests', 9).prefetchRequests).toBe(5);
    expect(read('prefetchRequests', 0).prefetchRequests).toBe(1);
  });

  it('prefetches 5 sentences ahead, 2 requests at once, custom on, by default (issue #166)', () => {
    const { prefetchCustom, prefetchSentences, prefetchRequests } = loadSettings(fakePrefs()).readAloud;
    expect({ prefetchCustom, prefetchSentences, prefetchRequests }).toEqual({ prefetchCustom: true, prefetchSentences: 5, prefetchRequests: 2 });
  });

  // ADR 0013: the reset is the new names, not a step, so a later update keeps what was set after it
  it('reads nothing of the old Prefetch pair: neither its count nor its switch', () => {
    const s = loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.prefetch': 9, 'extensions.zotero.zotero-tts.prefetchEnabled': false }));
    expect(s).not.toHaveProperty('prefetch');
    expect(s).not.toHaveProperty('prefetchEnabled');
    expect(prefetchOf(s.readAloud)).toEqual({ sentences: 5, requests: 2 });
  });

  // Versions before 1.1.3 had a synthesis speed; Read Aloud's own slider is the only speed now
  it('has no speed setting', () => {
    expect(DEFAULTS).not.toHaveProperty('speed');
    expect(loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.speed': 2 }))).not.toHaveProperty('speed');
  });

  it('ships a blue word on a yellow sentence, both at 70%, kept under the word, and keeps the opacities within 0-100', () => {
    expect(DEFAULTS.highlight).toEqual({ wordColor: '#3478f6', wordAlpha: 70, sentenceColor: '#ffff00', sentenceAlpha: 70, sentence: true, word: true });
    expect(loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.highlight.wordAlpha': 250 })).highlight.wordAlpha).toBe(100);
    expect(loadSettings(fakePrefs({ 'extensions.zotero.zotero-tts.highlight.sentenceAlpha': -1 })).highlight.sentenceAlpha).toBe(0);
  });

  it('ships Shift+Z / X / C for the speed, Shift+↓ / ↑ for the volume, the arrow keys for skipping, Shift+Space / Shift+Enter for the position, Shift+O for the options panel, Shift+P for player layout, Shift+S to stop everywhere and Shift+W for the word highlight', () => {
    expect(DEFAULTS.shortcuts).toEqual({
      speedReset: 'Shift+Z',
      speedDown: 'Shift+X',
      speedUp: 'Shift+C',
      volumeDown: 'Shift+ArrowDown',
      volumeUp: 'Shift+ArrowUp',
      previousSentence: 'ArrowLeft',
      nextSentence: 'ArrowRight',
      previousParagraph: 'Shift+ArrowLeft',
      nextParagraph: 'Shift+ArrowRight',
      startFromSelection: 'Shift+Space',
      returnToSpoken: 'Shift+Enter',
      goToReadingPosition: 'Shift+R',
      toggleFollowing: 'Shift+M',
      toggleOptions: 'Shift+O',
      cyclePlayerLayout: 'Shift+P',
      stopReading: 'Shift+S',
      toggleWordHighlight: 'Shift+W',
      toggleAutoScroll: 'Shift+A',
      previousVoice: 'Shift+,',
      nextVoice: 'Shift+.',
      highlightSentence: 'Shift+H',
      underlineSentence: 'Shift+U',
    });
  });

  it('reads customized shortcuts as raw text, including an empty string meaning "disabled"', () => {
    const prefs = fakePrefs({
      'extensions.zotero.zotero-tts.shortcuts.speedUp': 'Ctrl+K',
      'extensions.zotero.zotero-tts.shortcuts.speedDown': '',
    });
    const s = loadSettings(prefs);
    expect(s.shortcuts.speedUp).toBe('Ctrl+K');
    expect(s.shortcuts.speedDown).toBe('');
    expect(s.shortcuts.speedReset).toBe('Shift+Z');
  });

  it('exposes the pref prefix so the pane can write individual keys', () => {
    expect(PREF_PREFIX).toBe('extensions.zotero.zotero-tts.');
  });
});

describe('hiddenZoteroTiers', () => {
  it('names the tiers whose switch is off, both on by default (issue #111)', () => {
    expect(hiddenZoteroTiers(DEFAULTS)).toEqual([]);
    expect(hiddenZoteroTiers({ ...DEFAULTS, 'zotero-standard': { enabled: false } })).toEqual(['standard']);
    expect(hiddenZoteroTiers({ ...DEFAULTS, 'zotero-standard': { enabled: false }, 'zotero-premium': { enabled: false } })).toEqual(['standard', 'premium']);
  });
});

describe('enabledProviders', () => {
  it('lists the switched-on providers in catalog order', () => {
    expect(enabledProviders(DEFAULTS)).toEqual([]);
    const all = {
      ...DEFAULTS,
      'openai-official': { ...DEFAULTS['openai-official'], enabled: true },
      mimo: { ...DEFAULTS.mimo, enabled: true },
      compatible: { ...DEFAULTS.compatible, enabled: true },
      azure: { ...DEFAULTS.azure, enabled: true },
      cloudflare: { ...DEFAULTS.cloudflare, enabled: true },
      speechify: { ...DEFAULTS.speechify, enabled: true },
      fish: { ...DEFAULTS.fish, enabled: true },
      fishspeech: { ...DEFAULTS.fishspeech, enabled: true },
      local: { ...DEFAULTS.local, enabled: true },
      system: { ...DEFAULTS.system, enabled: true },
    };
    expect(enabledProviders(all)).toEqual(PROVIDER_IDS);
    expect(enabledProviders({ ...all, 'openai-official': { ...DEFAULTS['openai-official'], enabled: false } })).toEqual(['mimo', 'compatible', 'azure', 'cloudflare', 'speechify', 'fish', 'fishspeech', 'local', 'system']);
  });
});

// Issue #190: the reading cache's fingerprint, now the voice browser's too
describe('audioSetup', () => {
  it('includes the Fish Speech endpoint alongside the other settings that change a voice\'s audio', () => {
    const s = {
      ...DEFAULTS,
      'openai-official': { ...DEFAULTS['openai-official'], model: 'tts-1-hd' },
      mimo: { ...DEFAULTS.mimo, model: 'mimo-tts' },
      compatible: { ...DEFAULTS.compatible, baseURL: 'http://box:8004', model: 'chatterbox' },
      azure: { ...DEFAULTS.azure, region: 'eastus' },
      fish: { ...DEFAULTS.fish, model: 'drama-3' },
      fishspeech: { ...DEFAULTS.fishspeech, baseURL: 'http://fish-box/v1/' },
      local: { ...DEFAULTS.local, engine: 'kokoro', baseURL: 'http://localhost:8880' },
    };
    expect(audioSetup(s, 'openai-official')).toBe('tts-1-hd');
    expect(audioSetup(s, 'mimo')).toBe('mimo-tts');
    expect(JSON.parse(audioSetup(s, 'compatible'))).toEqual(['http://box:8004', 'chatterbox']);
    expect(audioSetup(s, 'azure')).toBe('eastus');
    expect(audioSetup(s, 'fish')).toBe('drama-3');
    expect(audioSetup(s, 'fishspeech')).toBe('http://fish-box');
    expect(JSON.parse(audioSetup(s, 'local'))).toEqual(['kokoro', 'http://localhost:8880']);
  });

  it('moves with a Model and stays put for a key', () => {
    const fish = (model: string, apiKey: string) => audioSetup({ ...DEFAULTS, fish: { ...DEFAULTS.fish, model, apiKey } }, 'fish');
    expect(fish('drama-3', 'a')).not.toBe(fish('s2.1-pro-free', 'a'));
    expect(fish('drama-3', 'a')).toBe(fish('drama-3', 'b'));
  });
});

describe('saveSettings', () => {
  it('round-trips through the backend', () => {
    const prefs = fakePrefs();
    const s = { ...DEFAULTS, local: { ...DEFAULTS.local, enabled: true }, readAloud: { ...DEFAULTS.readAloud, prefetchSentences: 12, prefetchRequests: 4 } };
    saveSettings(prefs, s);
    expect(loadSettings(prefs)).toEqual(s);
  });
});

// Builds before 2026-08-22 stored one chosen provider in `provider`
describe('migrateLegacyProviderPref', () => {
  const key = (name: string) => PREF_PREFIX + name;

  it('turns the chosen provider into enabled flags and removes the old pref', () => {
    const prefs = fakePrefs({ [key('provider')]: 'azure' });
    expect(migrateLegacyProviderPref(prefs)).toBe(true);
    expect(loadSettings(prefs).azure.enabled).toBe(true);
    expect(loadSettings(prefs)['openai-official'].enabled).toBe(false);
    expect(loadSettings(prefs).local.enabled).toBe(false);
    expect(prefs.clear).toHaveBeenCalledWith(key('provider'));
    expect(key('provider') in prefs.store).toBe(false);
  });

  it('runs only once', () => {
    const prefs = fakePrefs({ [key('provider')]: 'local' });
    expect(migrateLegacyProviderPref(prefs)).toBe(true);
    expect(migrateLegacyProviderPref(prefs)).toBe(false);
    expect(loadSettings(prefs).local.enabled).toBe(true);
  });

  it('does nothing without a valid leftover value', () => {
    for (const prefs of [fakePrefs(), fakePrefs({ [key('provider')]: 'elevenlabs' }), fakePrefs({ [key('provider')]: '' })]) {
      expect(migrateLegacyProviderPref(prefs)).toBe(false);
      expect(loadSettings(prefs)).toEqual(DEFAULTS);
    }
  });

  it('blanks the old pref when the backend cannot clear it', () => {
    const store: Record<string, unknown> = { [key('provider')]: 'openai-official' };
    const prefs: PrefsBackend = { get: (k) => store[k], set: (k, v) => void (store[k] = v) };
    expect(migrateLegacyProviderPref(prefs)).toBe(true);
    expect(store[key('provider')]).toBe('');
    expect(migrateLegacyProviderPref(prefs)).toBe(false);
  });
});

// Issue #172: the WebDAV folder has a switch of its own, like a provider's
describe('the WebDAV folder switch', () => {
  const key = (name: string) => PREF_PREFIX + name;

  it('is off by default', () => {
    expect(DEFAULTS.webdav.enabled).toBe(false);
    expect(loadSettings(fakePrefs()).webdav.enabled).toBe(false);
  });

  it('lets the sync and the server backup use the folder only while it is on', () => {
    const on = { ...DEFAULTS.webdav, enabled: true, syncPositions: true, syncSettings: true, autoUploadSettings: true };
    expect(webdavSwitchOn(on, 'syncPositions')).toBe(true);
    expect(webdavSwitchOn(on, 'syncSettings')).toBe(true);
    expect(webdavSwitchOn(on, 'autoUploadSettings')).toBe(true);
    const off = { ...on, enabled: false };
    expect(webdavSwitchOn(off, 'syncPositions')).toBe(false);
    expect(webdavSwitchOn(off, 'syncSettings')).toBe(false);
    expect(webdavSwitchOn(off, 'autoUploadSettings')).toBe(false);
    expect(webdavSwitchOn({ ...on, syncSettings: false }, 'syncSettings')).toBe(false);
  });

  describe('the upgrade', () => {
    it('turns the folder on where an address is already set, so no sync stops', () => {
      const prefs = fakePrefs({ [key('webdav.url')]: 'https://dav.example.com/zotero-tts/', [key('webdav.syncPositions')]: true });
      expect(migrateWebDAVFolderSwitch(prefs)).toBe(true);
      expect(loadSettings(prefs).webdav.enabled).toBe(true);
      expect(prefs.store[WEBDAV_FOLDER_MIGRATED_PREF]).toBe(true);
    });

    it('leaves a profile without an address off', () => {
      for (const url of [undefined, '', '   ']) {
        const prefs = fakePrefs(url === undefined ? {} : { [key('webdav.url')]: url });
        expect(migrateWebDAVFolderSwitch(prefs)).toBe(false);
        expect(loadSettings(prefs).webdav.enabled).toBe(false);
        expect(prefs.store[WEBDAV_FOLDER_MIGRATED_PREF]).toBe(true);
      }
    });

    it('runs once: a later Disable stays, though Gecko then holds no user value for the switch', () => {
      const prefs = fakePrefs({ [key('webdav.url')]: 'http://nas.local/dav/' });
      expect(migrateWebDAVFolderSwitch(prefs)).toBe(true);
      // Disable writes the default back, which Gecko keeps as no user value at all
      delete prefs.store[key('webdav.enabled')];
      expect(migrateWebDAVFolderSwitch(prefs)).toBe(false);
      expect(loadSettings(prefs).webdav.enabled).toBe(false);
    });
  });
});

// Reading positions sync as soon as the WebDAV folder is on
describe('the reading positions switch', () => {
  const key = (name: string) => PREF_PREFIX + name;
  const SWITCH = key('webdav.syncPositions');

  it('is on by default, so the folder syncs positions once it is on', () => {
    expect(DEFAULTS.webdav.syncPositions).toBe(true);
    expect(loadSettings(fakePrefs()).webdav.syncPositions).toBe(true);
    expect(webdavSwitchOn(loadSettings(fakePrefs({ [key('webdav.enabled')]: true })).webdav, 'syncPositions')).toBe(true);
  });

  describe('the upgrade', () => {
    it('keeps it off where a folder was set up with it off, which Gecko held as no user value', () => {
      const prefs = fakePrefs({ [key('webdav.url')]: 'https://dav.example.com/zotero-tts/', [key('webdav.enabled')]: true });
      expect(migrateSyncPositionsDefault(prefs)).toBe(true);
      expect(prefs.store[SWITCH]).toBe(false);
      expect(loadSettings(prefs).webdav.syncPositions).toBe(false);
      expect(prefs.store[SYNC_POSITIONS_MIGRATED_PREF]).toBe(true);
    });

    it('leaves a switch that was turned on', () => {
      const prefs = fakePrefs({ [key('webdav.url')]: 'https://dav.example.com/zotero-tts/', [SWITCH]: true });
      expect(migrateSyncPositionsDefault(prefs)).toBe(false);
      expect(loadSettings(prefs).webdav.syncPositions).toBe(true);
    });

    it('gives a profile without a folder address the new default', () => {
      for (const url of [undefined, '', '   ']) {
        const prefs = fakePrefs(url === undefined ? {} : { [key('webdav.url')]: url });
        expect(migrateSyncPositionsDefault(prefs)).toBe(false);
        expect(SWITCH in prefs.store).toBe(false);
        expect(loadSettings(prefs).webdav.syncPositions).toBe(true);
        expect(prefs.store[SYNC_POSITIONS_MIGRATED_PREF]).toBe(true);
      }
    });

    it('asks Gecko whether the switch holds a user value when it can', () => {
      const prefs = { ...fakePrefs({ [key('webdav.url')]: 'http://nas.local/dav/', [SWITCH]: true }), has: (k: string) => k !== SWITCH };
      expect(migrateSyncPositionsDefault(prefs)).toBe(true);
      expect(prefs.store[SWITCH]).toBe(false);
    });

    it('runs once: turning it on later stays on, though Gecko then holds no user value', () => {
      const prefs = fakePrefs({ [key('webdav.url')]: 'http://nas.local/dav/' });
      expect(migrateSyncPositionsDefault(prefs)).toBe(true);
      // Turning it on writes the default back, which Gecko keeps as no user value at all
      delete prefs.store[SWITCH];
      expect(migrateSyncPositionsDefault(prefs)).toBe(false);
      expect(loadSettings(prefs).webdav.syncPositions).toBe(true);
    });
  });
});

describe('readAloud.sameForAllDocuments', () => {
  it('is on by default and reads the stored switch', () => {
    expect(loadSettings(fakePrefs()).readAloud.sameForAllDocuments).toBe(true);
    expect(loadSettings(fakePrefs({ [PREF_PREFIX + 'readAloud.sameForAllDocuments']: false })).readAloud.sameForAllDocuments).toBe(false);
  });

  it('is written back by saveSettings', () => {
    const prefs = fakePrefs();
    saveSettings(prefs, { ...DEFAULTS, readAloud: { ...DEFAULTS.readAloud, sameForAllDocuments: false } });
    expect(prefs.store[PREF_PREFIX + 'readAloud.sameForAllDocuments']).toBe(false);
  });
});

// Issue #44: the pauses are on by default — the sentence one at 0, so every
// voice runs sentence to sentence; the paragraph one at Zotero's own 200 —
// and each is an integer of milliseconds, clamped, so an int pref holds it.
describe('readAloud pauses', () => {
  const key = (name: string) => PREF_PREFIX + name;

  it('default to on, 200 ms between sentences and 200 ms at a paragraph', () => {
    const s = loadSettings(fakePrefs()).readAloud;
    expect(s.sentenceDelayEnabled).toBe(true);
    expect(s.sentenceDelayMs).toBe(200);
    expect(s.paragraphDelayEnabled).toBe(true);
    expect(s.paragraphDelayMs).toBe(200);
  });

  it('read the stored switches and numbers', () => {
    const s = loadSettings(
      fakePrefs({
        [key('readAloud.sentenceDelayEnabled')]: false,
        [key('readAloud.sentenceDelayMs')]: 350,
        [key('readAloud.paragraphDelayEnabled')]: false,
        [key('readAloud.paragraphDelayMs')]: 0,
      }),
    ).readAloud;
    expect(s.sentenceDelayEnabled).toBe(false);
    expect(s.sentenceDelayMs).toBe(350);
    expect(s.paragraphDelayEnabled).toBe(false);
    expect(s.paragraphDelayMs).toBe(0);
  });

  it('clamp the numbers into 0..MAX_PAUSE_MS and fall back on a value of the wrong kind', () => {
    expect(loadSettings(fakePrefs({ [key('readAloud.sentenceDelayMs')]: 99_999 })).readAloud.sentenceDelayMs).toBe(MAX_PAUSE_MS);
    expect(loadSettings(fakePrefs({ [key('readAloud.paragraphDelayMs')]: -5 })).readAloud.paragraphDelayMs).toBe(0);
    expect(loadSettings(fakePrefs({ [key('readAloud.sentenceDelayMs')]: '300' })).readAloud.sentenceDelayMs).toBe(200);
    expect(loadSettings(fakePrefs({ [key('readAloud.paragraphDelayMs')]: NaN })).readAloud.paragraphDelayMs).toBe(200);
  });

  it('are written back by saveSettings', () => {
    const prefs = fakePrefs();
    saveSettings(prefs, { ...DEFAULTS, readAloud: { ...DEFAULTS.readAloud, sentenceDelayEnabled: false, sentenceDelayMs: 120, paragraphDelayMs: 40 } });
    expect(prefs.store[key('readAloud.sentenceDelayEnabled')]).toBe(false);
    expect(prefs.store[key('readAloud.sentenceDelayMs')]).toBe(120);
    expect(prefs.store[key('readAloud.paragraphDelayEnabled')]).toBe(true);
    expect(prefs.store[key('readAloud.paragraphDelayMs')]).toBe(40);
  });
});

describe('readAloud.speedPercent', () => {
  const key = (k: string) => PREF_PREFIX + k;

  // The global speed, in hundredths: an int pref cannot hold 1.5 (issue #82)
  it('defaults to 100, 1.0×, and is read clamped to Zotero’s 0.5×–3×', () => {
    expect(DEFAULTS.readAloud.speedPercent).toBe(100);
    expect(loadSettings(fakePrefs()).readAloud.speedPercent).toBe(100);
    expect(loadSettings(fakePrefs({ [key('readAloud.speedPercent')]: 165 })).readAloud.speedPercent).toBe(165);
    expect(loadSettings(fakePrefs({ [key('readAloud.speedPercent')]: 20 })).readAloud.speedPercent).toBe(50);
    expect(loadSettings(fakePrefs({ [key('readAloud.speedPercent')]: 999 })).readAloud.speedPercent).toBe(300);
    expect(loadSettings(fakePrefs({ [key('readAloud.speedPercent')]: '150' })).readAloud.speedPercent).toBe(100);
  });
});

describe('readAloud.volume', () => {
  const key = (k: string) => PREF_PREFIX + k;

  it('defaults to 100, Zotero’s own level and the most, and is read clamped to 0–100', () => {
    expect(DEFAULTS.readAloud.volume).toBe(100);
    expect(loadSettings(fakePrefs()).readAloud.volume).toBe(100);
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: 80 })).readAloud.volume).toBe(80);
    // What 1.11.1's 0–200 field could store (issue #66)
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: 150 })).readAloud.volume).toBe(100);
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: 999 })).readAloud.volume).toBe(100);
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: -5 })).readAloud.volume).toBe(0);
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: '80' })).readAloud.volume).toBe(100);
    expect(loadSettings(fakePrefs({ [key('readAloud.volume')]: NaN })).readAloud.volume).toBe(100);
  });

  it('is saved with the rest of the Reading settings', () => {
    const prefs = fakePrefs();
    saveSettings(prefs, { ...DEFAULTS, readAloud: { ...DEFAULTS.readAloud, volume: 60 } });
    expect(prefs.store[key('readAloud.volume')]).toBe(60);
  });
});

describe('readAloud.globalSpeed', () => {
  it('is on by default and reads the stored switch', () => {
    expect(loadSettings(fakePrefs()).readAloud.globalSpeed).toBe(true);
    expect(loadSettings(fakePrefs({ [PREF_PREFIX + 'readAloud.globalSpeed']: false })).readAloud.globalSpeed).toBe(false);
  });

  it('is written back by saveSettings', () => {
    const prefs = fakePrefs();
    saveSettings(prefs, { ...DEFAULTS, readAloud: { ...DEFAULTS.readAloud, globalSpeed: false } });
    expect(prefs.store[PREF_PREFIX + 'readAloud.globalSpeed']).toBe(false);
  });
});

describe('readAloud favorites', () => {
  it('has no favorites and offers everything by default', () => {
    expect(loadSettings(fakePrefs()).readAloud.favoriteVoices).toBe('');
    expect(loadSettings(fakePrefs()).readAloud.favoritesOnly).toBe(false);
  });

  it('reads the stored favorites and the switch', () => {
    const stored = fakePrefs({
      [PREF_PREFIX + 'readAloud.favoriteVoices']: '["azure::x"]',
      [PREF_PREFIX + 'readAloud.favoritesOnly']: true,
    });
    expect(loadSettings(stored).readAloud.favoriteVoices).toBe('["azure::x"]');
    expect(loadSettings(stored).readAloud.favoritesOnly).toBe(true);
  });
});

// Settings that were removed and left a user value behind, undeclared now
// and read by nothing: readAloud.multilingualEverywhere (1.6.0) and
// readAloud.hideZoteroLocalVoices (issue #17, hiding is unconditional)

// Issue #113: the one OpenAI section of 1.12.11 became three, none of them
// under the old `openai` prefix
describe('the three sections that speak OpenAI’s API', () => {
  it('are openai-official, mimo and compatible, and no section is called openai', () => {
    expect(Object.keys(DEFAULTS)).not.toContain('openai');
    expect(PROVIDER_IDS.slice(0, 3)).toEqual(['openai-official', 'mimo', 'compatible']);
    expect(DEFAULTS['openai-official']).toEqual({ enabled: false, apiKey: '', model: 'gpt-4o-mini-tts', voices: '' });
    expect(DEFAULTS.mimo).toEqual({ enabled: false, apiKey: '', model: 'mimo-v2.5-tts', voices: '' });
    expect(DEFAULTS.compatible).toEqual({ enabled: false, baseURL: '', apiKey: '', model: '', voices: '', headers: '' });
    const stored = loadSettings(fakePrefs({ [PREF_PREFIX + 'compatible.baseURL']: 'http://localhost:8004', [PREF_PREFIX + 'openai.server']: 'chatterbox' }));
    expect(stored.compatible.baseURL).toBe('http://localhost:8004');
    expect('openai' in stored).toBe(false);
  });
});

describe('local.headers', () => {
  it('is empty by default and reads the stored value', () => {
    expect(loadSettings(fakePrefs()).local.headers).toBe('');
    expect(loadSettings(fakePrefs({ [PREF_PREFIX + 'local.headers']: 'X: y' })).local.headers).toBe('X: y');
  });
});

describe('prefetchOf', () => {
  const readAloud = (prefetchCustom: boolean) => ({ ...DEFAULTS.readAloud, prefetchCustom, prefetchSentences: 12, prefetchRequests: 1 });

  it('is the user\'s two numbers while Custom prefetch is on', () => {
    expect(prefetchOf(readAloud(true))).toEqual({ sentences: 12, requests: 1 });
  });

  it('is the defaults while it is off, whatever numbers are kept', () => {
    expect(prefetchOf(readAloud(false))).toEqual({ sentences: 5, requests: 2 });
  });
});

describe('migrateFishFreeOnly (issue #182)', () => {
  const MODEL = PREF_PREFIX + 'fish.model';

  it('reads the free switch\'s Off on as the paid model, once, and clears the switch', () => {
    const prefs = fakePrefs({ [FISH_FREE_ONLY_PREF]: false });
    expect(migrateFishFreeOnly(prefs)).toBe(true);
    expect(loadSettings(prefs).fish.model).toBe('s2.1-pro');
    expect(prefs.store).not.toHaveProperty(FISH_FREE_ONLY_PREF);
    expect(migrateFishFreeOnly(prefs)).toBe(false);
  });

  it('leaves an On, and a new profile, on the free model', () => {
    const on = fakePrefs({ [FISH_FREE_ONLY_PREF]: true });
    expect(migrateFishFreeOnly(on)).toBe(false);
    expect(on.store).not.toHaveProperty(FISH_FREE_ONLY_PREF);
    expect(loadSettings(on).fish.model).toBe('s2.1-pro-free');
    expect(migrateFishFreeOnly(fakePrefs())).toBe(false);
    expect(loadSettings(fakePrefs()).fish.model).toBe('s2.1-pro-free');
  });

  it('keeps a model already chosen', () => {
    const prefs = fakePrefs({ [FISH_FREE_ONLY_PREF]: false, [MODEL]: 'drama-3' });
    expect(migrateFishFreeOnly(prefs)).toBe(false);
    expect(prefs.store[MODEL]).toBe('drama-3');
    expect(prefs.store).not.toHaveProperty(FISH_FREE_ONLY_PREF);
  });

  it('takes no default Gecko kept registered after the update for a user value', () => {
    const prefs = { ...fakePrefs(), get: (k: string) => (k === FISH_FREE_ONLY_PREF ? false : undefined), has: () => false };
    expect(migrateFishFreeOnly(prefs)).toBe(false);
    expect(prefs.clear).not.toHaveBeenCalled();
  });
});
