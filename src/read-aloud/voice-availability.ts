import { enabledProviders, ZOTERO_SWITCH_IDS, type Settings } from '../core/settings';
import type { CatalogSource, VoiceCatalogSnapshot } from './voice-catalog';

/** No provider, a missing account, and a completed empty list have
 * different remedies. A failed or pending listing is not an empty one. */
export function emptyCatalogReason(
  settings: Settings,
  signedIn: boolean,
  catalog: (Pick<VoiceCatalogSnapshot, 'sources'> & { offered: readonly unknown[] }) | null,
): 'disabled' | 'signed-out' | 'empty' | null {
  const sources: CatalogSource[] = enabledProviders(settings);
  const zotero = ZOTERO_SWITCH_IDS.some(id => settings[id].enabled);
  if (zotero && signedIn) sources.push('zotero');
  if (!sources.length) return zotero ? 'signed-out' : 'disabled';
  if (!catalog || catalog.offered.length || sources.some(id => catalog.sources[id] !== 'ready')) return null;
  return 'empty';
}
