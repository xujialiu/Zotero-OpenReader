import { DEFAULT_VOICE_KEY, DOCUMENT_VOICE_BRANCH, isDocumentVoiceKey } from './document-voices';
import { unavailableMiMoLiteral } from './providers/model-voices';
import { parseVoiceIds } from './providers/openai-compatible';
import { PREF_PREFIX as P, type PrefsBackend } from './settings';

const favorites = 'readAloud.favoriteVoices';
const memory = 'readAloud.memory';

/** Use only the inventory that accompanied the saved choices. All models
 * arrived during the 1.17.10 betas. Older stable releases through 1.17.9
 * could only have saved literal speakers, even if Voices was later edited. */
export function miMoChoiceGuard(voices: unknown, version?: unknown) {
  const release = typeof version === 'string' && /^1\.(\d+)\.(\d+)$/.exec(version);
  const prePairs = release && (+release[1] < 17 || (+release[1] === 17 && +release[2] <= 9));
  const literals = new Set(parseVoiceIds(typeof voices === 'string' ? voices : '')
    .map(name => 'mimo::' + name).filter(id => unavailableMiMoLiteral(id) !== id));
  if (!prePairs && !literals.size) return;

  const protect = (id: unknown) => typeof id === 'string' && (prePairs || literals.has(id))
    ? unavailableMiMoLiteral(id) : id;
  return (key: string, raw: unknown): string | undefined => {
    if (typeof raw !== 'string' || !raw || !(key === favorites || key === DEFAULT_VOICE_KEY ||
        key === memory || isDocumentVoiceKey(key))) return;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return; }
    if (key === favorites) {
      if (!Array.isArray(parsed)) return;
      const next = parsed.map(protect);
      if (next.some((id, i) => id !== parsed[i])) return JSON.stringify(next);
      return;
    }
    const choice = key === DEFAULT_VOICE_KEY ? parsed : parsed?.voice;
    const next = protect(choice?.id);
    if (next === choice?.id) return;
    choice.id = next;
    return JSON.stringify(parsed);
  };
}

/** Finish before an edit can discard the only evidence of a collision.
 * Each write is idempotent and preserves local clock and sync metadata. */
export function migrateMiMoChoices(prefs: PrefsBackend): void {
  const done = P + 'mimoVoiceIdsMigrated';
  if (prefs.get(done) === true) return;
  const guard = miMoChoiceGuard(prefs.get(P + 'mimo.voices'));
  if (guard) {
    const keys = [P + DEFAULT_VOICE_KEY, P + favorites, P + memory, ...prefs.keys?.(P + DOCUMENT_VOICE_BRANCH) ?? []];
    for (const key of keys) {
      const value = guard(key.slice(P.length), prefs.get(key));
      if (value === undefined) continue;
      prefs.set(key, value);
      if (prefs.get(key) !== value) throw Error('Could not preserve a Xiaomi MiMo voice.');
    }
  }
  prefs.set(done, true);
}
