var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/db.js
import "dotenv/config";
import pg from "pg";
import path from "node:path";
import fs from "node:fs";
async function getClient() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    if (dbUrl && !dbUrl.includes("${{Postgres.DATABASE_URL}}") && (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://"))) {
      console.log("[DB] Connecting to remote PostgreSQL database...");
      return new Pool({
        connectionString: dbUrl,
        ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false
      });
    }
    console.log("[DB] Initializing Embedded PGlite (PostgreSQL WASM)...");
    const { PGlite } = await import("@electric-sql/pglite");
    const isServerless = Boolean(process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL);
    const dataDir = isServerless ? path.resolve("/tmp/primehindi_db") : path.resolve("./data/primehindi_db");
    fs.mkdirSync(dataDir, { recursive: true });
    const pglite = new PGlite(dataDir);
    await pglite.waitReady;
    const instance = {
      async query(sqlOrConfig, params = []) {
        const sql = typeof sqlOrConfig === "string" ? sqlOrConfig : sqlOrConfig?.text || "";
        const values = Array.isArray(params) ? params : sqlOrConfig?.values || [];
        if (values.length === 0 && sql.includes(";")) {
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
          if (values.length === 0 && (queryErr.code === "42601" || String(queryErr.message).includes("multiple commands"))) {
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
          release: () => {
          }
        };
      },
      on(event, handler2) {
      }
    };
    return instance;
  })();
  return clientPromise;
}
var Pool, dbUrl, clientPromise, pool;
var init_db = __esm({
  "src/db.js"() {
    ({ Pool } = pg);
    dbUrl = String(process.env.DATABASE_URL || "").trim();
    clientPromise = null;
    pool = {
      async query(sqlOrConfig, params) {
        const client = await getClient();
        return client.query(sqlOrConfig, params);
      },
      async connect() {
        const client = await getClient();
        return client.connect();
      },
      on(event, handler2) {
        getClient().then((c) => {
          if (typeof c.on === "function") c.on(event, handler2);
        }).catch(() => {
        });
      }
    };
  }
});

