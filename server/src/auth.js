import jwt from 'jsonwebtoken';
import { db } from './db.js';

const SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET tem de estar definido em produção');
}

export function signToken(employee) {
  return jwt.sign({ sub: employee.id, role: employee.role }, SECRET, { expiresIn: '12h' });
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sessão em falta' });
  try {
    req.user = jwt.verify(token, SECRET);
  } catch {
    return res.status(401).json({ error: 'Sessão inválida ou expirada' });
  }
  // Confirma que a conta continua ativa e usa o papel atual (não o do token)
  const row = db.prepare('SELECT role, active FROM employees WHERE id = ?').get(req.user.sub);
  if (!row || !row.active) return res.status(401).json({ error: 'Conta desativada ou inexistente' });
  req.user.role = row.role;
  next();
}
