const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { createDatabase } = require('./db');
const { createPublicRouter } = require('./routes/public');
const { createAdminRouter } = require('./routes/admin');
const { getAdminPassword, getSessionSecret } = require('./auth');

const DEFAULT_ADMIN_PATH = '/manage-7k3m9x4p';
const RESERVED_PATHS = new Set(['/', '/quiz', '/result', '/leaderboard', '/api', '/health']);

function normalizeAdminPath(rawPath) {
  let candidate = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!candidate) return DEFAULT_ADMIN_PATH;
  if (!candidate.startsWith('/')) candidate = `/${candidate}`;
  candidate = candidate.replace(/\/+$/, '');
  if (!candidate || RESERVED_PATHS.has(candidate) || !/^\/[a-zA-Z0-9_-]{4,64}$/.test(candidate)) {
    return DEFAULT_ADMIN_PATH;
  }
  return candidate;
}

function createApp(options = {}) {
  const dbPath =
    options.dbPath ||
    process.env.DB_PATH ||
    path.join(__dirname, '..', 'data', 'quiz.db');
  const db = createDatabase(dbPath);
  const adminPath = normalizeAdminPath(options.adminPath || process.env.ADMIN_PATH);
  const adminApiBase = `/api${adminPath}`;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '256kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  app.use('/api', createPublicRouter(db, options.rateLimit));
  app.use(adminApiBase, createAdminRouter(db));

  const publicDir = path.join(__dirname, '..', 'public');
  const indexHtmlTemplate = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');

  app.use(express.static(publicDir, { index: false }));

  // Public SPA routes (notice /admin is intentionally NOT exposed)
  app.get(['/', '/quiz', '/result', '/leaderboard'], (req, res) => {
    res.sendFile('index.html', { root: publicDir });
  });

  // Secret admin route: injects admin API base and loads admin.js only here
  app.get(adminPath, (req, res) => {
    const adminHtml = indexHtmlTemplate.replace(
      '<script src="/app.js"></script>',
      `<script>window.__ADMIN_CONFIG__ = ${JSON.stringify({
        adminPath,
        apiBase: adminApiBase,
      })};</script>\n  <script src="/admin.js"></script>`
    );
    res.type('html').send(adminHtml);
  });

  // Any unknown route (including /admin) returns a silent 404
  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'Not found.' });
    }
    return res.status(404).type('text/plain').send('404 Not Found');
  });

  app.use((err, req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return { app, db, adminPath, adminApiBase };
}

// Create the Express application for Vercel and local use
const { app, adminPath } = createApp();

// Start the local server when running with npm start
if (require.main === module) {
  getAdminPassword();
  getSessionSecret();

  const port = Number(process.env.PORT) || 3000;

  app.listen(port, '0.0.0.0', () => {
    console.log(`How Well Do You Know Me? Quiz running at http://localhost:${port}`);
    console.log(`Secret admin URL path: ${adminPath}`);
  });
}

// Export the Express app for Vercel
module.exports = app;

// Preserve helper exports
module.exports.createApp = createApp;
module.exports.DEFAULT_ADMIN_PATH = DEFAULT_ADMIN_PATH;
module.exports.normalizeAdminPath = normalizeAdminPath;
