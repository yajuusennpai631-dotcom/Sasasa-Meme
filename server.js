import express from "express";
import helmet from "helmet";
import multer from "multer";
import Database from "better-sqlite3";
import sharp from "sharp";
import QRCode from "qrcode";
import archiver from "archiver";
import { createWriteStream } from "node:fs";
import { fileTypeFromFile } from "file-type";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || "/data";
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const TEMP_DIR = path.join(DATA_DIR, "tmp");
const DB_PATH = path.join(DATA_DIR, "memes.sqlite");
const ADMIN_DISCORD_ID = process.env.ADMIN_DISCORD_ID || "";
const IP_HASH_SECRET = process.env.IP_HASH_SECRET || "change-this-before-deploying";
const IMAGE_LIMIT = 10 * 1024 * 1024;
const VIDEO_LIMIT = 50 * 1024 * 1024;
const TOTAL_LIMIT = VIDEO_LIMIT;

await mkdir(UPLOAD_DIR, { recursive: true });
await mkdir(TEMP_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS memes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('image', 'video')),
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS poster_identities (
    token_hash TEXT PRIMARY KEY,
    poster_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meme_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_memes_created ON memes(hidden, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_memes_ip_created ON memes(ip_hash, created_at);
  CREATE TABLE IF NOT EXISTS upload_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, ip_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS idx_upload_attempts_ip_created ON upload_attempts(ip_hash, created_at);
  CREATE TABLE IF NOT EXISTS moderation_terms (term TEXT PRIMARY KEY);
`);

const memeColumns = db.prepare("PRAGMA table_info(memes)").all();
if (!memeColumns.some(column => column.name === "collection")) {
  db.exec("ALTER TABLE memes ADD COLUMN collection TEXT NOT NULL DEFAULT 'sasa'");
}
if (!memeColumns.some(column => column.name === "poster_id")) {
  db.exec("ALTER TABLE memes ADD COLUMN poster_id TEXT");
}
if (!memeColumns.some(column => column.name === "delete_token_hash")) {
  db.exec("ALTER TABLE memes ADD COLUMN delete_token_hash TEXT");
}
if (!memeColumns.some(column => column.name === "sha256")) {
  db.exec("ALTER TABLE memes ADD COLUMN sha256 TEXT");
}
if (!memeColumns.some(column => column.name === "category")) db.exec("ALTER TABLE memes ADD COLUMN category TEXT NOT NULL DEFAULT 'その他'");
if (!memeColumns.some(column => column.name === "tags")) db.exec("ALTER TABLE memes ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
if (!memeColumns.some(column => column.name === "review_required")) db.exec("ALTER TABLE memes ADD COLUMN review_required INTEGER NOT NULL DEFAULT 0");

if (!memeColumns.some(column => column.name === "album")) db.exec("ALTER TABLE memes ADD COLUMN album TEXT NOT NULL DEFAULT ''");
if (!memeColumns.some(column => column.name === "updated_at")) db.exec("ALTER TABLE memes ADD COLUMN updated_at TEXT");
db.exec(`
  CREATE TABLE IF NOT EXISTS reactions (
    meme_id TEXT NOT NULL,
    reaction TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (meme_id, reaction, ip_hash)
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    meme_id TEXT,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS banned_posters (
    poster_id TEXT PRIMARY KEY,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS meme_edits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meme_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    tags TEXT NOT NULL,
    album TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_memes_sha256_collection ON memes(sha256, collection)");
db.exec("CREATE TABLE IF NOT EXISTS discord_accounts (discord_id TEXT PRIMARY KEY, username TEXT NOT NULL, avatar TEXT, poster_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE TABLE IF NOT EXISTS discord_sessions (token_hash TEXT PRIMARY KEY, discord_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE TABLE IF NOT EXISTS discord_oauth_states (state_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);");
const extendedColumns = db.prepare("PRAGMA table_info(memes)").all();
if (!extendedColumns.some(column => column.name === "deleted_at")) db.exec("ALTER TABLE memes ADD COLUMN deleted_at TEXT");
if (!extendedColumns.some(column => column.name === "image_hash")) db.exec("ALTER TABLE memes ADD COLUMN image_hash TEXT");
db.exec(`
  CREATE TABLE IF NOT EXISTS meme_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meme_id TEXT NOT NULL,
    discord_id TEXT NOT NULL,
    parent_id INTEGER,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_meme_comments_meme ON meme_comments(meme_id, created_at);
  CREATE TABLE IF NOT EXISTS tag_follows (
    discord_id TEXT NOT NULL,
    collection TEXT NOT NULL,
    tag TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(discord_id, collection, tag)
  );
  CREATE TABLE IF NOT EXISTS user_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_id TEXT NOT NULL,
    actor_id TEXT,
    type TEXT NOT NULL,
    meme_id TEXT,
    comment_id INTEGER,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient ON user_notifications(recipient_id, read_at, created_at DESC);
  CREATE TABLE IF NOT EXISTS user_collections (
    id TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL,
    collection TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'private',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS user_collection_items (
    collection_id TEXT NOT NULL,
    meme_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(collection_id, meme_id)
  );
  CREATE TABLE IF NOT EXISTS meme_views (
    meme_id TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    viewed_on TEXT NOT NULL,
    PRIMARY KEY(meme_id, ip_hash, viewed_on)
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_memes_image_hash ON memes(collection, image_hash)");
db.exec("CREATE TABLE IF NOT EXISTS poster_badges (poster_id TEXT NOT NULL, badge_key TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'auto', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (poster_id, badge_key))");
const POSTER_BADGES = [
  { key: "first_post", name: "はじめての投稿", description: "初めて投稿したユーザー", icon: "🌱", threshold: 1 },
  { key: "posts_10", name: "投稿者", description: "投稿数10件を達成", icon: "📚", threshold: 10 },
  { key: "posts_50", name: "常連投稿者", description: "投稿数50件を達成", icon: "⭐", threshold: 50 },
  { key: "posts_100", name: "ベテラン投稿者", description: "投稿数100件を達成", icon: "👑", threshold: 100 },
  { key: "popular_creator", name: "人気クリエイター", description: "公開投稿へのリアクションが合計25件に到達", icon: "💎", threshold: 25 },
  { key: "official", name: "運営公認", description: "管理人が認定した投稿者", icon: "🛡️", threshold: null }
];
function updatePosterBadges(posterId) {
  const stats = db.prepare("SELECT COUNT(*) AS posts FROM memes WHERE poster_id = ? AND hidden = 0 AND deleted_at IS NULL").get(posterId);
  const reactions = db.prepare("SELECT COUNT(*) AS total FROM reactions r JOIN memes m ON m.id = r.meme_id WHERE m.poster_id = ? AND m.hidden = 0 AND m.deleted_at IS NULL").get(posterId);
  const earned = [];
  if (stats.posts >= 1) earned.push("first_post");
  if (stats.posts >= 10) earned.push("posts_10");
  if (stats.posts >= 50) earned.push("posts_50");
  if (stats.posts >= 100) earned.push("posts_100");
  if (reactions.total >= 25) earned.push("popular_creator");
  const insert = db.prepare("INSERT OR IGNORE INTO poster_badges (poster_id, badge_key, source) VALUES (?, ?, 'auto')");
  for (const key of earned) insert.run(posterId, key);
  return db.prepare("SELECT badge_key, source, created_at FROM poster_badges WHERE poster_id = ? ORDER BY created_at").all(posterId)
    .map(row => ({ ...POSTER_BADGES.find(badge => badge.key === row.badge_key), source: row.source, created_at: row.created_at }))
    .filter(badge => badge.key);
}


app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "same-site" },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https://raw.githubusercontent.com"],
      mediaSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({ limit: "16kb" }));
app.use(express.static("public", { extensions: ["html"] }));
app.use("/uploads", express.static(UPLOAD_DIR, {
  dotfiles: "deny",
  index: false,
  maxAge: "1d",
  setHeaders(res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", "inline");
  }
}));

function getIpHash(req) {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  return createHash("sha256").update(IP_HASH_SECRET).update(ip).digest("hex");
}

function getCookie(req, name) {
  return (req.headers.cookie || "").split(";").map(value => value.trim()).find(value => value.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function setAuthCookie(res, name, value, maxAge) {
  res.append("Set-Cookie", name + "=" + value + "; Path=/; Max-Age=" + maxAge + "; HttpOnly; SameSite=Lax; Secure");
}
function clearAuthCookie(res, name) {
  res.append("Set-Cookie", name + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure");
}
function getAuthenticatedAccount(req) {
  const token = getCookie(req, "sasa_session");
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return db.prepare("SELECT a.discord_id, a.username, a.avatar, a.poster_id FROM discord_sessions s JOIN discord_accounts a ON a.discord_id = s.discord_id WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP")
    .get(createHash("sha256").update(token).digest("hex")) || null;
}
function getPosterIdentity(req, res) {
  const account = getAuthenticatedAccount(req);
  if (account) return account.poster_id;
  const stored = getCookie(req, "sasa_poster");
  const token = /^[a-f0-9]{64}$/.test(stored) ? stored : randomBytes(32).toString("hex");
  if (token !== stored) {
    const secure = req.secure ? "; Secure" : "";
    res.append("Set-Cookie", "sasa_poster=" + token + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" + secure);
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  let identity = db.prepare("SELECT poster_id FROM poster_identities WHERE token_hash = ?").get(tokenHash);
  if (!identity) {
    const posterId = "MK-" + randomBytes(8).toString("hex").toUpperCase();
    db.prepare("INSERT INTO poster_identities (token_hash, poster_id) VALUES (?, ?)").run(tokenHash, posterId);
    identity = { poster_id: posterId };
  }
  return identity.poster_id;
}

function sameToken(a, b) {
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

app.get("/auth/discord", (req, res) => {
  const clientId = process.env.DISCORD_CLIENT_ID, redirectUri = process.env.DISCORD_REDIRECT_URI;
  if (!clientId || !process.env.DISCORD_CLIENT_SECRET || !redirectUri) return res.status(503).send("Discord認証の設定が完了していません。");
  const state = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM discord_oauth_states WHERE created_at < datetime('now', '-10 minutes')").run();
  db.prepare("INSERT INTO discord_oauth_states (state_hash) VALUES (?)").run(createHash("sha256").update(state).digest("hex"));
  setAuthCookie(res, "sasa_oauth_state", state, 600);
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify");
  url.searchParams.set("state", state);
  url.searchParams.set("redirect_uri", redirectUri);
  res.redirect(url.href);
});
app.get("/auth/discord/callback", async (req, res) => {
  const state = String(req.query.state || ""), storedState = getCookie(req, "sasa_oauth_state");
  clearAuthCookie(res, "sasa_oauth_state");
  if (req.query.iss !== "https://discord.com" || !state || !storedState || !sameToken(state, storedState)) return res.status(400).send("Discord認証の検証に失敗しました。最初からやり直してください。");
  const stateHash = createHash("sha256").update(state).digest("hex");
  const validState = db.prepare("SELECT state_hash FROM discord_oauth_states WHERE state_hash = ? AND created_at >= datetime('now', '-10 minutes')").get(stateHash);
  db.prepare("DELETE FROM discord_oauth_states WHERE state_hash = ?").run(stateHash);
  if (!validState) return res.status(400).send("認証の有効期限が切れました。最初からやり直してください。");
  if (req.query.error || typeof req.query.code !== "string") return res.redirect("/?auth=cancelled");
  try {
    const clientId = process.env.DISCORD_CLIENT_ID, clientSecret = process.env.DISCORD_CLIENT_SECRET, redirectUri = process.env.DISCORD_REDIRECT_URI;
    if (!clientId || !clientSecret || !redirectUri) throw new Error("OAuth config missing");
    const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code: req.query.code, redirect_uri: redirectUri })
    });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) throw new Error("Token exchange failed");
    const userResponse = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: "Bearer " + tokenData.access_token } });
    const user = await userResponse.json();
    if (!userResponse.ok || !/^[0-9]{17,20}$/.test(user.id || "")) throw new Error("User lookup failed");
    const existing = db.prepare("SELECT poster_id FROM discord_accounts WHERE discord_id = ?").get(user.id);
    const posterId = existing ? existing.poster_id : "MK-" + randomBytes(8).toString("hex").toUpperCase();
    db.prepare("INSERT INTO discord_accounts (discord_id, username, avatar, poster_id) VALUES (?, ?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET username = excluded.username, avatar = excluded.avatar")
      .run(user.id, String(user.global_name || user.username || "Discordユーザー").slice(0, 80), user.avatar || null, posterId);
    const sessionToken = randomBytes(32).toString("hex"), sessionHash = createHash("sha256").update(sessionToken).digest("hex");
    db.prepare("DELETE FROM discord_sessions WHERE expires_at <= CURRENT_TIMESTAMP").run();
    db.prepare("INSERT INTO discord_sessions (token_hash, discord_id, expires_at) VALUES (?, ?, datetime('now', '+30 days'))").run(sessionHash, user.id);
    setAuthCookie(res, "sasa_session", sessionToken, 2592000);
    res.redirect("/");
  } catch {
    res.status(502).send("Discord認証に失敗しました。時間をおいて再度お試しください。");
  }
});
app.get("/api/auth/me", (req, res) => {
  res.set("Cache-Control", "no-store");
  const account = getAuthenticatedAccount(req);
  if (!account) return res.json({ authenticated: false });
  res.json({ authenticated: true, user: { username: account.username, avatar: account.avatar }, posterId: account.poster_id });
});
app.post("/auth/logout", (req, res) => {
  const token = getCookie(req, "sasa_session");
  if (token) db.prepare("DELETE FROM discord_sessions WHERE token_hash = ?").run(createHash("sha256").update(token).digest("hex"));
  clearAuthCookie(res, "sasa_session");
  res.status(204).end();
});

function requireAdmin(req, res, next) {
  const account = getAuthenticatedAccount(req);
  if (!ADMIN_DISCORD_ID || !account || account.discord_id !== ADMIN_DISCORD_ID) {
    return res.status(401).json({ error: "管理者権限がありません。管理者Discordアカウントでログインしてください。" });
  }
  req.adminAccount = account;
  next();
}

app.get("/api/admin/me", requireAdmin, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ authenticated: true, username: req.adminAccount.username, discordId: req.adminAccount.discord_id });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: TEMP_DIR,
    filename: (_req, _file, callback) => callback(null, randomUUID())
  }),
  limits: { fileSize: TOTAL_LIMIT, files: 1, fields: 8, fieldSize: 1000 },
  fileFilter: (_req, _file, callback) => {
    callback(null, true);
  }
});

const insertMeme = db.prepare(`
  INSERT INTO memes (id, title, description, filename, media_type, mime_type, size, ip_hash, delete_token_hash, poster_id, collection, sha256, category, tags, review_required, album, image_hash)
  VALUES (@id, @title, @description, @filename, @media_type, @mime_type, @size, @ip_hash, @delete_token_hash, @poster_id, @collection, @sha256, @category, @tags, @review_required, @album, @image_hash)
`);

app.get("/api/identity", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ posterId: getPosterIdentity(req, res) });
});

app.get("/api/memes/history", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const posterId = getPosterIdentity(req, res);
  const rows = db.prepare("SELECT id, title, description, filename, media_type, mime_type, size, created_at, poster_id, category, tags, album, hidden FROM memes WHERE poster_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 100").all(posterId, collection);
  res.set("Cache-Control", "no-store");
  res.json({ items: rows.map(row => ({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), url: `/uploads/${encodeURIComponent(row.filename)}` })) });
});

app.get("/api/memes", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
  const limit = 24;
  const type = ["image", "video"].includes(req.query.type) ? req.query.type : "";
  const category = String(req.query.category || "").trim().slice(0, 30);
  const tag = String(req.query.tag || "").trim().slice(0, 30);
  const poster = String(req.query.poster || "").trim().slice(0, 40);
  const album = String(req.query.album || "").trim().slice(0, 40);
  const sort = ["oldest", "random"].includes(req.query.sort) ? req.query.sort : "newest";
  const query = String(req.query.q || "").trim().slice(0, 100);
  const conditions = ["hidden = 0", "collection = ?"];
  const values = [collection];
  if (type) { conditions.push("media_type = ?"); values.push(type); }
  if (category) { conditions.push("category = ?"); values.push(category); }
  if (tag) { conditions.push("tags LIKE ?"); values.push("%" + JSON.stringify(tag).slice(1, -1) + "%"); }
  if (poster) { conditions.push("poster_id = ?"); values.push(poster); }
  if (album) { conditions.push("album = ?"); values.push(album); }
  if (query) { conditions.push("(title LIKE ? OR description LIKE ? OR poster_id LIKE ?)"); const term = `%${query}%`; values.push(term, term, term); }
  const where = conditions.join(" AND ");
  const order = sort === "oldest" ? "created_at ASC" : sort === "random" ? "RANDOM()" : "created_at DESC";
  const rows = db.prepare(`SELECT id, title, description, filename, media_type, mime_type, size, created_at, poster_id, category, tags, album FROM memes WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...values, limit, (page - 1) * limit);
  const total = db.prepare(`SELECT COUNT(*) AS count FROM memes WHERE ${where}`).get(...values).count;
  res.json({ items: rows.map(row => ({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), url: `/uploads/${encodeURIComponent(row.filename)}` })), total, page, hasMore: page * limit < total });
});


app.get("/api/memes/random", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const row = db.prepare("SELECT id FROM memes WHERE collection = ? AND hidden = 0 ORDER BY RANDOM() LIMIT 1").get(collection);
  if (!row) return res.json({ item: null });
  res.redirect(302, "/meme/" + encodeURIComponent(row.id) + (collection === "craft" ? "?collection=craft" : ""));
});

