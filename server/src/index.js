import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { db } from './db.js';
import { signToken, requireAuth } from './auth.js';
import { router as punchesRouter } from './punches.js';

const app = express();
app.use(cors());
app.use(express.json());

const publicEmployee = (e) => ({
  id: e.id,
  employeeNumber: e.employee_number,
  name: e.name,
  email: e.email,
  role: e.role,
  mustChangePassword: !!e.must_change_password,
});

// Hash fixo para comparar quando o utilizador não existe (evita revelar por timing)
const DUMMY_HASH = bcrypt.hashSync('dummy-password', 10);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas tentativas. Tente novamente dentro de 15 minutos.' },
});

app.get('/health', (_req, res) => res.json({ ok: true }));

// Login com nº de funcionário OU email + palavra-passe
app.post('/auth/login', loginLimiter, (req, res) => {
  const { identifier, password } = req.body || {};
  if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier.trim() || !password) {
    return res.status(400).json({ error: 'Indique o nº de funcionário/email e a palavra-passe' });
  }
  const id = identifier.trim();
  const employee = db
    .prepare('SELECT * FROM employees WHERE employee_number = ? OR lower(email) = lower(?)')
    .get(id, id);

  const ok = bcrypt.compareSync(password, employee?.password_hash ?? DUMMY_HASH);
  if (!employee || !ok) return res.status(401).json({ error: 'Credenciais inválidas' });
  if (!employee.active) return res.status(403).json({ error: 'Conta desativada. Contacte os RH.' });

  db.prepare("UPDATE employees SET last_login_at = datetime('now') WHERE id = ?").run(employee.id);
  res.json({ token: signToken(employee), employee: publicEmployee(employee) });
});

app.get('/auth/me', requireAuth, (req, res) => {
  const employee = db.prepare('SELECT * FROM employees WHERE id = ? AND active = 1').get(req.user.sub);
  if (!employee) return res.status(401).json({ error: 'Sessão inválida' });
  res.json({ employee: publicEmployee(employee) });
});

app.post('/auth/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'A nova palavra-passe deve ter pelo menos 8 caracteres' });
  }
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.user.sub);
  if (!employee || !bcrypt.compareSync(String(currentPassword ?? ''), employee.password_hash)) {
    return res.status(401).json({ error: 'Palavra-passe atual incorreta' });
  }
  db.prepare('UPDATE employees SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(bcrypt.hashSync(newPassword, 10), employee.id);
  res.json({ ok: true });
});

// Admin: criar funcionário
app.post('/employees', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Sem permissão' });
  const { employeeNumber, name, email, password, role = 'employee' } = req.body || {};
  if (!employeeNumber || !name || !password || password.length < 8) {
    return res.status(400).json({ error: 'Nº de funcionário, nome e palavra-passe (8+ caracteres) são obrigatórios' });
  }
  try {
    const r = db
      .prepare('INSERT INTO employees (employee_number, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .run(String(employeeNumber), name, email || null, bcrypt.hashSync(password, 10), role === 'admin' ? 'admin' : 'employee');
    const created = db.prepare('SELECT * FROM employees WHERE id = ?').get(r.lastInsertRowid);
    res.status(201).json({ employee: publicEmployee(created) });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Nº de funcionário ou email já existe' });
    throw e;
  }
});

app.use(punchesRouter);

const PORT = Number(process.env.PORT) || 4000;
app.listen(PORT, '0.0.0.0', () => console.log(`Pickme API a correr em http://localhost:${PORT}`));
