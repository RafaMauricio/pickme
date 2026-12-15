// Horários, ausências (feriados, férias, folgas, baixas) e o cálculo de previsto / atrasos / faltas / saldo
import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { computeDays, dayKey, parseDay } from './reports.js';

export const LATE_TOLERANCE_MIN = Number(process.env.LATE_TOLERANCE_MIN ?? 10);
export const ABSENCE_LABELS = {
  feriado: 'Feriado', ferias: 'Férias', folga: 'Folga', baixa: 'Baixa médica', falta_justificada: 'Falta justificada', falta_injustificada: 'Falta injustificada', outro: 'Ausência',
};
const BANK_MAX_DAYS = 399;

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Minutos previstos de um dia do horário (fim ≤ início → acaba no dia seguinte)
export const expectedOf = (s) => {
  if (!s) return 0;
  let span = toMin(s.end) - toMin(s.start);
  if (span <= 0) span += 1440;
  return Math.max(0, span - (s.breakMin || 0));
};

export const publicSchedule = (r) => {
  const days = JSON.parse(r.days_json);
  return {
    id: r.id, name: r.name, days,
    weeklyMin: Object.values(days).reduce((s, d) => s + expectedOf(d), 0),
    employees: r.employees ?? undefined,
  };
};

function validateDays(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (!/^[0-6]$/.test(k)) return null;
    if (!v) continue;
    const breakMin = Number(v.breakMin ?? 0);
    if (!isTime(v.start) || !isTime(v.end) || v.start === v.end) return null;
    if (!Number.isInteger(breakMin) || breakMin < 0 || breakMin >= expectedOf({ ...v, breakMin: 0 })) return null;
    out[k] = { start: v.start, end: v.end, breakMin };
  }
  return Object.keys(out).length ? out : null;
}

// Ausências de um funcionário (as dele e as de todos) entre duas datas
function absencesFor(employeeId, from, to) {
  return db.prepare(`SELECT * FROM absences WHERE (employee_id = ? OR employee_id IS NULL) AND date_to >= ? AND date_from <= ?
    ORDER BY employee_id IS NULL, id`).all(employeeId, from, to);
}

/**
 * Junta as horas trabalhadas com o horário e as ausências, dia a dia.
 * Por dia: expectedMin (previsto), lateMin (atraso além da tolerância), absent (falta), balanceMin (trabalhado − previsto).
 * balanceMin é null em dias futuros, de hoje, em curso ou incompletos (só conta dias fechados).
 * Devolve os dias com picagens, os dias de trabalho previstos até hoje e os dias de ausência.
 */
