// Additive gamification: XP, levels, rank titles, badges and daily streaks.
// XP is computed from existing tables (progress, reviews, comments, watchlist) plus a tiny
// daily check-in table, so it works retroactively and can never double-count.
import pg from 'pg';
import jwt from 'jsonwebtoken';

const XP = { review: 30, comment: 10, saved: 5, day: 15, episode: 20 };
const CAPS = { review: 100, comment: 50, saved: 40 };
const RANKS = [
  { level: 1, name: 'Rookie' },
  { level: 3, name: 'Wanderer' },
  { level: 5, name: 'Swordsman' },
  { level: 8, name: 'Shadow' },
  { level: 12, name: 'Sage' },
  { level: 18, name: 'Legend' },
  { level: 25, name: 'Primordial' }
];
const BADGES = [
  { id: 'first-blood', name: 'First Blood', desc: 'Watch your first episode', test: (s) => s.episodes >= 1 },
  { id: 'binge-mode', name: 'Binge Mode', desc: 'Watch 10 episodes', test: (s) => s.episodes >= 10 },
  { id: 'marathoner', name: 'Marathoner', desc: 'Watch 50 episodes', test: (s) => s.episodes >= 50 },
  { id: 'critic', name: 'Critic', desc: 'Write your first review', test: (s) => s.reviews >= 1 },
  { id: 'crowd-voice', name: 'Voice of the Crowd', desc: 'Post 5 comments', test: (s) => s.comments >= 5 },
  { id: 'collector', name: 'Collector', desc: 'Save 10 titles to My List', test: (s) => s.saved >= 10 },
  { id: 'on-fire', name: 'On Fire', desc: '3-day streak', test: (s) => s.longestStreak >= 3 },
  { id: 'unstoppable', name: 'Unstoppable', desc: '7-day streak', test: (s) => s.longestStreak >= 7 },
  { id: 'legendary', name: 'Legendary', desc: '30-day streak', test: (s) => s.longestStreak >= 30 }
];

const dayNum = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 86400000);

function streaks(days, today) {
  const set = new Set(days.map(dayNum));
  const t = dayNum(today);
  let current = 0;
  let cursor = set.has(t) ? t : set.has(t - 1) ? t - 1 : null;
  while (cursor !== null && set.has(cursor)) { current += 1; cursor -= 1; }
  const sorted = [...set].sort((a, b) => a - b);
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of sorted) {
    run = prev !== null && d === prev + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }
  return { current, longest };
}

function levelInfo(xp) {
  const level = Math.floor(Math.sqrt(xp / 60)) + 1;
  const floor = 60 * (level - 1) ** 2;
  const next = 60 * level ** 2;
  let rank = RANKS[0].name;
  for (const r of RANKS) if (level >= r.level) rank = r.name;
  return { level, rank, xp_floor: floor, xp_next: next, progress: Math.max(0, Math.min(1, (xp - floor) / (next - floor))) };
}