app.get("/api/memes/ranking", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const period = ["day", "week", "month"].includes(req.query.period) ? req.query.period : "week";
  const modifier = period === "day" ? "-1 day" : period === "month" ? "-30 days" : "-7 days";
  const rows = db.prepare(`
    SELECT m.id, m.title, m.description, m.filename, m.media_type, m.mime_type, m.size, m.created_at, m.poster_id, m.category, m.tags, m.album,
      COUNT(r.ip_hash) AS reactions
    FROM memes m LEFT JOIN reactions r ON r.meme_id = m.id AND r.created_at >= datetime('now', ?)
    WHERE m.collection = ? AND m.hidden = 0
    GROUP BY m.id
    ORDER BY reactions DESC, m.created_at DESC LIMIT 20
  `).all(modifier, collection);
  res.json({ items: rows.map(row => ({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) })) });
});

app.get("/api/albums", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const rows = db.prepare("SELECT album, COUNT(*) AS count FROM memes WHERE collection = ? AND hidden = 0 AND album != '' GROUP BY album ORDER BY album").all(collection);
  res.json({ albums: rows });
});
app.get("/api/memes/today", (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const rows = db.prepare("SELECT id, title, description, filename, media_type, mime_type, size, created_at, poster_id, category, tags, album FROM memes WHERE collection = ? AND hidden = 0 ORDER BY id").all(collection);
  if (!rows.length) return res.json({ item: null });
  const seed = createHash("sha256").update(collection + ":" + today).digest().readUInt32BE(0);
  const row = rows[seed % rows.length];
  res.json({ item: { ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) } });
});


