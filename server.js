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
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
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
  const token = req.get("authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!ADMIN_TOKEN || !sameToken(token, ADMIN_TOKEN)) {
    return res.status(401).json({ error: "管理者認証に失敗しました。" });
  }
  next();
}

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
  INSERT INTO memes (id, title, description, filename, media_type, mime_type, size, ip_hash, delete_token_hash, poster_id, collection, sha256, category, tags, review_required, album)
  VALUES (@id, @title, @description, @filename, @media_type, @mime_type, @size, @ip_hash, @delete_token_hash, @poster_id, @collection, @sha256, @category, @tags, @review_required, @album)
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
  const meme = db.prepare("SELECT id FROM memes WHERE id = ? AND hidden = 0").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  const ipHash = getIpHash(req);
  const existing = db.prepare("SELECT 1 FROM reactions WHERE meme_id = ? AND reaction = ? AND ip_hash = ?").get(meme.id, reaction, ipHash);
  if (existing) db.prepare("DELETE FROM reactions WHERE meme_id = ? AND reaction = ? AND ip_hash = ?").run(meme.id, reaction, ipHash);
  else db.prepare("INSERT INTO reactions (meme_id, reaction, ip_hash) VALUES (?, ?, ?)").run(meme.id, reaction, ipHash);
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
  res.json({ ...row, posterId: row.poster_id, tags: JSON.parse(row.tags || "[]"), album: row.album || "", url: `/uploads/${encodeURIComponent(row.filename)}` });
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
      album: String(req.body.album || "").trim().slice(0, 40)
    });
    if (reviewRequired) db.prepare("UPDATE memes SET hidden = 1 WHERE id = ?").run(id);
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
  const status = req.query.status === "hidden" ? "hidden = 1" : req.query.status === "pending" ? "hidden = 1 AND review_required = 1" : req.query.status === "public" ? "hidden = 0" : "1 = 1";
  const rows = db.prepare("SELECT id, title, description, filename, media_type, created_at, poster_id, collection, category, tags, hidden FROM memes WHERE " + status + " ORDER BY created_at DESC LIMIT 200").all();
  res.json({ items: rows.map(row => ({ ...row, tags: JSON.parse(row.tags || "[]"), url: "/uploads/" + encodeURIComponent(row.filename) })) });
});

app.patch("/api/admin/memes/:id/approve", requireAdmin, (req, res) => {
  const result = db.prepare("UPDATE memes SET hidden = 0 WHERE id = ?").run(req.params.id);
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
  const meme = db.prepare("SELECT filename FROM memes WHERE id = ?").get(req.params.id);
  if (!meme) return res.status(404).json({ error: "投稿が見つかりません。" });
  db.prepare("DELETE FROM reports WHERE meme_id = ?").run(req.params.id);
  db.prepare("DELETE FROM memes WHERE id = ?").run(req.params.id);
  await unlink(path.join(UPLOAD_DIR, meme.filename)).catch(() => {});
  res.json({ message: "投稿を削除しました。" });
});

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
