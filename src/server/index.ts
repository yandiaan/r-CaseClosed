import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { createApiApp } from './api/app';
import { getRequestContext } from './devvit/context';
import { systemClock } from './storage/clock';
import { createDevvitRedisAdapter } from './storage/redis';

const app = new Hono();

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'case-closed' });
});

const apiApp = createApiApp({
  redis: createDevvitRedisAdapter(),
  getContext: () => getRequestContext(),
  clock: systemClock,
});

app.route('/', apiApp);

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});

export default app;
