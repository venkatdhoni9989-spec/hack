import { hashPassword, verifyPassword, signToken, requireAuth } from '../middleware/auth.js';
import { sanitizeTextInput } from '../middleware/rateLimit.js';

export function registerAuthRoutes(app, db, config) {
  app.post('/api/auth/register', (req, res) => {
    const name = sanitizeTextInput(req.body?.name, 100);
    const email = sanitizeTextInput(req.body?.email, 150).toLowerCase();
    const password = String(req.body?.password || '');
    const phone = sanitizeTextInput(req.body?.phone || '', 40);

    if (!name || !email || password.length < 6) {
      return res.status(400).json({
        error: 'Name, valid email, and password (min 6 characters) are required.',
      });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const result = db
      .prepare('INSERT INTO users (name, email, password_hash, role, phone) VALUES (?, ?, ?, ?, ?)')
      .run(name, email, hashPassword(password), 'user', phone);

    const user = db
      .prepare('SELECT id, name, email, role, phone, created_at FROM users WHERE id = ?')
      .get(result.lastInsertRowid);

    const token = signToken({ userId: user.id, role: user.role }, config.authSecret);
    res.setCookie('lf_token', token, { httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    res.status(201).json({ user, token });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = sanitizeTextInput(req.body?.email, 150).toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      phone: row.phone,
      created_at: row.created_at,
    };

    const token = signToken({ userId: user.id, role: user.role }, config.authSecret);
    res.setCookie('lf_token', token, { httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    res.json({ user, token });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setCookie('lf_token', '', { httpOnly: true, sameSite: 'Lax', maxAge: 0 });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    res.json({ user: req.user || null });
  });

  app.get('/api/auth/agents', requireAuth, (req, res) => {
    if (!['agent', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const agents = db
      .prepare("SELECT id, name, email, role FROM users WHERE role IN ('agent', 'admin') ORDER BY name ASC")
      .all();
    res.json({ agents });
  });
}
