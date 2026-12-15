import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { dayKey, parseDay } from './reports.js';
import { vacationBalance } from './leave.js';

export const publicEmployee = (e) => ({
  id: e.id,
  employeeNumber: e.employee_number,
  name: e.name,
  email: e.email,
  role: e.role,
  active: !!e.active,
  mustChangePassword: !!e.must_change_password,
  lastLoginAt: e.last_login_at,
  scheduleId: e.schedule_id ?? null,
  scheduleName: e.schedule_name ?? null,
  scheduleFrom: e.schedule_from ?? null,
  vacationDays: e.vacation_days ?? null,
});

// Palavra-passe temporária legível (sem caracteres ambíguos como 0/O, 1/l)
export function tempPassword(len = 10) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: len }, () => chars[randomInt(chars.length)]).join('');
}

// Cria o primeiro administrador se ainda não existir nenhum
export function ensureAdmin() {
  if (db.prepare("SELECT 1 FROM employees WHERE role = 'admin' LIMIT 1").get()) return;
  const number = process.env.ADMIN_EMPLOYEE_NUMBER || 'admin';
  const password = process.env.ADMIN_PASSWORD || tempPassword();
  db.prepare("INSERT INTO employees (employee_number, name, password_hash, role) VALUES (?, ?, ?, 'admin')")
    .run(number, process.env.ADMIN_NAME || 'Administrador', bcrypt.hashSync(password, 10));
  console.log(`\n*** Administrador criado → utilizador: ${number}  palavra-passe: ${process.env.ADMIN_PASSWORD ? '(a de ADMIN_PASSWORD)' : password} ***\n`);
}

const SELECT = 'SELECT e.*, s.name AS schedule_name FROM employees e LEFT JOIN schedules s ON s.id = e.schedule_id';
const get = (id) => db.prepare(`${SELECT} WHERE e.id = ?`).get(id);
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export const router = Router();
router.use('/employees', requireAuth, (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' }));

router.get('/employees', (_req, res) => {
  const rows = db.prepare(`${SELECT} ORDER BY e.active DESC, e.name COLLATE NOCASE`).all();
  const locs = db.prepare(`SELECT el.employee_id, l.name FROM employee_locations el JOIN locations l ON l.id = el.location_id
    WHERE l.active = 1 ORDER BY l.name`).all();
  const year = new Date().getFullYear();
  res.json({ employees: rows.map((e) => ({
    ...publicEmployee(e),
    locationNames: locs.filter((l) => l.employee_id === e.id).map((l) => l.name),
    vacation: e.active ? vacationBalance(e.id, year) : null,
  })) });
});

// Cria funcionário. Se não for dada palavra-passe, gera uma temporária e devolve-a (uma única vez).
router.post('/employees', (req, res) => {
  const { employeeNumber, name, email, password, role } = req.body || {};
  const number = clean(employeeNumber);
  if (!number || !clean(name)) return res.status(400).json({ error: 'Nº de funcionário e nome são obrigatórios' });
  if (password && String(password).length < 8) return res.status(400).json({ error: 'A palavra-passe deve ter pelo menos 8 caracteres' });
  const pw = password ? String(password) : tempPassword();
  try {
    const r = db
      .prepare('INSERT INTO employees (employee_number, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .run(number, clean(name), clean(email), bcrypt.hashSync(pw, 10), role === 'admin' ? 'admin' : 'employee');
    res.status(201).json({ employee: publicEmployee(get(r.lastInsertRowid)), temporaryPassword: pw });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Já existe um funcionário com esse nº ou email' });
    throw e;
  }
});

router.patch('/employees/:id', (req, res) => {
  const emp = get(Number(req.params.id));
  if (!emp) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const { name, email, role, active, scheduleId, scheduleFrom, vacationDays } = req.body || {};
  const isSelf = emp.id === req.user.sub;
  if (isSelf && (active === false || role === 'employee')) {
    return res.status(400).json({ error: 'Não pode desativar nem retirar admin à sua própria conta' });
  }
  try {
    db.prepare('UPDATE employees SET name = ?, email = ?, role = ?, active = ? WHERE id = ?').run(
      clean(name) ?? emp.name,
      email === undefined ? emp.email : clean(email),
      role === 'admin' || role === 'employee' ? role : emp.role,
      typeof active === 'boolean' ? Number(active) : emp.active,
      emp.id,
    );
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Esse email já está em uso' });
    throw e;
  }
  // Dias de férias por ano (null = valor por omissão)
  if (vacationDays !== undefined) {
    if (vacationDays !== null && !(Number.isInteger(vacationDays) && vacationDays >= 0 && vacationDays <= 60)) {
      return res.status(400).json({ error: 'Dias de férias inválidos (0 a 60)' });
    }
    db.prepare('UPDATE employees SET vacation_days = ? WHERE id = ?').run(vacationDays, emp.id);
  }
  // Horário: scheduleId null retira; scheduleFrom (YYYY-MM-DD) define desde quando conta (por omissão, hoje)
  if (scheduleId !== undefined || scheduleFrom !== undefined) {
    const sid = scheduleId === undefined ? emp.schedule_id : scheduleId === null ? null : Number(scheduleId);
    if (sid !== null && !db.prepare('SELECT 1 FROM schedules WHERE id = ?').get(sid)) {
      return res.status(400).json({ error: 'Horário não encontrado' });
    }
    if (scheduleFrom != null && !parseDay(scheduleFrom)) return res.status(400).json({ error: 'Data de início inválida' });
    const from = sid === null ? null : scheduleFrom ?? emp.schedule_from ?? dayKey(new Date());
    db.prepare('UPDATE employees SET schedule_id = ?, schedule_from = ? WHERE id = ?').run(sid, from, emp.id);
  }
  res.json({ employee: publicEmployee(get(emp.id)) });
});

// Repõe a palavra-passe: gera uma temporária e obriga a mudar no próximo login
router.post('/employees/:id/reset-password', (req, res) => {
  const emp = get(Number(req.params.id));
  if (!emp) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const pw = tempPassword();
  db.prepare('UPDATE employees SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(bcrypt.hashSync(pw, 10), emp.id);
  res.json({ temporaryPassword: pw });
});
