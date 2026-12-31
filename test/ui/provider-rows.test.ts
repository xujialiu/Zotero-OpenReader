import { affectedReading } from '../../src/read-aloud/settings-impact';
import { flattenSettings } from '../../src/core/settings-backup';
import { loadSettings } from '../../src/core/settings';
import { describe, expect, it, vi } from 'vitest';
import { PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type SwitchId } from '../../src/core/settings';
import { initProviderRows, providerRowIds, type CheckOutcome } from '../../src/ui/provider-rows';
import { REVEAL_CLASS, REVEALED_ATTRIBUTE } from '../../src/ui/secret-rows';

function fakePrefs(initial: Record<string, unknown> = {}) {
  const store = { ...initial };
  const observers = new Map<string, Set<() => void>>();
  return {
    store, observers, get: (k: string) => store[k],
    set: (k: string, v: unknown) => {
      if (store[k] === v) return;
      store[k] = v;
      for (const change of [...observers.get(k) ?? []]) change();
    },
    watch: (name: string, changed: () => void) => {
      const key = 'extensions.zotero.' + name;
      const callbacks = observers.get(key) ?? new Set();
      callbacks.add(changed);
      observers.set(key, callbacks);
      return () => {
        callbacks.delete(changed);
        if (!callbacks.size) observers.delete(key);
      };
    },
  } satisfies PrefsBackend & Record<string, unknown>;
}

class FakeElement {
  disabled = false;
  /** An input's; a menulist has none. */
  type?: string;
  /** The eye ui/secret-rows.ts puts after a secret field; the lock reaches it through this. */
  nextElementSibling: FakeElement | null = null;
  attrs = new Map<string, string>();
  /** A description's text: the message line is one (issue #31). */
  textContent = '';
  listeners = new Map<string, Array<() => unknown>>();
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  addEventListener(type: string, fn: () => unknown) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }
  /** Fires the listeners; settles once every async one has. */
  fire(type: string) {
    return Promise.all((this.listeners.get(type) ?? []).map((fn) => fn()));
  }
}

