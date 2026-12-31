import { withTimeout } from './timeout';

/**
 * A WebDAV client just large enough to keep a few files in one folder: the
 * settings backups — one per machine since #41 — and the shared reading
 * positions (#40). Plain fetch with Basic authentication, which every
 * WebDAV host the plugin is likely to meet (Nextcloud, Synology, Jianguoyun,
 * Koofr, Apache or nginx with a password file) accepts over HTTPS; a server
 * that insists on Digest is not supported. Every request is bounded by a
 * timeout, and its body too, in time and in size (#169): see readText below.
 * A failure aborts the request through an AbortController injected from a
 * chrome window — the plugin sandbox has none — which is what closes its
 * connection; without one (no window up) the request still fails in time,
 * only its connection is left to the network.
 */

export type WebDAVConfig = { url: string; username: string; password: string };

export type WebDAVErrorKind =
  /** The settings are unusable — no URL, or not an http(s) one */
  | 'config'
  /** 401 or 403 */
  | 'auth'
  /** The folder (check) or the file (download) is not there */
  | 'not-found'
  /** The request could not be made, or its reply did not come in time or broke off */
  | 'network'
  /** Sending this file would make it too large to download again. */
  | 'upload-too-large'
  /** Any other status, or a reply too large to be one of ours */
  | 'http';

export class WebDAVError extends Error {
  constructor(
    public readonly kind: WebDAVErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'WebDAVError';
  }
}

export const WEBDAV_TIMEOUT_MS = 15_000;

/** Bound memory for downloads and folder listings (#169). An upload must fit the same limit (#616). */
export const WEBDAV_MAX_REPLY_BYTES = 10 * 1024 * 1024;

export function checkWebDAVUploadSize(text: string): void {
  // A UTF-16 code unit takes at most three UTF-8 bytes. Only encode near the limit.
  if (text.length * 3 <= WEBDAV_MAX_REPLY_BYTES) return;
  if (text.length > WEBDAV_MAX_REPLY_BYTES || new TextEncoder().encode(text).length > WEBDAV_MAX_REPLY_BYTES) {
    throw new WebDAVError('upload-too-large', `The file exceeds the ${WEBDAV_MAX_REPLY_BYTES / 1024 / 1024} MiB download limit. The server copy was left unchanged.`);
  }
}

/** The folder URL with exactly one trailing slash; rejects anything that is not http(s). */
export function normalizeWebDAVURL(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) throw new WebDAVError('config', 'Set the WebDAV URL first.');
  if (!/^https?:\/\//i.test(trimmed)) throw new WebDAVError('config', 'The WebDAV URL must start with http:// or https://.');
  try {
    new URL(trimmed);
  } catch {
    throw new WebDAVError('config', 'The WebDAV URL could not be read.');
  }
  return webDAVResourceURL(trimmed, '');
}

/** Append one filename without modifying the folder's query or double-encoding its path. */
export function webDAVResourceURL(folder: string, name: string): string {
  const resource = folder.split('#', 1)[0];
  const queryAt = resource.indexOf('?');
  const path = queryAt < 0 ? resource : resource.slice(0, queryAt);
  const query = queryAt < 0 ? '' : resource.slice(queryAt);
  return path.replace(/\/+$/, '') + '/' + encodeURIComponent(name) + query;
}

/**
 * Whether the folder's address is unencrypted: `http://`, whatever the host
 * (issue #172, ADR 0015). Such an address is warned about, never refused —
 * the plugin cannot tell a trusted network from an untrusted one.
 */
export function isPlainHttpURL(url: string): boolean {
  return /^http:\/\//i.test(url.trim());
}

/** `Basic` credentials: base64 of the UTF-8 bytes of `user:password` (RFC 7617). */
export function basicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `Basic ${btoa(binary)}`;
}

export interface WebDAVFile {
  /** The file's name inside the folder, percent-decoding undone. */
  name: string;
  /** The server's getlastmodified for it, verbatim (RFC 1123), or null. */
  lastModified: string | null;
}

const DAV = 'DAV:';

function invalidFolder(): WebDAVError {
  return new WebDAVError('http', 'The address did not return a WebDAV folder. Check the folder URL.');
}

function davResponses(xml: string): Element[] {
  let root: Element | null;
  try {
    root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  } catch {
    throw invalidFolder();
  }
  if (root?.namespaceURI !== DAV || root.localName !== 'multistatus') throw invalidFolder();
  return Array.from(root.getElementsByTagNameNS(DAV, 'response'));
}

