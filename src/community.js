// Additive community features: live chat rooms, watch parties and a mood-based anime assistant.
// Everything is plain HTTP (the frontend polls), so it needs no WebSocket support.
import pg from 'pg';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';

const ROOM_RE = /^(global|anime-\d{1,9}|party-[A-Z0-9]{6})$/;
const PARTY_RE = /^[A-Z0-9]{6}$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_BODY = 300;
const PARTY_TTL = "12 hours";

// Mood / topic words (English + Hinglish) -> genre names (matched case-insensitively).
const MOODS = [
  { words: ['sad', 'emotional', 'cry', 'rona', 'dukhi', 'heartbreak', 'tearjerker'], genres: ['drama', 'romance'] },
  { words: ['happy', 'funny', 'comedy', 'hasna', 'hasi', 'laugh', 'mazedaar', 'masti'], genres: ['comedy', 'slice of life'] },
  { words: ['action', 'fight', 'fighting', 'battle', 'lad', 'ladai', 'power'], genres: ['action'] },
  { words: ['love', 'romantic', 'romance', 'pyaar', 'pyar', 'girlfriend', 'crush'], genres: ['romance'] },
  { words: ['scary', 'horror', 'darr', 'dark', 'creepy', 'thriller'], genres: ['horror', 'thriller', 'mystery'] },
  { words: ['adventure', 'journey', 'travel', 'safar', 'explore'], genres: ['adventure', 'fantasy'] },
  { words: ['magic', 'fantasy', 'isekai', 'dragon', 'jadoo'], genres: ['fantasy', 'isekai'] },
  { words: ['sports', 'football', 'cricket', 'basketball', 'volleyball'], genres: ['sports'] },
  { words: ['mystery', 'detective', 'crime', 'investigation'], genres: ['mystery'] },
  { words: ['scifi', 'sci-fi', 'space', 'robot', 'mecha', 'future', 'futuristic'], genres: ['sci-fi', 'mecha'] },
  { words: ['chill', 'relax', 'relaxing', 'calm', 'peaceful', 'sukoon', 'cozy'], genres: ['slice of life', 'comedy'] },
  { words: ['school', 'college', 'student', 'students'], genres: ['school'] },
  { words: ['shounen', 'shonen', 'hero', 'superhero', 'ninja'], genres: ['shounen', 'action'] },
  { words: ['bored', 'surprise', 'anything', 'koi bhi', 'kuch bhi'], genres: [] }
];

