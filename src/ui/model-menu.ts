import { ALL_MODELS, type ListedModel } from '../core/providers/model-list';
import { t } from '../core/l10n';
import { DEFAULTS, PREF_PREFIX, type PrefsBackend } from '../core/settings';

export type ModelSection = 'fish' | 'mimo' | 'openrouter';
export type ModelOption = { id: string; label: string };

export function modelOption(model: ListedModel): ModelOption {
  const args = { model: model.name ?? model.id };
  const label = model.free === true ? t('ztts-fish-model-free', args)
    : model.free === false ? t('ztts-fish-model-paid', args) : args.model;
  return { id: model.id, label };
}

export function initModelMenu(doc: { getElementById(id: string): any }, id: ModelSection, deps: {
  prefs: PrefsBackend;
  initial: ModelOption[];
  load(force: boolean): Promise<ModelOption[]>;
  checking(): boolean;
  refuse(changes: Record<string, string>): Promise<boolean>;
  changed(): void;
  onRetrySuccess?(): void;
  watch?(name: string, callback: () => void): () => void;
}) {
  const menu = doc.getElementById('ztts-' + id + '-model');
  const retry = doc.getElementById('ztts-' + id + '-model-retry');
  const status = doc.getElementById('ztts-' + id + '-model-status');
  const pref = PREF_PREFIX + id + '.model';
  const selected = () => String(deps.prefs.get(pref) ?? DEFAULTS[id].model);
  const key = () => deps.prefs.get(PREF_PREFIX + id + '.apiKey');
  const allModels = { id: id === 'openrouter' ? '' : ALL_MODELS, label: t('ztts-all-models') };
  let options = [allModels, ...deps.initial];
  let disposed = false;
  let revision = 0;
  let debounce: ReturnType<typeof setTimeout> | undefined;

  function paint() {
    if (disposed || !menu?.appendItem) return;
    const value = selected();
    menu.removeAllItems();
    for (const option of options) menu.appendItem(option.label, option.id);
    if (value && !options.some(o => o.id === value)) {
      const item = menu.appendItem(value, value);
      if (item) item.disabled = true;
    }
    menu.value = value;
    menu.disabled = deps.checking() || !options.length;
  }
  function message(text: string, canRetry: boolean) {
    if (status) { status.textContent = text; status.hidden = !text; }
    if (retry) retry.hidden = !canRetry;
  }
  function listed(next: ModelOption[]) {
    ++revision;
    clearTimeout(debounce);
    options = next.length ? [allModels, ...next] : [];
    if (id === 'mimo' && next.length === 1 && deps.prefs.has?.(pref) === false &&
        !deps.prefs.get(PREF_PREFIX + 'mimo.enabled') && selected() !== next[0].id) {
      deps.prefs.set(pref, next[0].id);
    }
    message(next.length ? '' : t('ztts-models-empty'), !next.length);
    paint();
  }
  async function load(force = false) {
    clearTimeout(debounce);
    if (disposed || !menu) return;
    const request = ++revision;
    if (id === 'mimo' && !key()) {
      options = [];
      message(t('ztts-models-need-key'), false);
      paint();
      return;
    }
    message(t('ztts-models-loading'), false);
    try {
      const next = await deps.load(force);
      if (disposed || request !== revision) return;
      listed(next);
      // Retry can recover an unchanged selection without a pref notification.
      if (force && next.length) deps.onRetrySuccess?.();
    } catch {
      if (!disposed && request === revision) {
        message(t('ztts-models-failed'), true);
        paint();
      }
    }
  }
  async function pick() {
    const value = String(menu.value);
    const previous = selected(), account = key();
    if (deps.checking() || !options.some(o => o.id === value) || value === previous) { paint(); return; }
    if (!await deps.refuse({ [id + '.model']: value }) && !disposed && !deps.checking() &&
      selected() === previous && key() === account && options.some(o => o.id === value)) {
      deps.prefs.set(pref, value);
    }
    paint();
  }
  const reload = () => load(true);
  menu?.addEventListener?.('command', pick);
  retry?.addEventListener?.('command', reload);
  const stop = deps.watch?.('zotero-tts.' + id + '.model', () => { paint(); deps.changed(); });
  const stopKey = id === 'mimo' ? deps.watch?.('zotero-tts.mimo.apiKey', () => {
    ++revision;
    clearTimeout(debounce);
    options = [];
    paint();
    message(t(key() ? 'ztts-models-loading' : 'ztts-models-need-key'), false);
    debounce = setTimeout(() => void load(), 350);
  }) : undefined;
  paint();
  void load();
  return { paint, listed, dispose() {
    disposed = true;
    clearTimeout(debounce);
    stop?.();
    stopKey?.();
    menu?.removeEventListener?.('command', pick);
    retry?.removeEventListener?.('command', reload);
  } };
}
