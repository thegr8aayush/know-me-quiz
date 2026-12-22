const crypto = require('node:crypto');
const express = require('express');
const { getSettings } = require('../db');
const { validateNickname } = require('../profanity');
const {
  getRankedPlayers,
  getTopLeaderboard,
  getPlayerRankInfo,
  getScoreMessage,
} = require('../ranking');

const QUIZ_SIZE = 10;
const QUESTION_TIME_LIMIT_MS = 15_000;
const QUESTION_GRACE_MS = 1_500;

function shuffleOptions(options, correctIndex) {
  const tagged = options.map((text, idx) => ({
    text,
    isCorrect: idx === correctIndex,
  }));
  for (let i = tagged.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = tagged[i];
    tagged[i] = tagged[j];
    tagged[j] = tmp;
  }
  return {
    shuffledOptions: tagged.map((item) => item.text),
    correctShuffledIndex: tagged.findIndex((item) => item.isCorrect),
  };
}

function sanitizeDeviceId(rawDeviceId, req) {
  if (typeof rawDeviceId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(rawDeviceId.trim())) {
    return rawDeviceId.trim();
  }
  return `ip-${crypto.createHash('sha256').update(req.ip || 'unknown').digest('hex').slice(0, 16)}`;
}

function findSuggestedName(db, baseName) {
  const cleanBase = baseName.slice(0, 17);
  for (let num = 2; num <= 99; num += 1) {
    const candidate = `${cleanBase}${num}`.slice(0, 20);
    const exists = db
      .prepare('SELECT 1 FROM attempts WHERE player_name_normalized = ? LIMIT 1')
      .get(candidate.toLowerCase());
    if (!exists) return candidate;
  }
  return `${baseName.slice(0, 15)}${crypto.randomInt(100, 999)}`;
}

function toPublicQuestion(q, index) {
  return {
    index,
    questionText: q.questionText,
    imageUrl: q.imageUrl || '',
    options: q.shuffledOptions,
  };
}

