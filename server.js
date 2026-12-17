// IdeaHub – serveur backend (Node.js, sans dépendance externe).
// Le frontend n'accède jamais à la base : toutes les opérations passent par cette API,
// qui valide les données et vérifie les permissions (règles BR01–BR15).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase, ensureAdmin, seedDemo } = require('./db');
const { hashPassword, verifyPassword, newToken } = require('./security');

const CATEGORIES = ['Project', 'Event', 'Improvement', 'Other'];
const SESSION_DAYS = 7;
const PUBLIC_DIR = path.join(__dirname, 'public');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function createApp(options = {}) {
  const dbFile = options.dbFile || process.env.DB_FILE || path.join(__dirname, 'data', 'ideahub.db');
  const uploadDir = options.uploadDir || path.join(__dirname, 'data', 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const db = openDatabase(dbFile);
  ensureAdmin(db, {
    username: process.env.ADMIN_USERNAME || 'admin',
    email: process.env.ADMIN_EMAIL || 'admin@ideahub.local',
    password: process.env.ADMIN_PASSWORD || 'admin123',
  });
  if (options.seed ?? process.env.SEED_DEMO !== 'false') seedDemo(db);

  const q = (sql) => db.prepare(sql);
  const now = () => new Date().toISOString();

  // ---------- Helpers ----------
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
    routes.push({ method, re, keys, handler });
  };

  const publicUser = (u) => u && {
    id: u.id, username: u.username, email: u.email, full_name: u.full_name,
    bio: u.bio, avatar_url: u.avatar_url, role: u.role, created_at: u.created_at,
  };

  function currentUser(req) {
    const cookie = req.headers.cookie || '';
    const m = cookie.match(/(?:^|;\s*)sid=([a-f0-9]{64})/);
    if (!m) return null;
    const row = q(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.token = ? AND s.expires_at > ?`).get(m[1], now());
    return row || null;
  }
  const requireUser = (ctx) => ctx.user || fail(401, 'Vous devez être connecté pour effectuer cette action.'); // BR05
  const requireAdmin = (ctx) => { requireUser(ctx); if (ctx.user.role !== 'admin') fail(403, 'Accès refusé : action réservée à l’administrateur.'); };

  const str = (v, field, { min = 0, max = 5000, required = true } = {}) => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (required && !s) fail(400, `Le champ « ${field} » est obligatoire.`);
    if (s.length < min) fail(400, `Le champ « ${field} » doit contenir au moins ${min} caractères.`);
    if (s.length > max) fail(400, `Le champ « ${field} » ne peut pas dépasser ${max} caractères.`);
    return s;
  };
  const validateIdea = (b) => {
    const title = str(b.title, 'Titre', { min: 3, max: 120 });
    const description = str(b.description, 'Description', { min: 10, max: 5000 });
    const category = str(b.category, 'Catégorie');
    if (!CATEGORIES.includes(category)) fail(400, 'Catégorie invalide.');
    return { title, description, category };
  };

  const IDEA_SELECT = `
    SELECT i.*, u.username AS author_username, u.full_name AS author_name, u.avatar_url AS author_avatar,
      (SELECT COUNT(*) FROM votes v WHERE v.idea_id = i.id) AS vote_count,
      (SELECT COUNT(*) FROM comments c WHERE c.idea_id = i.id) AS comment_count,
      EXISTS(SELECT 1 FROM votes v WHERE v.idea_id = i.id AND v.user_id = ?) AS has_voted
    FROM ideas i JOIN users u ON u.id = i.user_id`;
  const formatIdea = (i) => i && ({ ...i, is_featured: !!i.is_featured, has_voted: !!i.has_voted });
  const getIdea = (id, userId = 0) => formatIdea(q(`${IDEA_SELECT} WHERE i.id = ?`).get(userId, id));

  const canView = (idea, user) => idea && (idea.status === 'approved' || (user && (user.role === 'admin' || user.id === idea.user_id)));

  function startSession(res, userId) {
    const token = newToken();
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
    q('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires.toISOString());
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
  }

  // ---------- Authentification ----------
  route('POST', '/api/auth/register', (ctx) => {
    const b = ctx.body;
    const username = str(b.username, "Nom d'utilisateur", { min: 3, max: 30 });
    if (!/^[a-zA-Z0-9_.-]+$/.test(username)) fail(400, "Le nom d'utilisateur ne peut contenir que des lettres, chiffres, « _ », « . » et « - ».");
    const email = str(b.email, 'E-mail', { max: 200 }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Adresse e-mail invalide.');
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8) fail(400, 'Le mot de passe doit contenir au moins 8 caractères.');
    // BR01 : unicité e-mail / nom d'utilisateur
    if (q('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, "Ce nom d'utilisateur est déjà utilisé.");
    if (q('SELECT 1 FROM users WHERE email = ?').get(email)) fail(409, 'Cette adresse e-mail est déjà utilisée.');
    // BR02 : l'inscription publique crée toujours un membre (le champ role est ignoré)
    const r = q("INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'member')")
      .run(username, email, hashPassword(password));
    startSession(ctx.res, Number(r.lastInsertRowid));
    return [201, { user: publicUser(q('SELECT * FROM users WHERE id = ?').get(r.lastInsertRowid)) }];
  });

  route('POST', '/api/auth/login', (ctx) => {
    const login = str(ctx.body.login, "E-mail ou nom d'utilisateur");
    const user = q('SELECT * FROM users WHERE email = ? OR username = ?').get(login.toLowerCase(), login);
    if (!user || !verifyPassword(String(ctx.body.password || ''), user.password_hash)) fail(401, 'Identifiants incorrects.');
    startSession(ctx.res, user.id);
    return { user: publicUser(user) };
  });

  route('POST', '/api/auth/logout', (ctx) => {
    const m = (ctx.req.headers.cookie || '').match(/(?:^|;\s*)sid=([a-f0-9]{64})/);
    if (m) q('DELETE FROM sessions WHERE token = ?').run(m[1]);
    ctx.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return { ok: true };
  });

  route('GET', '/api/auth/me', (ctx) => ({ user: publicUser(ctx.user) }));
  route('GET', '/api/categories', () => ({ categories: CATEGORIES }));

  // ---------- Profil ----------
  route('PUT', '/api/profile', (ctx) => {
    requireUser(ctx);
    const b = ctx.body;
    const username = str(b.username, "Nom d'utilisateur", { min: 3, max: 30 });
    if (!/^[a-zA-Z0-9_.-]+$/.test(username)) fail(400, "Nom d'utilisateur invalide.");
    if (q('SELECT 1 FROM users WHERE username = ? AND id <> ?').get(username, ctx.user.id)) fail(409, "Ce nom d'utilisateur est déjà utilisé.");
    const full_name = str(b.full_name, 'Nom complet', { max: 80, required: false });
    const bio = str(b.bio, 'Biographie', { max: 500, required: false });
    let avatar_url = ctx.user.avatar_url;
    if (typeof b.avatar_data === 'string' && b.avatar_data) {
      const m = b.avatar_data.match(/^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/);
      if (!m) fail(400, 'Format d’image non pris en charge (PNG, JPG, GIF ou WEBP).');
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 2 * 1024 * 1024) fail(400, 'L’image ne doit pas dépasser 2 Mo.');
      const name = `${ctx.user.id}-${crypto.randomBytes(6).toString('hex')}.${m[1].replace('jpeg', 'jpg')}`;
      fs.writeFileSync(path.join(uploadDir, name), buf);
      avatar_url = `/uploads/${name}`;
    } else if (b.remove_avatar) avatar_url = '';
    q('UPDATE users SET username = ?, full_name = ?, bio = ?, avatar_url = ? WHERE id = ?')
      .run(username, full_name, bio, avatar_url, ctx.user.id);
    return { user: publicUser(q('SELECT * FROM users WHERE id = ?').get(ctx.user.id)) };
  });

  // ---------- Idées : flux public ----------
  route('GET', '/api/ideas', (ctx) => {
    const { search = '', category = '', sort = 'popular' } = ctx.query;
    const where = ["i.status = 'approved'"]; // BR04
    const params = [ctx.user?.id || 0];
    if (search) { where.push('(i.title LIKE ? OR i.description LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
    if (category) { where.push('i.category = ?'); params.push(category); }
    const order = sort === 'recent' ? 'i.published_at DESC' : 'vote_count DESC, i.published_at DESC';
    // BR11 : les idées épinglées apparaissent avant les idées normales
    const rows = q(`${IDEA_SELECT} WHERE ${where.join(' AND ')} ORDER BY i.is_featured DESC, ${order}`).all(...params);
    return { ideas: rows.map(formatIdea) };
  });

  route('GET', '/api/ideas/:id', (ctx) => {
    const idea = getIdea(ctx.params.id, ctx.user?.id || 0);
    if (!canView(idea, ctx.user)) fail(404, 'Idée introuvable.');
    const comments = q(`SELECT c.*, u.username, u.full_name, u.avatar_url FROM comments c JOIN users u ON u.id = c.user_id
                        WHERE c.idea_id = ? ORDER BY c.created_at ASC, c.id ASC`).all(idea.id);
    return { idea, comments };
  });

  // ---------- Idées : membre ----------
  route('POST', '/api/ideas', (ctx) => {
    requireUser(ctx);
    const { title, description, category } = validateIdea(ctx.body);
    // BR03 : toute nouvelle idée commence en attente (le statut envoyé par le client est ignoré)
    const r = q("INSERT INTO ideas (user_id, title, description, category, status) VALUES (?, ?, ?, ?, 'pending')")
      .run(ctx.user.id, title, description, category);
    return [201, { idea: getIdea(Number(r.lastInsertRowid), ctx.user.id) }];
  });

  route('GET', '/api/my/ideas', (ctx) => {
    requireUser(ctx);
    const rows = q(`${IDEA_SELECT} WHERE i.user_id = ? ORDER BY i.updated_at DESC`).all(ctx.user.id, ctx.user.id);
    return { ideas: rows.map(formatIdea) };
  });

  route('PUT', '/api/ideas/:id', (ctx) => {
    requireUser(ctx);
    const idea = getIdea(ctx.params.id);
    if (!idea) fail(404, 'Idée introuvable.');
    if (idea.user_id !== ctx.user.id) fail(403, 'Vous ne pouvez modifier que vos propres idées.'); // BR08
    if (idea.status === 'archived') fail(400, 'Une idée archivée ne peut pas être modifiée.');
    const { title, description, category } = validateIdea(ctx.body);
    // BR13 / BR14 : toute modification renvoie l'idée en attente, la retire du flux et de l'épinglage
    q(`UPDATE ideas SET title = ?, description = ?, category = ?, status = 'pending', is_featured = 0,
       rejection_reason = NULL, published_at = NULL, updated_at = ? WHERE id = ?`)
      .run(title, description, category, now(), idea.id);
    return { idea: getIdea(idea.id, ctx.user.id) };
  });

  route('DELETE', '/api/ideas/:id', (ctx) => {
    requireUser(ctx);
    const idea = getIdea(ctx.params.id);
    if (!idea) fail(404, 'Idée introuvable.');
    if (idea.user_id !== ctx.user.id && ctx.user.role !== 'admin') fail(403, 'Vous ne pouvez retirer que vos propres idées.'); // BR08
    q('DELETE FROM ideas WHERE id = ?').run(idea.id);
    return { ok: true };
  });

  // ---------- Votes ----------
  const interactable = (ctx) => {
    requireUser(ctx);
    const idea = getIdea(ctx.params.id);
    if (!canView(idea, ctx.user)) fail(404, 'Idée introuvable.');
    if (idea.status !== 'approved') fail(400, 'Seules les idées publiées peuvent recevoir des votes ou des commentaires.'); // BR15
    return idea;
  };
  route('POST', '/api/ideas/:id/vote', (ctx) => {
    const idea = interactable(ctx);
    q('INSERT OR IGNORE INTO votes (user_id, idea_id) VALUES (?, ?)').run(ctx.user.id, idea.id); // BR06
    return { idea: getIdea(idea.id, ctx.user.id) };
  });
  route('DELETE', '/api/ideas/:id/vote', (ctx) => { // BR07
    requireUser(ctx);
    const idea = getIdea(ctx.params.id);
    if (!canView(idea, ctx.user)) fail(404, 'Idée introuvable.');
    q('DELETE FROM votes WHERE user_id = ? AND idea_id = ?').run(ctx.user.id, idea.id);
    return { idea: getIdea(idea.id, ctx.user.id) };
  });

  // ---------- Commentaires ----------
  route('POST', '/api/ideas/:id/comments', (ctx) => {
    const idea = interactable(ctx);
    const content = str(ctx.body.content, 'Commentaire', { max: 2000 });
    const r = q('INSERT INTO comments (user_id, idea_id, content) VALUES (?, ?, ?)').run(ctx.user.id, idea.id, content);
    return [201, { comment: q('SELECT * FROM comments WHERE id = ?').get(r.lastInsertRowid) }];
  });
  const ownComment = (ctx, allowAdmin) => {
    requireUser(ctx);
    const c = q('SELECT * FROM comments WHERE id = ?').get(ctx.params.id) || fail(404, 'Commentaire introuvable.');
    if (c.user_id !== ctx.user.id && !(allowAdmin && ctx.user.role === 'admin')) fail(403, 'Vous ne pouvez modifier que vos propres commentaires.');
    return c;
  };
  route('PUT', '/api/comments/:id', (ctx) => {
    const c = ownComment(ctx, false);
    const content = str(ctx.body.content, 'Commentaire', { max: 2000 });
    q('UPDATE comments SET content = ?, updated_at = ? WHERE id = ?').run(content, now(), c.id);
    return { comment: q('SELECT * FROM comments WHERE id = ?').get(c.id) };
  });
  route('DELETE', '/api/comments/:id', (ctx) => {
    const c = ownComment(ctx, true); // l'admin peut modérer
    q('DELETE FROM comments WHERE id = ?').run(c.id);
    return { ok: true };
  });

  // ---------- Administration ----------
  route('GET', '/api/admin/ideas', (ctx) => {
    requireAdmin(ctx);
    const status = ctx.query.status || 'pending';
    const rows = status === 'all'
      ? q(`${IDEA_SELECT} ORDER BY i.updated_at DESC`).all(ctx.user.id)
      : q(`${IDEA_SELECT} WHERE i.status = ? ORDER BY i.is_featured DESC, i.updated_at DESC`).all(ctx.user.id, status);
    const counts = Object.fromEntries(q('SELECT status, COUNT(*) AS n FROM ideas GROUP BY status').all().map((r) => [r.status, r.n]));
    return { ideas: rows.map(formatIdea), counts };
  });
  const adminIdea = (ctx) => { requireAdmin(ctx); return getIdea(ctx.params.id) || fail(404, 'Idée introuvable.'); };

  route('POST', '/api/admin/ideas/:id/approve', (ctx) => { // BR09
    const idea = adminIdea(ctx);
    if (idea.status === 'approved') fail(400, 'Cette idée est déjà publiée.');
    q(`UPDATE ideas SET status = 'approved', rejection_reason = NULL, published_at = ?, updated_at = ? WHERE id = ?`).run(now(), now(), idea.id);
    return { idea: getIdea(idea.id) };
  });
  route('POST', '/api/admin/ideas/:id/reject', (ctx) => { // BR09 / BR12
    const idea = adminIdea(ctx);
    const reason = str(ctx.body.reason, 'Motif du rejet', { min: 3, max: 1000 });
    q(`UPDATE ideas SET status = 'rejected', is_featured = 0, rejection_reason = ?, published_at = NULL, updated_at = ? WHERE id = ?`).run(reason, now(), idea.id);
    return { idea: getIdea(idea.id) };
  });
  route('POST', '/api/admin/ideas/:id/feature', (ctx) => { // BR10
    const idea = adminIdea(ctx);
    const featured = !!ctx.body.featured;
    if (featured && idea.status !== 'approved') fail(400, 'Seules les idées approuvées peuvent être épinglées.');
    q('UPDATE ideas SET is_featured = ? WHERE id = ?').run(featured ? 1 : 0, idea.id);
    return { idea: getIdea(idea.id) };
  });
  route('POST', '/api/admin/ideas/:id/archive', (ctx) => {
    const idea = adminIdea(ctx);
    q(`UPDATE ideas SET status = 'archived', is_featured = 0, updated_at = ? WHERE id = ?`).run(now(), idea.id);
    return { idea: getIdea(idea.id) };
  });
  route('GET', '/api/admin/comments', (ctx) => {
    requireAdmin(ctx);
    const comments = q(`SELECT c.*, u.username, i.title AS idea_title FROM comments c
      JOIN users u ON u.id = c.user_id JOIN ideas i ON i.id = c.idea_id ORDER BY c.created_at DESC, c.id DESC LIMIT 200`).all();
    return { comments };
  });

  // ---------- Serveur HTTP ----------
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon' };

  function serveStatic(res, pathname) {
    let base = PUBLIC_DIR, rel = pathname;
    if (pathname.startsWith('/uploads/')) { base = uploadDir; rel = pathname.slice('/uploads'.length); }
    const file = path.normalize(path.join(base, decodeURIComponent(rel)));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    fs.stat(file, (err, st) => {
      const target = !err && st.isFile() ? file : (base === PUBLIC_DIR ? path.join(PUBLIC_DIR, 'index.html') : null);
      if (!target) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
      fs.createReadStream(target).pipe(res);
    });
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 4 * 1024 * 1024) { reject(new HttpError(413, 'Requête trop volumineuse.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'JSON invalide.')); }
      });
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    try {
      const match = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!match) fail(404, 'Route inconnue.');
      const values = url.pathname.match(match.re).slice(1);
      const ctx = {
        req, res, user: currentUser(req), query: Object.fromEntries(url.searchParams),
        params: Object.fromEntries(match.keys.map((k, i) => [k, Number(values[i])])),
        body: ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {},
      };
      const out = match.handler(ctx);
      Array.isArray(out) ? send(out[0], out[1]) : send(200, out);
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      if (String(e.message).includes('UNIQUE')) return send(409, { error: 'Cette valeur existe déjà.' });
      console.error(e);
      send(500, { error: 'Erreur interne du serveur.' });
    }
  });
  server.db = db;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`IdeaHub en ligne sur http://localhost:${port}`));
}

module.exports = { createApp };
