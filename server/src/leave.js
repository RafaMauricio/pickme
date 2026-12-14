// Pedidos de férias e folgas: o funcionário pede, o admin aprova (cria a ausência) ou recusa
import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { dayKey, parseDay } from './reports.js';
import { ABSENCE_LABELS } from './schedules.js';
import { notify, notifyAdmins } from './push.js';

export const DEFAULT_VACATION_DAYS = Number(process.env.VACATION_DAYS ?? 22);
const MAX_DAYS = 60;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const rangeText = (from, to) => {
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const f = (k) => { const [, m, d] = k.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
  return from === to ? f(from) : `${f(from)} a ${f(to)}`;
};
const STATUS_LABELS = { pending: 'Pendente', approved: 'Aprovado', rejected: 'Recusado', cancelled: 'Cancelado' };

/**
 * Dias úteis de um funcionário entre duas datas: dias do seu horário (seg–sex se não tiver), sem feriados.
 * Não desconta as ausências do próprio, para servir tanto a pedidos novos como a férias já marcadas.
 */
export function workdays(employeeId, fromStr, toStr) {
  const from = parseDay(fromStr), to = parseDay(toStr);
  if (!from || !to || to < from) return 0;
  const emp = db.prepare('SELECT s.days_json FROM employees e LEFT JOIN schedules s ON s.id = e.schedule_id WHERE e.id = ?').get(employeeId);
  const sched = emp?.days_json ? JSON.parse(emp.days_json) : { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 };
  const holidays = db.prepare(`SELECT date_from, date_to FROM absences WHERE employee_id IS NULL AND date_to >= ? AND date_from <= ?`).all(fromStr, toStr);
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const k = dayKey(d);
    if (sched[d.getDay()] && !holidays.some((h) => h.date_from <= k && h.date_to >= k)) n++;
  }
  return n;
}

const clip = (from, to, year) => [from < `${year}-01-01` ? `${year}-01-01` : from, to > `${year}-12-31` ? `${year}-12-31` : to];

// Saldo de férias do ano: direito, gozadas (até hoje), marcadas (aprovadas no futuro), pedidas (pendentes), disponíveis
export function vacationBalance(employeeId, year) {
  const emp = db.prepare('SELECT vacation_days FROM employees WHERE id = ?').get(employeeId);
  const allowance = emp?.vacation_days ?? DEFAULT_VACATION_DAYS;
  const today = dayKey(new Date());
  const yesterday = dayKey(addDays(new Date(), -1));
  let taken = 0, booked = 0;
  const abs = db.prepare(`SELECT date_from, date_to FROM absences WHERE employee_id = ? AND type = 'ferias' AND date_to >= ? AND date_from <= ?`)
    .all(employeeId, `${year}-01-01`, `${year}-12-31`);
  for (const a of abs) {
    const [f, t] = clip(a.date_from, a.date_to, year);
    if (f < today) taken += workdays(employeeId, f, t < yesterday ? t : yesterday);
    if (t >= today) booked += workdays(employeeId, f > today ? f : today, t);
  }
  const pend = db.prepare(`SELECT date_from, date_to FROM leave_requests WHERE employee_id = ? AND type = 'ferias' AND status = 'pending' AND date_to >= ? AND date_from <= ?`)
    .all(employeeId, `${year}-01-01`, `${year}-12-31`);
  const pending = pend.reduce((s, r) => s + workdays(employeeId, ...clip(r.date_from, r.date_to, year)), 0);
  return { year, allowance, taken, booked, pending, available: allowance - taken - booked - pending };
}

const publicRequest = (r) => ({
  id: r.id, type: r.type, label: ABSENCE_LABELS[r.type], from: r.date_from, to: r.date_to, days: r.days, note: r.note,
  status: r.status, statusLabel: STATUS_LABELS[r.status], createdAt: r.created_at,
  decidedAt: r.decided_at, decisionNote: r.decision_note, decidedBy: r.decided_by_name ?? null,
  employee: r.employee_name ? { id: r.employee_id, name: r.employee_name, employeeNumber: r.employee_number } : undefined,
});
const SELECT = `SELECT r.*, e.name AS employee_name, e.employee_number, d.name AS decided_by_name
  FROM leave_requests r JOIN employees e ON e.id = r.employee_id LEFT JOIN employees d ON d.id = r.decided_by`;

