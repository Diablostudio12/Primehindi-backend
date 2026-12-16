// Adds episode.language to the admin episode list (GET /api/admin/episodes) so the admin
// panel can show and edit each episode's language. Additive; failures never block the response.
import pg from 'pg';

export function registerMultilangAdmin(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 1
  });

  async function annotateFlat(body) {
    if (!Array.isArray(body) || !body.length) return;
    const items = body.filter(
      (e) => e && typeof e === 'object' && Number.isInteger(Number(e.id)) && ('episodeNumber' in e || 'episode_number' in e)
    );
    if (!items.length) return;
    const { rows } = await pool.query('select id, language from episodes where id = any($1::int[])', [
      items.map((e) => Number(e.id))
    ]);
    const map = new Map(rows.map((r) => [Number(r.id), r.language || 'Hindi']));
    for (const e of items) e.language = map.get(Number(e.id)) || 'Hindi';
  }

  function layer(req, res, next) {
    try {
      if (req.method === 'GET' && req.path === '/api/admin/episodes') {
        const orig = res.json.bind(res);
        res.json = (body) => {
          annotateFlat(body)
            .catch((e) => console.error('Admin language annotate error:', e.message))
            .finally(() => orig(body));
          return res;
        };
      }
    } catch (e) {
      console.error('Admin language layer error:', e.message);
    }
    return next();
  }

  app.use(layer);
  const router = app.router || app._router;
  if (router && Array.isArray(router.stack)) router.stack.unshift(router.stack.pop());
}
