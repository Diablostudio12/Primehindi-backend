// Additive: the "party clock" used when the episode plays inside a third-party iframe player
// (e.g. Abyss) that cannot be controlled from the page. The host's clock may start negative
// (a countdown), so this endpoint accepts positions from -30 seconds upward.
import pg from 'pg';
import jwt from 'jsonwebtoken';

const PARTY_RE = /^[A-Z0-9]{6}$/;

export function registerPartyClock(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 1
  });
  pool.on('error', (error) => console.error('[party-clock] pool error:', error.message));

  app.post('/api/community/party/:code/clock', async (req, res) => {
    let user;
    try {
      const header = String(req.headers.authorization || '');
      if (!header.startsWith('Bearer ')) throw new Error('no token');
      const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET);
      const id = Number(payload.id);
      if (!Number.isInteger(id) || id < 1) throw new Error('bad id');
      const { rows } = await pool.query('SELECT id, is_banned FROM users WHERE id=$1', [id]);
      if (!rows[0] || rows[0].is_banned) throw new Error('no user');
      user = rows[0];
    } catch {
      return res.status(401).json({ error: 'Please sign in first.' });
    }
    const code = String(req.params.code || '').toUpperCase();
    if (!PARTY_RE.test(code)) return res.status(400).json({ error: 'Invalid party code.' });
    const b = req.body || {};
    const position = Number(b.position);
    if (typeof b.playing !== 'boolean' || !Number.isFinite(position) || position < -30 || position > 86400) {
      return res.status(400).json({ error: 'Invalid clock value.' });
    }
    const animeId = Number.parseInt(b.anime_id, 10);
    const episode = Number.parseInt(b.episode, 10);
    try {
      const party = (await pool.query(
        "SELECT host_id FROM watch_parties WHERE code=$1 AND updated_at > now() - interval '12 hours'", [code])).rows[0];
      if (!party) return res.status(404).json({ error: 'Party not found or already ended.' });
      if (party.host_id !== user.id) return res.status(403).json({ error: 'Only the host controls the party clock.' });
      await pool.query(
        `UPDATE watch_parties SET playing=$2, position=$3, anime_id=COALESCE($4, anime_id),
         episode=COALESCE($5, episode), updated_at=now() WHERE code=$1`,
        [code, b.playing, position, Number.isInteger(animeId) ? animeId : null, Number.isInteger(episode) ? episode : null]);
      res.json({ ok: true });
    } catch (error) {
      console.error('[party-clock] update failed:', error.message);
      res.status(500).json({ error: 'Could not update the party clock.' });
    }
  });
}
