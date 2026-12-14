import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Lisbon';
process.env.DB_PATH = join(tmpdir(), `pickme-leave-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { workdays, vacationBalance } = await import('../src/leave.js');

let emp, shop;
before(() => {
  const D = { start: '10:00', end: '19:00', breakMin: 60 };
  const s = db.prepare('INSERT INTO schedules (name, days_json) VALUES (?, ?)').run('Loja', JSON.stringify({ 2: D, 3: D, 4: D, 5: D, 6: D })).lastInsertRowid;
  emp = Number(db.prepare("INSERT INTO employees (employee_number, name, password_hash) VALUES ('a', 'A', 'x')").run().lastInsertRowid);
  shop = Number(db.prepare("INSERT INTO employees (employee_number, name, password_hash, schedule_id, vacation_days) VALUES ('b', 'B', 'x', ?, 25)").run(s).lastInsertRowid);
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (NULL, 'feriado', '2027-12-08', '2027-12-08')").run();
});

test('dias úteis: seg–sex sem horário, sem feriados', () => {
  assert.equal(workdays(emp, '2027-12-06', '2027-12-12'), 4); // seg 6 a dom 12, quarta 8 é feriado
});

test('dias úteis: segue o horário do funcionário (ter–sáb)', () => {
  assert.equal(workdays(shop, '2027-12-06', '2027-12-12'), 4); // ter, qui, sex, sáb (quarta feriado)
});

test('saldo de férias: direito, marcadas e pendentes', () => {
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, 'ferias', '2027-12-13', '2027-12-17')").run(emp);
  db.prepare("INSERT INTO leave_requests (employee_id, type, date_from, date_to, days) VALUES (?, 'ferias', '2027-12-20', '2027-12-24', 5)").run(emp);
  db.prepare("INSERT INTO leave_requests (employee_id, type, date_from, date_to, days) VALUES (?, 'folga', '2027-12-27', '2027-12-27', 1)").run(emp);
  const b = vacationBalance(emp, 2027);
  assert.deepEqual(b, { year: 2027, allowance: 22, taken: 0, booked: 5, pending: 5, available: 12 });
  assert.equal(vacationBalance(shop, 2027).allowance, 25);
});

test('férias que atravessam o ano contam em cada ano', () => {
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, 'ferias', '2027-12-30', '2028-01-04')").run(emp);
  assert.equal(vacationBalance(emp, 2027).booked, 5 + 2); // qui 30, sex 31
  assert.equal(vacationBalance(emp, 2028).booked, 2);     // seg 3, ter 4
});
