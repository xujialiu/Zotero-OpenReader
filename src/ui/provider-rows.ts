import type { ListedModel } from '../core/providers/model-list';
import { sentences, t } from '../core/l10n';
import type { FishModelList } from '../core/providers/fish';
import { DEFAULTS, isZoteroSwitch, loadSettings, PREF_PREFIX, SWITCH_IDS, type PrefsBackend, type SwitchId } from '../core/settings';
import type { SyncProviderCheck } from '../core/settings-sync-transport';
import { providerNaming } from '../read-aloud/catalog';
import { switchLabel } from '../read-aloud/voice-catalog';
import { refuseWhileReading, type ReadingGuardDeps } from './reading-guard';
import { isSecretField, setSecretLocked } from './secret-rows';
import { initFishVoiceSources } from './fish-voice-sources';
import { initModelMenu, modelOption, type ModelSection, type ModelOption } from './model-menu';
import { fishModelOptions } from './fish-model-rows';

/**
 * Provider settings own the enabled/checking lock and the nested Fish
 * Model and voice-source controls. Callers refresh and dispose the group;
 * field restrictions and repaint order stay inside this module (issue #230).
 *
 * The switch of each provider section, and of Zotero's two tiers (issue
 * #111, rows of the Zotero section wired the same way, with no fields to
 * lock): one button, "Enable" or "Disable".
 * Enable is a commit point — the provider's connection check (the very one
 * Test connection runs, prefs-pane.ts checkProvider) has to pass before
 * the pref goes on. Credentials stay locked while enabled. The three
 * Providers with automatic Model menus can change Model after the check. The outcome is written where Test
 * connection writes its own; a failed check leaves the provider off, with
 * the message.
 *
 * Disable is checked against all current reading sessions (#121). An
 * unused provider may go off; the provider of a playing or paused voice
 * stays on unless the guard's Close and continue closes those players
 * first (#160). Enable is never checked: it only adds voices.
 *
 * Test connection probes without committing. Every check holds the fields
 * until it finishes; then an off section is editable again, with its Model
 * suggestions. An on section lists voices again after a passing check.
 * Results belong to the settings checked, never to a later edit (#214).
 *
 * A switch that cannot go on yet — Zotero's two tiers while no Zotero
 * account is signed in (issue #130) — has its Enable greyed and the reason
 * on its line; one already on can still be switched off. The answer is
 * asked at every paint, so refresh() follows a sign-in.
 */

export interface CheckOutcome {
  ok: boolean;
  message: string;
  models?: string[];
  modelOptions?: ListedModel[];
}

export interface ProviderRowsDeps extends ReadingGuardDeps {
  prefs: PrefsBackend;
  /** The provider's connection check as Test connection runs it, on the prefs as they are; bounded, never hanging. */
  check(id: SwitchId, check: SyncProviderCheck): Promise<CheckOutcome>;
  newAbortController?(): AbortController | null;
  /** A provider went on or off, or one that is on was checked again: the voice browser lists again. */
  onVoicesChanged(): void;
  /**
   * A provider's switch was just written, with its new value. The system
   * provider uses it to hide Zotero's own copies of the very voices it has
   * begun publishing, and to keep a choice that named one of them
   * (ui/prefs-pane.ts).
   */
  onSwitched?(id: SwitchId, on: boolean): void;
  /** The existing bounded, cached Fish Model list; reading it requests no synthesis. */
  loadFishModels(force?: boolean): Promise<FishModelList>;
  loadModels(id: 'mimo' | 'openrouter'): Promise<ModelOption[]>;
  /** Pref names are relative to extensions.zotero, as in Zotero.Prefs.registerObserver. */
  watch?(name: string, changed: () => void): () => void;
  /** A tier check belongs to one Zotero account, even across a quick sign-out and sign-in. */
  watchAccount?(changed: () => void): () => void;
  /** A switch changed outside these rows: refresh the pane's catalog and account information. */
  onExternalSwitch?(id: SwitchId): void;
  /** Why the switch cannot go on right now, or null when it can. Absent, every switch can. */
  blocked?(id: SwitchId): string | null;
  /** A Test connection's or an Enable's check has just finished, passed or failed: the Zotero section reads its credits again (issue #159). */
  onChecked?(id: SwitchId): void;
}

export interface ProviderRows {
  refresh(): void;
  verifyEnabled(skipped?: readonly SwitchId[]): Promise<string>;
  dispose(): void;
}

