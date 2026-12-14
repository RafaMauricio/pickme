// Correção de picagens pelo administrador, com registo de auditoria de todas as alterações
import { Router } from 'express';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { PUNCH_LABELS } from './punches.js';

export const router = Router();
router.use(['/corrections', '/audit'], requireAuth, (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' }));

const snapshot = (p) => ({ type: p.type, at: p.created_at, deleted: !!p.deleted_at });
const getPunch = (id) => db.prepare('SELECT * FROM punches WHERE id = ?').get(id);

function validReason(reason) {
  return typeof reason === 'string' && reason.trim().length >= 3 ? reason.trim().slice(0, 500) : null;
}
function validTime(at) {
  const d = new Date(at);
  if (typeof at !== 'string' || Number.isNaN(d.getTime())) return { error: 'Data/hora inválida' };
  if (d.getTime() > Date.now() + 60_000) return { error: 'Não é possível registar picagens no futuro' };
  return { iso: d.toISOString() };
}
function audit({ punch, adminId, action, before, after, reason }) {
  db.prepare(`INSERT INTO punch_audit (punch_id, employee_id, admin_id, action, before_json, after_json, reason, at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    punch.id, punch.employee_id, adminId, action,
    before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason, new Date().toISOString(),
  );
}

// Adicionar picagem em falta (ex.: esqueceu-se de picar a saída)
router.post('/corrections/punches', (req, res) => {
  const { employeeId, type, at, reason } = req.body || {};
  const why = validReason(reason);
  const time = validTime(at);
  if (!PUNCH_LABELS[type]) return res.status(400).json({ error: 'Tipo de picagem inválido' });
  if (time.error) return res.status(400).json({ error: time.error });
  if (!why) return res.status(400).json({ error: 'Indique o motivo da correção' });
  if (!db.prepare('SELECT 1 FROM employees WHERE id = ?').get(Number(employeeId))) {
    return res.status(404).json({ error: 'Funcionário não encontrado' });
  }
  const r = db.prepare(`INSERT INTO punches (employee_id, type, created_at, recorded_at, source)
                        VALUES (?, ?, ?, ?, 'admin')`).run(Number(employeeId), type, time.iso, new Date().toISOString());
  const punch = getPunch(r.lastInsertRowid);
  audit({ punch, adminId: req.user.sub, action: 'create', after: snapshot(punch), reason: why });
  res.status(201).json({ ok: true, id: punch.id });
});

// Alterar hora e/ou tipo de uma picagem
router.patch('/corrections/punches/:id', (req, res) => {
  const punch = getPunch(Number(req.params.id));
  if (!punch || punch.deleted_at) return res.status(404).json({ error: 'Picagem não encontrada' });
  const { type, at, reason } = req.body || {};
  const why = validReason(reason);
  if (!why) return res.status(400).json({ error: 'Indique o motivo da correção' });
  if (type !== undefined && !PUNCH_LABELS[type]) return res.status(400).json({ error: 'Tipo de picagem inválido' });
  let iso = punch.created_at;
  if (at !== undefined) {
    const time = validTime(at);
    if (time.error) return res.status(400).json({ error: time.error });
    iso = time.iso;
  }
  const newType = type ?? punch.type;
  if (newType === punch.type && iso === punch.created_at) return res.status(400).json({ error: 'Não há alterações' });
  db.prepare('UPDATE punches SET type = ?, created_at = ?, edited = 1 WHERE id = ?').run(newType, iso, punch.id);
  audit({ punch, adminId: req.user.sub, action: 'update', before: snapshot(punch), after: snapshot(getPunch(punch.id)), reason: why });
  res.json({ ok: true });
});

// Apagar picagem (fica guardada como apagada, para auditoria)
router.delete('/corrections/punches/:id', (req, res) => {
  const punch = getPunch(Number(req.params.id));
  if (!punch || punch.deleted_at) return res.status(404).json({ error: 'Picagem não encontrada' });
  const why = validReason(req.body?.reason);
  if (!why) return res.status(400).json({ error: 'Indique o motivo da correção' });
  db.prepare('UPDATE punches SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), punch.id);
  audit({ punch, adminId: req.user.sub, action: 'delete', before: snapshot(punch), reason: why });
  res.json({ ok: true });
});

// Registo de alterações (mais recentes primeiro)
router.get('/audit', (req, res) => {
  const employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;
  const rows = db.prepare(`
    SELECT a.*, e.name AS employee_name, e.employee_number, ad.name AS admin_name
    FROM punch_audit a
    JOIN employees e ON e.id = a.employee_id
    JOIN employees ad ON ad.id = a.admin_id
    WHERE (? IS NULL OR a.employee_id = ?)
    ORDER BY a.id DESC LIMIT 200`).all(employeeId, employeeId);
  const label = (j) => (j ? { ...JSON.parse(j), label: PUNCH_LABELS[JSON.parse(j).type] } : null);
  res.json({
    entries: rows.map((r) => ({
      id: r.id, at: r.at, action: r.action, reason: r.reason, punchId: r.punch_id,
      employee: { id: r.employee_id, name: r.employee_name, employeeNumber: r.employee_number },
      admin: r.admin_name, before: label(r.before_json), after: label(r.after_json),
    })),
  });
});
