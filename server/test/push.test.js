import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TZ = 'Europe/Lisbon';
process.env.DB_PATH = join(tmpdir(), `pickme-push-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { checkReminders, setSender, notify } = await import('../src/push.js');

let sent = [];
let fail = null;
setSender(async (sub, payload) => { if (fail) throw fail; sent.push({ endpoint: sub.endpoint, ...JSON.parse(payload) }); });

let ana, rui, bia, eva;
const D = { start: '09:00', end: '18:00', breakMin: 60 };
const punch = (emp, type, when) => db.prepare(`INSERT INTO punches (employee_id, type, created_at, source) VALUES (?, ?, ?, 'web')`).run(emp, type, new Date(when).toISOString());
const sub = (emp, n) => db.prepare('INSERT INTO push_subscriptions (employee_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)').run(emp, `https://push.example/${n}`, 'k', 'a');

before(() => {
  const s = db.prepare('INSERT INTO schedules (name, days_json) VALUES (?, ?)').run('N', JSON.stringify({ 1: D, 2: D, 3: D, 4: D, 5: D })).lastInsertRowid;
  const mk = (n) => Number(db.prepare(`INSERT INTO employees (employee_number, name, password_hash, schedule_id, schedule_from) VALUES (?, ?, 'x', ?, '2027-01-01')`).run(n, n, s).lastInsertRowid);
  ana = mk('ana'); rui = mk('rui'); bia = mk('bia'); eva = mk('eva');
  for (const [e, i] of [[ana, 1], [rui, 2], [bia, 3], [eva, 4]]) sub(e, i);
  db.prepare("INSERT INTO absences (employee_id, type, date_from, date_to) VALUES (?, 'ferias', '2027-03-01', '2027-03-05')").run(bia);
  db.prepare('UPDATE employees SET remind_in = 0 WHERE id = ?').run(eva);
  punch(rui, 'in', '2027-03-03T08:55');
});
beforeEach(() => { sent = []; fail = null; });

test('antes da hora + tolerância não avisa ninguém', async () => {
  assert.equal(await checkReminders(new Date('2027-03-03T09:05')), 0);
});

test('entrada em falta: avisa só quem tem horário, não picou, não está de férias e não desligou', async () => {
  await checkReminders(new Date('2027-03-03T09:11'));
  assert.deepEqual(sent.map((s) => s.endpoint), ['https://push.example/1']);
  assert.match(sent[0].body, /09:00/);
});

test('o mesmo lembrete não se repete no mesmo dia', async () => {
  await checkReminders(new Date('2027-03-03T09:30'));
  assert.equal(sent.length, 0);
});

test('saída em falta: avisa 15 min depois da hora de saída', async () => {
  await checkReminders(new Date('2027-03-03T18:10'));
  assert.equal(sent.length, 0);
  await checkReminders(new Date('2027-03-03T18:16'));
  assert.deepEqual(sent.map((s) => s.endpoint), ['https://push.example/2']);
  assert.match(sent[0].title, /saída/);
});

test('quem já picou a saída não recebe aviso', async () => {
  punch(ana, 'in', '2027-03-04T09:00'); punch(ana, 'out', '2027-03-04T18:00');
  await checkReminders(new Date('2027-03-04T18:30'));
  assert.ok(!sent.some((s) => s.endpoint === 'https://push.example/1'));
});

test('dispositivo que deixou de existir (410) é esquecido', async () => {
  fail = Object.assign(new Error('Gone'), { statusCode: 410 });
  assert.equal(await notify(ana, { title: 't', body: 'b' }), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE employee_id = ?').get(ana).n, 0);
});
