import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';

if (!env.HYPERDRIVE?.connectionString) {
  throw new Error('HYPERDRIVE binding is required.');
}
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET Worker secret must be at least 32 characters.');
}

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

await import('./start.js');

export default httpServerHandler({ port: 3000 });
