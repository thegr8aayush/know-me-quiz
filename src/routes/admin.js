const express = require('express');
const { getSettings, hasCustomAdminPassword } = require('../db');
const { getRankedPlayers } = require('../ranking');
const {
  verifyAdminPassword,
  setAdminPasswordHash,
  signAdminToken,
  requireAdmin,
} = require('../auth');

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function validateImageUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\/\S+$/i.test(trimmed) || trimmed.startsWith('/')) {
    return trimmed;
  }
  return null;
}

function validateQuestionPayload(body) {
  const questionText = typeof body?.questionText === 'string' ? body.questionText.trim() : '';
  if (questionText.length < 3 || questionText.length > 300) {
    return { error: 'Question text must be between 3 and 300 characters.' };
  }

  const options = Array.isArray(body?.options)
    ? body.options.map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
    : [];

  if (options.length !== 4 || options.some((opt) => opt.length < 1 || opt.length > 140)) {
    return { error: 'All 4 answer options are required (1–140 characters each).' };
  }

  const uniqueCount = new Set(options.map((o) => o.toLowerCase())).size;
  if (uniqueCount < 4) {
    return { error: 'All 4 answer options must be distinct.' };
  }

  const correctIndex = Number(body?.correctIndex);
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
    return { error: 'Please mark which of the 4 options is correct.' };
  }

  const imageUrl = validateImageUrl(body?.imageUrl ?? '');
  if (imageUrl === null) {
    return { error: 'Optional image URL must start with http://, https://, or /.' };
  }

  return {
    questionText,
    options,
    correctIndex,
    imageUrl,
  };
}

function createAdminRouter(db) {
  const router = express.Router();
  const failedLogins = new Map();

  router.post('/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const record = failedLogins.get(ip);

    if (record && record.resetAt > now && record.count >= LOGIN_MAX_FAILURES) {
      return res.status(429).json({
        error: 'Too many failed login attempts. Please try again in 15 minutes.',
      });
    }

    const password = req.body?.password;
    if (!verifyAdminPassword(password, db)) {
      if (!record || record.resetAt <= now) {
        failedLogins.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      } else {
        record.count += 1;
      }
      return res.status(401).json({ error: 'Incorrect admin password.' });
    }

    failedLogins.delete(ip);
    const token = signAdminToken();
    return res.json({ token });
  });

  router.use(requireAdmin);

  router.get('/dashboard', (req, res) => {
    const settings = getSettings(db);
    const questions = db
      .prepare(
        `SELECT id, question_text, option_a, option_b, option_c, option_d, correct_index, image_url, created_at, updated_at
         FROM questions
         ORDER BY id DESC`
      )
      .all()
      .map((row) => ({
        id: row.id,
        questionText: row.question_text,
        options: [row.option_a, row.option_b, row.option_c, row.option_d],
        correctIndex: row.correct_index,
        imageUrl: row.image_url,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));

    const attempts = db
      .prepare(
        `SELECT id, player_name, score, total_time_ms, created_at
         FROM attempts
         ORDER BY id DESC
         LIMIT 200`
      )
      .all()
      .map((row) => ({
        id: row.id,
        playerName: row.player_name,
        score: row.score,
        totalTimeMs: row.total_time_ms,
        createdAt: row.created_at,
      }));

    const rankedPlayers = getRankedPlayers(db).map((p) => ({
      rank: p.rank,
      playerName: p.playerName,
      score: p.score,
      totalTimeMs: p.totalTimeMs,
      createdAt: p.createdAt,
    }));

    return res.json({
      settings,
      hasCustomPassword: hasCustomAdminPassword(db),
      questionCount: questions.length,
      minRequiredQuestions: 10,
      recommendedQuestions: 20,
      questions,
      rankedPlayers,
      attempts,
    });
  });

  router.put('/settings', (req, res) => {
    const hostName = typeof req.body?.host_name === 'string' ? req.body.host_name.trim() : '';
    const quizTitle = typeof req.body?.quiz_title === 'string' ? req.body.quiz_title.trim() : '';
    const quizDescription =
      typeof req.body?.quiz_description === 'string' ? req.body.quiz_description.trim() : '';
    const hostAvatar = validateImageUrl(req.body?.host_avatar ?? '');

    if (hostName.length < 1 || hostName.length > 40) {
      return res.status(400).json({ error: 'Host name must be 1–40 characters.' });
    }
    if (quizTitle.length < 3 || quizTitle.length > 80) {
      return res.status(400).json({ error: 'Quiz title must be 3–80 characters.' });
    }
    if (quizDescription.length < 5 || quizDescription.length > 300) {
      return res.status(400).json({ error: 'Quiz description must be 5–300 characters.' });
    }
    if (hostAvatar === null) {
      return res.status(400).json({ error: 'Host photo URL must start with http://, https://, or /.' });
    }

    const upsert = db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    );

    db.exec('BEGIN');
    try {
      upsert.run('host_name', hostName);
      upsert.run('quiz_title', quizTitle);
      upsert.run('quiz_description', quizDescription);
      upsert.run('host_avatar', hostAvatar);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return res.json({ settings: getSettings(db) });
  });

  router.put('/password', (req, res) => {
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;

    if (!verifyAdminPassword(currentPassword, db)) {
      return res.status(401).json({ error: 'Current admin password is incorrect.' });
    }

    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword.length > 100) {
      return res.status(400).json({ error: 'New password must be between 6 and 100 characters.' });
    }

    setAdminPasswordHash(db, newPassword);
    return res.json({ updated: true });
  });

  router.post('/questions', (req, res) => {
    const parsed = validateQuestionPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const result = db
      .prepare(
        `INSERT INTO questions (question_text, option_a, option_b, option_c, option_d, correct_index, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        parsed.questionText,
        parsed.options[0],
        parsed.options[1],
        parsed.options[2],
        parsed.options[3],
        parsed.correctIndex,
        parsed.imageUrl
      );

    return res.status(201).json({
      id: Number(result.lastInsertRowid),
      ...parsed,
    });
  });

  router.put('/questions/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid question ID.' });
    }

    const parsed = validateQuestionPayload(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const result = db
      .prepare(
        `UPDATE questions
         SET question_text = ?, option_a = ?, option_b = ?, option_c = ?, option_d = ?,
             correct_index = ?, image_url = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        parsed.questionText,
        parsed.options[0],
        parsed.options[1],
        parsed.options[2],
        parsed.options[3],
        parsed.correctIndex,
        parsed.imageUrl,
        id
      );

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    return res.json({ id, ...parsed });
  });

  router.delete('/questions/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid question ID.' });
    }

    const result = db.prepare('DELETE FROM questions WHERE id = ?').run(id);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    return res.json({ deleted: true, id });
  });

  router.delete('/leaderboard', (req, res) => {
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM attempts').run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return res.json({ reset: true });
  });

  return router;
}

module.exports = {
  createAdminRouter,
};
