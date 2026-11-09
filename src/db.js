import 'dotenv/config';
import pg from 'pg';
import path from 'node:path';
import fs from 'node:fs';

const { Pool } = pg;
const dbUrl = String(process.env.DATABASE_URL || '').trim();

let clientPromise = null;

async function getClient() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    if (dbUrl && !dbUrl.includes('${{Postgres.DATABASE_URL}}') && (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://'))) {
      console.log('[DB] Connecting to remote PostgreSQL database...');
      return new Pool({
        connectionString: dbUrl,
        ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false
      });
    }

    console.log('[DB] Initializing Embedded PGlite (PostgreSQL WASM)...');
    const { PGlite } = await import('@electric-sql/pglite');
    const isServerless = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL);
    const dataDir = isServerless ? path.resolve('/tmp/primehindi_db') : path.resolve('./data/primehindi_db');
    fs.mkdirSync(dataDir, { recursive: true });

    const pglite = new PGlite(dataDir);
    await pglite.waitReady;

    const instance = {
      async query(sqlOrConfig, params = []) {
        const sql = typeof sqlOrConfig === 'string' ? sqlOrConfig : sqlOrConfig?.text || '';
        const values = Array.isArray(params) ? params : (sqlOrConfig?.values || []);

        if (values.length === 0 && sql.includes(';')) {
          try {
            const results = await pglite.exec(sql);
            const lastResult = Array.isArray(results) && results.length > 0 ? results[results.length - 1] : results;
            return {
              rows: lastResult?.rows || [],
              rowCount: lastResult?.affectedRows ?? lastResult?.rows?.length ?? 0
            };
          } catch (execErr) {
            const res = await pglite.query(sql, values);
            return {
              rows: res.rows || [],
              rowCount: res.affectedRows ?? res.rows?.length ?? 0
            };
          }
        }

        try {
          const res = await pglite.query(sql, values);
          return {
            rows: res.rows || [],
            rowCount: res.affectedRows ?? res.rows?.length ?? 0
          };
        } catch (queryErr) {
          if (values.length === 0 && (queryErr.code === '42601' || String(queryErr.message).includes('multiple commands'))) {
            const results = await pglite.exec(sql);
            const lastResult = Array.isArray(results) && results.length > 0 ? results[results.length - 1] : results;
            return {
              rows: lastResult?.rows || [],
              rowCount: lastResult?.affectedRows ?? lastResult?.rows?.length ?? 0
            };
          }
          throw queryErr;
        }
      },
      async connect() {
        return {
          query: (sql, params) => instance.query(sql, params),
          release: () => {}
        };
      },
      on(event, handler) {}
    };
    return instance;
  })();
  return clientPromise;
}

export const pool = {
  async query(sqlOrConfig, params) {
    const client = await getClient();
    return client.query(sqlOrConfig, params);
  },
  async connect() {
    const client = await getClient();
    return client.connect();
  },
  on(event, handler) {
    getClient().then(c => {
      if (typeof c.on === 'function') c.on(event, handler);
    }).catch(() => {});
  }
};