// Ausências do próprio, ou pedidos ativos, que se sobreponham ao período
function conflict(employeeId, from, to, exceptRequestId = 0) {
  const a = db.prepare(`SELECT type, date_from, date_to FROM absences WHERE employee_id = ? AND date_to >= ? AND date_from <= ? LIMIT 1`).get(employeeId, from, to);
  if (a) return `Já tem ${ABSENCE_LABELS[a.type].toLowerCase()} marcada nesses dias (${a.date_from} a ${a.date_to}).`;
  const r = db.prepare(`SELECT date_from, date_to FROM leave_requests WHERE employee_id = ? AND id != ? AND status = 'pending' AND date_to >= ? AND date_from <= ? LIMIT 1`)
    .get(employeeId, exceptRequestId, from, to);
  if (r) return `Já tem um pedido pendente para esses dias (${r.date_from} a ${r.date_to}).`;
  return null;
}

function validRange(from, to) {
  const f = parseDay(from), t = parseDay(to || from);
  if (!f || !t || t < f) return { error: 'Datas inválidas' };
  if ((t - f) / 86400000 + 1 > MAX_DAYS) return { error: `Um pedido pode ter no máximo ${MAX_DAYS} dias seguidos` };
  return { from: dayKey(f), to: dayKey(t) };
}

export const router = Router();
router.use('/leave', requireAuth);
const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' }));

// ---- Funcionário ----
router.get('/leave/me', (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear();
  const rows = db.prepare(`${SELECT} WHERE r.employee_id = ? AND r.date_to >= ? AND r.date_from <= ? ORDER BY r.date_from DESC, r.id DESC`)
    .all(req.user.sub, `${year}-01-01`, `${year}-12-31`);
  const marked = db.prepare(`SELECT id, type, date_from, date_to, note FROM absences WHERE employee_id = ? AND date_to >= ? AND date_from <= ?
    AND id NOT IN (SELECT absence_id FROM leave_requests WHERE absence_id IS NOT NULL) ORDER BY date_from`).all(req.user.sub, `${year}-01-01`, `${year}-12-31`);
  res.json({
    requests: rows.map((r) => ({ ...publicRequest(r), employee: undefined })),
    marked: marked.map((a) => ({ id: a.id, type: a.type, label: ABSENCE_LABELS[a.type], from: a.date_from, to: a.date_to, note: a.note })),
    balance: vacationBalance(req.user.sub, year),
  });
});

// Quantos dias úteis tem um período (para mostrar enquanto preenche)
router.get('/leave/preview', (req, res) => {
  const r = validRange(req.query.from, req.query.to);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ days: workdays(req.user.sub, r.from, r.to), conflict: conflict(req.user.sub, r.from, r.to) });
});

router.post('/leave', (req, res) => {
  const { type, from, to, note } = req.body || {};
  if (type !== 'ferias' && type !== 'folga') return res.status(400).json({ error: 'Escolha férias ou folga' });
  const r = validRange(from, to);
  if (r.error) return res.status(400).json({ error: r.error });
  if (r.from < dayKey(new Date())) return res.status(400).json({ error: 'Não é possível pedir dias que já passaram. Fale com o administrador.' });
  const days = workdays(req.user.sub, r.from, r.to);
  if (!days) return res.status(400).json({ error: 'Esse período não tem dias de trabalho (só folgas ou feriados).' });
  const c = conflict(req.user.sub, r.from, r.to);
  if (c) return res.status(409).json({ error: c });
  if (type === 'ferias') {
    const years = [...new Set([r.from.slice(0, 4), r.to.slice(0, 4)])].map(Number);
    for (const y of years) {
      const b = vacationBalance(req.user.sub, y);
      const need = workdays(req.user.sub, ...clip(r.from, r.to, y));
      if (need > b.available) return res.status(400).json({ error: `Só tem ${Math.max(0, b.available)} dias de férias disponíveis em ${y} (este pedido usa ${need}).` });
    }
  }
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : null;
  const id = db.prepare('INSERT INTO leave_requests (employee_id, type, date_from, date_to, days, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.sub, type, r.from, r.to, days, cleanNote).lastInsertRowid;
  const who = db.prepare('SELECT name FROM employees WHERE id = ?').get(req.user.sub)?.name;
  notifyAdmins({
    title: `Novo pedido de ${ABSENCE_LABELS[type].toLowerCase()}`,
    body: `${who}: ${rangeText(r.from, r.to)} (${days} ${days === 1 ? 'dia útil' : 'dias úteis'})`, tag: `leave-${id}`,
  }).catch(() => {});
  res.status(201).json({ request: publicRequest(db.prepare(`${SELECT} WHERE r.id = ?`).get(id)) });
});

// O funcionário cancela um pedido ainda pendente
router.delete('/leave/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(Number(req.params.id));
  if (!r || r.employee_id !== req.user.sub) return res.status(404).json({ error: 'Pedido não encontrado' });
  if (r.status !== 'pending') return res.status(400).json({ error: 'Só pode cancelar pedidos pendentes. Para anular férias aprovadas, fale com o administrador.' });
  db.prepare("UPDATE leave_requests SET status = 'cancelled', decided_at = ? WHERE id = ?").run(new Date().toISOString(), r.id);
  res.status(204).end();
});

