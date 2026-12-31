/**
 * Main application setup
 */

import { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { cors } from './middleware/cors.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { logger } from './middleware/logger.ts';
import api from './routes/index.ts';

const app = new Hono();

// Apply global security and operational middleware
app.use(
  '*',
  secureHeaders({
    xFrameOptions: 'DENY',
    xContentTypeOptions: 'nosniff',
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: 'max-age=31536000; includeSubDomains; preload',
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
    },
  }),
);
app.use('*', cors);
app.use('*', logger);
const defaultBodyLimit = bodyLimit({
  maxSize: 1 * 1024 * 1024, // 1MB payload limit
  onError: (c) => {
    return c.json({ status: 'error', message: 'Payload size exceeds 1MB limit' }, 413);
  },
});

const mediaBodyLimit = bodyLimit({
  maxSize: 8 * 1024 * 1024, // 8MB payload limit for media uploads & base64 receipt imports
  onError: (c) => {
    return c.json({ status: 'error', message: 'Payload size exceeds 8MB limit' }, 413);
  },
});

app.use('*', async (c, next) => {
  if (
    c.req.path === '/api/v1/media' ||
    c.req.path.startsWith('/api/v1/media/') ||
    c.req.path === '/api/v1/ai/parse-receipt'
  ) {
    return await mediaBodyLimit(c, next);
  }
  return await defaultBodyLimit(c, next);
});

// Root endpoint
app.get('/', (c: Context) => {
  return c.json({
    message: 'Pantry API',
    version: '1.0.0',
    endpoints: {
      api: '/api',
      health: '/api/health',
    },
  });
});

// Mount API routes
app.route('/api', api);

// Error handling
app.onError(errorHandler);

export default app;
