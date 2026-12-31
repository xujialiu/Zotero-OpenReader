import { openHighlightPane, sentence, word } from './restore-highlight-fixture';
import { affectedReading } from '../../src/read-aloud/settings-impact';
import { flattenSettings } from '../../src/core/settings-backup';
import { loadSettings, webdavSwitchOn } from '../../src/core/settings';
import { describe, expect, it, vi } from 'vitest';
import { PREF_PREFIX, type PrefsBackend } from '../../src/core/settings';
import { BACKUP_FILENAME, BACKUP_FORMAT, createBackup, parseBackup, serializeBackup, type FlatSettings } from '../../src/core/settings-backup';
import { POSITIONS_FILENAME, serializePositions } from '../../src/read-aloud/position-file';
import type { PositionEntry } from '../../src/read-aloud/read-aloud-position';
import { initBackupRows, POSITIONS_IDS, type BackupRowsDeps } from '../../src/ui/backup-rows';
import { initWebDAVRows, WEBDAV_IDS } from '../../src/ui/webdav-rows';

function fakePrefs(initial: Record<string, unknown> = {}): PrefsBackend & { store: Record<string, unknown> } {
  const store = { ...initial };
  return { store, get: (k) => store[k], set: (k, v) => void (store[k] = v) };
}

class FakeElement {
  attrs = new Map<string, string>();
  /** A description's text: the message line is one (issue #31). */
  textContent = '';
  listeners = new Map<string, Array<() => unknown>>();
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  addEventListener(type: string, fn: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }
  /** Fires the handlers and waits for the async ones. */
  async fire(type: string) {
    await Promise.all((this.listeners.get(type) ?? []).map((fn) => fn()));
  }
}

const IDS = ['ztts-backup', 'ztts-restore', 'ztts-backup-message', POSITIONS_IDS.export, POSITIONS_IDS.import];

function setup(
  options: {
    prefs?: Record<string, unknown>;
    file?: string | null;
    savePath?: string | null;
    confirm?: boolean;
    reading?: string[];
    protectAzure?: boolean;
    /** The reading guard's question (issue #160); with it the reading tabs come with a close each, which takes the tab off `reading`. Absent, the guard only refuses. */
    askToClose?: (message: string) => Promise<boolean>;
    verify?: (restored: FlatSettings) => Promise<string>;
    positions?: PositionEntry[];
  } = {},
) {
  const els = new Map(IDS.map((id) => [id, new FakeElement()]));
  const win = new FakeElement();
  const doc = { defaultView: win, getElementById: (id: string) => els.get(id) ?? null };
  const prefs = fakePrefs(options.prefs);
  const written: Array<{ path: string; text: string }> = [];
  const deps = {
    prefs,
    pluginVersion: '0.1.0',
    now: () => '2026-08-22T10:00:00.000Z',
    pickSavePath: vi.fn(async () => (options.savePath === undefined ? 'C:\\backups\\tts.json' : options.savePath)),
    pickOpenPath: vi.fn(async (): Promise<string | null> => options.file === null ? null : 'C:\\backups\\tts.json'),
    writeFile: vi.fn(async (path: string, text: string) => {
      written.push({ path, text });
    }),
    readFile: vi.fn(async () => options.file ?? ''),
    confirm: vi.fn(() => options.confirm ?? true),
    onRestored: vi.fn(),
    readingTabs: vi.fn(() => options.reading ?? []),
    ...(options.protectAzure ? { affectedTabs: (changes: Record<string, string | number | boolean>) => affectedReading(flattenSettings(loadSettings(prefs)), changes,
      [{ title: 'Paper', voices: [{ id: 'azure::ava', provider: 'azure' }] }]) } : {}),
    warn: vi.fn((_message: string) => {}),
    ...(options.askToClose
      ? {
          askToClose: vi.fn(options.askToClose),
          affectedPlayers: () => {
            const reading = options.reading ?? [];
            return reading.map((title) => ({ title, close: () => void reading.splice(reading.indexOf(title), 1) }));
          },
        }
      : {}),
    positions: {
      list: vi.fn(() => options.positions ?? []),
      importEntries: vi.fn((entries: PositionEntry[]) => entries.length),
    },
    ...(options.verify ? { verifyProviders: options.verify } : {}),
  } satisfies BackupRowsDeps;
  initBackupRows(doc, deps);
  return {
    win,
    prefs,
    deps,
    written,
    el: (id: string) => els.get(id)!,
    message: () => els.get('ztts-backup-message')!.textContent,
  };
}

