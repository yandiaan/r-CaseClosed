// Local preview of the shipped WebGL client using the Dev B inspection fixture.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const client = resolve(root, 'dist/client');
const port = Number(process.env.STUDIO_PORT ?? 4178);
const contentTypes = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json',
  '.css': 'text/css', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const sessions = new Map();
const init = JSON.parse(await readFile(resolve(root, 'src/shared/mocks/init.json'), 'utf8'));
const results = JSON.parse(await readFile(resolve(root, 'unity/MockData', init.case.date + '.json'), 'utf8'));
await stat(resolve(client, 'index.html'));

function send(res, status, json) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(json));
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      let key = (req.headers.cookie || '').match(/(?:^|; )studio=([\w-]+)/)?.[1];
      if (!sessions.has(key)) {
        key = randomUUID();
        sessions.set(key, new Set());
        res.setHeader('set-cookie', 'studio=' + key + '; Path=/; HttpOnly; SameSite=Strict');
      }
      const seen = sessions.get(key);
      if (url.pathname === '/api/init' && req.method === 'GET') {
        const response = structuredClone(init);
        response.user.lang = req.headers['accept-language']?.startsWith('id') ? 'id' : 'en';
        response.session.inspectedObjectIds = [...seen];
        response.session.evidence = [...seen].map(id => results.find(r => r.objectId === id).evidence).filter(Boolean);
        for (const obj of response.case.sceneObjects) {
          obj.inspected = seen.has(obj.id);
          obj.foundEvidenceId = response.session.evidence.find(e => e.objectId === obj.id)?.id ?? null;
        }
        return send(res, 200, response);
      }
      if (url.pathname === '/api/inspect' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) return send(res, 413, {});
        }
        const { objectId } = JSON.parse(body);
        const result = results.find(r => r.objectId === objectId);
        if (result) {
          const alreadyInspected = seen.has(objectId);
          seen.add(objectId);
          return send(res, 200, { ...result, alreadyInspected });
        }
      }
      return send(res, 404, { v: 1, error: { code: 'NOT_FOUND', message: 'Unknown preview action.' } });
    }
    const path = resolve(client, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!path.startsWith(client + sep) || !(await stat(path)).isFile()) return send(res, 404, {});
    res.writeHead(200, { 'content-type': contentTypes[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  } catch (error) {
    send(res, error.code === 'ENOENT' ? 404 : 400, {});
  }
}).listen(port, '127.0.0.1', () => console.log('CaseClosed · local fixture · http://127.0.0.1:' + port));
