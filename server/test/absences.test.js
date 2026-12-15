import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Lisbon';
process.env.DB_PATH = join(tmpdir(), `pickme-abs-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { placeAbsence, mergeDuplicateAbsences } = await import('../src/schedules.js');

let emp;
const list = () => db.prepare('SELECT type, date_from AS f, date_to AS t FROM absences WHERE employee_id = ? ORDER BY date_from').all(emp)
  .map((a) => `${a.type} ${a.f.slice(5)}..${a.t.slice(5)}`);
before(() => {
  emp = Number(db.prepare(`INSERT INTO employees (employee_number, name, password_hash) VALUES ('a', 'A', 'x')`).run().lastInsertRowid);
});

test('férias sobrepostas juntam-se num só registo e o pedido aprovado continua ligado', () => {
  const a = placeAbsence({ employeeId: emp, type: 'ferias', from: '2026-12-21', to: '2026-12-25' });
  db.prepare(`INSERT INTO leave_requests (employee_id, type, date_from, date_to, days, status, absence_id) VALUES (?, 'ferias', '2026-12-21', '2026-12-25', 5, 'approved', ?)`).run(emp, a.id);
  const r = placeAbsence({ employeeId: emp, type: 'ferias', from: '2026-12-21', to: '2026-12-30' });
  assert.deepEqual(list(), ['ferias 12-21..12-30']);
  assert.equal(r.id, a.id);
  assert.equal(r.merged.length, 1);
  // encostadas também se juntam
  placeAbsence({ employeeId: emp, type: 'ferias', from: '2026-12-31', to: '2026-12-31' });
  assert.deepEqual(list(), ['ferias 12-21..12-31']);
});

test('outro tipo por cima: divide, encurta ou apaga', () => {
  placeAbsence({ employeeId: emp, type: 'baixa', from: '2026-12-23', to: '2026-12-24' });
  assert.deepEqual(list(), ['ferias 12-21..12-22', 'baixa 12-23..12-24', 'ferias 12-25..12-31']);
  placeAbsence({ employeeId: emp, type: 'folga', from: '2026-12-20', to: '2026-12-22' });
  assert.deepEqual(list(), ['folga 12-20..12-22', 'baixa 12-23..12-24', 'ferias 12-25..12-31']);
  const req = db.prepare('SELECT status FROM leave_requests WHERE employee_id = ?').get(emp);
  assert.equal(req.status, 'approved'); // o registo ligado ao pedido ainda existe (25–31)
});

test('arranque: duplicados antigos são juntados', () => {
  const ins = db.prepare('INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, ?, ?, ?)');
  ins.run(emp, 'ferias', '2027-08-01', '2027-08-10'); ins.run(emp, 'ferias', '2027-08-05', '2027-08-15');
  assert.equal(mergeDuplicateAbsences(), 1);
  assert.ok(list().includes('ferias 08-01..08-15'));
  assert.equal(list().filter((x) => x.includes('08-')).length, 1);
  assert.equal(mergeDuplicateAbsences(), 0);
});

test('pedido aprovado fica cancelado quando outra ausência cobre todos os seus dias', () => {
  const e2 = Number(db.prepare(`INSERT INTO employees (employee_number, name, password_hash) VALUES ('b', 'B', 'x')`).run().lastInsertRowid);
  const a = placeAbsence({ employeeId: e2, type: 'ferias', from: '2026-11-02', to: '2026-11-04' });
  db.prepare(`INSERT INTO leave_requests (employee_id, type, date_from, date_to, days, status, absence_id) VALUES (?, 'ferias', '2026-11-02', '2026-11-04', 3, 'approved', ?)`).run(e2, a.id);
  const r = placeAbsence({ employeeId: e2, type: 'baixa', from: '2026-11-01', to: '2026-11-06' });
  assert.equal(r.replaced.length, 1);
  assert.equal(db.prepare('SELECT status FROM leave_requests WHERE employee_id = ?').get(e2).status, 'cancelled');
});