export function computeCalendar(employeeId, fromStr, toStr, { now = new Date() } = {}) {
  const worked = computeDays(employeeId, fromStr, toStr); // valida o período
  const emp = db.prepare(`SELECT e.schedule_from, e.created_at, s.days_json, s.name AS schedule_name
    FROM employees e LEFT JOIN schedules s ON s.id = e.schedule_id WHERE e.id = ?`).get(employeeId);
  const sched = emp?.days_json ? JSON.parse(emp.days_json) : null;
  const since = emp?.schedule_from ?? '9999-12-31';
  const absences = absencesFor(employeeId, fromStr, toStr);
  const byDate = new Map(worked.map((d) => [d.date, d]));
  const today = dayKey(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const days = [];
  for (let d = parseDay(fromStr), end = parseDay(toStr); d <= end; d = addDays(d, 1)) {
    const date = dayKey(d);
    const w = byDate.get(date);
    const a = absences.find((x) => x.date_from <= date && x.date_to >= date);
    const scheduled = !!sched && date >= since; // há horário a contar neste dia
    const s = scheduled ? sched[d.getDay()] ?? null : null;
    const unjustified = a?.type === 'falta_injustificada'; // conta como falta: mantém as horas previstas
    const expectedMin = s && (!a || unjustified) ? expectedOf(s) : 0;
    const hasPunches = !!w?.punches.length;

    let lateMin = 0;
    if (expectedMin && w?.firstIn) {
      const f = new Date(w.firstIn);
      const diff = f.getHours() * 60 + f.getMinutes() - toMin(s.start);
      if (diff > LATE_TOLERANCE_MIN) lateMin = diff;
    }
    const absent = (expectedMin > 0 && !hasPunches && date < today) || (unjustified && date <= today);
    let balanceMin = null;
    if (scheduled && date < today && !(w?.incomplete) && !(w?.ongoing)) balanceMin = (w?.workedMin ?? 0) - expectedMin;
    // Hoje ainda sem picagem, já depois da hora de entrada + tolerância
    const missingToday = !unjustified && date === today && expectedMin > 0 && !hasPunches && nowMin > toMin(s.start) + LATE_TOLERANCE_MIN;

    if (!w && !a && !(expectedMin && date <= today)) continue;
    days.push({
      ...(w ?? { date, workedMin: 0, breakMin: 0, firstIn: null, lastOut: null, incomplete: false, ongoing: false, punches: [] }),
      expectedMin,
      schedule: s && (!a || unjustified) ? s : null,
      absence: a ? { id: a.id, type: a.type, label: ABSENCE_LABELS[a.type], note: a.note, everyone: a.employee_id == null } : null,
      lateMin, absent, missingToday, balanceMin,
    });
  }
  return { days, scheduleName: emp?.schedule_name ?? null, hasSchedule: !!sched };
}

// Plano de cada dia do período (para o calendário): trabalho, folga semanal, ou o tipo de ausência
export function planFor(employeeId, fromStr, toStr) {
  const from = parseDay(fromStr), to = parseDay(toStr);
  if (!from || !to || to < from || (to - from) / 86400000 > 400) throw Object.assign(new Error('Período inválido'), { status: 400 });
  const emp = db.prepare(`SELECT e.schedule_from, s.days_json FROM employees e LEFT JOIN schedules s ON s.id = e.schedule_id WHERE e.id = ?`).get(employeeId);
  const sched = emp?.days_json ? JSON.parse(emp.days_json) : null;
  const since = emp?.schedule_from ?? '9999-12-31';
  const absences = absencesFor(employeeId, fromStr, toStr);
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const date = dayKey(d);
    const a = absences.find((x) => x.date_from <= date && x.date_to >= date);
    const s = sched && date >= since ? sched[d.getDay()] ?? null : undefined; // undefined = ainda sem horário
    const kind = a ? a.type : s === undefined ? 'sem' : s ? 'trabalho' : 'folga';
    out.push({
      date, kind,
      label: a ? (a.note && a.employee_id == null ? a.note : ABSENCE_LABELS[a.type]) : kind === 'folga' ? 'Folga' : kind === 'trabalho' ? `${s.start}–${s.end}` : '',
      note: a?.note ?? null,
      start: kind === 'trabalho' || (kind === 'falta_injustificada' && s) ? s.start : null,
      end: kind === 'trabalho' || (kind === 'falta_injustificada' && s) ? s.end : null,
      expectedMin: kind === 'trabalho' || (kind === 'falta_injustificada' && s) ? expectedOf(s) : 0,
      absenceId: a?.id ?? null, absenceEveryone: a ? a.employee_id == null : false,
      absenceFrom: a?.date_from ?? null, absenceTo: a?.date_to ?? null,
    });
  }
  return out;
}

export const calendarTotals = (days, today = dayKey(new Date())) => ({
  workedMin: days.reduce((s, d) => s + d.workedMin, 0),
  breakMin: days.reduce((s, d) => s + d.breakMin, 0),
  daysWorked: days.filter((d) => d.workedMin > 0 || d.ongoing).length,
  incompleteDays: days.filter((d) => d.incomplete).length,
  expectedMin: days.filter((d) => d.date <= today).reduce((s, d) => s + d.expectedMin, 0),
  balanceMin: days.reduce((s, d) => s + (d.balanceMin ?? 0), 0),
  lateCount: days.filter((d) => d.lateMin > 0).length,
  lateMin: days.reduce((s, d) => s + d.lateMin, 0),
  absentDays: days.filter((d) => d.absent).length,
  absenceDays: days.filter((d) => d.absence && d.date <= today && d.absence.type !== 'feriado' && d.absence.type !== 'falta_injustificada').length,
});

