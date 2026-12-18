import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEpisodeLanguage,
  normalizeVideoSources,
  mergeVideoSources,
  primaryVideoUrl
} from '../src/episode-sources.js';

test('normalizes supported languages and treats All as the supplied fallback', () => {
  assert.equal(normalizeEpisodeLanguage('tAmIl'), 'Tamil');
  assert.equal(normalizeEpisodeLanguage('All', 'Hindi'), 'Hindi');
  assert.equal(normalizeEpisodeLanguage('unknown'), null);
});

test('keeps multiple server metadata and removes duplicate URLs', () => {
  const rows = normalizeVideoSources([
    { name: 'Nekomux', url: 'https://player.example/ep/1', sourceMirror: 'mirror-a', linkType: 'DEFAULT', episodeUrl: 'https://anime.example/episode/1' },
    { name: 'Duplicate', url: 'https://player.example/ep/1' },
    { name: 'Ravok', url: 'https://ravok.example/watch/1', playerMode: 'provider' }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].sourceMirror, 'mirror-a');
  assert.equal(rows[1].playerMode, 'provider');
  assert.equal(primaryVideoUrl(rows[1]), '__PDI_PROVIDER__:https://ravok.example/watch/1');
});

test('rejects non-http URLs instead of silently dropping them', () => {
  assert.throws(() => normalizeVideoSources([{ url: 'javascript:alert(1)' }]), /invalid HTTP/);
});

test('merges new sources without replacing the legacy primary or prior sources', () => {
  const old = [{ name: 'Old mirror', url: 'https://old.example/1', playerMode: 'custom' }];
  const result = mergeVideoSources(old, [
    { name: 'New mirror', url: 'https://new.example/1' },
    { name: 'Already there', url: 'https://old.example/1' }
  ], '__PDI_CUSTOM__:https://legacy.example/1');
  assert.equal(result.addedCount, 1);
  assert.deepEqual(result.sources.map((source) => source.url), [
    'https://legacy.example/1',
    'https://old.example/1',
    'https://new.example/1'
  ]);
});
