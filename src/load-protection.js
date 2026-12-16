// Public metadata cache with single-flight request coalescing.
// Keeps identical traffic bursts away from the small managed PostgreSQL instance.
const TTL_MS = 15000;
const MAX_ENTRIES = 300;
const CACHE_CONTROL = 'public, max-age=10, stale-while-revalidate=30';

function isPublicMetadata(path) {
  return /^\/api\/anime(?:\/[^/]+)?$/.test(path) ||
    /^\/api\/studios(?:\/[^/]+)?$/.test(path) ||
    path === '/api/site-settings' ||
    path === '/api/branding' ||
    /^\/api\/manga(?:\/[^/]+)?$/.test(path);
}

export function registerLoadProtection(app) {
  const cache = new Map();
  const pending = new Map();
  let generation = 0;

  const middleware = async (req, res, next) => {
    if (req.method !== 'GET') {
      if (/^\/api\/admin\//.test(req.path) && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        generation++;
        cache.clear();
      }
      return next();
    }
    if (!isPublicMetadata(req.path) || req.headers.authorization || req.headers.cookie) return next();

    const key = req.originalUrl;
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now) {
      res.set('Cache-Control', CACHE_CONTROL);
      res.set('X-PrimeHindi-Cache', 'HIT');
      return res.status(hit.status).json(hit.body);
    }
    if (hit) cache.delete(key);

    const waiting = pending.get(key);
    if (waiting) {
      const shared = await waiting;
      if (shared) {
        res.set('Cache-Control', CACHE_CONTROL);
        res.set('X-PrimeHindi-Cache', 'COALESCED');
        return res.status(shared.status).json(shared.body);
      }
      return next();
    }

    const startedGeneration = generation;
    let resolvePending;
    let settled = false;
    const promise = new Promise((resolve) => { resolvePending = resolve; });
    pending.set(key, promise);
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolvePending(value);
    };
    res.once('finish', () => {
      settle(null);
      if (pending.get(key) === promise) pending.delete(key);
    });

    res.set('X-PrimeHindi-Cache', 'MISS');
    const sendJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode || 200;
      if (status >= 200 && status < 300 && generation === startedGeneration) {
        const bytes = Buffer.byteLength(JSON.stringify(body));
        if (bytes <= 2 * 1024 * 1024) {
          const entry = { status, body, expiresAt: Date.now() + TTL_MS };
          cache.delete(key);
          cache.set(key, entry);
          while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
          res.set('Cache-Control', CACHE_CONTROL);
          settle({ status, body });
        }
      }
      return sendJson(body);
    };
    return next();
  };

  const stack = app.router?.stack;
  if (!Array.isArray(stack)) throw new Error('Express router stack is unavailable');
  const before = stack.length;
  app.use(middleware);
  const layer = stack.splice(before)[0];
  if (!layer) throw new Error('Could not register load protection middleware');
  // express-rate-limit mounts as an anonymous middleware in this Express version.
  // Insert before that layer, but after Helmet, CORS and JSON parsing.
  const limiterIndex = stack.findIndex((item) => item.name === '<anonymous>' && !item.route);
  const firstRoute = stack.findIndex((item) => item.route);
  const insertAt = limiterIndex >= 0 ? limiterIndex : (firstRoute >= 0 ? firstRoute : stack.length);
  stack.splice(insertAt, 0, layer);
  console.log('[load-protection] public metadata cache and single-flight enabled');
}