// src/server.js
var server_exports = {};
__export(server_exports, {
  app: () => app,
  initApp: () => init
});
import "dotenv/config";
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pg2 from "pg";
import crypto from "node:crypto";
import nodemailer from "nodemailer";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import net from "node:net";
async function init() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      await pool.query(`
CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY,display_name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'user',created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS anime(id SERIAL PRIMARY KEY,title TEXT NOT NULL,alt_title TEXT DEFAULT '',slug TEXT UNIQUE NOT NULL,description TEXT DEFAULT '',poster_url TEXT DEFAULT '',banner_url TEXT DEFAULT '',year INT,genres TEXT[] DEFAULT '{}',rating NUMERIC(3,1),type TEXT DEFAULT 'series',status TEXT DEFAULT 'ongoing',hindi_dub BOOLEAN DEFAULT false,subtitles BOOLEAN DEFAULT true,is_exclusive BOOLEAN DEFAULT false,characters JSONB DEFAULT '[]'::jsonb,created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS episodes(id SERIAL PRIMARY KEY,anime_id INT REFERENCES anime(id) ON DELETE CASCADE,season_number INT NOT NULL DEFAULT 1,episode_number INT NOT NULL,title TEXT DEFAULT '',video_url TEXT NOT NULL,thumbnail_url TEXT DEFAULT '',is_exclusive BOOLEAN DEFAULT false,created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '';
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS is_exclusive BOOLEAN DEFAULT false;
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS season_number INT NOT NULL DEFAULT 1;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS characters JSONB DEFAULT '[]'::jsonb;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS voice_cast JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE anime SET voice_cast=characters WHERE voice_cast='[]'::jsonb AND jsonb_typeof(characters)='array' AND characters <> '[]'::jsonb;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS alt_title TEXT DEFAULT '';
CREATE TABLE IF NOT EXISTS watchlist(user_id INT REFERENCES users(id) ON DELETE CASCADE,anime_id INT REFERENCES anime(id) ON DELETE CASCADE,PRIMARY KEY(user_id,anime_id));
CREATE TABLE IF NOT EXISTS progress(user_id INT REFERENCES users(id) ON DELETE CASCADE,episode_id INT REFERENCES episodes(id) ON DELETE CASCADE,seconds INT DEFAULT 0,updated_at TIMESTAMPTZ DEFAULT now(),PRIMARY KEY(user_id,episode_id));
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE anime ADD COLUMN IF NOT EXISTS featured_order INT NOT NULL DEFAULT 0;
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS admin_team(email TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN ('admin','editor')),status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','invited','suspended')),permissions JSONB NOT NULL DEFAULT '{"canUploadEpisodes":true,"canEditPosters":true,"canDelete":false,"canModerateComments":true}'::jsonb,added_by TEXT NOT NULL DEFAULT 'system',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE admin_team DROP CONSTRAINT IF EXISTS admin_team_status_check; ALTER TABLE admin_team ADD CONSTRAINT admin_team_status_check CHECK(status IN ('active','invited','suspended'));
CREATE TABLE IF NOT EXISTS admin_invites(email TEXT PRIMARY KEY,role TEXT NOT NULL CHECK(role IN ('admin','editor')),token_hash TEXT NOT NULL,expires_at TIMESTAMPTZ NOT NULL,accepted_at TIMESTAMPTZ,created_by TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS password_resets(id BIGSERIAL PRIMARY KEY,user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,expires_at TIMESTAMPTZ NOT NULL,used_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets(user_id); UPDATE admin_team t SET status='invited' WHERE t.status='suspended' AND EXISTS (SELECT 1 FROM admin_invites i WHERE i.email=t.email AND i.accepted_at IS NULL AND i.expires_at>now()) AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=t.email AND coalesce(u.password_hash,'')<>'');
CREATE TABLE IF NOT EXISTS admin_activity(id BIGSERIAL PRIMARY KEY,actor_email TEXT NOT NULL,actor_role TEXT NOT NULL,action TEXT NOT NULL,method TEXT NOT NULL,path TEXT NOT NULL,status_code INT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS admin_activity_created_at_idx ON admin_activity(created_at DESC);
CREATE TABLE IF NOT EXISTS video_reports(id BIGSERIAL PRIMARY KEY,episode_id INT REFERENCES episodes(id) ON DELETE SET NULL,anime_id INT REFERENCES anime(id) ON DELETE SET NULL,reporter_email TEXT DEFAULT '',video_url TEXT DEFAULT '',message TEXT DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),resolved_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS site_settings(id INT PRIMARY KEY DEFAULT 1,site_name TEXT NOT NULL DEFAULT 'Primordial Streams',announcement TEXT NOT NULL DEFAULT '',social_links JSONB NOT NULL DEFAULT '{}'::jsonb,footer_text TEXT NOT NULL DEFAULT '',seo_title TEXT NOT NULL DEFAULT 'Primordial Streams',seo_description TEXT NOT NULL DEFAULT '',maintenance_mode BOOLEAN NOT NULL DEFAULT false,updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
INSERT INTO site_settings(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS branding(id INT PRIMARY KEY DEFAULT 1,logo_url TEXT DEFAULT '',updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS notifications(id SERIAL PRIMARY KEY,user_id INT REFERENCES users(id) ON DELETE CASCADE,title TEXT NOT NULL,message TEXT NOT NULL,created_by INT REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS notification_type TEXT NOT NULL DEFAULT 'info';
CREATE TABLE IF NOT EXISTS notification_reads(notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,read_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(notification_id,user_id));
CREATE TABLE IF NOT EXISTS comments(id SERIAL PRIMARY KEY,user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,anime_id INT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,content TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),reviewed_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS studios(id SERIAL PRIMARY KEY,name TEXT NOT NULL,slug TEXT UNIQUE NOT NULL,logo_url TEXT NOT NULL DEFAULT '',website_url TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE studios ADD COLUMN IF NOT EXISTS website_url TEXT NOT NULL DEFAULT '';
ALTER TABLE anime ADD COLUMN IF NOT EXISTS studio_id INT REFERENCES studios(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS anime_studio_idx ON anime(studio_id);
INSERT INTO branding(id,logo_url) VALUES(1,'/assets/logo.jpg') ON CONFLICT(id) DO NOTHING;`);
      const legacyCatalog = [["Dragon's Oath", "Fantasy", 24, 9.2, "#f59e0b", "#7c2d12", 2022, "completed"], ["Midnight Case", "Mystery", 12, 8.9, "#38bdf8", "#0f172a", 2023, "ongoing"], ["Sparkle Stage", "Music", 13, 8.7, "#ec4899", "#4c1d95", 2024, "ongoing"], ["Shadow Ninja", "Action", 26, 8.8, "#6366f1", "#0b1020", 2025, "ongoing"], ["Royal Hearts", "Romance", 12, 8.5, "#f472b6", "#581c87", 2026, "ongoing"], ["Titan Fall", "Sci-Fi", 25, 8.6, "#fb923c", "#1e3a8a", 2022, "ongoing"], ["Tea Time", "Slice of Life", 12, 8.1, "#a16207", "#292524", 2023, "ongoing"], ["Glimmer Woods", "Fantasy", 13, 8.3, "#34d399", "#064e3b", 2024, "ongoing"], ["Ring King", "Sports", 24, 8.4, "#3b82f6", "#7f1d1d", 2025, "ongoing"], ["Crimson Lord", "Horror", 12, 8.7, "#dc2626", "#1c0a0a", 2026, "ongoing"], ["Unit Seven", "Sci-Fi", 12, 8.2, "#2dd4bf", "#134e4a", 2022, "ongoing"], ["Sun Spike", "Sports", 13, 8, "#fbbf24", "#0369a1", 2023, "ongoing"], ["Neon Protocol", "Sci-Fi", 13, 8.9, "#22d3ee", "#581c87", 2024, "ongoing"], ["Starlight Academy", "Fantasy", 12, 8.6, "#c084fc", "#1e1b4b", 2025, "ongoing"], ["Tower of Spells", "Fantasy", 20, 8.5, "#f59e0b", "#312e81", 2026, "ongoing"]];
      const existingCount = Number((await pool.query("select count(*)::int as c from anime")).rows[0]?.c || 0);
      if (existingCount === 0) {
        for (const [title, genre, legacyEpisodes, rating, colorA, colorB, year, status] of legacyCatalog) {
          const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          await pool.query(
            "INSERT INTO anime(title,alt_title,slug,description,poster_url,banner_url,year,genres,rating,type,status,hindi_dub,subtitles,is_exclusive,characters) VALUES($1,'',$2,$3,'','',$4,$5,$6,'series',$7,false,true,false,$8::jsonb) ON CONFLICT(slug) DO NOTHING",
            [title, slug, "Anime details can be updated from the Admin Portal.", year, [genre], rating, status, JSON.stringify({ legacyEpisodes, colorA, colorB })]
          );
        }
      }
      const defaultAdminEmails = ["admin@primehindi.local", "primordialdubbers@gmail.com"];
      if (process.env.ADMIN_EMAIL) defaultAdminEmails.push(process.env.ADMIN_EMAIL.trim().toLowerCase());
      const adminPass = process.env.ADMIN_PASSWORD || "AdminPassword123!";
      const h = await bcrypt.hash(adminPass, 12);
      for (const email of new Set(defaultAdminEmails)) {
        const isOwner = email === "primordialdubbers@gmail.com";
        await pool.query(
          "insert into users(display_name,email,password_hash,role) values($1,$2,$3,$4) on conflict(email) do update set display_name=EXCLUDED.display_name,password_hash=EXCLUDED.password_hash,role='admin'",
          [isOwner ? "Owner" : "PDI Admin", email, h, "admin"]
        );
        if (!isOwner) {
          await pool.query(
            `insert into admin_team(email,role,status,permissions,added_by) values($1,'admin','active','{"canUploadEpisodes":true,"canEditPosters":true,"canDelete":true,"canModerateComments":true}'::jsonb,'system') on conflict(email) do update set role='admin',status='active'`,
            [email]
          );
        }
      }
    } catch (err) {
      if (err.code === "40P01" || String(err.message).includes("deadlock")) {
        console.warn("[DB] Concurrent migration/deadlock resolved gracefully, continuing...");
        return;
      }
      throw err;
    }
  })();
  return initPromise;
}
function token(u) {
  return jwt.sign({ id: u.id, role: u.role, email: u.email }, JWT_SECRET, { expiresIn: "7d" });
}
function auth(req, res, next) {
  try {
    req.user = jwt.verify((req.headers.authorization || "").replace(/^Bearer /, ""), JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
}
async function effectiveStaff(email, dbRole) {
  const normalized = String(email || "").toLowerCase();
  if (normalized === "primordialdubbers@gmail.com" || process.env.ADMIN_EMAIL && normalized === process.env.ADMIN_EMAIL.trim().toLowerCase()) {
    return { role: "owner", status: "active", permissions: { canUploadEpisodes: true, canEditPosters: true, canDelete: true, canModerateComments: true } };
  }
  const t = await pool.query("select role,status,permissions from admin_team where email=$1", [normalized]);
  if (t.rows[0]) return t.rows[0];
  if (dbRole === "admin") return { role: "admin", status: "active", permissions: { canUploadEpisodes: true, canEditPosters: true, canDelete: true, canModerateComments: true } };
  return null;
}
function admin(req, res, next) {
  return auth(req, res, () => {
    (async () => {
      const u = (await pool.query("select id,email,role from users where id=$1", [req.user.id])).rows[0];
      if (!u) return res.status(403).json({ error: "Staff access required" });
      const staff = await effectiveStaff(u.email, u.role);
      if (!staff || staff.status !== "active") return res.status(403).json({ error: "This account has no active staff role" });
      req.staffEmail = u.email;
      req.staffRole = staff.role;
      req.staffPermissions = staff.permissions || {};
      const path2 = req.path.replace(/^\/api\/admin/, ""), method = req.method;
      const ownerOnly = path2.startsWith("/team") || path2.startsWith("/settings") || path2 === "/branding";
      if (ownerOnly && staff.role !== "owner") return res.status(403).json({ error: "Owner access required" });
      if (staff.role === "editor") {
        const allowed = method === "GET" && ["/anime", "/episodes", "/comments", "/schedule", "/whoami", "/anime-lookup"].includes(path2) || path2 === "/anime" && method === "POST" || /^\/anime\/\d+$/.test(path2) && method === "PUT" || (path2 === "/episodes" || path2 === "/episodes/bulk") && method === "POST" || /^\/episodes\/\d+$/.test(path2) && method === "PUT" || /^\/comments\/\d+$/.test(path2) && method === "PATCH";
        if (!allowed) return res.status(403).json({ error: "Editor role cannot perform this action" });
        if (path2.startsWith("/episodes") && ["POST", "PUT"].includes(method) && req.staffPermissions.canUploadEpisodes === false) return res.status(403).json({ error: "Episode upload permission is disabled" });
        if (path2.startsWith("/comments") && method === "PATCH" && req.staffPermissions.canModerateComments === false) return res.status(403).json({ error: "Comment moderation permission is disabled" });
        if (path2 === "/anime" && method === "POST" && req.staffPermissions.canEditPosters === false && (req.body.posterUrl || req.body.bannerUrl)) return res.status(403).json({ error: "Poster editing permission is disabled" });
        if (/^\/anime\/\d+$/.test(path2) && method === "PUT" && req.staffPermissions.canEditPosters === false && (req.body.posterUrl || req.body.bannerUrl)) return res.status(403).json({ error: "Poster editing permission is disabled" });
      }
      res.on("finish", () => {
        if (req.path.startsWith("/api/admin/") && ["POST", "PUT", "PATCH", "DELETE"].includes(method) && res.statusCode < 400) pool.query("insert into admin_activity(actor_email,actor_role,action,method,path,status_code) values($1,$2,$3,$4,$5,$6)", [req.staffEmail, req.staffRole, method + " " + path2, method, path2, res.statusCode]).catch((e) => console.error("Activity log write failed", e.message));
      });
      return next();
    })().catch(next);
  });
}
function studioSlug(v) {
  return String(v || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
async function studioIdOf(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return null;
  const r = await pool.query("select id from studios where id=$1", [n]);
  return r.rows[0] ? n : null;
}
function cleanStudio(body) {
  const name = String(body?.name || "").trim().slice(0, 80);
  if (!name) return { error: "Studio name is required" };
  const hasLogo = body && (body.logoUrl !== void 0 || body.logo_url !== void 0);
  const logo = hasLogo ? String(body.logoUrl ?? body.logo_url ?? "").trim() : void 0;
  if (logo !== void 0 && (logo.length > 18e5 || logo && !(/^(https?:\/\/|\/)/i.test(logo) || /^data:image\/(webp|png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(logo)))) return { error: "Use an image URL or upload a PNG/JPG/WEBP logo under 1.3 MB." };
  const hasWebsite = body && (body.websiteUrl !== void 0 || body.website_url !== void 0);
  const website = hasWebsite ? String(body.websiteUrl ?? body.website_url ?? "").trim().slice(0, 500) : void 0;
  if (website && !/^https?:\/\//i.test(website)) return { error: "Studio website URL must start with http:// or https://" };
  return { name, logo, website };
}
var Pool2, app, allowedOrigins, apiLimiter, authIpLimiter, authLimiter, JWT_SECRET, initPromise;
var init_server = __esm({
  "src/server.js"() {
    init_db();
    ({ Pool: Pool2 } = pg2);
    app = express();
    allowedOrigins = new Set(
      (process.env.FRONTEND_URL || "").split(",").map((value) => value.trim()).filter(Boolean)
    );
    allowedOrigins.add("https://prime-hindiweb.vercel.app");
    allowedOrigins.add("http://localhost:3000");
    allowedOrigins.add("http://localhost:4000");
    allowedOrigins.add("http://127.0.0.1:3000");
    allowedOrigins.add("http://127.0.0.1:4000");
    app.disable("x-powered-by");
    app.set("trust proxy", 1);
    app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
    app.use(cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        if (/^https:\/\/[a-zA-Z0-9.-]+\.(workers\.dev|pages\.dev|vercel\.app|netlify\.app|zeabur\.app)$/.test(origin)) {
          return callback(null, true);
        }
        return callback(new Error("Origin not allowed by CORS"));
      },
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: false,
      maxAge: 600
    }));
    app.use(express.json({ limit: "8mb", strict: true }));
    app.use((req, res, next) => {
      const expected = process.env.PROXY_SHARED_SECRET;
      const supplied = req.headers["x-pdi-proxy-secret"];
      if (expected && typeof supplied === "string") {
        const a = Buffer.from(expected);
        const b = Buffer.from(supplied);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          const ip = String(req.headers["x-pdi-client-ip"] || "").trim();
          if (net.isIP(ip)) Object.defineProperty(req, "ip", { value: ip, configurable: true, enumerable: true });
        }
      }
      if (!req.ip) {
        const forwarded = String(req.headers["x-forwarded-for"] || req.headers["client-ip"] || "").split(",")[0].trim();
        const fallbackIp = net.isIP(forwarded) ? forwarded : "127.0.0.1";
        Object.defineProperty(req, "ip", { value: fallbackIp, configurable: true, enumerable: true });
      }
      next();
    });
    apiLimiter = rateLimit({
      windowMs: 15 * 60 * 1e3,
      limit: 600,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      validate: { ip: false },
      message: { error: "Too many requests. Please try again later." }
    });
    authIpLimiter = rateLimit({
      windowMs: 15 * 60 * 1e3,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      validate: { ip: false },
      message: { error: "Too many sign-in requests from this network. Please try again shortly." }
    });
    authLimiter = rateLimit({
      // Separate accounts on the same home/mobile network must not consume each other's login quota.
      // Attempts for the same account remain limited even when its IP changes.
      windowMs: 15 * 60 * 1e3,
      limit: 20,
      keyGenerator: (req) => String(req.body?.email || "unknown").trim().toLowerCase() || "unknown",
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { error: "Too many authentication attempts for this account. Please try again in 15 minutes." }
    });
    app.use("/api", apiLimiter);
    app.use(["/api/auth/login", "/api/auth/register", "/api/auth/google"], authIpLimiter, authLimiter);
    JWT_SECRET = process.env.JWT_SECRET;
    if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET === "change-me") {
      throw new Error("JWT_SECRET must be configured with a random secret of at least 32 characters.");
    }
    initPromise = null;
    app.get("/api/admin/whoami", admin, async (req, res) => res.json({ email: req.staffEmail, role: req.staffRole, permissions: req.staffPermissions }));
    app.get("/api/admin/team", admin, async (req, res) => {
      const { rows } = await pool.query("select t.email,t.role,t.status,t.permissions,t.created_at,t.updated_at,u.id user_id,u.display_name,u.last_login from admin_team t left join users u on lower(u.email)=t.email order by t.created_at desc");
      res.json([{ email: "primordialdubbers@gmail.com", role: "owner", status: "active", permissions: { canUploadEpisodes: true, canEditPosters: true, canDelete: true, canModerateComments: true }, display_name: "Owner", last_login: (await pool.query("select last_login from users where lower(email)='primordialdubbers@gmail.com'")).rows[0]?.last_login }, ...rows.filter((r) => r.email !== "primordialdubbers@gmail.com")]);
    });
    app.post("/api/admin/team", admin, async (req, res) => {
      const email = String(req.body.email || "").trim().toLowerCase(), role = String(req.body.role || "editor").toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address" });
      if (email === "primordialdubbers@gmail.com") return res.status(400).json({ error: "Owner role cannot be changed" });
      if (!["admin", "editor"].includes(role)) return res.status(400).json({ error: "Role must be Admin or Editor" });
      const permissions = { canUploadEpisodes: req.body.permissions?.canUploadEpisodes !== false, canEditPosters: req.body.permissions?.canEditPosters !== false, canDelete: false, canModerateComments: req.body.permissions?.canModerateComments !== false };
      const existing = (await pool.query("select id from users where lower(email)=$1", [email])).rows[0];
      const status = req.body.status === "suspended" ? "suspended" : "active";
      const { rows } = await pool.query("insert into admin_team(email,role,status,permissions,added_by) values($1,$2,$3,$4::jsonb,$5) on conflict(email) do update set role=excluded.role,status=excluded.status,permissions=excluded.permissions,updated_at=now() returning *", [email, role, existing ? status : "invited", JSON.stringify(permissions), req.staffEmail]);
      if (existing) {
        await pool.query("delete from admin_invites where email=$1", [email]);
        return res.status(200).json({ ...rows[0], inviteRequired: false, message: "Existing account assigned the selected role." });
      }
      const rawToken = crypto.randomBytes(32).toString("hex"), tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      await pool.query("insert into admin_invites(email,role,token_hash,expires_at,created_by,accepted_at) values($1,$2,$3,now()+interval '7 days',$4,null) on conflict(email) do update set role=excluded.role,token_hash=excluded.token_hash,expires_at=excluded.expires_at,created_by=excluded.created_by,created_at=now(),accepted_at=null", [email, role, tokenHash, req.staffEmail]);
      const base = String(process.env.FRONTEND_URL || "https://prime-hindiweb.vercel.app").split(",")[0].replace(/\/$/, "");
      return res.status(201).json({ ...rows[0], inviteRequired: true, inviteUrl: base + "/accept-invite?invite=" + encodeURIComponent(rawToken) + "&email=" + encodeURIComponent(email), expiresInDays: 7, message: "Invite created. Copy and send the secure invite link to the invited email." });
    });
    app.post("/api/admin/team/:email/invite", admin, async (req, res) => {
      const email = decodeURIComponent(req.params.email).trim().toLowerCase();
      if (email === "primordialdubbers@gmail.com") return res.status(403).json({ error: "Owner cannot be invited" });
      const member = (await pool.query("select email,role,status from admin_team where email=$1", [email])).rows[0];
      if (!member) return res.sendStatus(404);
      if (member.status !== "invited") return res.status(409).json({ error: "Only pending invited members can have their invite link regenerated." });
      const rawToken = crypto.randomBytes(32).toString("hex"), tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const result = await pool.query("update admin_invites set role=$1,token_hash=$2,expires_at=now()+interval '7 days',created_by=$3,created_at=now(),accepted_at=null where email=$4 and accepted_at is null returning email", [member.role, tokenHash, req.staffEmail, email]);
      if (!result.rowCount) return res.status(409).json({ error: "No pending invite exists for this member." });
      const base = String(process.env.FRONTEND_URL || "https://prime-hindiweb.vercel.app").split(",")[0].replace(/\/$/, "");
      return res.json({ email, role: member.role, status: member.status, inviteRequired: true, inviteUrl: base + "/accept-invite?invite=" + encodeURIComponent(rawToken) + "&email=" + encodeURIComponent(email), expiresInDays: 7, message: "Invite link regenerated. The previous link is invalid." });
    });
    app.patch("/api/admin/team/:email", admin, async (req, res) => {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      if (email === "primordialdubbers@gmail.com") return res.status(403).json({ error: "Owner cannot be demoted, suspended, or removed" });
      const role = req.body.role === void 0 ? null : String(req.body.role).toLowerCase(), status = req.body.status === void 0 ? null : String(req.body.status), permissions = req.body.permissions;
      if (role && !["admin", "editor"].includes(role)) return res.status(400).json({ error: "Invalid role" });
      if (status && !["active", "suspended"].includes(status)) return res.status(400).json({ error: "Invalid status" });
      const old = (await pool.query("select * from admin_team where email=$1", [email])).rows[0];
      if (!old) return res.sendStatus(404);
      const merged = permissions ? { ...old.permissions, ...permissions, canDelete: false } : old.permissions;
      const { rows } = await pool.query("update admin_team set role=coalesce($1,role),status=coalesce($2,status),permissions=$3::jsonb,updated_at=now() where email=$4 returning *", [role, status, JSON.stringify(merged), email]);
      if (status === "suspended") await pool.query("delete from admin_invites where email=$1", [email]);
      res.json(rows[0]);
    });
    app.delete("/api/admin/team/:email", admin, async (req, res) => {
      const email = decodeURIComponent(req.params.email).toLowerCase();
      if (email === "primordialdubbers@gmail.com") return res.status(403).json({ error: "Owner cannot be removed" });
      const result = await pool.query("delete from admin_team where email=$1", [email]);
      await pool.query("delete from admin_invites where email=$1", [email]);
      if (!result.rowCount) return res.sendStatus(404);
      res.sendStatus(204);
    });
    app.get("/api/admin/activity", admin, async (req, res) => {
      const { rows } = await pool.query("select id,actor_email,actor_role,action,method,path,status_code,created_at from admin_activity order by created_at desc limit 500");
      res.json(rows);
    });
    app.get("/api/admin/settings", admin, async (req, res) => {
      const { rows } = await pool.query("select * from site_settings where id=1");
      res.json(rows[0] || {});
    });
    app.put("/api/admin/settings", admin, async (req, res) => {
      const x = req.body;
      const { rows } = await pool.query("update site_settings set site_name=$1,announcement=$2,social_links=$3::jsonb,footer_text=$4,seo_title=$5,seo_description=$6,maintenance_mode=$7,updated_at=now() where id=1 returning *", [String(x.siteName || "Primordial Streams").slice(0, 120), String(x.announcement || "").slice(0, 1e3), JSON.stringify(x.socialLinks || {}), String(x.footerText || "").slice(0, 2e3), String(x.seoTitle || "").slice(0, 180), String(x.seoDescription || "").slice(0, 320), !!x.maintenanceMode]);
      res.json(rows[0]);
    });
    app.get("/api/admin/reports", admin, async (req, res) => {
      const { rows } = await pool.query("select r.*,a.title anime_title,e.title episode_title from video_reports r left join anime a on a.id=r.anime_id left join episodes e on e.id=r.episode_id order by r.created_at desc limit 500");
      res.json(rows);
    });
    app.patch("/api/admin/reports/:id", admin, async (req, res) => {
      const status = String(req.body.status || "");
      if (!["pending", "resolved", "dismissed"].includes(status)) return res.status(400).json({ error: "Invalid report status" });
      const { rows } = await pool.query("update video_reports set status=$1,resolved_at=case when $1='pending' then null else now() end where id=$2 returning *", [status, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.get("/api/admin/backup.json", admin, async (req, res) => {
      const [a, e] = await Promise.all([pool.query("select * from anime order by id"), pool.query("select * from episodes order by id")]);
      res.json({ exportedAt: (/* @__PURE__ */ new Date()).toISOString(), anime: a.rows, episodes: e.rows });
    });
    app.get("/api/admin/anime.csv", admin, async (req, res) => {
      const { rows } = await pool.query("select id,title,slug,type,year,status,is_published,poster_url,created_at from anime order by id");
      const q = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
      res.type("text/csv").send("id,title,slug,type,year,status,is_published,poster_url,created_at\\n" + rows.map((r) => Object.values(r).map(q).join(",")).join("\\n"));
    });
    app.post("/api/reports/video", auth, async (req, res) => {
      const animeId = Number(req.body.animeId) || null, episodeId = Number(req.body.episodeId) || null, message = String(req.body.message || "").trim().slice(0, 1e3), videoUrl = String(req.body.videoUrl || "").trim().slice(0, 2e3);
      const { rows } = await pool.query("insert into video_reports(anime_id,episode_id,reporter_email,video_url,message) values($1,$2,$3,$4,$5) returning id,status,created_at", [animeId, episodeId, req.user.email || "", videoUrl, message]);
      res.status(201).json(rows[0]);
    });
    app.get("/api/health", async (req, res) => {
      try {
        await pool.query("select 1");
        res.json({ ok: true });
      } catch {
        res.status(503).json({ ok: false });
      }
    });
    app.post("/api/auth/register", async (req, res) => {
      const { displayName, email, password } = req.body;
      if (!displayName || !email || !password) return res.status(400).json({ error: "Missing fields" });
      try {
        const h = await bcrypt.hash(password, 12);
        const { rows } = await pool.query("insert into users(display_name,email,password_hash) values($1,$2,$3) returning id,display_name,email,role,created_at", [String(displayName).trim().slice(0, 100), String(email).trim().toLowerCase(), h]);
        res.status(201).json({ token: token(rows[0]), user: rows[0] });
      } catch {
        res.status(409).json({ error: "Email already registered" });
      }
    });
    app.post("/api/auth/team-invite/accept", authLimiter, async (req, res) => {
      const email = String(req.body.email || "").trim().toLowerCase(), inviteToken = String(req.body.inviteToken || ""), password = String(req.body.password || ""), displayName = String(req.body.displayName || email.split("@")[0]).trim().slice(0, 100);
      if (!email || !inviteToken || password.length < 10) return res.status(400).json({ error: "Invite link, invited email, and a password of at least 10 characters are required." });
      const found = (await pool.query("select * from admin_invites where email=$1 and accepted_at is null and expires_at>now()", [email])).rows[0];
      const candidateHash = crypto.createHash("sha256").update(inviteToken).digest("hex");
      if (!found || !crypto.timingSafeEqual(Buffer.from(found.token_hash), Buffer.from(candidateHash))) return res.status(403).json({ error: "Access denied: no valid invite exists for this email." });
      const h = await bcrypt.hash(password, 12);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = (await client.query("select id from users where lower(email)=$1 for update", [email])).rows[0];
        if (existing) {
          await client.query("UPDATE users SET password_hash=$1,display_name=CASE WHEN display_name IS NULL OR display_name='' THEN $2 ELSE display_name END WHERE id=$3", [h, displayName, existing.id]);
        } else {
          await client.query("INSERT INTO users(display_name,email,password_hash,role) VALUES($1,$2,$3,'user')", [displayName, email, h]);
        }
        await client.query("UPDATE admin_team SET status='active' WHERE email=$1", [email]);
        await client.query("UPDATE admin_invites SET accepted_at=now(),token_hash='accepted' WHERE email=$1", [email]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      return res.json({ message: "Invite accepted. You can now sign in with your new password." });
    });
    app.post("/api/auth/forgot-password", authLimiter, async (req, res) => {
      const email = String(req.body?.email || "").trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
      const generic = { message: "If an account exists for that email, a password reset link will be sent." };
      const user = (await pool.query("select id,email from users where lower(email)=$1", [email])).rows[0];
      if (!user) return res.json(generic);
      const hasBrevo = Boolean(process.env.BREVO_API_KEY && process.env.PASSWORD_RESET_FROM);
      const hasResend = Boolean(process.env.RESEND_API_KEY && process.env.PASSWORD_RESET_FROM);
      if (!hasBrevo && !hasResend) return res.status(503).json({ error: "Password reset email is not configured yet. Please contact the site owner." });
      const raw = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
      await pool.query("update password_resets set used_at=now() where user_id=$1 and used_at is null", [user.id]);
      await pool.query("insert into password_resets(user_id,token_hash,expires_at) values($1,$2,now()+interval '30 minutes')", [user.id, tokenHash]);
      const base = String(process.env.FRONTEND_URL || "https://prime-hindiweb.vercel.app").split(",")[0].replace(/\/$/, "");
      const resetUrl = base + "/#/reset-password/" + raw;
      const html = '<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#172033"><h2>Reset your password</h2><p>We received a request to reset your Primordial Streams password.</p><p><a href="' + resetUrl + '" style="display:inline-block;padding:12px 18px;background:#2f6bff;color:#fff;border-radius:8px;text-decoration:none">Reset password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request this, ignore this email.</p></div>';
      const text = "Reset your Primordial Streams password: " + resetUrl + "\n\nThis link expires in 30 minutes and can only be used once.";
      try {
        if (hasBrevo) {
          const mail = await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST",
            headers: { accept: "application/json", "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({
              sender: { email: process.env.PASSWORD_RESET_FROM, name: process.env.PASSWORD_RESET_FROM_NAME || "Primordial Streams" },
              to: [{ email }],
              subject: "Reset your Primordial Streams password",
              htmlContent: html,
              textContent: text
            })
          });
          if (!mail.ok) {
            const details = await mail.text().catch(() => "");
            throw new Error("Brevo " + mail.status + ": " + details.slice(0, 300));
          }
        } else {
          const mail = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: process.env.PASSWORD_RESET_FROM,
              to: [email],
              subject: "Reset your Primordial Streams password",
              html,
              text
            })
          });
          if (!mail.ok) {
            const details = await mail.text().catch(() => "");
            throw new Error("Resend " + mail.status + ": " + details.slice(0, 300));
          }
        }
      } catch (e) {
        console.error("Password reset email provider error:", e?.message || "Unknown email error");
        await pool.query("update password_resets set used_at=now() where token_hash=$1", [tokenHash]);
        return res.status(502).json({ error: "Reset email could not be sent. Please check the email service settings and try again." });
      }
      return res.json(generic);
    });
    app.post("/api/auth/reset-password", authLimiter, async (req, res) => {
      const raw = String(req.body?.token || ""), password = String(req.body?.password || "");
      if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) return res.status(400).json({ error: "This reset link is invalid. Request a new one." });
      if (password.length < 10) return res.status(400).json({ error: "Password must be at least 10 characters long." });
      const hash = crypto.createHash("sha256").update(raw).digest("hex");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const reset = (await client.query("select id,user_id from password_resets where token_hash=$1 and used_at is null and expires_at>now() for update", [hash])).rows[0];
        if (!reset) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "This reset link has expired or was already used. Request a new one." });
        }
        const passHash = await bcrypt.hash(password, 12);
        await client.query("update users set password_hash=$1 where id=$2", [passHash, reset.user_id]);
        await client.query("update password_resets set used_at=now() where user_id=$1 and used_at is null", [reset.user_id]);
        await client.query("COMMIT");
        return res.json({ message: "Password updated successfully. You can now sign in." });
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    });
    app.post("/api/auth/login", async (req, res) => {
      const { email, password, mfaCode } = req.body;
      const cleanEmail = String(email || "").trim().toLowerCase();
      const { rows } = await pool.query("select * from users where email=$1", [cleanEmail]);
      if (!rows[0] || !await bcrypt.compare(password || "", rows[0].password_hash)) {
        console.warn(`[Auth] Failed login attempt for: "${cleanEmail}" (User registered: ${Boolean(rows[0])})`);
        return res.status(401).json({ error: "Invalid credentials" });
      }
      if (rows[0].role === "user" && rows[0].is_banned) return res.status(403).json({ error: "This account has been suspended" });
      if (rows[0].role === "admin" && process.env.ADMIN_MFA_CODE && String(mfaCode || "") !== String(process.env.ADMIN_MFA_CODE)) return res.status(401).json({ error: "Invalid MFA / Security Passcode" });
      const u = rows[0];
      delete u.password_hash;
      await pool.query("update users set last_login=now() where id=$1", [u.id]);
      const staff = await effectiveStaff(u.email, u.role);
      if (staff && staff.status === "active") u.adminRole = staff.role;
      console.log(`[Auth] Successful login for: "${cleanEmail}" (Role: ${u.adminRole || u.role})`);
      res.json({ token: token(u), user: u });
    });
    app.get("/api/auth/google/config", (req, res) => res.json({ clientId: process.env.GOOGLE_CLIENT_ID || "" }));
    app.post("/api/auth/google", async (req, res) => {
      try {
        const credential = String(req.body.credential || "");
        if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ error: "Google OAuth Client ID is not configured on the server" });
        if (!credential) return res.status(400).json({ error: "Missing Google credential" });
        const verify = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
        if (!verify.ok) return res.status(401).json({ error: "Google credential could not be verified" });
        const g = await verify.json();
        if (g.aud !== process.env.GOOGLE_CLIENT_ID || g.email_verified !== "true" || !g.email) return res.status(401).json({ error: "Google account verification failed" });
        const email = g.email.toLowerCase(), displayName = g.name || g.given_name || email.split("@")[0], avatar = g.picture || "";
        const hash = await bcrypt.hash(crypto.randomUUID(), 12);
        const result = await pool.query("insert into users(display_name,email,password_hash,avatar_url) values($1,$2,$3,$4) on conflict(email) do update set display_name=excluded.display_name,avatar_url=case when excluded.avatar_url<>'' then excluded.avatar_url else users.avatar_url end returning id,display_name,email,role,created_at,avatar_url", [displayName, email, hash, avatar]);
        const banned = await pool.query("select is_banned from users where id=$1", [result.rows[0].id]);
        if (banned.rows[0]?.is_banned) return res.status(403).json({ error: "This account has been suspended" });
        res.json({ token: token(result.rows[0]), user: result.rows[0] });
      } catch (e) {
        console.error("Google sign-in failed", e);
        res.status(500).json({ error: "Google sign-in failed. Please try again." });
      }
    });
    app.get("/api/me", auth, async (req, res) => {
      const { rows } = await pool.query("select id,display_name,email,role,created_at,avatar_url from users where id=$1", [req.user.id]);
      res.json(rows[0]);
    });
    app.put("/api/me", auth, async (req, res) => {
      const displayName = String(req.body.displayName || "").trim();
      const avatarUrl = req.body.avatarUrl === void 0 ? null : String(req.body.avatarUrl);
      if (!displayName) return res.status(400).json({ error: "Username is required" });
      if (avatarUrl && (!avatarUrl.startsWith("data:image/") || avatarUrl.length > 6 * 1024 * 1024)) return res.status(400).json({ error: "Invalid profile image or image is too large" });
      const { rows } = await pool.query("update users set display_name=$1,avatar_url=coalesce($2,avatar_url) where id=$3 returning id,display_name,email,role,created_at,avatar_url", [displayName, avatarUrl, req.user.id]);
      res.json(rows[0]);
    });
    app.get("/api/anime", async (req, res) => {
      const { rows } = await pool.query(`select a.*,s.name as studio_name,s.logo_url as studio_logo_url,s.website_url as studio_website_url,(select count(*)::int from episodes e where e.anime_id=a.id and e.is_published=true) as episode_count,coalesce((select json_agg(json_build_object('id',e.id,'seasonNumber',e.season_number,'episodeNumber',e.episode_number,'title',e.title,'video_url',e.video_url,'thumbnail_url',e.thumbnail_url) order by e.season_number,e.episode_number) from episodes e where e.anime_id=a.id and e.is_published=true),'[]'::json) as episodes from anime a left join studios s on s.id=a.studio_id where a.is_published=true order by a.is_featured desc,a.featured_order asc,a.is_exclusive desc,a.created_at desc`);
      res.json(rows);
    });
    app.get("/api/anime/:slug", async (req, res) => {
      const a = (await pool.query("select a.*,s.name as studio_name,s.logo_url as studio_logo_url,s.website_url as studio_website_url from anime a left join studios s on s.id=a.studio_id where a.slug=$1 and a.is_published=true", [req.params.slug])).rows[0];
      if (!a) return res.sendStatus(404);
      a.episodes = (await pool.query("select * from episodes where anime_id=$1 and is_published=true order by season_number,episode_number", [a.id])).rows;
      res.json(a);
    });
    app.get("/api/studios", async (req, res) => {
      const { rows } = await pool.query("select s.id,s.name,s.slug,s.logo_url,s.website_url,(select count(*)::int from anime a where a.studio_id=s.id and a.is_published=true) as anime_count from studios s order by lower(s.name)");
      res.json(rows);
    });
    app.get("/api/studios/:slug", async (req, res) => {
      const s = (await pool.query("select id,name,slug,logo_url,website_url from studios where slug=$1", [req.params.slug])).rows[0];
      if (!s) return res.sendStatus(404);
      const { rows } = await pool.query(`select a.*,(select count(*)::int from episodes e where e.anime_id=a.id and e.is_published=true) as episode_count,coalesce((select json_agg(json_build_object('id',e.id,'seasonNumber',e.season_number,'episodeNumber',e.episode_number,'title',e.title,'video_url',e.video_url,'thumbnail_url',e.thumbnail_url) order by e.season_number,e.episode_number) from episodes e where e.anime_id=a.id and e.is_published=true),'[]'::json) as episodes from anime a where a.studio_id=$1 and a.is_published=true order by a.is_featured desc,a.featured_order asc,a.is_exclusive desc,a.created_at desc`, [s.id]);
      res.json({ ...s, anime: rows });
    });
    app.get("/api/admin/studios", admin, async (req, res) => {
      const { rows } = await pool.query("select s.id,s.name,s.slug,s.logo_url,s.website_url,s.created_at,(select count(*)::int from anime a where a.studio_id=s.id) as anime_count from studios s order by lower(s.name)");
      res.json(rows);
    });
    app.post("/api/admin/studios", admin, async (req, res) => {
      const c = cleanStudio(req.body);
      if (c.error) return res.status(400).json({ error: c.error });
      const slug = studioSlug(req.body.slug || c.name) || "studio-" + crypto.randomBytes(3).toString("hex");
      try {
        const { rows } = await pool.query("insert into studios(name,slug,logo_url,website_url) values($1,$2,$3,$4) returning id,name,slug,logo_url,website_url,created_at", [c.name, slug, c.logo || "", c.website || ""]);
        res.status(201).json({ ...rows[0], anime_count: 0 });
      } catch (e) {
        if (e.code === "23505") return res.status(409).json({ error: "A studio with this name already exists" });
        throw e;
      }
    });
    app.put("/api/admin/studios/:id", admin, async (req, res) => {
      const c = cleanStudio(req.body);
      if (c.error) return res.status(400).json({ error: c.error });
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) return res.sendStatus(404);
      const { rows } = await pool.query("update studios set name=$1,logo_url=coalesce($2,logo_url),website_url=coalesce($3,website_url) where id=$4 returning id,name,slug,logo_url,website_url,created_at", [c.name, c.logo === void 0 ? null : c.logo, c.website === void 0 ? null : c.website, id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.get("/api/site-settings", async (req, res) => {
      const { rows } = await pool.query("select site_name,announcement,social_links,footer_text,seo_title,seo_description,maintenance_mode from site_settings where id=1");
      res.json(rows[0] || { site_name: "Primordial Streams", announcement: "", social_links: {}, footer_text: "", seo_title: "Primordial Streams", seo_description: "", maintenance_mode: false });
    });
    app.get("/api/branding", async (req, res) => {
      const { rows } = await pool.query("select logo_url from branding where id=1");
      res.json({ logoUrl: rows[0]?.logo_url || "/assets/logo.jpg" });
    });
    app.get("/api/admin/anime-lookup", admin, async (req, res) => {
      const q = String(req.query.q || "").trim().slice(0, 160);
      if (!q) return res.status(400).json({ error: "Enter an anime title to search." });
      try {
        const upstream = await fetch("https://api.tenrai.org/v1/anime?q=" + encodeURIComponent(q) + "&limit=1", { headers: { Accept: "application/json", "User-Agent": "PrimeHindiAdmin/1.0" }, signal: AbortSignal.timeout(2e4) });
        if (upstream.status === 429) return res.status(429).json({ error: "Anime metadata service is rate-limiting searches. Wait a few seconds before trying again." });
        if (!upstream.ok) return res.status(502).json({ error: "Anime metadata service returned HTTP " + upstream.status + ". Please retry shortly." });
        const payload = await upstream.json();
        const data = Array.isArray(payload.data) ? payload.data.slice(0, 1) : [];
        return res.json({ data });
      } catch (e) {
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        console.error("Anime metadata lookup failed:", e?.message || e);
        return res.status(timeout ? 504 : 502).json({ error: timeout ? "Anime metadata service took too long to respond (20-second limit). Please try again." : "Could not connect to the anime metadata service from the server. Please retry shortly." });
      }
    });
    app.get("/api/admin/anime", admin, async (req, res) => {
      const { rows } = await pool.query("select a.*,(select count(*)::int from episodes e where e.anime_id=a.id) episode_count from anime a order by is_exclusive desc,created_at desc");
      res.json(rows);
    });
    app.get("/api/admin/users", admin, async (req, res) => {
      const q = String(req.query.q || "").trim();
      const { rows } = await pool.query(`select id,display_name,email,role,created_at,avatar_url,last_login,is_banned from users where role='user' ${q ? "and (display_name ilike $1 or email ilike $1)" : ""} order by created_at desc`, q ? [`%${q}%`] : []);
      res.json(rows);
    });
    app.get("/api/admin/users/:id", admin, async (req, res) => {
      const { rows } = await pool.query("select id,display_name,email,role,created_at,avatar_url,last_login,is_banned from users where id=$1 and role='user'", [req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.get("/api/admin/users.csv", admin, async (req, res) => {
      const { rows } = await pool.query("select id,display_name,email,role,created_at from users where role='user' order by created_at desc");
      res.type("text/csv").send("id,display_name,email,role,created_at\\n" + rows.map((r) => [r.id, r.display_name, r.email, r.role, r.created_at.toISOString()].map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(",")).join("\\n"));
    });
    app.put("/api/admin/branding", admin, async (req, res) => {
      const logoUrl = String(req.body.logoUrl || "");
      if (!logoUrl) return res.status(400).json({ error: "logoUrl required" });
      await pool.query("update branding set logo_url=$1,updated_at=now() where id=1", [logoUrl]);
      res.json({ logoUrl });
    });
    app.post("/api/admin/anime", admin, async (req, res) => {
      const x = req.body;
      const studioId = await studioIdOf(x.studioId);
      const cast = Array.isArray(x.voiceCast) ? x.voiceCast.slice(0, 80).map((ch) => ({ ...ch, name: String(ch.name || "").slice(0, 160), actor: String(ch.actor || "").slice(0, 160), language: String(ch.language || "Hindi").slice(0, 40), role: ch.role === "supporting" ? "supporting" : "main", image: String(ch.image || "").slice(0, 16e5), actorImage: String(ch.actorImage || "").slice(0, 16e5), audioSampleUrl: String(ch.audioSampleUrl || "").slice(0, 42e4) })).filter((ch) => ch.name) : [];
      const { rows } = await pool.query("insert into anime(title,alt_title,slug,description,poster_url,banner_url,year,genres,rating,type,status,hindi_dub,subtitles,is_exclusive,characters,voice_cast,is_published,is_featured,featured_order,studio_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning *", [x.title, x.altTitle || "", x.slug, x.description || "", x.posterUrl || "", x.bannerUrl || "", x.year || null, x.genres || [], x.rating || null, x.type || "series", x.status || "ongoing", !!x.hindiDub, x.subtitles !== false, !!x.isExclusive, JSON.stringify(Array.isArray(x.characters) ? x.characters : []), JSON.stringify(cast), x.isPublished !== false, !!x.isFeatured, Number(x.featuredOrder) || 0, studioId]);
      res.status(201).json(rows[0]);
    });
    app.put("/api/admin/anime/:id", admin, async (req, res) => {
      const x = req.body;
      const hasStudio = Object.prototype.hasOwnProperty.call(x, "studioId");
      const studioId = hasStudio ? await studioIdOf(x.studioId) : null;
      const cast = Array.isArray(x.voiceCast) ? x.voiceCast.slice(0, 80).map((ch) => ({ ...ch, audioSampleUrl: String(ch.audioSampleUrl || "").slice(0, 42e4) })) : [];
      const { rows } = await pool.query("update anime set title=$1,alt_title=$2,slug=$3,description=$4,poster_url=$5,banner_url=$6,year=$7,genres=$8,rating=$9,type=$10,status=$11,hindi_dub=$12,subtitles=$13,is_exclusive=$14,voice_cast=$15,is_published=$16,is_featured=$17,featured_order=$18,studio_id=case when $19::boolean then $20::int else studio_id end where id=$21 returning *", [x.title, x.altTitle || "", x.slug, x.description || "", x.posterUrl || "", x.bannerUrl || "", x.year || null, x.genres || [], x.rating || null, x.type || "series", x.status || "ongoing", !!x.hindiDub, x.subtitles !== false, !!x.isExclusive, JSON.stringify(cast), x.isPublished !== false, !!x.isFeatured, Number(x.featuredOrder) || 0, hasStudio, studioId, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.delete("/api/admin/anime/:id", admin, async (req, res) => {
      await pool.query("delete from anime where id=$1", [req.params.id]);
      res.sendStatus(204);
    });
    app.get("/api/notifications", auth, async (req, res) => {
      const { rows } = await pool.query("select n.id,n.title,n.message,n.notification_type,n.created_at,exists(select 1 from notification_reads nr where nr.notification_id=n.id and nr.user_id=$1) as is_read from notifications n where n.user_id is null or n.user_id=$1 order by n.created_at desc limit 100", [req.user.id]);
      res.json(rows);
    });
    app.patch("/api/notifications/:id/read", auth, async (req, res) => {
      const { rows } = await pool.query("insert into notification_reads(notification_id,user_id) select n.id,$1 from notifications n where n.id=$2 and (n.user_id is null or n.user_id=$1) on conflict(notification_id,user_id) do nothing returning notification_id,read_at", [req.user.id, req.params.id]);
      if (rows[0]) return res.json({ id: Number(req.params.id), is_read: true, read_at: rows[0].read_at });
      const check = await pool.query("select 1 from notification_reads nr join notifications n on n.id=nr.notification_id where nr.notification_id=$1 and nr.user_id=$2 and (n.user_id is null or n.user_id=$2)", [req.params.id, req.user.id]);
      if (check.rowCount) return res.json({ id: Number(req.params.id), is_read: true });
      return res.sendStatus(404);
    });
    app.get("/api/admin/notifications", admin, async (req, res) => {
      const { rows } = await pool.query("select n.id,n.user_id,n.title,n.message,n.notification_type,n.created_at,u.display_name user_name,u.email user_email,coalesce((select count(*)::int from notification_reads nr where nr.notification_id=n.id),0) as read_count from notifications n left join users u on u.id=n.user_id order by n.created_at desc limit 300");
      res.json(rows);
    });
    app.post("/api/admin/notifications", admin, async (req, res) => {
      const title = String(req.body.title || "").trim(), message = String(req.body.message || "").trim(), type = String(req.body.type || "info");
      const rawIds = Array.isArray(req.body.userIds) ? req.body.userIds : req.body.userId == null || req.body.userId === "" ? [] : [req.body.userId];
      const userIds = [...new Set(rawIds.map(Number))];
      if (!title || !message) return res.status(400).json({ error: "Title and message are required" });
      if (title.length > 120 || message.length > 2e3) return res.status(400).json({ error: "Title must be \u2264120 characters and message \u22642000 characters" });
      if (!["info", "announcement", "release", "warning", "success"].includes(type)) return res.status(400).json({ error: "Invalid notification type" });
      if (rawIds.length > 500 || userIds.some((id) => !Number.isInteger(id) || id < 1)) return res.status(400).json({ error: "Invalid recipient selection" });
      if (userIds.length) {
        const check = await pool.query("select count(*)::int count from users where id=any($1::int[]) and role='user'", [userIds]);
        if (check.rows[0].count !== userIds.length) return res.status(400).json({ error: "One or more selected recipients are not registered users" });
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const targets = userIds.length ? userIds : [null];
        const created = [];
        for (const userId of targets) {
          const { rows } = await client.query("insert into notifications(user_id,title,message,notification_type,created_by) values($1,$2,$3,$4,$5) returning id,user_id,title,message,notification_type,created_at", [userId, title, message, type, req.user.id]);
          created.push(rows[0]);
        }
        await client.query("COMMIT");
        res.status(201).json({ count: created.length, notifications: created });
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    });
    app.delete("/api/admin/notifications/:id", admin, async (req, res) => {
      await pool.query("delete from notifications where id=$1", [req.params.id]);
      res.sendStatus(204);
    });
    app.get("/api/anime/:slug/comments", async (req, res) => {
      const { rows } = await pool.query("select c.id,c.content,c.created_at,u.display_name from comments c join anime a on a.id=c.anime_id join users u on u.id=c.user_id where a.slug=$1 and c.status='approved' order by c.created_at desc limit 100", [req.params.slug]);
      res.json(rows);
    });
    app.post("/api/anime/:slug/comments", auth, async (req, res) => {
      const content = String(req.body.content || "").trim();
      if (!content || content.length > 2e3) return res.status(400).json({ error: "Comment must be 1\u20132000 characters" });
      const a = await pool.query("select id from anime where slug=$1", [req.params.slug]);
      if (!a.rowCount) return res.sendStatus(404);
      const { rows } = await pool.query("insert into comments(user_id,anime_id,content,status) values($1,$2,$3,'pending') returning id,content,status,created_at", [req.user.id, a.rows[0].id, content]);
      res.status(201).json({ ...rows[0], message: "Your comment is awaiting admin approval." });
    });
    app.get("/api/admin/comments", admin, async (req, res) => {
      const status = ["pending", "approved", "rejected"].includes(req.query.status) ? req.query.status : null;
      const sql = "select c.id,c.content,c.status,c.created_at,c.reviewed_at,u.id user_id,u.display_name user_name,u.email user_email,a.title anime_title from comments c join users u on u.id=c.user_id join anime a on a.id=c.anime_id " + (status ? "where c.status=$1 " : "") + "order by case c.status when 'pending' then 0 when 'approved' then 1 else 2 end,c.created_at desc limit 500";
      const { rows } = await pool.query(sql, status ? [status] : []);
      res.json(rows);
    });
    app.patch("/api/admin/comments/:id", admin, async (req, res) => {
      const status = String(req.body.status || "");
      if (!["approved", "rejected"].includes(status)) return res.status(400).json({ error: "Status must be approved or rejected" });
      const { rows } = await pool.query("update comments set status=$1,reviewed_at=now() where id=$2 returning id,status,reviewed_at", [status, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.delete("/api/admin/comments/:id", admin, async (req, res) => {
      await pool.query("delete from comments where id=$1", [req.params.id]);
      res.sendStatus(204);
    });
    app.get("/api/admin/overview", admin, async (req, res) => {
      try {
        const { rows } = await pool.query(`
SELECT
 (SELECT count(*)::int FROM anime) AS total_anime,
 (SELECT count(*)::int FROM anime WHERE lower(type) IN ('movie','film')) AS total_movies,
 (SELECT count(*)::int FROM episodes) AS total_episodes,
 (SELECT count(*)::int FROM anime WHERE lower(type) IN ('web-series','web series','webseries')) AS total_web_series,
 (SELECT count(*)::int FROM anime WHERE lower(status) IN ('ongoing','on-air','airing')) AS ongoing_titles,
 (SELECT count(*)::int FROM anime WHERE lower(status) IN ('completed','complete','finished')) AS completed_titles,
 (SELECT count(*)::int FROM anime WHERE lower(status) IN ('upcoming','coming-soon','coming soon')) AS coming_soon_titles,
 (SELECT count(*)::int FROM users WHERE role='user') AS registered_users,
 (SELECT count(*)::int FROM users WHERE role='user' AND created_at >= now()-interval '7 days') AS new_users_7d,
 (SELECT count(DISTINCT user_id)::int FROM progress WHERE updated_at >= now()-interval '30 days') AS active_users_30d,
 (SELECT count(*)::int FROM progress) AS tracked_plays,
 (SELECT count(*)::int FROM watchlist) AS watchlist_additions,
 (SELECT count(*)::int FROM comments WHERE status='pending') AS pending_comments,
 (SELECT count(*)::int FROM video_reports WHERE status='pending') AS pending_player_reports,
 (SELECT count(*)::int FROM notifications n WHERE NOT EXISTS (SELECT 1 FROM notification_reads nr WHERE nr.notification_id=n.id)) AS unread_notifications,
 (SELECT count(*)::int FROM studios) AS total_studios,
 (SELECT count(*)::int FROM anime WHERE is_published=false) AS drafts,
 (SELECT count(*)::int FROM episodes WHERE is_published=false) AS unpublished_episodes
`);
        const recent = await pool.query("SELECT id,actor_email,actor_role,action,method,path,status_code,created_at FROM admin_activity ORDER BY created_at DESC LIMIT 8");
        res.set("Cache-Control", "no-store");
        res.json({ metrics: rows[0], recentActivity: recent.rows, generatedAt: (/* @__PURE__ */ new Date()).toISOString(), definitions: { tracked_plays: "Count of saved playback-progress records; not a verified stream-start count.", active_users_30d: "Distinct users with a playback-progress update in the last 30 days.", new_users_7d: "User accounts created in the last 7 days." } });
      } catch (error) {
        console.error("Admin overview query failed:", error.message);
        res.status(500).json({ error: "Unable to load live dashboard metrics." });
      }
    });
    app.get("/api/admin/health", admin, async (req, res) => {
      const checks = { api: true, database: false };
      try {
        await pool.query("SELECT 1");
        checks.database = true;
        res.set("Cache-Control", "no-store");
        res.json({ status: "healthy", checks, checkedAt: (/* @__PURE__ */ new Date()).toISOString(), uptimeSeconds: Math.floor(process.uptime()) });
      } catch (error) {
        res.status(503).json({ status: "degraded", checks, checkedAt: (/* @__PURE__ */ new Date()).toISOString(), error: "Database connectivity check failed." });
      }
    });
    app.get("/api/admin/analytics", admin, async (req, res) => {
      const p = await pool.query("select count(*)::int count from progress");
      const u = await pool.query("select count(distinct user_id)::int count from progress");
      res.json({ progressCount: p.rows[0].count, activeViewers: u.rows[0].count });
    });
    app.get("/api/admin/analytics/series", admin, async (req, res) => {
      const requested = Number.parseInt(req.query.days, 10) || 30;
      const days = Math.max(7, Math.min(90, requested));
      const { rows } = await pool.query("select d.day::date as date,(select count(*)::int from progress p where p.updated_at>=d.day and p.updated_at<d.day+interval '1 day') as views,(select count(*)::int from users u where u.created_at>=d.day and u.created_at<d.day+interval '1 day') as signups from generate_series(current_date-($1::int-1)*interval '1 day',current_date,interval '1 day') d(day) order by d.day", [days]);
      const top = await pool.query("select a.id,a.title,a.poster_url,count(p.episode_id)::int streams from progress p join episodes e on e.id=p.episode_id join anime a on a.id=e.anime_id group by a.id order by streams desc limit 5");
      res.set("Cache-Control", "no-store");
      res.json({ days, series: rows, topStreamed: top.rows });
    });
    app.patch("/api/admin/users/:id/ban", admin, async (req, res) => {
      const banned = !!req.body.banned;
      const { rows } = await pool.query("update users set is_banned=$1 where id=$2 and role='user' returning id,email,is_banned", [banned, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.patch("/api/admin/users/:id/role", admin, async (req, res) => {
      const role = String(req.body.role || "user").toLowerCase();
      if (!["user", "moderator", "admin"].includes(role)) return res.status(400).json({ error: "Invalid role" });
      const { rows } = await pool.query("update users set role=$1 where id=$2 and email<>'primordialdubbers@gmail.com' returning id,email,role,is_banned", [role, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.patch("/api/admin/anime/bulk", admin, async (req, res) => {
      const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))];
      if (!ids.length || ids.length > 500 || ids.some((id) => !Number.isInteger(id) || id < 1)) return res.status(400).json({ error: "Select 1\u2013500 valid anime IDs" });
      if (req.body.action === "publish" || req.body.action === "draft") {
        const published = req.body.action === "publish";
        const { rows } = await pool.query("update anime set is_published=$1 where id=any($2::int[]) returning id,is_published", [published, ids]);
        return res.json({ count: rows.length, anime: rows });
      }
      if (req.body.action === "delete") {
        if (req.staffRole === "editor" || req.staffPermissions.canDelete === false) return res.status(403).json({ error: "Delete permission required" });
        const { rows } = await pool.query("delete from anime where id=any($1::int[]) returning id", [ids]);
        return res.json({ count: rows.length });
      }
      return res.status(400).json({ error: "Invalid bulk action" });
    });
    app.get("/api/admin/schedule", admin, async (req, res) => {
      const { rows } = await pool.query("select id,title,year,status,type,created_at from anime order by case status when 'on-air' then 1 when 'ongoing' then 2 when 'upcoming' then 3 else 4 end,created_at desc");
      res.json(rows);
    });
    app.get("/api/admin/episodes", admin, async (req, res) => {
      const { rows } = await pool.query("select e.*,a.title anime_title from episodes e join anime a on a.id=e.anime_id order by a.title,e.season_number,e.episode_number");
      res.json(rows);
    });
    app.post("/api/admin/episodes/bulk", admin, async (req, res) => {
      const x = req.body || {}, animeId = Number(x.animeId), legacyCount = Number(x.count);
      if (!Number.isSafeInteger(animeId) || animeId < 1) return res.status(400).json({ error: "Choose a valid anime" });
      const check = await pool.query("select id from anime where id=$1", [animeId]);
      if (!check.rowCount) return res.status(404).json({ error: "Anime not found" });
      let requested = [];
      if (Array.isArray(x.episodes)) {
        if (!x.episodes.length || x.episodes.length > 100) return res.status(400).json({ error: "Submit between 1 and 100 episodes" });
        requested = x.episodes.map((e) => ({ seasonNumber: Number(e.seasonNumber), episodeNumber: Number(e.episodeNumber), title: String(e.title || "").trim().slice(0, 200), videoUrl: String(e.videoUrl || "").trim() }));
      } else {
        const seasonNumber = Number(x.seasonNumber || 1), start = Number(x.startEpisode || 1), count = legacyCount, template = String(x.videoUrlTemplate || "").trim();
        if (!Number.isSafeInteger(count) || count < 1 || count > 100 || !Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(seasonNumber) || seasonNumber < 1) return res.status(400).json({ error: "Choose valid season, starting episode and count (1\u2013100)" });
        if (!template || !template.includes("{n}")) return res.status(400).json({ error: "URL template must contain {n}" });
        requested = Array.from({ length: count }, (_, i) => ({ seasonNumber, episodeNumber: start + i, title: String(x.titlePrefix || "Episode") + " " + (start + i), videoUrl: template.replaceAll("{n}", String(start + i)).trim() }));
      }
      const seen = /* @__PURE__ */ new Set();
      for (const e of requested) {
        if (!Number.isSafeInteger(e.seasonNumber) || e.seasonNumber < 1 || !Number.isSafeInteger(e.episodeNumber) || e.episodeNumber < 1) return res.status(400).json({ error: "Season and episode numbers must be positive integers" });
        const key = e.seasonNumber + ":" + e.episodeNumber;
        if (seen.has(key)) return res.status(400).json({ error: "Duplicate episode numbers in request: " + key });
        seen.add(key);
        try {
          const u = new URL(e.videoUrl);
          if (!["http:", "https:"].includes(u.protocol) || !u.hostname || e.videoUrl.length > 4e3) throw new Error();
        } catch {
          return res.status(400).json({ error: "Episode " + e.episodeNumber + " has a missing or invalid HTTP(S) video URL" });
        }
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1::int, 0)", [animeId]);
        const seasons = [...new Set(requested.map((e) => e.seasonNumber))];
        const existing = await client.query("select season_number,episode_number from episodes where anime_id=$1 and season_number=any($2::int[])", [animeId, seasons]);
        const occupied = new Set(existing.rows.map((e) => Number(e.season_number) + ":" + Number(e.episode_number)));
        const results = [], created = [];
        for (const e of requested) {
          const key = e.seasonNumber + ":" + e.episodeNumber;
          if (occupied.has(key)) {
            results.push({ seasonNumber: e.seasonNumber, episodeNumber: e.episodeNumber, status: "skipped", message: "Episode already exists" });
            continue;
          }
          try {
            const { rows } = await client.query("insert into episodes(anime_id,season_number,episode_number,title,video_url,thumbnail_url,is_exclusive,is_published) values($1,$2,$3,$4,$5,$6,$7,$8) returning *", [animeId, e.seasonNumber, e.episodeNumber, e.title || "Episode " + e.episodeNumber, "__PDI_CUSTOM__:" + e.videoUrl, "", !!x.isExclusive, x.isPublished !== false]);
            created.push(rows[0]);
            occupied.add(key);
            results.push({ seasonNumber: e.seasonNumber, episodeNumber: e.episodeNumber, status: "created" });
          } catch (err) {
            if (err.code === "23505") {
              results.push({ seasonNumber: e.seasonNumber, episodeNumber: e.episodeNumber, status: "skipped", message: "Duplicate episode record already exists" });
              continue;
            }
            throw err;
          }
        }
        await client.query("COMMIT");
        const skippedCount = results.filter((r) => r.status === "skipped").length;
        res.status(created.length ? 201 : 200).json({ count: created.length, createdCount: created.length, skippedCount, failedCount: results.filter((r) => r.status === "failed").length, episodes: created, results });
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    });
    app.post("/api/admin/episodes", admin, async (req, res) => {
      const x = req.body;
      const { rows } = await pool.query("insert into episodes(anime_id,season_number,episode_number,title,video_url,thumbnail_url,is_exclusive,is_published) values($1,$2,$3,$4,$5,$6,$7,$8) returning *", [x.animeId, x.seasonNumber || 1, x.episodeNumber, x.title || "", x.videoUrl, x.thumbnailUrl || "", !!x.isExclusive, x.isPublished !== false]);
      res.status(201).json(rows[0]);
    });
    app.put("/api/admin/episodes/:id", admin, async (req, res) => {
      const x = req.body;
      const { rows } = await pool.query("update episodes set anime_id=$1,season_number=$2,episode_number=$3,title=$4,video_url=$5,thumbnail_url=$6,is_exclusive=$7,is_published=$8 where id=$9 returning *", [x.animeId, x.seasonNumber || 1, x.episodeNumber, x.title || "", x.videoUrl, x.thumbnailUrl || "", !!x.isExclusive, x.isPublished !== false, req.params.id]);
      if (!rows[0]) return res.sendStatus(404);
      res.json(rows[0]);
    });
    app.delete("/api/admin/episodes/:id", admin, async (req, res) => {
      await pool.query("delete from episodes where id=$1", [req.params.id]);
      res.sendStatus(204);
    });
    app.get("/api/watchlist", auth, async (req, res) => {
      const { rows } = await pool.query("select a.* from watchlist w join anime a on a.id=w.anime_id where w.user_id=$1 order by a.title", [req.user.id]);
      res.json(rows);
    });
    app.post("/api/watchlist/:animeId", auth, async (req, res) => {
      await pool.query("insert into watchlist(user_id,anime_id) values($1,$2) on conflict do nothing", [req.user.id, req.params.animeId]);
      res.sendStatus(204);
    });
    app.delete("/api/watchlist/:animeId", auth, async (req, res) => {
      await pool.query("delete from watchlist where user_id=$1 and anime_id=$2", [req.user.id, req.params.animeId]);
      res.sendStatus(204);
    });
    app.get("/api/progress", auth, async (req, res) => {
      const { rows } = await pool.query("select * from progress where user_id=$1", [req.user.id]);
      res.json(rows);
    });
    app.put("/api/progress/:episodeId", auth, async (req, res) => {
      const seconds = Math.max(0, Number(req.body.seconds) || 0);
      const { rows } = await pool.query("insert into progress(user_id,episode_id,seconds) values($1,$2,$3) on conflict(user_id,episode_id) do update set seconds=$3,updated_at=now() returning *", [req.user.id, req.params.episodeId, seconds]);
      res.json(rows[0]);
    });
    app.use((err, req, res, next) => {
      if (res.headersSent) return next(err);
      if (err?.message === "Origin not allowed by CORS") return res.status(403).json({ error: "Origin not allowed" });
      if (err instanceof SyntaxError && err.status === 400 && "body" in err) return res.status(400).json({ error: "Invalid JSON body" });
      console.error("Unhandled request error", { path: req.path, method: req.method, message: err?.message || "Unknown error" });
      return res.status(500).json({ error: "Internal server error" });
    });
    app.get("/", (req, res) => {
      res.status(200).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Prime Hindi Backend API</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0a0d14; color: #f3f6fc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; box-sizing: border-box; }
    .card { background: #111622; border: 1px solid #273147; border-radius: 20px; padding: 40px 30px; text-align: center; max-width: 480px; width: 100%; box-shadow: 0 20px 60px rgba(0,0,0,0.6); }
    h1 { color: #3675ff; margin-top: 0; font-size: 26px; }
    p { color: #91a0b8; line-height: 1.6; font-size: 14px; }
    .status { display: inline-block; background: rgba(84, 214, 160, 0.15); color: #54d6a0; border: 1px solid #54d6a0; padding: 6px 16px; border-radius: 20px; font-weight: 600; font-size: 13px; margin: 15px 0 25px; }
    .links { display: flex; justify-content: center; gap: 15px; margin-top: 20px; }
    .links a { color: #4ee7ff; background: rgba(78, 231, 255, 0.1); border: 1px solid rgba(78, 231, 255, 0.3); padding: 8px 16px; border-radius: 10px; text-decoration: none; font-size: 13px; font-weight: 600; transition: background .2s; }
    .links a:hover { background: rgba(78, 231, 255, 0.2); }
  </style>
</head>
<body>
  <div class="card">
    <h1>\u{1F680} Prime Hindi API</h1>
    <div class="status">\u25CF Backend Active & Online</div>
    <p>The backend REST API and authentication service is running successfully.</p>
    <div class="links">
      <a href="/api/anime">Anime API</a>
      <a href="/api/health">Health Check</a>
    </div>
  </div>
</body>
</html>`);
    });
    app.get("/.netlify/functions/api", (req, res) => {
      res.redirect(301, "/");
    });
    if (!process.env.NETLIFY && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
      init().then(() => {
        const port = process.env.PORT || 3e3;
        app.listen(port, "0.0.0.0", () => {
          console.log(`[Server] PrimeHindi backend listening on http://localhost:${port}`);
        });
      }).catch((e) => {
        console.error("Startup failed", e);
        process.exit(1);
      });
    }
  }
});

// src/lambda.js
init_server();
import "dotenv/config";
import serverless from "serverless-http";

// src/start.js
import "dotenv/config";
import express3 from "express";

// src/studios.js
init_db();
import jwt2 from "jsonwebtoken";
var OWNER_EMAIL = "primordialdubbers@gmail.com";
var slugify = (v) => String(v || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "studio";
function cleanLogo(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (s.length > 15e5) return null;
  return /^(https?:\/\/|\/|data:image\/)/i.test(s) ? s : null;
}
function registerStudios(app2) {
  const ready = pool.query(`
    SELECT pg_advisory_xact_lock(2147483000, 42);
    CREATE TABLE IF NOT EXISTS studios(
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE anime ADD COLUMN IF NOT EXISTS studio_id INT REFERENCES studios(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS anime_studio_idx ON anime(studio_id);
  `);
  ready.catch((e) => console.error("Studios migration failed:", e.message));
  const demoSlugs = ["Dragon's Oath", "Midnight Case", "Sparkle Stage", "Shadow Ninja", "Royal Hearts", "Titan Fall", "Tea Time", "Glimmer Woods", "Ring King", "Crimson Lord", "Unit Seven", "Sun Spike", "Neon Protocol", "Starlight Academy", "Tower of Spells"].map((t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
  ready.then(() => pool.query(
    `DELETE FROM anime a WHERE a.slug = ANY($1::text[])
       AND a.poster_url = '' AND a.banner_url = ''
       AND a.description = 'Anime details can be updated from the Admin Portal.'
       AND a.characters ? 'legacyEpisodes'
       AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.anime_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.anime_id = a.id)
     RETURNING a.title`,
    [demoSlugs]
  )).then((r) => {
    if (r.rowCount) console.log("Removed " + r.rowCount + " untouched demo anime:", r.rows.map((x) => x.title).join(", "));
  }).catch((e) => console.error("Demo cleanup skipped:", e.message));
  const wrap = (fn) => async (req, res) => {
    try {
      await ready;
      await fn(req, res);
    } catch (e) {
      console.error("Studios route error:", e.message);
      if (!res.headersSent) res.status(500).json({ error: "Internal server error" });
    }
  };
  async function manager(req, res, next) {
    let payload;
    try {
      payload = jwt2.verify((req.headers.authorization || "").replace(/^Bearer /, ""), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }
    try {
      const u = (await pool.query("select id,email from users where id=$1", [payload.id])).rows[0];
      if (!u) return res.status(403).json({ error: "Staff access required" });
      const email = String(u.email || "").toLowerCase();
      let role = null;
      if (email === OWNER_EMAIL) role = "owner";
      else {
        const t = (await pool.query("select role,status from admin_team where email=$1", [email])).rows[0];
        if (t && t.status === "active" && t.role === "admin") role = "admin";
      }
      if (!role) return res.status(403).json({ error: "Only the owner or an admin can manage studios" });
      req.staffEmail = email;
      req.staffRole = role;
      res.on("finish", () => {
        if (req.method !== "GET" && res.statusCode < 400) {
          pool.query(
            "insert into admin_activity(actor_email,actor_role,action,method,path,status_code) values($1,$2,$3,$4,$5,$6)",
            [email, role, req.method + " " + req.path, req.method, req.path, res.statusCode]
          ).catch(() => {
          });
        }
      });
      return next();
    } catch (e) {
      console.error("Studios auth error:", e.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  }
  async function uniqueSlug(base, excludeId) {
    let s = base, n = 2;
    while ((await pool.query("select 1 from studios where slug=$1 and ($2::int is null or id<>$2)", [s, excludeId || null])).rowCount) {
      s = base + "-" + n++;
    }
    return s;
  }
  app2.get("/api/studios", wrap(async (req, res) => {
    const { rows } = await pool.query(
      `select s.id,s.name,s.slug,s.logo_url,
        (select count(*)::int from anime a where a.studio_id=s.id and a.is_published=true) as anime_count
       from studios s order by lower(s.name)`
    );
    res.json(rows);
  }));
  app2.get("/api/studios/:slug", wrap(async (req, res) => {
    const s = (await pool.query("select id,name,slug,logo_url from studios where slug=$1", [req.params.slug])).rows[0];
    if (!s) return res.status(404).json({ error: "Studio not found" });
    const { rows } = await pool.query(
      `select a.*,(select count(*)::int from episodes e where e.anime_id=a.id and e.is_published=true) as episode_count
       from anime a where a.studio_id=$1 and a.is_published=true
       order by a.is_featured desc,a.featured_order asc,a.created_at desc`,
      [s.id]
    );
    res.json({ ...s, anime: rows });
  }));
  app2.post("/api/admin/studios", manager, wrap(async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 80) return res.status(400).json({ error: "Studio name is required (max 80 characters)" });
    const logo = cleanLogo(req.body?.logoUrl);
    if (logo === null) return res.status(400).json({ error: "Logo must be an http(s) URL or an image" });
    const slug = await uniqueSlug(slugify(req.body?.slug || name), null);
    const { rows } = await pool.query(
      "insert into studios(name,slug,logo_url) values($1,$2,$3) returning id,name,slug,logo_url",
      [name, slug, logo]
    );
    res.status(201).json(rows[0]);
  }));
  app2.put("/api/admin/studios/:id", manager, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: "Invalid studio id" });
    const old = (await pool.query("select * from studios where id=$1", [id])).rows[0];
    if (!old) return res.status(404).json({ error: "Studio not found" });
    const name = req.body?.name === void 0 ? old.name : String(req.body.name).trim();
    if (!name || name.length > 80) return res.status(400).json({ error: "Studio name is required (max 80 characters)" });
    const logo = req.body?.logoUrl === void 0 ? old.logo_url : cleanLogo(req.body.logoUrl);
    if (logo === null) return res.status(400).json({ error: "Logo must be an http(s) URL or an image" });
    const slug = req.body?.slug ? await uniqueSlug(slugify(req.body.slug), id) : old.slug;
    const { rows } = await pool.query(
      "update studios set name=$1,slug=$2,logo_url=$3 where id=$4 returning id,name,slug,logo_url",
      [name, slug, logo, id]
    );
    res.json(rows[0]);
  }));
  app2.put("/api/admin/anime/:id/studio", manager, wrap(async (req, res) => {
    const animeId = Number(req.params.id);
    if (!Number.isInteger(animeId) || animeId < 1) return res.status(400).json({ error: "Invalid anime id" });
    let studioId = req.body?.studioId;
    if (studioId === "" || studioId === void 0) studioId = null;
    if (studioId !== null) {
      studioId = Number(studioId);
      if (!Number.isInteger(studioId) || !(await pool.query("select 1 from studios where id=$1", [studioId])).rowCount) {
        return res.status(400).json({ error: "Studio not found" });
      }
    }
    const { rows } = await pool.query("update anime set studio_id=$1 where id=$2 returning id,studio_id", [studioId, animeId]);
    if (!rows[0]) return res.status(404).json({ error: "Anime not found" });
    res.json(rows[0]);
  }));
}

// src/security.js
init_db();
import crypto3 from "node:crypto";
import net2 from "node:net";
import express2 from "express";
import bcrypt2 from "bcryptjs";
import jwt3 from "jsonwebtoken";
import rateLimit2 from "express-rate-limit";

// src/security-helpers.js
import crypto2 from "node:crypto";
var sha = (v) => crypto2.createHash("sha256").update(String(v)).digest();
var safeEqual = (a, b) => crypto2.timingSafeEqual(sha(a), sha(b));
var emailOk = (e) => typeof e === "string" && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
var COMMON = /* @__PURE__ */ new Set([
  "password",
  "password1",
  "password123",
  "1234567890",
  "12345678910",
  "0123456789",
  "9876543210",
  "qwertyuiop",
  "1q2w3e4r5t",
  "iloveyou12",
  "letmein123",
  "admin12345",
  "welcome123",
  "abcd123456",
  "passw0rd123",
  "qwerty12345",
  "changeme123"
]);
function passwordProblem(password, email = "") {
  const p = String(password || "");
  if (p.length < 10) return "Password must be at least 10 characters long.";
  if (p.length > 128) return "Password must be 128 characters or fewer.";
  if (/^(.)\1+$/.test(p)) return "Choose a less repetitive password.";
  const local = String(email).split("@")[0].toLowerCase();
  if (local.length >= 4 && p.toLowerCase().includes(local)) return "Password must not contain your email name.";
  if (COMMON.has(p.toLowerCase())) return "That password is too common. Choose a stronger one.";
  return null;
}
var URL_KEY = /(url|urltemplate|image|poster|banner|thumbnail|logo|avatar|src)$/i;
function badUrl(key, value) {
  let v = String(value).replace(/^__PDI_(?:PROVIDER|CUSTOM)__:/, "");
  v = v.replace(/[\u0000-\u0020\u007f-\u009f]+/g, "").toLowerCase();
  if (/^(javascript|vbscript|file|blob|about):/.test(v)) return true;
  if (v.startsWith("data:")) {
    if (/image|poster|banner|thumbnail|logo|avatar/i.test(key) && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(v)) return false;
    if (/audio/i.test(key) && /^data:audio\/[a-z0-9.+-]+;base64,/.test(v)) return false;
    return true;
  }
  return false;
}
function scanUrls(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 4) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && URL_KEY.test(k) && badUrl(k, v)) return k;
    if (v && typeof v === "object") {
      const r = scanUrls(v, depth + 1);
      if (r) return r;
    }
  }
  return null;
}
function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

// src/security.js
var OWNER_EMAIL2 = "primordialdubbers@gmail.com";
var STAFF_SESSION_SECONDS = 12 * 60 * 60;
var WINDOW_MS = 15 * 60 * 1e3;
var LOCK_MS = 15 * 60 * 1e3;
var BIG_BODY = [
  /^\/api\/me$/,
  /^\/api\/admin\/(anime|studios|episodes)(\/\d+)?$/,
  /^\/api\/admin\/branding$/,
  /^\/api\/admin\/manga(\/\d+(\/chapters)?)?$/
];
var GENERIC_FORGOT = { message: "If an account exists for that email, a password reset link will be sent." };
function mountAt(app2, router, finder) {
  const stack = app2.router.stack;
  const before = stack.length;
  app2.use(router);
  const added = stack.splice(before);
  const idx = finder(stack);
  if (idx < 0) throw new Error("mount point not found");
  stack.splice(idx, 0, ...added);
}
function registerSecurity(app2) {
  const dummyHash = bcrypt2.hashSync(crypto3.randomBytes(12).toString("hex"), 12);
  const ready = pool.query(`
    SELECT pg_advisory_xact_lock(2147483000, 42);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_valid_after TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT true;
    CREATE TABLE IF NOT EXISTS security_events(id BIGSERIAL PRIMARY KEY,kind TEXT NOT NULL,email TEXT NOT NULL DEFAULT '',ip TEXT NOT NULL DEFAULT '',detail TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS security_events_created_idx ON security_events(created_at DESC);
    DELETE FROM security_events WHERE created_at < now() - interval '90 days';
  `).catch((e) => console.error("[security] migration failed:", e.message));
  function logEvent(kind, email, ip, detail = "") {
    console.warn("[security]", kind, email || "-", ip || "-", detail);
    pool.query(
      "insert into security_events(kind,email,ip,detail) values($1,$2,$3,$4)",
      [kind, String(email || "").slice(0, 254), String(ip || "").slice(0, 64), String(detail).slice(0, 300)]
    ).catch(() => {
    });
  }
  const userCache = /* @__PURE__ */ new Map();
  async function loadUser(id) {
    const hit = userCache.get(id);
    if (hit && Date.now() - hit.at < 15e3) return hit.row;
    const { rows } = await pool.query("select id,email,role,is_banned,tokens_valid_after from users where id=$1", [id]);
    const row = rows[0] || null;
    if (userCache.size > 5e3) userCache.clear();
    userCache.set(id, { at: Date.now(), row });
    return row;
  }
  async function staffOf(email) {
    const e = String(email || "").toLowerCase();
    if (e === OWNER_EMAIL2) return { role: "owner", status: "active", permissions: { canDelete: true } };
    const { rows } = await pool.query("select role,status,permissions from admin_team where email=$1", [e]);
    return rows[0] || null;
  }
  const fails = /* @__PURE__ */ new Map();
  const forgotByEmail = /* @__PURE__ */ new Map();
  const lockedUntil = (key) => {
    const s = fails.get(key);
    return s && s.lockedUntil > Date.now() ? s.lockedUntil : 0;
  };
  function noteFail(key, limit) {
    const now = Date.now();
    let s = fails.get(key);
    if (!s || now - s.first > WINDOW_MS) {
      s = { n: 0, first: now, lockedUntil: 0 };
      fails.set(key, s);
    }
    s.n++;
    if (s.n >= limit) s.lockedUntil = now + LOCK_MS;
  }
  setInterval(() => {
    const now = Date.now();
    for (const [k, s] of fails) if (now - s.first > WINDOW_MS && s.lockedUntil < now) fails.delete(k);
    for (const [k, s] of forgotByEmail) if (now - s.first > 36e5) forgotByEmail.delete(k);
  }, 10 * 60 * 1e3).unref();
  const limiter = (windowMs, limit, message) => rateLimit2({ windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false, message: { error: message } });
  const forgotLimiter = limiter(36e5, 8, "Too many reset requests. Please try again later.");
  const commentLimiter = limiter(6e5, 8, "You are commenting too fast. Please wait a few minutes.");
  const reportLimiter = limiter(36e5, 10, "Too many reports. Please try again later.");
  const adminWriteLimiter = limiter(6e4, 120, "Too many admin actions. Slow down.");
  const pre = express2.Router();
  const IP_SHAPE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:.]{2,45})$/i;
  const okIp = (v) => typeof v === "string" && v.length <= 45 && (net2.isIP(v) > 0 || IP_SHAPE.test(v));
  pre.use((req, res, next) => {
    let ip = "";
    const secret = process.env.PROXY_SHARED_SECRET;
    const sent = req.headers["x-pdi-proxy-secret"];
    if (secret && typeof sent === "string" && safeEqual(sent, secret)) {
      const c = String(req.headers["x-pdi-client-ip"] || "").trim();
      if (okIp(c)) ip = c;
    }
    if (!ip) {
      const c = String(req.headers["cf-connecting-ip"] || "").trim();
      if (okIp(c)) ip = c;
    }
    if (!ip) {
      try {
        ip = String(req.ip || "");
      } catch {
        ip = "";
      }
    }
    if (!ip) ip = "unknown";
    Object.defineProperty(req, "ip", { value: ip, configurable: true, enumerable: true });
    next();
  });
  pre.use((req, res, next) => {
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), payment=(), usb=()");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (/^\/api\/(auth|admin|me|notifications|watchlist|progress|reports)/.test(req.originalUrl)) res.setHeader("Cache-Control", "no-store");
    next();
  });
  pre.use("/api", (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS", "DELETE"].includes(req.method)) return next();
    const len = Number(req.headers["content-length"] || 0);
    const p = req.originalUrl.split("?")[0];
    const limit = BIG_BODY.some((r) => r.test(p)) ? 8 * 1024 * 1024 : 64 * 1024;
    if (len > limit) return res.status(413).json({ error: "Request body too large" });
    next();
  });
  pre.use("/api", async (req, res, next) => {
    const h = req.headers.authorization;
    if (!h) return next();
    let payload;
    try {
      payload = jwt3.verify(h.replace(/^Bearer /, ""), process.env.JWT_SECRET);
    } catch {
      return next();
    }
    try {
      await ready;
      const u = await loadUser(payload.id);
      if (!u) return res.status(401).json({ error: "Unauthorized" });
      if (u.is_banned && u.role === "user") return res.status(403).json({ error: "This account has been suspended" });
      if (u.tokens_valid_after && payload.iat < Math.floor(new Date(u.tokens_valid_after).getTime() / 1e3)) {
        return res.status(401).json({ error: "Session expired. Please sign in again." });
      }
      if (req.originalUrl.startsWith("/api/admin") && payload.iat && Math.floor(Date.now() / 1e3) - payload.iat > STAFF_SESSION_SECONDS) {
        return res.status(401).json({ error: "Staff session expired. Please sign in again." });
      }
      req.secUser = { id: u.id, email: String(u.email || "").toLowerCase(), role: u.role };
    } catch (e) {
      console.error("[security] session gate error:", e.message);
      return res.status(503).json({ error: "Authentication service temporarily unavailable" });
    }
    next();
  });
  const post = express2.Router();
  post.post("/api/auth/login", async (req, res, next) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const ip = req.ip || "?";
    const k1 = email + "|" + ip, k2 = email;
    const lock = Math.max(lockedUntil(k1), lockedUntil(k2));
    if (lock) {
      logEvent("login_locked", email, ip);
      const mins = Math.max(1, Math.ceil((lock - Date.now()) / 6e4));
      return res.status(429).json({ error: "Too many failed attempts. Try again in " + mins + " minute" + (mins === 1 ? "" : "s") + "." });
    }
    res.on("finish", () => {
      if (res.statusCode === 401) {
        noteFail(k1, 8);
        noteFail(k2, 40);
        logEvent("login_failed", email, ip);
      } else if (res.statusCode === 200) fails.delete(k1);
    });
    try {
      const { rows } = await pool.query("select password_hash,role from users where email=$1", [email]);
      const u = rows[0];
      if (!u) {
        await bcrypt2.compare(password, dummyHash);
        return next();
      }
      const mfa = process.env.ADMIN_MFA_CODE;
      if (mfa) {
        const staff = await staffOf(email);
        const isStaff = u.role === "admin" || staff && staff.status === "active";
        if (isStaff && await bcrypt2.compare(password, u.password_hash)) {
          if (!safeEqual(String(req.body?.mfaCode || ""), mfa)) {
            logEvent("mfa_failed", email, ip);
            return res.status(401).json({ error: "Invalid MFA / Security Passcode" });
          }
        }
      }
    } catch (e) {
      console.error("[security] login gate error:", e.message);
    }
    next();
  });
  post.post("/api/auth/register", async (req, res, next) => {
    const b = req.body || {};
    const email = String(b.email || "").trim().toLowerCase();
    const password = String(b.password || "");
    const name = String(b.displayName || "").trim();
    if (!name || !email || !password) return next();
    if (!emailOk(email)) return res.status(400).json({ error: "Enter a valid email address." });
    if (name.length > 100) return res.status(400).json({ error: "Name is too long." });
    const problem = passwordProblem(password, email);
    if (problem) return res.status(400).json({ error: problem });
    try {
      if (await staffOf(email)) return res.status(409).json({ error: "Email already registered" });
    } catch (e) {
      console.error("[security] register gate error:", e.message);
    }
    res.on("finish", () => {
      if (res.statusCode === 201) pool.query("update users set email_verified=false where email=$1", [email]).catch(() => {
      });
    });
    next();
  });
  post.post("/api/auth/google", (req, res, next) => {
    const orig = res.json.bind(res);
    res.json = (body) => {
      const u = body && body.user;
      if (res.statusCode < 400 && u && u.id && u.email) {
        (async () => {
          try {
            const r = await pool.query("select email_verified from users where id=$1", [u.id]);
            if (r.rows[0] && r.rows[0].email_verified === false) {
              const h = await bcrypt2.hash(crypto3.randomBytes(32).toString("hex"), 12);
              await pool.query("update users set password_hash=$1,email_verified=true,tokens_valid_after=now()-interval '2 seconds' where id=$2", [h, u.id]);
              userCache.delete(u.id);
              logEvent("google_claimed_unverified_account", u.email, req.ip);
            }
          } catch (e) {
            console.error("[security] google hook error:", e.message);
          }
        })().finally(() => orig(body));
        return res;
      }
      return orig(body);
    };
    next();
  });
  post.post("/api/auth/reset-password", (req, res, next) => {
    res.on("finish", () => {
      if (res.statusCode !== 200) return;
      const raw = String(req.body?.token || "");
      if (!/^[a-f0-9]{64}$/i.test(raw)) return;
      const h = crypto3.createHash("sha256").update(raw).digest("hex");
      pool.query("update users set tokens_valid_after=now(),email_verified=true where id=(select user_id from password_resets where token_hash=$1) returning id", [h]).then((r) => {
        if (r.rows[0]) userCache.delete(r.rows[0].id);
      }).catch((e) => console.error("[security] reset hook error:", e.message));
    });
    next();
  });
  post.post("/api/auth/team-invite/accept", (req, res, next) => {
    res.on("finish", () => {
      if (res.statusCode !== 200) return;
      const email = String(req.body?.email || "").trim().toLowerCase();
      pool.query("update users set tokens_valid_after=now(),email_verified=true where lower(email)=$1 returning id", [email]).then((r) => {
        if (r.rows[0]) userCache.delete(r.rows[0].id);
      }).catch((e) => console.error("[security] invite hook error:", e.message));
    });
    next();
  });
  post.post("/api/auth/forgot-password", forgotLimiter, (req, res, next) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!email) return next();
    const now = Date.now();
    let s = forgotByEmail.get(email);
    if (!s || now - s.first > 36e5) {
      s = { n: 0, first: now };
      forgotByEmail.set(email, s);
    }
    if (++s.n > 3) return res.json(GENERIC_FORGOT);
    next();
  });
  post.post("/api/auth/logout-all", async (req, res) => {
    if (!req.secUser) return res.status(401).json({ error: "Unauthorized" });
    await pool.query("update users set tokens_valid_after=now() where id=$1", [req.secUser.id]);
    userCache.delete(req.secUser.id);
    res.json({ message: "Signed out from all devices." });
  });
  post.patch("/api/admin/users/:id/ban", (req, res, next) => {
    res.on("finish", () => userCache.delete(Number(req.params.id)));
    next();
  });
  post.post("/api/anime/:slug/comments", commentLimiter);
  post.post("/api/reports/video", reportLimiter);
  post.put("/api/progress/:episodeId", (req, res, next) => {
    const id = Number(req.params.episodeId);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.status(400).json({ error: "Invalid episode" });
    const s = Math.floor(Number(req.body?.seconds));
    req.body = { ...req.body || {}, seconds: Number.isFinite(s) ? Math.min(Math.max(s, 0), 172800) : 0 };
    next();
  });
  post.all("/api/watchlist/:animeId", (req, res, next) => {
    const id = Number(req.params.animeId);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.status(400).json({ error: "Invalid anime" });
    next();
  });
  post.use("/api/admin", (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    return adminWriteLimiter(req, res, next);
  });
  post.use((req, res, next) => {
    if (!["POST", "PUT", "PATCH"].includes(req.method)) return next();
    if (!/^\/api\/(admin\/(anime|episodes|studios|branding)|reports\/video)/.test(req.originalUrl)) return next();
    const bad = scanUrls(req.body);
    if (bad) {
      logEvent("unsafe_url_blocked", req.secUser?.email || "", req.ip, bad);
      return res.status(400).json({ error: 'Unsafe or invalid URL in field "' + bad + '".' });
    }
    next();
  });
  post.use("/api/admin", async (req, res, next) => {
    if (req.method !== "DELETE" || !req.secUser) return next();
    const staff = await staffOf(req.secUser.email);
    if (staff && staff.status === "active" && staff.role !== "owner" && staff.permissions?.canDelete !== true) {
      logEvent("admin_delete_blocked", req.secUser.email, req.ip, req.originalUrl);
      return res.status(403).json({ error: "Only the owner can delete. Ask the owner." });
    }
    next();
  });
  async function ownerOrAdmin(req, res, next) {
    if (!req.secUser) return res.status(401).json({ error: "Unauthorized" });
    const st = await staffOf(req.secUser.email);
    if (!st || st.status !== "active" || !["owner", "admin"].includes(st.role)) return res.status(403).json({ error: "Staff access required" });
    next();
  }
  const sendCsv = (res, name, header, rows) => res.type("text/csv").set("Content-Disposition", 'attachment; filename="' + name + '"').send([header, ...rows.map((r) => r.map(csvCell).join(","))].join("\n"));
  post.get("/api/admin/users.csv", ownerOrAdmin, async (req, res) => {
    const { rows } = await pool.query("select id,display_name,email,role,created_at from users where role='user' order by created_at desc");
    sendCsv(res, "users.csv", "id,display_name,email,role,created_at", rows.map((r) => [r.id, r.display_name, r.email, r.role, r.created_at.toISOString()]));
  });
  post.get("/api/admin/anime.csv", ownerOrAdmin, async (req, res) => {
    const { rows } = await pool.query("select id,title,slug,type,year,status,is_published,poster_url,created_at from anime order by id");
    sendCsv(
      res,
      "anime.csv",
      "id,title,slug,type,year,status,is_published,poster_url,created_at",
      rows.map((r) => [r.id, r.title, r.slug, r.type, r.year, r.status, r.is_published, String(r.poster_url || "").startsWith("data:") ? "[embedded image]" : r.poster_url, r.created_at.toISOString()])
    );
  });
  mountAt(app2, pre, (s) => {
    const i = s.findIndex((l) => l.name === "expressInit");
    return i < 0 ? 0 : i + 1;
  });
  mountAt(app2, post, (s) => s.findIndex((l) => l.route));
  console.log("[security] hardening layer active");
}

// src/engagement.js
init_db();
import jwt4 from "jsonwebtoken";
var OWNER_EMAIL3 = "primordialdubbers@gmail.com";
function registerEngagement(app2) {
  const ready = pool.query(`
    SELECT pg_advisory_xact_lock(2147483000, 42);
    ALTER TABLE comments ADD COLUMN IF NOT EXISTS episode_id INT REFERENCES episodes(id) ON DELETE CASCADE;
    CREATE INDEX IF NOT EXISTS comments_anime_episode_idx ON comments(anime_id, episode_id);
    CREATE TABLE IF NOT EXISTS reviews(
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      anime_id INT NOT NULL REFERENCES anime(id) ON DELETE CASCADE,
      rating INT NOT NULL CHECK(rating BETWEEN 1 AND 5),
      content TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(user_id, anime_id)
    );
    CREATE INDEX IF NOT EXISTS reviews_anime_idx ON reviews(anime_id);
  `);
  ready.catch((e) => console.error("Engagement migration failed:", e.message));
  const wrap = (fn) => async (req, res) => {
    try {
      await ready;
      await fn(req, res);
    } catch (e) {
      console.error("Engagement route error:", e.message);
      if (!res.headersSent) res.status(500).json({ error: "Internal server error" });
    }
  };
  async function user(req, res, next) {
    let payload;
    try {
      payload = jwt4.verify((req.headers.authorization || "").replace(/^Bearer /, ""), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: "Please sign in first." });
    }
    try {
      const u = (await pool.query("select id,email,role,is_banned from users where id=$1", [payload.id])).rows[0];
      if (!u) return res.status(401).json({ error: "Please sign in first." });
      if (u.role === "user" && u.is_banned) return res.status(403).json({ error: "This account has been suspended" });
      req.uid = u.id;
      req.uemail = String(u.email || "").toLowerCase();
      return next();
    } catch (e) {
      console.error("Engagement auth error:", e.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  }
  async function staff(req, res, next) {
    return user(req, res, async () => {
      try {
        let ok = req.uemail === OWNER_EMAIL3;
        if (!ok) {
          const t = (await pool.query("select role,status from admin_team where email=$1", [req.uemail])).rows[0];
          ok = !!(t && t.status === "active" && ["admin", "editor"].includes(t.role));
        }
        if (!ok) return res.status(403).json({ error: "Staff access required" });
        return next();
      } catch (e) {
        return res.status(500).json({ error: "Internal server error" });
      }
    });
  }
  const intOrNull = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  app2.get("/api/engage/comments", wrap(async (req, res) => {
    const animeId = intOrNull(req.query.animeId);
    const episodeId = intOrNull(req.query.episodeId);
    if (!animeId) return res.status(400).json({ error: "animeId is required" });
    const { rows } = await pool.query(
      `select c.id,c.content,c.created_at,u.display_name
         from comments c join users u on u.id=c.user_id
        where c.anime_id=$1 and c.status='approved'
          and (($2::int is null and c.episode_id is null) or c.episode_id=$2::int)
        order by c.created_at desc limit 100`,
      [animeId, episodeId]
    );
    res.set("Cache-Control", "no-store");
    res.json(rows);
  }));
  app2.post("/api/engage/comments", user, wrap(async (req, res) => {
    const animeId = intOrNull(req.body?.animeId);
    const episodeId = intOrNull(req.body?.episodeId);
    const content = String(req.body?.content || "").trim();
    if (!animeId) return res.status(400).json({ error: "animeId is required" });
    if (!content || content.length > 2e3) return res.status(400).json({ error: "Comment must be 1-2000 characters" });
    const a = await pool.query("select id from anime where id=$1", [animeId]);
    if (!a.rowCount) return res.status(404).json({ error: "Anime not found" });
    if (episodeId) {
      const e = await pool.query("select id from episodes where id=$1 and anime_id=$2", [episodeId, animeId]);
      if (!e.rowCount) return res.status(404).json({ error: "Episode not found" });
    }
    const recent = await pool.query(
      "select count(*)::int n from comments where user_id=$1 and created_at > now() - interval '10 minutes'",
      [req.uid]
    );
    if (recent.rows[0].n >= 5) return res.status(429).json({ error: "Too many comments. Please wait a few minutes." });
    const { rows } = await pool.query(
      "insert into comments(user_id,anime_id,episode_id,content,status) values($1,$2,$3,$4,'pending') returning id,content,status,created_at",
      [req.uid, animeId, episodeId, content]
    );
    res.status(201).json({ ...rows[0], message: "Your comment is awaiting admin approval." });
  }));
  app2.get("/api/engage/reviews", wrap(async (req, res) => {
    const animeId = intOrNull(req.query.animeId);
    if (!animeId) return res.status(400).json({ error: "animeId is required" });
    const sum = (await pool.query("select count(*)::int count, coalesce(round(avg(rating)::numeric,1),0)::float avg from reviews where anime_id=$1", [animeId])).rows[0];
    const { rows } = await pool.query(
      `select r.id,r.rating,r.content,r.created_at,r.updated_at,r.user_id,u.display_name
         from reviews r join users u on u.id=r.user_id
        where r.anime_id=$1 order by r.updated_at desc limit 100`,
      [animeId]
    );
    res.set("Cache-Control", "no-store");
    res.json({ count: sum.count, average: sum.avg, items: rows });
  }));
  app2.post("/api/engage/reviews", user, wrap(async (req, res) => {
    const animeId = intOrNull(req.body?.animeId);
    const rating = Number(req.body?.rating);
    const content = String(req.body?.content || "").trim();
    if (!animeId) return res.status(400).json({ error: "animeId is required" });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "Rating must be 1 to 5 stars" });
    if (content.length > 2e3) return res.status(400).json({ error: "Review must be 2000 characters or less" });
    const a = await pool.query("select id from anime where id=$1", [animeId]);
    if (!a.rowCount) return res.status(404).json({ error: "Anime not found" });
    const { rows } = await pool.query(
      `insert into reviews(user_id,anime_id,rating,content) values($1,$2,$3,$4)
       on conflict(user_id,anime_id) do update set rating=excluded.rating,content=excluded.content,updated_at=now()
       returning id,rating,content,created_at,updated_at`,
      [req.uid, animeId, rating, content]
    );
    res.status(201).json({ ...rows[0], message: "Thanks! Your review is published." });
  }));
  app2.delete("/api/engage/reviews/:id", staff, wrap(async (req, res) => {
    const id = intOrNull(req.params.id);
    if (!id) return res.status(400).json({ error: "Invalid review id" });
    const r = await pool.query("delete from reviews where id=$1", [id]);
    if (!r.rowCount) return res.status(404).json({ error: "Review not found" });
    res.sendStatus(204);
  }));
}

// src/adult.js
init_db();
function registerAdult(app2) {
  const ready = pool.query("SELECT pg_advisory_xact_lock(2147483000, 42); ALTER TABLE anime ADD COLUMN IF NOT EXISTS is_adult BOOLEAN NOT NULL DEFAULT false");
  ready.catch((e) => console.error("18+ migration failed:", e.message));
  const wantsAdult = (req) => ["1", "true"].includes(String(req.query?.adult || "").toLowerCase());
  const truthy = (v) => v === true || v === 1 || v === "1" || String(v).toLowerCase() === "true";
  async function adultLayer(req, res, next) {
    try {
      const path2 = req.path;
      const publicList = path2 === "/api/anime";
      const publicDetail = /^\/api\/anime\/[^/]+$/.test(path2);
      const studioPage = /^\/api\/studios\/[^/]+$/.test(path2);
      if (req.method === "GET" && (publicList || publicDetail || studioPage) && !wantsAdult(req)) {
        await ready.catch(() => {
        });
        const orig = res.json.bind(res);
        res.json = (body) => {
          if (Array.isArray(body)) {
            body = body.filter((r) => !(r && r.is_adult === true));
          } else if (body && Array.isArray(body.anime)) {
            body = { ...body, anime: body.anime.filter((r) => !(r && r.is_adult === true)) };
          } else if (body && body.is_adult === true) {
            res.status(404);
            body = { error: "Not found" };
          }
          return orig(body);
        };
        return next();
      }
      if ((req.method === "POST" || req.method === "PUT") && /^\/api\/admin\/anime(\/\d+)?$/.test(path2)) {
        const orig = res.json.bind(res);
        res.json = (body) => {
          const b = req.body;
          if (res.statusCode < 400 && body && body.id != null && b && Object.prototype.hasOwnProperty.call(b, "isAdult")) {
            const flag = truthy(b.isAdult);
            pool.query("update anime set is_adult=$1 where id=$2 returning is_adult", [flag, body.id]).then((r) => orig({ ...body, is_adult: r.rows[0] ? r.rows[0].is_adult : flag })).catch((e) => {
              console.error("18+ flag save failed:", e.message);
              orig(body);
            });
            return res;
          }
          return orig(body);
        };
      }
    } catch (e) {
      console.error("18+ layer error:", e.message);
    }
    return next();
  }
  app2.use(adultLayer);
  const router = app2.router || app2._router;
  if (router && Array.isArray(router.stack)) router.stack.unshift(router.stack.pop());
}

// src/manga.js
init_db();
import jwt5 from "jsonwebtoken";
var OWNER_EMAIL4 = "primordialdubbers@gmail.com";
var MAX_FILE_CHARS = 6 * 1024 * 1024;
var slugify2 = (v) => String(v || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "manga";
function registerManga(app2) {
  const ready = pool.query(`
    SELECT pg_advisory_xact_lock(2147483000, 42);
    CREATE TABLE IF NOT EXISTS manga_titles(
      id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, description TEXT NOT NULL DEFAULT '',
      cover_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'ongoing', is_premium BOOLEAN NOT NULL DEFAULT false,
      reading_mode TEXT NOT NULL DEFAULT 'vertical' CHECK(reading_mode IN ('vertical','page')),
      is_published BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS manga_chapters(
      id BIGSERIAL PRIMARY KEY, manga_id BIGINT NOT NULL REFERENCES manga_titles(id) ON DELETE CASCADE,
      chapter_number NUMERIC(8,2) NOT NULL DEFAULT 1, title TEXT NOT NULL DEFAULT '', source_type TEXT NOT NULL DEFAULT 'images' CHECK(source_type IN ('images','pdf')),
      pdf_data TEXT NOT NULL DEFAULT '', is_premium BOOLEAN NOT NULL DEFAULT false, is_published BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(manga_id,chapter_number)
    );
    CREATE TABLE IF NOT EXISTS manga_pages(
      id BIGSERIAL PRIMARY KEY, chapter_id BIGINT NOT NULL REFERENCES manga_chapters(id) ON DELETE CASCADE,
      page_number INT NOT NULL, image_data TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(chapter_id,page_number)
    );
    CREATE INDEX IF NOT EXISTS manga_titles_public_idx ON manga_titles(is_published,updated_at DESC);
    CREATE INDEX IF NOT EXISTS manga_chapters_idx ON manga_chapters(manga_id,is_published,chapter_number);
    CREATE INDEX IF NOT EXISTS manga_pages_idx ON manga_pages(chapter_id,page_number);
  `).catch((e) => {
    console.error("[manga] schema init failed:", e.message);
    throw e;
  });
  async function userFrom(req) {
    const token2 = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!token2 || !process.env.JWT_SECRET) return null;
    try {
      const p = jwt5.verify(token2, process.env.JWT_SECRET);
      const u = (await pool.query("SELECT id,email,role,is_banned FROM users WHERE id=$1", [p.id])).rows[0];
      if (!u || u.is_banned) return null;
      return u;
    } catch {
      return null;
    }
  }
  async function staff(req) {
    const u = await userFrom(req);
    if (!u) return false;
    const email = String(u.email || "").toLowerCase();
    if (email === OWNER_EMAIL4 || u.role === "admin") return true;
    const row = (await pool.query("SELECT role,status FROM admin_team WHERE email=$1", [email])).rows[0];
    return !!row && row.status === "active" && ["admin", "editor"].includes(row.role);
  }
  const wrap = (fn) => async (req, res) => {
    try {
      await ready;
      await fn(req, res);
    } catch (e) {
      console.error("[manga] route error:", e.message);
      if (!res.headersSent) res.status(500).json({ error: "Manga service temporarily unavailable" });
    }
  };
  const cleanFile = (value, types) => {
    const s = String(value || "");
    if (!s || s.length > MAX_FILE_CHARS || !types.some((t) => s.startsWith(t))) return null;
    return s;
  };
  app2.get("/api/manga", wrap(async (req, res) => {
    const { rows } = await pool.query(`SELECT m.id,m.title,m.slug,m.description,m.cover_url,m.status,m.is_premium,m.reading_mode,m.updated_at,
      (SELECT count(*)::int FROM manga_chapters c WHERE c.manga_id=m.id AND c.is_published=true) chapter_count
      FROM manga_titles m WHERE m.is_published=true ORDER BY m.updated_at DESC`);
    res.json(rows);
  }));
  app2.get("/api/manga/:slug", wrap(async (req, res) => {
    const manga = (await pool.query("SELECT id,title,slug,description,cover_url,status,is_premium,reading_mode FROM manga_titles WHERE slug=$1 AND is_published=true", [req.params.slug])).rows[0];
    if (!manga) return res.status(404).json({ error: "Manga not found" });
    const { rows: chapters } = await pool.query("SELECT id,chapter_number,title,source_type,is_premium FROM manga_chapters WHERE manga_id=$1 AND is_published=true ORDER BY chapter_number", [manga.id]);
    res.json({ ...manga, chapters });
  }));
  app2.get("/api/manga/chapters/:id", wrap(async (req, res) => {
    const chapter = (await pool.query(`SELECT c.id,c.manga_id,c.chapter_number,c.title,c.source_type,c.pdf_data,c.is_premium,m.title manga_title,m.slug,m.reading_mode,m.is_premium manga_premium
      FROM manga_chapters c JOIN manga_titles m ON m.id=c.manga_id WHERE c.id=$1 AND c.is_published=true AND m.is_published=true`, [req.params.id])).rows[0];
    if (!chapter) return res.status(404).json({ error: "Chapter not found" });
    const user = await userFrom(req);
    const premium = chapter.is_premium || chapter.manga_premium;
    const allowed = user && (String(user.email).toLowerCase() === OWNER_EMAIL4 || user.role === "admin" || user.role === "premium");
    if (premium && !allowed) return res.status(403).json({ error: "Premium chapter", premium: true, message: "This chapter is premium. Sign in with an account that has premium access." });
    delete chapter.manga_premium;
    if (chapter.source_type === "images") {
      const { rows } = await pool.query("SELECT id,page_number,image_data FROM manga_pages WHERE chapter_id=$1 ORDER BY page_number", [chapter.id]);
      chapter.pages = rows;
    } else chapter.pages = void 0;
    res.json(chapter);
  }));
  app2.get("/api/admin/manga", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const { rows } = await pool.query(`SELECT m.*,(SELECT count(*)::int FROM manga_chapters c WHERE c.manga_id=m.id) chapter_count FROM manga_titles m ORDER BY m.updated_at DESC`);
    res.json(rows);
  }));
  app2.post("/api/admin/manga", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const title = String(req.body?.title || "").trim();
    if (!title || title.length > 180) return res.status(400).json({ error: "Title is required (max 180 characters)" });
    const description = String(req.body?.description || "").slice(0, 8e3);
    const cover = String(req.body?.coverUrl || "").trim();
    if (cover.length > MAX_FILE_CHARS || cover && !/^(https?:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(cover)) return res.status(400).json({ error: "Cover must be an image URL or PNG/JPG/WebP image" });
    const slugBase = slugify2(req.body?.slug || title);
    let slug = slugBase, n = 2;
    while ((await pool.query("SELECT 1 FROM manga_titles WHERE slug=$1", [slug])).rowCount) slug = slugBase + "-" + n++;
    const mode = req.body?.readingMode === "page" ? "page" : "vertical";
    const { rows } = await pool.query(
      "INSERT INTO manga_titles(title,slug,description,cover_url,status,is_premium,reading_mode,is_published) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [title, slug, description, cover, String(req.body?.status || "ongoing").slice(0, 30), !!req.body?.isPremium, mode, !!req.body?.isPublished]
    );
    res.status(201).json(rows[0]);
  }));
  app2.put("/api/admin/manga/:id", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid manga id" });
    const old = (await pool.query("SELECT * FROM manga_titles WHERE id=$1", [id])).rows[0];
    if (!old) return res.status(404).json({ error: "Manga not found" });
    const title = String(req.body?.title ?? old.title).trim();
    if (!title || title.length > 180) return res.status(400).json({ error: "Invalid title" });
    const cover = String(req.body?.coverUrl ?? old.cover_url);
    if (cover.length > MAX_FILE_CHARS || cover && !/^(https?:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(cover)) return res.status(400).json({ error: "Invalid cover image" });
    const { rows } = await pool.query(
      "UPDATE manga_titles SET title=$1,description=$2,cover_url=$3,status=$4,is_premium=$5,reading_mode=$6,is_published=$7,updated_at=now() WHERE id=$8 RETURNING *",
      [title, String(req.body?.description ?? old.description).slice(0, 8e3), cover, String(req.body?.status ?? old.status).slice(0, 30), req.body?.isPremium === void 0 ? old.is_premium : !!req.body.isPremium, req.body?.readingMode === "page" ? "page" : req.body?.readingMode === "vertical" ? "vertical" : old.reading_mode, req.body?.isPublished === void 0 ? old.is_published : !!req.body.isPublished, id]
    );
    res.json(rows[0]);
  }));
  app2.post("/api/admin/manga/:id/chapters", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const mangaId = Number(req.params.id);
    if (!Number.isSafeInteger(mangaId) || mangaId < 1) return res.status(400).json({ error: "Invalid manga id" });
    if (!(await pool.query("SELECT 1 FROM manga_titles WHERE id=$1", [mangaId])).rowCount) return res.status(404).json({ error: "Manga not found" });
    const num = Number(req.body?.chapterNumber);
    if (!Number.isFinite(num) || num < 0 || num > 999999) return res.status(400).json({ error: "Enter a valid chapter number" });
    const type = req.body?.sourceType === "pdf" ? "pdf" : "images";
    let pdf = "";
    const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
    if (type === "pdf") {
      pdf = cleanFile(req.body?.pdfData, ["data:application/pdf;base64,"]);
      if (!pdf) return res.status(400).json({ error: "PDF must be a valid PDF data URL under 4.5 MB" });
    } else {
      if (!pages.length || pages.length > 40) return res.status(400).json({ error: "Add between 1 and 40 page images per chapter" });
      for (const p of pages) if (!cleanFile(p?.data, ["data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"])) return res.status(400).json({ error: "Each page must be JPG, PNG or WebP and under the upload limit" });
      if (pages.reduce((s, p) => s + p.data.length, 0) > 6 * 1024 * 1024) return res.status(400).json({ error: "Total page images must be under 6 MB per request. Upload pages in smaller groups." });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "INSERT INTO manga_chapters(manga_id,chapter_number,title,source_type,pdf_data,is_premium,is_published) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
        [mangaId, num, String(req.body?.title || "").slice(0, 180), type, pdf, !!req.body?.isPremium, !!req.body?.isPublished]
      );
      if (type === "images") for (let i = 0; i < pages.length; i++) await client.query("INSERT INTO manga_pages(chapter_id,page_number,image_data) VALUES($1,$2,$3)", [rows[0].id, Number(pages[i].pageNumber) || i + 1, pages[i].data]);
      await client.query("COMMIT");
      res.status(201).json({ chapter: rows[0], pages: pages.length });
    } catch (e) {
      await client.query("ROLLBACK");
      if (e.code === "23505") return res.status(409).json({ error: "That chapter number already exists for this manga" });
      throw e;
    } finally {
      client.release();
    }
  }));
  app2.patch("/api/admin/manga/chapters/:id/publish", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const id = Number(req.params.id);
    const published = !!req.body?.isPublished;
    const r = await pool.query("UPDATE manga_chapters SET is_published=$1 WHERE id=$2 RETURNING id,is_published", [published, id]);
    if (!r.rowCount) return res.status(404).json({ error: "Chapter not found" });
    res.json(r.rows[0]);
  }));
  app2.delete("/api/admin/manga/chapters/:id", wrap(async (req, res) => {
    if (!await staff(req)) return res.status(403).json({ error: "Staff access required" });
    const r = await pool.query("DELETE FROM manga_chapters WHERE id=$1 RETURNING id", [Number(req.params.id)]);
    if (!r.rowCount) return res.status(404).json({ error: "Chapter not found" });
    res.json({ ok: true });
  }));
}

// src/downloads.js
init_db();
function registerDownloads(app2) {
  const ready = pool.query("SELECT pg_advisory_xact_lock(2147483000, 42); ALTER TABLE anime ADD COLUMN IF NOT EXISTS allow_download BOOLEAN NOT NULL DEFAULT false");
  ready.catch((e) => console.error("Download flag migration failed:", e.message));
  const truthy = (v) => v === true || v === 1 || v === "1" || String(v).toLowerCase() === "true";
  let cache = null;
  let cachedAt = 0;
  async function flags() {
    if (cache && Date.now() - cachedAt < 5e3) return cache;
    await ready;
    const r = await pool.query("select id, allow_download from anime");
    cache = new Map(r.rows.map((x) => [Number(x.id), x.allow_download === true]));
    cachedAt = Date.now();
    return cache;
  }
  const withFlag = (row, m) => row && row.id != null ? { ...row, allow_download: m.get(Number(row.id)) === true } : row;
  async function downloadLayer(req, res, next) {
    try {
      const path2 = req.path;
      const isRead = req.method === "GET" && (path2 === "/api/anime" || path2 === "/api/admin/anime" || /^\/api\/anime\/[^/]+$/.test(path2));
      if (isRead) {
        const orig = res.json.bind(res);
        res.json = (body) => {
          if (res.statusCode >= 400 || !body || typeof body !== "object") return orig(body);
          flags().then((m) => {
            let out;
            if (Array.isArray(body)) out = body.map((r) => withFlag(r, m));
            else if (Array.isArray(body.anime)) out = { ...body, anime: body.anime.map((r) => withFlag(r, m)) };
            else out = withFlag(body, m);
            orig(out);
          }).catch(() => orig(body));
          return res;
        };
        return next();
      }
      if ((req.method === "POST" || req.method === "PUT") && /^\/api\/admin\/anime(\/\d+)?$/.test(path2)) {
        const orig = res.json.bind(res);
        res.json = (body) => {
          const b = req.body;
          if (res.statusCode < 400 && body && body.id != null && b && Object.prototype.hasOwnProperty.call(b, "allowDownload")) {
            const flag = truthy(b.allowDownload);
            ready.then(() => pool.query("update anime set allow_download=$1 where id=$2 returning allow_download", [flag, body.id])).then((r) => {
              cache = null;
              orig({ ...body, allow_download: r.rows[0] ? r.rows[0].allow_download : flag });
            }).catch((e) => {
              console.error("Download flag save failed:", e.message);
              orig(body);
            });
            return res;
          }
          return orig(body);
        };
      }
    } catch (e) {
      console.error("Download layer error:", e.message);
    }
    return next();
  }
  app2.use(downloadLayer);
  const router = app2.router || app2._router;
  if (router && Array.isArray(router.stack)) router.stack.unshift(router.stack.pop());
}

// src/account.js
init_db();
import jwt6 from "jsonwebtoken";
function registerAccount(app2) {
  app2.get("/api/me/stats", async (req, res) => {
    let payload;
    try {
      const header = String(req.headers.authorization || "");
      if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "Please sign in first." });
      payload = jwt6.verify(header.slice(7), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ error: "Please sign in first." });
    }
    const userId = Number(payload.id);
    if (!Number.isInteger(userId) || userId < 1) return res.status(401).json({ error: "Please sign in first." });
    try {
      const { rows } = await pool.query(`
        SELECT
          (SELECT count(*)::int FROM watchlist WHERE user_id = $1) AS saved_anime,
          (SELECT count(*)::int FROM progress WHERE user_id = $1 AND seconds > 0) AS episodes_started,
          (SELECT coalesce(sum(seconds), 0)::bigint FROM progress WHERE user_id = $1) AS watched_seconds
      `, [userId]);
      res.set("Cache-Control", "no-store");
      res.json(rows[0] || { saved_anime: 0, episodes_started: 0, watched_seconds: 0 });
    } catch (error) {
      console.error("[account] stats query failed:", error.message);
      res.status(500).json({ error: "Could not load account statistics." });
    }
  });
}

