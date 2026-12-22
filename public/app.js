(() => {
  const appEl = document.getElementById('app');
  const navBrandEl = document.getElementById('nav-brand-text');
  const toastRegionEl = document.getElementById('toast-region');

  const STORAGE = {
    deviceId: 'knowMeDeviceId',
    sessionId: 'knowMeActiveSessionId',
    playerName: 'knowMePlayerName',
  };

  let quizTimerHandle = null;
  let submittingAnswer = false;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getDeviceId() {
    let id = localStorage.getItem(STORAGE.deviceId);
    if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      const rand = crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
      id = `dev_${rand}`.slice(0, 40);
      localStorage.setItem(STORAGE.deviceId, id);
    }
    return id;
  }

  function formatSeconds(ms) {
    const secs = Math.max(0, ms) / 1000;
    return `${secs.toFixed(1)}s`;
  }

  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    toastRegionEl.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 2600);
  }

  function clearQuizTimer() {
    if (quizTimerHandle) {
      clearInterval(quizTimerHandle);
      quizTimerHandle = null;
    }
  }

  function defaultAvatarSvg() {
    return `
      <svg viewBox="0 0 120 120" width="96" height="96" aria-hidden="true">
        <defs>
          <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#ff8e53" />
            <stop offset="100%" stop-color="#ff5a36" />
          </linearGradient>
        </defs>
        <rect width="120" height="120" fill="url(#bgGrad)" />
        <circle cx="60" cy="46" r="22" fill="#ffe0c8" />
        <path d="M36 44c0-16 12-26 24-26s24 10 24 26c-4-10-12-14-24-14s-20 4-24 14z" fill="#27272a" />
        <circle cx="52" cy="47" r="2.8" fill="#18181b" />
        <circle cx="68" cy="47" r="2.8" fill="#18181b" />
        <path d="M52 56c3 4 13 4 16 0" fill="none" stroke="#18181b" stroke-width="2.8" stroke-linecap="round" />
        <path d="M24 118c4-22 18-34 36-34s32 12 36 34z" fill="#fff7ed" />
      </svg>
    `;
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function updateNavHighlight(pathname) {
    document.querySelectorAll('.nav-link').forEach((link) => {
      const target = link.getAttribute('data-link');
      link.classList.toggle('active', target === pathname);
    });
  }

  function navigate(path, { replace = false } = {}) {
    clearQuizTimer();
    if (replace) {
      window.history.replaceState({}, '', path);
    } else {
      window.history.pushState({}, '', path);
    }
    renderRoute();
  }

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(link.getAttribute('data-link'));
  });

  window.addEventListener('popstate', () => {
    clearQuizTimer();
    renderRoute();
  });

  // ---------------- HOME VIEW ----------------
  async function renderHome() {
    appEl.innerHTML = `<div class="card loading-card"><div class="spinner"></div><p>Loading quiz...</p></div>`;
    const { ok, data } = await apiFetch('/api/home');
    if (!ok) {
      appEl.innerHTML = `<div class="card"><div class="banner banner-error">Failed to load quiz details. Please refresh.</div></div>`;
      return;
    }

    const { settings, quizAvailable, quizSize, questionTimeLimitSec } = data;
    if (settings?.quiz_title) {
      document.title = settings.quiz_title;
      navBrandEl.textContent = settings.quiz_title;
    }

    const activeSessionId = localStorage.getItem(STORAGE.sessionId);
    const savedName = localStorage.getItem(STORAGE.playerName) || '';

    const avatarHtml = settings.host_avatar
      ? `<img src="${escapeHtml(settings.host_avatar)}" alt="${escapeHtml(settings.host_name)}" onerror="this.parentElement.innerHTML='${escapeHtml(defaultAvatarSvg()).replace(/"/g, '&quot;')}'" />`
      : defaultAvatarSvg();

    appEl.innerHTML = `
      <section class="card hero">
        <div class="avatar-wrap">${avatarHtml}</div>
        <h1 class="hero-title">${escapeHtml(settings.quiz_title)}</h1>
        <p class="hero-desc">${escapeHtml(settings.quiz_description)}</p>
        <div class="pill-row">
          <span class="pill">${quizSize} Random Questions</span>
          <span class="pill">${questionTimeLimitSec}s Per Question</span>
          <span class="pill">Top 5 Leaderboard</span>
        </div>

        ${
          activeSessionId
            ? `<div class="banner banner-info" style="margin-bottom: 16px; text-align: left;">
                <strong>Quiz in progress!</strong> You have an unfinished quiz session.
                <div class="conflict-actions">
                  <button type="button" id="resume-quiz-btn" class="btn btn-primary btn-sm">Resume Quiz</button>
                  <button type="button" id="discard-quiz-btn" class="btn btn-secondary btn-sm">Start Fresh</button>
                </div>
              </div>`
            : ''
        }

        ${
          !quizAvailable
            ? `<div class="banner banner-warn" style="margin-bottom: 16px;">
                <strong>Quiz temporarily unavailable.</strong> The host needs at least ${quizSize} questions in the bank before players can start.
              </div>`
            : ''
        }

        <form id="start-form" class="form-stack" novalidate>
          <div>
            <label class="field-label" for="nickname-input">
              <span>Your Name or Nickname</span>
              <span class="field-hint" id="char-count">${savedName.length}/20</span>
            </label>
            <input
              id="nickname-input"
              class="input"
              type="text"
              minlength="2"
              maxlength="20"
              placeholder="e.g. Maya"
              value="${escapeHtml(savedName)}"
              autocomplete="nickname"
              ${!quizAvailable ? 'disabled' : ''}
              required
            />
          </div>

          <div id="home-feedback"></div>

          <button type="submit" id="start-btn" class="btn btn-primary btn-block" ${!quizAvailable ? 'disabled' : ''}>
            Take the Quiz
          </button>
          <a href="/leaderboard" data-link="/leaderboard" class="btn btn-secondary btn-block">
            View Top 5 Leaderboard
          </a>
        </form>
      </section>
    `;

    const resumeBtn = document.getElementById('resume-quiz-btn');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', () => navigate('/quiz'));
    }

    const discardBtn = document.getElementById('discard-quiz-btn');
    if (discardBtn) {
      discardBtn.addEventListener('click', () => {
        localStorage.removeItem(STORAGE.sessionId);
        renderHome();
      });
    }

    const inputEl = document.getElementById('nickname-input');
    const charCountEl = document.getElementById('char-count');
    const feedbackEl = document.getElementById('home-feedback');
    const startBtn = document.getElementById('start-btn');

    inputEl.addEventListener('input', () => {
      charCountEl.textContent = `${inputEl.value.trim().length}/20`;
      feedbackEl.innerHTML = '';
    });

    async function startQuiz(confirmSameName = false) {
      const name = inputEl.value.trim();
      if (name.length < 2 || name.length > 20) {
        feedbackEl.innerHTML = `<div class="banner banner-error">Nickname must be between 2 and 20 characters.</div>`;
        inputEl.focus();
        return;
      }

      startBtn.disabled = true;
      startBtn.textContent = 'Starting quiz...';

      const { ok: startOk, status, data: startData } = await apiFetch('/api/quiz/start', {
        method: 'POST',
        body: JSON.stringify({
          name,
          deviceId: getDeviceId(),
          confirmSameName,
        }),
      });

      if (startOk) {
        localStorage.setItem(STORAGE.sessionId, startData.sessionId);
        localStorage.setItem(STORAGE.playerName, startData.playerName);
        navigate('/quiz');
        return;
      }

      startBtn.disabled = false;
      startBtn.textContent = 'Take the Quiz';

      if (status === 409 && startData.code === 'NAME_TAKEN') {
        feedbackEl.innerHTML = `
          <div class="banner banner-warn">
            <div>${escapeHtml(startData.error)}</div>
            <div class="conflict-actions">
              <button type="button" id="use-suggested-btn" class="btn btn-primary btn-sm">
                Use "${escapeHtml(startData.suggestedName)}"
              </button>
              <button type="button" id="confirm-same-btn" class="btn btn-secondary btn-sm">
                Yes, that's me (Retry)
              </button>
            </div>
          </div>
        `;
        document.getElementById('use-suggested-btn').addEventListener('click', () => {
          inputEl.value = startData.suggestedName;
          charCountEl.textContent = `${inputEl.value.length}/20`;
          startQuiz(false);
        });
        document.getElementById('confirm-same-btn').addEventListener('click', () => {
          startQuiz(true);
        });
        return;
      }

      feedbackEl.innerHTML = `<div class="banner banner-error">${escapeHtml(startData.error || 'Could not start quiz.')}</div>`;
    }

    document.getElementById('start-form').addEventListener('submit', (e) => {
      e.preventDefault();
      startQuiz(false);
    });
  }

  // ---------------- QUIZ VIEW ----------------
  async function renderQuiz() {
    clearQuizTimer();
    const sessionId = localStorage.getItem(STORAGE.sessionId);
    if (!sessionId) {
      navigate('/', { replace: true });
      return;
    }

    appEl.innerHTML = `<div class="card loading-card"><div class="spinner"></div><p>Loading question...</p></div>`;
    const { ok, data } = await apiFetch(`/api/quiz/${encodeURIComponent(sessionId)}`);

    if (!ok) {
      localStorage.removeItem(STORAGE.sessionId);
      appEl.innerHTML = `
        <div class="card">
          <div class="banner banner-error" style="margin-bottom: 14px;">${escapeHtml(data.error || 'Quiz session expired or not found.')}</div>
          <a href="/" data-link="/" class="btn btn-primary btn-block">Back to Home</a>
        </div>
      `;
      return;
    }

    if (data.completed) {
      localStorage.removeItem(STORAGE.sessionId);
      navigate(`/result?attempt=${data.attemptId}`, { replace: true });
      return;
    }

    renderQuestionState(data);
  }

  function renderQuestionState(state) {
    clearQuizTimer();
    submittingAnswer = false;

    const { sessionId, totalQuestions, currentIndex, remainingMs, question } = state;
    const letters = ['A', 'B', 'C', 'D'];
    const progressPct = Math.round(((currentIndex + 1) / totalQuestions) * 100);

    const imageHtml = question.imageUrl
      ? `<img class="question-image" src="${escapeHtml(question.imageUrl)}" alt="Question illustration" onerror="this.style.display='none'" />`
      : '';

    appEl.innerHTML = `
      <section class="card">
        <div class="quiz-meta">
          <span class="progress-label">Question ${currentIndex + 1} of ${totalQuestions}</span>
          <span id="timer-pill" class="timer-pill">15s</span>
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style="width: ${progressPct}%"></div>
        </div>
        ${imageHtml}
        <h2 class="question-text">${escapeHtml(question.questionText)}</h2>
        <div class="options-list" id="options-list">
          ${question.options
            .map(
              (opt, idx) => `
              <button type="button" class="option-btn" data-index="${idx}">
                <span class="option-letter">${letters[idx]}</span>
                <span>${escapeHtml(opt)}</span>
              </button>
            `
            )
            .join('')}
        </div>
        <p class="quiz-footer-note">Choose carefully — you cannot go back once answered.</p>
      </section>
    `;

    const timerPillEl = document.getElementById('timer-pill');
    const optionButtons = Array.from(document.querySelectorAll('.option-btn'));
    const deadlineMs = Date.now() + remainingMs;

    async function submitChoice(selectedIndex) {
      if (submittingAnswer) return;
      submittingAnswer = true;
      clearQuizTimer();

      optionButtons.forEach((btn, idx) => {
        btn.disabled = true;
        if (idx === selectedIndex) {
          btn.classList.add('selected');
        }
      });

      const { ok, data } = await apiFetch(`/api/quiz/${encodeURIComponent(sessionId)}/answer`, {
        method: 'POST',
        body: JSON.stringify({
          questionIndex: currentIndex,
          selectedIndex,
        }),
      });

      if (!ok) {
        if (data?.completed && data?.attemptId) {
          localStorage.removeItem(STORAGE.sessionId);
          navigate(`/result?attempt=${data.attemptId}`, { replace: true });
          return;
        }
        renderQuiz();
        return;
      }

      if (data.completed) {
        localStorage.removeItem(STORAGE.sessionId);
        navigate(`/result?attempt=${data.attemptId}`, { replace: true });
        return;
      }

      renderQuestionState({
        sessionId,
        ...data,
      });
    }

    function updateTimerTick() {
      const leftMs = Math.max(0, deadlineMs - Date.now());
      const leftSec = Math.ceil(leftMs / 1000);
      timerPillEl.textContent = `${leftSec}s`;
      timerPillEl.classList.toggle('warning', leftSec <= 6 && leftSec > 3);
      timerPillEl.classList.toggle('urgent', leftSec <= 3);

      if (leftMs <= 0) {
        submitChoice(null);
      }
    }

    updateTimerTick();
    if (remainingMs > 0) {
      quizTimerHandle = setInterval(updateTimerTick, 150);
    }

    optionButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-index'));
        submitChoice(idx);
      });
    });
  }

  // ---------------- RESULT VIEW ----------------
  async function renderResult() {
    const params = new URLSearchParams(window.location.search);
    const attemptId = params.get('attempt');
    if (!attemptId) {
      navigate('/', { replace: true });
      return;
    }

    appEl.innerHTML = `<div class="card loading-card"><div class="spinner"></div><p>Calculating your result...</p></div>`;
    const { ok, data } = await apiFetch(`/api/results/${encodeURIComponent(attemptId)}`);

    if (!ok) {
      appEl.innerHTML = `
        <div class="card">
          <div class="banner banner-error" style="margin-bottom: 14px;">${escapeHtml(data.error || 'Result not found.')}</div>
          <a href="/" data-link="/" class="btn btn-primary btn-block">Back to Home</a>
        </div>
      `;
      return;
    }

    localStorage.setItem(STORAGE.playerName, data.playerName);
    const notBestNote =
      data.bestScore > data.score ||
      (data.bestScore === data.score && data.bestTimeMs < data.totalTimeMs)
        ? `<div class="banner banner-info" style="margin-bottom: 16px;">
            Your best leaderboard entry for <strong>${escapeHtml(data.playerName)}</strong> is
            <strong>${data.bestScore}/10</strong> in ${formatSeconds(data.bestTimeMs)} (Rank #${data.rank}).
          </div>`
        : '';

    appEl.innerHTML = `
      <section class="card">
        <div class="score-hero">
          <div class="score-circle">
            <span class="score-number">${data.score}</span>
            <span class="score-denom">out of ${data.maxScore}</span>
          </div>
          <h1 class="result-message">${escapeHtml(data.message)}</h1>
          <p class="hero-desc" style="margin-bottom: 8px;">Nice work, <strong>${escapeHtml(data.playerName)}</strong>!</p>
          <div class="result-stats">
            <span class="pill">Rank #${data.rank} of ${data.totalPlayers}</span>
            <span class="pill">Time: ${formatSeconds(data.totalTimeMs)}</span>
          </div>
        </div>

        ${notBestNote}

        <div class="action-grid">
          <a href="/leaderboard" data-link="/leaderboard" class="btn btn-primary">View Leaderboard</a>
          <button type="button" id="play-again-btn" class="btn btn-secondary">Play Again</button>
          <button type="button" id="share-btn" class="btn btn-secondary">Share Result</button>
        </div>

        <div class="review-section">
          <h3>Your Submitted Answers</h3>
          <p class="lb-sub" style="margin: 0 0 12px;">Correct answers stay hidden to keep retries fair!</p>
          <div class="review-list">
            ${(data.responses || [])
              .map(
                (item) => `
                  <div class="review-item">
                    <div class="review-head">
                      <span>${item.questionNumber}. ${escapeHtml(item.questionText)}</span>
                      ${item.timedOut ? '<span class="badge badge-amber">Timed Out</span>' : ''}
                    </div>
                    <div class="review-detail">
                      <span><strong>Your pick:</strong> ${
                        item.timedOut || !item.selectedText
                          ? 'No answer (timed out)'
                          : escapeHtml(item.selectedText)
                      }</span>
                    </div>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      </section>
    `;

    document.getElementById('play-again-btn').addEventListener('click', () => {
      navigate('/');
    });

    document.getElementById('share-btn').addEventListener('click', async () => {
      const shareText = `I scored ${data.score}/10 ("${data.message}") and ranked #${data.rank} on ${navBrandEl.textContent}! Think you can beat me? ${window.location.origin}`;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shareText);
        } else {
          const ta = document.createElement('textarea');
          ta.value = shareText;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        showToast('Share link & score copied!');
      } catch {
        showToast('Could not copy automatically — copy URL from address bar.');
      }
    });
  }

  // ---------------- LEADERBOARD VIEW ----------------
  async function renderLeaderboard() {
    appEl.innerHTML = `<div class="card loading-card"><div class="spinner"></div><p>Loading leaderboard...</p></div>`;
    const { ok, data } = await apiFetch('/api/leaderboard');
    if (!ok) {
      appEl.innerHTML = `<div class="card"><div class="banner banner-error">Could not load leaderboard.</div></div>`;
      return;
    }

    const currentPlayer = (localStorage.getItem(STORAGE.playerName) || '').trim().toLowerCase();
    const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };

    appEl.innerHTML = `
      <section class="card">
        <div class="section-head">
          <div>
            <h1>Top 5 Leaderboard</h1>
            <p class="lb-sub" style="margin-top: 4px;">
              Best score per player · Ties broken by fastest time, then earliest finish
            </p>
          </div>
          <button type="button" id="refresh-lb-btn" class="btn btn-secondary btn-sm">Refresh</button>
        </div>

        ${
          data.leaderboard.length === 0
            ? `<div class="empty-state">
                <h2 style="margin-bottom: 8px;">Be the first to play!</h2>
                <p style="margin-bottom: 18px;">No completed attempts yet. Take the quiz to claim #1.</p>
                <a href="/" data-link="/" class="btn btn-primary">Take the Quiz</a>
              </div>`
            : `<div class="lb-list">
                ${data.leaderboard
                  .map((row) => {
                    const isMe = currentPlayer && row.playerName.trim().toLowerCase() === currentPlayer;
                    return `
                      <div class="lb-row ${isMe ? 'highlight' : ''}">
                        <div class="lb-left">
                          <span class="rank-badge rank-${row.rank}">${medals[row.rank] || `#${row.rank}`}</span>
                          <div style="min-width: 0;">
                            <div class="lb-name">
                              ${escapeHtml(row.playerName)}
                              ${isMe ? '<span class="badge badge-amber" style="margin-left: 6px;">You</span>' : ''}
                            </div>
                            <div class="lb-sub">Time: ${formatSeconds(row.totalTimeMs)}</div>
                          </div>
                        </div>
                        <div class="lb-score">
                          <strong>${row.score}/10</strong>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
              <div style="margin-top: 18px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
                <span class="lb-sub">Showing top ${data.leaderboard.length} of ${data.totalPlayers} player${data.totalPlayers === 1 ? '' : 's'}</span>
                <a href="/" data-link="/" class="btn btn-primary btn-sm">Take the Quiz</a>
              </div>`
        }
      </section>
    `;

    const refreshBtn = document.getElementById('refresh-lb-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', renderLeaderboard);
    }
  }

  // ---------------- ROUTER ----------------
  function renderRoute() {
    const pathname = window.location.pathname || '/';
    updateNavHighlight(pathname);

    if (pathname === '/quiz') {
      renderQuiz();
    } else if (pathname === '/result') {
      renderResult();
    } else if (pathname === '/leaderboard') {
      renderLeaderboard();
    } else {
      renderHome();
    }
  }

  renderRoute();
})();
