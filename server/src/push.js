// Notificações no telemóvel/computador (Web Push) e lembretes de picagem
import { Router } from 'express';
import webpush from 'web-push';
import { db } from './db.js';
import { requireAuth } from './auth.js';
import { dayKey } from './reports.js';
import { todayPlan, LATE_TOLERANCE_MIN } from './schedules.js';
import { currentState } from './punches.js';

const OUT_GRACE_MIN = Number(process.env.REMIND_OUT_AFTER_MIN ?? 15);    // minutos depois da hora de saída
const NO_SCHEDULE_MAX_MIN = 10 * 60;                                      // sem horário: aviso ao fim de 10h
const OPEN_SHIFT_MS = 16 * 60 * 60 * 1000;

// Chaves VAPID: geradas na primeira utilização e guardadas na base de dados (não é preciso configurar nada)
function vapid() {
  const get = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  let publicKey = process.env.VAPID_PUBLIC_KEY || get('vapid_public');
  let privateKey = process.env.VAPID_PRIVATE_KEY || get('vapid_private');
  if (!publicKey || !privateKey) {
    ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
    const set = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    set.run('vapid_public', publicKey);
    set.run('vapid_private', privateKey);
  }
  return { publicKey, privateKey };
}
const subject = () => process.env.VAPID_SUBJECT || process.env.RENDER_EXTERNAL_URL || 'mailto:notificacoes@pickme.app';

// Envio (substituível nos testes)
let sender = (sub, payload, options) => webpush.sendNotification(sub, payload, options);
export const setSender = (fn) => { sender = fn; };

/** Envia uma notificação para todos os dispositivos de um funcionário. Devolve quantos a receberam. */
export async function notify(employeeId, { title, body, tag, url = '/' }) {
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE employee_id = ?').all(employeeId);
  if (!subs.length) return 0;
  const { publicKey, privateKey } = vapid();
  const payload = JSON.stringify({ title, body, tag, url });
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { vapidDetails: { subject: subject(), publicKey, privateKey }, TTL: 60 * 60, urgency: 'high' });
      sent++;
    } catch (e) {
      // 404/410: o dispositivo deixou de aceitar (app desinstalada, permissão retirada) → esquecer
      if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
      else console.error('Falha ao enviar notificação:', e.statusCode ?? '', e.message);
    }
  }));
  return sent;
}

export async function notifyAdmins(msg) {
  const admins = db.prepare("SELECT id FROM employees WHERE role = 'admin' AND active = 1").all();
  for (const a of admins) await notify(a.id, msg);
}

// Regista que o lembrete foi enviado (uma vez por dia e tipo). Devolve false se já tinha sido.
const once = (employeeId, day, kind) =>
  db.prepare('INSERT OR IGNORE INTO reminder_log (employee_id, day, kind, sent_at) VALUES (?, ?, ?, ?)')
    .run(employeeId, day, kind, new Date().toISOString()).changes > 0;

