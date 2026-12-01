import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';

const app = new Hono();

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'case-closed' });
});

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});

export default app;
