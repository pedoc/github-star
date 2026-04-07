const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'github-stars.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');

function hasColumn(tableName, columnName) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return columns.some((col) => col.name === columnName);
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  last_full_sync_at TEXT,
  last_starred_at TEXT,
  synced_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_login TEXT NOT NULL,
  html_url TEXT NOT NULL,
  description TEXT,
  language TEXT,
  stargazers_count INTEGER NOT NULL DEFAULT 0,
  forks_count INTEGER NOT NULL DEFAULT 0,
  open_issues_count INTEGER NOT NULL DEFAULT 0,
  watchers_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  updated_at TEXT,
  pushed_at TEXT
);

CREATE TABLE IF NOT EXISTS user_stars (
  username TEXT NOT NULL,
  repo_id INTEGER NOT NULL,
  starred_at TEXT NOT NULL,
  PRIMARY KEY (username, repo_id),
  FOREIGN KEY (repo_id) REFERENCES repos(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_stars_username_starred_at ON user_stars(username, starred_at DESC);
CREATE INDEX IF NOT EXISTS idx_repos_language ON repos(language);
CREATE INDEX IF NOT EXISTS idx_repos_stargazers_count ON repos(stargazers_count);
CREATE INDEX IF NOT EXISTS idx_user_stars_username_nocase_repo ON user_stars(username COLLATE NOCASE, repo_id);
CREATE INDEX IF NOT EXISTS idx_user_stars_repo_username_nocase ON user_stars(repo_id, username COLLATE NOCASE);
`);

if (!hasColumn('users', 'last_starred_at')) {
  db.exec('ALTER TABLE users ADD COLUMN last_starred_at TEXT');
}

module.exports = db;
