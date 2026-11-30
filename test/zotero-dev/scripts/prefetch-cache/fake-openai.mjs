import http from 'node:http';

const requests = [];
const sampleRate = 16_000;
const sampleCount = sampleRate / 2;
const wav = Buffer.alloc(44 + sampleCount * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVE', 8);
wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(sampleCount * 2, 40);

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/__stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ count: requests.length, requests }));
    return;
  }
  if (req.method === 'GET' && req.url === '/__reset') {
    requests.length = 0;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ reset: true }));
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/audio/speech') {
    let body = '';
    for await (const chunk of req) body += chunk;
    let parsed = {};
    try { parsed = JSON.parse(body); } catch {}
    const input = String(parsed.input ?? '');
    requests.push({ at: Date.now(), model: parsed.model ?? null, voice: parsed.voice ?? null,
      inputLength: input.length, exactNote: input === 'A final note.', containsFi: input.includes('fi'),
      ordinaryParagraph: input === 'An ordinary line continues here.' });
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length });
    res.end(wav);
    return;
  }
  if (req.method === 'GET' && req.url === '/v1/audio/voices') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ voices: ['cache-test-voice'] }));
    return;
  }
  if (req.method === 'GET' && req.url === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'cache-model-a' }, { id: 'cache-model-b' }] }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  process.stdout.write(JSON.stringify({ port }) + '\n');
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
