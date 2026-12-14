// Painel do administrador: indicadores do dia, horas da semana, alertas e picagens de hoje
import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { dayKey } from './reports.js';
import { computeCalendar, LATE_TOLERANCE_MIN } from './schedules.js';
import { backupStatus } from './backup.js';
import { pendingLeaveCount } from './leave.js';

const LONG_SHIFT_MIN = 10 * 60; // turno aberto há mais de 10h → provavelmente esqueceu-se da saída
const INCIDENT_DAYS = 14;

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const router = Router();
router.get('/dashboard', requireAuth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Sem permissão' });

  const now = new Date();
  const today = dayKey(now);
  const monday = addDays(now, -((now.getDay() + 6) % 7));
  const weekKeys = Array.from({ length: 7 }, (_, i) => dayKey(addDays(monday, i)));   // semana atual (seg–dom)
  const lastKeys = Array.from({ length: 7 }, (_, i) => dayKey(addDays(now, i - 6)));   // últimos 7 dias, para o gráfico
  const from = [dayKey(addDays(now, -INCIDENT_DAYS)), weekKeys[0], lastKeys[0]].sort()[0];

  const all = db.prepare('SELECT id, name, employee_number, active, schedule_id FROM employees ORDER BY name COLLATE NOCASE').all();
  const active = all.filter((e) => e.active);

  const weekTotals = Object.fromEntries([...weekKeys, ...lastKeys].map((k) => [k, 0]));
  const incidents = [];
  const longShifts = [];
  const notPunched = [];   // devia já ter entrado (horário de hoje + tolerância) e ainda não picou
  const late = [];         // entrou hoje depois da hora + tolerância
  const absentDays = [];   // faltas: dia de trabalho sem picagens nem ausência registada (últimos 14 dias)
  const away = [];         // de férias, folga, baixa… hoje
  const noSchedule = [];
  const todayRows = [];
  let hoursToday = 0;
  let expectedToday = 0;

  for (const e of active) {
    const employee = { id: e.id, name: e.name, employeeNumber: e.employee_number };
    const { days, hasSchedule } = computeCalendar(e.id, from, [weekKeys[6], today].sort().at(-1), { now });
    if (!hasSchedule) noSchedule.push(employee);
    for (const d of days) {
      if (d.date in weekTotals) weekTotals[d.date] += d.workedMin;
      if (d.incomplete && d.date < today) incidents.push({ employee, date: d.date });
      if (d.absent && d.date >= dayKey(addDays(now, -INCIDENT_DAYS))) absentDays.push({ employee, date: d.date });
    }
    const t = days.find((d) => d.date === today);
    if (t?.expectedMin) expectedToday++;
    if (t?.absence && !t.absence.everyone) away.push({ employee, type: t.absence.type, label: t.absence.label });
    if (t?.missingToday) notPunched.push({ ...employee, start: t.schedule.start });
    if (!t || !t.punches.length) continue;
    if (t.lateMin) late.push({ employee, lateMin: t.lateMin, start: t.schedule.start, firstIn: t.firstIn });

    hoursToday += t.workedMin;
    const last = t.punches.at(-1);
    const status = t.ongoing ? (last.type === 'break_start' ? 'pausa' : 'servico') : t.incomplete ? 'incompleto' : 'terminado';
    if (t.ongoing && t.workedMin > LONG_SHIFT_MIN) longShifts.push({ employee, workedMin: t.workedMin });
    todayRows.push({
      employee,
      location: [...t.punches].reverse().find((p) => p.locationName)?.locationName ?? null,
      firstIn: t.firstIn, lastOut: t.ongoing ? null : t.lastOut,
      breakMin: t.breakMin, workedMin: t.workedMin, status,
      lastAt: last.at,
      lateMin: t.lateMin,
      schedule: t.schedule ? { start: t.schedule.start, end: t.schedule.end } : null,
    });
  }

  todayRows.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  incidents.sort((a, b) => b.date.localeCompare(a.date));
  absentDays.sort((a, b) => b.date.localeCompare(a.date));
  const holiday = db.prepare("SELECT note FROM absences WHERE employee_id IS NULL AND date_from <= ? AND date_to >= ? LIMIT 1").get(today, today);
  const week = lastKeys.map((date) => ({ date, workedMin: weekTotals[date] }));
  const pastWorked = week.filter((d) => d.workedMin > 0);

  res.json({
    today,
    kpis: {
      activeEmployees: active.length,
      totalEmployees: all.length,
      punchedToday: todayRows.length,
      workingNow: todayRows.filter((r) => r.status === 'servico').length,
      onBreakNow: todayRows.filter((r) => r.status === 'pausa').length,
      hoursTodayMin: hoursToday,
      hoursWeekMin: weekKeys.reduce((s, k) => s + weekTotals[k], 0),
      incidents: incidents.length,
      expectedToday,
      lateToday: late.length,
      absentDays: absentDays.length,
    },
    holiday: holiday ? holiday.note || 'Feriado' : null,
    toleranceMin: LATE_TOLERANCE_MIN,
    week,
    weekAverageMin: pastWorked.length ? Math.round(pastWorked.reduce((s, d) => s + d.workedMin, 0) / pastWorked.length) : 0,
    alerts: {
      incidents: incidents.slice(0, 20), longShifts, notPunched, late, absentDays: absentDays.slice(0, 20), away,
      noSchedule, backup: backupStatus(), pendingLeave: pendingLeaveCount(),
    },
    todayRows,
  });
});
