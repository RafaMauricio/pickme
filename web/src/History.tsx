import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icons';
import { AuditLog, CorrectionForm, PunchMeta, suggestType } from './Corrections';
import { PlanCalendar } from './Calendar';
import { downloadExcel, employeesApi, reportsApi, type DayHours, type Employee, type PlanDay, type Punch, type SummaryRow, type Totals } from './api';

type Mode = 'semana' | 'mes';
const key = (d: Date) => d.toLocaleDateString('sv-SE'); // YYYY-MM-DD local
const fromKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export const fmtMin = (m: number) => {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h}h${r ? ` ${String(r).padStart(2, '0')}m` : ''}` : `${r}m`;
};
// Saldo com sinal: "+1h 35m", "−8h", "0m"
export const fmtBalance = (m: number) => (m === 0 ? '0m' : `${m > 0 ? '+' : '−'}${fmtMin(Math.abs(m))}`);
const balanceClass = (m: number | null | undefined) => (m ? (m > 0 ? 'balance-pos' : 'balance-neg') : '');
const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—');

function range(mode: Mode, anchor: Date) {
  if (mode === 'semana') {
    const monday = addDays(anchor, -((anchor.getDay() + 6) % 7));
    return { from: monday, to: addDays(monday, 6) };
  }
  return { from: new Date(anchor.getFullYear(), anchor.getMonth(), 1), to: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0) };
}

function rangeLabel(mode: Mode, from: Date, to: Date) {
  if (mode === 'mes') {
    const s = from.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const f = from.toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
  const t = to.toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${f} – ${t}`;
}

export function History({ me, initialEmployeeId }: { me: Employee; initialEmployeeId?: number }) {
  const isAdmin = me.role === 'admin';
  const [mode, setMode] = useState<Mode>('semana');
  const [anchor, setAnchor] = useState(() => new Date());
  const [selected, setSelected] = useState<number | 'team'>(initialEmployeeId ?? (isAdmin ? 'team' : me.id));
  const [employees, setEmployees] = useState<Employee[]>([]);

  const { from, to } = useMemo(() => range(mode, anchor), [mode, anchor]);
  const isCurrent = key(from) <= key(new Date()) && key(new Date()) <= key(to);

  useEffect(() => {
    if (isAdmin) employeesApi.list().then((r) => setEmployees(r.employees)).catch(() => {});
  }, [isAdmin]);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  async function exportExcel() {
    setExporting(true);
    setExportError('');
    try {
      await downloadExcel(key(from), key(to), selected === 'team' || selected === me.id ? undefined : selected);
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const move = (dir: 1 | -1) =>
    setAnchor((a) => (mode === 'semana' ? addDays(a, 7 * dir) : new Date(a.getFullYear(), a.getMonth() + dir, 1)));

  return (
    <>
      <section className="card hist-toolbar">
        <div className="segmented">
          <button className={mode === 'semana' ? 'active' : ''} onClick={() => setMode('semana')}>Semana</button>
          <button className={mode === 'mes' ? 'active' : ''} onClick={() => setMode('mes')}>Mês</button>
        </div>
        <div className="hist-period">
          <button className="secondary icon" onClick={() => move(-1)} aria-label="Anterior">‹</button>
          <strong>{rangeLabel(mode, from, to)}</strong>
          <button className="secondary icon" onClick={() => move(1)} aria-label="Seguinte">›</button>
          {!isCurrent && <button className="link small-link" onClick={() => setAnchor(new Date())}>Hoje</button>}
        </div>
        <div className="hist-right">
          {isAdmin && (
            <select value={selected} aria-label="Funcionário" onChange={(e) => setSelected(e.target.value === 'team' ? 'team' : Number(e.target.value))}>
              <option value="team">Toda a equipa</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} (Nº {e.employeeNumber})</option>)}
            </select>
          )}
          <button className="secondary export-btn" onClick={exportExcel} disabled={exporting}
            title={isAdmin && selected === 'team' ? 'Resumo, horas por dia, picagens e alterações de toda a equipa' : 'Horas por dia e picagens'}>
            <Icon name="download" size={18} />{exporting ? 'A exportar…' : 'Excel'}
          </button>
        </div>
        {exportError && <p className="error hist-full">{exportError}</p>}
      </section>

      {selected === 'team'
        ? <TeamSummary from={key(from)} to={key(to)} onPick={setSelected} />
        : <EmployeeHours employeeId={selected === me.id ? undefined : selected} targetId={selected} canEdit={isAdmin} mode={mode} from={key(from)} to={key(to)} />}
      {isAdmin && selected === 'team' && <AuditLog refreshKey={0} />}
    </>
  );
}

