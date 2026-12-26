import { modelOption } from './model-menu';
import { fishModels, type FishModelList } from '../core/providers/fish';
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

/** Keep an unavailable stored ID visible until the reader chooses another Model. */
export function fishModelOptions(selected: string, list: FishModelList | null, t: Translate): FishModelOption[] {
  const options = fishModels(list).map(model => modelOption(model, t));
  if (selected && !options.some(option => option.id === selected)) options.push({ id: selected, label: selected });
  return options;
}
