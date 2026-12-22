(() => {
  const appEl = document.getElementById('app');
  const toastRegionEl = document.getElementById('toast-region');
  const navBrandEl = document.getElementById('nav-brand-text');
  const config = window.__ADMIN_CONFIG__ || { adminPath: '/admin', apiBase: '/api/admin' };
  const STORAGE_TOKEN = 'knowMeAdminToken';

  let adminState = {
    tab: 'questions',
    data: null,
    editingQuestionId: null,
    search: '',
  };

  appEl.classList.add('wide');

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSeconds(ms) {
    return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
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

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function adminFetch(endpoint, options = {}) {
    const token = sessionStorage.getItem(STORAGE_TOKEN) || '';
    return apiFetch(`${config.apiBase}${endpoint}`, {
      ...options,
      headers: {
        ...(options.headers || {}),
        'X-Admin-Token': token,
      },
    });
  }

  function openConfirmModal({ title, body, confirmLabel, onConfirm }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <h2 style="font-family: 'Fraunces', Georgia, serif; margin-bottom: 8px;">${escapeHtml(title)}</h2>
        <p class="hero-desc" style="margin: 0 0 18px;">${escapeHtml(body)}</p>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" id="modal-cancel" class="btn btn-secondary btn-sm">Cancel</button>
          <button type="button" id="modal-confirm" class="btn btn-danger btn-sm">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = () => backdrop.remove();
    backdrop.querySelector('#modal-cancel').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.querySelector('#modal-confirm').addEventListener('click', async () => {
      close();
      await onConfirm();
    });
  }

  function renderAdminLogin(errorMsg = '') {
    appEl.innerHTML = `
      <section class="card" style="max-width: 440px; margin: 0 auto;">
        <h1 style="font-family: 'Fraunces', Georgia, serif; margin-bottom: 8px;">Host Control</h1>
        <p class="hero-desc" style="margin: 0 0 18px;">Enter your admin password to manage questions, host profile, and scores.</p>
        <form id="admin-login-form" class="form-stack">
          <div>
            <label class="field-label" for="admin-password">Admin Password</label>
            <input id="admin-password" class="input" type="password" placeholder="Enter password" required />
          </div>
          <div id="admin-login-error">
            ${errorMsg ? `<div class="banner banner-error">${escapeHtml(errorMsg)}</div>` : ''}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Sign In</button>
        </form>
      </section>
    `;

    document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = document.getElementById('admin-password').value;
      const errBox = document.getElementById('admin-login-error');
      const { ok, data } = await apiFetch(`${config.apiBase}/login`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      if (!ok) {
        errBox.innerHTML = `<div class="banner banner-error">${escapeHtml(data.error || 'Login failed.')}</div>`;
        return;
      }
      sessionStorage.setItem(STORAGE_TOKEN, data.token);
      renderAdmin();
    });
  }

  async function renderAdmin() {
    const token = sessionStorage.getItem(STORAGE_TOKEN);
    if (!token) {
      renderAdminLogin();
      return;
    }

    appEl.innerHTML = `<div class="card loading-card"><div class="spinner"></div><p>Loading admin panel...</p></div>`;
    const { ok, status, data } = await adminFetch('/dashboard');

    if (status === 401) {
      sessionStorage.removeItem(STORAGE_TOKEN);
      renderAdminLogin('Session expired. Please sign in again.');
      return;
    }

    if (!ok) {
      appEl.innerHTML = `<div class="card"><div class="banner banner-error">Failed to load admin dashboard.</div></div>`;
      return;
    }

    if (data.settings?.quiz_title) {
      navBrandEl.textContent = data.settings.quiz_title;
      document.title = `Admin · ${data.settings.quiz_title}`;
    }

    adminState.data = data;
    renderAdminDashboard();
  }

  function renderAdminDashboard() {
    const data = adminState.data;
    const count = data.questionCount;
    const minReq = data.minRequiredQuestions;
    const rec = data.recommendedQuestions;

    let bankAlert = '';
    if (count < minReq) {
      bankAlert = `<div class="banner banner-error" style="margin-bottom: 16px;">
        <strong>Quiz Disabled:</strong> You only have ${count} question${count === 1 ? '' : 's'}. Add at least ${minReq - count} more so players can take a 10-question quiz.
      </div>`;
    } else if (count < rec) {
      bankAlert = `<div class="banner banner-warn" style="margin-bottom: 16px;">
        <strong>Heads up:</strong> You have ${count} questions. Adding at least ${rec} questions keeps random quizzes fresh!
      </div>`;
    }

    appEl.innerHTML = `
      <section class="card">
        <div class="section-head">
          <div>
            <h1>Host Admin Panel</h1>
            <p class="lb-sub" style="margin-top: 4px;">${count} questions · ${data.rankedPlayers.length} players · ${data.attempts.length} attempts</p>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <a href="/" class="btn btn-secondary btn-sm">View Public Site</a>
            <button type="button" id="admin-logout-btn" class="btn btn-secondary btn-sm">Sign Out</button>
          </div>
        </div>

        ${bankAlert}

        <div class="tabs">
          <button type="button" class="tab-btn ${adminState.tab === 'questions' ? 'active' : ''}" data-tab="questions">
            Questions (${count})
          </button>
          <button type="button" class="tab-btn ${adminState.tab === 'players' ? 'active' : ''}" data-tab="players">
            Players & Scores (${data.rankedPlayers.length})
          </button>
          <button type="button" class="tab-btn ${adminState.tab === 'settings' ? 'active' : ''}" data-tab="settings">
            Host Settings & Password
          </button>
        </div>

        <div id="admin-tab-body"></div>
      </section>
    `;

    document.getElementById('admin-logout-btn').addEventListener('click', () => {
      sessionStorage.removeItem(STORAGE_TOKEN);
      renderAdminLogin();
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        adminState.tab = btn.getAttribute('data-tab');
        adminState.editingQuestionId = null;
        renderAdminDashboard();
      });
    });

    const tabBody = document.getElementById('admin-tab-body');
    if (adminState.tab === 'questions') {
      renderAdminQuestionsTab(tabBody, data);
    } else if (adminState.tab === 'players') {
      renderAdminPlayersTab(tabBody, data);
    } else {
      renderAdminSettingsTab(tabBody, data);
    }
  }

  function renderAdminQuestionsTab(container, data) {
    const editingQ = adminState.editingQuestionId
      ? data.questions.find((q) => q.id === adminState.editingQuestionId)
      : null;

    const formValues = editingQ || {
      questionText: '',
      options: ['', '', '', ''],
      correctIndex: 0,
      imageUrl: '',
    };

    const filtered = data.questions.filter((q) =>
      q.questionText.toLowerCase().includes(adminState.search.toLowerCase())
    );

    container.innerHTML = `
      <div class="admin-grid">
        <form id="question-form" class="card" style="background: var(--surface-soft); box-shadow: none;">
          <h3 style="margin-bottom: 12px;">${editingQ ? 'Edit Question' : 'Add New Question'}</h3>
          <div class="form-stack">
            <div>
              <label class="field-label" for="q-text">Question Text</label>
              <input id="q-text" class="input" type="text" maxlength="300" required value="${escapeHtml(formValues.questionText)}" placeholder="e.g. What is my favourite weekend snack?" />
            </div>

            <div>
              <label class="field-label">Answer Options <span class="field-hint">Select the radio for the correct answer</span></label>
              <div style="display: grid; gap: 8px;">
                ${[0, 1, 2, 3]
                  .map(
                    (idx) => `
                  <div class="option-edit-row">
                    <input type="radio" name="correctIndex" value="${idx}" ${formValues.correctIndex === idx ? 'checked' : ''} aria-label="Mark option ${idx + 1} as correct" />
                    <input class="input opt-input" data-opt="${idx}" type="text" maxlength="140" required value="${escapeHtml(formValues.options[idx] || '')}" placeholder="Option ${idx + 1}" />
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>

            <div>
              <label class="field-label" for="q-image">Optional Image URL <span class="field-hint">Leave blank if none</span></label>
              <input id="q-image" class="input" type="text" value="${escapeHtml(formValues.imageUrl || '')}" placeholder="https://example.com/photo.jpg" />
            </div>

            <div id="q-form-error"></div>

            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
              <button type="submit" class="btn btn-primary btn-sm">${editingQ ? 'Save Changes' : 'Add Question'}</button>
              ${editingQ ? '<button type="button" id="cancel-edit-btn" class="btn btn-secondary btn-sm">Cancel Edit</button>' : ''}
            </div>
          </div>
        </form>

        <div>
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap;">
            <h3>Question Bank (${filtered.length})</h3>
            <input id="q-search" class="input" style="max-width: 260px; padding: 9px 12px;" type="search" placeholder="Search questions..." value="${escapeHtml(adminState.search)}" />
          </div>

          <div class="admin-grid" style="gap: 12px;">
            ${filtered
              .map(
                (q) => `
              <div class="question-card">
                <div class="question-card-top">
                  <strong>${escapeHtml(q.questionText)}</strong>
                  <div style="display: flex; gap: 6px; flex-shrink: 0;">
                    <button type="button" class="btn btn-secondary btn-sm edit-q-btn" data-id="${q.id}">Edit</button>
                    <button type="button" class="btn btn-danger btn-sm del-q-btn" data-id="${q.id}">Delete</button>
                  </div>
                </div>
                <div class="question-options-preview">
                  ${q.options
                    .map(
                      (opt, idx) =>
                        `<div class="opt-chip ${idx === q.correctIndex ? 'correct' : ''}">${idx === q.correctIndex ? '✓ ' : ''}${escapeHtml(opt)}</div>`
                    )
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    const cancelEditBtn = document.getElementById('cancel-edit-btn');
    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', () => {
        adminState.editingQuestionId = null;
        renderAdminDashboard();
      });
    }

    document.getElementById('q-search').addEventListener('input', (e) => {
      adminState.search = e.target.value;
      renderAdminDashboard();
      const input = document.getElementById('q-search');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });

    document.getElementById('question-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const questionText = document.getElementById('q-text').value.trim();
      const options = Array.from(document.querySelectorAll('.opt-input')).map((el) => el.value.trim());
      const correctRadio = document.querySelector('input[name="correctIndex"]:checked');
      const correctIndex = correctRadio ? Number(correctRadio.value) : 0;
      const imageUrl = document.getElementById('q-image').value.trim();
      const errEl = document.getElementById('q-form-error');

      const endpoint = editingQ ? `/questions/${editingQ.id}` : '/questions';
      const method = editingQ ? 'PUT' : 'POST';

      const { ok, data: resData } = await adminFetch(endpoint, {
        method,
        body: JSON.stringify({ questionText, options, correctIndex, imageUrl }),
      });

      if (!ok) {
        errEl.innerHTML = `<div class="banner banner-error">${escapeHtml(resData.error || 'Could not save question.')}</div>`;
        return;
      }

      adminState.editingQuestionId = null;
      showToast(editingQ ? 'Question updated!' : 'Question added!');
      await renderAdmin();
    });

    document.querySelectorAll('.edit-q-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        adminState.editingQuestionId = Number(btn.getAttribute('data-id'));
        renderAdminDashboard();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    document.querySelectorAll('.del-q-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-id'));
        openConfirmModal({
          title: 'Delete Question?',
          body: 'This will permanently remove the question from the bank.',
          confirmLabel: 'Delete',
          onConfirm: async () => {
            const { ok, data: resData } = await adminFetch(`/questions/${id}`, {
              method: 'DELETE',
            });
            if (!ok) {
              showToast(resData.error || 'Failed to delete question.');
              return;
            }
            showToast('Question deleted.');
            await renderAdmin();
          },
        });
      });
    });
  }

  function renderAdminPlayersTab(container, data) {
    container.innerHTML = `
      <div class="admin-grid">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
          <div>
            <h3>Player Rankings (Best Score Per Name)</h3>
            <p class="lb-sub">Top 5 appear on the public leaderboard.</p>
          </div>
          <button type="button" id="reset-lb-btn" class="btn btn-danger btn-sm" ${data.attempts.length === 0 ? 'disabled' : ''}>
            Reset Leaderboard
          </button>
        </div>

        ${
          data.rankedPlayers.length === 0
            ? `<div class="banner banner-info">No completed quiz attempts yet.</div>`
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Rank</th>
                      <th>Player</th>
                      <th>Best Score</th>
                      <th>Time</th>
                      <th>Recorded</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${data.rankedPlayers
                      .map(
                        (p) => `
                      <tr>
                        <td><strong>#${p.rank}</strong></td>
                        <td>${escapeHtml(p.playerName)}</td>
                        <td><strong>${p.score}/10</strong></td>
                        <td>${formatSeconds(p.totalTimeMs)}</td>
                        <td>${escapeHtml(p.createdAt)}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }

        <div>
          <h3 style="margin-bottom: 10px;">All Recent Attempts (${data.attempts.length})</h3>
          ${
            data.attempts.length === 0
              ? `<p class="lb-sub">No attempts recorded.</p>`
              : `<div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Player</th>
                        <th>Score</th>
                        <th>Time</th>
                        <th>Date / Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${data.attempts
                        .map(
                          (a) => `
                        <tr>
                          <td>${escapeHtml(a.playerName)}</td>
                          <td>${a.score}/10</td>
                          <td>${formatSeconds(a.totalTimeMs)}</td>
                          <td>${escapeHtml(a.createdAt)}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
          }
        </div>
      </div>
    `;

    const resetBtn = document.getElementById('reset-lb-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        openConfirmModal({
          title: 'Reset Leaderboard?',
          body: 'This will permanently clear all player scores and attempt history.',
          confirmLabel: 'Yes, Reset Leaderboard',
          onConfirm: async () => {
            const { ok } = await adminFetch('/leaderboard', { method: 'DELETE' });
            if (ok) {
              showToast('Leaderboard has been reset.');
              await renderAdmin();
            }
          },
        });
      });
    }
  }

  function renderAdminSettingsTab(container, data) {
    const s = data.settings;
    container.innerHTML = `
      <div class="admin-grid" style="max-width: 580px;">
        <form id="settings-form" class="card form-stack" style="background: var(--surface-soft); box-shadow: none;">
          <h3>Host Profile</h3>
          <div>
            <label class="field-label" for="s-host-name">Host Name</label>
            <input id="s-host-name" class="input" type="text" maxlength="40" required value="${escapeHtml(s.host_name)}" />
          </div>
          <div>
            <label class="field-label" for="s-title">Quiz Title</label>
            <input id="s-title" class="input" type="text" maxlength="80" required value="${escapeHtml(s.quiz_title)}" />
          </div>
          <div>
            <label class="field-label" for="s-desc">Short Description</label>
            <textarea id="s-desc" class="textarea" rows="3" maxlength="300" required>${escapeHtml(s.quiz_description)}</textarea>
          </div>
          <div>
            <label class="field-label" for="s-avatar">Host Photo URL <span class="field-hint">Use /images/host.jpg or an https:// URL</span></label>
            <input id="s-avatar" class="input" type="text" value="${escapeHtml(s.host_avatar || '')}" placeholder="/images/host.jpg" />
          </div>
          <div id="settings-feedback"></div>
          <div>
            <button type="submit" class="btn btn-primary btn-sm">Save Host Settings</button>
          </div>
        </form>

        <form id="password-form" class="card form-stack" style="background: var(--surface-soft); box-shadow: none;">
          <div>
            <h3>Change Admin Password</h3>
            <p class="lb-sub" style="margin-top: 4px;">
              ${
                data.hasCustomPassword
                  ? 'Custom admin password is active in the database.'
                  : 'Currently using the server ADMIN_PASSWORD (or default).'
              }
            </p>
          </div>
          <div>
            <label class="field-label" for="p-current">Current Password</label>
            <input id="p-current" class="input" type="password" required autocomplete="current-password" />
          </div>
          <div>
            <label class="field-label" for="p-new">New Password <span class="field-hint">Minimum 6 characters</span></label>
            <input id="p-new" class="input" type="password" minlength="6" maxlength="100" required autocomplete="new-password" />
          </div>
          <div>
            <label class="field-label" for="p-confirm">Confirm New Password</label>
            <input id="p-confirm" class="input" type="password" minlength="6" maxlength="100" required autocomplete="new-password" />
          </div>
          <div id="password-feedback"></div>
          <div>
            <button type="submit" class="btn btn-primary btn-sm">Update Admin Password</button>
          </div>
        </form>
      </div>
    `;

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedbackEl = document.getElementById('settings-feedback');
      const payload = {
        host_name: document.getElementById('s-host-name').value.trim(),
        quiz_title: document.getElementById('s-title').value.trim(),
        quiz_description: document.getElementById('s-desc').value.trim(),
        host_avatar: document.getElementById('s-avatar').value.trim(),
      };

      const { ok, data: resData } = await adminFetch('/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      if (!ok) {
        feedbackEl.innerHTML = `<div class="banner banner-error">${escapeHtml(resData.error || 'Could not save settings.')}</div>`;
        return;
      }

      navBrandEl.textContent = resData.settings.quiz_title;
      document.title = resData.settings.quiz_title;
      showToast('Host settings saved!');
      await renderAdmin();
    });

    document.getElementById('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedbackEl = document.getElementById('password-feedback');
      const currentPassword = document.getElementById('p-current').value;
      const newPassword = document.getElementById('p-new').value;
      const confirmPassword = document.getElementById('p-confirm').value;

      if (newPassword !== confirmPassword) {
        feedbackEl.innerHTML = `<div class="banner banner-error">New passwords do not match.</div>`;
        return;
      }

      const { ok, data: resData } = await adminFetch('/password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      if (!ok) {
        feedbackEl.innerHTML = `<div class="banner banner-error">${escapeHtml(resData.error || 'Could not update password.')}</div>`;
        return;
      }

      e.target.reset();
      showToast('Admin password updated!');
      feedbackEl.innerHTML = `<div class="banner banner-success">Admin password updated! Use your new password next time you sign in.</div>`;
    });
  }

  renderAdmin();
})();