/** A provider's groupbox: the fields the lock reaches. */
class FakeSection {
  constructor(public fields: FakeElement[]) {}
  querySelectorAll(_selector: string) {
    return this.fields;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The reading guard answers on a microtask even with nothing reading (issue #71): lets a handler get past it. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const enabledPref = (id: SwitchId) => `${PREF_PREFIX}${id}.enabled`;
const CONNECTED: CheckOutcome = { ok: true, message: 'Connected. 3 voices available.' };
const REFUSED: CheckOutcome = { ok: false, message: 'The server rejected the API key.' };

function setup(
  options: {
    prefs?: Record<string, unknown>;
    observe?: boolean;
    watchAccount?: (changed: () => void) => () => void;
    sharedPrefs?: ReturnType<typeof fakePrefs>;
    reading?: string[];
    protectedProvider?: string;
    check?: (id: SwitchId) => Promise<CheckOutcome>;
    /** The reading guard's question (issue #160); absent, the guard only refuses. */
    askToClose?: (message: string) => Promise<boolean>;
    /** The reading tabs are handed to the guard with a close each, which takes the tab off `reading`. */
    closable?: boolean;
    /** Why a switch cannot go on right now (issue #130); absent, every switch can. */
    blocked?: (id: SwitchId) => string | null;
  } = {},
) {
  const els = new Map<string, FakeElement>();
  const sections = new Map<string, FakeSection>();
  for (const id of SWITCH_IDS) {
    const ids = providerRowIds(id);
    els.set(ids.toggle, new FakeElement());
    els.set(ids.test, new FakeElement());
    els.set(ids.result, new FakeElement());
    // A secret field as the markup has it — an ordinary text box the
    // stylesheet covers — with the eye ui/secret-rows.ts puts after it
    const secret = new FakeElement();
    secret.type = 'text';
    secret.setAttribute('class', 'ztts-secret');
    const eye = new FakeElement();
    eye.setAttribute('class', REVEAL_CLASS);
    secret.nextElementSibling = eye;
    const field = new FakeElement();
    if (id === 'compatible') els.set('ztts-compatible-address', field);
    sections.set(ids.section, new FakeSection([field, secret]));
  }
  const doc = { getElementById: (id: string) => els.get(id) ?? sections.get(id) ?? null };
  const prefs = options.sharedPrefs ?? fakePrefs(options.prefs);
  const check = vi.fn(options.check ?? (async (_id: SwitchId) => CONNECTED));
  const onVoicesChanged = vi.fn();
  const warn = vi.fn((_message: string) => {});
  const onChecked = vi.fn((_id: SwitchId) => {});
  const onExternalSwitch = vi.fn((_id: SwitchId) => {});
  const reading = options.reading ?? [];
  const rows = initProviderRows(doc, {
    prefs,
    check,
    onVoicesChanged,
    loadModels: async () => [], loadFishModels: async () => ({ ok: false, reason: 'Not needed' }),
    onChecked,
    onExternalSwitch,
    ...(options.observe ? { watch: prefs.watch } : {}),
    watchAccount: options.watchAccount,
    readingTabs: () => reading,
    warn,
    ...(options.protectedProvider ? { affectedTabs: (changes: Record<string, string | number | boolean>) => affectedReading(flattenSettings(loadSettings(prefs)), changes,
      [{ title: 'Paper', voices: [{ id: options.protectedProvider + '::voice', provider: options.protectedProvider! }] }]) } : {}),
    ...(options.askToClose ? { askToClose: options.askToClose } : {}),
    ...(options.closable ? { affectedPlayers: () => reading.map((title) => ({ title, close: () => void reading.splice(reading.indexOf(title), 1) })) } : {}),
    ...(options.blocked ? { blocked: options.blocked } : {}),
  });
  const of = (id: SwitchId) => {
    const ids = providerRowIds(id);
    return {
      toggle: els.get(ids.toggle)!,
      test: els.get(ids.test)!,
      label: () => els.get(ids.toggle)!.attrs.get('label'),
      result: () => els.get(ids.result)!.textContent,
      /** The fields' disabled flags: all true while the provider is on. */
      locked: () => sections.get(ids.section)!.fields.map((f) => f.disabled),
      /** The section's masked field, revealed or not. */
      secret: () => sections.get(ids.section)!.fields.find((f) => f.getAttribute('class') === 'ztts-secret')!,
      enabled: () => prefs.store[enabledPref(id)],
    };
  };
  return { prefs, rows, check, onVoicesChanged, onChecked, onExternalSwitch, warn, of };
}

describe('initProviderRows', () => {
  it('lets an enabled OpenRouter change Model without changing the key or starting a pane check (#446)', async () => {
    const prefs = fakePrefs({ [enabledPref('openrouter')]: true, [PREF_PREFIX + 'openrouter.apiKey']: 'fixture' });
    const menu = Object.assign(new FakeElement(), { value: '', appendItem: vi.fn(), removeAllItems: vi.fn() });
    const check = vi.fn(async () => CONNECTED);
    const rows = initProviderRows({ getElementById: id => id === 'ztts-openrouter-model' ? menu : null }, {
      prefs, check, watch: prefs.watch, onVoicesChanged() {}, readingTabs: () => [], warn() {},
      loadModels: async () => [{ id: 'other', label: 'Other' }],
      loadFishModels: async () => ({ ok: false, reason: 'unused' }),
    });
    await settled();
    expect(menu.disabled).toBe(false);
    menu.value = 'other';
    await menu.fire('command');
    expect(prefs.get(PREF_PREFIX + 'openrouter.model')).toBe('other');
    expect(prefs.get(PREF_PREFIX + 'openrouter.apiKey')).toBe('fixture');
    expect(check).not.toHaveBeenCalled();
    rows.dispose();
  });

  // The Zotero section reads its credits again after a tier's check (issue #159)
  it('tells after every Test connection and every Enable check, passed or failed, and not on Disable', async () => {
    const t = setup({ check: async (id) => (id === 'zotero-premium' ? REFUSED : CONNECTED) });
    await t.of('zotero-standard').test.fire('command');
    expect(t.onChecked.mock.calls).toEqual([['zotero-standard']]);
    await t.of('zotero-premium').toggle.fire('command');
    expect(t.onChecked.mock.calls).toEqual([['zotero-standard'], ['zotero-premium']]);
    t.prefs.store[enabledPref('azure')] = true;
    t.rows.refresh();
    await t.of('azure').toggle.fire('command');
    await settled();
    expect(t.onChecked).toHaveBeenCalledTimes(2);
  });

  it('never rechecks an in-use provider after restore or disables one that starts during its check', async () => {
    const pending = deferred<CheckOutcome>();
    const options = { protectedProvider: 'azure', prefs: { [enabledPref('azure')]: true, [enabledPref('local')]: true }, check: () => pending.promise };
    const t = setup(options);
    const job = t.rows.verifyEnabled();
    expect(t.check.mock.calls.map(([id]) => id)).not.toContain('azure');
    options.protectedProvider = 'local';
    pending.resolve(REFUSED);
    const report = await job;
    expect(report).not.toContain('all working');
    expect(report).toContain('left Kokoro enabled after a failed check');
    expect(t.of('local').result()).toBe(REFUSED.message);
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
    expect(t.of('local').enabled()).toBe(true);
    expect(t.of('azure').enabled()).toBe(true);
  });
  it('changes an unused provider while protecting the one used by the reading session', async () => {
    const t = setup({ reading: ['Paper'], protectedProvider: 'azure', prefs: { [enabledPref('azure')]: true, [enabledPref('local')]: true } });
    await t.of('local').toggle.fire('command');
    expect(t.of('local').enabled()).toBe(false);
    await t.of('azure').toggle.fire('command');
    expect(t.of('azure').enabled()).toBe(true);
    expect(t.warn).toHaveBeenCalledTimes(1);
  });
  it('paints every switch from its pref on load: off is "Enable" with the fields open, on is "Disable" with them locked', () => {
    const t = setup({ prefs: { [enabledPref('azure')]: true } });
    expect(t.of('mimo').label()).toBe('Enable');
    expect(t.of('mimo').locked()).toEqual([false, false]);
    expect(t.of('azure').label()).toBe('Disable');
    expect(t.of('azure').locked()).toEqual([true, true]);
    expect(t.of('local').label()).toBe('Enable');
    expect(t.check).not.toHaveBeenCalled();
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  it('enabling runs the check, and switches on only once it passes: the pref, the label, the lock, and the voices listed again', async () => {
    const pending = deferred<CheckOutcome>();
    const t = setup({ check: () => pending.promise });
    const azure = t.of('azure');
    const clicked = azure.toggle.fire('command');
    await settled();
    expect(t.check).toHaveBeenCalledWith('azure', expect.objectContaining({ isCurrent: expect.any(Function) }));
    // While the check runs: no pref yet, both buttons held, the line says so
    expect(azure.enabled()).toBeUndefined();
    expect(azure.label()).toBe('Checking…');
    expect(azure.toggle.disabled).toBe(true);
    expect(azure.test.disabled).toBe(true);
    expect(azure.result()).toBe('Checking…');
    pending.resolve(CONNECTED);
    await clicked;
    expect(azure.enabled()).toBe(true);
    expect(azure.label()).toBe('Disable');
    expect(azure.toggle.disabled).toBe(false);
    expect(azure.test.disabled).toBe(false);
    expect(azure.locked()).toEqual([true, true]);
    expect(azure.result()).toBe('Connected. 3 voices available.');
    expect(t.onVoicesChanged).toHaveBeenCalledTimes(1);
  });

  it('a failed check leaves the provider off, with the message where Test connection writes its own', async () => {
    const t = setup({ check: async () => REFUSED });
    const azure = t.of('azure');
    await azure.toggle.fire('command');
    expect(azure.enabled()).toBeUndefined();
    expect(azure.label()).toBe('Enable');
    expect(azure.locked()).toEqual([false, false]);
    expect(azure.result()).toBe('The server rejected the API key.');
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  it('a check that throws reads as a failure, never as an unhandled rejection', async () => {
    const t = setup({ check: async () => Promise.reject(new Error('no such provider')) });
    const local = t.of('local');
    await local.toggle.fire('command');
    expect(local.enabled()).toBeUndefined();
    expect(local.label()).toBe('Enable');
    expect(local.result()).toBe('Connection failed: no such provider');
  });

  // Turning a provider on only adds voices to the open players' lists (issue #160)
  it('enables while a tab is reading without asking anything, the check and the write as ever', async () => {
    const askToClose = vi.fn(async (_message: string) => true);
    const t = setup({ reading: ['Deep learning'], askToClose, closable: true });
    await t.of('mimo').toggle.fire('command');
    expect(askToClose).not.toHaveBeenCalled();
    expect(t.warn).not.toHaveBeenCalled();
    expect(t.check).toHaveBeenCalledWith('mimo', expect.objectContaining({ isCurrent: expect.any(Function) }));
    expect(t.of('mimo').enabled()).toBe(true);
    expect(t.of('mimo').label()).toBe('Disable');
    expect(t.of('mimo').result()).toBe('Connected. 3 voices available.');
    expect(t.onVoicesChanged).toHaveBeenCalledTimes(1);
  });

  it('disabling switches off at once, unlocks the fields, clears the line, and lists the voices again', async () => {
    const t = setup({ prefs: { [enabledPref('mimo')]: true } });
    const mimo = t.of('mimo');
    expect(mimo.locked()).toEqual([true, true]);
    await mimo.test.fire('command');
    expect(mimo.result()).toBe('Connected. 3 voices available.');
    t.onVoicesChanged.mockClear();
    await mimo.toggle.fire('command');
    expect(mimo.enabled()).toBe(false);
    expect(mimo.label()).toBe('Enable');
    expect(mimo.locked()).toEqual([false, false]);
    // The last check's outcome no longer holds
    expect(mimo.result()).toBe('');
    expect(t.onVoicesChanged).toHaveBeenCalledTimes(1);
    expect(t.check).toHaveBeenCalledTimes(1);
    expect(t.warn).not.toHaveBeenCalled();
  });

  // Its voices stop being published: an open player keeps listing them and
  // the next one to open does not, which is the divergence issue #11 is about
  it('refuses to disable while a tab is reading: the provider stays on and the fields stay locked', async () => {
    const t = setup({ prefs: { [enabledPref('mimo')]: true }, reading: ['Deep learning'] });
    const mimo = t.of('mimo');
    await mimo.toggle.fire('command');
    expect(t.warn).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(mimo.enabled()).toBe(true);
    expect(mimo.label()).toBe('Disable');
    expect(mimo.locked()).toEqual([true, true]);
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  // A tab that starts reading while the check runs holds nothing back either
  it('writes a passed check even when a tab started reading during it', async () => {
    const pending = deferred<CheckOutcome>();
    const reading: string[] = [];
    const t = setup({ check: () => pending.promise, reading });
    const azure = t.of('azure');
    const clicked = azure.toggle.fire('command');
    await settled();
    reading.push('Deep learning');
    pending.resolve(CONNECTED);
    await clicked;
    expect(t.warn).not.toHaveBeenCalled();
    expect(azure.enabled()).toBe(true);
    expect(azure.label()).toBe('Disable');
    expect(azure.result()).toBe('Connected. 3 voices available.');
    expect(t.onVoicesChanged).toHaveBeenCalledTimes(1);
  });

  // Issue #160: Close and continue closes the listed players, and the switch follows
  it('disables once the user closes the listed players, and stays on after Cancel', async () => {
    const cancel = setup({ prefs: { [enabledPref('mimo')]: true }, reading: ['Deep learning'], askToClose: async () => false, closable: true });
    await cancel.of('mimo').toggle.fire('command');
    expect(cancel.of('mimo').enabled()).toBe(true);
    expect(cancel.of('mimo').label()).toBe('Disable');
    expect(cancel.onVoicesChanged).not.toHaveBeenCalled();
    const reading = ['Deep learning'];
    const askToClose = vi.fn(async (_message: string) => true);
    const close = setup({ prefs: { [enabledPref('mimo')]: true }, reading, askToClose, closable: true });
    await close.of('mimo').toggle.fire('command');
    expect(askToClose).toHaveBeenCalledWith(expect.stringContaining('Deep learning'));
    expect(reading).toEqual([]);
    expect(close.of('mimo').enabled()).toBe(false);
    expect(close.of('mimo').label()).toBe('Enable');
    expect(close.onVoicesChanged).toHaveBeenCalledTimes(1);
    expect(close.warn).not.toHaveBeenCalled();
  });

  it('Test connection probes without switching anything, and lists the voices again only for a provider that is on', async () => {
    const t = setup({ prefs: { [enabledPref('azure')]: true } });
    // Off: the outcome is shown, the pref and the fields stay as they are
    await t.of('mimo').test.fire('command');
    expect(t.of('mimo').result()).toBe('Connected. 3 voices available.');
    expect(t.of('mimo').enabled()).toBeUndefined();
    expect(t.of('mimo').label()).toBe('Enable');
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
    // On: the server may have come back, so the browser lists again
    await t.of('azure').test.fire('command');
    expect(t.of('azure').label()).toBe('Disable');
    expect(t.of('azure').locked()).toEqual([true, true]);
    expect(t.onVoicesChanged).toHaveBeenCalledTimes(1);
  });

  it('Test connection failing on a provider that is on shows the message and lists nothing again', async () => {
    const t = setup({ prefs: { [enabledPref('local')]: true }, check: async () => REFUSED });
    await t.of('local').test.fire('command');
    expect(t.of('local').result()).toBe('The server rejected the API key.');
    expect(t.of('local').enabled()).toBe(true);
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  it('holds both buttons while a check runs, and ignores clicks meanwhile', async () => {
    const pending = deferred<CheckOutcome>();
    const t = setup({ check: () => pending.promise });
    const local = t.of('local');
    const testing = local.test.fire('command');
    expect(local.result()).toBe('Testing…');
    expect(local.toggle.disabled).toBe(true);
    await local.toggle.fire('command');
    await local.test.fire('command');
    expect(t.check).toHaveBeenCalledTimes(1);
    pending.resolve(CONNECTED);
    await testing;
    expect(local.toggle.disabled).toBe(false);
    expect(local.test.disabled).toBe(false);
    expect(local.label()).toBe('Enable');
  });

  it('refresh repaints from the prefs, as after a settings restore', () => {
    const t = setup();
    t.prefs.set(enabledPref('local'), true);
    t.rows.refresh();
    expect(t.of('local').label()).toBe('Disable');
    expect(t.of('local').locked()).toEqual([true, true]);
    expect(t.of('mimo').label()).toBe('Enable');
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  // A field the user uncovered to edit it would stay in the clear once the
  // section is locked, with its eye greyed out and nothing able to cover it
  // again. Enabling covers it (issue #19).
  it('covers a revealed secret when the section locks', async () => {
    const t = setup();
    const secret = t.of('local').secret();
    secret.setAttribute(REVEALED_ATTRIBUTE, 'true');
    await t.of('local').toggle.fire('command');
    expect(t.of('local').enabled()).toBe(true);
    expect(secret.disabled).toBe(true);
    expect(secret.getAttribute(REVEALED_ATTRIBUTE)).toBeNull();
    expect(secret.nextElementSibling!.disabled).toBe(true);
  });

  it('covers it on refresh too, as after a settings restore turns a provider on', () => {
    const t = setup();
    const secret = t.of('local').secret();
    secret.setAttribute(REVEALED_ATTRIBUTE, 'true');
    t.prefs.set(enabledPref('local'), true);
    t.rows.refresh();
    expect(secret.getAttribute(REVEALED_ATTRIBUTE)).toBeNull();
    expect(secret.nextElementSibling!.disabled).toBe(true);
  });

  // Unlocked is the state you are in because you are editing the field:
  // the eye works there, and nothing here interferes
  it('leaves a revealed secret alone while the section is unlocked', async () => {
    const t = setup({ prefs: { [enabledPref('local')]: true } });
    const secret = t.of('local').secret();
    await t.of('local').toggle.fire('command');
    expect(t.of('local').enabled()).toBe(false);
    secret.setAttribute(REVEALED_ATTRIBUTE, 'true');
    t.rows.refresh();
    expect(secret.getAttribute(REVEALED_ATTRIBUTE)).toBe('true');
    expect(secret.nextElementSibling!.disabled).toBe(false);
  });

  // A restore writes the four switches straight to the prefs, so an enabled
  // provider can carry settings that were never checked on this machine
  // (issue #21). verifyEnabled is the commit point Enable would have been.
  describe('verifyEnabled, after a settings restore', () => {
    it('checks every provider the restored prefs turn on, and no others', async () => {
      const t = setup({ prefs: { [enabledPref('mimo')]: true, [enabledPref('azure')]: true } });
      await t.rows.verifyEnabled();
      expect(t.check.mock.calls.map(([id]) => id).sort()).toEqual(['azure', 'mimo']);
    });

    it('switches off a provider whose check fails, with the failure beside it', async () => {
      const t = setup({ prefs: { [enabledPref('azure')]: true }, check: async () => REFUSED });
      await t.rows.verifyEnabled();
      expect(t.of('azure').enabled()).toBe(false);
      expect(t.of('azure').label()).toBe('Enable');
      expect(t.of('azure').locked()).toEqual([false, false]);
      expect(t.of('azure').result()).toBe(REFUSED.message);
    });

    it('leaves a provider whose check passes on, with its message', async () => {
      const t = setup({ prefs: { [enabledPref('local')]: true } });
      await t.rows.verifyEnabled();
      expect(t.of('local').enabled()).toBe(true);
      expect(t.of('local').label()).toBe('Disable');
      expect(t.of('local').locked()).toEqual([true, true]);
      expect(t.of('local').result()).toBe(CONNECTED.message);
    });

    it('says which providers it turned off, and says so when none needed it', async () => {
      const bad = setup({ prefs: { [enabledPref('azure')]: true, [enabledPref('local')]: true }, check: async () => REFUSED });
      const said = await bad.rows.verifyEnabled();
      // Named as the Player names them (issue #193), the local engine by its name
      expect(said).toContain('Azure, Kokoro');
      expect(said).toMatch(/turned off/i);
      const ids = setup({ prefs: { [enabledPref('mimo')]: true, [enabledPref('compatible')]: true, [enabledPref('zotero-premium')]: true }, check: async () => REFUSED });
      const named = await ids.rows.verifyEnabled();
      expect(named).toContain('Xiaomi MiMo, OpenAI Compatible, Zotero Premium');
      expect(named).not.toMatch(/mimo,|compatible,|zotero-premium/);
      const good = setup({ prefs: { [enabledPref('local')]: true } });
      expect(await good.rows.verifyEnabled()).not.toMatch(/turned off/i);
      const none = setup();
      expect(await none.rows.verifyEnabled()).toBe('');
    });

    // A check that throws is a failed check, never an unhandled rejection
    it('treats a check that throws as a failure', async () => {
      const t = setup({
        prefs: { [enabledPref('azure')]: true },
        check: async () => {
          throw new Error('boom');
        },
      });
      await t.rows.verifyEnabled();
      expect(t.of('azure').enabled()).toBe(false);
      expect(t.of('azure').result()).toContain('boom');
    });

    it('lists the voices again only when a switch actually moved', async () => {
      const off = setup({ prefs: { [enabledPref('azure')]: true }, check: async () => REFUSED });
      await off.rows.verifyEnabled();
      expect(off.onVoicesChanged).toHaveBeenCalledTimes(1);
      const kept = setup({ prefs: { [enabledPref('azure')]: true } });
      await kept.rows.verifyEnabled();
      expect(kept.onVoicesChanged).not.toHaveBeenCalled();
    });

    it('holds the buttons while it runs and releases them after', async () => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ prefs: { [enabledPref('azure')]: true }, check: () => gate.promise });
      const done = t.rows.verifyEnabled();
      expect(t.of('azure').toggle.disabled).toBe(true);
      expect(t.of('azure').test.disabled).toBe(true);
      expect(t.of('azure').result()).toBe('Checking…');
      gate.resolve(CONNECTED);
      await done;
      expect(t.of('azure').toggle.disabled).toBe(false);
      expect(t.of('azure').test.disabled).toBe(false);
    });

    it('shares the result of an identical check already in flight', async () => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ prefs: { [enabledPref('azure')]: true }, check: () => gate.promise });
      const testing = t.of('azure').test.fire('command');
      const restore = t.rows.verifyEnabled();
      expect(t.check).toHaveBeenCalledTimes(1);
      gate.resolve(REFUSED);
      await Promise.all([testing, restore]);
      expect(t.of('azure').enabled()).toBe(false);
    });
  });

  describe('a switch that cannot go on yet: Zotero’s tiers without a Zotero account (issue #130)', () => {
    const NOT_SIGNED_IN = 'Not signed in to a Zotero account.';
    const zoteroOnly = (signedIn: () => boolean) => (id: SwitchId) => (id.startsWith('zotero-') && !signedIn() ? NOT_SIGNED_IN : null);

    it('greys Enable and says why on its line, leaving Test connection and every other switch alone', () => {
      const t = setup({ blocked: zoteroOnly(() => false) });
      expect(t.of('zotero-standard').label()).toBe('Enable');
      expect(t.of('zotero-standard').toggle.disabled).toBe(true);
      expect(t.of('zotero-standard').result()).toBe(NOT_SIGNED_IN);
      expect(t.of('zotero-standard').test.disabled).toBe(false);
      expect(t.of('zotero-premium').toggle.disabled).toBe(true);
      expect(t.of('azure').toggle.disabled).toBe(false);
      expect(t.of('azure').result()).toBe('');
    });

    it('keeps Disable pressable on a tier already on, the reason beside it', async () => {
      const t = setup({ prefs: { [enabledPref('zotero-standard')]: true }, blocked: zoteroOnly(() => false) });
      expect(t.of('zotero-standard').label()).toBe('Disable');
      expect(t.of('zotero-standard').toggle.disabled).toBe(false);
      expect(t.of('zotero-standard').result()).toBe(NOT_SIGNED_IN);
      await t.of('zotero-standard').toggle.fire('command');
      expect(t.of('zotero-standard').enabled()).toBe(false);
      expect(t.of('zotero-standard').toggle.disabled).toBe(true);
      expect(t.of('zotero-standard').result()).toBe(NOT_SIGNED_IN);
    });

    it('refresh follows the answer: Enable pressable again and the reason gone once it no longer holds, and back when it holds again', () => {
      let signedIn = false;
      const t = setup({ blocked: zoteroOnly(() => signedIn) });
      signedIn = true;
      t.rows.refresh();
      expect(t.of('zotero-standard').toggle.disabled).toBe(false);
      expect(t.of('zotero-standard').result()).toBe('');
      signedIn = false;
      t.rows.refresh();
      expect(t.of('zotero-standard').toggle.disabled).toBe(true);
      expect(t.of('zotero-standard').result()).toBe(NOT_SIGNED_IN);
    });

    it('leaves a line that no longer shows the reason when the reason goes', async () => {
      let signedIn = false;
      const t = setup({ blocked: zoteroOnly(() => signedIn) });
      signedIn = true;
      t.rows.refresh();
      await t.of('zotero-standard').test.fire('command');
      expect(t.of('zotero-standard').result()).toBe(CONNECTED.message);
      t.rows.refresh();
      expect(t.of('zotero-standard').result()).toBe(CONNECTED.message);
    });

    it('a command that reaches a greyed Enable runs no check and writes nothing', async () => {
      const t = setup({ blocked: zoteroOnly(() => false) });
      await t.of('zotero-standard').toggle.fire('command');
      await settled();
      expect(t.check).not.toHaveBeenCalled();
      expect(t.of('zotero-standard').enabled()).toBeUndefined();
      expect(t.of('zotero-standard').toggle.disabled).toBe(true);
    });
  });

  describe('a check owns only the settings it examined (#214)', () => {
    it.each(['toggle', 'test'] as const)('locks the fields and secret reveal while %s checks, including after a refresh', async action => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ check: () => gate.promise });
      const row = t.of('compatible');
      row.secret().setAttribute(REVEALED_ATTRIBUTE, 'true');
      const checking = row[action].fire('command');
      t.rows.refresh();
      expect(row.locked()).toEqual([true, true]);
      expect(row.secret().getAttribute(REVEALED_ATTRIBUTE)).toBeNull();
      expect(row.secret().nextElementSibling!.disabled).toBe(true);
      gate.resolve(REFUSED);
      await checking;
      expect(row.locked()).toEqual([false, false]);
      expect(row.secret().nextElementSibling!.disabled).toBe(false);
    });

    it.each(['baseURL', 'apiKey', 'model', 'voices', 'headers'])('rejects an Enable when its %s changes, without echoing the setting', async field => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ check: () => gate.promise });
      const checking = t.of('compatible').toggle.fire('command');
      t.prefs.set(PREF_PREFIX + 'compatible.' + field, 'changed-value');
      gate.resolve(CONNECTED);
      await checking;
      expect(t.of('compatible').enabled()).not.toBe(true);
      expect(t.of('compatible').result()).toMatch(/settings changed.*check again/i);
      expect(t.of('compatible').result()).not.toContain('changed-value');
      expect(t.onVoicesChanged).not.toHaveBeenCalled();
    });

    it('ignores changes to another provider and to reading settings', async () => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ check: () => gate.promise });
      const checking = t.of('compatible').toggle.fire('command');
      t.prefs.set(PREF_PREFIX + 'azure.region', 'another-region');
      t.prefs.set(PREF_PREFIX + 'readAloud.speedPercent', 150);
      gate.resolve(CONNECTED);
      await checking;
      expect(t.of('compatible').enabled()).toBe(true);
    });

    it.each([CONNECTED, REFUSED])('does not let a stale restore check overwrite newer settings ($ok)', async outcome => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ prefs: { [enabledPref('compatible')]: true }, check: () => gate.promise });
      const checking = t.rows.verifyEnabled();
      t.prefs.set(PREF_PREFIX + 'compatible.model', 'new-model');
      gate.resolve(outcome);
      const message = await checking;
      expect(t.of('compatible').enabled()).toBe(true);
      expect(t.of('compatible').result()).toMatch(/settings changed.*check again/i);
      expect(message).toMatch(/settings changed.*check again/i);
      expect(t.onVoicesChanged).not.toHaveBeenCalled();
    });
  });

  describe('observed switches (#215)', () => {
    it.each(SWITCH_IDS)('repaints an external change to %s without running a check', id => {
      const t = setup({ observe: true, prefs: { [enabledPref(id)]: true } });
      t.prefs.set(enabledPref(id), false);
      expect(t.of(id).label()).toBe('Enable');
      expect(t.of(id).locked()).toEqual([false, false]);
      expect(t.onExternalSwitch).toHaveBeenCalledExactlyOnceWith(id);
      expect(t.check).not.toHaveBeenCalled();
    });

    it('does not duplicate refresh callbacks for its own writes, including restore verification', async () => {
      const t = setup({ observe: true });
      await t.of('compatible').toggle.fire('command');
      await t.of('compatible').toggle.fire('command');
      expect(t.onVoicesChanged).toHaveBeenCalledTimes(2);
      expect(t.onExternalSwitch).not.toHaveBeenCalled();
      const restored = setup({ observe: true, prefs: { [enabledPref('compatible')]: true, [enabledPref('azure')]: true }, check: async () => REFUSED });
      await restored.rows.verifyEnabled();
      expect(restored.onVoicesChanged).toHaveBeenCalledTimes(1);
      expect(restored.onExternalSwitch).not.toHaveBeenCalled();
    });

    it('keeps a busy section locked after an external Disable and discards its old success', async () => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ observe: true, prefs: { [enabledPref('compatible')]: true }, check: () => gate.promise });
      const checking = t.of('compatible').test.fire('command');
      t.prefs.set(enabledPref('compatible'), false);
      expect(t.of('compatible').locked()).toEqual([true, true]);
      expect(t.of('compatible').toggle.disabled).toBe(true);
      gate.resolve(CONNECTED);
      await checking;
      expect(t.of('compatible').label()).toBe('Enable');
      expect(t.of('compatible').result()).toMatch(/settings changed.*check again/i);
      expect(t.onVoicesChanged).not.toHaveBeenCalled();
    });

    it('checks identity in the committing continuation, not before the last await', async () => {
      const gate = deferred<CheckOutcome>();
      const t = setup({ check: () => gate.promise });
      const checking = t.of('compatible').toggle.fire('command');
      gate.resolve(CONNECTED);
      await Promise.resolve();
      t.prefs.set(PREF_PREFIX + 'compatible.baseURL', 'https://changed.example');
      await checking;
      expect(t.of('compatible').enabled()).not.toBe(true);
      expect(t.of('compatible').result()).toMatch(/settings changed.*check again/i);
    });

    it('does not enable a tier after the account signs out during its check', async () => {
      const gate = deferred<CheckOutcome>();
      let signedIn = true;
      const t = setup({ check: () => gate.promise, blocked: () => signedIn ? null : 'Not signed in.' });
      const checking = t.of('zotero-premium').toggle.fire('command');
      signedIn = false;
      gate.resolve(CONNECTED);
      await checking;
      expect(t.of('zotero-premium').enabled()).not.toBe(true);
      expect(t.of('zotero-premium').toggle.disabled).toBe(true);
    });
  });

  it('tolerates a pane without the sections', () => {
    const doc = { getElementById: () => null };
    const deps = { prefs: fakePrefs(), check: vi.fn(async () => CONNECTED), loadModels: async () => [], loadFishModels: async () => ({ ok: false as const, reason: 'Not needed' }), onVoicesChanged: vi.fn(), readingTabs: () => [], warn: vi.fn() };
    expect(() => initProviderRows(doc, deps).refresh()).not.toThrow();
  });
});


