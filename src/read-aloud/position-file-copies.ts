import { PREF_PREFIX, type PrefsBackend } from '../core/settings';
import { WebDAVError, type WebDAVClient } from '../core/webdav';

export interface PositionsClient extends Pick<WebDAVClient, 'download' | 'upload'> {
  hasMigrated(legacyName: string): boolean;
  markMigrated(legacyName: string): void;
}

interface PositionFileCopy {
  text: string | null;
}

/** A local pref per format, outside the backed-up and synchronized settings. */
export function withPositionFilenameMigration(
  client: Pick<WebDAVClient, 'url' | 'download' | 'upload'>, username: string, prefs: Pick<PrefsBackend, 'get' | 'set'>,
): PositionsClient {
  // The same URL can serve different collections for different accounts.
  const folder = JSON.stringify([new URL(client.url).href, username]);
  const pref = (name: string) => PREF_PREFIX + 'webdav.positionFilenameMigrations.' + name;
  function migratedFolders(name: string): unknown[] {
    const value = prefs.get(pref(name));
    if (typeof value !== 'string') return [];
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return {
    download: (name, format) => client.download(name, format),
    upload: (name, text) => client.upload(name, text),
    hasMigrated: (name) => migratedFolders(name).includes(folder),
    markMigrated: (name) => {
      const done = migratedFolders(name);
      if (!done.includes(folder)) prefs.set(pref(name), JSON.stringify([...done, folder]));
    },
  };
}

async function downloadCopy(client: PositionsClient, name: string, format: string): Promise<PositionFileCopy> {
  try {
    return { text: await client.download(name, format) };
  } catch (error) {
    if (error instanceof WebDAVError && error.kind === 'not-found') return { text: null };
    throw error;
  }
}

/** Read the legacy name until the merged positions are safely under the current name. */
export async function openPositionFile(
  client: PositionsClient, [name, legacyName]: readonly [string, string], format: string,
) {
  const migrating = !client.hasMigrated(legacyName);
  const [current, legacy] = await Promise.all([
    downloadCopy(client, name, format),
    migrating ? downloadCopy(client, legacyName, format) : null,
  ]);
  return {
    copies: legacy ? [current, legacy] : [current],
    async commit(text: string, hasItems: boolean, currentRun: () => boolean): Promise<boolean> {
      const changed = current.text === null ? hasItems : current.text !== text;
      if (changed) await client.upload(name, text);
      if (migrating && currentRun()) client.markMigrated(legacyName);
      return changed;
    },
  };
}
