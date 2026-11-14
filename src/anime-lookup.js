// Admin anime metadata lookup (additive). GET /api/admin/anime-lookup?q=<title>
// The browser never calls the metadata API itself: the server does, with a timeout and clear errors.
// Staff only (owner, or an active admin_team member: admin or editor). Read-only, no database writes.
import jwt from 'jsonwebtoken';
import pg from 'pg';

const OWNER_EMAIL = 'primordialdubbers@gmail.com';
const UPSTREAM = 'https://api.tenrai.org/v1/anime';
const TIMEOUT_MS = 15000;

export function registerAnimeLookup(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 1
  });

  async function staffOnly(req, res, next) {
    let payload;
    try {
      payload = jwt.verify((req.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    try {
      const user = (await pool.query('select id,email from users where id=$1', [payload.id])).rows[0];
      if (!user) return res.status(403).json({ error: 'Staff access required' });
      const email = String(user.email || '').toLowerCase();
      let allowed = email === OWNER_EMAIL;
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
    const q = String(req.query.q || '').trim().slice(0, 160);
    if (!q) return res.status(400).json({ error: 'Enter an anime title to search.' });
    try {
      const upstream = await fetch(UPSTREAM + '?q=' + encodeURIComponent(q) + '&limit=1', {
        headers: { Accept: 'application/json', 'User-Agent': 'PrimeHindiAdmin/1.0' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      if (upstream.status === 429) {
        return res.status(429).json({ error: 'Anime metadata service is rate-limiting searches. Wait a few seconds and try again.' });
      }
      if (!upstream.ok) {
        return res.status(502).json({ error: 'Anime metadata service returned HTTP ' + upstream.status + '. Please retry shortly.' });
      }
      let payload;
      try {
        payload = await upstream.json();
      } catch {
        return res.status(502).json({ error: 'Anime metadata service sent an unreadable response. Please retry shortly.' });
      }
      const data = Array.isArray(payload && payload.data) ? payload.data.slice(0, 1) : [];
      res.set('Cache-Control', 'no-store');
      return res.json({ data });
    } catch (e) {
      const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      console.error('Anime metadata lookup failed:', e && e.message);
      return res.status(timedOut ? 504 : 502).json({
        error: timedOut
          ? 'Anime metadata service took too long to respond (15-second limit). Try again or fill the form manually.'
          : 'Could not reach the anime metadata service from the server. Try again shortly or fill the form manually.'
      });
    }
  });
}