app.get("/api/memes/:id/qr.svg", async (req, res, next) => {
  try {
    const meme = db.prepare("SELECT id, collection FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
    if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
    const siteUrl = process.env.PUBLIC_URL || "https://sasa-meme.up.railway.app";
    const pageUrl = new URL("/meme/" + encodeURIComponent(meme.id), siteUrl);
    if (meme.collection === "craft") pageUrl.searchParams.set("collection", "craft");
    const svg = await QRCode.toString(pageUrl.href, { type: "svg", errorCorrectionLevel: "M", margin: 2, width: 256 });
    res.type("image/svg+xml").set("Cache-Control", "public, max-age=3600").send(svg);
  } catch (error) { next(error); }
});

app.get("/api/memes/:id/history", (req, res) => {
  const token = req.get("x-delete-token") || "";
  const meme = db.prepare("SELECT delete_token_hash FROM memes WHERE id = ?").get(req.params.id);
  if (!meme || !sameToken(createHash("sha256").update(token).digest("hex"), meme.delete_token_hash)) return res.status(403).json({ error: "履歴を見る権限がありません。" });
  const edits = db.prepare("SELECT title, description, category, tags, album, created_at FROM meme_edits WHERE meme_id = ? ORDER BY id DESC LIMIT 30").all(req.params.id);
  res.json({ edits });
});

app.get("/api/memes/:id/reactions", (req, res) => {
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const rows = db.prepare("SELECT reaction, COUNT(*) AS count FROM reactions WHERE meme_id = ? GROUP BY reaction").all(meme.id);
  res.json({ reactions: Object.fromEntries(rows.map(row => [row.reaction, row.count])) });
});

app.post("/api/memes/:id/reactions", (req, res) => {
  const reaction = String(req.body.reaction || "");
  if (!["funny", "like", "wow"].includes(reaction)) return res.status(400).json({ error: "リアクションが正しくありません。" });
  const meme = db.prepare("SELECT id, poster_id FROM memes WHERE id = ? AND hidden = 0 AND deleted_at IS NULL").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const ipHash = getIpHash(req);
  const existing = db.prepare("SELECT 1 FROM reactions WHERE meme_id = ? AND reaction = ? AND ip_hash = ?").get(meme.id, reaction, ipHash);
  if (existing) db.prepare("DELETE FROM reactions WHERE meme_id = ? AND reaction = ? AND ip_hash = ?").run(meme.id, reaction, ipHash);
  else {
    db.prepare("INSERT INTO reactions (meme_id, reaction, ip_hash) VALUES (?, ?, ?)").run(meme.id, reaction, ipHash);
    const actor = getAuthenticatedAccount(req);
    const owner = db.prepare("SELECT discord_id FROM discord_accounts WHERE poster_id = ?").get(meme.poster_id);
    if (actor && owner && actor.discord_id !== owner.discord_id) {
      db.prepare("INSERT INTO user_notifications (recipient_id, actor_id, type, meme_id, message) VALUES (?, ?, 'reaction', ?, ?)").run(owner.discord_id, actor.discord_id, meme.id, actor.username + " があなたの投稿にリアクションしました。");
    }
  }
  const rows = db.prepare("SELECT reaction, COUNT(*) AS count FROM reactions WHERE meme_id = ? GROUP BY reaction").all(meme.id);
  res.json({ reactions: Object.fromEntries(rows.map(row => [row.reaction, row.count])), selected: !existing });
});

app.patch("/api/memes/:id", async (req, res) => {
  const deleteToken = String(req.body.deleteToken || "");
  if (!/^[a-f0-9]{64}$/.test(deleteToken)) return res.status(403).json({ error: "編集する権限がありません。" });
  const meme = db.prepare("SELECT delete_token_hash FROM memes WHERE id = ?").get(req.params.id);
  if (!meme || !sameToken(createHash("sha256").update(deleteToken).digest("hex"), meme.delete_token_hash)) {
    return res.status(403).json({ error: "編集する権限がありません。" });
  }
  const title = String(req.body.title || "").trim().slice(0, 80) || "無題のミーム";
  const description = String(req.body.description || "").trim().slice(0, 300);
  const category = String(req.body.category || "その他").trim().slice(0, 30) || "その他";
  const album = String(req.body.album || "").trim().slice(0, 40);
  const tags = [...new Set(String(req.body.tags || "").split(",").map(tag => tag.trim().replace(/^#/, "").slice(0, 30)).filter(Boolean))].slice(0, 10);
  db.prepare("INSERT INTO meme_edits (meme_id, title, description, category, tags, album) SELECT id, title, description, category, tags, album FROM memes WHERE id = ?").run(req.params.id);
  db.prepare("UPDATE memes SET title = ?, description = ?, category = ?, album = ?, tags = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(title, description, category, album, JSON.stringify(tags), req.params.id);
  db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("owner_edit", req.params.id, "投稿者による投稿情報の編集");
  res.json({ message: "投稿を更新しました。" });
});
app.get("/api/memes/:id", (req, res) => {
  const row = db.prepare(`
    SELECT id, title, description, filename, media_type, mime_type, size, created_at, poster_id, category, tags, album, collection
    FROM memes WHERE id = ? AND hidden = 0
  `).get(req.params.id);
  if (!row) return res.status(404).json({ error: "投稿が見つかりません。" });
  const today = new Date().toISOString().slice(0, 10);
  db.prepare("INSERT OR IGNORE INTO meme_views (meme_id, ip_hash, viewed_on) VALUES (?, ?, ?)").run(row.id, getIpHash(req), today);
  const views = db.prepare("SELECT COUNT(*) AS count FROM meme_views WHERE meme_id = ?").get(row.id).count;
  res.json({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), album: row.album || "", views, url: `/uploads/${encodeURIComponent(row.filename)}` });
});

app.post("/api/memes", upload.single("media"), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "画像または動画を選択してください。" });

  let finalPath;
  try {
    const title = String(req.body.title || "").trim().slice(0, 80);
    const description = String(req.body.description || "").trim().slice(0, 300);
    const category = String(req.body.category || "その他").trim().slice(0, 30) || "その他";
    const tags = [...new Set(String(req.body.tags || "").split(",").map(tag => tag.trim().replace(/^#/, "").slice(0, 30)).filter(Boolean))].slice(0, 10);
    const collection = req.body.collection === "craft" ? "craft" : req.body.collection === "sasa" || !req.body.collection ? "sasa" : null;
    if (!collection) throw new Error("コレクションの指定が正しくありません。");
    if (req.body.website) {
      await unlink(file.path);
      return res.status(400).json({ error: "投稿できませんでした。" });
    }
    if (file.size === 0) throw new Error("空のファイルです。");

    const detected = await fileTypeFromFile(file.path);
    const allowed = new Map([
      ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
      ["video/mp4", "mp4"], ["video/webm", "webm"], ["video/quicktime", "mov"]
    ]);
    const extension = detected && allowed.get(detected.mime);
    if (!extension) {
      throw new Error("対応していないファイル形式です。JPEG・PNG・WebP・MP4・WebM・MOVを使用してください。");
    }

    const mediaType = detected.mime.startsWith("image/") ? "image" : "video";
    const maxSize = mediaType === "image" ? IMAGE_LIMIT : VIDEO_LIMIT;
    if (file.size > maxSize) throw new Error(mediaType === "image" ? "画像は10MB以下にしてください。" : "動画は50MB以下にしてください。");

    const posterId = getPosterIdentity(req, res);
    if (db.prepare("SELECT 1 FROM banned_posters WHERE poster_id = ?").get(posterId)) throw new Error("この投稿者IDは投稿が制限されています。");
    const ipHash = getIpHash(req);
    const attempts = db.prepare("SELECT COUNT(*) AS count FROM upload_attempts WHERE ip_hash = ? AND created_at >= datetime('now', '-10 minutes')").get(ipHash).count;
    if (attempts >= 10) throw new Error("短時間の投稿操作が多すぎます。10分ほど待ってから再試行してください。");
    db.prepare("INSERT INTO upload_attempts (ip_hash) VALUES (?)").run(ipHash);
    const recent = db.prepare("SELECT COUNT(*) AS count FROM memes WHERE ip_hash = ? AND created_at >= datetime('now', '-1 hour')").get(ipHash).count;
    if (recent >= 5) throw new Error("投稿回数の上限に達しました。1時間ほど待ってから投稿してください。");
    const fileBuffer = await readFile(file.path);
    const sha256 = createHash("sha256").update(fileBuffer).digest("hex");
    let imageHash = null;
    if (mediaType === "image") {
      const pixels = await sharp(file.path).resize(9, 8, { fit: "fill" }).greyscale().raw().toBuffer();
      let bits = 0n;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        if (pixels[y * 9 + x] > pixels[y * 9 + x + 1]) bits |= 1n << BigInt(y * 8 + x);
      }
      imageHash = bits.toString(16).padStart(16, "0");
      const candidates = db.prepare("SELECT image_hash FROM memes WHERE collection = ? AND media_type = 'image' AND hidden = 0 AND deleted_at IS NULL AND image_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1000").all(collection);
      const targetHash = BigInt("0x" + imageHash);
      const similar = candidates.some(row => {
        let value = targetHash ^ BigInt("0x" + row.image_hash);
        let distance = 0;
        while (value) { value &= value - 1n; distance++; }
        return distance <= 5;
      });
      if (similar) throw new Error("よく似た画像がすでに投稿されています。別の画像を選択してください。");
    }
    const duplicate = db.prepare("SELECT id FROM memes WHERE sha256 = ? AND collection = ? AND hidden = 0").get(sha256, collection);
    if (duplicate) throw new Error("同じファイルはすでに投稿されています。");
    const terms = db.prepare("SELECT term FROM moderation_terms").all().map(row => row.term.toLocaleLowerCase());
    const reviewRequired = terms.some(term => term && (title + " " + description).toLocaleLowerCase().includes(term));

    const id = randomUUID();
    const deleteToken = randomBytes(32).toString("hex");
    const deleteTokenHash = createHash("sha256").update(deleteToken).digest("hex");
    const filename = `${id}.${extension}`;
    finalPath = path.join(UPLOAD_DIR, filename);

    if (mediaType === "image") {
      const image = sharp(file.path, { limitInputPixels: 40000000 });
      const metadata = await image.metadata();
      if (!metadata.width || !metadata.height || metadata.width > 10000 || metadata.height > 10000) {
        throw new Error("画像サイズが大きすぎます。");
      }
      await image.rotate().toFile(finalPath);
    } else {
      await rename(file.path, finalPath);
    }

    insertMeme.run({
      id,
      title: title || "無題のミーム",
      description,
      filename,
      media_type: mediaType,
      mime_type: detected.mime,
      size: file.size,
      ip_hash: ipHash,
      delete_token_hash: deleteTokenHash,
      poster_id: posterId,
      collection,
      sha256,
      category,
      tags: JSON.stringify(tags),
      review_required: reviewRequired ? 1 : 0,
      album: String(req.body.album || "").trim().slice(0, 40),
      image_hash: imageHash
    });
    if (reviewRequired) db.prepare("UPDATE memes SET hidden = 1 WHERE id = ?").run(id);
    if (!reviewRequired && tags.length) {
      const followers = db.prepare("SELECT DISTINCT discord_id, tag FROM tag_follows WHERE collection = ? AND tag IN (" + tags.map(() => "?").join(",") + ")").all(collection, ...tags);
      const notify = db.prepare("INSERT INTO user_notifications (recipient_id, actor_id, type, meme_id, message) VALUES (?, ?, 'tag_post', ?, ?)");
      const actor = db.prepare("SELECT discord_id FROM discord_accounts WHERE poster_id = ?").get(posterId)?.discord_id || null;
      for (const follower of followers) if (follower.discord_id !== actor) notify.run(follower.discord_id, actor, id, "フォロー中のタグ「" + follower.tag + "」に新しい投稿があります。");
    }
    return res.status(201).json({ id, deleteToken, posterId, reviewRequired, message: reviewRequired ? "投稿を受け付けました。管理者の確認後に公開されます。" : "投稿しました。" });
  } catch (error) {
    if (finalPath) await unlink(finalPath).catch(() => {});
    await unlink(file.path).catch(() => {});
    return res.status(400).json({ error: error.message || "投稿に失敗しました。" });
  }
});

app.delete("/api/memes/:id", async (req, res) => {
  const deleteToken = String(req.body?.deleteToken || "");
  if (!/^[a-f0-9]{64}$/.test(deleteToken)) {
    return res.status(403).json({ error: "この投稿を削除する権限がありません。" });
  }

  const meme = db.prepare("SELECT filename, delete_token_hash FROM memes WHERE id = ?").get(req.params.id);
  if (!meme || !meme.delete_token_hash) {
    return res.status(404).json({ error: "投稿が見つからないか、削除できません。" });
  }

  const tokenHash = createHash("sha256").update(deleteToken).digest("hex");
  if (!sameToken(tokenHash, meme.delete_token_hash)) {
    return res.status(403).json({ error: "この投稿を削除する権限がありません。" });
  }

  db.prepare("DELETE FROM reports WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM reactions WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM meme_comments WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM user_collection_items WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM meme_views WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM user_notifications WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM memes WHERE id = ?").run(req.params.id);
  db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("meme_deleted", req.params.id, "管理者が投稿を削除");
  await unlink(path.join(UPLOAD_DIR, meme.filename)).catch(() => {});
  res.json({ message: "投稿を削除しました。" });
});

app.post("/api/memes/:id/report", (req, res) => {
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const reason = String(req.body.reason || "").trim().slice(0, 200);
  if (!reason) return res.status(400).json({ error: "通報理由を入力してください。" });
  db.prepare("INSERT INTO reports (meme_id, reason, ip_hash) VALUES (?, ?, ?)").run(meme.id, reason, getIpHash(req));
  res.status(201).json({ message: "通報を受け付けました。" });
});




app.get("/api/memes/:id/related", (req, res) => {
  const current = db.prepare("SELECT id, collection, category, tags FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
  if (!current) return res.status(404).json({ error: "投稿が見つかりません。" });
  const tags = JSON.parse(current.tags || "[]");
  const firstTag = tags[0] || "";
  const rows = db.prepare("SELECT id, title, description, filename, media_type, mime_type, size, created_at, poster_id, category, tags FROM memes WHERE collection = ? AND hidden = 0 AND id != ? AND (category = ? OR tags LIKE ?) ORDER BY created_at DESC LIMIT 6").all(current.collection, current.id, current.category, "%" + JSON.stringify(firstTag).slice(1, -1) + "%");
  res.json({ items: rows.map(row => ({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) })) });
});


app.post("/api/admin/posters/:posterId/ban", requireAdmin, (req, res) => {
  const posterId = String(req.params.posterId || "").slice(0, 40);
  if (!/^MK-[A-F0-9]{16}$/.test(posterId)) return res.status(400).json({ error: "投稿者IDが正しくありません。" });
  const reason = String(req.body.reason || "管理者による制限").trim().slice(0, 200);
  db.prepare("INSERT INTO banned_posters (poster_id, reason) VALUES (?, ?) ON CONFLICT(poster_id) DO UPDATE SET reason = excluded.reason").run(posterId, reason);
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("poster_banned", posterId + " を制限");
  res.json({ message: "投稿者を制限しました。" });
});
app.delete("/api/admin/posters/:posterId/ban", requireAdmin, (req, res) => {
  const posterId = String(req.params.posterId || "").slice(0, 40);
  db.prepare("DELETE FROM banned_posters WHERE poster_id = ?").run(posterId);
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("poster_unbanned", posterId + " の制限を解除");
  res.json({ message: "投稿者制限を解除しました。" });
});
app.get("/api/admin/posters/banned", requireAdmin, (_req, res) => {
  res.json({ posters: db.prepare("SELECT poster_id, reason, created_at FROM banned_posters ORDER BY created_at DESC").all() });
});

app.get("/api/admin/audit-logs", requireAdmin, (_req, res) => {
  res.json({ logs: db.prepare("SELECT id, action, meme_id, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 200").all() });
});

app.get("/api/admin/backup", requireAdmin, async (_req, res, next) => {
  const databasePath = path.join(TEMP_DIR, "memes-backup-" + randomUUID() + ".sqlite");
  const archivePath = path.join(TEMP_DIR, "sasasa-backup-" + randomUUID() + ".zip");
  try {
    await db.backup(databasePath);
    await new Promise((resolve, reject) => {
      const output = createWriteStream(archivePath);
      const archive = archiver("zip", { zlib: { level: 1 } });
      output.on("close", resolve);
      output.on("error", reject);
      archive.on("error", reject);
      archive.pipe(output);
      archive.file(databasePath, { name: "memes.sqlite" });
      archive.directory(UPLOAD_DIR, "uploads");
      archive.finalize();
    });
    res.download(archivePath, "sasasa-meme-backup.zip", () => {
      unlink(archivePath).catch(() => {});
      unlink(databasePath).catch(() => {});
    });
  } catch (error) {
    await unlink(archivePath).catch(() => {});
    await unlink(databasePath).catch(() => {});
    next(error);
  }
});
app.get("/api/admin/moderation-terms", requireAdmin, (_req, res) => {
  res.json({ terms: db.prepare("SELECT term FROM moderation_terms ORDER BY term").all().map(row => row.term) });
});

app.put("/api/admin/moderation-terms", requireAdmin, (req, res) => {
  const terms = Array.isArray(req.body.terms) ? [...new Set(req.body.terms.map(value => String(value).trim().slice(0, 40).toLocaleLowerCase()).filter(Boolean))].slice(0, 100) : null;
  if (!terms) return res.status(400).json({ error: "NGワード一覧が正しくありません。" });
  const save = db.transaction(() => { db.prepare("DELETE FROM moderation_terms").run(); const insert = db.prepare("INSERT INTO moderation_terms (term) VALUES (?)"); for (const term of terms) insert.run(term); });
  save();
  res.json({ terms });
});

app.get("/api/admin/memes", requireAdmin, (req, res) => {
  const status = req.query.status === "trash" ? "deleted_at IS NOT NULL" : req.query.status === "hidden" ? "hidden = 1 AND deleted_at IS NULL" : req.query.status === "pending" ? "hidden = 1 AND review_required = 1 AND deleted_at IS NULL" : req.query.status === "public" ? "hidden = 0 AND deleted_at IS NULL" : "deleted_at IS NULL";
  const rows = db.prepare("SELECT id, title, description, filename, media_type, created_at, poster_id, collection, category, tags, hidden, deleted_at FROM memes WHERE " + status + " ORDER BY created_at DESC LIMIT 200").all();
  res.json({ items: rows.map(row => ({ ...row, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) })) });
});

app.patch("/api/admin/memes/:id/approve", requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE memes SET hidden = 0, review_required = 0 WHERE id = ? AND deleted_at IS NULL").run(req.params.id);
  if (result.changes) db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("meme_approved", req.params.id, "投稿を公開");
  if (!result.changes) return res.status(404).json({ error: "投稿が見つかりません。" });
  res.json({ message: "投稿を公開しました。" });
});

app.get("/api/admin/reports", requireAdmin, (_req, res) => {
  const reports = db.prepare(`
    SELECT MIN(r.id) AS id, r.meme_id, COUNT(*) AS report_count,
      GROUP_CONCAT(r.reason, ' / ') AS reasons, MAX(r.created_at) AS created_at, m.title, m.filename
    FROM reports r JOIN memes m ON m.id = r.meme_id
    GROUP BY r.meme_id
    ORDER BY MAX(r.created_at) DESC LIMIT 100
  `).all();
  res.json({ reports });
});


app.patch("/api/admin/reports/meme/:memeId/resolve", requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM reports WHERE meme_id = ?").run(req.params.memeId);
  if (!result.changes) return res.status(404).json({ error: "通報が見つかりません。" });
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("reports_resolved", req.params.memeId + " の通報をまとめて処理");
  res.json({ message: "通報を処理しました。" });
});
app.patch("/api/admin/reports/:id/resolve", requireAdmin, (req, res) => {
  const report = db.prepare("SELECT id FROM reports WHERE id = ?").get(req.params.id);
  if (!report) return res.status(404).json({ error: "通報が見つかりません。" });
  db.prepare("DELETE FROM reports WHERE id = ?").run(req.params.id);
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("report_resolved", "通報 #" + req.params.id + " を確認済みにしました");
  res.json({ message: "通報を処理しました。" });
});
app.patch("/api/admin/memes/:id/hide", requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE memes SET hidden = 1 WHERE id = ?").run(req.params.id);
  if (result.changes) db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("meme_hidden", req.params.id, "投稿を非公開");
  if (!result.changes) return res.status(404).json({ error: "投稿が見つかりません。" });
  res.json({ message: "投稿を非公開にしました。" });
});

app.delete("/api/admin/memes/:id", requireAdmin, async (req, res) => {
  const result = db.prepare("UPDATE memes SET hidden = 1, deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "投稿が見つかりません。" });
  db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("meme_trashed", req.params.id, "投稿をゴミ箱へ移動");
  res.json({ message: "投稿をゴミ箱へ移動しました。" });
});


function requireDiscord(req, res, next) {
  const account = getAuthenticatedAccount(req);
  if (!account) return res.status(401).json({ error: "この機能にはDiscordログインが必要です。" });
  req.account = account;
  next();
}

app.get("/api/profile/:posterId", (req, res) => {
  const posterId = String(req.params.posterId || "").slice(0, 40);
  const account = db.prepare("SELECT username, avatar FROM discord_accounts WHERE poster_id = ?").get(posterId);
  const stats = db.prepare("SELECT COUNT(*) AS posts, COALESCE(SUM(size),0) AS bytes FROM memes WHERE poster_id = ? AND hidden = 0 AND deleted_at IS NULL").get(posterId);
  const posts = db.prepare("SELECT id, title, filename, media_type, created_at, collection, category, tags FROM memes WHERE poster_id = ? AND hidden = 0 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 24").all(posterId);
  const badges = updatePosterBadges(posterId);
  res.json({ posterId, user: account || null, stats, badges, items: posts.map(row => ({ ...row, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) })) });
});

app.get("/api/memes/:id/comments", (req, res) => {
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND hidden = 0 AND deleted_at IS NULL").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const comments = db.prepare("SELECT c.id, c.parent_id, c.body, c.created_at, a.username, a.poster_id FROM meme_comments c JOIN discord_accounts a ON a.discord_id = c.discord_id WHERE c.meme_id = ? AND c.deleted_at IS NULL ORDER BY c.id ASC LIMIT 100").all(meme.id);
  res.json({ comments });
});

app.post("/api/memes/:id/comments", requireDiscord, (req, res) => {
  const meme = db.prepare("SELECT id, poster_id FROM memes WHERE id = ? AND hidden = 0 AND deleted_at IS NULL").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const body = String(req.body.body || "").trim().slice(0, 500);
  if (!body) return res.status(400).json({ error: "コメントを入力してください。" });
  const recent = db.prepare("SELECT COUNT(*) AS count FROM meme_comments WHERE discord_id = ? AND created_at >= datetime('now', '-5 minutes')").get(req.account.discord_id).count;
  if (recent >= 5) return res.status(429).json({ error: "コメントが多すぎます。少し待ってください。" });
  let parentId = req.body.parentId == null ? null : Number(req.body.parentId);
  if (parentId !== null) {
    if (!Number.isSafeInteger(parentId) || !db.prepare("SELECT id FROM meme_comments WHERE id = ? AND meme_id = ? AND parent_id IS NULL AND deleted_at IS NULL").get(parentId, meme.id)) return res.status(400).json({ error: "返信先が正しくありません。" });
  }
  const result = db.prepare("INSERT INTO meme_comments (meme_id, discord_id, parent_id, body) VALUES (?, ?, ?, ?)").run(meme.id, req.account.discord_id, parentId, body);
  const owner = db.prepare("SELECT discord_id FROM discord_accounts WHERE poster_id = ?").get(meme.poster_id);
  if (owner && owner.discord_id !== req.account.discord_id) {
    db.prepare("INSERT INTO user_notifications (recipient_id, actor_id, type, meme_id, comment_id, message) VALUES (?, ?, 'comment', ?, ?, ?)").run(owner.discord_id, req.account.discord_id, meme.id, result.lastInsertRowid, req.account.username + " があなたの投稿にコメントしました。");
  }
  if (parentId !== null) {
    const parent = db.prepare("SELECT discord_id FROM meme_comments WHERE id = ?").get(parentId);
    if (parent && parent.discord_id !== req.account.discord_id) db.prepare("INSERT INTO user_notifications (recipient_id, actor_id, type, meme_id, comment_id, message) VALUES (?, ?, 'reply', ?, ?, ?)").run(parent.discord_id, req.account.discord_id, meme.id, result.lastInsertRowid, req.account.username + " がコメントに返信しました。");
  }
  res.status(201).json({ id: result.lastInsertRowid, message: "コメントを投稿しました。" });
});

app.delete("/api/comments/:id", requireDiscord, (req, res) => {
  const result = db.prepare("UPDATE meme_comments SET deleted_at = CURRENT_TIMESTAMP, body = 'このコメントは削除されました。' WHERE id = ? AND discord_id = ? AND deleted_at IS NULL").run(Number(req.params.id), req.account.discord_id);
  if (!result.changes) return res.status(404).json({ error: "削除できるコメントが見つかりません。" });
  res.json({ message: "コメントを削除しました。" });
});

app.get("/api/follows", requireDiscord, (req, res) => {
  res.json({ follows: db.prepare("SELECT collection, tag, created_at FROM tag_follows WHERE discord_id = ? ORDER BY created_at DESC").all(req.account.discord_id) });
});
app.post("/api/follows", requireDiscord, (req, res) => {
  const collection = req.body.collection === "craft" ? "craft" : "sasa";
  const tag = String(req.body.tag || "").trim().replace(/^#/, "").slice(0, 30);
  if (!tag) return res.status(400).json({ error: "タグを指定してください。" });
  db.prepare("INSERT OR IGNORE INTO tag_follows (discord_id, collection, tag) VALUES (?, ?, ?)").run(req.account.discord_id, collection, tag);
  res.status(201).json({ message: "タグをフォローしました。" });
});
app.delete("/api/follows/:tag", requireDiscord, (req, res) => {
  const collection = req.query.collection === "craft" ? "craft" : "sasa";
  db.prepare("DELETE FROM tag_follows WHERE discord_id = ? AND collection = ? AND tag = ?").run(req.account.discord_id, collection, String(req.params.tag).slice(0, 30));
  res.json({ message: "フォローを解除しました。" });
});

app.get("/api/notifications", requireDiscord, (req, res) => {
  const rows = db.prepare("SELECT n.id, n.type, n.meme_id, n.comment_id, n.message, n.created_at, n.read_at, m.collection FROM user_notifications n LEFT JOIN memes m ON m.id = n.meme_id WHERE n.recipient_id = ? ORDER BY n.id DESC LIMIT 50").all(req.account.discord_id);
  res.json({ notifications: rows, unread: rows.filter(row => !row.read_at).length });
});
app.post("/api/notifications/read", requireDiscord, (req, res) => {
  db.prepare("UPDATE user_notifications SET read_at = CURRENT_TIMESTAMP WHERE recipient_id = ? AND read_at IS NULL").run(req.account.discord_id);
  res.json({ message: "通知を既読にしました。" });
});

app.get("/api/collections", requireDiscord, (req, res) => {
  const rows = db.prepare("SELECT c.id, c.name, c.description, c.collection, c.visibility, c.created_at, COUNT(i.meme_id) AS item_count FROM user_collections c LEFT JOIN user_collection_items i ON i.collection_id = c.id WHERE c.discord_id = ? GROUP BY c.id ORDER BY c.created_at DESC").all(req.account.discord_id);
  res.json({ collections: rows });
});
app.post("/api/collections", requireDiscord, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 40);
  const description = String(req.body.description || "").trim().slice(0, 160);
  const collection = req.body.collection === "craft" ? "craft" : "sasa";
  const visibility = req.body.visibility === "public" ? "public" : "private";
  if (!name) return res.status(400).json({ error: "コレクション名を入力してください。" });
  const id = randomUUID();
  db.prepare("INSERT INTO user_collections (id, discord_id, collection, name, description, visibility) VALUES (?, ?, ?, ?, ?, ?)").run(id, req.account.discord_id, collection, name, description, visibility);
  res.status(201).json({ id, message: "コレクションを作成しました。" });
});
app.get("/api/collections/:id", (req, res) => {
  const collection = db.prepare("SELECT id, discord_id, collection, name, description, visibility FROM user_collections WHERE id = ?").get(req.params.id);
  if (!collection || (collection.visibility !== "public" && getAuthenticatedAccount(req)?.discord_id !== collection.discord_id)) return res.status(404).json({ error: "コレクションが見つかりません。" });
  const items = db.prepare("SELECT m.id, m.title, m.filename, m.media_type, m.collection AS source_collection FROM user_collection_items i JOIN memes m ON m.id = i.meme_id WHERE i.collection_id = ? AND m.hidden = 0 AND m.deleted_at IS NULL ORDER BY i.created_at DESC").all(collection.id);
  res.json({ collection, items: items.map(item => ({ ...item, url: "/uploads/" + encodeURIComponent(item.filename) })) });
});
app.post("/api/collections/:id/items", requireDiscord, (req, res) => {
  const collection = db.prepare("SELECT id, discord_id, collection FROM user_collections WHERE id = ? AND discord_id = ?").get(req.params.id, req.account.discord_id);
  if (!collection) return res.status(404).json({ error: "コレクションが見つかりません。" });
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND collection = ? AND hidden = 0 AND deleted_at IS NULL").get(String(req.body.memeId || ""), collection.collection);
  if (!meme) return res.status(404).json({ error: "追加できる投稿が見つかりません。" });
  db.prepare("INSERT OR IGNORE INTO user_collection_items (collection_id, meme_id) VALUES (?, ?)").run(collection.id, meme.id);
  res.status(201).json({ message: "投稿をコレクションに追加しました。" });
});
app.delete("/api/collections/:id/items/:memeId", requireDiscord, (req, res) => {
  const collection = db.prepare("SELECT id FROM user_collections WHERE id = ? AND discord_id = ?").get(req.params.id, req.account.discord_id);
  if (!collection) return res.status(404).json({ error: "コレクションが見つかりません。" });
  db.prepare("DELETE FROM user_collection_items WHERE collection_id = ? AND meme_id = ?").run(collection.id, req.params.memeId);
  res.json({ message: "投稿を外しました。" });
});

