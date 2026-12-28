import { t } from '../core/l10n';
import { FAVORITES_ONLY_OBSERVER } from '../read-aloud/favorites';
import { PREF_PREFIX, type PrefsBackend } from '../core/settings';
import { refuseWhileReading, type ReadingGuardDeps } from './reading-guard';

/**
 * Reading settings whose writes need the Reading guard.
 *
 * They have to own it. A `preference=`-bound checkbox has already written
 * the pref by the time any listener runs: `_syncToPrefOnModify`
 * (chrome/content/zotero/preferences/preferences.js:465) dispatches
 * `beforesynctopreference`, a plain non-cancelable Event, and then calls
 * `Zotero.Prefs.set`; the binding's own listeners sit on
 * `command`/`input`/`change` (:542). There is no veto hook, so the write is
 * ours to make — or not to make, when a tab is reading
 * (ui/reading-guard.ts).
 *
 * The cost of unbinding is that nothing redraws the box any more, and the
 * pref is written from elsewhere too: a settings restore writes it. So the
 * box follows its own pref observer, and `refresh()` repaints on demand.
 */

export interface GuardedReadingSwitch {
  /** The checkbox in addon/content/preferences.xhtml. */
  id: string;
  /** Its pref, without `PREF_PREFIX`. */
  pref: string;
  /** Its name for `Zotero.Prefs.registerObserver`. */
  observer: string;
}

export const GUARDED_READING_SWITCHES: readonly GuardedReadingSwitch[] = [
  { id: 'ztts-favorites-only', pref: 'readAloud.favoritesOnly', observer: FAVORITES_ONLY_OBSERVER },
  { id: 'ztts-skip-epub-footnote-markers', pref: 'readAloud.skipEpubFootnoteMarkers', observer: 'zotero-tts.readAloud.skipEpubFootnoteMarkers' },
  { id: 'ztts-skip-epub-footnotes', pref: 'readAloud.skipEpubFootnotes', observer: 'zotero-tts.readAloud.skipEpubFootnotes' },
  { id: 'ztts-skip-epub-citation-markers', pref: 'readAloud.skipEpubCitationMarkers', observer: 'zotero-tts.readAloud.skipEpubCitationMarkers' },
  { id: 'ztts-skip-epub-tables', pref: 'readAloud.skipEpubTables', observer: 'zotero-tts.readAloud.skipEpubTables' },
  { id: 'ztts-skip-epub-figures', pref: 'readAloud.skipEpubFigures', observer: 'zotero-tts.readAloud.skipEpubFigures' },
  { id: 'ztts-skip-pdf-footnote-markers', pref: 'readAloud.skipPdfFootnoteMarkers', observer: 'zotero-tts.readAloud.skipPdfFootnoteMarkers' },
  { id: 'ztts-skip-pdf-footnotes', pref: 'readAloud.skipPdfFootnotes', observer: 'zotero-tts.readAloud.skipPdfFootnotes' },
  { id: 'ztts-skip-pdf-tables', pref: 'readAloud.skipPdfTables', observer: 'zotero-tts.readAloud.skipPdfTables' },
  { id: 'ztts-skip-pdf-figures', pref: 'readAloud.skipPdfFigures', observer: 'zotero-tts.readAloud.skipPdfFigures' },
];

export interface GuardedReadingSwitchesDeps extends ReadingGuardDeps {
  prefs: PrefsBackend;
  /** `Zotero.Prefs.registerObserver` on one pref, returning its unregister. Omitted, the boxes only follow `refresh()`. */
  watch?(observer: string, onChange: () => void): () => void;
  /**
   * The default voice's name when it is not a favorite — the voice the
   * player would not offer while only favorites are, so that Read Aloud
   * would fall back instead of starting with it (issue #35) — else null.
   * Asked before *Offer only favorite voices* goes on, after the reading
   * guard; never for off, which narrows nothing.
   */
  unmarkedDefault?(): string | null;
}

/** The pref of the one switch a default that is not a favorite holds back. */
const FAVORITES_ONLY_PREF = 'readAloud.favoritesOnly';

/** What the user is told when the switch stays off over such a default: the voice, and the two ways out. */
export function unmarkedDefaultMessage(name: string): string {
  return t('ztts-unmarked-default', { name });
}

export function initGuardedReadingSwitches(
  doc: { getElementById(id: string): any },
  deps: GuardedReadingSwitchesDeps,
): { refresh(): void; dispose(): void } {
  const key = (row: GuardedReadingSwitch) => PREF_PREFIX + row.pref;
  const value = (row: GuardedReadingSwitch) => deps.prefs.get(key(row)) === true;

  /** Every box as its pref says. Setting `checked` fires no command, so this never writes back. */
  function paint(): void {
    for (const row of GUARDED_READING_SWITCHES) {
      const box = doc.getElementById(row.id);
      if (box) box.checked = value(row);
    }
  }

  /**
   * The box has flipped itself by the time `command` fires, so `checked` is
   * what the user asked for and the pref is still what it was — and what
   * the box shows while the reading guard's question is up. Refused — a
   * tab reading that the user did not stop, or only favorites asked for
   * over a default that is not one — the box goes back to the pref;
   * nothing else moved.
   */
  async function onCommand(row: GuardedReadingSwitch): Promise<void> {
    const box = doc.getElementById(row.id);
    const wanted = !!box?.checked;
    if (wanted === value(row)) return;
    const refuse = () => {
      if (box) box.checked = value(row);
    };
    function blocked(): boolean {
      const name = wanted && row.pref === FAVORITES_ONLY_PREF && deps.unmarkedDefault?.();
      if (name) deps.warn(unmarkedDefaultMessage(name));
      return !!name;
    }
    // Don't offer to close Players for a change that cannot be applied.
    if (deps.askToClose && blocked()) return refuse();
    if (await refuseWhileReading(deps, { [row.pref]: wanted }) || blocked()) return refuse();
    deps.prefs.set(key(row), wanted);
  }

  const stops: Array<() => void> = [];
  for (const row of GUARDED_READING_SWITCHES) {
    doc.getElementById(row.id)?.addEventListener('command', () => onCommand(row));
    const stop = deps.watch?.(row.observer, paint);
    if (stop) stops.push(stop);
  }
  paint();

  return {
    refresh: paint,
    dispose: () => {
      for (const stop of stops.splice(0)) stop();
    },
  };
}
