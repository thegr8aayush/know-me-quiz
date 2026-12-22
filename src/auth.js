const crypto = require('node:crypto');

// Secrets come only from environment variables. There are no backup values in code.
function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.startsWith('change-me')) {
    throw new Error(`${name} is not set. Add a real value to .env or your host's environment variables.`);
  }
  return value;
}

function getAdminPassword() {
  return requireEnv('ADMIN_PASSWORD');
}

function getSessionSecret() {
  return requireEnv('SESSION_SECRET');
}

function safeCompare(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    const padded = Buffer.alloc(bufA.length);
    crypto.timingSafeEqual(bufA, padded);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordHash(candidate, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derivedHex = crypto.scryptSync(candidate, salt, 64).toString('hex');
  return safeCompare(derivedHex, expectedHex);
}

function verifyAdminPassword(candidate, db = null) {
  if (typeof candidate !== 'string' || !candidate.length) {
    return false;
  }
  if (db) {
    const row = db
      .prepare("SELECT value FROM settings WHERE key = 'admin_password_hash'")
      .get();
    if (row && row.value) {
      return verifyPasswordHash(candidate, row.value);
    }
  }
  return safeCompare(candidate, getAdminPassword());
}

function setAdminPasswordHash(db, newPassword) {
  const hashed = hashPassword(newPassword);
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('admin_password_hash', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(hashed);
}

function signAdminToken(ttlMs = 1000 * 60 * 60 * 12) {
  const expiresAt = Date.now() + ttlMs;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expiresStr, nonce, sig] = parts;
  const expiresAt = Number(expiresStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) {
    return false;
  }
  const payload = `${expiresStr}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('hex');
  return safeCompare(sig, expectedSig);
}

function requireAdmin(req, res, next) {
  const authHeader = req.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const headerToken = req.get('x-admin-token') || bearerToken;

  if (!verifyAdminToken(headerToken)) {
    return res.status(401).json({ error: 'Admin authentication required.' });
  }
  return next();
}

module.exports = {
  getAdminPassword,
  getSessionSecret,
  verifyAdminPassword,
  setAdminPasswordHash,
  signAdminToken,
  verifyAdminToken,
  requireAdmin,
};