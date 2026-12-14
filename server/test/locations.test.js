import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(tmpdir(), `pickme-loc-test-${process.pid}.db`);
const { db } = await import('../src/db.js');
const { allowedLocations } = await import('../src/punches.js');

test('sem locais atribuídos pode picar em todos; com locais, só nesses (e só ativos)', () => {
  const loc = (n, active = 1) => Number(db.prepare('INSERT INTO locations (name, latitude, longitude, active) VALUES (?, 0, 0, ?)').run(n, active).lastInsertRowid);
  const sede = loc('Sede'), loja = loc('Loja'), velho = loc('Antigo', 0);
  const e = Number(db.prepare("INSERT INTO employees (employee_number, name, password_hash) VALUES ('x', 'X', 'x')").run().lastInsertRowid);
  let a = allowedLocations(e);
  assert.equal(a.restricted, false);
  assert.deepEqual(a.locations.map((l) => l.name), ['Loja', 'Sede']);
  db.prepare('INSERT INTO employee_locations VALUES (?, ?), (?, ?)').run(e, loja, e, velho);
  a = allowedLocations(e);
  assert.equal(a.restricted, true);
  assert.deepEqual(a.locations.map((l) => l.name), ['Loja']);
  assert.ok(sede);
});