describe('Backup settings', () => {
  it('writes every setting to the chosen file and says where it went', async () => {
    const t = setup({ prefs: { [PREF_PREFIX + 'azure.apiKey']: 'secret', [PREF_PREFIX + 'readAloud.prefetchSentences']: 7 } });
    await t.el('ztts-backup').fire('command');
    expect(t.deps.pickSavePath).toHaveBeenCalledWith(BACKUP_FILENAME);
    expect(t.written).toHaveLength(1);
    expect(t.written[0].path).toBe('C:\\backups\\tts.json');
    const backup = JSON.parse(t.written[0].text);
    expect(backup).toMatchObject({ format: BACKUP_FORMAT, pluginVersion: '0.1.0', exportedAt: '2026-08-22T10:00:00.000Z' });
    expect(backup.settings['azure.apiKey']).toBe('secret');
    expect(backup.settings['readAloud.prefetchSentences']).toBe(7);
    expect(t.message()).toContain('C:\\backups\\tts.json');
    expect(t.message()).toMatch(/API keys/);
  });

  it('does nothing when the dialog is cancelled', async () => {
    const t = setup({ savePath: null });
    t.el('ztts-backup-message').textContent = 'old';
    await t.el('ztts-backup').fire('command');
    expect(t.written).toHaveLength(0);
    expect(t.message()).toBe('');
  });

  it('reports a file that could not be written', async () => {
    const t = setup();
    t.deps.writeFile.mockRejectedValueOnce(new Error('disk full'));
    await t.el('ztts-backup').fire('command');
    expect(t.message()).toBe('Backup failed: disk full');
  });
});

