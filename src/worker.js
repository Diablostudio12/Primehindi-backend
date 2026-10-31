import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';

if (!env.HYPERDRIVE?.connectionString) {
  throw new Error('HYPERDRIVE binding is required.');
}
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET Worker secret must be at least 32 characters.');
}

// Existing application modules read process.env. Populate it from Worker bindings
// before importing the Express application so no legacy host variables are needed.
Object.assign(process.env, {
  CLOUDFLARE_WORKER: 'true',
  DATABASE_URL: env.HYPERDRIVE.connectionString,
  DATABASE_SSL: '',
  JWT_SECRET: env.JWT_SECRET,
  FRONTEND_URL: env.FRONTEND_URL || 'https://prime-hindiweb.vercel.app',
  PROXY_SHARED_SECRET: env.PROXY_SHARED_SECRET || '',
  ADMIN_MFA_CODE: env.ADMIN_MFA_CODE || '',
  GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
  BREVO_API_KEY: env.BREVO_API_KEY || ''
});

// start.js mounts the existing security and feature middleware, then server.js
// performs a read-only SELECT 1 and starts Express on the in-memory HTTP server.
await import('./start.js');

export default httpServerHandler({ port: 3000 });