it('keeps the address locked until the transferred key is cleared (#306)', () => {
  const t = setup({ observe: true, prefs: {
    [PREF_PREFIX + 'compatible.officialKey']: true,
    [PREF_PREFIX + 'compatible.apiKey']: 'test',
  } });
  const row = t.of('compatible');
  expect(row.locked()).toEqual([true, false]);
  expect(row.result()).toContain('Clear the transferred');
  t.prefs.set(PREF_PREFIX + 'compatible.apiKey', '');
  expect(row.locked()).toEqual([false, false]);
  expect(row.result()).toBe('');
  expect(t.prefs.get(PREF_PREFIX + 'compatible.officialKey')).toBe(false);
});

describe('restored settings own their verification (#332)', () => {
  it('records a failed restore check even after closing the pane', async () => {
    const gate = deferred<CheckOutcome>();
    const t = setup({ prefs: { [enabledPref('local')]: true }, check: () => gate.promise });
    const checking = t.rows.verifyEnabled();
    t.rows.dispose();
    gate.resolve(REFUSED);
    await checking;
    expect(t.of('local').enabled()).toBe(false);
    expect(t.onVoicesChanged).not.toHaveBeenCalled();
  });

  it('checks a new restored address while ignoring the old test result', async () => {
    const old = deferred<CheckOutcome>();
    const t = setup();
    t.check.mockReturnValueOnce(old.promise).mockResolvedValueOnce(REFUSED);
    const testing = t.of('local').test.fire('command');
    t.prefs.set(PREF_PREFIX + 'local.baseURL', 'https://unavailable.example/');
    t.prefs.set(enabledPref('local'), true);
    const restoring = t.rows.verifyEnabled();
    old.resolve(CONNECTED);
    await Promise.all([testing, restoring]);
    expect(t.check).toHaveBeenCalledTimes(2);
    expect(t.of('local').enabled()).toBe(false);
    expect(t.of('local').result()).toBe(REFUSED.message);
  });
});