function davText(response: Element, local: string): string {
  return response.getElementsByTagNameNS(DAV, local)[0]?.textContent?.trim() ?? '';
}

/** A successful resourcetype can identify a collection even when its href has no trailing slash. */
function isCollection(response: Element): boolean {
  for (const stat of Array.from(response.getElementsByTagNameNS(DAV, 'propstat'))) {
    const status = davText(stat, 'status');
    if (status && !/^HTTP\/\S+\s+2\d\d\b/i.test(status)) continue;
    for (const type of Array.from(stat.getElementsByTagNameNS(DAV, 'resourcetype'))) {
      if (type.getElementsByTagNameNS(DAV, 'collection').length) return true;
    }
  }
  return false;
}

/** Compare DAV path spellings without turning an encoded slash into a path boundary. */
function collectionPath(url: URL): string {
  return url.pathname.replace(/\/+$/, '').replace(/%[\da-f]{2}/gi, escaped => {
    const char = String.fromCharCode(parseInt(escaped.slice(1), 16));
    return /^[A-Za-z0-9._~-]$/.test(char) ? char : escaped.toUpperCase();
  });
}

function describesFolder(response: Element, folder: URL): boolean {
  const href = davText(response, 'href');
  if (!href || !isCollection(response)) return false;
  try {
    const resource = new URL(href, folder);
    return resource.origin === folder.origin && collectionPath(resource) === collectionPath(folder);
  } catch {
    return false;
  }
}

export function parseMultistatus(xml: string): WebDAVFile[] {
  const out: WebDAVFile[] = [];
  for (const response of davResponses(xml)) {
    // Split before decoding so a literal %3F or %23 stays part of the name.
    const path = davText(response, 'href').split(/[?#]/, 1)[0];
    if (!path || path.endsWith('/') || isCollection(response)) continue;
    let name = path.slice(path.lastIndexOf('/') + 1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // Some servers return a literal percent sign.
    }
    if (name) out.push({ name, lastModified: davText(response, 'getlastmodified') || null });
  }
  return out;
}

/** What list() asks the server for; allprop replies still parse, this just keeps them small. */
const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><getlastmodified/><resourcetype/></prop></propfind>';

export interface WebDAVClient {
  /** The folder the files live in, normalized. */
  readonly url: string;
  /**
   * Proves the URL and the credentials: the folder answers a PROPFIND.
   * With `create`, a folder the server does not have yet is made — its last
   * segment only, never a missing parent (issue #186).
   */
  check(options?: { create?: boolean }): Promise<void>;
  /** Writes a file, creating the folder when the server says it is missing. */
  upload(name: string, text: string): Promise<void>;
  /** Reads a file or throws `not-found` on a confirmed miss. Sync callers
   * supply the format to distinguish a renamed download from a JSON error. */
  download(name: string, expectedFormat?: string): Promise<string>;
  /** The folder's files with their last-modified dates; `not-found` when the folder itself is missing. */
  list(): Promise<WebDAVFile[]>;
}

export interface WebDAVDeps {
  fetch: typeof fetch;
  /** A retired sync must not create a folder or retry an upload. */
  isCurrent?: () => boolean;
  timeoutMs?: number;
  /**
   * An AbortController from a chrome window, one per request (#169).
   * Cancelling a reply's stream does not close Gecko's connection (measured
   * 2026-10-04: the socket of a stalled reply stayed open for minutes after
   * the cancel); aborting the request's signal does. Null, or absent, when
   * no window is up: the request is then still bounded, not closed.
   */
  newAbortController?: () => AbortController | null;
}

/** A reply, and the abort that closes its connection. */
interface Reply {
  response: Response;
  abort: () => void;
  differentName: boolean;
}

/** A DAV alias can change the parent path while keeping the resource name.
 * An unrelated response can have any Content-Type or none at all (#675). */
function redirectedToDifferentName(target: string, response: Response): boolean {
  if (!response.redirected) return false;
  const name = (address: string) => collectionPath(new URL(address)).split('/').at(-1);
  return !response.url || name(target) !== name(response.url);
}

function unexpectedRedirect(response: Response): WebDAVError {
  return new WebDAVError('http', 'The WebDAV request was redirected to a different resource. Check the folder address and login details.', response.status);
}

function incompleteDownload(response: Response): WebDAVError {
  return new WebDAVError('http', 'The server did not return the complete file.', response.status);
}

/** The headers count encoded bytes. After fetch decompresses a reply,
 * only the headers can still be compared to each other (#678). */
function downloadSize(response: Response): number | undefined {
  const length = response.headers.get('Content-Length');
  let size = length === null ? undefined : Number(length);
  const range = response.headers.get('Content-Range');
  if (range !== null) {
    const bytes = /^bytes\s+0+-(\d+)\/(\d+)$/i.exec(range.trim());
    if (!bytes) throw incompleteDownload(response);
    const total = Number(bytes[2]);
    if (!Number.isSafeInteger(total) || Number(bytes[1]) !== total - 1) throw incompleteDownload(response);
    if (size !== undefined && size !== total) throw incompleteDownload(response);
    size = total;
  }
  const encoding = response.headers.get('Content-Encoding')?.trim().toLowerCase();
  return !encoding || encoding === 'identity' ? size : undefined;
}

function expectedFile(text: string, format?: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    return format === undefined || ('format' in value && value.format === format);
  } catch {
    return false;
  }
}

/** The chunks of a reply laid end to end in one array of `size` bytes. */
function joinBytes(parts: Uint8Array[], size: number): Uint8Array {
  const whole = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    whole.set(part, offset);
    offset += part.length;
  }
  return whole;
}

