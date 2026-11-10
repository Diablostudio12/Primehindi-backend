import test from 'node:test';
import assert from 'node:assert/strict';
import { planWrites, scrub } from '../src/github-mirror.js';

test('anime save goes to anime/<slug>.json', () => {
  const out = planWrites('POST', '/api/admin/anime', { id: 1, slug: 'Naruto Hindi', title: 'Naruto' });
  assert.equal(out.length, 1);
  assert.equal(out[0].file, 'anime/naruto-hindi.json');
});

test('anime edit by id also maps to the slug file', () => {
  const out = planWrites('PUT', '/api/admin/anime/7', { id: 7, slug: 'one-piece' });
  assert.equal(out[0].file, 'anime/one-piece.json');
});

test('single and bulk episodes map to per-anime folders', () => {
  const one = planWrites('POST', '/api/admin/episodes', { anime_id: 3, season_number: 1, episode_number: 5 });
  assert.equal(one[0].file, 'episodes/3/s01e005.json');
  const bulk = planWrites('POST', '/api/admin/episodes/bulk', { episodes: [
    { anime_id: 3, season_number: 1, episode_number: 6 },
    { anime_id: 3, season_number: 2, episode_number: 1 }
  ] });
  assert.deepEqual(bulk.map((x) => x.file), ['episodes/3/s01e006.json', 'episodes/3/s02e001.json']);
});

test('studios and manga titles are mirrored, chapter PDFs are not', () => {
  assert.equal(planWrites('POST', '/api/admin/studios', { slug: 'mappa' })[0].file, 'studios/mappa.json');
  assert.equal(planWrites('POST', '/api/admin/manga', { slug: 'berserk' })[0].file, 'manga/berserk.json');
  const ch = planWrites('POST', '/api/admin/manga/4/chapters', { chapter: { manga_id: 4, chapter_number: '1.50', pdf_data: 'data:application/pdf;base64,AAAA' }, pages: 0 });
  assert.equal(ch[0].file, 'manga/chapters/4/chapter-1.50.json');
  assert.ok(!ch[0].data.pdf_data.startsWith('data:'));
});

test('users, team, settings and deletes are never mirrored', () => {
  assert.deepEqual(planWrites('POST', '/api/admin/team', { email: 'a@b.com', slug: 'x' }), []);
  assert.deepEqual(planWrites('PUT', '/api/admin/settings', { slug: 'x' }), []);
  assert.deepEqual(planWrites('PATCH', '/api/admin/users/1/ban', { id: 1 }), []);
  assert.deepEqual(planWrites('DELETE', '/api/admin/anime/1', { slug: 'x' }), []);
});

test('huge data URLs are replaced, normal values untouched', () => {
  const big = 'data:image/png;base64,' + 'A'.repeat(1_100_000);
  const out = scrub({ poster: big, nested: [{ img: big }], title: 'ok', n: 3 });
  assert.match(out.poster, /large file omitted/);
  assert.match(out.nested[0].img, /large file omitted/);
  assert.equal(out.title, 'ok');
  assert.equal(out.n, 3);
});
