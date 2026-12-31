import { alignWordsToText } from '../align';
import type { TimedWord } from '../align';
import {
  buildSSML,
  buildTextFrame,
  parseBinaryFrame,
  parseTextFrame,
  parseWordBoundaries,
} from './azure-ws';
import { SubmissionWithdrawn, SynthesisError } from './errors';
import { MULTILINGUAL, type ListVoicesOptions, type SynthesisOptions, type SynthesisResult, type TTSProvider, type VoiceInfo } from './types';

type AzureVoice = { ShortName: string; DisplayName?: string; LocalName?: string; Locale: string };

const MULTILINGUAL_NAME = /multilingual|多语言/i;

/**
 * Azure's multilingual voices speak any language; their names say so in
 * every form the API returns ("en-US-AvaMultilingualNeural", "Ava
 * Multilingual", "晓晓 多语言"). They go under Zotero's wildcard locale so
 * they are offered for every language, not only their home locale.
 */
export function isMultilingualAzureVoice(v: AzureVoice): boolean {
  return MULTILINGUAL_NAME.test([v.ShortName, v.DisplayName, v.LocalName].filter(Boolean).join(' '));
}

export type AzureConfig = { apiKey: string; region: string };

export type AzureDeps = {
  fetch: typeof fetch;
  getWebSocket: () => typeof WebSocket;
  newRequestId: () => string;
};

const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

/**
 * The plugin sandbox has no WebSocket (spec §2.10), so we get the
 * constructor from the chrome window. Fetched on demand rather than
 * cached at startup, to avoid holding a reference to a window that has
 * since closed.
 */
export function getChromeWebSocket(): typeof WebSocket {
  const win = Zotero.getMainWindow() ?? Services.wm.getMostRecentWindow(null);
  if (typeof win?.WebSocket !== 'function') {
    throw new SynthesisError('unknown', 'No chrome window available to obtain WebSocket');
  }
  return win.WebSocket;
}

export function newRequestId(): string {
  return Zotero.Utilities.randomString(32, '0123456789abcdef');
}

