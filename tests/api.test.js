// Fake values used only by the tests
process.env.ADMIN_PASSWORD = 'test-only-password';
process.env.SESSION_SECRET = 'test-only-session-secret';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const { getScoreMessage, compareAttempts } = require('../src/ranking');

async function startTestServer(options = {}) {
  const { app, db, adminPath, adminApiBase } = createApp({ dbPath: ':memory:', ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    db,
    adminPath,
    adminApiBase,
    baseUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

async function reqJson(baseUrl, path, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (init.body && typeof init.body !== 'string') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(init.body);
  }
  const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

describe('How Well Do You Know Me? Quiz API', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('seeds host settings, host avatar, and at least 10 questions on home endpoint', async () => {
    const res = await reqJson(ctx.baseUrl, '/api/home');
    assert.equal(res.status, 200);
    assert.equal(res.data.quizAvailable, true);
    assert.equal(res.data.quizSize, 10);
    assert.equal(res.data.questionTimeLimitSec, 15);
    assert.equal(res.data.settings.host_name, 'Aayush');
    assert.equal(res.data.settings.host_avatar, '/images/host.jpg');
    assert.equal('admin_password_hash' in res.data.settings, false);
    assert.ok(res.data.questionCount >= 10, `Expected >=10 seeded questions, got ${res.data.questionCount}`);
  });

  it('validates nickname length and filters inappropriate nicknames', async () => {
    const tooShort = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'A', deviceId: 'dev_test_001' },
    });
    assert.equal(tooShort.status, 400);

    const tooLong = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'A'.repeat(21), deviceId: 'dev_test_001' },
    });
    assert.equal(tooLong.status, 400);

    const profane = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'bad_f4ggot_1', deviceId: 'dev_test_001' },
    });
    assert.equal(profane.status, 400);
  });

  it('never leaks correct answers before or after completion and blocks going back', async () => {
    const start = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'Maya', deviceId: 'dev_maya_001' },
    });
    assert.equal(start.status, 201);
    assert.equal(start.data.totalQuestions, 10);
    assert.equal(start.data.question.options.length, 4);
    assert.equal('correctIndex' in start.data.question, false);
    assert.equal('correctShuffledIndex' in start.data.question, false);

    // Mid-quiz resume returns same question and remainingMs
    const resume = await reqJson(ctx.baseUrl, `/api/quiz/${start.data.sessionId}`);
    assert.equal(resume.status, 200);
    assert.equal(resume.data.currentIndex, 0);
    assert.ok(resume.data.remainingMs <= 15000 && resume.data.remainingMs >= 0);
    assert.equal('correctIndex' in resume.data.question, false);

    // Abandoned quiz is not in leaderboard
    const lbBefore = await reqJson(ctx.baseUrl, '/api/leaderboard');
    assert.equal(lbBefore.data.leaderboard.length, 0);

    // Submit answer 0
    const ans0 = await reqJson(ctx.baseUrl, `/api/quiz/${start.data.sessionId}/answer`, {
      method: 'POST',
      body: { questionIndex: 0, selectedIndex: 1 },
    });
    assert.equal(ans0.status, 200);
    assert.equal(ans0.data.completed, false);
    assert.equal(ans0.data.currentIndex, 1);
    assert.equal('isCorrect' in ans0.data, false);

    // Trying to go back to questionIndex 0 is rejected
    const goBack = await reqJson(ctx.baseUrl, `/api/quiz/${start.data.sessionId}/answer`, {
      method: 'POST',
      body: { questionIndex: 0, selectedIndex: 2 },
    });
    assert.equal(goBack.status, 409);

    // Finish remaining 9 questions (including a timeout on index 1)
    let finalRes = null;
    for (let i = 1; i < 10; i += 1) {
      const payload = i === 1 ? { questionIndex: i, selectedIndex: null } : { questionIndex: i, selectedIndex: 0 };
      finalRes = await reqJson(ctx.baseUrl, `/api/quiz/${start.data.sessionId}/answer`, {
        method: 'POST',
        body: payload,
      });
      assert.equal(finalRes.status, 200);
    }

    assert.equal(finalRes.data.completed, true);
    assert.ok(finalRes.data.attemptId > 0);

    const result = await reqJson(ctx.baseUrl, `/api/results/${finalRes.data.attemptId}`);
    assert.equal(result.status, 200);
    assert.equal(result.data.playerName, 'Maya');
    assert.equal(result.data.rank, 1);
    assert.equal('review' in result.data, false);
    assert.equal(result.data.responses.length, 10);
    assert.equal(result.data.responses[1].timedOut, true);
    assert.equal(result.data.responses[1].selectedText, null);
    for (const item of result.data.responses) {
      assert.equal('correctIndex' in item, false);
      assert.equal('isCorrect' in item, false);
      assert.equal('options' in item, false);
    }
  });

  it('enforces ranking tie-breakers, best-score-per-name, and top 5 limit', async () => {
    assert.equal(getScoreMessage(10), 'Best friend level!');
    assert.equal(getScoreMessage(9), 'Best friend level!');
    assert.equal(getScoreMessage(7), 'You know them well!');
    assert.equal(getScoreMessage(4), 'Not bad, room to improve.');
    assert.equal(getScoreMessage(1), 'Have you even met?');

    assert.ok(
      compareAttempts(
        { id: 2, score: 8, totalTimeMs: 25000, createdAtMs: 200 },
        { id: 1, score: 8, totalTimeMs: 30000, createdAtMs: 100 }
      ) < 0
    );
    assert.ok(
      compareAttempts(
        { id: 1, score: 8, totalTimeMs: 25000, createdAtMs: 100 },
        { id: 2, score: 8, totalTimeMs: 25000, createdAtMs: 200 }
      ) < 0
    );

    const insert = ctx.db.prepare(`
      INSERT INTO attempts (session_id, player_name, player_name_normalized, device_id, score, total_time_ms, review_json, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, '[]', ?)
    `);
    insert.run('s1', 'Alice', 'alice', 'd1', 9, 40000, 1000);
    insert.run('s2', 'Alice', 'alice', 'd1', 6, 20000, 2000);
    insert.run('s3', 'Bob', 'bob', 'd2', 9, 32000, 3000);
    insert.run('s4', 'Cara', 'cara', 'd3', 8, 25000, 4000);
    insert.run('s5', 'Dan', 'dan', 'd4', 8, 25000, 5000);
    insert.run('s6', 'Eve', 'eve', 'd5', 7, 30000, 6000);
    insert.run('s7', 'Frank', 'frank', 'd6', 5, 30000, 7000);

    const lb = await reqJson(ctx.baseUrl, '/api/leaderboard');
    assert.equal(lb.status, 200);
    assert.equal(lb.data.totalPlayers, 6);
    assert.equal(lb.data.leaderboard.length, 5);
    assert.deepEqual(
      lb.data.leaderboard.map((r) => [r.rank, r.playerName, r.score]),
      [
        [1, 'Bob', 9],
        [2, 'Alice', 9],
        [3, 'Cara', 8],
        [4, 'Dan', 8],
        [5, 'Eve', 7],
      ]
    );
  });

  it('handles duplicate nickname warning across devices', async () => {
    ctx.db
      .prepare(
        `INSERT INTO attempts (session_id, player_name, player_name_normalized, device_id, score, total_time_ms, review_json, created_at_ms)
         VALUES ('s_sam', 'Sam', 'sam', 'dev_original', 8, 30000, '[]', ?)`
      )
      .run(Date.now());

    const taken = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'Sam', deviceId: 'dev_other_person' },
    });
    assert.equal(taken.status, 409);
    assert.equal(taken.data.code, 'NAME_TAKEN');
    assert.equal(taken.data.suggestedName, 'Sam2');

    const confirmed = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'Sam', deviceId: 'dev_other_person', confirmSameName: true },
    });
    assert.equal(confirmed.status, 201);
  });

  it('enforces rate limit on excessive submissions from one device', async () => {
    await ctx.close();
    ctx = await startTestServer({ rateLimit: { maxAttemptsPerWindow: 2, rateWindowMs: 60_000 } });

    const insert = ctx.db.prepare(`
      INSERT INTO attempts (session_id, player_name, player_name_normalized, device_id, score, total_time_ms, review_json, created_at_ms)
      VALUES (?, 'Spammer', 'spammer', 'dev_spam', 5, 10000, '[]', ?)
    `);
    insert.run('sp1', Date.now());
    insert.run('sp2', Date.now());

    const blocked = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'Spammer', deviceId: 'dev_spam' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.code, 'RATE_LIMITED');
  });

  it('supports secret admin path, question CRUD, <10 question disabling, and leaderboard reset', async () => {
    const badLogin = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: 'wrong' },
    });
    assert.equal(badLogin.status, 401);

    const login = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: process.env.ADMIN_PASSWORD },
    });
    assert.equal(login.status, 200);
    const token = login.data.token;

    const created = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/questions`, {
      method: 'POST',
      headers: { 'X-Admin-Token': token },
      body: {
        questionText: 'Custom host question?',
        options: ['One', 'Two', 'Three', 'Four'],
        correctIndex: 2,
        imageUrl: '',
      },
    });
    assert.equal(created.status, 201);

    const updated = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/questions/${created.data.id}`, {
      method: 'PUT',
      headers: { 'X-Admin-Token': token },
      body: {
        questionText: 'Updated host question?',
        options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
        correctIndex: 1,
        imageUrl: '',
      },
    });
    assert.equal(updated.status, 200);

    const deleted = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/questions/${created.data.id}`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': token },
    });
    assert.equal(deleted.status, 200);

    ctx.db.prepare('DELETE FROM questions WHERE id > 9').run();
    const home = await reqJson(ctx.baseUrl, '/api/home');
    assert.equal(home.data.quizAvailable, false);

    const startDisabled = await reqJson(ctx.baseUrl, '/api/quiz/start', {
      method: 'POST',
      body: { name: 'Tester', deviceId: 'dev_tester' },
    });
    assert.equal(startDisabled.status, 503);
    assert.equal(startDisabled.data.code, 'QUIZ_DISABLED');

    ctx.db
      .prepare(
        `INSERT INTO attempts (session_id, player_name, player_name_normalized, device_id, score, total_time_ms, review_json, created_at_ms)
         VALUES ('r1', 'Nina', 'nina', 'd9', 10, 20000, '[]', ?)`
      )
      .run(Date.now());
    const reset = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/leaderboard`, {
      method: 'DELETE',
      headers: { 'X-Admin-Token': token },
    });
    assert.equal(reset.status, 200);

    const lbAfter = await reqJson(ctx.baseUrl, '/api/leaderboard');
    assert.equal(lbAfter.data.leaderboard.length, 0);
  });

  it('supports admin password change, brute-force protection, and hides password hash', async () => {
    const defaultPw = process.env.ADMIN_PASSWORD;
    const login = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: defaultPw },
    });
    assert.equal(login.status, 200);
    const token = login.data.token;

    const wrongCurr = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/password`, {
      method: 'PUT',
      headers: { 'X-Admin-Token': token },
      body: { currentPassword: 'not-right', newPassword: 'new-secret-password' },
    });
    assert.equal(wrongCurr.status, 401);

    const changed = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/password`, {
      method: 'PUT',
      headers: { 'X-Admin-Token': token },
      body: { currentPassword: defaultPw, newPassword: 'new-secret-password' },
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.updated, true);

    const dash = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/dashboard`, {
      headers: { 'X-Admin-Token': token },
    });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.hasCustomPassword, true);
    assert.equal('admin_password_hash' in dash.data.settings, false);

    const homeAfter = await reqJson(ctx.baseUrl, '/api/home');
    assert.equal('admin_password_hash' in homeAfter.data.settings, false);

    const oldLogin = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: defaultPw },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: 'new-secret-password' },
    });
    assert.equal(newLogin.status, 200);

    for (let i = 0; i < 5; i += 1) {
      const fail = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
        method: 'POST',
        body: { password: 'wrong-password' },
      });
      assert.equal(fail.status, 401);
    }
    const locked = await reqJson(ctx.baseUrl, `${ctx.adminApiBase}/login`, {
      method: 'POST',
      body: { password: 'new-secret-password' },
    });
    assert.equal(locked.status, 429);
  });

  it('blocks /admin with 404, keeps secret path out of public JS, and serves custom admin path', async () => {
    await ctx.close();
    ctx = await startTestServer({ adminPath: '/my-random-host-8821' });

    const admin404 = await fetch(`${ctx.baseUrl}/admin`);
    assert.equal(admin404.status, 404);

    const apiAdmin404 = await fetch(`${ctx.baseUrl}/api/admin/login`, { method: 'POST' });
    assert.equal(apiAdmin404.status, 404);

    for (const routePath of ['/', '/quiz', '/result', '/leaderboard']) {
      const res = await fetch(`${ctx.baseUrl}${routePath}`);
      assert.equal(res.status, 200, `Expected 200 for ${routePath}`);
      const html = await res.text();
      assert.ok(html.includes('id="app"'));
      assert.equal(html.includes('data-link="/admin"'), false);
      assert.equal(html.includes('my-random-host-8821'), false);
    }

    const secretAdminPage = await fetch(`${ctx.baseUrl}/my-random-host-8821`);
    assert.equal(secretAdminPage.status, 200);
    const adminHtml = await secretAdminPage.text();
    assert.ok(adminHtml.includes('/admin.js'));

    const publicJs = await (await fetch(`${ctx.baseUrl}/app.js`)).text();
    assert.equal(publicJs.includes('my-random-host-8821'), false);
    assert.equal(publicJs.includes('manage-7k3m9x4p'), false);

    const adminJs = await fetch(`${ctx.baseUrl}/admin.js`);
    assert.equal(adminJs.status, 200);

    const css = await fetch(`${ctx.baseUrl}/styles.css`);
    assert.equal(css.status, 200);

    const img = await fetch(`${ctx.baseUrl}/images/host.jpg`);
    assert.equal(img.status, 200);

    const health = await reqJson(ctx.baseUrl, '/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
  });
});