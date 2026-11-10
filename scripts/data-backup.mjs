// Downloads the site's public catalog and saves it as JSON files (one file per title).
// Usage: SITE_URL=https://example.com node scripts/data-backup.mjs <output-folder>
// Files are only added or updated, never deleted, so removed titles stay in the backup.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const site = String(process.env.SITE_URL || '').replace(/\/+$/, '');
const out = process.argv[2];
if (!site || !out) {
  console.error('Usage: SITE_URL=<site> node scripts/data-backup.mjs <output-folder>');
  process.exit(1);
}

const MAX_DATA_URL = 1_000_000;
const safe = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'item';

function scrub(value) {
  if (typeof value === 'string') {
    return value.startsWith('data:') && value.length > MAX_DATA_URL ? `[large file omitted: ${value.length} chars]` : value;
  }
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)]));
  return value;
}

async function get(route) {
  const response = await fetch(site + route, {
    headers: { accept: 'application/json', 'user-agent': 'primehindi-data-backup' },
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error(`${route} -> HTTP ${response.status}`);
  return response.json();
}

async function save(relativePath, data) {
  const file = path.join(out, relativePath);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(scrub(data), null, 2) + '\n');
}

let saved = 0;

// Anime (with their episodes) is the main data: if this fails the whole run fails.
const anime = await get('/api/anime');
if (!Array.isArray(anime)) throw new Error('/api/anime did not return a list');
for (const item of anime) {
  if (!item?.slug) continue;
  await save(`anime/${safe(item.slug)}.json`, item);
  saved += 1;
}

// Studios and manga are best effort: a problem there is reported but does not fail the run.
try {
  const studios = await get('/api/studios');
  for (const item of Array.isArray(studios) ? studios : []) {
    if (!item?.slug) continue;
    const { anime_count, ...rest } = item;
    await save(`studios/${safe(item.slug)}.json`, rest);
    saved += 1;
  }
} catch (e) {
  console.warn('Studios skipped:', e.message);
}

try {
  const manga = await get('/api/manga');
  for (const item of Array.isArray(manga) ? manga : []) {
    if (!item?.slug) continue;
    const detail = await get(`/api/manga/${encodeURIComponent(item.slug)}`).catch(() => item);
    await save(`manga/${safe(item.slug)}.json`, detail);
    saved += 1;
  }
} catch (e) {
  console.warn('Manga skipped:', e.message);
}

console.log(`Saved ${saved} file(s) into ${out}`);
