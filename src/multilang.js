// Multi-language episodes (additive).
// - episodes.language column (default 'Hindi'), unique per (anime, season, episode, language)
// - public/admin responses get episode.language and anime.languages
// - admin episode create/update/bulk-save store the language sent in the request body
// - GET /api/languages lists supported + active languages
// Loaded from start-ml.js; any failure here never stops the main server.
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

export const DEFAULT_LANG = 'Hindi';
export const LANGUAGES = [
  'Hindi', 'English', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Marathi',
  'Gujarati', 'Punjabi', 'Urdu', 'Japanese', 'Spanish', 'Arabic', 'Indonesian'
];

const als = new AsyncLocalStorage();
let migrated = false;

const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function normLang(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return null;
  const known = LANGUAGES.find((l) => l.toLowerCase() === s.toLowerCase());
  if (known) return known;
  if (['all', 'auto', 'any'].includes(s.toLowerCase())) return null;
  return /^[A-Za-z][A-Za-z ]{1,23}$/.test(s) ? titleCase(s) : null;
}

const langRank = (l) => {
  const i = LANGUAGES.indexOf(l);
  return i === -1 ? 999 : i;
};
const sortLangs = (list) => [...list].sort((a, b) => langRank(a) - langRank(b) || a.localeCompare(b));

function requestLang(req) {
  const b = (req && req.body) || {};
  const direct = normLang(b.language);
  if (direct) return direct;
  if (Array.isArray(b.episodes)) {
    const withLang = b.episodes.find((e) => e && normLang(e.language));
    if (withLang) return normLang(withLang.language);
  }
  return null;
}

const INSERT_RE = /^(\s*insert into episodes\()([^)]*)(\) values\()([^)]*)(\) returning \*\s*)$/i;
const UPDATE_RE = /^(\s*update episodes set [\s\S]*?is_published=\$8)( where id=\$9 returning \*\s*)$/i;
const OCCUPIED_SQL = 'select id,season_number,episode_number,video_url from episodes where anime_id=$1 and season_number=any($2::int[])';

function rewrite(text, values, req) {
  if (!Array.isArray(values)) return null;
  const lang = requestLang(req);
  let m = text.match(INSERT_RE);
  if (m && !/\blanguage\b/i.test(m[2])) {
    return {
      text: `${m[1]}${m[2]},language${m[3]}${m[4]},$${values.length + 1}${m[5]}`,
      values: [...values, lang || DEFAULT_LANG]
    };
  }
  m = text.match(UPDATE_RE);
  if (m && lang) {
    return { text: `${m[1]},language=$${values.length + 1}${m[2]}`, values: [...values, lang] };
  }
  if (text.trim() === OCCUPIED_SQL) {
    return { text: `${text.trim()} and language=$3`, values: [...values, lang || DEFAULT_LANG] };
  }
  return null;
}

/** Patch pg so the three episode statements in server.js carry the request's language. */
export function installMultilangQueryPatch() {
  const orig = pg.Client.prototype.query;
  if (orig.__multilang) return;
  const patched = function patchedMultilangQuery(config, ...rest) {
    try {
      const store = als.getStore();
      if (store && migrated) {
        const text = typeof config === 'string' ? config : config && config.text;
        if (typeof text === 'string' && /episodes/i.test(text)) {
          const values = typeof config === 'string'
            ? (Array.isArray(rest[0]) ? rest[0] : null)
            : (config && Array.isArray(config.values) ? config.values : null);
          const out = rewrite(text, values, store.req);
          if (out) {
            if (typeof config === 'string') {
              config = out.text;
              rest[0] = out.values;
            } else {
              config = { ...config, text: out.text, values: out.values };
            }
          }
        }
      }
    } catch (e) {
      console.error('Multilanguage query hook error:', e.message);
    }
    return orig.call(this, config, ...rest);
  };
  patched.__multilang = true;
  pg.Client.prototype.query = patched;
}

const MIGRATION_COLUMN = `ALTER TABLE episodes ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'Hindi'`;

