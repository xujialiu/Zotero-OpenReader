// Local, silent fixture for entry-language-picks #280. It holds the first
// Kokoro voice-list response until its timer or /__release, and records only
// synthesis route, voice id and input length (never speech text).
import http from 'node:http';

const arg = process.argv.find((value) => value.startsWith('--delay-ms='));
const delayMs = Math.max(0, Number(arg?.slice('--delay-ms='.length) ?? 6000) || 6000);
const sampleRate = 16_000;
const sampleCount = sampleRate / 4;
const wav = Buffer.alloc(44 + sampleCount * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVE', 8);
wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(sampleCount * 2, 40);

let listRequests = 0;
let listResponses = 0;
let listCanceled = 0;
const pendingLists = new Set();
const synthesis = [];
const sendVoices = (res) => {
  if (res.destroyed) { listCanceled++; return; }
  listResponses++;
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ voices: [{ id: 'af_bella', name: 'Fixture voice' }] }));
};
const release = () => {
  for (const entry of [...pendingLists]) entry.release?.();
};

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/__stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ listRequests, listResponses, listCanceled, listPending: pendingLists.size, synthesis }));
    return;
  }
  if (req.method === 'GET' && req.url === '/__release') {
    release();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ released: true }));
    return;
  }
  if (req.method === 'GET' && req.url === '/__fixture') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ voice: 'af_bella', language: 'en-US' }));
    return;
  }
  if (req.method === 'GET' && req.url === '/v1/audio/voices') {
    listRequests++;
    await new Promise((resolve) => {
      let timer;
      const entry = { release: null };
      const done = () => {
        if (!pendingLists.delete(entry)) return;
        clearTimeout(timer);
        sendVoices(res);
        resolve();
      };
      entry.release = done;
      pendingLists.add(entry);
      timer = setTimeout(done, delayMs);
      res.on('close', () => {
        if (!res.writableEnded && pendingLists.delete(entry)) {
          clearTimeout(timer);
          listCanceled++;
          resolve();
        }
      });
    });
    return;
  }
  if (req.method === 'POST' && (req.url === '/dev/captioned_speech' || req.url === '/v1/audio/speech')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    let value = {};
    try { value = JSON.parse(body); } catch {}
    const text = String(value.input ?? '');
    const route = req.url;
    if (route === '/v1/audio/speech') synthesis.push({ route, voice: value.voice ?? null, inputLength: text.length });
    if (route === '/dev/captioned_speech') {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('fixture uses the plain WAV route');
    } else {
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length });
      res.end(wav);
    }
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(JSON.stringify({ url: `http://127.0.0.1:${address.port}`, delayMs }) + '\n');
});
process.on('SIGTERM', () => { release(); server.close(() => process.exit(0)); });