function TotalsCards({ t, days, hasSchedule, bankMin }: { t: Totals; days?: number; hasSchedule?: boolean; bankMin?: number | null }) {
  if (hasSchedule) {
    return (
      <div className="stats">
        <div><span>Trabalhado</span><strong>{fmtMin(t.workedMin)}</strong></div>
        <div><span>Previsto</span><strong>{fmtMin(t.expectedMin)}</strong></div>
        <div title="Trabalhado − previsto, nos dias já terminados deste período"><span>Saldo do período</span>
          <strong className={balanceClass(t.balanceMin)}>{fmtBalance(t.balanceMin)}</strong></div>
        {bankMin != null && <div title="Saldo acumulado desde que o horário foi atribuído (até ontem)"><span>Banco de horas</span>
          <strong className={balanceClass(bankMin)}>{fmtBalance(bankMin)}</strong></div>}
        <div className={t.lateCount ? 'warn' : ''}><span>Atrasos</span><strong>{t.lateCount}{t.lateCount ? <small> · {fmtMin(t.lateMin)}</small> : ''}</strong></div>
        <div className={t.absentDays ? 'warn' : ''}><span>Faltas</span><strong>{t.absentDays}</strong></div>
        {t.incompleteDays > 0 && <div className="warn"><span>Dias incompletos</span><strong>{t.incompleteDays}</strong></div>}
      </div>
    );
  }
  return (
    <div className="stats">
      <div><span>Total trabalhado</span><strong>{fmtMin(t.workedMin)}</strong></div>
      <div><span>Dias trabalhados</span><strong>{t.daysWorked}</strong></div>
      <div><span>Média por dia</span><strong>{t.daysWorked ? fmtMin(Math.round(t.workedMin / t.daysWorked)) : '—'}</strong></div>
      <div><span>Pausas</span><strong>{fmtMin(t.breakMin)}</strong></div>
      {days === undefined && t.incompleteDays > 0 && <div className="warn"><span>Dias incompletos</span><strong>{t.incompleteDays}</strong></div>}
    </div>
  );
}

type Editing =
  | { mode: 'add'; date: string | null }
  | { mode: 'edit' | 'delete'; punch: Punch };