app.get("/api/memes/:id/views", (req, res) => {
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND hidden = 0 AND deleted_at IS NULL").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const today = new Date().toISOString().slice(0, 10);
  db.prepare("INSERT OR IGNORE INTO meme_views (meme_id, ip_hash, viewed_on) VALUES (?, ?, ?)").run(meme.id, getIpHash(req), today);
  const count = db.prepare("SELECT COUNT(*) AS count FROM meme_views WHERE meme_id = ?").get(meme.id).count;
  res.json({ views: count });
});

app.get("/api/admin/badges", requireAdmin, (_req, res) => {
  const rows = db.prepare("SELECT b.poster_id, b.badge_key, b.source, b.created_at, a.username FROM poster_badges b LEFT JOIN discord_accounts a ON a.poster_id = b.poster_id ORDER BY b.created_at DESC LIMIT 300").all();
  res.json({ badges: rows, definitions: POSTER_BADGES });
});
app.post("/api/admin/badges", requireAdmin, (req, res) => {
  const posterId = String(req.body.posterId || "").trim().toUpperCase();
  if (!/^MK-[A-F0-9]{16}$/.test(posterId)) return res.status(400).json({ error: "投稿者IDの形式が正しくありません。" });
  if (!db.prepare("SELECT 1 FROM memes WHERE poster_id = ?").get(posterId)) return res.status(404).json({ error: "投稿者が見つかりません。" });
  db.prepare("INSERT OR IGNORE INTO poster_badges (poster_id, badge_key, source) VALUES (?, 'official', 'admin')").run(posterId);
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("badge_granted", posterId + " に運営公認バッジを付与");
  res.json({ message: "運営公認バッジを付与しました。" });
});
app.delete("/api/admin/badges/:posterId", requireAdmin, (req, res) => {
  const posterId = String(req.params.posterId || "").trim().toUpperCase();
  const result = db.prepare("DELETE FROM poster_badges WHERE poster_id = ? AND badge_key = 'official' AND source = 'admin'").run(posterId);
  if (!result.changes) return res.status(404).json({ error: "解除できる運営公認バッジがありません。" });
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("badge_revoked", posterId + " の運営公認バッジを解除");
  res.json({ message: "運営公認バッジを解除しました。" });
});

