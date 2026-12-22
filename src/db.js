const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_QUESTIONS = [
  {
    questionText: 'What phone brand do I like?',
    options: ['Oppo', 'Vivo', 'Samsung', 'Iphone'],
    correctIndex: 2,
  },
  {
    questionText: 'What pet animal do I like?',
    options: ['dogs', 'cats', 'rabbit', 'parrot'],
    correctIndex: 0,
  },
  {
    questionText: 'What genre of movie do I like?',
    options: ['horror', 'psychological thriller', 'action', 'suspense mystery'],
    correctIndex: 1,
  },
  {
    questionText: 'What color do I like to wear?',
    options: ['white', 'black', 'blue', 'yellow'],
    correctIndex: 0,
  },
  {
    questionText: 'What subject did I enjoy the most in school?',
    options: ['Computer science', 'Maths', 'Science', 'English'],
    correctIndex: 1,
  },
  {
    questionText: 'What is my birth year?',
    options: ['2005', '2004', '2003', '2007'],
    correctIndex: 0,
  },
  {
    questionText: 'What physical game do I like the most?',
    options: ['badminton', 'basketball', 'cricket', 'football'],
    correctIndex: 0,
  },
  {
    questionText: 'Who do I listen to the most?',
    options: ['ed sheeran', 'adele', 'sam smith', 'maroon 5'],
    correctIndex: 1,
  },
  {
    questionText: 'What online game am I fond of?',
    options: ['chess', 'clash of clans', 'freefire', 'pubg'],
    correctIndex: 0,
  },
  {
    questionText: 'What offline music player do I use the most?',
    options: ['lark player', 'vlc media player', 'samsung music', 'mp3 player'],
    correctIndex: 0,
  },
  {
    questionText: 'Which superpower would I pick?',
    options: ['Teleportation', 'Time travel', 'Invisibility', 'Speaking every language'],
    correctIndex: 0,
  },
];

const DEFAULT_SETTINGS = {
  host_name: 'Aayush',
  quiz_title: 'How Well Do You Know Aayush?',
  quiz_description:
    'Think you know me best? Answer 10 random questions in under 3 minutes and see if you make the Top 5 leaderboard!',
  host_avatar: '/images/host.jpg',
};

const PRIVATE_SETTING_KEYS = new Set(['admin_password_hash']);

function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_text TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT NOT NULL,
      option_d TEXT NOT NULL,
      correct_index INTEGER NOT NULL CHECK(correct_index BETWEEN 0 AND 3),
      image_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quiz_sessions (
      id TEXT PRIMARY KEY,
      player_name TEXT NOT NULL,
      player_name_normalized TEXT NOT NULL,
      device_id TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      answers_json TEXT NOT NULL DEFAULT '[]',
      current_index INTEGER NOT NULL DEFAULT 0,
      started_at_ms INTEGER NOT NULL,
      question_started_at_ms INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      attempt_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT UNIQUE,
      player_name TEXT NOT NULL,
      player_name_normalized TEXT NOT NULL,
      device_id TEXT NOT NULL,
      score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 10),
      total_time_ms INTEGER NOT NULL,
      review_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_attempts_name ON attempts(player_name_normalized);
    CREATE INDEX IF NOT EXISTS idx_attempts_device ON attempts(device_id, created_at_ms);
    CREATE INDEX IF NOT EXISTS idx_sessions_device ON quiz_sessions(device_id, started_at_ms);
  `);

  seedDefaults(db);
  return db;
}

function seedDefaults(db) {
  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, value);
  }

  const countRow = db.prepare('SELECT COUNT(*) AS count FROM questions').get();
  if (countRow.count === 0) {
    const insertQuestion = db.prepare(`
      INSERT INTO questions (question_text, option_a, option_b, option_c, option_d, correct_index, image_url)
      VALUES (?, ?, ?, ?, ?, ?, '')
    `);
    db.exec('BEGIN');
    try {
      for (const q of DEFAULT_QUESTIONS) {
        insertQuestion.run(
          q.questionText,
          q.options[0],
          q.options[1],
          q.options[2],
          q.options[3],
          q.correctIndex
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const result = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (!PRIVATE_SETTING_KEYS.has(row.key)) {
      result[row.key] = row.value;
    }
  }
  return result;
}

function hasCustomAdminPassword(db) {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'admin_password_hash'")
    .get();
  return Boolean(row && row.value);
}

module.exports = {
  createDatabase,
  getSettings,
  hasCustomAdminPassword,
  DEFAULT_QUESTIONS,
  DEFAULT_SETTINGS,
};