describe('restore verification across Settings windows (#459)', () => {
  it.each(['re-enable', 'replace and restore key', 'unrelated edit'])('handles a later %s', async edit => {
    const key = PREF_PREFIX + 'openrouter.apiKey';
    const sharedPrefs = fakePrefs({ [enabledPref('openrouter')]: true, [key]: 'fixture' });
    const old = deferred<CheckOutcome>();
    const first = setup({ sharedPrefs, observe: true, check: () => old.promise });
    const verification = first.rows.verifyEnabled();
    first.rows.dispose();
    const second = setup({ sharedPrefs, observe: true });
    const row = second.of('openrouter');
    if (edit === 're-enable') {
      await row.toggle.fire('command');
      expect(row.enabled()).toBe(false);
      await row.toggle.fire('command');
      expect(second.check.mock.calls.map(([id]) => id)).toEqual(['openrouter']);
    } else if (edit === 'replace and restore key') {
      sharedPrefs.set(key, 'other');
      sharedPrefs.set(key, 'fixture');
    } else {
      sharedPrefs.set(PREF_PREFIX + 'fish.model', 's3-pro');
    }
    expect(row.enabled()).toBe(true);
    old.resolve(REFUSED);
    await verification;
    expect(row.enabled()).toBe(edit !== 'unrelated edit');
    expect(row.label()).toBe(edit === 'unrelated edit' ? 'Enable' : 'Disable');
    second.rows.dispose();
    expect(sharedPrefs.observers.size).toBe(0);
  });
});