app.get("/api/admin/comments", requireAdmin, (_req, res) => {
  const comments = db.prepare("SELECT c.id, c.meme_id, c.body, c.created_at, a.username, m.title FROM meme_comments c JOIN discord_accounts a ON a.discord_id = c.discord_id JOIN memes m ON m.id = c.meme_id WHERE c.deleted_at IS NULL ORDER BY c.id DESC LIMIT 200").all();
  res.json({ comments });
});
app.delete("/api/admin/comments/:id", requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE meme_comments SET deleted_at = CURRENT_TIMESTAMP, body = '運営により削除されました。' WHERE id = ? AND deleted_at IS NULL").run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "コメントが見つかりません。" });
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("comment_removed", "コメント #" + req.params.id + " を削除");
  res.json({ message: "コメントを削除しました。" });
});

app.get("/api/admin/stats", requireAdmin, (_req, res) => {
  const totals = db.prepare("SELECT COUNT(*) AS posts, COALESCE(SUM(CASE WHEN hidden = 0 AND deleted_at IS NULL THEN 1 ELSE 0 END),0) AS public_posts, COALESCE(SUM(CASE WHEN hidden = 1 AND deleted_at IS NULL THEN 1 ELSE 0 END),0) AS hidden_posts, COALESCE(SUM(CASE WHEN review_required = 1 AND hidden = 1 AND deleted_at IS NULL THEN 1 ELSE 0 END),0) AS pending_posts, COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END),0) AS trashed_posts, COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN size ELSE 0 END),0) AS storage_bytes FROM memes").get();
  const comments = db.prepare("SELECT COUNT(*) AS count FROM meme_comments WHERE deleted_at IS NULL").get().count;
  const reports = db.prepare("SELECT COUNT(*) AS count FROM reports").get().count;
  res.json({ ...totals, comments, reports });
});

