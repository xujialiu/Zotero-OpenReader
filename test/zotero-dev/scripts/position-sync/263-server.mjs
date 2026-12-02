import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, appendFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [option, stateDirArg] = process.argv.slice(2);
if (option !== '--state-dir' || !stateDirArg) {
  console.error('Usage: node 263-server.mjs --state-dir <empty scratch directory>');
  process.exit(2);
}
const stateDir = resolve(stateDirArg);
const dirs = {
  'folder-one': join(stateDir, 'folder-one'),
  'folder-two': join(stateDir, 'folder-two'),
};
const logPath = join(stateDir, 'requests.log');
await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })));

const allowed = new Set([
  'openreader-positions.json',
  'xujialiu-positions.json',
  'zotero-openreader-positions.json',
  'zotero-tts-positions.json',
]);
const desktopName = 'zotero-openreader-positions.json';
const failDesktopPut = {
  'folder-one': false,
  'folder-two': false,
};
const failedDesktopPuts = {
  'folder-one': 0,
  'folder-two': 0,
};

const server = createServer(async (req, res) => {
  const method = String(req.method || '').toUpperCase();
  const url = new URL(req.url, 'http://localhost');
  const respond = async (code, body = '') => {
    await appendFile(logPath, `${JSON.stringify({ method, path: url.pathname, code })}\n`);
    res.writeHead(code).end(body);
  };

  if (url.pathname === '/__control/status') {
    res.writeHead(200).end(JSON.stringify({ failDesktopPut, failedDesktopPuts }));
    return;
  }
  const control = /^\/__control\/(folder-one|folder-two)\/PUT$/.exec(url.pathname);
  if (control) {
    failDesktopPut[control[1]] = url.searchParams.get('fail') === '1';
    res.writeHead(200).end(JSON.stringify({ failDesktopPut }));
    return;
  }

  const match = /^\/dav\/(folder-one|folder-two)\/([A-Za-z0-9._-]+)$/.exec(url.pathname);
  const name = match ? match[2] : null;
  if (!match || method === 'PROPFIND' || !allowed.has(name)) {
    res.writeHead(404).end();
    return;
  }
  const folder = match[1];
  const file = join(dirs[folder], name);
  try {
    if (method === 'GET') {
      const text = await readFile(file);
      await respond(200, text);
      return;
    }
    if (method === 'PUT') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (name === desktopName && failDesktopPut[folder]) {
        failedDesktopPuts[folder]++;
        res.writeHead(500).end('requested current desktop PUT failure');
        return;
      }
      await writeFile(file, Buffer.concat(chunks));
      await respond(201);
      return;
    }
    res.writeHead(405).end();
  } catch (error) {
    if (error.code === 'ENOENT') {
      await respond(404);
      return;
    }
    res.writeHead(500).end(String(error));
  }
});

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  await writeFile(join(stateDir, 'port'), String(port));
  console.log(JSON.stringify({ port, log: logPath, dirs, pid: process.pid }));
});
