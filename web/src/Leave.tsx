import { useEffect, useState, type FormEvent } from 'react';
import { leaveApi, type LeaveRequest, type MarkedAbsence, type VacationBalance } from './api';

const today = () => new Date().toLocaleDateString('sv-SE');
const parse = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtRange = (from: string, to: string) => {
  const o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  return from === to
    ? parse(from).toLocaleDateString('pt-PT', { weekday: 'short', ...o })
    : `${parse(from).toLocaleDateString('pt-PT', o)} a ${parse(to).toLocaleDateString('pt-PT', o)}`;
};
const dias = (n: number) => `${n} ${n === 1 ? 'dia útil' : 'dias úteis'}`;

// Separador "Férias" do funcionário: saldo, novo pedido e os seus pedidos
export function LeavePage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<{ requests: LeaveRequest[]; marked: MarkedAbsence[]; balance: VacationBalance } | null>(null);
  const [error, setError] = useState('');
  const load = () => leaveApi.mine(year).then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [year]);

  async function cancel(r: LeaveRequest) {
    if (!confirm(`Cancelar o pedido de ${r.label.toLowerCase()} (${fmtRange(r.from, r.to)})?`)) return;
    try { await leaveApi.cancelMine(r.id); await load(); } catch (e) { alert((e as Error).message); }
  }

  const b = data?.balance;
  return (
    <>
      <section className="card">
        <div className="row-between">
          <h3>As minhas férias</h3>
          <div className="period-nav compact-nav">
            <button className="icon secondary" aria-label="Ano anterior" onClick={() => setYear(year - 1)}>‹</button>
            <strong>{year}</strong>
            <button className="icon secondary" aria-label="Ano seguinte" onClick={() => setYear(year + 1)}>›</button>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        {b && (
          <>
            <div className="leave-balance">
              <div className="lb-main"><span>Disponíveis</span><strong className={b.available < 0 ? 'balance-neg' : ''}>{b.available}</strong><small>de {b.allowance} dias úteis</small></div>
              <div><span>Gozadas</span><strong>{b.taken}</strong></div>
              <div><span>Marcadas</span><strong>{b.booked}</strong></div>
              <div><span>Por aprovar</span><strong>{b.pending}</strong></div>
            </div>
            <div className="leave-bar" role="img" aria-label={`${b.taken} gozadas, ${b.booked} marcadas, ${b.pending} por aprovar, ${Math.max(0, b.available)} disponíveis`}>
              {[['taken', b.taken], ['booked', b.booked], ['pending', b.pending]].map(([k, v]) =>
                Number(v) > 0 ? <i key={k} className={`lb-${k}`} style={{ width: `${(Number(v) / Math.max(b.allowance, 1)) * 100}%` }} /> : null)}
            </div>
            <div className="cal-legend">
              <span><i className="sw lb-taken" />Gozadas</span><span><i className="sw lb-booked" />Marcadas</span>
              <span><i className="sw lb-pending" />Por aprovar</span><span><i className="sw" />Disponíveis</span>
            </div>
          </>
        )}
      </section>

      <LeaveForm b={b} onDone={load} />

      <section className="card">
        <h3>Pedidos de {year}</h3>
        {!data ? <p className="muted">A carregar…</p> : (
          <ul className="list">
            {data.requests.map((r) => (
              <li key={r.id} className="leave-item">
                <span className={`badge abs-${r.type}`}>{r.label}</span>
                <div className="emp">
                  <strong>{fmtRange(r.from, r.to)}</strong>
                  <span className="muted small">
                    {dias(r.days)}{r.note ? ` · ${r.note}` : ''}
                    {r.decisionNote ? ` · Resposta: ${r.decisionNote}` : ''}
                  </span>
                </div>
                <span className={`state-chip st-${r.status}`}>{r.statusLabel}</span>
                {r.status === 'pending' && <button className="link danger-text" onClick={() => cancel(r)}>Cancelar</button>}
              </li>
            ))}
            {data.marked.map((a) => (
              <li key={`a${a.id}`} className="leave-item">
                <span className={`badge abs-${a.type}`}>{a.label}</span>
                <div className="emp"><strong>{fmtRange(a.from, a.to)}</strong><span className="muted small">Marcado pelo administrador{a.note ? ` · ${a.note}` : ''}</span></div>
              </li>
            ))}
            {data.requests.length === 0 && data.marked.length === 0 && <li className="muted">Ainda sem pedidos em {year}.</li>}
          </ul>
        )}
      </section>
    </>
  );
}