export function createAzureProvider(cfg: AzureConfig, deps: AzureDeps): TTSProvider {
  // Trimmed once: `fetch` strips a header value's spaces, a URL keeps them as %20,
  // so a stray space passed Test connection and failed every Segment (issue #202)
  const apiKey = cfg.apiKey.trim();
  return {
    id: 'azure',
    capabilities: { wordTimestamps: true },

    async listVoices(options?: ListVoicesOptions): Promise<VoiceInfo[]> {
      if (!apiKey) throw new SynthesisError('no-key', 'Azure API key is not set');

      let response: Response;
      try {
        response = await deps.fetch(
          `https://${cfg.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
          { headers: { 'Ocp-Apim-Subscription-Key': apiKey }, signal: options?.signal },
        );
      } catch (e) {
        throw new SynthesisError('network', String(e));
      }
      if (!response.ok) {
        // A refused key (or a Region that is not the key's) is the key's problem, not an outage (issue #200)
        if (response.status === 401 || response.status === 403) {
          throw new SynthesisError('auth', `Azure rejected the API key (${response.status})`);
        }
        if (response.status === 429) throw new SynthesisError('rate-limit', 'Azure rate-limited the voice list (429)');
        throw new SynthesisError('unknown', `Azure voices returned ${response.status}`);
      }

      const list: unknown = await response.json();
      if (!Array.isArray(list)) throw new SynthesisError('decode-failed', 'Azure returned no voices array');
      const voices: VoiceInfo[] = [];
      for (const v of list) {
        if (typeof v?.ShortName !== 'string' || !v.ShortName.trim()) continue;
        const locale = isMultilingualAzureVoice(v) ? MULTILINGUAL : v.Locale;
        if (typeof locale !== 'string' || !locale.trim()) continue;
        const label = typeof v.LocalName === 'string' && v.LocalName.trim() ? v.LocalName : v.ShortName;
        voices.push({ id: v.ShortName, label, locale });
      }
      if (list.length && !voices.length) throw new SynthesisError('decode-failed', 'Azure returned no usable voices');
      return voices;
    },

    /**
     * The REST endpoint, not the WebSocket the plugin plays through: a
     * refused WebSocket upgrade only surfaces as onerror, so quota-out,
     * bad key and network failure would all read as "socket error". REST
     * answers with a status: 403 is Azure's quota-exhausted (and
     * permission-denied) answer, 401 a bad key. Costs two characters.
     */
    async checkSynthesis(voice: string, signal?: AbortSignal): Promise<void> {
      if (!apiKey) throw new SynthesisError('no-key', 'Azure API key is not set');
      let response: Response;
      try {
        response = await deps.fetch(`https://${cfg.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
          method: 'POST',
          headers: {
            'Ocp-Apim-Subscription-Key': apiKey,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': OUTPUT_FORMAT,
          },
          body: buildSSML('Hi', voice), signal,
        });
      } catch (e) {
        throw new SynthesisError('network', String(e));
      }
      if (response.ok) {
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim();
        if (/^text\/|html|json|xml/i.test(type)) throw new SynthesisError('decode-failed', `Azure speech probe returned ${type} instead of audio`);
        const bytes = await response.arrayBuffer().catch(() => {
          throw new SynthesisError('network', 'Azure speech probe download failed');
        });
        if (!bytes.byteLength) throw new SynthesisError('decode-failed', 'Azure speech probe returned no audio');
        return;
      }
      if (response.status === 401) throw new SynthesisError('auth', 'Azure rejected the API key (401)');
      if (response.status === 403) {
        throw new SynthesisError('quota', 'Azure refused to synthesize (403): the quota is likely used up');
      }
      if (response.status === 429) throw new SynthesisError('rate-limit', 'Azure rate-limited the request (429)');
      throw new SynthesisError('unknown', `Azure synthesis returned ${response.status}`);
    },

    synthesize(text: string, o: SynthesisOptions): Promise<SynthesisResult> {
      if (!apiKey) {
        return Promise.reject(new SynthesisError('no-key', 'Azure API key is not set'));
      }
      // An already-aborted signal must short-circuit before we ever open a
      // socket or run the handshake. The abort listener registered below only
      // fires on a FUTURE abort event, not a signal that was already aborted
      // when passed in, so without this guard we would still pay for a full
      // connect and handshake before ever noticing the abort.
      if (o.signal.aborted) {
        return Promise.reject(new SynthesisError('unknown', 'aborted'));
      }

      const WS = deps.getWebSocket();
      const requestId = deps.newRequestId();
      const url =
        `wss://${cfg.region}.tts.speech.microsoft.com/cognitiveservices/websocket/v1` +
        `?Ocp-Apim-Subscription-Key=${encodeURIComponent(apiKey)}` +
        `&X-ConnectionId=${requestId}`;

      return new Promise<SynthesisResult>((resolve, reject) => {
        // The constructor itself can throw synchronously (e.g. a malformed
        // URL). The Promise executor would auto-reject with that raw thrown
        // value, which is not a SynthesisError -- and the hijack mode's
        // toZoteroError maps anything that is not a SynthesisError to
        // "unknown", silently discarding the real reason. Convert explicitly.
        let socket: WebSocket;
        try {
          socket = new WS(url);
        } catch (e) {
          reject(new SynthesisError('unknown', String(e)));
          return;
        }
        socket.binaryType = 'arraybuffer';

        const chunks: Uint8Array[] = [];
        const words: TimedWord[] = [];
        let settled = false;

        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          try {
            socket.close();
          } catch {
            // Already closed
          }
          try {
            fn();
          } catch (e) {
            // fn() is the resolve/reject call itself. settled is already true
            // at this point, so a nested finish() call from some other catch
            // would just no-op and the promise would never settle. Reject
            // directly instead, bypassing the settled guard.
            reject(new SynthesisError('unknown', String(e)));
          }
        };

        o.signal.addEventListener('abort', () =>
          finish(() => reject(new SynthesisError('unknown', 'aborted'))),
        );

        socket.onerror = () => finish(() => reject(new SynthesisError('network', 'Azure socket error')));
        socket.onclose = () =>
          finish(() => reject(new SynthesisError('network', 'Azure socket closed before turn.end')));

        socket.onopen = () => {
          // Sending the handshake frames can throw synchronously. A throw
          // from an event-handler property does not propagate back to
          // whatever triggered the event, and there is no .catch() on the
          // promise this function returns -- so an unguarded throw here would
          // leave synthesize() hanging forever, exactly like an unguarded
          // onmessage would.
          try {
            // The socket can finish connecting after the last reader or preview has left.
            if (settled) return;
            if (o.signal.aborted || o.shouldSubmit?.() === false) {
              finish(() => reject(new SubmissionWithdrawn('Azure request cancelled')));
              return;
            }
            const headers = (path: string, contentType: string) => ({
              Path: path,
              'X-RequestId': requestId,
              'X-Timestamp': new Date().toISOString(),
              'Content-Type': contentType,
            });

            socket.send(
              buildTextFrame(
                headers('speech.config', 'application/json'),
                JSON.stringify({ context: { system: { name: 'zotero-tts' } } }),
              ),
            );
            socket.send(
              buildTextFrame(
                headers('synthesis.context', 'application/json'),
                JSON.stringify({
                  synthesis: {
                    audio: {
                      metadataOptions: { wordBoundaryEnabled: true, sentenceBoundaryEnabled: false },
                      outputFormat: OUTPUT_FORMAT,
                    },
                  },
                }),
              ),
            );
            socket.send(
              buildTextFrame(headers('ssml', 'application/ssml+xml'), buildSSML(text, o.voice)),
            );
          } catch (e) {
            finish(() => reject(new SynthesisError('unknown', String(e))));
          }
        };

        socket.onmessage = (event: MessageEvent) => {
          // parseBinaryFrame / parseTextFrame can throw on truncated or corrupt
          // input (unlike parseWordBoundaries, they carry no never-throw guarantee).
          // Real socket data can be malformed, so the whole handler body is guarded:
          // an uncaught exception here would escape into the socket's event dispatch
          // and leave the synthesis promise hanging forever.
          try {
            if (typeof event.data === 'string') {
              const { headers, body } = parseTextFrame(event.data);
              if (headers.Path === 'audio.metadata') {
                words.push(...parseWordBoundaries(body));
              } else if (headers.Path === 'turn.end') {
                const total = chunks.reduce((n, c) => n + c.length, 0);
                const audio = new Uint8Array(total);
                let at = 0;
                for (const c of chunks) {
                  audio.set(c, at);
                  at += c.length;
                }
                const timestamps = words.length ? alignWordsToText(words, text) : undefined;
                finish(() =>
                  resolve({
                    audio: new Blob([audio], { type: 'audio/mpeg' }),
                    // The `timestamps` key must be omitted entirely when absent, not
                    // set to `undefined` — an object literal with `timestamps: undefined`
                    // still has the key present (`'timestamps' in result` is true), which
                    // violates the project rule that absence signals "no word timestamps".
                    ...(timestamps?.length ? { timestamps } : {}),
                  }),
                );
              }
              return;
            }
            const { headers, payload } = parseBinaryFrame(event.data as ArrayBuffer);
            if (headers.Path === 'audio' && payload.length) {
              chunks.push(payload);
            }
          } catch (e) {
            finish(() => reject(new SynthesisError('unknown', String(e))));
          }
        };
      });
    },
  };
}
