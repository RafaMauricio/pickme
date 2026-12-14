// Cópias de segurança da base de dados
// - diárias e automáticas, na pasta BACKUP_DIR (por omissão, junto à base de dados), mantendo as últimas BACKUP_KEEP
// - opcionalmente enviadas para um armazenamento S3 compatível (Cloudflare R2, Backblaze B2, AWS S3…), fora do servidor
import { Router } from 'express';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { db, DB_PATH } from './db.js';
import { requireAuth } from './auth.js';

const BACKUP_DIR = process.env.BACKUP_DIR || join(dirname(DB_PATH), 'backups');
const KEEP = Number(process.env.BACKUP_KEEP) || 14;
const INTERVAL_MS = 24 * 60 * 60 * 1000;
const NAME_RE = /^pickme-\d{4}-\d{2}-\d{2}_\d{4}(-manual)?\.db$/;

// Endereço S3: aceita sem "https://" e com o nome do bucket no fim (como o Cloudflare o mostra)
export function normalizeEndpoint(v) {
  if (!v) return undefined;
  const raw = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try {
    return new URL(raw).origin;
  } catch {
    throw new Error('BACKUP_S3_ENDPOINT inválido: deve ser https://<ID da conta>.r2.cloudflarestorage.com');
  }
}

const s3Config = () => {
  const env = (k) => (process.env[k] ?? '').trim() || undefined;
  const bucket = env('BACKUP_S3_BUCKET'), accessKeyId = env('BACKUP_S3_ACCESS_KEY_ID'), secretAccessKey = env('BACKUP_S3_SECRET_ACCESS_KEY');
  const region = env('BACKUP_S3_REGION') ?? 'auto', prefix = env('BACKUP_S3_PREFIX') ?? 'pickme/', endpoint = env('BACKUP_S3_ENDPOINT');
  return bucket && accessKeyId && secretAccessKey ? { bucket, endpoint, accessKeyId, secretAccessKey, region, prefix } : null;
};

// Estado da última cópia externa (para mostrar no painel)
let lastRemote = { at: null, ok: null, error: null, file: null };

const pad = (n) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function listBackups() {
  if (!existsSync(BACKUP_DIR)) return [];
  return readdirSync(BACKUP_DIR)
    .filter((f) => NAME_RE.test(f))
    .map((f) => {
      const st = statSync(join(BACKUP_DIR, f));
      return { name: f, size: st.size, createdAt: st.mtime.toISOString(), manual: f.includes('-manual') };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function uploadRemote(file) {
  const cfg = s3Config();
  if (!cfg) return;
  try {
    const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
    const client = new S3Client({
      region: cfg.region, endpoint: normalizeEndpoint(cfg.endpoint), forcePathStyle: !!cfg.endpoint,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
    const name = file.split('/').pop();
    await client.send(new PutObjectCommand({
      Bucket: cfg.bucket, Key: cfg.prefix + name, Body: readFileSync(file), ContentType: 'application/x-sqlite3',
    }));
    lastRemote = { at: new Date().toISOString(), ok: true, error: null, file: name };
    console.log(`Cópia enviada para o armazenamento externo: ${cfg.prefix}${name}`);
  } catch (e) {
    // Pistas para diagnosticar (sem revelar o segredo): bucket, endereço, fim da chave e tamanhos (R2: 32 e 64)
    let host = cfg.endpoint ?? 'AWS';
    try { host = new URL(normalizeEndpoint(cfg.endpoint)).host; } catch { /* já explicado na mensagem */ }
    const hint = `bucket "${cfg.bucket}" · ${host} · chave …${cfg.accessKeyId.slice(-4)} (${cfg.accessKeyId.length} car.) · segredo ${cfg.secretAccessKey.length} car.`;
    lastRemote = { at: new Date().toISOString(), ok: false, error: `${e.message} — ${hint}`, file: null };
    console.error('Falha ao enviar cópia para o armazenamento externo:', e.message);
  }
}

/** Cria uma cópia consistente (VACUUM INTO), verifica-a e apaga as antigas. */
export async function createBackup({ manual = false } = {}) {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const file = join(BACKUP_DIR, `pickme-${stamp()}${manual ? '-manual' : ''}.db`);
  if (existsSync(file)) unlinkSync(file); // duas cópias no mesmo minuto
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);

  // Verificar que a cópia abre e está íntegra
  const check = new DatabaseSync(file, { readOnly: true });
  const ok = check.prepare('PRAGMA integrity_check').get();
  const counts = {
    employees: check.prepare('SELECT count(*) n FROM employees').get().n,
    punches: check.prepare('SELECT count(*) n FROM punches').get().n,
  };
  check.close();
  if (Object.values(ok)[0] !== 'ok') {
    unlinkSync(file);
    throw new Error('A cópia criada não passou a verificação de integridade');
  }

  // Rotação: manter as últimas KEEP automáticas (as manuais contam à parte, máximo 10)
  const all = listBackups();
  for (const b of all.filter((x) => !x.manual).slice(KEEP)) unlinkSync(join(BACKUP_DIR, b.name));
  for (const b of all.filter((x) => x.manual).slice(10)) unlinkSync(join(BACKUP_DIR, b.name));

  await uploadRemote(file);
  return { name: file.split('/').pop(), ...counts };
}

/** Agenda a cópia diária: faz uma se a última tiver mais de 24h e volta a verificar de hora a hora. */
export function scheduleBackups() {
  if (process.env.BACKUP_DISABLED === '1') return;
  const tick = async () => {
    const last = listBackups().find((b) => !b.manual);
    if (!last || Date.now() - new Date(last.createdAt).getTime() >= INTERVAL_MS) {
      try {
        const r = await createBackup();
        console.log(`Cópia de segurança diária criada: ${r.name}`);
      } catch (e) {
        console.error('Falha na cópia de segurança diária:', e.message);
      }
    }
  };
  setTimeout(tick, 10_000); // pouco depois do arranque
  setInterval(tick, 60 * 60 * 1000).unref();
}

/** Resumo para o painel: avisa se não há cópia há mais de 48h ou se o envio externo falhou */
export function backupStatus() {
  const last = listBackups()[0];
  const stale = !last || Date.now() - new Date(last.createdAt).getTime() > 2 * INTERVAL_MS;
  const remoteFailed = !!s3Config() && lastRemote.ok === false;
  return { lastAt: last?.createdAt ?? null, stale, remoteFailed, remoteConfigured: !!s3Config() };
}

export const router = Router();
router.use('/backups', requireAuth, (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Sem permissão' }));

router.get('/backups', (_req, res) => {
  const cfg = s3Config();
  res.json({
    backups: listBackups(),
    keep: KEEP,
    remote: cfg ? { configured: true, bucket: cfg.bucket, ...lastRemote } : { configured: false },
  });
});

router.post('/backups', async (_req, res) => {
  try {
    res.status(201).json(await createBackup({ manual: true }));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/backups/:name', (req, res) => {
  const { name } = req.params;
  if (!NAME_RE.test(name)) return res.status(400).json({ error: 'Nome inválido' });
  const file = join(BACKUP_DIR, name);
  if (!existsSync(file)) return res.status(404).json({ error: 'Cópia não encontrada' });
  res.download(file, name);
});
