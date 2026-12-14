import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { distanceMeters, isLatitude, isLongitude } from './geo.js';
import { todayPlan } from './schedules.js';

// Precisão mínima exigida ao GPS (metros). Acima disto a posição é demasiado vaga.
const MAX_ACCURACY_M = Number(process.env.MAX_GPS_ACCURACY_M) || 100;
// Uma picagem com mais de 16h deixa de contar para o estado atual (ex.: esqueceu-se de picar a saída)
const STATE_WINDOW_MS = 16 * 60 * 60 * 1000;

export const PUNCH_LABELS = { in: 'Entrada', break_start: 'Início de pausa', break_end: 'Fim de pausa', out: 'Saída' };
const NEXT_ALLOWED = {
  none: ['in'],
  in: ['break_start', 'out'],
  break_start: ['break_end'],
  break_end: ['break_start', 'out'],
  out: ['in'],
};

const publicLocation = (l) => ({ id: l.id, name: l.name, latitude: l.latitude, longitude: l.longitude, radiusM: l.radius_m });
export const publicPunch = (p) => ({
  id: p.id, type: p.type, label: PUNCH_LABELS[p.type], at: p.created_at,
  locationName: p.location_name ?? null,
  distanceM: p.distance_m == null ? null : Math.round(p.distance_m),
  source: p.source,
  edited: !!p.edited,
  manual: p.source === 'admin',
  note: p.note ?? null,
});

export function currentState(employeeId, now = new Date()) {
  const since = new Date(now.getTime() - STATE_WINDOW_MS).toISOString();
  const last = db
    .prepare('SELECT type FROM punches WHERE employee_id = ? AND created_at >= ? AND created_at <= ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1')
    .get(employeeId, since, now.toISOString());
  return last?.type ?? 'none';
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0); // meia-noite no fuso do servidor (TZ)
  return d.toISOString();
}

const fmtDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`);

export const router = Router();
router.use(['/locations', '/punches'], requireAuth);
const requireAdmin = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' });

// ---- Locais de trabalho ----

/** Locais onde o funcionário pode picar. Sem locais atribuídos = todos os locais ativos. */
export function allowedLocations(employeeId) {
  const assigned = db.prepare(`SELECT l.* FROM employee_locations el JOIN locations l ON l.id = el.location_id
    WHERE el.employee_id = ? AND l.active = 1 ORDER BY l.name`).all(employeeId);
  if (assigned.length) return { restricted: true, locations: assigned };
  return { restricted: false, locations: db.prepare('SELECT * FROM locations WHERE active = 1 ORDER BY name').all() };
}

// Atribuição de locais por funcionário (admin)
router.get('/locations/assignments', requireAdmin, (_req, res) => {
  const employees = db.prepare('SELECT id, name, employee_number FROM employees WHERE active = 1 ORDER BY name COLLATE NOCASE').all();
  const pairs = db.prepare('SELECT employee_id, location_id FROM employee_locations el JOIN locations l ON l.id = el.location_id WHERE l.active = 1').all();
  res.json({
    locations: db.prepare('SELECT * FROM locations WHERE active = 1 ORDER BY name').all().map(publicLocation),
    employees: employees.map((e) => ({
      id: e.id, name: e.name, employeeNumber: e.employee_number,
      locationIds: pairs.filter((p) => p.employee_id === e.id).map((p) => p.location_id),
    })),
  });
});

router.put('/locations/assignments/:employeeId', requireAdmin, (req, res) => {
  const emp = db.prepare('SELECT id FROM employees WHERE id = ?').get(Number(req.params.employeeId));
  if (!emp) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const ids = req.body?.locationIds;
  if (!Array.isArray(ids) || !ids.every((i) => Number.isInteger(i))) return res.status(400).json({ error: 'Lista de locais inválida' });
  const valid = ids.filter((i) => db.prepare('SELECT 1 FROM locations WHERE id = ? AND active = 1').get(i));
  if (valid.length !== ids.length) return res.status(400).json({ error: 'Local não encontrado' });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM employee_locations WHERE employee_id = ?').run(emp.id);
    const ins = db.prepare('INSERT INTO employee_locations (employee_id, location_id) VALUES (?, ?)');
    for (const i of new Set(valid)) ins.run(emp.id, i);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ locationIds: [...new Set(valid)] });
});
router.get('/locations', (_req, res) => {
  res.json({ locations: db.prepare('SELECT * FROM locations WHERE active = 1 ORDER BY name').all().map(publicLocation) });
});

router.post('/locations', requireAdmin, (req, res) => {
  const { name, latitude, longitude, radiusM = 150 } = req.body || {};
  if (!name?.trim() || !isLatitude(latitude) || !isLongitude(longitude)) {
    return res.status(400).json({ error: 'Nome, latitude e longitude válidos são obrigatórios' });
  }
  const radius = Math.round(Number(radiusM));
  if (!(radius >= 20 && radius <= 5000)) return res.status(400).json({ error: 'O raio deve estar entre 20 e 5000 metros' });
  const r = db.prepare('INSERT INTO locations (name, latitude, longitude, radius_m) VALUES (?, ?, ?, ?)')
    .run(name.trim(), latitude, longitude, radius);
  res.status(201).json({ location: publicLocation(db.prepare('SELECT * FROM locations WHERE id = ?').get(r.lastInsertRowid)) });
});

router.delete('/locations/:id', requireAdmin, (req, res) => {
  db.prepare('UPDATE locations SET active = 0 WHERE id = ?').run(Number(req.params.id));
  db.prepare('DELETE FROM employee_locations WHERE location_id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---- Picagens ----
router.get('/punches/today', (req, res) => {
  const punches = db.prepare(`
    SELECT p.*, l.name AS location_name FROM punches p LEFT JOIN locations l ON l.id = p.location_id
    WHERE p.employee_id = ? AND p.created_at >= ? AND p.deleted_at IS NULL ORDER BY p.created_at, p.id`).all(req.user.sub, startOfToday());
  const state = currentState(req.user.sub);
  const where = allowedLocations(req.user.sub);
  res.json({
    state, allowed: NEXT_ALLOWED[state], punches: punches.map(publicPunch), plan: todayPlan(req.user.sub),
    workplaces: { restricted: where.restricted, names: where.locations.map((l) => l.name) },
  });
});

router.post('/punches', (req, res) => {
  const { type, latitude, longitude, accuracy, mocked, source } = req.body || {};

  if (!PUNCH_LABELS[type]) return res.status(400).json({ error: 'Tipo de picagem inválido' });
  if (!isLatitude(latitude) || !isLongitude(longitude)) {
    return res.status(400).json({ error: 'Localização em falta. Ative o GPS e dê permissão de localização.' });
  }
  if (mocked === true) {
    return res.status(422).json({ error: 'Foi detetada uma localização simulada. Desative apps de GPS falso.' });
  }
  if (typeof accuracy !== 'number' || !(accuracy > 0) || accuracy > MAX_ACCURACY_M) {
    return res.status(422).json({
      error: `Sinal GPS pouco preciso${typeof accuracy === 'number' ? ` (±${Math.round(accuracy)} m)` : ''}. Vá para um local aberto e tente de novo.`,
    });
  }

  const state = currentState(req.user.sub);
  if (!NEXT_ALLOWED[state].includes(type)) {
    return res.status(409).json({ error: `Não pode registar "${PUNCH_LABELS[type]}" agora.` });
  }

  // Encontrar o local de trabalho mais próximo, entre os que este funcionário pode usar
  const { restricted, locations } = allowedLocations(req.user.sub);
  if (!locations.length) return res.status(422).json({ error: 'Ainda não há locais de trabalho configurados. Contacte o administrador.' });
  const byDistance = (list) => list
    .map((l) => ({ l, d: distanceMeters(latitude, longitude, l.latitude, l.longitude) }))
    .sort((a, b) => a.d - b.d);
  const nearest = byDistance(locations)[0];

  if (nearest.d > nearest.l.radius_m) {
    if (restricted) {
      // Está noutro local da empresa, mas que não é o seu?
      const other = byDistance(db.prepare('SELECT * FROM locations WHERE active = 1').all()).find((x) => x.d <= x.l.radius_m);
      if (other) {
        return res.status(422).json({
          error: `Está em "${other.l.name}", mas só pode picar em: ${locations.map((l) => l.name).join(', ')}. Fale com o administrador se precisar.`,
        });
      }
    }
    return res.status(422).json({
      error: `Está fora do local de trabalho: a ${fmtDistance(nearest.d)} de "${nearest.l.name}" (máximo ${nearest.l.radius_m} m).`,
    });
  }

  const r = db.prepare(`
    INSERT INTO punches (employee_id, type, created_at, recorded_at, latitude, longitude, accuracy_m, location_id, distance_m, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    req.user.sub, type, ...Array(2).fill(new Date().toISOString()), latitude, longitude, accuracy, nearest.l.id, nearest.d,
    source === 'mobile' ? 'mobile' : 'web',
  );
  const punch = db.prepare('SELECT p.*, l.name AS location_name FROM punches p LEFT JOIN locations l ON l.id = p.location_id WHERE p.id = ?')
    .get(r.lastInsertRowid);
  res.status(201).json({ punch: publicPunch(punch) });
});
