// Admin anime metadata lookup (read-only). Uses Jikan server-side so browser clients
// never hit the public metadata API directly. Staff-only; no database writes.
import jwt from 'jsonwebtoken';
import pg from 'pg';

const OWNER_EMAIL = 'primordialdubbers@gmail.com';
const UPSTREAM = 'https://api.jikan.moe/v4/anime';
const TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const animeLookupCache = new Map();
const animeLookupFlights = new Map();
let lastUpstreamRequestAt = 0;
let requestQueue = Promise.resolve();

async function requestJikan(url) {
  const previous = requestQueue;
  let release;
  requestQueue = new Promise((resolve) => { release = resolve; });
  await previous;
  try {
    const wait = Math.max(0, 450 - (Date.now() - lastUpstreamRequestAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastUpstreamRequestAt = Date.now();
    return await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PrimeHindiAdmin/1.0 (anime metadata lookup)'
      },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } finally {
    release();
  }
}

export function registerAnimeLookup(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
  });

  async function staffOnly(req, res, next) {
    let payload;
    try {
      payload = jwt.verify((req.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    try {
      const user = (await pool.query('select id,email,role from users where id=$1', [payload.id])).rows[0];
      if (!user) return res.status(403).json({ error: 'Staff access required' });
      const email = String(user.email || '').toLowerCase();
      let allowed = email === OWNER_EMAIL || user.role === 'admin';
      if (!allowed) {
        const member = (await pool.query('select status from admin_team where email=$1', [email])).rows[0];
        allowed = Boolean(member) && member.status === 'active';
      }
      if (!allowed) return res.status(403).json({ error: 'This account has no active staff role' });
      return next();
    } catch (e) {
      console.error('Anime lookup auth check failed:', e.message);
      return res.status(500).json({ error: 'Could not verify your staff access. Please try again.' });
    }
  }

  app.get('/api/admin/anime-lookup', staffOnly, async (req, res) => {
    const q = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 160);
    if (q.length < 2) return res.status(400).json({ error: 'Enter at least 2 characters of an anime title.' });
    const key = q.toLocaleLowerCase();
    const cached = animeLookupCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      res.set('Cache-Control', 'no-store');
      return res.json(cached.value);
    }

    try {
      let pending = animeLookupFlights.get(key);
      if (!pending) {
        pending = (async () => {
          const upstream = await requestJikan(
            UPSTREAM + '?q=' + encodeURIComponent(q) + '&limit=1&sfw=true'
          );
          if (upstream.status === 429) {
            const error = new Error('Jikan is rate-limiting searches. Wait a few seconds and try again.');
            error.status = 429;
            throw error;
          }
          if (!upstream.ok) {
            const error = new Error('Jikan metadata service returned HTTP ' + upstream.status + '. Please retry shortly.');
            error.status = 502;
            throw error;
          }
          let payload;
          try {
            payload = await upstream.json();
          } catch {
            const error = new Error('Jikan sent an unreadable response. Please retry shortly.');
            error.status = 502;
            throw error;
          }
          const value = { data: Array.isArray(payload && payload.data) ? payload.data.slice(0, 1) : [] };
          animeLookupCache.set(key, {
            value,
            expiresAt: Date.now() + (value.data.length ? CACHE_TTL_MS : 2 * 60 * 1000)
          });
          if (animeLookupCache.size > 300) {
            const oldest = animeLookupCache.keys().next().value;
            if (oldest) animeLookupCache.delete(oldest);
          }
          return value;
        })();
        animeLookupFlights.set(key, pending);
        pending.finally(() => animeLookupFlights.delete(key)).catch(() => {});
      }
      const value = await pending;
      res.set('Cache-Control', 'no-store');
      return res.json(value);
    } catch (e) {
      const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      const status = Number(e && e.status) || (timedOut ? 504 : 502);
      console.error('Jikan anime lookup failed:', e && e.message);
      return res.status(status).json({
        error: timedOut
          ? 'Jikan took too long to respond (12-second limit). Please try again or fill the form manually.'
          : (e && e.message) || 'Could not reach Jikan. Please retry shortly.'
      });
    }
  });
}
