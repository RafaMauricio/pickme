// Exportação para Excel (.xlsx): resumo, horas por dia, picagens e registo de alterações
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { computeCalendar, calendarTotals } from './schedules.js';

const BRAND = 'FF2457E6';
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const STATUS = (d) => (d.ongoing ? 'Em curso' : d.incomplete ? 'Incompleto' : d.absent ? 'Falta'
  : d.absence && !d.punches.length ? d.absence.label : d.punches.length ? 'Completo' : '');
const HOURS = '+0.00;-0.00;0.00'; // saldo em horas decimais (o Excel não mostra durações negativas)
const hours = (min) => (min == null ? null : Math.round((min / 60) * 100) / 100);
const ORIGIN = { web: 'Web', mobile: 'Telemóvel', admin: 'Adicionada pelo admin' };

// O Excel não tem fusos horários: gravamos a hora local (TZ do servidor) como se fosse UTC
const excelDateTime = (isoOrDate) => {
  const d = new Date(isoOrDate);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
};
const excelDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const duration = (min) => min / 1440; // fração de dia → formato [h]:mm
const weekday = (key) => { const [y, m, d] = key.split('-').map(Number); return WEEKDAYS[new Date(y, m - 1, d).getDay()]; };

function styleSheet(ws, widths) {
  ws.columns = widths.map(([header, key, width, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
  head.alignment = { vertical: 'middle' };
  head.height = 22;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: widths.length } };
}

export const router = Router();
router.get('/reports/export.xlsx', requireAuth, async (req, res) => {
  const { from, to } = req.query;
  const isAdmin = req.user.role === 'admin';
  // Funcionário: só as suas horas. Admin: um funcionário (employeeId) ou toda a equipa.
  let employees;
  if (!isAdmin || req.query.employeeId) {
    const id = isAdmin ? Number(req.query.employeeId) : req.user.sub;
    employees = db.prepare('SELECT id, name, employee_number, active FROM employees WHERE id = ?').all(id);
    if (!employees.length) return res.status(404).json({ error: 'Funcionário não encontrado' });
  } else {
    employees = db.prepare('SELECT id, name, employee_number, active FROM employees ORDER BY name COLLATE NOCASE').all();
  }

  let perEmployee;
  try {
    perEmployee = employees.map((e) => {
      const c = computeCalendar(e.id, from, to);
      return { e, days: c.days, scheduleName: c.scheduleName };
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
  // Na equipa, omitir inativos sem horas no período
  perEmployee = perEmployee.filter(({ e, days }) => e.active || days.some((d) => d.punches.length));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Pickme';
  wb.created = new Date();

  // 1) Resumo
  const resumo = wb.addWorksheet('Resumo');
  styleSheet(resumo, [
    ['Funcionário', 'name', 28], ['Nº', 'number', 10], ['Dias trabalhados', 'days', 16, '0'],
    ['Horas trabalhadas', 'worked', 18, '[h]:mm'], ['Média por dia', 'avg', 15, '[h]:mm'],
    ['Pausas', 'breaks', 12, '[h]:mm'], ['Dias incompletos', 'incomplete', 16, '0'],
    ['Horário', 'schedule', 18], ['Previsto', 'expected', 12, '[h]:mm'], ['Saldo (h)', 'balance', 11, HOURS],
    ['Atrasos', 'late', 10, '0'], ['Faltas', 'absent', 9, '0'], ['Dias de ausência', 'away', 16, '0'],
  ]);
  for (const { e, days, scheduleName } of perEmployee) {
    const t = calendarTotals(days);
    resumo.addRow({
      name: e.name, number: e.employee_number, days: t.daysWorked, worked: duration(t.workedMin),
      avg: duration(t.daysWorked ? Math.round(t.workedMin / t.daysWorked) : 0), breaks: duration(t.breakMin),
      incomplete: t.incompleteDays, schedule: scheduleName ?? 'Sem horário', expected: duration(t.expectedMin),
      balance: scheduleName ? hours(t.balanceMin) : null, late: t.lateCount, absent: t.absentDays, away: t.absenceDays,
    });
  }
  if (perEmployee.length > 1) {
    const last = resumo.rowCount;
    const total = resumo.addRow({ name: 'Total' });
    for (const col of ['C', 'D', 'F', 'G', 'I', 'J', 'K', 'L', 'M']) total.getCell(col).value = { formula: `SUM(${col}2:${col}${last})` };
    total.font = { bold: true };
    total.border = { top: { style: 'thin' } };
  }
  resumo.addRow([]);
  const fmt = (k) => excelDay(k).toLocaleDateString('pt-PT', { timeZone: 'UTC' });
  resumo.addRow([`Período: ${fmt(from)} a ${fmt(to)}`]).font = { italic: true, color: { argb: 'FF6B7083' } };
  resumo.addRow(['Dias "Incompleto" (sem saída) não contam horas até serem corrigidos.']).font = { italic: true, color: { argb: 'FF6B7083' } };
  resumo.addRow(['Saldo = horas trabalhadas − previstas, só em dias já terminados. Falta = dia de trabalho sem picagens nem ausência registada.']).font = { italic: true, color: { argb: 'FF6B7083' } };

  // 2) Por dia
  const porDia = wb.addWorksheet('Por dia');
  styleSheet(porDia, [
    ['Funcionário', 'name', 26], ['Nº', 'number', 9], ['Data', 'date', 12, 'dd/mm/yyyy'], ['Dia', 'weekday', 11],
    ['Entrada', 'in', 10, 'hh:mm'], ['Saída', 'out', 10, 'hh:mm'], ['Pausas', 'breaks', 10, '[h]:mm'],
    ['Horas', 'worked', 10, '[h]:mm'], ['Horário', 'schedule', 13], ['Previsto', 'expected', 10, '[h]:mm'],
    ['Saldo (h)', 'balance', 10, HOURS], ['Atraso (min)', 'late', 12, '0'], ['Estado', 'status', 16], ['Corrigido', 'corrected', 11],
  ]);
  for (const { e, days } of perEmployee) {
    for (const d of days) {
      const row = porDia.addRow({
        name: e.name, number: e.employee_number, date: excelDay(d.date), weekday: weekday(d.date),
        in: d.firstIn ? excelDateTime(d.firstIn) : null, out: d.lastOut && !d.ongoing ? excelDateTime(d.lastOut) : null,
        breaks: duration(d.breakMin), worked: duration(d.workedMin), status: STATUS(d),
        schedule: d.schedule ? `${d.schedule.start}–${d.schedule.end}` : '', expected: duration(d.expectedMin),
        balance: hours(d.balanceMin), late: d.lateMin || null,
        corrected: d.punches.some((p) => p.edited || p.manual) ? 'Sim' : '',
      });
      if (d.incomplete || d.absent) row.getCell('status').font = { color: { argb: 'FFB42318' }, bold: true };
    }
  }

  // 3) Picagens
  const pic = wb.addWorksheet('Picagens');
  styleSheet(pic, [
    ['Funcionário', 'name', 26], ['Nº', 'number', 9], ['Data', 'date', 12, 'dd/mm/yyyy'], ['Hora', 'time', 9, 'hh:mm'],
    ['Tipo', 'type', 16], ['Local', 'location', 20], ['Distância (m)', 'distance', 13, '0'], ['Origem', 'source', 20],
    ['Corrigida', 'edited', 10], ['Motivo da correção', 'note', 36],
  ]);
  for (const { e, days } of perEmployee) {
    for (const d of days) {
      for (const p of d.punches) {
        const local = excelDateTime(p.at);
        pic.addRow({
          name: e.name, number: e.employee_number,
          date: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())), time: local,
          type: p.label, location: p.locationName ?? '', distance: p.distanceM ?? null, source: ORIGIN[p.source] ?? p.source,
          edited: p.edited ? 'Sim' : '', note: p.note ?? '',
        });
      }
    }
  }

  // 4) Alterações (só admin)
  if (isAdmin) {
    const alt = wb.addWorksheet('Alterações');
    styleSheet(alt, [
      ['Data da alteração', 'at', 18, 'dd/mm/yyyy hh:mm'], ['Funcionário', 'name', 26], ['Ação', 'action', 12],
      ['Antes', 'before', 30], ['Depois', 'after', 30], ['Motivo', 'reason', 36], ['Alterado por', 'admin', 20],
    ]);
    const ids = perEmployee.map(({ e }) => e.id);
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const start = new Date(fy, fm - 1, fd).toISOString();
    const end = new Date(ty, tm - 1, td + 1).toISOString();
    const LABELS = { in: 'Entrada', break_start: 'Início de pausa', break_end: 'Fim de pausa', out: 'Saída' };
    const describe = (j) => {
      if (!j) return '';
      const o = JSON.parse(j);
      return `${LABELS[o.type]} ${new Date(o.at).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
    };
    const rows = ids.length ? db.prepare(`
      SELECT a.*, e.name AS employee_name, ad.name AS admin_name FROM punch_audit a
      JOIN employees e ON e.id = a.employee_id JOIN employees ad ON ad.id = a.admin_id
      JOIN punches p ON p.id = a.punch_id
      WHERE a.employee_id IN (${ids.map(() => '?').join(',')})
        AND ((p.created_at >= ? AND p.created_at < ?) OR (a.at >= ? AND a.at < ?))
      ORDER BY a.at`).all(...ids, start, end, start, end) : [];
    for (const r of rows) {
      alt.addRow({
        at: excelDateTime(r.at), name: r.employee_name,
        action: { create: 'Adicionada', update: 'Corrigida', delete: 'Apagada' }[r.action],
        before: describe(r.before_json), after: describe(r.after_json), reason: r.reason, admin: r.admin_name,
      });
    }
  }

  const who = employees.length === 1 && (!isAdmin || req.query.employeeId)
    ? `-${employees[0].employee_number}` : '';
  const filename = `pickme-horas${who}-${from}_a_${to}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await wb.xlsx.write(res);
  res.end();
});