type CheckedOutcome = CheckOutcome & { stale?: boolean; recheckAccount?: boolean };

/** The section's elements: the groupbox holding the fields, the switch, Test connection, and the line both write to. */
export function providerRowIds(id: SwitchId): { section: string; toggle: string; test: string; result: string } {
  return { section: `ztts-provider-${id}`, toggle: `ztts-enable-${id}`, test: `ztts-test-${id}`, result: `ztts-test-result-${id}` };
}

/** The section's fields: every input and the Server dropdown — the buttons are not among them. */
const FIELDS_SELECTOR = 'input, menulist, checkbox';

// One Provider switch across all Settings windows. Identical restores and
// successful retests need not write a preference for an observer to see (#586).
let checkSequence = 0;
const latestVerification = new Map<SwitchId, number>();

export function initProviderRows(
  doc: { getElementById(id: string): any },
  deps: ProviderRowsDeps,
): ProviderRows {
  const pref = (id: SwitchId) => `${PREF_PREFIX}${id}.enabled`;
  const enabled = (id: SwitchId) => deps.prefs.get(pref(id)) === true;
  // A restore can take ownership of a matching probe without repeating a billed request.
  const busy = new Map<SwitchId, {
    check: SyncProviderCheck;
    controller?: AbortController | null;
    result: Promise<CheckOutcome>;
    restoring: boolean;
    invalidate(): void;
  }>();
  const writing = new Set<SwitchId>();
  const stops: Array<() => void> = [];
  let disposed = false;
  const locked = (id: SwitchId): boolean => disposed || enabled(id) || busy.has(id);
  const setEnabled = (id: SwitchId, on: boolean): void => {
    writing.add(id);
    try {
      deps.prefs.set(pref(id), on);
    } finally {
      writing.delete(id);
    }
  };

  const elements = (id: SwitchId) => {
    const ids = providerRowIds(id);
    return {
      section: doc.getElementById(ids.section),
      toggle: doc.getElementById(ids.toggle),
      test: doc.getElementById(ids.test),
      result: doc.getElementById(ids.result),
    };
  };
  /** The line beside the buttons, written as text: a description's `value` never wraps (issue #31). */
  const say = (id: SwitchId, text: string) => {
    const line = elements(id).result;
    if (line) line.textContent = text;
  };
  const fields = (id: SwitchId): any[] => Array.from(elements(id).section?.querySelectorAll?.(FIELDS_SELECTOR) ?? []);
  /** The reason each blocked switch shows on its line, so it can leave once it no longer holds. */
  const shown = new Map<SwitchId, string>();
  const blocked = (id: SwitchId): string | null => deps.blocked?.(id) ?? null;

  /**
   * The switch and the fields as the pref says: on is "Disable" with the
   * fields locked, off is "Enable" with them open for editing — greyed
   * while the switch cannot go on, with the reason on its line.
   */
  function paint(id: SwitchId): void {
    if (disposed) return;
    const { toggle, test, result } = elements(id);
    const on = enabled(id);
    const checking = busy.has(id);
    const reason = blocked(id);
    toggle?.setAttribute('label', checking ? t('ztts-switch-checking') : on ? t('ztts-switch-disable') : t('ztts-switch-enable'));
    if (toggle) toggle.disabled = checking || (!on && reason !== null);
    if (test) test.disabled = checking;
    if (!checking && reason !== null) {
      say(id, reason);
      shown.set(id, reason);
    } else if (!checking && shown.has(id)) {
      // Only the reason leaves: a line written since it was shown stays
      if (result?.textContent === shown.get(id)) say(id, '');
      shown.delete(id);
    }
    for (const field of fields(id)) {
      field.disabled = locked(id);
      // A secret the user uncovered to edit it would stay in the clear behind
      // the lock, with its eye greyed out and nothing able to cover it again
      // (issue #19). So locking covers it: while a provider is on, its
      // secrets cannot be read at all.
      if (isSecretField(field)) setSecretLocked(field, locked(id));
    }
    // The generic field lock and Fish's Manual voices restriction are one
    // paint, including checks and external switch/account changes.
    if (id === 'fish') fishVoiceSources.refresh();
    if (id === 'openrouter') routerFishSources.refresh();
    if (id === 'fish' || id === 'mimo' || id === 'openrouter') modelMenus[id].paint();
    if (id === 'compatible') {
      const address = doc.getElementById('ztts-compatible-address');
      const bound = deps.prefs.get(PREF_PREFIX + 'compatible.officialKey') === true && !!deps.prefs.get(PREF_PREFIX + 'compatible.apiKey');
      if (address) address.disabled = locked(id) || bound;
      if (!locked(id) && bound && !result?.textContent) say(id, t('ztts-compatible-address-locked'));
      if (!bound && result?.textContent === t('ztts-compatible-address-locked')) say(id, '');
    }
  }

  async function probe(id: SwitchId, check: SyncProviderCheck): Promise<CheckOutcome> {
    try {
      return await deps.check(id, check);
    } catch (e) {
      return { ok: false, message: t('ztts-connection-failed', { detail: e instanceof Error ? e.message : String(e) }) };
    }
  }

  // Only the latest caller owns the lock and can commit the result. Check
  // settings in its continuation, immediately before writing (#214, #332).
  function run(id: SwitchId, progress: string, restoring = false) {
    const previous = busy.get(id);
    const reuse = previous?.check.isCurrent() ? previous : null;
    const controller = reuse ? reuse.controller : deps.newAbortController?.();
    const snapshot = () => JSON.stringify(loadSettings(deps.prefs)[id]);
    const checked = snapshot();
    const reason = blocked(id);
    // A restore may outlive its pane. A newer Disable and Enable can
    // leave the same snapshot, so watch this section until commit (#459).
    let edited = false;
    const invalidate = () => {
      edited = true;
      controller?.abort();
    };
    const watch = deps.watch;
    const observers = restoring && watch
      ? Object.keys(DEFAULTS[id]).map(field => watch(`zotero-tts.${id}.${field}`, invalidate))
      : [];
    let accountChanged = false;
    if (isZoteroSwitch(id) && deps.watchAccount) {
      observers.push(deps.watchAccount(() => { accountChanged = true; }));
    }
    const sequence = ++checkSequence;
    const settingsCurrent = () => (latestVerification.get(id) ?? 0) <= sequence && !edited && snapshot() === checked;
    const current = () => (restoring || !disposed) && settingsCurrent() && !accountChanged && blocked(id) === reason;
    if (restoring) latestVerification.set(id, sequence);
    // A matching restore takes over the in-flight request, including the
    // permission to submit speech after the list arrives (#332, #682).
    const check = reuse?.check ?? { isCurrent: current, signal: controller?.signal };
    if (reuse) check.isCurrent = current;
    const job = { check, controller, restoring, invalidate, result: reuse?.result ?? probe(id, check) };
    busy.set(id, job);
    paint(id);
    if (!disposed) say(id, progress);
    return job.result.then(outcome => (): CheckedOutcome | null => {
      for (const stop of observers) stop();
      if (busy.get(id) !== job) return null;
      busy.delete(id);
      if (current()) {
        // A failed Test connection alone cannot take over the restore's duty to switch off.
        if (outcome.ok) latestVerification.set(id, sequence);
        if (!disposed && id === 'mimo' && outcome.ok && outcome.models) {
          modelMenus.mimo.listed((outcome.modelOptions ?? outcome.models.map(id => ({ id }))).map(m => modelOption(m)));
        }
        return outcome;
      }
      return { ok: false, stale: true, message: t('ztts-provider-settings-changed'),
        recheckAccount: restoring && accountChanged && settingsCurrent() };
    });
  }

  async function onToggle(id: SwitchId): Promise<void> {
    if (disposed || busy.has(id)) return;
    if (enabled(id)) {
      if (await refuseWhileReading(deps, { [`${id}.enabled`]: false }) || disposed) return;
      setEnabled(id, false);
      deps.onSwitched?.(id, false);
      // The last check's "Connected…" beside an Enable button would read as
      // if it still held; cleared first, so a reason Enable is greyed for stands
      say(id, '');
      paint(id);
      deps.onVoicesChanged();
      return;
    }
    // Greyed, so only a command sent past the button lands here
    if (blocked(id) !== null) {
      paint(id);
      return;
    }
    // Never asked: turning a provider on only adds voices to the open
    // players' lists, which refresh without touching the reading (issue #160)
    const completed = await run(id, t('ztts-switch-checking'));
    const outcome = completed();
    if (disposed || !outcome) return;
    say(id, outcome.message);
    if (outcome.ok) {
      setEnabled(id, true);
      deps.onSwitched?.(id, true);
    }
    paint(id);
    deps.onChecked?.(id);
    if (outcome.ok) deps.onVoicesChanged();
  }

  async function onTest(id: SwitchId): Promise<void> {
    if (disposed || busy.has(id)) return;
    const completed = await run(id, t('ztts-switch-testing'));
    const outcome = completed();
    if (disposed || !outcome) return;
    say(id, outcome.message);
    paint(id);
    deps.onChecked?.(id);
    if (outcome.ok && enabled(id)) deps.onVoicesChanged();
  }

  // A disabled Fish section can still supply an active OpenRouter voice.
  // An automatic preference binding would write before the guard runs.
  const fishKey = doc.getElementById('ztts-fish-api-key');
  if (fishKey) {
    const name = PREF_PREFIX + 'fish.apiKey';
    const current = () => String(deps.prefs.get(name) ?? '');
    let revision = 0;
    const refreshKey = () => { ++revision; fishKey.value = current(); };
    const edit = async () => {
      const before = current(), value = fishKey.value, request = ++revision;
      if (locked('fish') || value === before) { refreshKey(); return; }
      const refused = await refuseWhileReading(deps, { 'fish.apiKey': value });
      if (disposed || request !== revision) return;
      if (!refused && !locked('fish') && current() === before) deps.prefs.set(name, value);
      refreshKey();
    };
    refreshKey();
    fishKey.addEventListener('input', edit);
    const stop = deps.watch?.('zotero-tts.fish.apiKey', refreshKey);
    stops.push(() => { stop?.(); fishKey.removeEventListener?.('input', edit); });
  }

  const fishVoiceSources = initFishVoiceSources(doc, {
    prefs: deps.prefs,
    locked: () => locked('fish'),
    watch: deps.watch,
  });
  const routerFishSources = initFishVoiceSources(doc, {
    prefs: deps.prefs,
    locked: () => disposed || busy.has('openrouter'),
    refuse: changes => refuseWhileReading(deps, changes),
    changed: () => { if (enabled('openrouter')) deps.onExternalSwitch?.('openrouter'); },
    watch: deps.watch,
  }, 'openrouter');
  function setupMenu(id: ModelSection) {
    return initModelMenu(doc, id, {
      prefs: deps.prefs,
      initial: id === 'fish' ? fishModelOptions('', null) : [],
      checking: () => disposed || busy.has(id),
      onRetrySuccess: () => { if (enabled(id)) deps.onVoicesChanged(); },
      refuse: changes => refuseWhileReading(deps, changes),
      changed: () => { if (enabled(id)) deps.onExternalSwitch?.(id); },
      watch: deps.watch,
      load: async force => {
        if (id === 'fish') {
          const list = await deps.loadFishModels(force);
          if (!list.ok) throw new Error(list.reason);
          return fishModelOptions('', list);
        }
        return deps.loadModels(id);
      },
    });
  }
  const modelMenus = { fish: setupMenu('fish'), mimo: setupMenu('mimo'), openrouter: setupMenu('openrouter') };

  const keyWatch = deps.watch?.('zotero-tts.compatible.apiKey', () => {
    if (!deps.prefs.get(PREF_PREFIX + 'compatible.apiKey') && deps.prefs.get(PREF_PREFIX + 'compatible.officialKey') === true) {
      deps.prefs.set(PREF_PREFIX + 'compatible.officialKey', false);
    }
    paint('compatible');
  });
  if (keyWatch) stops.push(keyWatch);

  for (const id of SWITCH_IDS) {
    const { toggle, test } = elements(id);
    const toggleCommand = () => onToggle(id);
    const testCommand = () => onTest(id);
    toggle?.addEventListener('command', toggleCommand);
    test?.addEventListener('command', testCommand);
    stops.push(() => {
      toggle?.removeEventListener?.('command', toggleCommand);
      test?.removeEventListener?.('command', testCommand);
    });
    // The automatic Model menus verify only the key (#464). Other checks
    // also depend on the server and probe settings, excluding the unused local voice.
    const inputs = id === 'fish' || id === 'mimo' || id === 'openrouter'
      ? ['apiKey']
      : Object.keys(DEFAULTS[id]).filter(field => field !== 'enabled' && !(id === 'local' && field === 'voice'));
    for (const field of inputs) {
      const unwatch = deps.watch?.(`zotero-tts.${id}.${field}`, () => {
        if (disposed) return;
        const job = busy.get(id);
        if (job) { job.invalidate(); return; }
        say(id, blocked(id) ?? '');
        if (id === 'compatible') paint(id);
      });
      if (unwatch) stops.push(unwatch);
    }
    const stop = deps.watch?.(`zotero-tts.${id}.enabled`, () => {
      if (disposed || writing.has(id)) return;
      const job = busy.get(id);
      if (job) job.invalidate();
      else say(id, '');
      paint(id);
      deps.onExternalSwitch?.(id);
    });
    if (stop) stops.push(stop);
    paint(id);
  }

  /** Refresh the whole group after a restore or account change without releasing a checking section. */
  function refresh(): void {
    if (disposed) return;
    for (const id of SWITCH_IDS) if (!busy.has(id)) paint(id);
    fishVoiceSources.refresh();
  }

  /**
   * The commit point a restore skipped (issue #21). A backup writes the four
   * switches straight to the prefs (core/settings-backup.ts applyBackup), so
   * a restore can leave a provider on carrying settings that have never
   * worked here — a local address from another machine, a key rotated since,
   * an expired gateway token. Every provider the restored prefs say is on is
   * checked as Enable would have checked it, and one that fails goes back
   * off unless a Reading session started using it during verification.
   * Both kinds of failure appear in the restore report (#599).
   *
   * All at once rather than one after another: each check is bounded by its
   * own timeout, and four in a row would be a minute of a pane that looks
   * frozen. Returns the summary for the restore's message line.
   */
  async function verifyEnabled(skipped: readonly SwitchId[] = []): Promise<string> {
    if (disposed) return '';
    const inUse = (id: SwitchId) => !!deps.affectedTabs?.({ [`${id}.enabled`]: false }).length;
    // Restore wrote enabled prefs up front. Commit each current result even if
    // the pane closes, leaving only the redraw and callbacks tied to its lifetime.
    // A missing section still gets the ordinary check (#21). A rejected
    // account group must leave the existing account untouched (#642).
    const wanted = SWITCH_IDS.filter(id => !skipped.includes(id) && enabled(id) && !inUse(id));
    if (!wanted.length) return '';
    const turnedOff: SwitchId[] = [];
    const keptOn: SwitchId[] = [];
    let stale = false;
    await Promise.all(
      wanted.map(async (id) => {
        // Restore already wrote On. A new account needs its own tier check
        // unless a newer edit or verification took over the switch (#648).
        let outcome: CheckedOutcome | null;
        do {
          const completed = await run(id, t('ztts-switch-checking'), true);
          outcome = completed();
        } while (outcome?.recheckAccount);
        if (!outcome) { stale = true; return; }
        stale ||= !!outcome.stale;
        if (!outcome.ok && !outcome.stale) {
          if (inUse(id)) keptOn.push(id);
          else {
            setEnabled(id, false);
            if (!disposed) deps.onSwitched?.(id, false);
            turnedOff.push(id);
          }
        }
        if (disposed) return;
        say(id, outcome.message);
        paint(id);
      }),
    );
    if (disposed) return '';
    const changed = stale ? t('ztts-provider-settings-changed') : '';
    if (!turnedOff.length && !keptOn.length) return changed || t('ztts-providers-checked', { count: wanted.length });
    if (turnedOff.length) deps.onVoicesChanged();
    // As the Player names them (issue #193): the ids are shown nowhere else
    const naming = providerNaming(loadSettings(deps.prefs));
    const names = (ids: SwitchId[]) => SWITCH_IDS.filter(id => ids.includes(id)).map(id => switchLabel(id, naming)).join(', ');
    return sentences(
      turnedOff.length ? t('ztts-providers-turned-off', { named: names(turnedOff), count: turnedOff.length }) : '',
      keptOn.length ? t('ztts-providers-kept-on', { named: names(keptOn) }) : '',
      changed,
    );
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const job of busy.values()) if (!job.restoring) job.invalidate();
    for (const stop of stops.splice(0)) stop();
    fishVoiceSources.dispose();
    routerFishSources.dispose();
    for (const menu of Object.values(modelMenus)) menu.dispose();
  }

  return { refresh, verifyEnabled, dispose };
}
