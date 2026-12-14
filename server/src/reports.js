import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { publicPunch } from './punches.js';
import { computeCalendar, calendarTotals, bankBalance, planFor } from './schedules.js';

// Turnos podem atravessar a meia-noite: vamos buscar picagens desde algumas horas antes do início do período
const LOOKBACK_MS = 16 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 400;

// "YYYY-MM-DD" no fuso horário do servidor (TZ)
export const dayKey = (d) => d.toLocaleDateString('sv-SE');
export const parseDay = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return dayKey(date) === s ? date : null;
};

/**
 * Calcula as horas trabalhadas por dia. O tempo de um turno conta para o dia em que se registou a entrada.
 * - trabalho = (entrada → início de pausa) + (fim de pausa → … → saída)
 * - um turno de um dia anterior sem saída fica "incompleto" e o troço aberto não conta
 * - um turno de hoje ainda aberto conta até agora ("em curso")
 */
export function computeDays(employeeId, fromStr, toStr) {
  const from = parseDay(fromStr);
  const to = parseDay(toStr);
  if (!from || !to || to < from) throw Object.assign(new Error('Período inválido'), { status: 400 });
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
  if ((end - from) / 86400000 > MAX_RANGE_DAYS) throw Object.assign(new Error('Período demasiado longo'), { status: 400 });

  const rows = db.prepare(`
    SELECT p.*, l.name AS location_name,
      (SELECT a.reason FROM punch_audit a WHERE a.punch_id = p.id ORDER BY a.id DESC LIMIT 1) AS note
    FROM punches p LEFT JOIN locations l ON l.id = p.location_id
    WHERE p.employee_id = ? AND p.created_at >= ? AND p.created_at < ? AND p.deleted_at IS NULL
    ORDER BY p.created_at, p.id`).all(employeeId, new Date(from - LOOKBACK_MS).toISOString(), end.toISOString());

  const now = new Date();
  const today = dayKey(now);
  const days = new Map();
  const day = (key) => {
    if (!days.has(key)) days.set(key, { date: key, workedMin: 0, breakMin: 0, firstIn: null, lastOut: null, incomplete: false, ongoing: false, punches: [], _w: 0, _b: 0 });
    return days.get(key);
  };

  let shiftDay = null; // dia do turno atual (dia da entrada)
  let workStart = null; // início do troço de trabalho aberto
  let breakStart = null; // início da pausa aberta

  const closeOpen = () => {
    // turno anterior ficou por fechar (ex.: esqueceu-se de picar a saída)
    if (shiftDay && (workStart || breakStart)) day(shiftDay).incomplete = true;
    workStart = breakStart = null;
  };

  for (const r of rows) {
    const t = new Date(r.created_at);
    if (r.type === 'in') {
      closeOpen();
      shiftDay = dayKey(t);
      workStart = t;
      const d = day(shiftDay);
      if (!d.firstIn) d.firstIn = r.created_at;
    } else if (!shiftDay) {
      // sem entrada antes: pertence a um turno anterior ao período pedido, ou é uma picagem órfã
      if (t < from) continue;
      const d = day(dayKey(t));
      d.incomplete = true;
      d.punches.push(publicPunch(r));
      continue;
    } else if (r.type === 'break_start' && workStart) {
      day(shiftDay)._w += t - workStart;
      workStart = null;
      breakStart = t;
    } else if (r.type === 'break_end' && breakStart) {
      day(shiftDay)._b += t - breakStart;
      breakStart = null;
      workStart = t;
    } else if (r.type === 'out' && workStart) {
      const d = day(shiftDay);
      d._w += t - workStart;
      d.lastOut = r.created_at;
      workStart = null;
    } else {
      day(shiftDay).incomplete = true; // sequência inesperada
    }
    day(shiftDay).punches.push(publicPunch(r));
  }

  if (shiftDay && (workStart || breakStart)) {
    const d = day(shiftDay);
    // turno aberto: se começou há menos de 16h está "em curso" e conta até agora
    const started = new Date(d.firstIn ?? now);
    if ((shiftDay === today || now - started < LOOKBACK_MS)) {
      d.ongoing = true;
      if (workStart) d._w += now - workStart;
      if (breakStart) d._b += now - breakStart;
    } else {
      d.incomplete = true;
    }
  }

  const result = [...days.values()]
    .filter((d) => d.date >= fromStr && d.date <= toStr)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ _w, _b, ...d }) => ({ ...d, workedMin: Math.round(_w / 60000), breakMin: Math.round(_b / 60000) }));
  return result;
}

export const router = Router();
router.use('/reports', requireAuth);

const handle = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
};

// Horas por dia de um funcionário. Funcionários só veem as suas; admins veem qualquer um.
router.get('/reports/hours', handle((req, res) => {
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : req.user.sub;
  if (employeeId !== req.user.sub && req.user.role !== 'admin') return res.status(403).json({ error: 'Sem permissão' });
  const emp = db.prepare('SELECT id, name, employee_number FROM employees WHERE id = ?').get(employeeId);
  if (!emp) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const { days, scheduleName, hasSchedule } = computeCalendar(emp.id, req.query.from, req.query.to);
  res.json({
    employee: { id: emp.id, name: emp.name, employeeNumber: emp.employee_number, scheduleName },
    days, totals: calendarTotals(days), hasSchedule, bankMin: hasSchedule ? bankBalance(emp.id) : null,
    plan: planFor(emp.id, req.query.from, req.query.to),
  });
}));

// Resumo da equipa (admin)
router.get('/reports/summary', handle((req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Sem permissão' });
  const employees = db.prepare('SELECT id, name, employee_number, active FROM employees ORDER BY name COLLATE NOCASE').all();
  const rows = employees
    .map((e) => {
      const c = computeCalendar(e.id, req.query.from, req.query.to);
      return { employee: { id: e.id, name: e.name, employeeNumber: e.employee_number, active: !!e.active, scheduleName: c.scheduleName }, ...calendarTotals(c.days) };
    })
    .filter((r) => r.employee.active || r.workedMin > 0);
  res.json({ rows });
}));