describe('Restore settings', () => {
  it('keeps a failed file restore from enabling an unchecked Provider (#671)', async () => {
    const enabled = PREF_PREFIX + 'openrouter.enabled';
    const verify = vi.fn(async () => '');
    const t = setup({ prefs: { [enabled]: false }, verify, file: JSON.stringify({
      format: BACKUP_FORMAT, settings: { 'openrouter.enabled': true, 'readAloud.volume': 75 },
    }) });
    const write = t.prefs.set;
    t.prefs.set = (key, value) => {
      if (key === PREF_PREFIX + 'readAloud.volume') throw Error('Write refused');
      write(key, value);
    };
    await t.el('ztts-restore').fire('command');
    expect(t.message()).toContain('Restore failed');
    expect(verify).not.toHaveBeenCalled();
    expect(t.prefs.get(enabled)).toBe(false);

    t.prefs.set = write;
    await t.el('ztts-restore').fire('command');
    expect(verify).toHaveBeenCalledOnce();
    expect(t.prefs.get(enabled)).toBe(true);
  });

  const volumeFile = (volume: number) => JSON.stringify({ format: BACKUP_FORMAT, settings: { 'readAloud.volume': volume } });

  it.each(['read', 'read error', 'verification', 'canceled', 'disabled'])(
    'keeps the Backup line current across file and server restores: %s (#673)', async stage => {
      const volume = PREF_PREFIX + 'readAloud.volume';
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      const verify = vi.fn(async () => { await held; return 'File verdict.'; });
      const t = setup({ prefs: { [PREF_PREFIX + 'webdav.enabled']: stage !== 'disabled', [volume]: 50 }, verify });
      const reading = stage.startsWith('read');
      t.deps.readFile.mockImplementation(async () => {
        if (reading) await held;
        if (stage === 'read error') throw Error('Old read failed');
        return volumeFile(65);
      });
      const button = new FakeElement();
      initWebDAVRows({ getElementById: id => id === WEBDAV_IDS.download ? button : t.el(id) }, {
        prefs: t.prefs, confirm: () => stage !== 'canceled', machineId: { get: () => 'desktop', set: v => v },
        createClient: () => ({
          url: 'https://dav.invalid/', check: async () => {}, upload: async () => {},
          list: async () => [{ name: BACKUP_FILENAME, lastModified: null }], download: async () => volumeFile(75),
        }),
      });
      const first = t.el('ztts-restore').fire('command');
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(t.deps.readFile).toHaveBeenCalledOnce();
      expect(verify).toHaveBeenCalledTimes(reading ? 0 : 1);
      await button.fire('command');
      const latest = t.message();
      release();
      await first;
      expect(t.deps.confirm).toHaveBeenCalledTimes(reading ? 0 : 1);
      if (stage === 'disabled') {
        expect(t.message()).toContain('File verdict.');
      } else {
        if (stage === 'canceled') expect(latest).toBe('');
        else expect(latest).toContain(BACKUP_FILENAME);
        expect(t.message()).toBe(latest);
      }
      expect(t.prefs.get(volume)).toBe(stage === 'canceled' || stage === 'disabled' ? 65 : 75);
    },
  );

  it.each(['closed', 'reopened'])('drops a pending file read when Settings is %s (#673)', async stage => {
    const volume = PREF_PREFIX + 'readAloud.volume';
    const t = setup({ prefs: { [volume]: 50 } });
    let finish!: (text: string) => void;
    t.deps.readFile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const first = t.el('ztts-restore').fire('command');
    await Promise.resolve();
    expect(t.deps.readFile).toHaveBeenCalledOnce();
    await t.win.fire('unload');
    if (stage === 'reopened') {
      const next = setup({ file: volumeFile(75) });
      next.deps.prefs = t.prefs;
      await next.el('ztts-restore').fire('command');
      expect(next.message()).toContain('Restored');
    }
    finish(volumeFile(65));
    await first;
    expect(t.deps.confirm).not.toHaveBeenCalled();
    expect(t.deps.onRestored).not.toHaveBeenCalled();
    expect(t.prefs.get(volume)).toBe(stage === 'reopened' ? 75 : 50);
  });

  it.each(['second.json', null])('keeps a late verification from replacing a newer restore result (%s, #600)', async second => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const verify = vi.fn(async (settings: FlatSettings) => settings['readAloud.volume'] === 65 ? pending : 'New verdict.');
    const t = setup({ verify });
    t.deps.pickOpenPath.mockResolvedValueOnce('first.json').mockResolvedValueOnce(second);
    t.deps.readFile.mockResolvedValueOnce(volumeFile(65)).mockResolvedValueOnce(volumeFile(75));
    const first = t.el('ztts-restore').fire('command');
    await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
    await t.el('ztts-restore').fire('command');
    const latest = second ? 'Restored 1 settings from second.json. New verdict.' : '';
    expect(t.message()).toBe(latest);
    finish('Old verdict.');
    await first;
    expect(t.message()).toBe(latest);
    expect(t.prefs.get(PREF_PREFIX + 'readAloud.volume')).toBe(second ? 75 : 65);
  });

  it.each([true, false])('ignores an older file read after a newer restore, failed=%s (#600)', async failed => {
    let finish!: () => void;
    const pending = new Promise<string>((resolve, reject) => {
      finish = () => failed ? reject(Error('Read failed')) : resolve(volumeFile(65));
    });
    const t = setup();
    t.deps.pickOpenPath.mockResolvedValue('same.json');
    t.deps.readFile.mockReturnValueOnce(pending).mockResolvedValueOnce(volumeFile(75));
    const first = t.el('ztts-restore').fire('command');
    await vi.waitFor(() => expect(t.deps.readFile).toHaveBeenCalledOnce());
    await t.el('ztts-restore').fire('command');
    finish();
    await first;
    expect(t.deps.confirm).toHaveBeenCalledOnce();
    expect(t.prefs.get(PREF_PREFIX + 'readAloud.volume')).toBe(75);
    expect(t.message()).toBe('Restored 1 settings from same.json.');
  });

  it.each([false, true])('never checks a folder with a damaged switch, previously On=%s (#564)', async on => {
    const folder = PREF_PREFIX + 'webdav.enabled';
    const file = JSON.stringify({ format: BACKUP_FORMAT, settings: {
      'webdav.url': 'https://restored.example/', 'webdav.enabled': 0, 'readAloud.volume': 75,
    } });
    const t = setup({ file, prefs: { [folder]: on }, verify: async () => '' });
    const check = vi.fn(async () => {});
    const rows = initWebDAVRows({ getElementById: id => t.el(id) }, {
      prefs: t.prefs, machineId: { get: () => 'desktop', set: v => v },
      createClient: () => ({ url: 'https://restored.example/', check, upload: async () => {}, download: async () => '', list: async () => [] }),
    });
    t.deps.verifyProviders = settings => rows.verifyEnabled(settings['webdav.enabled'] as boolean);
    await t.el('ztts-restore').fire('command');
    expect(check).not.toHaveBeenCalled();
    expect(t.prefs.get(folder)).toBe(false);
    expect(t.prefs.get(PREF_PREFIX + 'readAloud.volume')).toBe(75);
    expect(t.message()).toContain('Restored 2 settings');
    expect(t.message()).toContain('Skipped 1: webdav.enabled');
  });

  it.each([false, true])('drops a late server backup after a file restore, folder On=%s (#450)', async on => {
    const folder = PREF_PREFIX + 'webdav.enabled';
    const volume = PREF_PREFIX + 'readAloud.volume';
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'webdav.enabled': on, 'readAloud.volume': 75 } });
    const t = setup({ file, prefs: { [folder]: true }, verify: async () => '' });
    const button = new FakeElement(), confirm = vi.fn(() => true);
    let finish!: (body: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const client = {
      url: 'https://dav.example/', check: async () => {}, upload: async () => {},
      list: async () => [{ name: BACKUP_FILENAME, lastModified: null }], download: vi.fn(() => pending),
    };
    const rows = initWebDAVRows({ getElementById: id => id === WEBDAV_IDS.download ? button : t.el(id) }, {
      prefs: t.prefs, confirm, createClient: () => client, machineId: { get: () => 'desktop', set: v => v },
    });
    t.deps.verifyProviders = settings => rows.verifyEnabled(settings['webdav.enabled'] as boolean);
    const earlier = button.fire('command');
    await vi.waitFor(() => expect(client.download).toHaveBeenCalledOnce());
    await t.el('ztts-restore').fire('command');
    const status = t.message();
    finish(JSON.stringify({ format: BACKUP_FORMAT, settings: { 'readAloud.volume': 55 } }));
    await earlier;
    expect(confirm).not.toHaveBeenCalled();
    expect(t.prefs.get(volume)).toBe(75);
    expect(t.message()).toBe(status);
  });

  it('keeps the requested folder choice separate from the gate during file restore (#448)', async () => {
    const key = PREF_PREFIX + 'webdav.enabled';
    const verify = vi.fn(async () => '');
    const t = setup({ prefs: { [key]: true }, verify, file: JSON.stringify({ format: BACKUP_FORMAT, version: 1,
      settings: { 'webdav.url': 'https://restored.example', 'webdav.syncSettings': true } }) });
    const set = t.prefs.set;
    const gates: unknown[] = [];
    t.prefs.set = (name, value) => {
      if (name.endsWith('.syncSettings')) gates.push(t.prefs.get(key));
      set(name, value);
    };
    await t.el('ztts-restore').fire('command');
    expect(gates).toEqual([false]);
    expect(verify).toHaveBeenCalledWith(expect.objectContaining({ 'webdav.enabled': true }));
  });

  it('restores Word only and favorites together while a voiceless Player and Settings are open', async () => {
    const favorites = PREF_PREFIX + 'readAloud.favoriteVoices';
    const file = serializeBackup(createBackup(fakePrefs({ [sentence]: false, [word]: true, [favorites]: '["azure::ava"]' })));
    const t = setup({ file, prefs: { [sentence]: true, [word]: false } });
    Object.assign(t.deps, { affectedTabs: (changes: FlatSettings) => affectedReading(flattenSettings(loadSettings(t.prefs)), changes,
      [{ title: 'Paper', voices: [], uncertain: true }]) });
    const pane = openHighlightPane(t.prefs);
    await t.el('ztts-restore').fire('command');
    expect(t.deps.warn).not.toHaveBeenCalled();
    expect(t.prefs.store).toMatchObject({ [sentence]: false, [word]: true, [favorites]: '["azure::ava"]' });
    pane.dispose();
  });

  it('allows a harmless complete restore but refuses every write when any restored setting affects reading', async () => {
    for (const region of ['eastasia', 'westeurope']) {
      const initial = { [PREF_PREFIX + 'azure.region']: 'eastasia', [PREF_PREFIX + 'shortcuts.speedUp']: 'Shift+X' };
      const file = serializeBackup(createBackup(fakePrefs({ ...initial, [PREF_PREFIX + 'azure.region']: region, [PREF_PREFIX + 'shortcuts.speedUp']: 'Ctrl+K' })));
      const t = setup({ file, prefs: initial, reading: ['Paper'], protectAzure: true });
      await t.el('ztts-restore').fire('command');
      expect(t.prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastasia');
      expect(t.prefs.store[PREF_PREFIX + 'shortcuts.speedUp']).toBe(region === 'eastasia' ? 'Ctrl+K' : 'Shift+X');
    }
  });
  const file = serializeBackup(
    createBackup(fakePrefs({ [PREF_PREFIX + 'azure.region']: 'westeurope', [PREF_PREFIX + 'shortcuts.speedUp']: 'Ctrl+K' })),
  );

  it('asks first, then applies the file and redraws the unbound rows', async () => {
    const t = setup({ file, prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await t.el('ztts-restore').fire('command');
    expect(t.deps.confirm).toHaveBeenCalledWith(expect.stringContaining('C:\\backups\\tts.json'));
    expect(t.prefs.store[PREF_PREFIX + 'azure.region']).toBe('westeurope');
    expect(t.prefs.store[PREF_PREFIX + 'shortcuts.speedUp']).toBe('Ctrl+K');
    expect(t.deps.onRestored).toHaveBeenCalledOnce();
    const count = Object.keys(parseBackup(file).settings).length;
    expect(t.message()).toBe(`Restored ${count} settings from C:\\backups\\tts.json.`);
  });

  it('changes nothing when the user declines or cancels', async () => {
    const declined = setup({ file, confirm: false, prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await declined.el('ztts-restore').fire('command');
    expect(declined.prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastasia');
    expect(declined.deps.onRestored).not.toHaveBeenCalled();

    const cancelled = setup({ file: null });
    await cancelled.el('ztts-restore').fire('command');
    expect(cancelled.deps.readFile).not.toHaveBeenCalled();
    expect(cancelled.deps.confirm).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a backup, leaving the settings alone', async () => {
    const t = setup({ file: 'garbage', prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await t.el('ztts-restore').fire('command');
    expect(t.message()).toBe('Restore failed: The file is not JSON');
    expect(t.prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastasia');
    expect(t.deps.confirm).not.toHaveBeenCalled();
  });

  // A restore writes the provider switches straight to the prefs, so it ends
  // in the connection check Enable would have run (issue #21)
  it('checks the providers the restored settings turn on, and appends what it found', async () => {
    const verify = vi.fn(async (_restored: Record<string, unknown>) => 'Turned off azure: the settings restored for it do not work here.');
    const t = setup({ file, verify });
    await t.el('ztts-restore').fire('command');
    // The check hears what the file held: the WebDAV folder's switch is among it (issue #175)
    expect(verify).toHaveBeenCalledWith(parseBackup(file).settings);
    const count = Object.keys(parseBackup(file).settings).length;
    expect(t.message()).toBe(`Restored ${count} settings from C:\\backups\\tts.json. Turned off azure: the settings restored for it do not work here.`);
  });

  it('says the check is running while it runs', async () => {
    let release!: (said: string) => void;
    const t = setup({ file, verify: () => new Promise<string>((r) => (release = r)) });
    const restoring = t.el('ztts-restore').fire('command');
    // The reading guard answers on a microtask even with nothing reading (issue #71), then the restore reaches the check
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(t.message()).toContain('Checking the providers and the WebDAV folder it turns on…');
    release('Checked 1 provider: all working.');
    await restoring;
    expect(t.message()).toContain('Checked 1 provider: all working.');
  });

  it('appends nothing when there was nothing to check', async () => {
    const t = setup({ file, verify: async () => '' });
    await t.el('ztts-restore').fire('command');
    const count = Object.keys(parseBackup(file).settings).length;
    expect(t.message()).toBe(`Restored ${count} settings from C:\\backups\\tts.json.`);
  });

  // The settings are restored either way: a check that breaks is not a
  // failed restore, and saying "Restore failed" would be a lie
  it('keeps the restore when the check itself throws', async () => {
    const t = setup({
      file,
      verify: async () => {
        throw new Error('no network');
      },
      prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' },
    });
    await t.el('ztts-restore').fire('command');
    expect(t.prefs.store[PREF_PREFIX + 'azure.region']).toBe('westeurope');
    expect(t.message()).toContain('Restored');
    expect(t.message()).toContain('no network');
  });

  it('names the entries it had to skip', async () => {
    const partial = JSON.stringify({ format: BACKUP_FORMAT, version: 1, settings: { 'azure.region': 'eastus', 'future.setting': 1 } });
    const t = setup({ file: partial });
    await t.el('ztts-restore').fire('command');
    expect(t.message()).toBe('Restored 1 settings from C:\\backups\\tts.json. Skipped 1: future.setting.');
  });

  // A backup carries the provider switches, the favorites and the hiding
  // switch, so restoring one edits what the player lists (issue #11)
  it('is refused while a tab is reading, and the settings stay as they were', async () => {
    const t = setup({ file, reading: ['Deep learning'], prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await t.el('ztts-restore').fire('command');
    expect(t.deps.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(t.prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastasia');
    expect(t.deps.onRestored).not.toHaveBeenCalled();
    expect(t.message()).toBe('');
  });

  // Issue #160: Close and continue closes the listed players, and the restore follows
  it('restores once the user closes the listed players, and not on Cancel', async () => {
    const reading = ['Deep learning'];
    const cancel = setup({ file, reading, askToClose: async () => false, prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await cancel.el('ztts-restore').fire('command');
    expect(reading).toEqual(['Deep learning']);
    expect(cancel.prefs.store[PREF_PREFIX + 'azure.region']).toBe('eastasia');
    expect(cancel.deps.onRestored).not.toHaveBeenCalled();
    const close = setup({ file, reading, askToClose: async () => true, prefs: { [PREF_PREFIX + 'azure.region']: 'eastasia' } });
    await close.el('ztts-restore').fire('command');
    expect(close.deps.askToClose).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(reading).toEqual([]);
    expect(close.deps.onRestored).toHaveBeenCalledTimes(1);
    expect(close.message()).toContain('Restored');
    expect(close.deps.warn).not.toHaveBeenCalled();
  });

  it('reports a file that could not be read', async () => {
    const t = setup({ file });
    t.deps.readFile.mockRejectedValueOnce(new Error('no such file'));
    await t.el('ztts-restore').fire('command');
    expect(t.message()).toBe('Restore failed: no such file');
  });
});

describe('initBackupRows', () => {
  it('tolerates a pane that lacks the rows', () => {
    const doc = { getElementById: () => null };
    expect(() =>
      initBackupRows(doc, {
        prefs: fakePrefs(),
        pickSavePath: async () => null,
        pickOpenPath: async () => null,
        writeFile: async () => {},
        readFile: async () => '',
      }),
    ).not.toThrow();
  });
});

describe('Export reading positions', () => {
  const entries: PositionEntry[] = [
    { lib: 1, key: 'ABCD1234', pos: { pageIndex: 3, rects: [[20, 30, 20, 30]] }, ts: 1000 },
    { lib: 1, key: 'EFGH5678', pos: { value: 'epubcfi(/6/4!/4/2)' }, ts: 2000 },
  ];

  it('writes the store as the sync file format and says how many', async () => {
    const t = setup({ positions: entries });
    await t.el(POSITIONS_IDS.export).fire('command');
    expect(t.deps.pickSavePath).toHaveBeenCalledWith(POSITIONS_FILENAME, 'positions');
    expect(t.written).toEqual([{ path: 'C:\\backups\\tts.json', text: serializePositions(entries) }]);
    expect(t.message()).toBe('Saved 2 reading positions to C:\\backups\\tts.json.');
  });

  it('does nothing when the dialog is cancelled', async () => {
    const t = setup({ positions: entries, savePath: null });
    await t.el(POSITIONS_IDS.export).fire('command');
    expect(t.written).toEqual([]);
    expect(t.message()).toBe('');
  });
});

describe('Import reading positions', () => {
  const entries: PositionEntry[] = [{ lib: 1, key: 'ABCD1234', pos: { pageIndex: 3, rects: [[20, 30, 20, 30]] }, ts: 1000 }];

  it('merges the chosen file and says how many were newer', async () => {
    const t = setup({ file: serializePositions(entries) });
    await t.el(POSITIONS_IDS.import).fire('command');
    expect(t.deps.pickOpenPath).toHaveBeenCalledWith('positions');
    expect(t.deps.positions.importEntries).toHaveBeenCalledWith(entries);
    expect(t.message()).toBe('Merged 1 reading positions from C:\\backups\\tts.json; 1 were newer and were taken.');
  });

  it('refuses a file that is no positions file, touching nothing', async () => {
    const t = setup({ file: '{"format":"zotero-tts-settings","version":1,"settings":{}}' });
    await t.el(POSITIONS_IDS.import).fire('command');
    expect(t.deps.positions.importEntries).not.toHaveBeenCalled();
    expect(t.message()).toContain('Import failed:');
  });

  it('does nothing when the dialog is cancelled', async () => {
    const t = setup({ file: null });
    await t.el(POSITIONS_IDS.import).fire('command');
    expect(t.deps.positions.importEntries).not.toHaveBeenCalled();
    expect(t.message()).toBe('');
  });
});

it.each(['off', 'damaged', 'cancel', 'unrelated'])('guards an earlier WebDAV check across an interrupted file restore: %s (#634)', async action => {
  const settings = action === 'unrelated' ? {} : { 'webdav.enabled': action === 'damaged' ? 0 : false, 'webdav.syncSettings': true };
  const t = setup({
    prefs: { [PREF_PREFIX + 'webdav.url']: 'https://dav.example/', [PREF_PREFIX + 'webdav.syncSettings']: false },
    file: JSON.stringify({ format: BACKUP_FORMAT, settings: { ...settings, 'readAloud.volume': 75 } }),
    confirm: action !== 'cancel',
    verify: async () => '',
  });
  const set = t.prefs.set;
  t.prefs.set = (key, value) => {
    if (key === PREF_PREFIX + 'readAloud.volume') throw Error('Preference write refused');
    set(key, value);
  };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const check = vi.fn(() => pending);
  let mayRequest!: () => boolean;
  const win = new FakeElement();
  const deps = {
    prefs: t.prefs, machineId: { get: () => 'desktop', set: (value: string) => value },
    createClient: (_folder: unknown, current?: () => boolean) => {
      mayRequest = current!;
      return { url: 'https://dav.example/', check, upload: async () => {}, download: async () => '', list: async () => [] };
    },
  };
  const first = initWebDAVRows({ defaultView: win, getElementById: () => null }, deps);
  const old = first.verifyEnabled(true);
  await win.fire('unload');
  const second = initWebDAVRows({ getElementById: id => t.el(id) }, deps);
  t.deps.verifyProviders = values => second.verifyEnabled(values['webdav.enabled'] as boolean);
  await t.el('ztts-restore').fire('command');
  if (action !== 'cancel') expect(t.message()).toContain('Restore failed');
  const closed = action === 'off' || action === 'damaged';
  expect(t.prefs.get(PREF_PREFIX + 'webdav.syncSettings')).toBe(closed);
  expect(mayRequest()).toBe(!closed);
  release();
  await old;
  expect(check).toHaveBeenCalledOnce();
  const folder = loadSettings(t.prefs).webdav;
  expect(folder.enabled).toBe(!closed);
  expect(webdavSwitchOn(folder, 'syncSettings')).toBe(false);
});
