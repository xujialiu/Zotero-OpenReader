import { sentences, t } from '../core/l10n';
import type { PrefsBackend, SwitchId } from '../core/settings';
import { applyBackup, BACKUP_FILENAME, createBackup, parseBackup, serializeBackup, type FlatSettings, type ParsedBackup } from '../core/settings-backup';
import { parsePositions, POSITIONS_FILENAME, serializePositions } from '../read-aloud/position-file';
import type { PositionEntry } from '../read-aloud/read-aloud-position';
import { refuseWhileReading, type ReadingGuardDeps } from './reading-guard';

/**
 * The Backup group of the preferences pane: the settings pair, the
 * reading-positions pair (#41), and a message line. File dialogs and file
 * access are injected (prefs-pane.ts supplies Zotero's FilePicker and
 * IOUtils), so the flow is testable without a window. Settings bound with
 * preference= redraw themselves after a restore — Zotero observes every
 * bound pref — and onRestored covers the rows that are not bound.
 *
 * A settings restore is refused whole while a tab is reading
 * (ui/reading-guard.ts, issue #11): a backup is a full settings snapshot,
 * so it writes the provider switches, the favorites and the hiding switch
 * at once, each of which edits what the Read Aloud player lists. Half a
 * backup would be worse than none, so the check is one, immediately before
 * the write. The positions import needs no guard and no confirm: it is a
 * merge — an entry from the file is taken only where it is newer than this
 * computer's (position-file.ts, the same merge the WebDAV sync runs) — so
 * it can only ever advance bookmarks, and it touches nothing the player
 * lists.
 */

export const POSITIONS_IDS = {
  export: 'ztts-positions-export',
  import: 'ztts-positions-import',
} as const;

export interface BackupFileIO {
  /** Asks where to save; null when the user cancels. */
  pickSavePath(defaultName: string, kind?: 'positions'): Promise<string | null>;
  /** Asks which file to read; null when the user cancels. */
  pickOpenPath(kind?: 'positions'): Promise<string | null>;
  writeFile(path: string, text: string): Promise<void>;
  readFile(path: string): Promise<string>;
}

export interface BackupRowsDeps extends BackupFileIO, Partial<ReadingGuardDeps> {
  prefs: PrefsBackend;
  /** The live position store's view (src/index.ts): everything held, and the merge in. Absent, the positions pair does nothing. */
  positions?: {
    list(): PositionEntry[];
    /** Merge these in — only the strictly newer are taken; returns how many were. */
    importEntries(entries: PositionEntry[]): number;
  };
  pluginVersion?: string;
  /** Timestamp written into the file; injected so tests are stable. */
  now?(): string;
  /** Asks before the current settings are replaced; omitted means yes. */
  confirm?(message: string): boolean;
  /** Runs after a restore, for rows that must redraw themselves. */
  onRestored?(): void;
  /**
   * The connection check a restore ends in (issue #21): every provider the
   * restored settings turn on is checked, and one that fails goes back off;
   * so is the WebDAV folder, which the restore wrote off (issue #175) and
   * which goes on only once the restored settings' address passes.
   * Returns the sentence to append, or '' when there was nothing to check.
   * Omitted, a restore behaves as it did before there was one.
   */
  verifyProviders?(restored: FlatSettings, ...skipped: SwitchId[]): Promise<string>;
}

interface ElementLike {
  addEventListener(type: string, fn: () => void): void;
  setAttribute(name: string, value: string): void;
  /** The message line's text (issue #31). */
  textContent: string;
}

interface RowsDocument {
  defaultView?: { addEventListener(type: 'unload', fn: () => void, options: { once: true }): void } | null;
  getElementById(id: string): ElementLike | null;
}

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the pane says while the providers are being checked — a function, since the strings are installed after this module loads (core/l10n.ts). */
export const checkingProviders = (): string => t('ztts-checking-providers');

/**
 * The restore's closing check (issue #21), tolerant of its own failure: the
 * settings are on disk and in the prefs either way, so a check that breaks
 * is reported beside the restore, never as a failed restore.
 */
export async function verifyRestoredProviders(deps: Pick<BackupRowsDeps, 'verifyProviders'>, parsed: ParsedBackup): Promise<string> {
  if (!deps.verifyProviders) return '';
  try {
    return (await deps.verifyProviders(parsed.settings, ...parsed.skippedProviders ?? [])) || '';
  } catch (e) {
    return t('ztts-providers-uncheckable', { detail: describe(e) });
  }
}

