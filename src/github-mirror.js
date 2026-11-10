// Mirrors content saved from the admin panel into a folder on GitHub (default: data/ on branch admin-data).
// Fire-and-forget: it never blocks or fails an admin request, and does nothing unless GITHUB_TOKEN is set.
// Env: GITHUB_TOKEN (required), GITHUB_SYNC_REPO (owner/name), GITHUB_SYNC_BRANCH, GITHUB_SYNC_DIR.

const API = 'https://api.github.com';
const MAX_DATA_URL = 1_000_000;
const MAX_CAPTURE = 12 * 1024 * 1024;
const MAX_FAILURES = 5;

const cfg = () => ({
  token: process.env.GITHUB_TOKEN || '',
  repo: process.env.GITHUB_SYNC_REPO || 'Diablostudio12/Primehindi-backend',
  branch: process.env.GITHUB_SYNC_BRANCH || 'admin-data',
  dir: (process.env.GITHUB_SYNC_DIR || 'data').replace(/^\/+|\/+$/g, '')
});

const safe = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'item';
const pad = (n, w) => String(Number(n) || 0).padStart(w, '0');

export function scrub(value) {
  if (typeof value === 'string') {
    return value.startsWith('data:') && value.length > MAX_DATA_URL ? `[large file omitted: ${value.length} chars]` : value;
  }
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrub(v);
    return out;
  }
  return value;
}

const episodeWrite = (e) => ({
  file: `episodes/${safe(e.anime_id)}/s${pad(e.season_number, 2)}e${pad(e.episode_number, 3)}.json`,
  data: e
});

// Decides which JSON files an admin write should produce, from the response the API just sent.
export function planWrites(method, urlPath, body) {
  if (!body || typeof body !== 'object') return [];
  if (method !== 'POST' && method !== 'PUT') return [];
  const parts = urlPath.replace(/^\/api\/admin\//, '').split('/').filter(Boolean);
  const [resource, second, third] = parts;

  if (resource === 'anime' && parts.length <= 2 && body.slug) return [{ file: `anime/${safe(body.slug)}.json`, data: body }];
  if (resource === 'studios' && parts.length <= 2 && body.slug) return [{ file: `studios/${safe(body.slug)}.json`, data: body }];
  if (resource === 'manga' && parts.length <= 2 && body.slug) return [{ file: `manga/${safe(body.slug)}.json`, data: body }];
  if (resource === 'episodes' && second === 'bulk' && Array.isArray(body.episodes)) return body.episodes.map(episodeWrite);
  if (resource === 'episodes' && parts.length <= 2 && body.anime_id) return [episodeWrite(body)];
  if (resource === 'manga' && third === 'chapters' && body.chapter) {
    const { pdf_data, ...chapter } = body.chapter;
    return [{
      file: `manga/chapters/${safe(chapter.manga_id)}/chapter-${safe(chapter.chapter_number)}.json`,
      data: { ...chapter, pdf_data: pdf_data ? '[PDF is stored in the database only]' : '', page_count: body.pages }
    }];
  }
  return [];
}

async function gh(c, method, route, body) {
  const response = await fetch(`${API}/repos/${c.repo}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${c.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'primehindi-admin-mirror',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!response.ok) {
    const err = new Error(`GitHub ${method} ${route.split('?')[0] || '/'} -> ${response.status} ${json?.message || ''}`.trim());
    err.status = response.status;
    throw err;
  }
  return json;
}

// One commit for the whole batch: blobs -> tree -> commit -> move the branch.
async function commitBatch(c, files) {
  const refPath = c.branch.split('/').map(encodeURIComponent).join('/');
  let head;
  try {
    head = (await gh(c, 'GET', `/git/ref/heads/${refPath}`)).object.sha;
  } catch (e) {
    if (e.status !== 404) throw e;
    const defaultBranch = (await gh(c, 'GET', '')).default_branch;
    const base = (await gh(c, 'GET', `/git/ref/heads/${defaultBranch.split('/').map(encodeURIComponent).join('/')}`)).object.sha;
    await gh(c, 'POST', '/git/refs', { ref: `refs/heads/${c.branch}`, sha: base });
    head = base;
  }
  const baseTree = (await gh(c, 'GET', `/git/commits/${head}`)).tree.sha;
  const tree = [];
  for (const [file, content] of files) {
    const blob = await gh(c, 'POST', '/git/blobs', { content, encoding: 'utf-8' });
    tree.push({ path: `${c.dir}/${file}`, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await gh(c, 'POST', '/git/trees', { base_tree: baseTree, tree });
  if (newTree.sha === baseTree) return false;
  const names = [...files.keys()];
  const message = `Admin data sync: ${names.length} file(s)\n\n${names.slice(0, 20).join('\n')}${names.length > 20 ? '\n...' : ''}`;
  const commit = await gh(c, 'POST', '/git/commits', { message, tree: newTree.sha, parents: [head] });
  await gh(c, 'PATCH', `/git/refs/heads/${refPath}`, { sha: commit.sha });
  return true;
}

const pending = new Map();
let timer = null;
let running = false;
let failures = 0;

function schedule(delayMs) {
  clearTimeout(timer);
  timer = setTimeout(flush, delayMs);
  timer.unref?.();
}

function enqueue(items) {
  for (const { file, data } of items) pending.set(file, JSON.stringify(scrub(data), null, 2) + '\n');
  schedule(2000);
}

async function flush() {
  const c = cfg();
  if (!c.token || !pending.size) return;
  if (running) return schedule(2000);
  running = true;
  const batch = new Map(pending);
  pending.clear();
  try {
    await commitBatch(c, batch);
    failures = 0;
  } catch (e) {
    failures += 1;
    console.error(`[github-mirror] sync failed (${failures}/${MAX_FAILURES}):`, e.message);
    if (failures < MAX_FAILURES) {
      for (const [file, content] of batch) if (!pending.has(file)) pending.set(file, content);
      schedule(Math.min(60000, 5000 * failures));
    } else {
      failures = 0;
      console.error(`[github-mirror] giving up on ${batch.size} file(s); they will be mirrored again the next time they are saved.`);
    }
  } finally {
    running = false;
  }
}

export function registerGithubMirror(app) {
  if (app.__githubMirror) return;
  app.__githubMirror = true;
  const originalHandle = app.handle;
  app.handle = function mirroredHandle(req, res, next) {
    try {
      const urlPath = String(req.url || '').split('?')[0];
      if ((req.method === 'POST' || req.method === 'PUT') && urlPath.startsWith('/api/admin/') && cfg().token) {
        let captured = '';
        const originalEnd = res.end;
        res.end = function (chunk, ...rest) {
          try {
            if (chunk && typeof chunk !== 'function' && captured.length < MAX_CAPTURE) {
              captured += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
            }
          } catch { /* capture is best effort */ }
          return originalEnd.call(this, chunk, ...rest);
        };
        res.on('finish', () => {
          try {
            if (res.statusCode >= 400 || !captured) return;
            const items = planWrites(req.method, urlPath, JSON.parse(captured));
            if (items.length) enqueue(items);
          } catch (e) {
            console.error('[github-mirror] skipped a write:', e.message);
          }
        });
      }
    } catch (e) {
      console.error('[github-mirror] hook error:', e.message);
    }
    return originalHandle.call(this, req, res, next);
  };
}