export function createWebDAVClient(cfg: WebDAVConfig, deps: WebDAVDeps): WebDAVClient {
  const url = normalizeWebDAVURL(cfg.url);
  const timeoutMs = deps.timeoutMs ?? WEBDAV_TIMEOUT_MS;
  const auth: Record<string, string> = cfg.username ? { Authorization: basicAuthHeader(cfg.username, cfg.password) } : {};

  function newController(): AbortController | null {
    try {
      return deps.newAbortController?.() ?? null;
    } catch {
      return null;
    }
  }

  async function request(method: string, target: string, init: { headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
    if (deps.isCurrent && !deps.isCurrent()) throw new WebDAVError('config', 'Sync stopped.');
    const controller = newController();
    const abort = () => {
      try {
        controller?.abort();
      } catch {
        // Best-effort: the error the caller gets is what matters
      }
    };
    let response: Response;
    try {
      response = await withTimeout(
        deps.fetch(target, {
          method,
          headers: { ...auth, ...init.headers },
          body: init.body,
          cache: 'no-store',
          ...(controller ? { signal: controller.signal } : {}),
        }),
        timeoutMs,
        () => new WebDAVError('network', `No reply from ${url} within ${Math.round(timeoutMs / 1000)} s.`),
        abort,
      );
    } catch (e) {
      if (e instanceof WebDAVError) throw e;
      throw new WebDAVError('network', `Cannot reach ${url}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new WebDAVError('auth', `The server rejected the username or password (HTTP ${response.status}).`, response.status);
    }
    const differentName = redirectedToDifferentName(target, response);
    // A successful read can still identify the file or DAV collection by
    // its contents. A status alone cannot authorize MKCOL or confirm a PUT.
    const canVerifyBody = (method === 'GET' && response.status === 200) || (method === 'PROPFIND' && response.ok);
    if (differentName && !canVerifyBody) {
      abort();
      response.body?.cancel().catch(() => {});
      throw unexpectedRedirect(response);
    }
    return { response, abort, differentName };
  }

  const failed = (what: string, response: Response) => new WebDAVError('http', `${what} failed: HTTP ${response.status}.`, response.status);

  /**
   * A reply's body as text (#169). The timeout in request() ends when the
   * headers arrive, and a server that then stops sending would leave the
   * read pending for good — and with it the single-flight sync waiting on
   * it, for the rest of the session. So every chunk must come within the
   * timeout: the gap is bounded, not the whole body, and a reply that keeps
   * arriving, however slowly, still finishes. A failure aborts the request,
   * which closes the connection rather than leaving it open behind the
   * rejection, and cancels the stream, the one release left when no
   * controller could be made. The bytes are kept as they come and turned
   * into text once, at the end, so a character split between two chunks
   * needs no care.
   */
  async function readText({ response, abort }: Reply, expectedSize?: number): Promise<string> {
    const stalled = () => new WebDAVError('network', `The reply from ${url} stalled: nothing arrived for ${Math.round(timeoutMs / 1000)} s.`);
    const tooLarge = () => new WebDAVError('http', `The reply from ${url} is larger than ${WEBDAV_MAX_REPLY_BYTES / 1024 / 1024} MB.`);
    const checkSize = (size: number) => {
      if (expectedSize !== undefined && size !== expectedSize) {
        abort();
        throw incompleteDownload(response);
      }
    };
    const body = response.body;
    if (!body) {
      const text = await withTimeout(response.text(), timeoutMs, stalled, abort);
      if (expectedSize !== undefined) checkSize(new TextEncoder().encode(text).length);
      return text;
    }
    if (Number(response.headers.get('content-length')) > WEBDAV_MAX_REPLY_BYTES) {
      abort();
      body.cancel().catch(() => {});
      throw tooLarge();
    }
    const reader = body.getReader();
    const nextChunk = () => withTimeout(reader.read(), timeoutMs, stalled);
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      let chunk = await nextChunk();
      while (!chunk.done) {
        size += chunk.value.length;
        if (size > WEBDAV_MAX_REPLY_BYTES) throw tooLarge();
        parts.push(chunk.value);
        chunk = await nextChunk();
      }
    } catch (e) {
      abort();
      reader.cancel().catch(() => {});
      if (e instanceof WebDAVError) throw e;
      throw new WebDAVError('network', `The reply from ${url} broke off: ${e instanceof Error ? e.message : String(e)}`);
    }
    checkSize(size);
    return new TextDecoder().decode(joinBytes(parts, size));
  }

  return {
    url,

    async check(options) {
      const probe = () => request('PROPFIND', url, { headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: PROPFIND_BODY });
      let reply = await probe();
      const { response } = reply;
      if (response.status === 404) {
        if (!options?.create) throw new WebDAVError('not-found', `The folder ${url} does not exist yet. Enable creates it.`, 404);
        // Enable is the commit point every use of the folder waits for, so
        // it is what makes the folder the README's examples name (issue
        // #186). A 405 means it exists after all; a 409 is RFC 4918's
        // missing parent, which is left to the user: creating a chain of
        // folders would turn a typo into a tree on their server.
        const { response: made } = await request('MKCOL', url);
        if (made.status === 409) {
          throw new WebDAVError('not-found', `The folder ${url} cannot be created: the folder above it does not exist. Check the address.`, 409);
        }
        if (made.status === 201) return;
        if (!made.ok && made.status !== 405) throw failed(`Creating the folder ${url}`, made);
        reply = await probe();
      }
      if (!reply.response.ok) throw failed('PROPFIND', reply.response);
      const folder = new URL(reply.response.url || url);
      if (!davResponses(await readText(reply)).some(entry => describesFolder(entry, folder))) throw invalidFolder();
    },

    async upload(name, text) {
      checkWebDAVUploadSize(text);
      const target = webDAVResourceURL(url, name);
      const put = async () => (await request('PUT', target, { headers: { 'Content-Type': 'application/json' }, body: text })).response;
      let response = await put();
      // RFC 4918 answers 409 to a PUT whose parent collection is missing;
      // some servers say 404. Make the folder and write once more. A 405
      // from MKCOL means the folder exists after all.
      if (response.status === 404 || response.status === 409) {
        const { response: made } = await request('MKCOL', url);
        if (!made.ok && made.status !== 405) throw failed(`Creating the folder ${url}`, made);
        response = await put();
      }
      if (![200, 201, 204].includes(response.status)) throw failed('Upload', response);
    },

    async download(name, expectedFormat) {
      const target = webDAVResourceURL(url, name);
      const reply = await request('GET', target);
      const { response } = reply;
      if (response.status === 404) throw new WebDAVError('not-found', `No backup on the server yet (${target} not found).`, 404);
      // An incomplete read must never enter the damaged-file repair path.
      let size: number | undefined;
      try {
        if (response.status !== 200) throw failed('Download', response);
        size = downloadSize(response);
      } catch (error) {
        reply.abort();
        response.body?.cancel().catch(() => {});
        throw error;
      }
      const text = await readText(reply, size);
      if (reply.differentName && !expectedFile(text, expectedFormat)) throw unexpectedRedirect(response);
      return text;
    },

    async list() {
      const reply = await request('PROPFIND', url, { headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: PROPFIND_BODY });
      const { response } = reply;
      if (response.status === 404) {
        throw new WebDAVError('not-found', `The folder ${url} does not exist. It is created on the first upload.`, 404);
      }
      if (!response.ok) throw failed('PROPFIND', response);
      return parseMultistatus(await readText(reply));
    },
  };
}