// Both restore commands replace the same settings across windows (#673).
// Retire pending reads and messages, but let checks of applied settings finish.
let restoreRevision = 0;
export function beginSettingsRestore(): () => boolean {
  const revision = ++restoreRevision;
  return () => revision === restoreRevision;
}

export function initBackupRows(doc: RowsDocument, deps: BackupRowsDeps): void {
  /** Written as text: a description's `value` never wraps (issue #31). */
  const message = (text: string) => {
    const line = doc.getElementById('ztts-backup-message');
    if (line) line.textContent = text;
  };

  doc.getElementById('ztts-backup')?.addEventListener('command', async () => {
    try {
      const path = await deps.pickSavePath(BACKUP_FILENAME);
      if (!path) {
        message('');
        return;
      }
      const backup = createBackup(deps.prefs, { pluginVersion: deps.pluginVersion, exportedAt: deps.now?.() });
      await deps.writeFile(path, serializeBackup(backup));
      message(t('ztts-backup-saved', { path }));
    } catch (e) {
      message(t('ztts-backup-failed', { detail: describe(e) }));
    }
  });

  let closed = false;
  doc.defaultView?.addEventListener('unload', () => { closed = true; }, { once: true });
  doc.getElementById('ztts-restore')?.addEventListener('command', async () => {
    if (closed) return;
    const latest = beginSettingsRestore();
    const current = () => !closed && latest();
    try {
      const path = await deps.pickOpenPath();
      if (!current()) return;
      if (!path) {
        message('');
        return;
      }
      const text = await deps.readFile(path);
      if (!current()) return;
      const parsed = parseBackup(text);
      const count = Object.keys(parsed.settings).length;
      const confirmed = !deps.confirm || deps.confirm(t('ztts-restore-confirm', { count, path }));
      if (!current()) return;
      if (!confirmed) {
        message('');
        return;
      }
      // Asked here, not before the file dialog: it is the write that has
      // to be safe, and the dialog is the user's only feedback
      const refused = await refuseWhileReading(deps, parsed.settings);
      if (!current()) return;
      if (refused) {
        message('');
        return;
      }
      const applied = applyBackup(deps.prefs, parsed);
      deps.onRestored?.();
      const skipped = parsed.ignored.length ? t('ztts-skipped', { count: parsed.ignored.length, keys: parsed.ignored.join(', ') }) : '';
      const restored = sentences(t('ztts-restored', { count: applied, path }), skipped, parsed.conflict ? t(parsed.conflict.official ? 'ztts-compatible-kept-official' : 'ztts-compatible-kept-server') : '');
      if (!deps.verifyProviders) {
        message(restored);
        return;
      }
      message(sentences(restored, checkingProviders()));
      const verdict = await verifyRestoredProviders(deps, parsed);
      if (current()) message(sentences(restored, verdict));
    } catch (e) {
      if (current()) message(t('ztts-restore-failed', { detail: describe(e) }));
    }
  });

  doc.getElementById(POSITIONS_IDS.export)?.addEventListener('command', async () => {
    try {
      if (!deps.positions) return;
      const entries = deps.positions.list();
      const path = await deps.pickSavePath(POSITIONS_FILENAME, 'positions');
      if (!path) {
        message('');
        return;
      }
      await deps.writeFile(path, serializePositions(entries));
      // Counts as text: a number would come back with a grouping separator (1,914)
      message(t('ztts-positions-saved', { count: String(entries.length), path }));
    } catch (e) {
      message(t('ztts-export-failed', { detail: describe(e) }));
    }
  });

  doc.getElementById(POSITIONS_IDS.import)?.addEventListener('command', async () => {
    try {
      if (!deps.positions) return;
      const path = await deps.pickOpenPath('positions');
      if (!path) {
        message('');
        return;
      }
      const entries = parsePositions(await deps.readFile(path));
      const taken = deps.positions.importEntries(entries);
      message(t('ztts-positions-merged', { count: String(entries.length), path, taken: String(taken) }));
    } catch (e) {
      message(t('ztts-import-failed', { detail: describe(e) }));
    }
  });
}