// Banco de horas: saldo acumulado desde que o horário foi atribuído (até ontem; máx. ~13 meses)
export function bankBalance(employeeId, now = new Date()) {
  const emp = db.prepare('SELECT schedule_from FROM employees WHERE id = ?').get(employeeId);
  const yesterday = dayKey(addDays(now, -1));
  if (!emp?.schedule_from || emp.schedule_from > yesterday) return 0;
  const floor = dayKey(addDays(now, -BANK_MAX_DAYS));
  const from = emp.schedule_from > floor ? emp.schedule_from : floor;
  return computeCalendar(employeeId, from, yesterday, { now }).days.reduce((s, d) => s + (d.balanceMin ?? 0), 0);
}

// Horário e ausência de hoje (para o ecrã de picagem e o painel)
export function todayPlan(employeeId, now = new Date()) {
  const today = dayKey(now);
  const { days, hasSchedule } = computeCalendar(employeeId, today, today, { now });
  const d = days[0];
  return {
    hasSchedule,
    schedule: d?.schedule ? { ...d.schedule, expectedMin: d.expectedMin } : null,
    absence: d?.absence ?? null,
    lateMin: d?.lateMin ?? 0,
    missing: !!d?.missingToday,
  };
}

// Feriados nacionais de Portugal (inclui Sexta-feira Santa, Páscoa e Corpo de Deus)
export function portugueseHolidays(year) {
  // Páscoa (algoritmo de Meeus/Jones/Butcher)
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = new Date(year, month - 1, day);
  const fixed = (mm, dd) => dayKey(new Date(year, mm - 1, dd));
  return [
    [fixed(1, 1), 'Ano Novo'],
    [dayKey(addDays(easter, -2)), 'Sexta-feira Santa'],
    [dayKey(easter), 'Páscoa'],
    [fixed(4, 25), 'Dia da Liberdade'],
    [fixed(5, 1), 'Dia do Trabalhador'],
    [dayKey(addDays(easter, 60)), 'Corpo de Deus'],
    [fixed(6, 10), 'Dia de Portugal'],
    [fixed(8, 15), 'Assunção de Nossa Senhora'],
    [fixed(10, 5), 'Implantação da República'],
    [fixed(11, 1), 'Dia de Todos os Santos'],
    [fixed(12, 1), 'Restauração da Independência'],
    [fixed(12, 8), 'Imaculada Conceição'],
    [fixed(12, 25), 'Natal'],
  ].map(([date, name]) => ({ date, name }));
}

// ---------- API (admin) ----------
export const router = Router();
const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' }));
router.use(['/schedules', '/absences'], requireAuth, adminOnly);


// ---- Ausências de uma pessoa sem sobreposições ----
const nextDay = (k) => dayKey(addDays(parseDay(k), 1));
const prevDay = (k) => dayKey(addDays(parseDay(k), -1));
const span = (a) => ({ type: a.type, from: a.date_from, to: a.date_to });

/**
 * Regista uma ausência de um funcionário e acerta as que já existiam:
 *  - do mesmo tipo, sobrepostas ou encostadas → juntam-se num só registo (ex.: férias 21–25 + 21–30 = 21–30);
 *  - de outro tipo, sobrepostas → a nova prevalece nesses dias (a antiga é encurtada, dividida ou apagada).
 * Devolve { id, merged: [...], replaced: [...] } com os períodos antigos afetados.
 */
