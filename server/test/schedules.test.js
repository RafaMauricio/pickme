import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Lisbon';
process.env.DB_PATH = join(tmpdir(), `pickme-sched-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { computeCalendar, calendarTotals, portugueseHolidays, expectedOf, bankBalance, planFor } = await import('../src/schedules.js');

let emp;
const NOW = new Date('2026-11-13T12:00'); // sexta, 13 nov, meio-dia
const punch = (type, when) =>
  db.prepare(`INSERT INTO punches (employee_id, type, created_at, source) VALUES (?, ?, ?, 'web')`).run(emp, type, new Date(when).toISOString());
const DAY = { start: '09:00', end: '18:00', breakMin: 60 };

before(() => {
  const s = db.prepare('INSERT INTO schedules (name, days_json) VALUES (?, ?)')
    .run('Normal', JSON.stringify({ 1: DAY, 2: DAY, 3: DAY, 4: DAY, 5: DAY })).lastInsertRowid;
  emp = Number(db.prepare(`INSERT INTO employees (employee_number, name, password_hash, schedule_id, schedule_from)
    VALUES ('t', 'T', 'x', ?, '2026-11-02')`).run(s).lastInsertRowid);
  // seg 2: 9:00–18:00 com 1h de pausa → 8h, saldo 0
  punch('in', '2026-11-02T09:00'); punch('break_start', '2026-11-02T13:00'); punch('break_end', '2026-11-02T14:00'); punch('out', '2026-11-02T18:00');
  // ter 3: entrou 9:25 (atraso 25 min), saiu 19:00 sem pausa → 9h35, saldo +1h35
  punch('in', '2026-11-03T09:25'); punch('out', '2026-11-03T19:00');
  // qua 4: sem picagens → falta (−8h)
  // qui 5: férias
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, 'ferias', '2026-11-05', '2026-11-06')").run(emp);
  // sáb 7: trabalhou 3h num dia sem horário → +3h
  punch('in', '2026-11-07T10:00'); punch('out', '2026-11-07T13:00');
  // seg 9: entrou 9:08 (dentro da tolerância), saída esquecida → incompleto, saldo não conta
  punch('in', '2026-11-09T09:08');
  // ter 10: feriado para todos
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to, note) VALUES (NULL, 'feriado', '2026-11-10', '2026-11-10', 'Teste')").run();
  // qua 11 e qui 12: 9:00–17:00 com 1h de pausa → 7h cada, saldo −1h cada
  for (const d of ['11', '12']) { punch('in', `2026-11-${d}T09:00`); punch('break_start', `2026-11-${d}T12:00`); punch('break_end', `2026-11-${d}T13:00`); punch('out', `2026-11-${d}T17:00`); }
});

const cal = (from, to) => computeCalendar(emp, from, to, { now: NOW }).days;
const on = (date) => cal(date, date)[0];

test('previsto: turno menos pausa, e turno noturno', () => {
  assert.equal(expectedOf(DAY), 480);
  assert.equal(expectedOf({ start: '22:00', end: '06:00', breakMin: 30 }), 450);
});

test('dia cumprido tem saldo 0', () => {
  const d = on('2026-11-02');
  assert.equal(d.expectedMin, 480);
  assert.equal(d.balanceMin, 0);
  assert.equal(d.lateMin, 0);
});

test('atraso além da tolerância e horas extra', () => {
  const d = on('2026-11-03');
  assert.equal(d.lateMin, 25);
  assert.equal(d.balanceMin, 95);
});

test('dia de trabalho sem picagens é falta', () => {
  const d = on('2026-11-04');
  assert.equal(d.absent, true);
  assert.equal(d.balanceMin, -480);
});

test('férias e feriado não contam como previsto nem falta', () => {
  for (const date of ['2026-11-05', '2026-11-06', '2026-11-10']) {
    const d = on(date);
    assert.equal(d.expectedMin, 0, date);
    assert.equal(d.absent, false, date);
    assert.equal(d.balanceMin, 0, date);
    assert.ok(d.absence, date);
  }
  assert.equal(on('2026-11-10').absence.everyone, true);
});

test('trabalho num dia sem horário é todo extra; domingo vazio não aparece', () => {
  assert.equal(on('2026-11-07').balanceMin, 180);
  assert.equal(on('2026-11-08'), undefined);
});

test('dia incompleto não entra no saldo; entrada dentro da tolerância não é atraso', () => {
  const d = on('2026-11-09');
  assert.equal(d.incomplete, true);
  assert.equal(d.balanceMin, null);
  assert.equal(d.lateMin, 0);
});

test('hoje: ainda sem picagem depois da hora conta como "em falta", mas não como falta', () => {
  const d = on('2026-11-13');
  assert.equal(d.missingToday, true);
  assert.equal(d.absent, false);
  assert.equal(d.balanceMin, null);
});

test('antes de o horário ser atribuído não há previsto nem faltas', () => {
  assert.deepEqual(cal('2026-10-26', '2026-11-01'), []);
});

test('totais e banco de horas', () => {
  const t = calendarTotals(cal('2026-11-02', '2026-11-13'), '2026-11-13');
  // 0 + 95 − 480 + 0 + 0 + 180 + 0 − 60 − 60
  assert.equal(t.balanceMin, -325);
  assert.equal(t.lateCount, 1);
  assert.equal(t.absentDays, 1);
  assert.equal(t.absenceDays, 2); // férias (feriado não conta)
  assert.equal(t.expectedMin, 7 * 480); // 10 dias úteis (2–13) menos 2 de férias e 1 feriado
  assert.equal(bankBalance(emp, NOW), -325);
});

test('feriados nacionais: Páscoa, Sexta-feira Santa e Corpo de Deus', () => {
  const h = Object.fromEntries(portugueseHolidays(2026).map((x) => [x.name, x.date]));
  assert.equal(h['Páscoa'], '2026-04-05');
  assert.equal(h['Sexta-feira Santa'], '2026-04-03');
  assert.equal(h['Corpo de Deus'], '2026-06-04');
  assert.equal(portugueseHolidays(2027).length, 13);
});

test('calendário: trabalho, folga semanal, férias, feriado e dias antes do horário', () => {
  const kinds = Object.fromEntries(planFor(emp, '2026-11-01', '2026-11-10').map((d) => [d.date, d.kind]));
  assert.equal(kinds['2026-11-01'], 'sem');       // domingo antes de o horário contar
  assert.equal(kinds['2026-11-02'], 'trabalho');
  assert.equal(kinds['2026-11-05'], 'ferias');
  assert.equal(kinds['2026-11-07'], 'folga');     // sábado
  assert.equal(kinds['2026-11-08'], 'folga');     // domingo
  assert.equal(kinds['2026-11-10'], 'feriado');
  assert.equal(planFor(emp, '2026-11-10', '2026-11-10')[0].label, 'Teste');
});

test('falta injustificada marcada: conta como falta e desconta o previsto', () => {
  const s = db.prepare('SELECT schedule_id FROM employees WHERE id = ?').get(emp).schedule_id;
  const e2 = Number(db.prepare(`INSERT INTO employees (employee_number, name, password_hash, schedule_id, schedule_from)
    VALUES ('fi', 'FI', 'x', ?, '2026-11-02')`).run(s).lastInsertRowid);
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, 'falta_injustificada', '2026-11-02', '2026-11-03')").run(e2);
  const { days } = computeCalendar(e2, '2026-11-02', '2026-11-03', { now: NOW });
  assert.equal(days.length, 2);
  for (const d of days) {
    assert.equal(d.expectedMin, 480);
    assert.equal(d.absent, true);
    assert.equal(d.balanceMin, -480);
    assert.equal(d.absence.label, 'Falta injustificada');
  }
  const t = calendarTotals(days, '2026-11-13');
  assert.equal(t.absentDays, 2);
  assert.equal(t.absenceDays, 0);
  assert.equal(planFor(e2, '2026-11-02', '2026-11-02')[0].expectedMin, 480);
});
