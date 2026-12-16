// Entry point: loads the existing server unchanged and hooks the security layer and
// the Studios routes in just before it starts listening (all earlier middleware stays in effect).
import express from 'express';
import pg from 'pg';
import { registerStudios } from './studios.js';
import { registerSecurity } from './security.js';
import { registerEngagement } from './engagement.js';
import { registerAdult } from './adult.js';
import { registerManga } from './manga.js';
import { registerDownloads } from './downloads.js';
import { registerAccount } from './account.js';
import { registerAnimeLookup } from './anime-lookup.js';
import { registerLoadProtection } from './load-protection.js';
import { registerGamify } from './gamify.js';
import { registerCommunity } from './community.js';
import { registerPartyClock } from './party-clock.js';
import { registerViews } from './views.js';

// The built-in demo catalog used to be re-inserted on every start, so demo anime
// deleted from the admin panel kept coming back. Skip only that exact seed insert.

/* Keep all feature pools bounded against the 1-vCPU / 1-GB managed database. */
const NativePool = pg.Pool;
pg.Pool = class BoundedPool extends NativePool {
  constructor(options = {}) {
    super({
      ...options,
      max: 2,
      connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10000,
      idleTimeoutMillis: options.idleTimeoutMillis ?? 30000,
      keepAlive: true
    });
  }
};

const originalQuery = pg.Pool.prototype.query;
pg.Pool.prototype.query = function patchedQuery(config, ...rest) {
  const sql = typeof config === 'string' ? config : config && config.text;
  if (
    typeof sql === 'string' &&
    sql.startsWith('INSERT INTO anime(title,alt_title,slug,description,poster_url,banner_url') &&
    sql.includes('ON CONFLICT(slug) DO NOTHING') &&
    JSON.stringify(rest[0] || []).includes('legacyEpisodes')
  ) {
    return Promise.resolve({ rows: [], rowCount: 0 });
  }
  return originalQuery.call(this, config, ...rest);
};

const originalListen = express.application.listen;
express.application.listen = function patchedListen(...args) {
  express.application.listen = originalListen;
  // Fail closed: never start the public server if the security layer cannot mount.
  try {
    registerLoadProtection(this);
    registerSecurity(this);
  } catch (e) {
    console.error('SECURITY LAYER FAILED TO LOAD; refusing to start:', e.message);
    throw e;
  }
  try {
    registerStudios(this);
  } catch (e) {
    console.error('Studios feature failed to load:', e.message);
  }
  try {
    registerEngagement(this);
  } catch (e) {
    console.error('Engagement feature failed to load:', e.message);
  }
  try {
    registerAdult(this);
  } catch (e) {
    console.error('18+ feature failed to load:', e.message);
  }
  try {
    registerManga(this);
  } catch (e) {
    console.error('Manga feature failed to load:', e.message);
  }
  try {
    registerDownloads(this);
  } catch (e) {
    console.error('Download feature failed to load:', e.message);
  }
  try {
    registerAccount(this);
  } catch (e) {
    console.error('Account feature failed to load:', e.message);
  }
  try {
    registerAnimeLookup(this);
  } catch (e) {
    console.error('Anime lookup feature failed to load:', e.message);
  }
  try {
    registerGamify(this);
  } catch (e) {
    console.error('Gamify feature failed to load:', e.message);
  }
  try {
    registerCommunity(this);
  } catch (e) {
    console.error('Community feature failed to load:', e.message);
  }
  try {
    registerPartyClock(this);
  } catch (e) {
    console.error('Party clock feature failed to load:', e.message);
  }
  try {
    registerViews(this);
  } catch (e) {
    console.error('Views feature failed to load:', e.message);
  }
  return originalListen.apply(this, args);
};

await import('./server.js');