// src/start.js
function mountAllFeatures(targetApp) {
  try {
    registerSecurity(targetApp);
  } catch (e) {
    console.error("SECURITY LAYER FAILED TO LOAD; refusing to start:", e.message);
    throw e;
  }
  try {
    registerStudios(targetApp);
  } catch (e) {
    console.error("Studios feature failed to load:", e.message);
  }
  try {
    registerEngagement(targetApp);
  } catch (e) {
    console.error("Engagement feature failed to load:", e.message);
  }
  try {
    registerAdult(targetApp);
  } catch (e) {
    console.error("18+ feature failed to load:", e.message);
  }
  try {
    registerManga(targetApp);
  } catch (e) {
    console.error("Manga feature failed to load:", e.message);
  }
  try {
    registerDownloads(targetApp);
  } catch (e) {
    console.error("Download feature failed to load:", e.message);
  }
  try {
    registerAccount(targetApp);
  } catch (e) {
    console.error("Account feature failed to load:", e.message);
  }
}
var originalListen = express3.application.listen;
express3.application.listen = function patchedListen(...args) {
  express3.application.listen = originalListen;
  try {
    registerSecurity(this);
  } catch (e) {
    console.error("SECURITY LAYER FAILED TO LOAD; refusing to start:", e.message);
    throw e;
  }
  mountAllFeatures(this);
  return originalListen.apply(this, args);
};
if (typeof process !== "undefined" && process.argv && process.argv[1] && process.argv[1].endsWith("start.js")) {
  Promise.resolve().then(() => init_server());
}

// src/lambda.js
var cachedHandler;
var handler = async (event, context) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  if (!cachedHandler) {
    mountAllFeatures(app);
    await init();
    cachedHandler = serverless(app);
  }
  return cachedHandler(event, context);
};
export {
  handler
};