const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Verifica quem precisa de lembrete agora. Corre a cada minuto. */
export async function checkReminders(now = new Date()) {
  const emps = db.prepare(`SELECT e.id, e.name, e.remind_in, e.remind_out, s.days_json FROM employees e
    LEFT JOIN schedules s ON s.id = e.schedule_id
    WHERE e.active = 1 AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.employee_id = e.id)`).all();
  const today = dayKey(now);
  let sent = 0;
  for (const e of emps) {
    const state = currentState(e.id, now);
    // Entrada: tem horário hoje, sem ausência, ainda sem picagens, já passou a hora + tolerância
    if (e.remind_in && state === 'none') {
      const plan = todayPlan(e.id, now);
      if (plan.missing && once(e.id, today, 'in')) {
        sent += await notify(e.id, {
          title: 'Ainda não picou a entrada',
          body: `O seu horário de hoje começa às ${plan.schedule.start}. Abra a Pickme para registar a entrada.`,
          tag: `in-${today}`,
        });
      }
    }
    // Saída: turno ainda aberto depois da hora de saída + margem (ou 10h sem horário)
    if (e.remind_out && (state === 'in' || state === 'break_end' || state === 'break_start')) {
      const first = db.prepare(`SELECT created_at FROM punches WHERE employee_id = ? AND type = 'in' AND deleted_at IS NULL
        AND created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT 1`)
        .get(e.id, new Date(now - OPEN_SHIFT_MS).toISOString(), now.toISOString());
      if (!first) continue;
      const start = new Date(first.created_at);
      const shiftDay = dayKey(start);
      const sched = e.days_json ? JSON.parse(e.days_json)[start.getDay()] : null;
      let due, endText;
      if (sched) {
        due = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, toMin(sched.end) + OUT_GRACE_MIN);
        if (toMin(sched.end) <= toMin(sched.start)) due.setDate(due.getDate() + 1); // turno noturno
        endText = `A sua saída era às ${sched.end}.`;
      } else {
        due = new Date(start.getTime() + NO_SCHEDULE_MAX_MIN * 60000);
        endText = 'Já passaram 10 horas desde a entrada.';
      }
      if (now >= due && once(e.id, shiftDay, 'out')) {
        sent += await notify(e.id, {
          title: state === 'break_start' ? 'Ainda está em pausa?' : 'Esqueceu-se de picar a saída?',
          body: `${endText} Se já saiu, registe a saída na Pickme.`,
          tag: `out-${shiftDay}`,
        });
      }
    }
  }
  return sent;
}

export function scheduleReminders() {
  if (process.env.REMINDERS_DISABLED === '1') return;
  const run = () => checkReminders().catch((e) => console.error('Erro nos lembretes:', e.message));
  setTimeout(run, 15_000);
  setInterval(run, 60_000);
  // limpar registos antigos uma vez por dia
  setInterval(() => db.prepare('DELETE FROM reminder_log WHERE day < ?').run(dayKey(new Date(Date.now() - 30 * 86400000))), 86400000);
}

// ---------- API ----------
export const router = Router();
router.use('/push', requireAuth);

router.get('/push/config', (req, res) => {
  const e = db.prepare('SELECT remind_in, remind_out FROM employees WHERE id = ?').get(req.user.sub);
  const devices = db.prepare('SELECT endpoint, device, created_at FROM push_subscriptions WHERE employee_id = ? ORDER BY id').all(req.user.sub);
  res.json({
    publicKey: vapid().publicKey,
    prefs: { remindIn: !!e.remind_in, remindOut: !!e.remind_out },
    devices: devices.map((d) => ({ endpoint: d.endpoint, device: d.device, createdAt: d.created_at })),
    toleranceMin: LATE_TOLERANCE_MIN, outAfterMin: OUT_GRACE_MIN,
  });
});

router.post('/push/subscribe', (req, res) => {
  const s = req.body?.subscription;
  if (!s || typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) {
    return res.status(400).json({ error: 'Subscrição inválida' });
  }
  const device = typeof req.body.device === 'string' ? req.body.device.slice(0, 80) : null;
  db.prepare(`INSERT INTO push_subscriptions (employee_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET employee_id = excluded.employee_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`)
    .run(req.user.sub, s.endpoint, s.keys.p256dh, s.keys.auth, device);
  res.status(201).json({ ok: true });
});

router.post('/push/unsubscribe', (req, res) => {
  db.prepare('DELETE FROM push_subscriptions WHERE employee_id = ? AND endpoint = ?').run(req.user.sub, String(req.body?.endpoint ?? ''));
  res.json({ ok: true });
});

router.patch('/push/prefs', (req, res) => {
  const { remindIn, remindOut } = req.body || {};
  if (typeof remindIn === 'boolean') db.prepare('UPDATE employees SET remind_in = ? WHERE id = ?').run(Number(remindIn), req.user.sub);
  if (typeof remindOut === 'boolean') db.prepare('UPDATE employees SET remind_out = ? WHERE id = ?').run(Number(remindOut), req.user.sub);
  res.json({ ok: true });
});

router.post('/push/test', async (req, res) => {
  const sent = await notify(req.user.sub, { title: 'Pickme', body: 'As notificações estão a funcionar neste dispositivo. 👍', tag: 'test' });
  if (!sent) return res.status(400).json({ error: 'Não foi possível enviar. Ative as notificações neste dispositivo e tente de novo.' });
  res.json({ sent });
});
