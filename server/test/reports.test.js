import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Lisbon';
process.env.DB_PATH = join(tmpdir(), `pickme-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { computeDays, dayKey } = await import('../src/reports.js');

let emp;
const at = (s) => new Date(s).toISOString(); // hora local (Lisboa) → ISO
const punch = (type, when) =>
  db.prepare(`INSERT INTO punches (employee_id, type, created_at, latitude, longitude, accuracy_m, location_id, distance_m, source)
              VALUES (?, ?, ?, 0, 0, 10, 1, 5, 'web')`).run(emp, type, typeof when === 'string' ? at(when) : when.toISOString());

before(() => {
  db.exec("INSERT INTO locations (name, latitude, longitude) VALUES ('X', 0, 0)");
  emp = Number(db.prepare("INSERT INTO employees (employee_number, name, password_hash) VALUES ('t', 'T', 'x')").run().lastInsertRowid);
  // Seg 2 nov: 9:00–13:00, pausa 13:00–14:00, 14:00–18:00 → 8h trabalho, 1h pausa
  punch('in', '2026-11-02T09:00'); punch('break_start', '2026-11-02T13:00');
  punch('break_end', '2026-11-02T14:00'); punch('out', '2026-11-02T18:00');
  // Ter 3 nov: entrou às 9:00 e esqueceu-se da saída → incompleto, 0h
  punch('in', '2026-11-03T09:00');
  // Qua 4 nov: 9:30–17:45 → 8h15
  punch('in', '2026-11-04T09:30'); punch('out', '2026-11-04T17:45');
  // Sex 6 nov: turno noturno 22:00 → 06:00 de sábado → 8h no dia 6
  punch('in', '2026-11-06T22:00'); punch('out', '2026-11-07T06:00');
});

test('dia normal com pausa', () => {
  const [d] = computeDays(emp, '2026-11-02', '2026-11-02');
  assert.equal(d.workedMin, 480);
  assert.equal(d.breakMin, 60);
  assert.equal(d.incomplete, false);
  assert.equal(d.punches.length, 4);
});

test('saída esquecida fica incompleta e não conta horas', () => {
  const [d] = computeDays(emp, '2026-11-03', '2026-11-03');
  assert.equal(d.incomplete, true);
  assert.equal(d.workedMin, 0);
});

test('o dia seguinte não é afetado', () => {
  const [d] = computeDays(emp, '2026-11-04', '2026-11-04');
  assert.equal(d.workedMin, 495);
  assert.equal(d.incomplete, false);
});

test('turno que passa a meia-noite conta para o dia da entrada', () => {
  const days = computeDays(emp, '2026-11-06', '2026-11-07');
  assert.equal(days.length, 1);
  assert.equal(days[0].date, '2026-11-06');
  assert.equal(days[0].workedMin, 480);
});

test('semana completa', () => {
  const days = computeDays(emp, '2026-11-02', '2026-11-08');
  assert.equal(days.reduce((s, d) => s + d.workedMin, 0), 480 + 495 + 480);
});

test('turno de hoje em curso conta até agora', () => {
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  punch('in', twoHoursAgo);
  const k = dayKey(twoHoursAgo);
  const d = computeDays(emp, k, k).find((x) => x.date === k);
  assert.equal(d.ongoing, true);
  assert.ok(Math.abs(d.workedMin - 120) <= 1);
});

test('período inválido é recusado', () => {
  assert.throws(() => computeDays(emp, '2026-11-10', '2026-11-01'), /Período inválido/);
  assert.throws(() => computeDays(emp, 'ontem', '2026-11-01'), /Período inválido/);
});

test('picagem apagada é ignorada; saída manual completa o dia', () => {
  // 3 nov tinha só entrada (incompleto). Admin adiciona saída manual às 17:30.
  db.prepare(`INSERT INTO punches (employee_id, type, created_at, source) VALUES (?, 'out', ?, 'admin')`).run(emp, at('2026-11-03T17:30'));
  let [d] = computeDays(emp, '2026-11-03', '2026-11-03');
  assert.equal(d.incomplete, false);
  assert.equal(d.workedMin, 510);
  assert.equal(d.punches.at(-1).manual, true);
  assert.equal(d.punches.at(-1).locationName, null);
  // apagar a saída volta a deixar o dia incompleto
  db.prepare(`UPDATE punches SET deleted_at = ? WHERE employee_id = ? AND source = 'admin'`).run(new Date().toISOString(), emp);
  [d] = computeDays(emp, '2026-11-03', '2026-11-03');
  assert.equal(d.incomplete, true);
  assert.equal(d.punches.length, 1);
});

test('saída órfã (sem entrada) aparece como incompleta', () => {
  punch('out', '2026-11-10T18:00');
  const [d] = computeDays(emp, '2026-11-10', '2026-11-10');
  assert.equal(d.incomplete, true);
  assert.equal(d.punches.length, 1);
  assert.equal(d.workedMin, 0);
});