describe('key-only check feedback (#464)', () => {
  it.each(['fish', 'mimo', 'openrouter'] as const)('invalidates only completed %s feedback', async id => {
    const key = PREF_PREFIX + id + '.apiKey';
    const t = setup({ prefs: { [key]: 'fixture' }, observe: true });
    const row = t.of(id);
    const gate = deferred<CheckOutcome>();
    t.check.mockReturnValueOnce(gate.promise);
    const pending = row.test.fire('command');
    t.prefs.set(key, 'changed');
    expect(row.result()).toBe('Testing…');
    gate.resolve(CONNECTED);
    await pending;
    expect(row.result()).toMatch(/settings changed/i);
    await row.test.fire('command');
    expect(row.result()).toBe(CONNECTED.message);
    t.prefs.set(PREF_PREFIX + 'azure.apiKey', 'unrelated');
    expect(row.result()).toBe(CONNECTED.message);
    t.prefs.set(key, '');
    expect(row.result()).toBe('');
    expect(t.check).toHaveBeenCalledTimes(2);
    t.rows.dispose();
    expect(t.prefs.observers.size).toBe(0);
  });

  it('keeps the reason a Provider is blocked', () => {
    const t = setup({ observe: true, blocked: () => 'Unavailable' });
    t.prefs.set(PREF_PREFIX + 'openrouter.apiKey', 'replacement');
    expect(t.of('openrouter').result()).toBe('Unavailable');
    t.rows.dispose();
  });
});

