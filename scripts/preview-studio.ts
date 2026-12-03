import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { createApiApp } from '../src/server/api/app';
import { createMemoryRedis } from '../src/server/storage/memoryRedis';
import { parseUtcDateMs } from '../src/server/core/progression';

await stat('dist/client/index.html');

// Keep the demo repeatable while running the same routes and engine as the Reddit build.
const startedAt = Date.now();
const demoDay = parseUtcDateMs(process.env.STUDIO_DATE ?? '2026-12-01');
const clock = { now: () => demoDay + 8 * 3600_000 + Date.now() - startedAt };
const player = new AsyncLocalStorage<string>();
const api = createApiApp({
  clock,
  redis: createMemoryRedis({ clock }),
  getSecret: async () => 'mock-secret',
  getPostId: () => 't3_local_case',
  reddit: {
    submitComment: async () => ({ id: 't1_local_result', url: '' }),
    setUserFlair: async () => {},
    removeUserFlair: async () => {},
  },
  getContext: () => ({
    userId: player.getStore()!,
    username: 'Local detective',
    subredditId: 't5_mock',
    subredditName: 'CaseClosedTest',
  }),
});

const app = new Hono();
app.all('/api/*', async (c) => {
  let id = getCookie(c, 'studio');
  if (!id) {
    id = randomUUID();
    setCookie(c, 'studio', id, { httpOnly: true, sameSite: 'Strict', path: '/' });
  }
  const response = await player.run(id, () => api.fetch(c.req.raw));
  // Use browser locale for the demo while exercising the production routes.
  if (['/api/init', '/api/player'].includes(c.req.path) && response.ok && c.req.header('accept-language')?.startsWith('id')) {
    const result = await response.json();
    if (result.user) result.user.lang = 'id';
    else result.lang = 'id';
    return c.json(result);
  }
  return c.newResponse(response.body, response);
});
app.get('/', (c) => c.redirect('/splash.html'));
app.use('/*', serveStatic({ root: './dist/client' }));

const port = Number(process.env.STUDIO_PORT ?? 4178);
serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () => {
  console.log('CaseClosed · local studio · http://127.0.0.1:' + port);
});
