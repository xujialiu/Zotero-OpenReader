import http from 'node:http';

const files = new Map();
const requests = [];
const iso = () => new Date().toUTCString();
const encodedPath = (name) => '/dav/' + encodeURIComponent(name);

function fileSummary() {
  return [...files.entries()].map(([name, body]) => {
    let parsed = null;
    try { parsed = JSON.parse(body); } catch {}
    const settings = parsed?.settings ?? {};
    const docEntries = Object.entries(settings).filter(([key]) => key.startsWith('documentReplacements.user/'));
    let rows = 0;
    for (const [, raw] of docEntries) {
      try { rows += JSON.parse(raw)?.rows?.length ?? 0; } catch {}
    }
    return { bytes: Buffer.byteLength(body), documentRowKeys: docEntries.length, documentRows: rows };
  });
}

function multistatus(depth) {
  const entries = [
    '<d:response><d:href>/dav/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getlastmodified>' + iso() + '</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>',
  ];
  if (depth === '1') {
    for (const [name] of files) entries.push(
      '<d:response><d:href>' + encodedPath(name) + '</d:href><d:propstat><d:prop><d:resourcetype/><d:getlastmodified>' + iso() + '</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>',
    );
  }
  return '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">' + entries.join('') + '</d:multistatus>';
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/__stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ requests, fileCount: files.size, files: fileSummary() }));
    return;
  }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/dav/' && req.method === 'PROPFIND') {
    requests.push({ method: req.method, path: url.pathname, depth: req.headers.depth ?? '' });
    const xml = multistatus(req.headers.depth ?? '0');
    res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8', 'content-length': Buffer.byteLength(xml) });
    res.end(xml);
    return;
  }
  if (url.pathname.startsWith('/dav/') && url.pathname !== '/dav/') {
    const name = decodeURIComponent(url.pathname.slice('/dav/'.length));
    if (req.method === 'PUT') {
      let body = '';
      for await (const chunk of req) body += chunk;
      requests.push({ method: req.method, path: url.pathname, bytes: Buffer.byteLength(body) });
      const existed = files.has(name);
      files.set(name, body);
      res.writeHead(existed ? 204 : 201);
      res.end();
      return;
    }
    if (req.method === 'GET') {
      requests.push({ method: req.method, path: url.pathname });
      if (!files.has(name)) { res.writeHead(404); res.end(); return; }
      const body = files.get(name);
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    if (req.method === 'DELETE') {
      requests.push({ method: req.method, path: url.pathname });
      files.delete(name);
      res.writeHead(204); res.end(); return;
    }
  }
  requests.push({ method: req.method, path: url.pathname });
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\n');
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