// Drop any unique constraint/index that is exactly (anime_id, season_number, episode_number),
// so the same episode can exist once per language.
const MIGRATION_DROP_OLD_UNIQUE = `
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.conrelid = 'episodes'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey))
          = ARRAY['anime_id','episode_number','season_number']
  LOOP
    EXECUTE format('ALTER TABLE episodes DROP CONSTRAINT %I', r.conname);
  END LOOP;
  FOR r IN
    SELECT i.relname FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
    WHERE x.indrelid = 'episodes'::regclass AND x.indisunique AND NOT x.indisprimary
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_attribute a
           WHERE a.attrelid = x.indrelid AND a.attnum = ANY(x.indkey::int2[]))
          = ARRAY['anime_id','episode_number','season_number']
      AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid)
  LOOP
    EXECUTE format('DROP INDEX %I', r.relname);
  END LOOP;
END $$;`;

const MIGRATION_NEW_UNIQUE = `CREATE UNIQUE INDEX IF NOT EXISTS episodes_anime_season_ep_lang_uq
  ON episodes(anime_id, season_number, episode_number, language)`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANNOTATE_PATH = /^\/api\/(anime(\/[^/]+)?|studios\/[^/]+|admin\/.*)$/;

export function registerMultilang(app) {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    max: 2
  });

  const ready = (async () => {
    for (let i = 0; i < 40; i += 1) {
      const r = await pool.query("select to_regclass('episodes') as t");
      if (r.rows[0] && r.rows[0].t) break;
      await sleep(1500);
    }
    await pool.query(MIGRATION_COLUMN);
    await pool.query(MIGRATION_DROP_OLD_UNIQUE);
    migrated = true;
    try {
      await pool.query(MIGRATION_NEW_UNIQUE);
    } catch (e) {
      console.error('Multilanguage unique index not created:', e.message);
    }
    console.log('[multilang] episodes.language ready');
  })();
  ready.catch((e) => console.error('Multilanguage migration failed:', e.message));

  async function annotate(body) {
    const holders = [];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 4) return;
      if (Array.isArray(o)) {
        for (const x of o.slice(0, 3000)) walk(x, depth + 1);
        return;
      }
      if (Array.isArray(o.episodes)) holders.push(o);
      for (const k of ['anime', 'animes', 'items', 'data', 'rows', 'results']) {
        if (o[k] && typeof o[k] === 'object') walk(o[k], depth + 1);
      }
    };
    walk(body, 0);
    if (!holders.length) return;

    const ids = [];
    for (const h of holders) {
      for (const e of h.episodes) {
        const id = e && Number(e.id);
        if (Number.isInteger(id)) ids.push(id);
      }
    }
    const map = new Map();
    if (ids.length) {
      await ready;
      const { rows } = await pool.query('select id, language from episodes where id = any($1::int[])', [ids]);
      for (const r of rows) map.set(Number(r.id), r.language || DEFAULT_LANG);
    }
    for (const h of holders) {
      const set = new Set();
      for (const e of h.episodes) {
        if (!e || typeof e !== 'object') continue;
        const lang = map.get(Number(e.id)) || DEFAULT_LANG;
        e.language = lang;
        set.add(lang);
      }
      if (!set.size && (h.hindi_dub || h.hindiDub)) set.add(DEFAULT_LANG);
      h.languages = sortLangs(set);
    }
  }

  async function mlLayer(req, res, next) {
    try {
      if (req.method === 'GET' && ANNOTATE_PATH.test(req.path)) {
        const orig = res.json.bind(res);
        res.json = (body) => {
          annotate(body)
            .catch((e) => console.error('Multilanguage annotate error:', e.message))
            .finally(() => orig(body));
          return res;
        };
      }
    } catch (e) {
      console.error('Multilanguage layer error:', e.message);
    }
    return als.run({ req }, next);
  }

  // Run before every existing route (same pattern as the 18+ layer).
  app.use(mlLayer);
  const router = app.router || app._router;
  if (router && Array.isArray(router.stack)) router.stack.unshift(router.stack.pop());

  app.get('/api/languages', async (req, res) => {
    let active = [];
    try {
      await ready;
      const { rows } = await pool.query(
        `select language, count(*)::int as episodes, count(distinct anime_id)::int as anime
           from episodes where is_published = true group by language`
      );
      active = rows
        .sort((a, b) => langRank(a.language) - langRank(b.language) || a.language.localeCompare(b.language))
        .map((r) => ({ language: r.language, episodes: r.episodes, anime: r.anime }));
    } catch (e) {
      console.error('Languages list error:', e.message);
    }
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ default: DEFAULT_LANG, supported: LANGUAGES, active });
  });
}
