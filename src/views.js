// Real view tracking (additive).
// Before this module the admin "views" were just rows in the `progress` table, which the
// website never writes to (the player is an iframe, so no playback events reach us).
// Now a view is counted server-side whenever a signed-in user actually opens an episode
// stream (GET /api/episodes/:id/play), and the admin analytics responses use that count.
// Registered from start.js right before the main server starts listening.
import pg from 'pg';
import jwt from 'jsonwebtoken';

// Same user + same episode inside this window counts as one view (refresh / reopen spam).
const DEDUPE_MINUTES = 30;

export function registerViews(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 2
  });

  const ready = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS view_events(
        id BIGSERIAL PRIMARY KEY,
        user_id INT REFERENCES users(id) ON DELETE SET NULL,
        episode_id INT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
        anime_id INT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS view_events_created_idx ON view_events(created_at);
      CREATE INDEX IF NOT EXISTS view_events_anime_idx ON view_events(anime_id, created_at);
      CREATE INDEX IF NOT EXISTS view_events_user_ep_idx ON view_events(user_id, episode_id, created_at);
    `);
    // One-time backfill so history is not blank: existing watch-progress records become views.
    await pool.query(`
      INSERT INTO view_events(user_id, episode_id, anime_id, created_at)
      SELECT p.user_id, p.episode_id, e.anime_id, p.updated_at
      FROM progress p JOIN episodes e ON e.id = p.episode_id
      WHERE NOT EXISTS (SELECT 1 FROM view_events)
    `);
  })();
  ready.catch((e) => console.error('Views table setup failed:', e.message));

  async function recordView(req, episodeId) {
    let uid = null;
    try {
      const payload = jwt.verify((req.headers.authorization || '').replace(/^Bearer /, ''), process.env.JWT_SECRET);
      uid = Number(payload.id) || null;
    } catch {
      return;
    }
    if (!uid) return;
    await ready;
    await pool.query(
      `INSERT INTO view_events(user_id, episode_id, anime_id)
       SELECT $1, e.id, e.anime_id FROM episodes e
       WHERE e.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM view_events v
           WHERE v.user_id = $1 AND v.episode_id = $2
             AND v.created_at > now() - interval '${DEDUPE_MINUTES} minutes'
         )`,
      [uid, episodeId]
    );
  }

  async function patchOverview(body) {
    if (!body || !body.metrics) return body;
    const { rows } = await pool.query(`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS d7,
             count(*) FILTER (WHERE created_at >= date_trunc('day', now()))::int AS today,
             count(DISTINCT user_id) FILTER (WHERE created_at >= now() - interval '30 days')::int AS active30
      FROM view_events`);
    const r = rows[0];
    body.metrics.tracked_plays = r.total;
    body.metrics.total_views = r.total;
    body.metrics.views_7d = r.d7;
    body.metrics.views_today = r.today;
    body.metrics.active_users_30d = r.active30;
    body.definitions = {
      ...(body.definitions || {}),
      tracked_plays: 'Real views: a signed-in user opening an episode stream (same user + episode counts once per 30 minutes).',
      active_users_30d: 'Distinct signed-in users who opened an episode in the last 30 days.'
    };
    return body;
  }

  async function patchAnalytics(body) {
    if (!body || typeof body !== 'object') return body;
    const { rows } = await pool.query('SELECT count(*)::int AS total, count(DISTINCT user_id)::int AS viewers FROM view_events');
    body.progressCount = rows[0].total;
    body.totalViews = rows[0].total;
    body.activeViewers = rows[0].viewers;
    return body;
  }

  async function patchSeries(body) {
    if (!body || !Array.isArray(body.series)) return body;
    const days = Math.max(7, Math.min(90, Number(body.days) || 30));
    const series = await pool.query(
      `SELECT d.day::date AS date,
              (SELECT count(*)::int FROM view_events v WHERE v.created_at >= d.day AND v.created_at < d.day + interval '1 day') AS views,
              (SELECT count(*)::int FROM users u WHERE u.created_at >= d.day AND u.created_at < d.day + interval '1 day') AS signups
       FROM generate_series(current_date - ($1::int - 1) * interval '1 day', current_date, interval '1 day') d(day)
       ORDER BY d.day`,
      [days]
    );
    const top = await pool.query(
      `SELECT a.id, a.title, a.poster_url, count(*)::int AS streams
       FROM view_events v JOIN anime a ON a.id = v.anime_id
       GROUP BY a.id ORDER BY streams DESC LIMIT 5`
    );
    body.series = series.rows;
    if (top.rows.length) body.topStreamed = top.rows;
    return body;
  }

  const PATCHERS = {
    '/api/admin/overview': patchOverview,
    '/api/admin/analytics': patchAnalytics,
    '/api/admin/analytics/series': patchSeries
  };

  const middleware = (req, res, next) => {
    if (req.method !== 'GET') return next();
    const path = req.path.replace(/\/+$/, '');

    const play = /^\/api\/episodes\/(\d+)\/play$/.exec(path);
    if (play) {
      const episodeId = Number(play[1]);
      res.on('finish', () => {
        if (res.statusCode !== 200) return;
        recordView(req, episodeId).catch((e) => console.error('View record failed:', e.message));
      });
      return next();
    }

    const patcher = PATCHERS[path];
    if (patcher) {
      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode !== 200) return originalJson(body);
        ready
          .then(() => patcher(body))
          .then((patched) => originalJson(patched), (e) => {
            console.error('Admin views patch failed:', e.message);
            originalJson(body);
          });
        return res;
      };
    }
    return next();
  };

  const stack = app.router?.stack;
  if (!Array.isArray(stack)) throw new Error('Express router stack is unavailable');
  const before = stack.length;
  app.use(middleware);
  const layer = stack.splice(before)[0];
  const firstRoute = stack.findIndex((item) => item.route);
  stack.splice(firstRoute >= 0 ? firstRoute : stack.length, 0, layer);
}