app.post("/api/admin/memes/bulk", requireAdmin, (req, res) => {
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.filter(id => typeof id === "string" && /^[a-f0-9-]{20,40}$/i.test(id)))] .slice(0, 100) : [];
  const action = String(req.body.action || "");
  if (!ids.length || !["hide", "approve", "trash", "restore"].includes(action)) return res.status(400).json({ error: "一括操作の指定が正しくありません。" });
  const placeholders = ids.map(() => "?").join(",");
  const sql = action === "hide" ? "UPDATE memes SET hidden = 1 WHERE id IN (" + placeholders + ") AND deleted_at IS NULL"
    : action === "approve" ? "UPDATE memes SET hidden = 0, review_required = 0 WHERE id IN (" + placeholders + ") AND deleted_at IS NULL"
    : action === "trash" ? "UPDATE memes SET hidden = 1, deleted_at = CURRENT_TIMESTAMP WHERE id IN (" + placeholders + ") AND deleted_at IS NULL"
    : "UPDATE memes SET hidden = 1, deleted_at = NULL WHERE id IN (" + placeholders + ") AND deleted_at IS NOT NULL";
  const result = db.prepare(sql).run(...ids);
  db.prepare("INSERT INTO audit_logs (action, detail) VALUES (?, ?)").run("bulk_" + action, ids.length + "件を一括処理");
  res.json({ updated: result.changes });
});