function createPublicRouter(db, options = {}) {
  const router = express.Router();
  const maxAttemptsPerWindow = options.maxAttemptsPerWindow ?? 12;
  const rateWindowMs = options.rateWindowMs ?? 5 * 60 * 1000;

  router.get('/home', (req, res) => {
    const settings = getSettings(db);
    const row = db.prepare('SELECT COUNT(*) AS count FROM questions').get();
    const questionCount = row.count;
    const leaderboard = getTopLeaderboard(db, 5);

    res.json({
      settings,
      questionCount,
      quizSize: QUIZ_SIZE,
      questionTimeLimitSec: QUESTION_TIME_LIMIT_MS / 1000,
      quizAvailable: questionCount >= QUIZ_SIZE,
      topCount: leaderboard.length,
    });
  });

  router.get('/check-name', (req, res) => {
    const validation = validateNickname(req.query.name);
    if (!validation.valid) {
      return res.status(400).json({ valid: false, error: validation.error });
    }

    const deviceId = sanitizeDeviceId(req.query.deviceId, req);
    const existing = db
      .prepare('SELECT device_id FROM attempts WHERE player_name_normalized = ? LIMIT 1')
      .get(validation.normalized);

    if (!existing) {
      return res.json({
        valid: true,
        name: validation.name,
        nameTaken: false,
        returningPlayer: false,
      });
    }

    const sameDevice = db
      .prepare(
        'SELECT 1 FROM attempts WHERE player_name_normalized = ? AND device_id = ? LIMIT 1'
      )
      .get(validation.normalized, deviceId);

    if (sameDevice) {
      return res.json({
        valid: true,
        name: validation.name,
        nameTaken: false,
        returningPlayer: true,
      });
    }

    return res.json({
      valid: true,
      name: validation.name,
      nameTaken: true,
      returningPlayer: false,
      suggestedName: findSuggestedName(db, validation.name),
      message: `Someone already played as "${validation.name}". Pick another name, add a number, or continue if that was you.`,
    });
  });

  router.post('/quiz/start', (req, res) => {
    const validation = validateNickname(req.body?.name);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const deviceId = sanitizeDeviceId(req.body?.deviceId, req);
    const confirmSameName = Boolean(req.body?.confirmSameName);

    const countRow = db.prepare('SELECT COUNT(*) AS count FROM questions').get();
    if (countRow.count < QUIZ_SIZE) {
      return res.status(503).json({
        code: 'QUIZ_DISABLED',
        error: 'The quiz is temporarily unavailable while the host adds more questions.',
      });
    }

    const now = Date.now();
    const recentAttempts = db
      .prepare('SELECT COUNT(*) AS count FROM attempts WHERE device_id = ? AND created_at_ms > ?')
      .get(deviceId, now - rateWindowMs);

    if (recentAttempts.count >= maxAttemptsPerWindow) {
      return res.status(429).json({
        code: 'RATE_LIMITED',
        error: 'Too many quiz submissions from this device. Please wait a few minutes before playing again.',
      });
    }

    const existingAny = db
      .prepare('SELECT 1 FROM attempts WHERE player_name_normalized = ? LIMIT 1')
      .get(validation.normalized);

    if (existingAny && !confirmSameName) {
      const sameDevice = db
        .prepare(
          'SELECT 1 FROM attempts WHERE player_name_normalized = ? AND device_id = ? LIMIT 1'
        )
        .get(validation.normalized, deviceId);

      if (!sameDevice) {
        return res.status(409).json({
          code: 'NAME_TAKEN',
          suggestedName: findSuggestedName(db, validation.name),
          error: `"${validation.name}" is already on the leaderboard. Please pick another name or add a number.`,
        });
      }
    }

    const pickedRows = db
      .prepare(
        `SELECT id, question_text, option_a, option_b, option_c, option_d, correct_index, image_url
         FROM questions
         ORDER BY RANDOM()
         LIMIT ?`
      )
      .all(QUIZ_SIZE);

    if (pickedRows.length < QUIZ_SIZE) {
      return res.status(503).json({
        code: 'QUIZ_DISABLED',
        error: 'The quiz is temporarily unavailable while the host adds more questions.',
      });
    }

    const sessionQuestions = pickedRows.map((row) => {
      const { shuffledOptions, correctShuffledIndex } = shuffleOptions(
        [row.option_a, row.option_b, row.option_c, row.option_d],
        row.correct_index
      );
      return {
        questionId: row.id,
        questionText: row.question_text,
        imageUrl: row.image_url || '',
        shuffledOptions,
        correctShuffledIndex,
      };
    });

    const sessionId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO quiz_sessions (
        id, player_name, player_name_normalized, device_id,
        questions_json, answers_json, current_index,
        started_at_ms, question_started_at_ms
      ) VALUES (?, ?, ?, ?, ?, '[]', 0, ?, ?)`
    ).run(
      sessionId,
      validation.name,
      validation.normalized,
      deviceId,
      JSON.stringify(sessionQuestions),
      now,
      now
    );

    return res.status(201).json({
      sessionId,
      playerName: validation.name,
      totalQuestions: QUIZ_SIZE,
      currentIndex: 0,
      questionTimeLimitSec: QUESTION_TIME_LIMIT_MS / 1000,
      remainingMs: QUESTION_TIME_LIMIT_MS,
      question: toPublicQuestion(sessionQuestions[0], 0),
    });
  });

  router.get('/quiz/:sessionId', (req, res) => {
    const session = db
      .prepare('SELECT * FROM quiz_sessions WHERE id = ?')
      .get(req.params.sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Quiz session not found.' });
    }

    if (session.completed) {
      return res.json({
        completed: true,
        attemptId: session.attempt_id,
      });
    }

    const questions = JSON.parse(session.questions_json);
    const currentQ = questions[session.current_index];
    const elapsedMs = Math.max(0, Date.now() - session.question_started_at_ms);
    const remainingMs = Math.max(0, QUESTION_TIME_LIMIT_MS - elapsedMs);

    return res.json({
      completed: false,
      sessionId: session.id,
      playerName: session.player_name,
      totalQuestions: questions.length,
      currentIndex: session.current_index,
      questionTimeLimitSec: QUESTION_TIME_LIMIT_MS / 1000,
      remainingMs,
      question: toPublicQuestion(currentQ, session.current_index),
    });
  });

  router.post('/quiz/:sessionId/answer', (req, res) => {
    const session = db
      .prepare('SELECT * FROM quiz_sessions WHERE id = ?')
      .get(req.params.sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Quiz session not found.' });
    }

    if (session.completed) {
      return res.status(409).json({
        error: 'This quiz has already been completed.',
        completed: true,
        attemptId: session.attempt_id,
      });
    }

    const { questionIndex, selectedIndex } = req.body || {};
    if (questionIndex !== session.current_index) {
      return res.status(409).json({
        error: 'Question out of sync. Please refresh to resume.',
        expectedIndex: session.current_index,
      });
    }

    const questions = JSON.parse(session.questions_json);
    const answers = JSON.parse(session.answers_json);
    const currentQ = questions[session.current_index];
    const now = Date.now();
    const rawElapsedMs = Math.max(0, now - session.question_started_at_ms);

    const isExplicitTimeout = selectedIndex === null || selectedIndex === undefined;
    const isExpired = rawElapsedMs > QUESTION_TIME_LIMIT_MS + QUESTION_GRACE_MS;

    let finalSelectedIndex = null;
    let timedOut = false;
    let isCorrect = false;
    let timeSpentMs = QUESTION_TIME_LIMIT_MS;

    if (isExplicitTimeout || isExpired) {
      timedOut = true;
    } else {
      if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > 3) {
        return res.status(400).json({ error: 'Selected option must be between 0 and 3.' });
      }
      finalSelectedIndex = selectedIndex;
      isCorrect = selectedIndex === currentQ.correctShuffledIndex;
      timeSpentMs = Math.min(QUESTION_TIME_LIMIT_MS, Math.max(50, rawElapsedMs));
    }

    answers.push({
      questionIndex: session.current_index,
      selectedIndex: finalSelectedIndex,
      timedOut,
      isCorrect,
      timeSpentMs,
    });

    const nextIndex = session.current_index + 1;

    if (nextIndex < questions.length) {
      db.prepare(
        `UPDATE quiz_sessions
         SET answers_json = ?, current_index = ?, question_started_at_ms = ?
         WHERE id = ?`
      ).run(JSON.stringify(answers), nextIndex, now, session.id);

      return res.json({
        completed: false,
        totalQuestions: questions.length,
        currentIndex: nextIndex,
        questionTimeLimitSec: QUESTION_TIME_LIMIT_MS / 1000,
        remainingMs: QUESTION_TIME_LIMIT_MS,
        question: toPublicQuestion(questions[nextIndex], nextIndex),
      });
    }

    const score = answers.filter((a) => a.isCorrect).length;
    const totalTimeMs = answers.reduce((sum, a) => sum + a.timeSpentMs, 0);
    const review = questions.map((q, idx) => {
      const ans = answers[idx];
      return {
        questionNumber: idx + 1,
        questionText: q.questionText,
        imageUrl: q.imageUrl || '',
        options: q.shuffledOptions,
        selectedIndex: ans.selectedIndex,
        correctIndex: q.correctShuffledIndex,
        isCorrect: ans.isCorrect,
        timedOut: ans.timedOut,
        timeSpentMs: ans.timeSpentMs,
      };
    });

    let attemptId;
    db.exec('BEGIN');
    try {
      const insertRes = db
        .prepare(
          `INSERT INTO attempts (
            session_id, player_name, player_name_normalized, device_id,
            score, total_time_ms, review_json, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          session.id,
          session.player_name,
          session.player_name_normalized,
          session.device_id,
          score,
          totalTimeMs,
          JSON.stringify(review),
          now
        );

      attemptId = Number(insertRes.lastInsertRowid);

      db.prepare(
        `UPDATE quiz_sessions
         SET answers_json = ?, current_index = ?, completed = 1, attempt_id = ?
         WHERE id = ?`
      ).run(JSON.stringify(answers), nextIndex, attemptId, session.id);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return res.json({
      completed: true,
      attemptId,
    });
  });

  router.get('/results/:attemptId', (req, res) => {
    const attemptId = Number(req.params.attemptId);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res.status(400).json({ error: 'Invalid attempt ID.' });
    }

    const attempt = db.prepare('SELECT * FROM attempts WHERE id = ?').get(attemptId);
    if (!attempt) {
      return res.status(404).json({ error: 'Result not found.' });
    }

    const rankInfo = getPlayerRankInfo(db, attempt.player_name_normalized);
    const rawReview = JSON.parse(attempt.review_json);
    const sanitizedResponses = rawReview.map((item) => ({
      questionNumber: item.questionNumber,
      questionText: item.questionText,
      selectedText:
        item.timedOut || item.selectedIndex === null
          ? null
          : item.options[item.selectedIndex] ?? null,
      timedOut: Boolean(item.timedOut),
    }));

    return res.json({
      attemptId: attempt.id,
      playerName: attempt.player_name,
      score: attempt.score,
      maxScore: QUIZ_SIZE,
      message: getScoreMessage(attempt.score),
      totalTimeMs: attempt.total_time_ms,
      createdAt: attempt.created_at,
      rank: rankInfo.rank,
      totalPlayers: rankInfo.totalPlayers,
      bestScore: rankInfo.bestAttempt ? rankInfo.bestAttempt.score : attempt.score,
      bestTimeMs: rankInfo.bestAttempt ? rankInfo.bestAttempt.totalTimeMs : attempt.total_time_ms,
      responses: sanitizedResponses,
    });
  });

  router.get('/leaderboard', (req, res) => {
    const allRanked = getRankedPlayers(db);
    const top5 = allRanked.slice(0, 5).map((row) => ({
      rank: row.rank,
      playerName: row.playerName,
      score: row.score,
      totalTimeMs: row.totalTimeMs,
      createdAt: row.createdAt,
    }));

    return res.json({
      leaderboard: top5,
      totalPlayers: allRanked.length,
    });
  });

  return router;
}

module.exports = {
  createPublicRouter,
  QUIZ_SIZE,
  QUESTION_TIME_LIMIT_MS,
};
