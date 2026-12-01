import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { context, createServer, getServerPort } from '@devvit/web/server';
import { createApiApp } from './api/app';
import { createDevvitRedditAdapter } from './api/reddit';
import { getRequestContext } from './devvit/context';
import { createSchedulerApp } from './scheduler/routes';
import { systemClock } from './storage/clock';
import { createDevvitRedisAdapter } from './storage/redis';

const app = new Hono();

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'case-closed' });
});

const redis = createDevvitRedisAdapter();

const apiApp = createApiApp({
  redis,
  reddit: createDevvitRedditAdapter(),
  getContext: () => getRequestContext(),
  getPostId: () => context.postId,
  clock: systemClock,
});

const schedulerApp = createSchedulerApp({
  redis,
  clock: systemClock,
});

app.route('/', apiApp);
app.route('/', schedulerApp);

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});

export default app;
