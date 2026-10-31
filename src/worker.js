import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';

// Cloudflare validates the script at upload time in global scope. Reading the Hyperdrive
// connectionString there generates random credentials, which is disallowed (error 10021).
// So nothing touching bindings runs at import time; everything boots on the first request.
let booting;

class BootError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function boot() {
  if (!env.HYPERDRIVE) throw new BootError('HYPERDRIVE_BINDING_MISSING', 'HYPERDRIVE binding is required.');
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new BootError('JWT_SECRET_MISSING', 'JWT_SECRET Worker secret (min 32 chars) is not set on the Worker.');
  }
  Object.assign(process.env, {
    CLOUDFLARE_WORKER: 'true',
    DATABASE_SSL: '',
    JWT_SECRET: env.JWT_SECRET,
    FRONTEND_URL: env.FRONTEND_URL || 'https://prime-hindiweb.vercel.app',
    PROXY_SHARED_SECRET: env.PROXY_SHARED_SECRET || '',
    ADMIN_MFA_CODE: env.ADMIN_MFA_CODE || '',
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID || '',
    BREVO_API_KEY: env.BREVO_API_KEY || ''
  });
  process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
  try {
    await import('./start.js');
  } catch (error) {
    throw new BootError('APP_IMPORT_FAILED', String(error?.message || error).replace(/[a-z]+:\/\/\S+/gi, '[redacted-url]').slice(0, 200));
  }
  return httpServerHandler({ port: 3000 });
}

export default {
  async fetch(request, _env, ctx) {
    try {
      booting ??= boot();
      const handler = await booting;
      process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
      return await handler.fetch(request, _env, ctx);
    } catch (error) {
      booting = undefined;
      const known = error instanceof BootError;
      console.error('Worker request failed:', error?.code || '', error?.message || error);
      // Only our own boot checks are echoed back (they never contain secret values).
      return Response.json(
        { ok: false, error: 'Backend unavailable', ...(known ? { reason: error.code, detail: error.message } : { reason: 'REQUEST_FAILED' }) },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }
};