function LeaveForm({ b, onDone }: { b: VacationBalance | undefined; onDone: () => void }) {
  const [type, setType] = useState<'ferias' | 'folga'>('ferias');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<{ days: number; conflict: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!from || !to || to < from) { setPreview(null); return; }
    const id = setTimeout(() => leaveApi.preview(from, to).then(setPreview).catch(() => setPreview(null)), 200);
    return () => clearTimeout(id);
  }, [from, to]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(''); setOk(''); setBusy(true);
    try {
      await leaveApi.create({ type, from, to, note: note || undefined });
      setOk('Pedido enviado. O administrador vai aprovar ou recusar; a resposta aparece aqui.');
      setNote('');
      onDone();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const over = type === 'ferias' && b && preview && preview.days > b.available;
  return (
    <section className="card">
      <h3>Novo pedido</h3>
      <form className="grid-form" onSubmit={submit}>
        <div className="segmented span-2">
          <button type="button" className={type === 'ferias' ? 'active' : ''} onClick={() => setType('ferias')}>Férias</button>
          <button type="button" className={type === 'folga' ? 'active' : ''} onClick={() => setType('folga')}>Folga</button>
        </div>
        <label>De<input type="date" value={from} min={today()} required onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></label>
        <label>Até<input type="date" value={to} min={from} required onChange={(e) => setTo(e.target.value)} /></label>
        <label className="span-2">Nota (opcional)<input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={type === 'ferias' ? 'Ex.: Viagem em família' : 'Ex.: Consulta médica'} /></label>
        {preview && (
          <p className={`span-2 leave-preview${preview.conflict || over || !preview.days ? ' warn' : ''}`}>
            {preview.conflict ?? (!preview.days ? 'Esse período não tem dias de trabalho.'
              : over ? `Este pedido usa ${dias(preview.days)}, mas só tem ${b!.available} disponíveis.`
              : `${dias(preview.days)}${type === 'ferias' && b ? ` · ficam ${b.available - preview.days} disponíveis` : ' · as folgas não descontam nas férias'}`)}
          </p>
        )}
        {err && <p className="error span-2">{err}</p>}
        {ok && <p className="success span-2">{ok}</p>}
        <button className="span-2" disabled={busy || !!preview?.conflict || !preview?.days || !!over}>Enviar pedido</button>
      </form>
    </section>
  );
}

// Admin: pedidos por aprovar e histórico de pedidos
export function LeaveAdmin({ onCountChange }: { onCountChange?: (n: number) => void }) {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState('');
  const load = () => leaveApi.list(filter === 'pending' ? 'pending' : undefined)
    .then((r) => { setRows(r.requests); onCountChange?.(r.pending); }).catch((e) => setError(e.message));
  useEffect(() => { setRows(null); load(); }, [filter]);

  async function cancel(r: LeaveRequest) {
    if (!confirm(`Anular ${r.label.toLowerCase()} de ${r.employee?.name} (${fmtRange(r.from, r.to)})? Os dias deixam de estar marcados.`)) return;
    try { await leaveApi.cancel(r.id); await load(); } catch (e) { alert((e as Error).message); }
  }

  return (
    <section className="card">
      <div className="row-between">
        <h3>Pedidos de férias e folgas</h3>
        <div className="segmented">
          <button className={filter === 'pending' ? 'active' : ''} onClick={() => setFilter('pending')}>Por aprovar</button>
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Todos</button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!rows ? <p className="muted">A carregar…</p> : rows.length === 0 ? (
        <p className="muted">{filter === 'pending' ? 'Não há pedidos por aprovar.' : 'Ainda não há pedidos.'}</p>
      ) : filter === 'pending' ? (
        <div className="leave-cards">{rows.map((r) => <PendingCard key={r.id} r={r} onDone={load} />)}</div>
      ) : (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id} className="leave-item">
              <span className={`badge abs-${r.type}`}>{r.label}</span>
              <div className="emp">
                <strong>{r.employee?.name}</strong>
                <span className="muted small">{fmtRange(r.from, r.to)} · {dias(r.days)}{r.note ? ` · ${r.note}` : ''}
                  {r.decidedBy ? ` · ${r.statusLabel.toLowerCase()} por ${r.decidedBy}` : ''}{r.decisionNote ? ` (${r.decisionNote})` : ''}</span>
              </div>
              <span className={`state-chip st-${r.status}`}>{r.statusLabel}</span>
              {r.status === 'approved' && r.to >= today() && <button className="link danger-text" onClick={() => cancel(r)}>Anular</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PendingCard({ r, onDone }: { r: LeaveRequest; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function decide(approve: boolean) {
    setBusy(true); setErr('');
    try { await leaveApi.decide(r.id, approve, note || undefined); onDone(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  const b = r.balance;
  return (
    <div className="correction leave-card">
      <div className="row-between">
        <div>
          <strong>{r.employee?.name}</strong> <span className={`badge abs-${r.type}`}>{r.label}</span>
          <div className="leave-dates">{fmtRange(r.from, r.to)} · <strong>{dias(r.days)}</strong></div>
        </div>
        <span className="muted small">Pedido a {new Date(r.createdAt + 'Z').toLocaleDateString('pt-PT')}</span>
      </div>
      {r.note && <p className="small">“{r.note}”</p>}
      {r.type === 'ferias' && b && (
        <p className="small muted">
          Férias {b.year}: {b.available + r.days} disponíveis antes deste pedido →{' '}
          <strong className={b.available < 0 ? 'balance-neg' : ''}>{b.available} depois</strong> (de {b.allowance}; {b.taken} gozadas, {b.booked} marcadas)
        </p>
      )}
      {r.overlaps && r.overlaps.length > 0 ? (
        <div className="small leave-overlaps">
          <strong>Também ausentes nesses dias:</strong>
          <ul>{r.overlaps.map((o, i) => <li key={i}>{o.name} · {o.label} {fmtRange(o.from, o.to)}{o.pending ? ' (pedido por aprovar)' : ''}</li>)}</ul>
        </div>
      ) : <p className="small muted">Ninguém mais da equipa está ausente nesses dias.</p>}
      <input placeholder="Resposta ao funcionário (opcional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      {err && <p className="error">{err}</p>}
      <div className="leave-actions">
        <button className="secondary danger-text" disabled={busy} onClick={() => decide(false)}>Recusar</button>
        <button className="approve" disabled={busy} onClick={() => decide(true)}>Aprovar</button>
      </div>
    </div>
  );
}