export function placeAbsence({ employeeId, type, from, to, note = null, by = null }) {
  const merged = [], replaced = [];
  db.exec('BEGIN');
  try {
    const near = db.prepare(`SELECT * FROM absences WHERE employee_id = ? AND date_to >= ? AND date_from <= ? ORDER BY date_from, id`)
      .all(employeeId, prevDay(from), nextDay(to));
    const same = near.filter((a) => a.type === type);
    for (const a of same) { if (a.date_from < from) from = a.date_from; if (a.date_to > to) to = a.date_to; }
    let id;
    if (same.length) {
      // mantém o registo ligado a um pedido aprovado, se houver
      const linked = db.prepare(`SELECT absence_id FROM leave_requests WHERE absence_id IN (${same.map(() => '?').join(',')}) LIMIT 1`).get(...same.map((a) => a.id));
      const keep = same.find((a) => a.id === linked?.absence_id) ?? same[0];
      id = keep.id;
      db.prepare('UPDATE absences SET date_from = ?, date_to = ?, note = COALESCE(?, note) WHERE id = ?').run(from, to, note, id);
      for (const a of same) {
        merged.push(span(a));
        if (a.id === id) continue;
        db.prepare('UPDATE leave_requests SET absence_id = ? WHERE absence_id = ?').run(id, a.id);
        db.prepare('DELETE FROM absences WHERE id = ?').run(a.id);
      }
    } else {
      id = Number(db.prepare('INSERT INTO absences (employee_id, type, date_from, date_to, note, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(employeeId, type, from, to, note, by).lastInsertRowid);
    }
    for (const a of near) {
      if (a.type === type || a.date_to < from || a.date_from > to) continue;
      replaced.push(span(a));
      if (a.date_from >= from && a.date_to <= to) {
        db.prepare('DELETE FROM absences WHERE id = ?').run(a.id);
        // pedido aprovado ligado: passa para o que resta dessa ausência; se não restar nada, fica cancelado
        for (const lr of db.prepare("SELECT id, date_from, date_to FROM leave_requests WHERE absence_id = ? AND status = 'approved'").all(a.id)) {
          const rest = db.prepare('SELECT id FROM absences WHERE employee_id = ? AND type = ? AND date_to >= ? AND date_from <= ? ORDER BY date_from LIMIT 1')
            .get(employeeId, a.type, lr.date_from, lr.date_to);
          if (rest) db.prepare('UPDATE leave_requests SET absence_id = ? WHERE id = ?').run(rest.id, lr.id);
          else db.prepare("UPDATE leave_requests SET status = 'cancelled', decided_at = ? WHERE id = ?").run(new Date().toISOString(), lr.id);
        }
      } else if (a.date_from < from && a.date_to > to) {
        db.prepare('UPDATE absences SET date_to = ? WHERE id = ?').run(prevDay(from), a.id);
        db.prepare('INSERT INTO absences (employee_id, type, date_from, date_to, note, created_by) VALUES (?, ?, ?, ?, ?, ?)')
          .run(employeeId, a.type, nextDay(to), a.date_to, a.note, a.created_by);
      } else if (a.date_from < from) {
        db.prepare('UPDATE absences SET date_to = ? WHERE id = ?').run(prevDay(from), a.id);
      } else {
        db.prepare('UPDATE absences SET date_from = ? WHERE id = ?').run(nextDay(to), a.id);
      }
    }
    db.exec('COMMIT');
    return { id, merged, replaced };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Arranque: junta ausências repetidas do mesmo tipo já existentes (criadas antes desta regra)
export function mergeDuplicateAbsences() {
  const rows = db.prepare(`SELECT a.* FROM absences a WHERE a.employee_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM absences b WHERE b.employee_id = a.employee_id AND b.type = a.type AND b.id <> a.id
      AND b.date_from <= date(a.date_to, '+1 day') AND b.date_to >= date(a.date_from, '-1 day')) ORDER BY a.id`).all();
  const seen = new Set();
  let n = 0;
  for (const a of rows) {
    if (seen.has(a.id)) continue;
    const still = db.prepare('SELECT * FROM absences WHERE id = ?').get(a.id);
    if (!still) continue;
    const r = placeAbsence({ employeeId: still.employee_id, type: still.type, from: still.date_from, to: still.date_to, by: still.created_by });
    seen.add(r.id); n++;
  }
  return n;
}

const getSchedule = (id) => db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
const cleanName = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);

// Mapa mensal da equipa: plano de cada dia (horário/folga/ausência) + o que aconteceu (horas, faltas, atrasos)
router.get('/schedules/map', (req, res) => {
  const m = /^(\d{4})-(\d{2})$/.exec(req.query.month || '');
  if (!m || +m[2] < 1 || +m[2] > 12) return res.status(400).json({ error: 'Mês inválido (AAAA-MM)' });
  const first = new Date(+m[1], +m[2] - 1, 1), last = new Date(+m[1], +m[2], 0);
  const from = dayKey(first), to = dayKey(last), today = dayKey(new Date());
  const employees = db.prepare(`SELECT e.id, e.name, e.employee_number, e.active, s.name AS schedule_name, s.id AS schedule_id
    FROM employees e LEFT JOIN schedules s ON s.id = e.schedule_id ORDER BY s.name IS NULL, s.name COLLATE NOCASE, e.name COLLATE NOCASE`).all();
  const holidays = db.prepare(`SELECT date_from, date_to, note FROM absences WHERE employee_id IS NULL AND date_to >= ? AND date_from <= ?`).all(from, to);

  const rows = [];
  for (const e of employees) {
    const { days } = computeCalendar(e.id, from, to);
    if (!e.active && !days.some((d) => d.punches.length)) continue;
    const byDate = new Map(days.map((d) => [d.date, d]));
    const plan = planFor(e.id, from, to);
    const cells = plan.map((p) => {
      const d = byDate.get(p.date);
      return {
        date: p.date, kind: p.kind, label: p.label, note: p.note, start: p.start, end: p.end, expectedMin: p.expectedMin,
        absenceId: p.absenceId, absenceEveryone: p.absenceEveryone, absenceFrom: p.absenceFrom, absenceTo: p.absenceTo,
        workedMin: d?.workedMin ?? 0, hasPunches: !!d?.punches.length, firstIn: d?.firstIn ?? null, lastOut: d?.lastOut ?? null,
        absent: !!d?.absent, lateMin: d?.lateMin ?? 0, incomplete: !!d?.incomplete, ongoing: !!d?.ongoing,
      };
    });
    const t = calendarTotals(days, today);
    rows.push({
      employee: { id: e.id, name: e.name, employeeNumber: e.employee_number, active: !!e.active, scheduleId: e.schedule_id, scheduleName: e.schedule_name },
      cells,
      totals: {
        plannedMin: plan.reduce((s, p) => s + p.expectedMin, 0),
        workedMin: t.workedMin, balanceMin: t.balanceMin, lateCount: t.lateCount, absentDays: t.absentDays,
        folgas: plan.filter((p) => p.kind === 'folga').length,
        ferias: plan.filter((p) => p.kind === 'ferias').length,
        baixa: plan.filter((p) => p.kind === 'baixa').length,
        workDays: plan.filter((p) => p.kind === 'trabalho').length,
      },
    });
  }
  const dates = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const k = dayKey(d);
    const h = holidays.find((x) => x.date_from <= k && x.date_to >= k);
    dates.push({ date: k, weekday: d.getDay(), holiday: h ? h.note || 'Feriado' : null, working: rows.filter((r) => r.cells.find((c) => c.date === k)?.kind === 'trabalho').length });
  }
  res.json({ month: `${m[1]}-${m[2]}`, today, dates, rows, toleranceMin: LATE_TOLERANCE_MIN });
});

router.get('/schedules', (_req, res) => {
  const rows = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM employees e WHERE e.schedule_id = s.id AND e.active = 1) AS employees
    FROM schedules s ORDER BY s.name COLLATE NOCASE`).all();
  res.json({ schedules: rows.map(publicSchedule), toleranceMin: LATE_TOLERANCE_MIN });
});

router.post('/schedules', (req, res) => {
  const name = cleanName(req.body?.name);
  const days = validateDays(req.body?.days);
  if (!name) return res.status(400).json({ error: 'Dê um nome ao horário' });
  if (!days) return res.status(400).json({ error: 'Indique pelo menos um dia com hora de entrada e saída válidas (a pausa tem de ser menor que o turno)' });
  const r = db.prepare('INSERT INTO schedules (name, days_json) VALUES (?, ?)').run(name, JSON.stringify(days));
  res.status(201).json({ schedule: publicSchedule(getSchedule(r.lastInsertRowid)) });
});

router.put('/schedules/:id', (req, res) => {
  const s = getSchedule(Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Horário não encontrado' });
  const name = cleanName(req.body?.name);
  const days = validateDays(req.body?.days);
  if (!name) return res.status(400).json({ error: 'Dê um nome ao horário' });
  if (!days) return res.status(400).json({ error: 'Indique pelo menos um dia com hora de entrada e saída válidas (a pausa tem de ser menor que o turno)' });
  db.prepare('UPDATE schedules SET name = ?, days_json = ? WHERE id = ?').run(name, JSON.stringify(days), s.id);
  res.json({ schedule: publicSchedule(getSchedule(s.id)) });
});

router.delete('/schedules/:id', (req, res) => {
  const s = getSchedule(Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Horário não encontrado' });
  const n = db.prepare('SELECT COUNT(*) AS n FROM employees WHERE schedule_id = ?').get(s.id).n;
  if (n) return res.status(409).json({ error: `Este horário está atribuído a ${n} funcionário(s). Mude-os primeiro para outro horário.` });
  db.prepare('DELETE FROM schedules WHERE id = ?').run(s.id);
  res.status(204).end();
});

// Dias úteis de um período para a pessoa (segundo o horário dela, ou seg–sex), sem feriados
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

const publicAbsence = (r) => ({
  id: r.id, type: r.type, label: ABSENCE_LABELS[r.type], from: r.date_from, to: r.date_to, note: r.note,
  employee: r.employee_id ? { id: r.employee_id, name: r.employee_name } : null,
  workdays: r.employee_id ? workdays(r.employee_id, r.date_from, r.date_to) : null,
});

router.get('/absences', (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear();
  const rows = db.prepare(`SELECT a.*, e.name AS employee_name FROM absences a LEFT JOIN employees e ON e.id = a.employee_id
    WHERE a.date_to >= ? AND a.date_from <= ? ORDER BY a.date_from, a.id`).all(`${year}-01-01`, `${year}-12-31`);
  res.json({ absences: rows.map(publicAbsence) });
});

router.post('/absences', (req, res) => {
  const { employeeId, type, from, to, note } = req.body || {};
  if (!ABSENCE_LABELS[type]) return res.status(400).json({ error: 'Tipo de ausência inválido' });
  const f = parseDay(from), t = parseDay(to || from);
  if (!f || !t || t < f) return res.status(400).json({ error: 'Datas inválidas' });
  if ((t - f) / 86400000 > 366) return res.status(400).json({ error: 'Período demasiado longo' });
  let emp = null;
  if (type !== 'feriado' || employeeId) {
    emp = db.prepare('SELECT id FROM employees WHERE id = ?').get(Number(employeeId));
    if (!emp) return res.status(400).json({ error: 'Escolha o funcionário' });
  }
  const placed = emp
    ? placeAbsence({ employeeId: emp.id, type, from: dayKey(f), to: dayKey(t), note: cleanName(note), by: req.user.sub })
    : { id: Number(db.prepare('INSERT INTO absences (employee_id, type, date_from, date_to, note, created_by) VALUES (NULL, ?, ?, ?, ?, ?)')
        .run(type, dayKey(f), dayKey(t), cleanName(note), req.user.sub).lastInsertRowid), merged: [], replaced: [] };
  const row = db.prepare('SELECT a.*, e.name AS employee_name FROM absences a LEFT JOIN employees e ON e.id = a.employee_id WHERE a.id = ?')
    .get(placed.id);
  res.status(201).json({ absence: publicAbsence(row), merged: placed.merged, replaced: placed.replaced });
});

router.delete('/absences/:id', (req, res) => {
  const r = db.prepare('DELETE FROM absences WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Ausência não encontrada' });
  // Se veio de um pedido aprovado, o pedido passa a cancelado
  db.prepare("UPDATE leave_requests SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE absence_id = ? AND status = 'approved'")
    .run(req.user.sub, new Date().toISOString(), Number(req.params.id));
  res.status(204).end();
});

// Junta os feriados nacionais de um ano (ignora os que já existem)
router.post('/absences/holidays', (req, res) => {
  const year = Number(req.body?.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ error: 'Ano inválido' });
  const exists = db.prepare("SELECT 1 FROM absences WHERE employee_id IS NULL AND type = 'feriado' AND date_from <= ? AND date_to >= ?");
  const insert = db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to, note, created_by) VALUES (NULL, 'feriado', ?, ?, ?, ?)");
  let added = 0;
  for (const h of portugueseHolidays(year)) {
    if (exists.get(h.date, h.date)) continue;
    insert.run(h.date, h.date, h.name, req.user.sub);
    added++;
  }
  res.json({ added });
});
