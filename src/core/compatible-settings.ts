import { officialAddress } from './providers/compatible-voice';
import { DEFAULTS, type Settings } from './settings';
import { coerceSetting, type FlatSettings, type SettingValue } from './settings-values';

export type CompatibleSetup = Settings['compatible'];
const fields = Object.keys(DEFAULTS.compatible) as (keyof CompatibleSetup)[];
export const compatibleKeys = fields.map(field => 'compatible.' + field);

export function section<T extends FlatSettings>(source: Record<string, unknown>, prefix: string, defaults: T): T {
  return Object.fromEntries(Object.entries(defaults).map(([field, fallback]) =>
    [field, coerceSetting(source[prefix + field], fallback) ?? fallback])) as T;
}

export function validSetup(setup: CompatibleSetup): boolean {
  return !setup.officialKey || !setup.apiKey || officialAddress(setup.baseURL);
}

// Clear credentials before moving an address in either direction. A failed
// sync/restore rolls back only successful writes, in reverse order. Startup
// additionally has the durable selection checkpoint below.
export function writeCompatible(setup: CompatibleSetup, previous: CompatibleSetup, write: (key: string, value: SettingValue) => void): void {
  if (!validSetup(setup)) throw Error('The transferred OpenAI key requires the official address.');
  const undo: (() => void)[] = [];
  const current = { ...previous };
  function set<K extends keyof CompatibleSetup>(field: K, value: CompatibleSetup[K]) {
    const before = current[field];
    if (before === value) return;
    const key = 'compatible.' + field;
    write(key, value);
    undo.push(() => write(key, before));
    current[field] = value;
  }
  if (fields.every(field => setup[field] === previous[field])) return;
  try {
    set('enabled', false);
    if (previous.baseURL !== setup.baseURL) {
      // Clearing the key also clears this flag synchronously in an open
      // pane. Include it in the transaction so rollback restores it too.
      set('officialKey', false);
      set('apiKey', '');
      set('headers', '');
    }
    set('baseURL', setup.baseURL);
    set('model', setup.model);
    set('voices', setup.voices);
    set('officialKey', setup.officialKey);
    set('headers', setup.headers);
    set('apiKey', setup.apiKey);
    set('enabled', setup.enabled);
  } catch (error) {
    for (const revert of undo.reverse()) revert();
    throw error;
  }
}

export function compatibleSetup(values: FlatSettings): CompatibleSetup {
  return section(values, 'compatible.', DEFAULTS.compatible);
}
