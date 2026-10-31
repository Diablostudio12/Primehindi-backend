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

// The built-in demo catalog used to be re-inserted on every start, so demo anime
// deleted from the admin panel kept coming back. Skip only that exact seed insert.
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

// Cloudflare Workers cannot reuse a socket opened in one request from another request.
// Hyperdrive does the real pooling, so each query/transaction gets its own short-lived client.
if (process.env.CLOUDFLARE_WORKER === 'true') {
  const { Client } = pg;
  const open = async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    return client;
  };
  pg.Pool.prototype.query = async function workerQuery(config, ...rest) {
    const client = await open();
    try {
      return await client.query(config, ...rest);
    } finally {
      await client.end().catch(() => {});
    }
  };
  pg.Pool.prototype.connect = async function workerConnect() {
    const client = await open();
    client.release = () => { client.end().catch(() => {}); };
    return client;
  };
}

const originalListen = express.application.listen;
express.application.listen = function patchedListen(...args) {
  express.application.listen = originalListen;
  // Fail closed: never start the public server if the security layer cannot mount.
  try {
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
  if (process.env.CLOUDFLARE_WORKER !== 'true') {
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
  } else {
    console.warn('Adult, manga and download routes are paused on Cloudflare until their missing Neon schema changes are approved.');
  }
  try {
    registerAccount(this);
  } catch (e) {
    console.error('Account feature failed to load:', e.message);
  }
  return originalListen.apply(this, args);
};

await import('./server.js');
