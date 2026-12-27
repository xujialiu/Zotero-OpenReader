import { DEFAULTS, PREF_PREFIX, type PrefsBackend } from '../core/settings';
import { isOpenRouterFishModel } from '../core/providers/openrouter';

/** The three source switches and the nearby manual-ID controls. */
export const FISH_SOURCE_IDS = {
  root: 'ztts-fish-sources',
  official: 'ztts-fish-include-official',
  own: 'ztts-fish-include-own',
  manual: 'ztts-fish-include-manual',
  modelIds: 'ztts-fish-model-ids',
} as const;

/** Preference names, relative to PREF_PREFIX, for the source switches. */
export const FISH_SOURCE_PREFS = {
  official: 'fish.includeOfficial',
  own: 'fish.includeOwn',
  manual: 'fish.includeManual',
} as const;

type SourceName = keyof typeof FISH_SOURCE_PREFS;

const SOURCE_FIELDS = { official: 'includeOfficial', own: 'includeOwn', manual: 'includeManual' } as const;

export interface FishVoiceSourcesDeps {
  prefs: PrefsBackend;
  /** The provider section is enabled or checking; neither permits edits. */
  locked(): boolean;
  refuse?(changes: Record<string, string | boolean>): Promise<boolean>;
  changed?(): void;
  /** Repaints after settings restore or a preference observer event. */
  watch?(observer: string, onChange: () => void): () => void;
}

export interface FishVoiceSourcesController {
  /** Repaint switch state and the Model IDs field. */
  refresh(): void;
  /** Unregister observers and reject late source changes. */
  dispose(): void;
}

/** Both Providers share the public sources. Only Fish Audio offers a personal switch. */
export function initFishVoiceSources(
  doc: { getElementById(id: string): any },
  deps: FishVoiceSourcesDeps,
  section: 'fish' | 'openrouter' = 'fish',
): FishVoiceSourcesController {
  const router = section === 'openrouter';
  const prefix = router ? 'ztts-openrouter-fish-' : 'ztts-fish-';
  const panel = router ? doc.getElementById(prefix + 'library') : null;
  const input = doc.getElementById(prefix + 'model-ids');
  const selectedModel = () => String(deps.prefs.get(PREF_PREFIX + 'openrouter.model') ?? '');
  const visible = () => !router || isOpenRouterFishModel(selectedModel());
  const setting = (name: string) => section + '.' + name;
  const stored = (name: string) => deps.prefs.get(PREF_PREFIX + setting(name));
  const on = (source: SourceName) => {
    const field = SOURCE_FIELDS[source];
    return router ? (stored(field) ?? DEFAULTS.openrouter[field]) === true : stored(field) !== false;
  };
  const sources: SourceName[] = router ? ['official', 'manual'] : ['official', 'own', 'manual'];
  const boxes = new Map(sources.map(source => [source, doc.getElementById(prefix + 'include-' + source)]));
  const stops: Array<() => void> = [];
  let disposed = false;

  function paint() {
    if (disposed) return;
    if (panel) panel.hidden = !visible();
    const locked = !visible() || deps.locked();
    for (const [source, box] of boxes) {
      if (!box) continue;
      box.checked = on(source);
      box.disabled = locked;
    }
    if (input) input.disabled = locked || !on('manual');
  }
  function watch(pref: string, callback: () => void) {
    const stop = deps.watch?.('zotero-tts.' + pref, callback);
    if (stop) stops.push(stop);
  }
  function listen(el: any, event: string, callback: () => unknown) {
    el?.addEventListener?.(event, callback);
    stops.push(() => el?.removeEventListener?.(event, callback));
  }
  async function write(name: string, value: string | boolean) {
    const before = stored(name), model = selectedModel();
    const editable = () => !disposed && visible() && !deps.locked() && (name !== 'voices' || on('manual'));
    if (value !== before && editable() && (!deps.refuse || !await deps.refuse({ [setting(name)]: value })) &&
        editable() && selectedModel() === model && stored(name) === before) {
      deps.prefs.set(PREF_PREFIX + setting(name), value);
    }
    paint();
  }
  for (const [source, box] of boxes) {
    listen(box, 'command', () => write(SOURCE_FIELDS[source], !!box.checked));
    watch(setting(SOURCE_FIELDS[source]), () => { paint(); deps.changed?.(); });
  }
  watch(setting('enabled'), paint);
  if (router && input) {
    const reloadInput = () => { input.value = String(stored('voices') ?? ''); };
    reloadInput();
    listen(input, 'change', async () => {
      await write('voices', String(input.value));
      if (!disposed) reloadInput();
    });
    watch(setting('voices'), () => { reloadInput(); deps.changed?.(); });
    watch(setting('model'), paint);
    watch('fish.apiKey', () => { if (!selectedModel() && on('own')) deps.changed?.(); });
  }
  paint();
  return { refresh: paint, dispose() { disposed = true; for (const stop of stops.splice(0)) stop(); } };
}
