import { FISH_MODELS, type FishModelInfo, type FishModelList } from '../core/providers/fish';
import { PREF_PREFIX } from '../core/settings';

/**
 * The Fish Audio section's Model dropdown (issue #182): the models the
 * plugin knows, then any text-to-speech model only Fish's own list
 * carries, each marked free or paid. Unbound, since its entries arrive
 * after the pane is drawn: it writes the pref itself.
 */
export const FISH_MODEL_MENU_ID = 'ztts-fish-model';
export const FISH_MODEL_PREF = PREF_PREFIX + 'fish.model';

type Translate = (id: string, args?: Record<string, string>) => string;

export type FishModelOption = { id: string; label: string };

/** Free or paid, never a price: the user looks that up on Fish Audio. A model neither list knows is its id alone. */
function costLabel(id: string, info: FishModelInfo | undefined, listed: { free: boolean } | undefined, t: Translate): string {
  const free = info?.free ?? listed?.free;
  if (free === undefined) return id;
  return free ? t('ztts-fish-model-free', { model: id }) : t('ztts-fish-model-paid', { model: id });
}

/**
 * The dropdown's entries: the known models in their order, then those only
 * Fish's list carries, then the chosen model when neither offers it. While
 * the list is still on its way (`null`), the known models alone.
 */
export function fishModelOptions(selected: string, list: FishModelList | null, t: Translate): FishModelOption[] {
  const ids = FISH_MODELS.map((model) => model.id);
  if (list?.ok) for (const id of list.models.keys()) if (!ids.includes(id)) ids.push(id);
  if (selected && !ids.includes(selected)) ids.push(selected);
  return ids.map((id) => ({ id, label: costLabel(id, FISH_MODELS.find((model) => model.id === id), list?.ok ? list.models.get(id) : undefined, t) }));
}
