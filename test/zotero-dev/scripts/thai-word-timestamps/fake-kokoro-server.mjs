// Local Kokoro-FastAPI-shaped fixture for #301 and #303. No external request.
import fs from 'node:fs';
import http from 'node:http';

const requestedPort = Number(process.env.ZTTS_FAKE_PORT || 0);
const logFile = process.env.ZTTS_FAKE_LOG || '';
const voices = ['af_bella'];
const sampleRate = 16_000;
const thaiWords = ['ฉัน', 'ชอบ', 'อ่าน', 'หนังสือ'];
const thaiTimestamps = [0, 1, 2, 3].map((start_time, index) => ({
  word: thaiWords[index], start_time, end_time: start_time + 0.5,
}));
const counts = { voices: 0, captioned: 0, speech: 0 };

function wav(seconds) {
  const samples = Math.max(1, Math.round(sampleRate * seconds));
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

function send(response, status, body, type = 'application/json') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': data.length,
    'Access-Control-Allow-Origin': '*',
  });
  response.end(data);
}

function log(record) {
  if (!logFile) return;
  try { fs.appendFileSync(logFile, JSON.stringify({ at: Date.now(), ...record }) + '\n'); } catch { /* optional trace */ }
}

const server = http.createServer((request, response) => {
  if (request.method === 'OPTIONS') return send(response, 204, Buffer.alloc(0));
  if (request.method === 'GET' && request.url === '/v1/audio/voices') {
    counts.voices++;
    log({ path: request.url, n: counts.voices });
    return send(response, 200, JSON.stringify({ voices: voices.map(id => ({ id, name: `Fixture ${id}` })) }));
  }
  if (request.method === 'GET' && request.url === '/stats') return send(response, 200, JSON.stringify(counts));
  if (request.method === 'POST' && (request.url === '/dev/captioned_speech' || request.url === '/v1/audio/speech')) {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      let input = '';
      let voice = voices[0];
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        input = String(body.input || '');
        voice = String(body.voice || voice);
      } catch { /* return a harmless silent clip */ }
      const compact = input.replace(/\s+/g, '');
      const tokens = input.trim().split(/\s+/u).filter(Boolean);
      const thai = compact === thaiWords.join('');
      const timestamps = thai ? thaiTimestamps : tokens.map((word, index) => ({
        word,
        start_time: index * 0.05,
        end_time: index * 0.05 + 0.04,
      }));
      const seconds = thai ? 4.25 : Math.max(1, tokens.length * 0.05 + 0.5);
      const audio = wav(seconds);
      if (request.url === '/dev/captioned_speech') {
        counts.captioned++;
        log({ path: request.url, voice, chars: input.length, input, timestamps: timestamps.length, n: counts.captioned });
        return send(response, 200, JSON.stringify({ audio: audio.toString('base64'), timestamps }));
      }
      counts.speech++;
      log({ path: request.url, voice, chars: input.length, input, n: counts.speech });
      return send(response, 200, audio, 'audio/wav');
    });
    return;
  }
  return send(response, 404, JSON.stringify({ error: 'not found' }));
});

server.listen(requestedPort, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(JSON.stringify({ port: address?.port, pid: process.pid }) + '\n');
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