export function registerGamify(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 2
  });
  pool.on('error', (error) => console.error('[gamify] pool error:', error.message));

  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS user_activity(
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day DATE NOT NULL,
      PRIMARY KEY(user_id, day)
    )`).catch((e) => console.error('[gamify] migration failed:', e.message));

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

  async function safeCount(sql, params) {
    try { return (await pool.query(sql, params)).rows[0]; } catch { return null; }
  }

  async function profileFor(userId) {
    const base = (await pool.query(`
      SELECT
        (SELECT COALESCE(sum(LEAST(seconds,1800)/60 + CASE WHEN seconds>=300 THEN ${XP.episode} ELSE 0 END),0)::int FROM progress WHERE user_id=$1) AS watch_xp,
        (SELECT count(*)::int FROM progress WHERE user_id=$1 AND seconds>=300) AS episodes,
        (SELECT LEAST(count(*),${CAPS.comment})::int FROM comments WHERE user_id=$1) AS comments,
        (SELECT LEAST(count(*),${CAPS.saved})::int FROM watchlist WHERE user_id=$1) AS saved
    `, [userId])).rows[0];
    const rev = await safeCount(`SELECT LEAST(count(*),${CAPS.review})::int AS n FROM reviews WHERE user_id=$1`, [userId]);
    const daysRes = await pool.query(`
      SELECT to_char(day,'YYYY-MM-DD') AS d FROM user_activity WHERE user_id=$1 ORDER BY day DESC LIMIT 400`, [userId]);
    const today = (await pool.query(`SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date,'YYYY-MM-DD') AS t`)).rows[0].t;
    const days = daysRes.rows.map((r) => r.d);
    const st = streaks(days, today);
    const stats = {
      episodes: base.episodes,
      reviews: rev ? rev.n : 0,
      comments: base.comments,
      saved: base.saved,
      days: days.length,
      currentStreak: st.current,
      longestStreak: st.longest
    };
    const xp = base.watch_xp + stats.reviews * XP.review + stats.comments * XP.comment + stats.saved * XP.saved + stats.days * XP.day;
    return {
      xp,
      ...levelInfo(xp),
      streak: st.current,
      longest_streak: st.longest,
      checked_in_today: days[0] === today,
      stats,
      badges: BADGES.map((b) => ({ id: b.id, name: b.name, desc: b.desc, unlocked: !!b.test(stats) }))
    };
  }

  app.get('/api/gamify/me', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    try {
      await ready;
      res.set('Cache-Control', 'no-store');
      res.json({ name: user.display_name, ...(await profileFor(user.id)) });
    } catch (error) {
      console.error('[gamify] me failed:', error.message);
      res.status(500).json({ error: 'Could not load your progress.' });
    }
  });

  app.post('/api/gamify/checkin', async (req, res) => {
    const user = await authUser(req, res);
    if (!user) return;
    try {
      await ready;
      await pool.query(
        `INSERT INTO user_activity(user_id, day) VALUES($1, (now() AT TIME ZONE 'Asia/Kolkata')::date) ON CONFLICT DO NOTHING`,
        [user.id]
      );
      res.set('Cache-Control', 'no-store');
      res.json({ name: user.display_name, ...(await profileFor(user.id)) });
    } catch (error) {
      console.error('[gamify] checkin failed:', error.message);
      res.status(500).json({ error: 'Could not save your check-in.' });
    }
  });

  let boardCache = { at: 0, rows: [] };
  app.get('/api/gamify/leaderboard', async (req, res) => {
    try {
      await ready;
      if (Date.now() - boardCache.at > 5 * 60 * 1000) {
        const reviewsCte = await safeCount('SELECT 1 FROM reviews LIMIT 1', []) !== null
          ? `r AS (SELECT user_id, LEAST(count(*),${CAPS.review})*${XP.review} AS xp FROM reviews GROUP BY user_id),`
          : 'r AS (SELECT NULL::int AS user_id, 0 AS xp WHERE false),';
        const { rows } = await pool.query(`
          WITH p AS (SELECT user_id, sum(LEAST(seconds,1800)/60 + CASE WHEN seconds>=300 THEN ${XP.episode} ELSE 0 END)::int AS xp FROM progress GROUP BY user_id),
          ${reviewsCte}
          c AS (SELECT user_id, LEAST(count(*),${CAPS.comment})*${XP.comment} AS xp FROM comments GROUP BY user_id),
          w AS (SELECT user_id, LEAST(count(*),${CAPS.saved})*${XP.saved} AS xp FROM watchlist GROUP BY user_id),
          a AS (SELECT user_id, count(*)*${XP.day} AS xp FROM user_activity GROUP BY user_id)
          SELECT u.display_name AS name,
                 (COALESCE(p.xp,0)+COALESCE(r.xp,0)+COALESCE(c.xp,0)+COALESCE(w.xp,0)+COALESCE(a.xp,0))::int AS xp
          FROM users u
          LEFT JOIN p ON p.user_id=u.id LEFT JOIN r ON r.user_id=u.id LEFT JOIN c ON c.user_id=u.id
          LEFT JOIN w ON w.user_id=u.id LEFT JOIN a ON a.user_id=u.id
          WHERE u.role='user' AND NOT u.is_banned
          ORDER BY xp DESC, u.id ASC LIMIT 10`);
        boardCache = { at: Date.now(), rows: rows.filter((r) => r.xp > 0).map((r) => ({ name: String(r.name || 'Anime fan').slice(0, 40), xp: r.xp, ...levelInfo(r.xp) })).map(({ name, xp, level, rank }) => ({ name, xp, level, rank })) };
      }
      res.set('Cache-Control', 'public, max-age=60');
      res.json({ top: boardCache.rows });
    } catch (error) {
      console.error('[gamify] leaderboard failed:', error.message);
      res.status(500).json({ error: 'Could not load the leaderboard.' });
    }
  });
}