function EmployeeHours({ employeeId, targetId, canEdit, mode, from, to }: {
  employeeId?: number; targetId: number; canEdit: boolean; mode: Mode; from: string; to: string;
}) {
  const [data, setData] = useState<{ name: string; days: DayHours[]; totals: Totals; scheduleName: string | null; hasSchedule: boolean; bankMin: number | null; plan: PlanDay[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    setError('');
    reportsApi.hours(from, to, employeeId)
      .then((r) => setData({ name: r.employee.name, days: r.days, totals: r.totals, scheduleName: r.employee.scheduleName, hasSchedule: r.hasSchedule, bankMin: r.bankMin, plan: r.plan ?? [] }))
      .catch((e) => setError(e.message));
  }, [from, to, employeeId, version]);

  const done = () => { setEditing(null); setVersion((v) => v + 1); };

  // Data/hora proposta para uma picagem nova nesse dia: 18:00 para saídas, 09:00 para entradas (nunca no futuro)
  const defaultDate = (date: string, punches: Punch[]) => {
    const t = suggestType(punches);
    const d = fromKey(date);
    d.setHours(t === 'out' ? 18 : t === 'in' ? 9 : 14, 0, 0, 0);
    return d > new Date() ? new Date() : d;
  };

  // Subtotais por semana (segunda a domingo) na vista de mês
  const weeks = useMemo(() => {
    if (mode !== 'mes' || !data) return [];
    const map = new Map<string, number>();
    for (const d of data.days) {
      const date = fromKey(d.date);
      const monday = key(addDays(date, -((date.getDay() + 6) % 7)));
      map.set(monday, (map.get(monday) ?? 0) + d.workedMin);
    }
    return [...map.entries()].map(([monday, min]) => ({ monday, min }));
  }, [data, mode]);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <section className="card"><p className="muted">A carregar…</p></section>;

  return (
    <>
      <section className="card">
        {employeeId && <h3>{data.name}</h3>}
        <p className="muted small sched-line">
          {data.hasSchedule ? <>Horário: <strong>{data.scheduleName}</strong></> : 'Sem horário atribuído: as horas são registadas, mas sem previsto, atrasos ou faltas.'}
        </p>
        <TotalsCards t={data.totals} hasSchedule={data.hasSchedule} bankMin={data.bankMin} />
        {weeks.length > 1 && (
          <div>
            <p className="muted small">Por semana</p>
            <ul className="list compact">
              {weeks.map((w) => (
                <li key={w.monday}>
                  <span>Semana de {fromKey(w.monday).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' })}</span>
                  <strong className="push">{fmtMin(w.min)}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {data.hasSchedule || data.plan.some((p) => p.kind !== 'sem') ? (
        <section className="card">
          <h3>Calendário</h3>
          <PlanCalendar plan={data.plan} days={data.days} onPick={(date) => {
            if (!data.days.some((d) => d.date === date)) return;
            setOpen(date);
            setTimeout(() => document.getElementById(`day-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
          }} />
        </section>
      ) : null}

      <section className="card">
        <div className="row-between">
          <h3>Por dia</h3>
          {canEdit && <button type="button" className="secondary small-btn" onClick={() => setEditing({ mode: 'add', date: null })}>＋ Adicionar picagem</button>}
        </div>
        {canEdit && editing?.mode === 'add' && editing.date === null && (
          <CorrectionForm mode="add" employeeId={targetId} defaultDate={new Date(Math.min(Date.now(), fromKey(to).getTime() + 18 * 3600_000))}
            defaultType="in" onDone={done} onCancel={() => setEditing(null)} />
        )}
        {data.days.length === 0 && <p className="muted">Sem registos neste período.</p>}
        <ul className="list days">
          {[...data.days].reverse().map((d) => (
            <li key={d.date} id={`day-${d.date}`} className="day" onClick={() => setOpen(open === d.date ? null : d.date)}>
              <div className="day-head">
                <div>
                  <strong>{fromKey(d.date).toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
                  {d.ongoing && <span className="badge">Em curso</span>}
                  {d.incomplete && <span className="badge warn-badge" title="Falta registar a saída">Incompleto</span>}
                  {d.absence && <span className={`badge abs-${d.absence.type}`}>{d.absence.label}</span>}
                  {d.absent && <span className="badge falta" title="Dia de trabalho sem picagens nem ausência registada">Falta</span>}
                  {d.lateMin > 0 && <span className="badge warn-badge" title={`Entrada prevista às ${d.schedule?.start}`}>Atraso {fmtMin(d.lateMin)}</span>}
                  <div className="muted small">
                    {d.punches.length
                      ? <>{hhmm(d.firstIn)} → {d.ongoing ? 'agora' : hhmm(d.lastOut)}{d.breakMin ? ` · pausa ${fmtMin(d.breakMin)}` : ''}</>
                      : d.absence ? (d.absence.note || (d.absence.everyone ? 'Toda a equipa' : 'Ausência registada'))
                      : d.missingToday ? 'Ainda sem entrada' : 'Sem picagens'}
                    {d.schedule && ` · previsto ${d.schedule.start}–${d.schedule.end}`}
                  </div>
                </div>
                <div className="push day-right">
                  <strong className="hours">{d.punches.length || !d.absence ? fmtMin(d.workedMin) : '—'}</strong>
                  {d.balanceMin != null && d.balanceMin !== 0 && (
                    <small className={balanceClass(d.balanceMin)}>{fmtBalance(d.balanceMin)}</small>
                  )}
                </div>
              </div>
              {open === d.date && (
                <ul className="punch-detail" onClick={(e) => e.stopPropagation()}>
                  {d.punches.map((p) => (
                    <li key={p.id}>
                      <div className="punch-line">
                        <span><span className="time">{hhmm(p.at)}</span> {p.label} <PunchMeta p={p} /></span>
                        {canEdit && (
                          <span className="punch-actions">
                            <button type="button" className="link" onClick={() => setEditing({ mode: 'edit', punch: p })}>Corrigir</button>
                            <button type="button" className="link danger-text" onClick={() => setEditing({ mode: 'delete', punch: p })}>Apagar</button>
                          </span>
                        )}
                      </div>
                      {canEdit && editing && editing.mode !== 'add' && editing.punch.id === p.id && (
                        <CorrectionForm mode={editing.mode} punch={p} onDone={done} onCancel={() => setEditing(null)} />
                      )}
                    </li>
                  ))}
                  {canEdit && (editing?.mode === 'add' && editing.date === d.date ? (
                    <li><CorrectionForm mode="add" employeeId={targetId} defaultDate={defaultDate(d.date, d.punches)}
                      defaultType={suggestType(d.punches)} onDone={done} onCancel={() => setEditing(null)} /></li>
                  ) : (
                    <li><button type="button" className="link left" onClick={() => setEditing({ mode: 'add', date: d.date })}>
                      ＋ Adicionar picagem neste dia{d.incomplete && suggestType(d.punches) === 'out' ? ' (falta a saída)' : ''}
                    </button></li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {data.days.some((d) => d.incomplete) && (
          <p className="muted small">"Incompleto": falta registar a saída. As horas desse turno não são contadas até ser corrigido.{canEdit ? ' Toque no dia para corrigir.' : ' Fale com o administrador.'}</p>
        )}
      </section>
      {canEdit && <AuditLog employeeId={targetId} refreshKey={version} />}
    </>
  );
}

const initials = (name: string) => name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Issues({ r }: { r: SummaryRow }) {
  const chips = [
    r.lateCount ? <span key="a" className="chip amber" title={`${fmtMin(r.lateMin)} de atraso no total`}>{plural(r.lateCount, 'atraso', 'atrasos')}</span> : null,
    r.absentDays ? <span key="f" className="chip red">{plural(r.absentDays, 'falta', 'faltas')}</span> : null,
    r.incompleteDays ? <span key="i" className="chip red" title="Dias com entrada mas sem saída">{plural(r.incompleteDays, 'sem saída', 'sem saída')}</span> : null,
  ].filter(Boolean);
  if (chips.length) return <div className="chips">{chips}</div>;
  return r.employee.scheduleName || r.workedMin ? <span className="chip ok">Tudo certo</span> : <span className="muted">—</span>;
}

function HoursBar({ r }: { r: SummaryRow }) {
  const has = !!r.employee.scheduleName && r.expectedMin > 0;
  const pct = has ? Math.min(100, Math.round((r.workedMin / r.expectedMin) * 100)) : 0;
  return (
    <div className="hbar">
      <div className="hbar-text"><strong>{fmtMin(r.workedMin)}</strong>{has && <span className="muted"> de {fmtMin(r.expectedMin)}</span>}</div>
      {has && <div className="hbar-track" role="img" aria-label={`${pct}% das horas previstas`}><i style={{ width: `${pct}%` }} className={r.workedMin >= r.expectedMin ? 'full' : ''} /></div>}
    </div>
  );
}

function Balance({ r }: { r: SummaryRow }) {
  if (!r.employee.scheduleName) return <span className="muted small">sem horário</span>;
  return <span className={`bal-pill ${r.balanceMin > 0 ? 'pos' : r.balanceMin < 0 ? 'neg' : ''}`}>{fmtBalance(r.balanceMin)}</span>;
}

function TeamSummary({ from, to, onPick }: { from: string; to: string; onPick: (id: number) => void }) {
  const [rows, setRows] = useState<SummaryRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    reportsApi.summary(from, to).then((r) => setRows(r.rows)).catch((e) => setError(e.message));
  }, [from, to]);

  if (error) return <p className="error">{error}</p>;
  if (!rows) return <section className="card"><p className="muted">A carregar…</p></section>;

  // Quem tem horário ou horas primeiro; quem não tem nada fica no fim, mais discreto
  const active = rows.filter((r) => r.employee.scheduleName || r.workedMin > 0);
  const idle = rows.filter((r) => !(r.employee.scheduleName || r.workedMin > 0));
  const withSched = rows.filter((r) => r.employee.scheduleName);
  const sum = (list: SummaryRow[], k: 'workedMin' | 'expectedMin' | 'balanceMin' | 'lateCount' | 'absentDays' | 'incompleteDays' | 'daysWorked') =>
    list.reduce((s, r) => s + r[k], 0);
  const worked = sum(rows, 'workedMin'), expected = sum(withSched, 'expectedMin'), balance = sum(withSched, 'balanceMin');
  const late = sum(rows, 'lateCount'), absent = sum(rows, 'absentDays'), incomplete = sum(rows, 'incompleteDays');
  const issues = late + absent + incomplete;

  const Row = ({ r, muted }: { r: SummaryRow; muted?: boolean }) => (
    <tr className={muted ? 'idle' : ''} onClick={() => onPick(r.employee.id)} title="Ver detalhe por dia">
      <td>
        <div className="who">
          <span className="avatar sm">{initials(r.employee.name)}</span>
          <div><strong>{r.employee.name}</strong><div className="muted small">Nº {r.employee.employeeNumber} · {r.employee.scheduleName ?? 'sem horário'}</div></div>
        </div>
      </td>
      <td><HoursBar r={r} /></td>
      <td><Balance r={r} /></td>
      <td className="num">{r.daysWorked}</td>
      <td><Issues r={r} /></td>
      <td className="chev"><Icon name="chevron" size={16} /></td>
    </tr>
  );
  const Card = ({ r, muted }: { r: SummaryRow; muted?: boolean }) => (
    <li className={muted ? 'idle' : ''} onClick={() => onPick(r.employee.id)}>
      <div className="tc-top">
        <div className="who">
          <span className="avatar sm">{initials(r.employee.name)}</span>
          <div><strong>{r.employee.name}</strong><div className="muted small">{muted ? `Nº ${r.employee.employeeNumber} · sem horário` : `${r.employee.scheduleName ?? 'sem horário'} · ${plural(r.daysWorked, 'dia', 'dias')}`}</div></div>
        </div>
        {!muted && <Balance r={r} />}
      </div>
      {!muted && <HoursBar r={r} />}
      {!muted && <Issues r={r} />}
    </li>
  );

  return (
    <>
      <section className="team-kpis">
        <div className="tk"><span>Horas trabalhadas</span><strong>{fmtMin(worked)}</strong><small>{plural(sum(rows, 'daysWorked'), 'dia trabalhado', 'dias trabalhados')}</small></div>
        <div className="tk"><span>Horas previstas</span><strong>{withSched.length ? fmtMin(expected) : '—'}</strong>
          <small>{withSched.length ? `até hoje · ${plural(withSched.length, 'pessoa', 'pessoas')} com horário` : 'ninguém tem horário'}</small></div>
        <div className="tk"><span>Saldo da equipa</span>
          <strong className={balance > 0 ? 'balance-pos' : balance < 0 ? 'balance-neg' : ''}>{withSched.length ? fmtBalance(balance) : '—'}</strong>
          <small>trabalhado − previsto, dias terminados</small></div>
        <div className={`tk${issues ? ' warn' : ''}`}><span>Incidências</span><strong>{issues}</strong>
          <small>{issues ? [late && plural(late, 'atraso', 'atrasos'), absent && plural(absent, 'falta', 'faltas'), incomplete && `${incomplete} sem saída`].filter(Boolean).join(' · ') : 'nada a assinalar'}</small></div>
      </section>

      <section className="card">
        <div className="row-between">
          <h3>Por funcionário</h3>
          <span className="muted small">Clique numa pessoa para ver o detalhe por dia</span>
        </div>
        <div className="table-wrap team-table">
          <table className="table">
            <thead><tr><th>Funcionário</th><th>Horas</th><th>Saldo</th><th className="num">Dias</th><th>Incidências</th><th /></tr></thead>
            <tbody>
              {active.map((r) => <Row key={r.employee.id} r={r} />)}
              {idle.length > 0 && (
                <tr className="sep"><td colSpan={6}>Sem horário e sem horas neste período</td></tr>
              )}
              {idle.map((r) => <Row key={r.employee.id} r={r} muted />)}
            </tbody>
          </table>
        </div>
        <ul className="team-cards">
          {active.map((r) => <Card key={r.employee.id} r={r} />)}
          {idle.length > 0 && <li className="sep">Sem horário e sem horas neste período</li>}
          {idle.map((r) => <Card key={r.employee.id} r={r} muted />)}
        </ul>
      </section>
    </>
  );
}