it.each(['restore', 'test', 'failed test', 'other Provider'])('settles an unchanged restore after a newer %s in another pane (#586)', async action => {
  const sharedPrefs = fakePrefs({ [enabledPref('compatible')]: true });
  const old = deferred<CheckOutcome>();
  const first = setup({ sharedPrefs, observe: true, check: () => old.promise });
  const pending = first.rows.verifyEnabled();
  first.rows.dispose();
  const second = setup({ sharedPrefs, observe: true });
  if (action === 'restore') await second.rows.verifyEnabled();
  else {
    if (action === 'failed test') second.check.mockResolvedValueOnce(REFUSED);
    await second.of(action === 'other Provider' ? 'azure' : 'compatible').test.fire('command');
  }
  old.resolve(REFUSED);
  await pending;
  const kept = action === 'restore' || action === 'test';
  expect(second.of('compatible').enabled()).toBe(kept);
  expect(second.of('compatible').label()).toBe(kept ? 'Disable' : 'Enable');
  second.rows.dispose();
  expect(sharedPrefs.observers.size).toBe(0);
});

describe('completed checks follow their inputs (#593)', () => {
  it.each([
    ['compatible', 'apiKey'], ['compatible', 'model'], ['compatible', 'voices'], ['compatible', 'headers'],
    ['local', 'baseURL'], ['local', 'headers'], ['fishspeech', 'baseURL'], ['fishspeech', 'headers'],
    ['azure', 'region'], ['azure', 'voice'], ['azure', 'apiKey'], ['cloudflare', 'accountId'],
    ['cloudflare', 'apiToken'], ['speechify', 'apiKey'],
  ] as const)('clears the previous outcome when %s.%s changes', async (id, field) => {
    const t = setup({ observe: true });
    const row = t.of(id);
    await row.test.fire('command');
    t.prefs.set(PREF_PREFIX + 'readAloud.volume', 80);
    expect(row.result()).toBe(CONNECTED.message);
    t.prefs.set(PREF_PREFIX + id + '.' + field, 'changed');
    expect(row.result()).toBe('');
    expect(t.check).toHaveBeenCalledOnce();
    t.rows.dispose();
    expect(t.prefs.observers.size).toBe(0);
  });

  it.each(['fish', 'openrouter', 'mimo'] as const)('keeps %s key feedback across a Model change', async id => {
    const t = setup({ observe: true });
    await t.of(id).test.fire('command');
    t.prefs.set(PREF_PREFIX + id + '.model', 'changed');
    expect(t.of(id).result()).toBe(CONNECTED.message);
  });
});

