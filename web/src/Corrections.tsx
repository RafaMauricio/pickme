import { useEffect, useState, type FormEvent } from 'react';
import { correctionsApi, type AuditEntry, type Punch, type PunchType } from './api';

export const TYPE_LABELS: Record<PunchType, string> = {
  in: 'Entrada', break_start: 'Início de pausa', break_end: 'Fim de pausa', out: 'Saída',
};

const pad = (n: number) => String(n).padStart(2, '0');
// ISO → valor de <input type="datetime-local"> na hora local
export const toLocalInput = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmt = (iso: string) =>
  new Date(iso).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Origem da picagem e marcas de correção, mostradas a todos (transparência para o funcionário) */
export function PunchMeta({ p }: { p: Punch }) {
  return (
    <>
      {p.manual
        ? <span className="badge warn-badge">Adicionada pelo admin</span>
        : <span className="muted small"> · {p.locationName} · {p.distanceM} m · {p.source === 'mobile' ? 'telemóvel' : 'web'}</span>}
      {p.edited && <span className="badge warn-badge">Corrigida</span>}
      {p.note && <div className="muted small note">Motivo: {p.note}</div>}
    </>
  );
}

type FormProps =
  | { mode: 'add'; employeeId: number; defaultDate: Date; defaultType: PunchType; onDone: () => void; onCancel: () => void }
  | { mode: 'edit'; punch: Punch; onDone: () => void; onCancel: () => void }
  | { mode: 'delete'; punch: Punch; onDone: () => void; onCancel: () => void };

/** Formulário de correção: adicionar, alterar ou apagar uma picagem. O motivo é obrigatório. */
export function CorrectionForm(props: FormProps) {
  const initialType = props.mode === 'add' ? props.defaultType : props.punch.type;
  const initialTime = props.mode === 'add' ? toLocalInput(props.defaultDate) : toLocalInput(new Date(props.punch.at));
  const [type, setType] = useState<PunchType>(initialType);
  const [time, setTime] = useState(initialTime);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const iso = new Date(time).toISOString();
      if (props.mode === 'add') await correctionsApi.add(props.employeeId, type, iso, reason);
      else if (props.mode === 'edit') {
        await correctionsApi.update(props.punch.id, {
          ...(type !== props.punch.type ? { type } : {}),
          ...(time !== initialTime ? { at: iso } : {}),
        }, reason);
      } else await correctionsApi.remove(props.punch.id, reason);
      props.onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const title = { add: 'Adicionar picagem', edit: 'Corrigir picagem', delete: 'Apagar picagem' }[props.mode];
  return (
    <form className="correction" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
      <strong>{title}</strong>
      {props.mode === 'delete' ? (
        <p className="small">{TYPE_LABELS[props.punch.type]} de {fmt(props.punch.at)} deixa de contar para as horas. Fica guardada no registo de alterações.</p>
      ) : (
        <div className="grid-form">
          <label>Tipo
            <select value={type} onChange={(e) => setType(e.target.value as PunchType)}>
              {(Object.keys(TYPE_LABELS) as PunchType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
            </select>
          </label>
          <label>Data e hora
            <input type="datetime-local" value={time} max={toLocalInput(new Date())} onChange={(e) => setTime(e.target.value)} required />
          </label>
        </div>
      )}
      <label>Motivo (obrigatório)
        <input value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={500}
          placeholder={props.mode === 'delete' ? 'Ex.: picagem duplicada' : 'Ex.: esqueceu-se de picar a saída'} required autoFocus />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className={props.mode === 'delete' ? 'danger' : ''} disabled={saving}>
          {saving ? 'A guardar…' : props.mode === 'delete' ? 'Apagar' : 'Guardar'}
        </button>
        <button type="button" className="secondary" onClick={props.onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

/** Sugere o tipo de picagem em falta, com base na última picagem do dia */
export function suggestType(punches: Punch[]): PunchType {
  const last = punches.at(-1)?.type;
  if (last === 'in' || last === 'break_end') return 'out';
  if (last === 'break_start') return 'break_end';
  return 'in';
}

/** Registo de alterações feitas pelos administradores */
export function AuditLog({ employeeId, refreshKey }: { employeeId?: number; refreshKey: number }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    correctionsApi.audit(employeeId).then((r) => setEntries(r.entries)).catch(() => setEntries([]));
  }, [open, employeeId, refreshKey]);

  return (
    <section className="card">
      <button type="button" className={`audit-toggle${open ? ' open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <span><strong>Registo de alterações</strong><small className="muted">{employeeId ? 'Picagens adicionadas, corrigidas ou apagadas' : 'Correções feitas pelos administradores em toda a equipa'}</small></span>
        <span className="audit-chev">›</span>
      </button>
      {open && (entries === null ? <p className="muted">A carregar…</p> : entries.length === 0 ? <p className="muted">Sem alterações.</p> : (
        <ul className="list audit">
          {entries.map((e) => (
            <li key={e.id}>
              <div>
                <strong>{{ create: 'Adicionada', update: 'Corrigida', delete: 'Apagada' }[e.action]}</strong>
                {!employeeId && <> · {e.employee.name}</>}
                <div className="small">
                  {e.action === 'create' && <>{e.after!.label} em {fmt(e.after!.at)}</>}
                  {e.action === 'delete' && <>{e.before!.label} de {fmt(e.before!.at)}</>}
                  {e.action === 'update' && <>{e.before!.label} {fmt(e.before!.at)} → {e.after!.label} {fmt(e.after!.at)}</>}
                </div>
                <div className="muted small">Motivo: {e.reason} · por {e.admin} em {fmt(e.at)}</div>
              </div>
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}

