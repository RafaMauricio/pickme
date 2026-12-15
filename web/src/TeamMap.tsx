import { Fragment, useEffect, useMemo, useState } from 'react';
import { ABSENCE_TYPES, schedulesApi, type AbsenceType, type MapCell, type TeamMap as Map } from './api';
import { fmtBalance, fmtMin } from './History';

const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']; // 0 = domingo
const CODE: Record<string, string> = { folga: 'F', ferias: 'Fé', feriado: 'FR', baixa: 'B', falta_justificada: 'J', falta_injustificada: 'FI', outro: 'A', sem: '' };
const LEGEND: [string, string, string][] = [
  ['trabalho', '9–18', 'Trabalho (horário)'], ['folga', 'F', 'Folga'], ['ferias', 'Fé', 'Férias'], ['feriado', 'FR', 'Feriado'],
  ['baixa', 'B', 'Baixa'], ['falta_justificada', 'J', 'Falta justificada'], ['falta_injustificada', 'FI', 'Falta injustificada'], ['outro', 'A', 'Outra ausência'], ['sem', '', 'Sem horário'],
];
const QUICK: AbsenceType[] = ['folga', 'ferias', 'baixa', 'falta_justificada', 'falta_injustificada'];
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const parse = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const hm = (t: string) => (t.endsWith(':00') ? String(Number(t.slice(0, 2))) : t.replace(/^0/, ''));
const short = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? String(r).padStart(2, '0') : ''}` : `${r}m`; };
const longDate = (k: string) => parse(k).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' });
const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—');

type Sel = { employeeId: number; date: string };

export function TeamMap({ onOpenEmployee }: { onOpenEmployee: (id: number) => void }) {
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [data, setData] = useState<Map | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<'horario' | 'horas'>('horario');
  const [filter, setFilter] = useState('todos');
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Sel | null>(null);

  const load = () => schedulesApi.map(month).then(setData).catch((e) => setError(e.message));
  useEffect(() => { setData(null); setSel(null); setError(''); load(); }, [month]);

  const move = (n: number) => { const d = parse(`${month}-01`); setMonth(monthKey(new Date(d.getFullYear(), d.getMonth() + n, 1))); };
  const title = parse(`${month}-01`).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });

  const schedules = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.employee.scheduleName ?? ''))], [data]);
  const rows = (data?.rows ?? []).filter((r) =>
    (filter === 'todos' || (r.employee.scheduleName ?? '') === filter)
    && r.employee.name.toLowerCase().includes(search.trim().toLowerCase()));
  // Agrupa por horário para ficar organizado
  const groups = rows.reduce<{ name: string; rows: typeof rows }[]>((g, r) => {
    const name = r.employee.scheduleName ?? 'Sem horário';
    (g.at(-1)?.name === name ? g.at(-1)! : (g.push({ name, rows: [] }), g.at(-1)!)).rows.push(r);
    return g;
  }, []);

  const selRow = sel && data?.rows.find((r) => r.employee.id === sel.employeeId);
  const selCell = selRow?.cells.find((c) => c.date === sel!.date);
  const cols = (data?.dates.length ?? 0) + 8;

  return (
    <>
      <section className="card">
        <div className="row-between">
          <div className="period-nav compact-nav">
            <button className="icon secondary" aria-label="Mês anterior" onClick={() => move(-1)}>‹</button>
            <strong className="map-title">{title.charAt(0).toUpperCase() + title.slice(1)}</strong>
            <button className="icon secondary" aria-label="Mês seguinte" onClick={() => move(1)}>›</button>
          </div>
          <div className="segmented">
            <button className={view === 'horario' ? 'active' : ''} onClick={() => setView('horario')}>Horário</button>
            <button className={view === 'horas' ? 'active' : ''} onClick={() => setView('horas')}>Horas feitas</button>
          </div>
        </div>
        <div className="map-filters">
          <input className="search" placeholder="Procurar funcionário" value={search} onChange={(e) => setSearch(e.target.value)} />
          {schedules.length > 1 && (
            <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar por horário">
              <option value="todos">Todos os horários</option>
              {schedules.map((s) => <option key={s} value={s}>{s || 'Sem horário'}</option>)}
            </select>
          )}
          {month !== monthKey(new Date()) && <button className="link" onClick={() => setMonth(monthKey(new Date()))}>Mês atual</button>}
        </div>

        {error && <p className="error">{error}</p>}
        {!data ? <p className="muted">A carregar…</p> : (
          <div className="map-wrap">
            <table className="map">
              <thead>
                <tr>
                  <th className="map-name">Funcionário</th>
                  {data.dates.map((d) => (
                    <th key={d.date} title={d.holiday ?? longDate(d.date)}
                      className={`map-d${d.weekday === 0 || d.weekday === 6 ? ' we' : ''}${d.holiday ? ' hol' : ''}${d.date === data.today ? ' today' : ''}`}>
                      <span>{WD[d.weekday]}</span>{parse(d.date).getDate()}
                    </th>
                  ))}
                  <th className="map-tot" title="Horas previstas no mês inteiro">Previsto</th>
                  <th className="map-tot" title="Horas trabalhadas no mês">Feito</th>
                  <th className="map-tot" title="Trabalhado − previsto, nos dias já terminados">Saldo</th>
                  <th className="map-tot" title="Dias de folga">Folgas</th>
                  <th className="map-tot" title="Dias de férias">Férias</th>
                  <th className="map-tot" title="Faltas sem justificação">Faltas</th>
                  <th className="map-tot" title="Entradas com atraso">Atrasos</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.name}>
                    {groups.length > 1 || g.name !== 'Sem horário' ? (
                      <tr className="map-group"><td className="map-name">{g.name}</td><td colSpan={cols - 1} /></tr>
                    ) : null}
                    {g.rows.map((r) => (
                      <tr key={r.employee.id}>
                        <th className="map-name" scope="row">
                          <button className="map-emp" onClick={() => onOpenEmployee(r.employee.id)} title="Ver histórico">
                            {r.employee.name}{!r.employee.active && <span className="muted small"> (inativo)</span>}
                          </button>
                        </th>
                        {r.cells.map((c) => (
                          <Cell key={c.date} c={c} view={view} today={data.today}
                            selected={sel?.employeeId === r.employee.id && sel.date === c.date}
                            onClick={() => setSel(sel?.employeeId === r.employee.id && sel.date === c.date ? null : { employeeId: r.employee.id, date: c.date })} />
                        ))}
                        <td className="map-tot">{r.employee.scheduleName ? fmtMin(r.totals.plannedMin) : '—'}</td>
                        <td className="map-tot">{fmtMin(r.totals.workedMin)}</td>
                        <td className={`map-tot ${r.totals.balanceMin > 0 ? 'balance-pos' : r.totals.balanceMin < 0 ? 'balance-neg' : ''}`}>
                          {r.employee.scheduleName ? fmtBalance(r.totals.balanceMin) : '—'}</td>
                        <td className="map-tot">{r.totals.folgas || '—'}</td>
                        <td className="map-tot">{r.totals.ferias || '—'}</td>
                        <td className="map-tot">{r.totals.absentDays ? <span className="badge falta">{r.totals.absentDays}</span> : '—'}</td>
                        <td className="map-tot">{r.totals.lateCount ? <span className="badge warn-badge">{r.totals.lateCount}</span> : '—'}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
                {rows.length === 0 && <tr><td className="map-name muted" colSpan={cols}>Nenhum funcionário.</td></tr>}
              </tbody>
              <tfoot>
                <tr>
                  <th className="map-name" title="Pessoas com horário de trabalho nesse dia">A trabalhar</th>
                  {data.dates.map((d) => <td key={d.date} className={`map-count${d.working === 0 ? ' zero' : ''}`}>{d.working}</td>)}
                  <td colSpan={7} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {sel && selRow && selCell && (
          <CellPanel key={`${sel.employeeId}-${sel.date}`} name={selRow.employee.name} employeeId={selRow.employee.id} c={selCell}
            onClose={() => setSel(null)} onChanged={() => load()} onOpenEmployee={onOpenEmployee} />
        )}

        <div className="cal-legend map-legend">
          {LEGEND.map(([k, code, text]) => (
            <span key={k}><i className={`sw k-${k}`}>{code}</i>{text}</span>
          ))}
          <span><i className="sw falta">✕</i>Falta</span>
          <span><i className="sw-late" />Atraso</span>
        </div>
        <p className="muted small">
          Clique num dia para ver as picagens ou marcar folga, férias, baixa ou falta (justificada ou injustificada). Clique no nome para abrir o histórico.
          "Horas feitas" mostra as horas trabalhadas em cada dia.
        </p>
      </section>
    </>
  );
}

function Cell({ c, view, today, selected, onClick }: { c: MapCell; view: 'horario' | 'horas'; today: string; selected: boolean; onClick: () => void }) {
  const past = c.date <= today;
  let text = c.kind === 'trabalho' && c.start && c.end ? `${hm(c.start)}–${hm(c.end)}` : CODE[c.kind] ?? '';
  if (view === 'horas' && past) {
    if (c.hasPunches) text = short(c.workedMin);
    else if (c.absent) text = '✕';
    else if (c.kind === 'trabalho') text = '';
  }
  const tip = [longDate(c.date), c.kind === 'trabalho' ? `Horário ${c.label}` : c.label,
    c.hasPunches ? `${hhmm(c.firstIn)} → ${c.ongoing ? 'agora' : hhmm(c.lastOut)} · ${short(c.workedMin)}` : '',
    c.lateMin ? `Atraso ${c.lateMin} min` : '', c.absent ? 'Falta' : '', c.incomplete ? 'Sem saída' : ''].filter(Boolean).join(' · ');
  return (
    <td className={`map-c k-${c.kind}${c.absent ? ' falta' : ''}${c.date === today ? ' today' : ''}${selected ? ' sel' : ''}${view === 'horas' && !past ? ' future' : ''}`}>
      <button type="button" title={tip} aria-label={tip} onClick={onClick}>
        {text}
        {c.lateMin > 0 && <i className="map-dot late" />}
        {c.incomplete && <i className="map-dot inc" />}
      </button>
    </td>
  );
}

function CellPanel({ name, employeeId, c, onClose, onChanged, onOpenEmployee }: {
  name: string; employeeId: number; c: MapCell; onClose: () => void; onChanged: () => void; onOpenEmployee: (id: number) => void;
}) {
  const [type, setType] = useState<AbsenceType | null>(null);
  const [to, setTo] = useState(c.date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fmt = (k: string) => parse(k).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit' });
  const end = to < c.date ? c.date : to;
  const nDays = Math.round((parse(end).getTime() - parse(c.date).getTime()) / 86400000) + 1;
  const isFalta = c.kind === 'falta_injustificada' || (c.absent && !c.absenceId);

  async function mark() {
    if (!type) return;
    setBusy(true); setError('');
    try { await schedulesApi.addAbsence({ employeeId, type, from: c.date, to: end }); onChanged(); onClose(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function remove() {
    if (!c.absenceId) return;
    const range = c.absenceFrom !== c.absenceTo ? ` (de ${fmt(c.absenceFrom!)} a ${fmt(c.absenceTo!)})` : '';
    if (!confirm(`Apagar ${c.label.toLowerCase()} de ${name}${range}?`)) return;
    setBusy(true);
    try { await schedulesApi.removeAbsence(c.absenceId); onChanged(); onClose(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const planText = c.kind === 'trabalho' ? 'Dia de trabalho' : c.kind === 'sem' ? 'Sem horário' : c.label;
  const expected = c.start && c.end ? `${c.start}–${c.end}${c.expectedMin ? ` · ${fmtMin(c.expectedMin)}` : ''}` : '—';
  const punches = c.hasPunches
    ? `${hhmm(c.firstIn)} → ${c.ongoing ? 'agora' : c.incomplete ? 'sem saída' : hhmm(c.lastOut)}`
    : 'Sem picagens';
  const status = isFalta ? <span className="chip red">Falta</span>
    : c.ongoing ? <span className="chip blue">A trabalhar</span>
    : c.incomplete ? <span className="chip red">Sem saída</span>
    : c.lateMin > 0 ? <span className="chip amber">Atraso {fmtMin(c.lateMin)}</span>
    : c.hasPunches ? <span className="chip ok">Cumprido</span>
    : <span className="muted">—</span>;

  return (
    <div className="correction map-panel">
      <div className="mp-head">
        <div>
          <strong>{name}</strong>
          <div className="muted small mp-date">{longDate(c.date)}</div>
        </div>
        <button className="link" onClick={onClose} aria-label="Fechar">Fechar ✕</button>
      </div>

      <div className="mp-grid">
        <div className="mp-item">
          <span>Plano</span>
          <strong><span className={`badge abs-${c.kind} k-badge-${c.kind}`}>{planText}</span></strong>
          {c.absenceFrom && c.absenceFrom !== c.absenceTo && <small>de {fmt(c.absenceFrom)} a {fmt(c.absenceTo!)}</small>}
          {c.note && c.note !== c.label && <small>{c.note}</small>}
        </div>
        <div className="mp-item"><span>Previsto</span><strong>{expected}</strong></div>
        <div className="mp-item"><span>Picagens</span><strong>{punches}</strong>{c.hasPunches && <small>{fmtMin(c.workedMin)} trabalhadas</small>}</div>
        <div className="mp-item"><span>Estado</span><strong>{status}</strong></div>
      </div>

      {c.absent && !c.absenceId && <p className="mp-alert">Dia de trabalho sem picagens: conta como falta. Se foi justificada, marque abaixo.</p>}

      {c.absenceId && !c.absenceEveryone ? (
        <div className="mp-section mp-existing">
          <span>Este dia está marcado como <strong>{c.label.toLowerCase()}</strong>{c.absenceFrom !== c.absenceTo ? ` (${fmt(c.absenceFrom!)} a ${fmt(c.absenceTo!)})` : ''}.</span>
          <button className="secondary danger-text" disabled={busy} onClick={remove}>Apagar</button>
        </div>
      ) : c.absenceEveryone ? (
        <p className="muted small">Feriado de toda a equipa: gere-o em "Configurar → Feriados e ausências".</p>
      ) : (
        <div className="mp-section">
          <h4>Marcar ausência</h4>
          <div className="mp-types" role="radiogroup" aria-label="Tipo de ausência">
            {QUICK.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={type === t}
                className={`mp-type k-btn-${t}${type === t ? ' on' : ''}`} onClick={() => setType(t)}>
                <b>{CODE[t]}</b>{ABSENCE_TYPES[t]}
              </button>
            ))}
          </div>
          {type === 'falta_injustificada' && <p className="muted small">Conta como falta e as horas previstas descontam no saldo.</p>}
          {type && type !== 'falta_injustificada' && <p className="muted small">Não conta como falta e não desconta horas no saldo.</p>}
          <div className="mp-confirm">
            <label className="map-until">De <strong>{fmt(c.date)}</strong> até
              <input type="date" value={to} min={c.date} onChange={(e) => setTo(e.target.value)} />
              <span className="muted small">{nDays === 1 ? '1 dia' : `${nDays} dias`}</span>
            </label>
            <button disabled={!type || busy} onClick={mark}>
              {busy ? 'A marcar…' : type ? `Marcar ${ABSENCE_TYPES[type].toLowerCase()}` : 'Escolha o tipo'}
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      <button className="link left" onClick={() => onOpenEmployee(employeeId)}>Ver histórico de {name.split(' ')[0]} →</button>
    </div>
  );
}
