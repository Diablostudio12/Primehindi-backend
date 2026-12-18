const URL_PREFIX = /^__PDI_(PROVIDER|CUSTOM)__:/i;

export const AUDIO_LANGUAGES = [
  'Hindi', 'English', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Bengali', 'Marathi',
  'Gujarati', 'Punjabi', 'Urdu', 'Japanese', 'Spanish', 'Arabic', 'Indonesian'
];

export function normalizeEpisodeLanguage(value, fallback = 'Hindi') {
  const raw = String(value ?? '').trim();
  if (!raw || ['all', 'auto', 'any'].includes(raw.toLowerCase())) return fallback;
  return AUDIO_LANGUAGES.find((language) => language.toLowerCase() === raw.toLowerCase()) || null;
}

export function normalizeVideoSources(input, fallbackUrl = '') {
  const rows = Array.isArray(input) ? input : [];
  const candidates = rows.length ? rows : (fallbackUrl ? [{ url: fallbackUrl, name: 'Primary server' }] : []);
  if (!candidates.length) throw new Error('At least one video server URL is required');
  if (candidates.length > 50) throw new Error('An episode can contain at most 50 server links');

  const sources = [];
  const seen = new Set();
  for (const [index, item] of candidates.entries()) {
    const rawUrl = String(item?.url || item?.playerUrl || item?.videoUrl || '').trim();
    const prefix = rawUrl.match(URL_PREFIX);
    const url = rawUrl.replace(URL_PREFIX, '').trim();
    let parsed;
    try {
      parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || url.length > 4000) throw new Error();
    } catch {
      throw new Error('Server ' + (index + 1) + ' has an invalid HTTP(S) URL');
    }
    const key = parsed.href;
    if (seen.has(key)) continue;
    seen.add(key);
    const playerMode = String(item?.playerMode || '').toLowerCase() === 'provider' || prefix?.[1]?.toUpperCase() === 'PROVIDER'
      ? 'provider'
      : 'custom';
    sources.push({
      name: String(item?.name || item?.serverName || item?.server || item?.sourceMirror || item?.linkType || ('Server ' + (index + 1))).trim().slice(0, 80) || ('Server ' + (index + 1)),
      url: parsed.href,
      playerMode,
      sourceMirror: String(item?.sourceMirror || '').trim().slice(0, 160),
      linkType: String(item?.linkType || '').trim().slice(0, 40),
      episodeUrl: String(item?.episodeUrl || '').trim().slice(0, 4000)
    });
  }
  if (!sources.length) throw new Error('No valid video server links were provided');
  return sources;
}

export function mergeVideoSources(existing, incoming, legacyVideoUrl = '') {
  const kept = Array.isArray(existing) ? existing.filter((source) => source && typeof source === 'object') : [];
  const sources = [...kept];
  const known = new Set(sources.map((source) => String(source.url || '').trim()).filter(Boolean));
  let changed = false;

  if (legacyVideoUrl) {
    const legacy = normalizeVideoSources([], legacyVideoUrl)[0];
    if (!known.has(legacy.url)) {
      sources.unshift({ ...legacy, name: 'Existing primary' });
      known.add(legacy.url);
      changed = true;
    }
  }

  let addedCount = 0;
  for (const source of normalizeVideoSources(incoming)) {
    if (known.has(source.url)) continue;
    sources.push(source);
    known.add(source.url);
    addedCount += 1;
    changed = true;
  }
  return { sources, addedCount, changed };
}

export function primaryVideoUrl(source) {
  if (!source || !source.url) throw new Error('Primary video source is missing');
  return (source.playerMode === 'provider' ? '__PDI_PROVIDER__:' : '__PDI_CUSTOM__:') + source.url;
}