app.get("/api/admin/trash", requireAdmin, (_req, res) => {
  const rows = db.prepare("SELECT id, title, filename, media_type, created_at, poster_id, collection FROM memes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 200").all();
  res.json({ items: rows.map(row => ({ ...row, url: "/uploads/" + encodeURIComponent(row.filename) })) });
});
app.patch("/api/admin/trash/:id/restore", requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE memes SET deleted_at = NULL, hidden = 1 WHERE id = ? AND deleted_at IS NOT NULL").run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: "ゴミ箱に投稿が見つかりません。" });
  db.prepare("INSERT INTO audit_logs (action, meme_id, detail) VALUES (?, ?, ?)").run("meme_restored", req.params.id, "ゴミ箱から復元");
  res.json({ message: "投稿を復元しました。非公開状態で戻しています。" });
});
app.delete("/api/admin/trash/:id", requireAdmin, async (req, res) => {
  const meme = db.prepare("SELECT filename FROM memes WHERE id = ? AND deleted_at IS NOT NULL").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "ゴミ箱に投稿が見つかりません。" });
  db.prepare("DELETE FROM reports WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM reactions WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM meme_comments WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM user_collection_items WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM meme_views WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM user_notifications WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM memes WHERE id = ?").run(req.params.id);
  await unlink(path.join(UPLOAD_DIR, meme.filename)).catch(() => {});
  res.json({ message: "投稿を完全に削除しました。" });
});