it('distinguishes protected and disabled Providers in a failed restore (#599)', async () => {
  const gate = deferred<CheckOutcome>();
  const options = {
    protectedProvider: 'fish',
    prefs: { [enabledPref('compatible')]: true, [enabledPref('azure')]: true },
    check: () => gate.promise,
  };
  const t = setup(options);
  const pending = t.rows.verifyEnabled();
  options.protectedProvider = 'compatible';
  gate.resolve(REFUSED);
  const report = await pending;
  expect(report).toContain('Turned off Azure');
  expect(report).toContain('left OpenAI Compatible enabled after a failed check');
  expect(t.of('compatible').enabled()).toBe(true);
  expect(t.of('azure').enabled()).toBe(false);
  expect(t.onVoicesChanged).toHaveBeenCalledOnce();
});

it.each(['disable', 'replacement check', 'reading', 'unchanged'])('limits restore reverification to the affected account after %s (#648)', async action => {
  const first = deferred<CheckOutcome>();
  const sharedPrefs = fakePrefs({ [enabledPref('zotero-premium')]: true, [enabledPref('compatible')]: true });
  const listeners = new Set<() => void>();
  const options = {
    sharedPrefs, observe: true, protectedProvider: 'azure',
    watchAccount: (changed: () => void) => { listeners.add(changed); return () => listeners.delete(changed); },
    check: async (id: SwitchId) => id === 'compatible' ? CONNECTED : first.promise,
  };
  const t = setup(options);
  const restore = t.rows.verifyEnabled();
  if (action !== 'unchanged') for (const changed of listeners) changed();
  if (action === 'disable') sharedPrefs.set(enabledPref('zotero-premium'), false);
  if (action === 'replacement check') {
    t.rows.dispose();
    const next = setup({ sharedPrefs, observe: true });
    await next.of('zotero-premium').test.fire('command');
    next.rows.dispose();
  }
  if (action === 'reading') options.protectedProvider = 'zotero-premium';
  first.resolve(REFUSED);
  const report = await restore;
  expect(t.check.mock.calls.filter(([id]) => id === 'compatible')).toHaveLength(1);
  expect(t.check.mock.calls.filter(([id]) => id === 'zotero-premium')).toHaveLength(action === 'reading' ? 2 : 1);
  expect(t.of('zotero-premium').enabled()).toBe(action === 'reading' || action === 'replacement check');
  if (action === 'reading') expect(report).toContain('left Zotero Premium enabled');
  expect(listeners.size).toBe(0);
});