// ---- Admin ----
router.get('/leave', adminOnly, (req, res) => {
  const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(`${SELECT} ${status ? 'WHERE r.status = ?' : ''} ORDER BY r.status = 'pending' DESC, r.date_from ${status === 'pending' ? 'ASC' : 'DESC'}, r.id DESC LIMIT 200`)
    .all(...(status ? [status] : []));
  const overlap = db.prepare(`SELECT a.type, a.date_from, a.date_to, e.name FROM absences a JOIN employees e ON e.id = a.employee_id
    WHERE a.employee_id != ? AND a.date_to >= ? AND a.date_from <= ? AND e.active = 1 ORDER BY a.date_from`);
  const overlapReq = db.prepare(`SELECT r.type, r.date_from, r.date_to, e.name FROM leave_requests r JOIN employees e ON e.id = r.employee_id
    WHERE r.employee_id != ? AND r.status = 'pending' AND r.date_to >= ? AND r.date_from <= ?`);
  res.json({
    requests: rows.map((r) => {
      const out = publicRequest(r);
      if (r.status === 'pending') {
        out.balance = vacationBalance(r.employee_id, Number(r.date_from.slice(0, 4)));
        out.overlaps = [
          ...overlap.all(r.employee_id, r.date_from, r.date_to).map((o) => ({ name: o.name, label: ABSENCE_LABELS[o.type], from: o.date_from, to: o.date_to, pending: false })),
          ...overlapReq.all(r.employee_id, r.date_from, r.date_to).map((o) => ({ name: o.name, label: ABSENCE_LABELS[o.type], from: o.date_from, to: o.date_to, pending: true })),
        ];
      }
      return out;
    }),
    pending: db.prepare("SELECT COUNT(*) AS n FROM leave_requests WHERE status = 'pending'").get().n,
  });
});

router.post('/leave/:id/decide', adminOnly, (req, res) => {
  const r = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado' });
  if (r.status !== 'pending') return res.status(400).json({ error: 'Este pedido já foi decidido' });
  const approve = req.body?.approve === true;
  const note = typeof req.body?.note === 'string' && req.body.note.trim() ? req.body.note.trim().slice(0, 200) : null;
  const now = new Date().toISOString();
  if (!approve) {
    db.prepare("UPDATE leave_requests SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(req.user.sub, now, note, r.id);
  } else {
    const a = db.prepare('SELECT type, date_from, date_to FROM absences WHERE employee_id = ? AND date_to >= ? AND date_from <= ? LIMIT 1').get(r.employee_id, r.date_from, r.date_to);
    if (a) return res.status(409).json({ error: `Já existe ${ABSENCE_LABELS[a.type].toLowerCase()} marcada nesses dias (${a.date_from} a ${a.date_to}).` });
    db.exec('BEGIN');
    try {
      const absenceId = db.prepare('INSERT INTO absences (employee_id, type, date_from, date_to, note, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(r.employee_id, r.type, r.date_from, r.date_to, r.note ? r.note.slice(0, 60) : 'Pedido aprovado', req.user.sub).lastInsertRowid;
      db.prepare("UPDATE leave_requests SET status = 'approved', decided_by = ?, decided_at = ?, decision_note = ?, absence_id = ? WHERE id = ?")
        .run(req.user.sub, now, note, absenceId, r.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  notify(r.employee_id, {
    title: `${ABSENCE_LABELS[r.type]} ${approve ? 'aprovadas ✅' : 'recusadas'}`.replace('Folga aprovadas', 'Folga aprovada').replace('Folga recusadas', 'Folga recusada'),
    body: `${rangeText(r.date_from, r.date_to)}${note ? ` · ${note}` : ''}`, tag: `leave-${r.id}`,
  }).catch(() => {});
  res.json({ request: publicRequest(db.prepare(`${SELECT} WHERE r.id = ?`).get(r.id)) });
});

// Anular um pedido aprovado (apaga a ausência criada)
router.post('/leave/:id/cancel', adminOnly, (req, res) => {
  const r = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Pedido não encontrado' });
  if (r.status !== 'approved') return res.status(400).json({ error: 'Só pedidos aprovados podem ser anulados' });
  if (r.absence_id) db.prepare('DELETE FROM absences WHERE id = ?').run(r.absence_id);
  db.prepare("UPDATE leave_requests SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?").run(req.user.sub, new Date().toISOString(), r.id);
  res.status(204).end();
});

export const pendingLeaveCount = () => db.prepare("SELECT COUNT(*) AS n FROM leave_requests WHERE status = 'pending'").get().n;