app.get("/collection/:id", (_req, res) => res.sendFile(path.resolve("public/index.html")));
app.get("/profile/:posterId", (_req, res) => res.sendFile(path.resolve("public/index.html")));

app.get("/admin", (_req, res) => {
  res.sendFile(path.resolve("public/admin.html"));
});

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}


app.get("/embed/:id", (req, res) => {
  const meme = db.prepare("SELECT title, filename, media_type FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
  if (!meme) return res.status(404).send("投稿が見つかりません。");
  const mediaUrl = "/uploads/" + encodeURIComponent(meme.filename);
  const media = meme.media_type === "video"
    ? '<video src="' + mediaUrl + '" controls playsinline style="width:100%;max-height:80vh;object-fit:contain"></video>'
    : '<img src="' + mediaUrl + '" alt="" style="width:100%;height:auto;display:block">';
  res.removeHeader("X-Frame-Options");
  res.set("Content-Security-Policy", "default-src 'self'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors *");
  res.type("html").send('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escapeHtml(meme.title) + '</title><body style="margin:0;background:#111;color:#fff;font:14px sans-serif">' + media + '<p style="padding:8px 12px">' + escapeHtml(meme.title) + '</p></body></html>');
});
app.get("/meme/:id", async (req, res, next) => {
  try {
    const meme = db.prepare("SELECT id, title, description, filename, media_type, mime_type, collection FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
    if (!meme) return res.status(404).send("投稿が見つかりません。");

    const siteUrl = process.env.PUBLIC_URL || "https://sasa-meme.up.railway.app";
    const pageUrl = new URL("/meme/" + encodeURIComponent(meme.id), siteUrl);
    if (meme.collection === "craft") pageUrl.searchParams.set("collection", "craft");
    const mediaUrl = new URL("/uploads/" + encodeURIComponent(meme.filename), siteUrl).href;
    const collectionName = meme.collection === "craft" ? "ものづくり班ミーム集" : "佐々ミーム集";
    const title = escapeHtml(meme.title + " | " + collectionName);
    const description = escapeHtml(meme.description || collectionName + "の投稿です。");
    const previewImage = meme.media_type === "image" ? mediaUrl : new URL("/682.png", siteUrl).href;
    const videoTags = meme.media_type === "video"
      ? '<meta property="og:video" content="' + escapeHtml(mediaUrl) + '">' +
        '<meta property="og:video:secure_url" content="' + escapeHtml(mediaUrl) + '">' +
        '<meta property="og:video:type" content="' + escapeHtml(meme.mime_type) + '">'
      : "";
    const metadata =
      '<meta name="description" content="' + description + '">' +
      '<meta property="og:type" content="' + (meme.media_type === "video" ? "video.other" : "website") + '">' +
      '<meta property="og:site_name" content="' + collectionName + '">' +
      '<meta property="og:title" content="' + title + '">' +
      '<meta property="og:description" content="' + description + '">' +
      '<meta property="og:url" content="' + escapeHtml(pageUrl.href) + '">' +
      '<meta property="og:image" content="' + escapeHtml(previewImage) + '">' +
      '<meta property="og:image:secure_url" content="' + escapeHtml(previewImage) + '">' +
      '<meta property="og:image:alt" content="' + title + '">' +
      '<meta name="twitter:card" content="summary_large_image">' +
      '<meta name="twitter:title" content="' + title + '">' +
      '<meta name="twitter:description" content="' + description + '">' +
      '<meta name="twitter:image" content="' + escapeHtml(previewImage) + '">' +
      videoTags +
      '<link rel="canonical" href="' + escapeHtml(pageUrl.href) + '">';

    const html = await readFile(path.resolve("public/index.html"), "utf8");
    res.type("html").send(html.replace("</head>", metadata + "</head>"));
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE" ? "ファイル容量の上限を超えています。" : "アップロード内容を確認してください。";
    return res.status(400).json({ error: message });
  }
  res.status(500).json({ error: "サーバー内部でエラーが発生しました。" });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Sasasa Meme is listening on ${PORT}`);
});
