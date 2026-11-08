import { env as globalEnv } from 'cloudflare:workers';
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

async function boot(bindings) {
  // Prefer the per-request bindings object. It is the canonical Worker entrypoint API and
  // avoids relying on an imported global env proxy when initializing the Node compatibility layer.
  const runtimeEnv = bindings || globalEnv;
  if (!runtimeEnv?.HYPERDRIVE) {
    throw new BootError('HYPERDRIVE_BINDING_MISSING', 'HYPERDRIVE binding is required.');
  }
  const jwtSecret = runtimeEnv.JWT_SECRET;
  if (typeof jwtSecret !== 'string' || jwtSecret.length < 32) {
    throw new BootError('JWT_SECRET_MISSING', 'JWT_SECRET Worker secret (min 32 chars) is not available to the request handler.');
  }

  Object.assign(process.env, {
    CLOUDFLARE_WORKER: 'true',
    DATABASE_SSL: '',
    JWT_SECRET: jwtSecret,
    FRONTEND_URL: runtimeEnv.FRONTEND_URL || 'https://prime-hindiweb.vercel.app',
    PROXY_SHARED_SECRET: runtimeEnv.PROXY_SHARED_SECRET || '',
    ADMIN_MFA_CODE: runtimeEnv.ADMIN_MFA_CODE || '',
    GOOGLE_CLIENT_ID: runtimeEnv.GOOGLE_CLIENT_ID || '',
    BREVO_API_KEY: runtimeEnv.BREVO_API_KEY || ''
  });
  process.env.DATABASE_URL = runtimeEnv.HYPERDRIVE.connectionString;
  try {
    await import('./start.js');
  } catch (error) {
    throw new BootError('APP_IMPORT_FAILED', String(error?.message || error).replace(/[a-z]+:\/\/\S+/gi, '[redacted-url]').slice(0, 200));
  }
  return httpServerHandler({ port: 3000 });
}

export default {
  async fetch(request, workerEnv, ctx) {
    const runtimeEnv = workerEnv || globalEnv;
    try {
      booting ??= boot(runtimeEnv);
      const handler = await booting;
      process.env.DATABASE_URL = runtimeEnv.HYPERDRIVE.connectionString;
      return await handler.fetch(request, runtimeEnv, ctx);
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
