// Couche base de données : schéma, contraintes et données initiales.
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { hashPassword } = require('./security');

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS ideas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','archived')),
      is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0,1)),
      rejection_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (is_featured = 0 OR status = 'approved'),
      CHECK (status <> 'rejected' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
    );
    CREATE TABLE IF NOT EXISTS votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, idea_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Table technique : sessions de connexion (persistent après redémarrage)
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(status);
    CREATE INDEX IF NOT EXISTS idx_votes_idea ON votes(idea_id);
    CREATE INDEX IF NOT EXISTS idx_comments_idea ON comments(idea_id);
  `);
  return db;
}

// Le compte propriétaire est créé séparément de l'inscription publique.
function ensureAdmin(db, { username, email, password }) {
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin'").get();
  if (existing) return existing.id;
  const r = db.prepare(
    "INSERT INTO users (username, email, password_hash, full_name, role) VALUES (?, ?, ?, 'Administrateur', 'admin')"
  ).run(username, email, hashPassword(password));
  return Number(r.lastInsertRowid);
}

// Données d'exemple (section 12 du document de conception).
function seedDemo(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM ideas').get().n > 0) return;
  const ins = db.prepare('INSERT OR IGNORE INTO users (username, email, password_hash, full_name) VALUES (?, ?, ?, ?)');
  ins.run('ahmed', 'ahmed@example.com', hashPassword('password123'), 'Ahmed');
  ins.run('sara', 'sara@example.com', hashPassword('password123'), 'Sara');
  const id = (u) => db.prepare('SELECT id FROM users WHERE username = ?').get(u).id;
  const ahmed = id('ahmed'), sara = id('sara');
  const idea = db.prepare(`INSERT INTO ideas (user_id, title, description, category, status, rejection_reason, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const h = Number(idea.run(ahmed, 'Monthly Hackathon', 'Organiser un hackathon chaque mois pour travailler en équipe sur des projets concrets.', 'Event', 'approved', null, new Date().toISOString()).lastInsertRowid);
  idea.run(sara, 'Linux Workshop', 'Un atelier pratique pour découvrir Linux et la ligne de commande.', 'Event', 'pending', null, null);
  idea.run(ahmed, 'Tech Podcast', 'Lancer un podcast du club sur les actualités tech.', 'Project', 'rejected', 'Le club ne dispose pas encore du matériel audio nécessaire.', null);
  db.prepare('INSERT INTO votes (user_id, idea_id) VALUES (?, ?)').run(ahmed, h);
  db.prepare('INSERT INTO votes (user_id, idea_id) VALUES (?, ?)').run(sara, h);
  db.prepare('INSERT INTO comments (user_id, idea_id, content) VALUES (?, ?, ?)').run(sara, h, 'Great idea!');
  db.prepare('INSERT INTO comments (user_id, idea_id, content) VALUES (?, ?, ?)').run(ahmed, h, 'Thank you!');
}

module.exports = { openDatabase, ensureAdmin, seedDemo };