export function registerCommunity(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 2
  });
  pool.on('error', (error) => console.error('[community] pool error:', error.message));

  const ready = (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS chat_messages(
      id BIGSERIAL PRIMARY KEY, room TEXT NOT NULL,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      display_name TEXT NOT NULL, body TEXT NOT NULL, hidden BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await pool.query('CREATE INDEX IF NOT EXISTS chat_messages_room_id ON chat_messages(room, id DESC)');
    await pool.query(`CREATE TABLE IF NOT EXISTS chat_reports(
      message_id BIGINT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(message_id, user_id))`);
    await pool.query(`CREATE TABLE IF NOT EXISTS watch_parties(
      code TEXT PRIMARY KEY, host_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      anime_id INT, episode INT, playing BOOLEAN NOT NULL DEFAULT false, position REAL NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  })().catch((e) => console.error('[community] migration failed:', e.message));

  async function authUser(req, res) {
    try {
      const header = String(req.headers.authorization || '');
      if (!header.startsWith('Bearer ')) throw new Error('no token');
      const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET);
      const id = Number(payload.id);
      if (!Number.isInteger(id) || id < 1) throw new Error('bad id');
      const { rows } = await pool.query('SELECT id, display_name, is_banned FROM users WHERE id=$1', [id]);
      if (!rows[0] || rows[0].is_banned) throw new Error('no user');
      return rows[0];
    } catch {
      res.status(401).json({ error: 'Please sign in first.' });
      return null;
    }
  }

  // Tiny in-memory limiter: at most `max` hits per `windowMs` per user and key.
  const hits = new Map();
  function limited(userId, key, max, windowMs) {
    const k = key + ':' + userId;
    const now = Date.now();
    const list = (hits.get(k) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) { hits.set(k, list); return true; }
    list.push(now);
    hits.set(k, list);
    return false;
  }
  setInterval(() => {
    const now = Date.now();
    for (const [k, list] of hits) if (!list.length || now - list[list.length - 1] > 120000) hits.delete(k);
  }, 60000).unref();

  const partyState = (row, hostName, userId) => {
    const age = Math.max(0, (Date.now() - new Date(row.updated_at).getTime()) / 1000);
    return {
      code: row.code,
      host: hostName,
      is_host: row.host_id === userId,
      anime_id: row.anime_id,
      episode: row.episode,
      playing: row.playing,
      position: row.playing ? row.position + age : row.position,
      server_time: Date.now()
    };
  };
  async function loadParty(code) {
    const { rows } = await pool.query(
      `SELECT p.*, u.display_name AS host_name FROM watch_parties p JOIN users u ON u.id=p.host_id
       WHERE p.code=$1 AND p.updated_at > now() - interval '${PARTY_TTL}'`, [code]);
    return rows[0] || null;
  }

  // ---------- Chat ----------
  app.get('/api/community/chat', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const room = String(req.query.room || 'global');
    if (!ROOM_RE.test(room)) return res.status(400).json({ error: 'Unknown chat room.' });
    const after = Math.max(0, Number.parseInt(req.query.after, 10) || 0);
    try {
      await ready;
      if (room.startsWith('party-') && !(await loadParty(room.slice(6)))) {
        return res.status(404).json({ error: 'This watch party has ended.' });
      }
      const { rows } = after
        ? await pool.query(
          `SELECT id, user_id, display_name, body, created_at FROM chat_messages
           WHERE room=$1 AND id>$2 AND NOT hidden ORDER BY id ASC LIMIT 100`, [room, after])
        : await pool.query(
          `SELECT * FROM (SELECT id, user_id, display_name, body, created_at FROM chat_messages
           WHERE room=$1 AND NOT hidden ORDER BY id DESC LIMIT 50) t ORDER BY id ASC`, [room]);
      res.set('Cache-Control', 'no-store');
      res.json({
        messages: rows.map((r) => ({ id: Number(r.id), name: r.display_name, body: r.body, at: r.created_at, mine: r.user_id === user.id }))
      });
    } catch (error) {
      console.error('[community] chat read failed:', error.message);
      res.status(500).json({ error: 'Could not load chat.' });
    }
  });

  app.post('/api/community/chat', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const room = String((req.body && req.body.room) || 'global');
    if (!ROOM_RE.test(room)) return res.status(400).json({ error: 'Unknown chat room.' });
    const body = String((req.body && req.body.body) || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!body) return res.status(400).json({ error: 'Write a message first.' });
    if (body.length > MAX_BODY) return res.status(400).json({ error: 'Messages can be up to ' + MAX_BODY + ' characters.' });
    if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|me|co|xyz|ru|ly)\b)/i.test(body)) {
      return res.status(400).json({ error: 'Links are not allowed in chat.' });
    }
    if (limited(user.id, 'chat-fast', 1, 1200) || limited(user.id, 'chat-min', 20, 60000)) {
      return res.status(429).json({ error: 'You are sending messages too fast. Slow down a little.' });
    }
    try {
      await ready;
      if (room.startsWith('party-') && !(await loadParty(room.slice(6)))) {
        return res.status(404).json({ error: 'This watch party has ended.' });
      }
      const dup = await pool.query(
        'SELECT 1 FROM chat_messages WHERE user_id=$1 AND room=$2 AND body=$3 AND created_at > now() - interval \'1 minute\' LIMIT 1',
        [user.id, room, body]);
      if (dup.rows[0]) return res.status(429).json({ error: 'You already sent that message.' });
      const { rows } = await pool.query(
        'INSERT INTO chat_messages(room, user_id, display_name, body) VALUES($1,$2,$3,$4) RETURNING id, created_at',
        [room, user.id, String(user.display_name || 'Anime fan').slice(0, 40), body]);
      if (Math.random() < 0.02) {
        pool.query("DELETE FROM chat_messages WHERE created_at < now() - interval '30 days'").catch(() => {});
      }
      res.json({ ok: true, id: Number(rows[0].id) });
    } catch (error) {
      console.error('[community] chat post failed:', error.message);
      res.status(500).json({ error: 'Could not send your message.' });
    }
  });

  // Three different people reporting a message hides it automatically.
  app.post('/api/community/chat/:id/report', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid message.' });
    if (limited(user.id, 'report', 10, 60000)) return res.status(429).json({ error: 'Too many reports. Try again shortly.' });
    try {
      await ready;
      const msg = (await pool.query('SELECT user_id FROM chat_messages WHERE id=$1', [id])).rows[0];
      if (!msg) return res.status(404).json({ error: 'Message not found.' });
      if (msg.user_id === user.id) return res.status(400).json({ error: 'You cannot report your own message.' });
      await pool.query('INSERT INTO chat_reports(message_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, user.id]);
      const n = (await pool.query('SELECT count(*)::int AS n FROM chat_reports WHERE message_id=$1', [id])).rows[0].n;
      if (n >= 3) await pool.query('UPDATE chat_messages SET hidden=true WHERE id=$1', [id]);
      res.json({ ok: true });
    } catch (error) {
      console.error('[community] report failed:', error.message);
      res.status(500).json({ error: 'Could not send your report.' });
    }
  });

  // ---------- Watch party ----------
  app.post('/api/community/party', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    if (limited(user.id, 'party-create', 5, 60000)) return res.status(429).json({ error: 'Too many parties. Try again shortly.' });
    const animeId = Number.parseInt(req.body && req.body.anime_id, 10);
    const episode = Number.parseInt(req.body && req.body.episode, 10);
    try {
      await ready;
      await pool.query('DELETE FROM watch_parties WHERE host_id=$1', [user.id]);
      let code = '';
      for (let i = 0; i < 5; i += 1) {
        const bytes = crypto.randomBytes(6);
        const candidate = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
        const exists = await pool.query('SELECT 1 FROM watch_parties WHERE code=$1', [candidate]);
        if (!exists.rows[0]) { code = candidate; break; }
      }
      if (!code) return res.status(500).json({ error: 'Could not create a party. Try again.' });
      await pool.query(
        'INSERT INTO watch_parties(code, host_id, anime_id, episode) VALUES($1,$2,$3,$4)',
        [code, user.id, Number.isInteger(animeId) ? animeId : null, Number.isInteger(episode) ? episode : null]);
      const row = await loadParty(code);
      res.json(partyState(row, row.host_name, user.id));
    } catch (error) {
      console.error('[community] party create failed:', error.message);
      res.status(500).json({ error: 'Could not create a party.' });
    }
  });

  app.get('/api/community/party/:code', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const code = String(req.params.code || '').toUpperCase();
    if (!PARTY_RE.test(code)) return res.status(400).json({ error: 'Party codes have 6 letters or numbers.' });
    try {
      await ready;
      const row = await loadParty(code);
      if (!row) return res.status(404).json({ error: 'Party not found or already ended.' });
      res.set('Cache-Control', 'no-store');
      res.json(partyState(row, row.host_name, user.id));
    } catch (error) {
      console.error('[community] party read failed:', error.message);
      res.status(500).json({ error: 'Could not load the party.' });
    }
  });

  app.post('/api/community/party/:code/state', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const code = String(req.params.code || '').toUpperCase();
    if (!PARTY_RE.test(code)) return res.status(400).json({ error: 'Invalid party code.' });
    const b = req.body || {};
    const position = Number(b.position);
    if (typeof b.playing !== 'boolean' || !Number.isFinite(position) || position < 0 || position > 86400) {
      return res.status(400).json({ error: 'Invalid playback state.' });
    }
    const animeId = Number.parseInt(b.anime_id, 10);
    const episode = Number.parseInt(b.episode, 10);
    try {
      await ready;
      const row = await loadParty(code);
      if (!row) return res.status(404).json({ error: 'Party not found or already ended.' });
      if (row.host_id !== user.id) return res.status(403).json({ error: 'Only the host controls playback.' });
      await pool.query(
        `UPDATE watch_parties SET playing=$2, position=$3, anime_id=COALESCE($4, anime_id),
         episode=COALESCE($5, episode), updated_at=now() WHERE code=$1`,
        [code, b.playing, position, Number.isInteger(animeId) ? animeId : null, Number.isInteger(episode) ? episode : null]);
      res.json({ ok: true });
    } catch (error) {
      console.error('[community] party state failed:', error.message);
      res.status(500).json({ error: 'Could not update the party.' });
    }
  });

  app.delete('/api/community/party/:code', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    const code = String(req.params.code || '').toUpperCase();
    if (!PARTY_RE.test(code)) return res.status(400).json({ error: 'Invalid party code.' });
    try {
      await ready;
      await pool.query('DELETE FROM watch_parties WHERE code=$1 AND host_id=$2', [code, user.id]);
      res.json({ ok: true });
    } catch (error) {
      console.error('[community] party end failed:', error.message);
      res.status(500).json({ error: 'Could not end the party.' });
    }
  });

  // ---------- Assistant (rule-based mood matching over the real catalog, not an LLM) ----------
  app.post('/api/community/assistant', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    if (limited(user.id, 'assistant', 12, 60000)) return res.status(429).json({ error: 'Give me a moment, then ask again.' });
    const text = String((req.body && req.body.message) || '').toLowerCase().slice(0, 300);
    if (!text.trim()) return res.status(400).json({ error: 'Tell me your mood or a genre.' });
    const tokens = new Set(text.split(/[^a-z0-9-]+/).filter(Boolean));
    const genres = new Set();
    for (const mood of MOODS) {
      if (mood.words.some((w) => (w.includes(' ') ? text.includes(w) : tokens.has(w)))) mood.genres.forEach((g) => genres.add(g));
    }
    const wanted = [...genres];
    try {
      await ready;
      const { rows } = await pool.query(
        `SELECT id, title, slug, poster_url, genres, rating, year, type, hindi_dub FROM anime
         WHERE NOT is_adult AND (cardinality($1::text[]) = 0 OR EXISTS (SELECT 1 FROM unnest(genres) g WHERE lower(g) = ANY($1::text[])))
         ORDER BY hindi_dub DESC, rating DESC NULLS LAST, id DESC LIMIT 24`, [wanted]);
      const picks = rows.sort(() => Math.random() - 0.5).slice(0, 5).map((r) => ({
        id: r.id, title: r.title, slug: r.slug, poster_url: r.poster_url, rating: r.rating, year: r.year,
        genres: (r.genres || []).slice(0, 3), hindi_dub: r.hindi_dub
      }));
      let reply;
      if (!rows.length) reply = 'I could not find a match for that yet. Try a mood like "sad", "funny", "action" or "chill".';
      else if (wanted.length) reply = 'Here are some picks for ' + wanted.join(' / ') + '. Tap one to start watching.';
      else reply = 'Not sure about that mood, so here are some top picks from the library. Try words like "sad", "funny", "action", "romance" or "chill".';
      res.json({ reply, picks, matched: wanted });
    } catch (error) {
      console.error('[community] assistant failed:', error.message);
      res.status(500).json({ error: 'The assistant is unavailable right now.' });
    }
  });
}
