import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ABSENCE_TYPES, employeesApi, schedulesApi,
  type Absence, type AbsenceSpan, type VacationBalance, type AbsenceType, type Employee, type Schedule, type ScheduleDay,
} from './api';
import { fmtMin } from './History';
import { TeamMap } from './TeamMap';
import { LeaveAdmin } from './Leave';
import { leaveApi } from './api';

// Segunda primeiro (como num calendário português); chaves 0 = domingo
const WEEK: { key: keyof Schedule['days']; short: string; long: string }[] = [
  { key: '1', short: 'Seg', long: 'Segunda' }, { key: '2', short: 'Ter', long: 'Terça' }, { key: '3', short: 'Qua', long: 'Quarta' },
  { key: '4', short: 'Qui', long: 'Quinta' }, { key: '5', short: 'Sex', long: 'Sexta' }, { key: '6', short: 'Sáb', long: 'Sábado' },
  { key: '0', short: 'Dom', long: 'Domingo' },
];
const STANDARD: ScheduleDay = { start: '09:00', end: '18:00', breakMin: 60 };
const today = () => new Date().toLocaleDateString('sv-SE');
const fmtDate = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short' }); };
const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const dayMin = (d: ScheduleDay) => { let s = toMin(d.end) - toMin(d.start); if (s <= 0) s += 1440; return s - d.breakMin; };

// Resumo legível: "Seg–Sex 09:00–18:00 · Sáb 09:00–13:00"
export function describeSchedule(days: Schedule['days']) {
  const groups: { from: string; to: string; label: string }[] = [];
  for (const w of WEEK) {
    const d = days[w.key];
    const label = d ? `${d.start}–${d.end}` : '';
    const last = groups.at(-1);
    if (d && last && last.label === label && WEEK.findIndex((x) => x.short === last.to) === WEEK.indexOf(w) - 1) last.to = w.short;
    else if (d) groups.push({ from: w.short, to: w.short, label });
  }
  return groups.map((g) => `${g.from === g.to ? g.from : `${g.from}–${g.to}`} ${g.label}`).join(' · ') || 'Sem dias';
}

export function SchedulesAdmin({ onOpenEmployee, initialPart = 'mapa' }: { onOpenEmployee: (id: number) => void; initialPart?: 'mapa' | 'pedidos' | 'config' }) {
  const [part, setPart] = useState(initialPart);
  const [pending, setPending] = useState(0);
  useEffect(() => { leaveApi.list('pending').then((r) => setPending(r.pending)).catch(() => {}); }, []);
  return (
    <>
      <div className="segmented map-switch">
        <button className={part === 'mapa' ? 'active' : ''} onClick={() => setPart('mapa')}>Mapa mensal</button>
        <button className={part === 'pedidos' ? 'active' : ''} onClick={() => setPart('pedidos')}>
          Pedidos{pending > 0 && <span className="badge red-badge count">{pending}</span>}
        </button>
        <button className={part === 'config' ? 'active' : ''} onClick={() => setPart('config')}>Configurar</button>
      </div>
      {part === 'mapa' && <TeamMap onOpenEmployee={onOpenEmployee} />}
      {part === 'pedidos' && <LeaveAdmin onCountChange={setPending} />}
      {part === 'config' && <SchedulesConfig />}
    </>
  );
}

function SchedulesConfig() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [tolerance, setTolerance] = useState(10);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  const [error, setError] = useState('');

  const load = () => Promise.all([schedulesApi.list(), employeesApi.list()]).then(([s, e]) => {
    setSchedules(s.schedules); setTolerance(s.toleranceMin); setEmployees(e.employees.filter((x) => x.active));
  });
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function remove(s: Schedule) {
    if (!confirm(`Apagar o horário "${s.name}"?`)) return;
    try { await schedulesApi.remove(s.id); await load(); } catch (e) { alert((e as Error).message); }
  }

  return (
    <>
      <section className="card">
        <div className="row-between">
          <h3>Horários</h3>
          {!editing && <button className="small-btn" onClick={() => setEditing('new')}>+ Novo horário</button>}
        </div>
        {error && <p className="error">{error}</p>}
        {editing && (
          <ScheduleForm
            initial={editing === 'new' ? null : editing}
            onDone={async () => { setEditing(null); await load(); }}
            onCancel={() => setEditing(null)}
          />
        )}
        <ul className="list">
          {schedules.map((s) => (
            <li key={s.id}>
              <div className="emp">
                <strong>{s.name}</strong>
                <span className="badge grey">{fmtMin(s.weeklyMin)} / semana</span>
                <span className="muted small">{describeSchedule(s.days)} · {s.employees ?? 0} funcionário(s)</span>
              </div>
              <div className="emp-actions">
                <button className="link" onClick={() => setEditing(s)}>Editar</button>
                <button className="link danger-text" onClick={() => remove(s)}>Apagar</button>
              </div>
            </li>
          ))}
          {schedules.length === 0 && !editing && (
            <li className="muted">Ainda não há horários. Crie um (ex.: "Normal", segunda a sexta, 9h–18h) e atribua-o à equipa.</li>
          )}
        </ul>
        <p className="muted small">
          Conta como atraso uma entrada mais de {tolerance} min depois da hora prevista. Um turno cuja saída é antes da entrada (ex.: 22:00–06:00) termina no dia seguinte.
        </p>
      </section>

      <AssignSchedules employees={employees} schedules={schedules} onChange={load} />
      <AbsencesAdmin employees={employees} onChange={load} />
    </>
  );
}

function ScheduleForm({ initial, onDone, onCancel }: { initial: Schedule | null; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? 'Normal');
  const [days, setDays] = useState<Schedule['days']>(
    initial?.days ?? { 1: STANDARD, 2: STANDARD, 3: STANDARD, 4: STANDARD, 5: STANDARD },
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (k: keyof Schedule['days'], patch: Partial<ScheduleDay> | null) =>
    setDays((d) => ({ ...d, [k]: patch === null ? undefined : { ...(d[k] ?? STANDARD), ...patch } }));
  const copyToAll = (k: keyof Schedule['days']) =>
    setDays((d) => Object.fromEntries(Object.entries(d).filter(([, v]) => v).map(([key]) => [key, d[k]])));
  const weekly = WEEK.reduce((s, w) => s + (days[w.key] ? dayMin(days[w.key]!) : 0), 0);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(''); setSaving(true);
    const clean = Object.fromEntries(Object.entries(days).filter(([, v]) => v)) as Schedule['days'];
    try {
      if (initial) await schedulesApi.update(initial.id, { name, days: clean });
      else await schedulesApi.create({ name, days: clean });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="correction sched-form" onSubmit={save}>
      <label>Nome do horário<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} /></label>
      <div className="sched-grid">
        <span className="muted small">Dia</span><span className="muted small">Entrada</span>
        <span className="muted small">Saída</span><span className="muted small">Pausa (min)</span><span />
        {WEEK.map((w) => {
          const d = days[w.key];
          return (
            <div className={`sched-row${d ? '' : ' off'}`} key={w.key}>
              <label className="checkbox">
                <input type="checkbox" checked={!!d} onChange={(e) => set(w.key, e.target.checked ? {} : null)} />
                <span className="wd-long">{w.long}</span><span className="wd-short">{w.short}</span>
              </label>
              {d ? (
                <>
                  <input type="time" aria-label={`${w.long} entrada`} value={d.start} onChange={(e) => set(w.key, { start: e.target.value })} required />
                  <input type="time" aria-label={`${w.long} saída`} value={d.end} onChange={(e) => set(w.key, { end: e.target.value })} required />
                  <input type="number" aria-label={`${w.long} pausa`} min={0} max={600} step={5} value={d.breakMin}
                    onChange={(e) => set(w.key, { breakMin: Number(e.target.value) || 0 })} />
                  <button type="button" className="link small" title="Aplicar este horário a todos os dias marcados" onClick={() => copyToAll(w.key)}>Copiar</button>
                </>
              ) : <span className="muted small folga">Folga</span>}
            </div>
          );
        })}
      </div>
      <p className="muted small">Total previsto: <strong>{fmtMin(weekly)}</strong> por semana.</p>
      {error && <p className="error">{error}</p>}
      <div className="row-between">
        <button type="button" className="secondary" onClick={onCancel}>Cancelar</button>
        <button disabled={saving}>{initial ? 'Guardar alterações' : 'Criar horário'}</button>
      </div>
    </form>
  );
}

function AssignSchedules({ employees, schedules, onChange }: { employees: Employee[]; schedules: Schedule[]; onChange: () => void }) {
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<number | null>(null);

  async function update(e: Employee, patch: { scheduleId?: number | null; scheduleFrom?: string; vacationDays?: number | null }) {
    setError('');
    try {
      await employeesApi.update(e.id, patch);
      setSaved(e.id);
      setTimeout(() => setSaved((s) => (s === e.id ? null : s)), 2000);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const without = employees.filter((e) => !e.scheduleId).length;

  return (
    <section className="card">
      <div className="row-between">
        <h3>Horário e férias de cada funcionário</h3>
        {without > 0 && schedules.length > 0 && <span className="badge warn-badge">{without} sem horário</span>}
      </div>
      {schedules.length === 0 ? <p className="muted">Crie primeiro um horário.</p> : (
        <ul className="list">
          {employees.map((e) => (
            <li key={e.id} className="assign">
              <div className="emp"><strong>{e.name}</strong><span className="muted small">Nº {e.employeeNumber}</span></div>
              <select aria-label={`Horário de ${e.name}`} value={e.scheduleId ?? ''}
                onChange={(ev) => update(e, { scheduleId: ev.target.value ? Number(ev.target.value) : null })}>
                <option value="">Sem horário</option>
                {schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {e.scheduleId ? (
                <label className="since small">desde
                  <input type="date" value={e.scheduleFrom ?? ''} max={today()}
                    onChange={(ev) => ev.target.value && update(e, { scheduleFrom: ev.target.value })} />
                </label>
              ) : <span className="since" />}
              <label className="since small" title="Dias úteis de férias por ano">férias/ano
                <input type="number" className="vac" min={0} max={60} placeholder="22" defaultValue={e.vacationDays ?? ''}
                  onBlur={(ev) => {
                    const v = ev.target.value === '' ? null : Number(ev.target.value);
                    if (v !== (e.vacationDays ?? null)) update(e, { vacationDays: v });
                  }} />
              </label>
              <VacationLeft v={e.vacation} />
              <span className="saved small">{saved === e.id ? '✓ Guardado' : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        Atrasos, faltas e saldo de horas só contam a partir da data "desde". Sem horário, as horas são registadas mas não há previsto.
        Férias/ano: dias úteis de férias a que cada pessoa tem direito (vazio = 22). "Restam" desconta logo as férias marcadas e os pedidos pendentes deste ano.
      </p>
    </section>
  );
}

function AbsencesAdmin({ employees, onChange }: { employees: Employee[]; onChange: () => void }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [type, setType] = useState<AbsenceType>('ferias');
  const [employeeId, setEmployeeId] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<'todas' | 'feriados' | 'pessoas'>('todas');

  const load = () => schedulesApi.absences(year).then((r) => setAbsences(r.absences));
  useEffect(() => { load().catch((e) => setError(e.message)); }, [year]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(''); setMsg('');
    try {
      const r = await schedulesApi.addAbsence({
        type, from, to: to < from ? from : to, note: note || undefined,
        employeeId: type === 'feriado' && !employeeId ? undefined : Number(employeeId) || undefined,
      });
      setNote('');
      setMsg(placedMessage(r));
      await load();
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function addHolidays() {
    setError(''); setMsg('');
    try {
      const r = await schedulesApi.addHolidays(year);
      setMsg(r.added ? `${r.added} feriados nacionais de ${year} adicionados.` : `Os feriados nacionais de ${year} já estavam todos registados.`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function remove(a: Absence) {
    if (!confirm(`Apagar ${a.label.toLowerCase()} ${a.employee ? `de ${a.employee.name} ` : ''}(${fmtDate(a.from)}${a.to !== a.from ? ` a ${fmtDate(a.to)}` : ''})?`)) return;
    await schedulesApi.removeAbsence(a.id);
    await load();
    onChange();
  }

  const shown = useMemo(() => absences.filter((a) =>
    filter === 'todas' || (filter === 'feriados' ? !a.employee : !!a.employee)), [absences, filter]);
  const days = (a: Absence) => {
    const [y1, m1, d1] = a.from.split('-').map(Number); const [y2, m2, d2] = a.to.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86400000) + 1;
  };

  return (
    <section className="card">
      <div className="row-between">
        <h3>Feriados e ausências</h3>
        <div className="period-nav compact-nav">
          <button className="icon secondary" aria-label="Ano anterior" onClick={() => setYear(year - 1)}>‹</button>
          <strong>{year}</strong>
          <button className="icon secondary" aria-label="Ano seguinte" onClick={() => setYear(year + 1)}>›</button>
        </div>
      </div>

      <form className="grid-form" onSubmit={add}>
        <label>Tipo
          <select value={type} onChange={(e) => setType(e.target.value as AbsenceType)}>
            {Object.entries(ABSENCE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label>Funcionário
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required={type !== 'feriado'}>
            <option value="">{type === 'feriado' ? 'Toda a equipa' : 'Escolha…'}</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label>De<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} required /></label>
        <label>Até<input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></label>
        <label className="span-2">Nota (opcional)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} placeholder={type === 'feriado' ? 'Ex.: Feriado municipal' : 'Ex.: Férias de verão'} /></label>
        {error && <p className="error span-2">{error}</p>}
        <button type="button" className="secondary" onClick={addHolidays}>Juntar feriados nacionais de {year}</button>
        <button>Registar</button>
      </form>
      {msg && <p className="success">{msg}</p>}

      <div className="row-between" style={{ marginTop: 8 }}>
        <div className="segmented">
          {(['todas', 'feriados', 'pessoas'] as const).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {{ todas: 'Todas', feriados: 'Feriados', pessoas: 'Por pessoa' }[f]}
            </button>
          ))}
        </div>
        <span className="muted small">{shown.length} registo(s)</span>
      </div>
      <ul className="list">
        {shown.map((a) => (
          <li key={a.id}>
            <span className={`badge abs-${a.type}`}>{a.label}</span>
            <div className="emp">
              <strong>{a.employee?.name ?? (a.note || 'Toda a equipa')}</strong>
              <span className="muted small">
                {fmtDate(a.from)}{a.to !== a.from ? ` a ${fmtDate(a.to)}` : ''}{a.workdays != null ? ` · ${a.workdays} ${a.workdays === 1 ? 'dia útil' : 'dias úteis'}` : a.to !== a.from ? ` · ${days(a)} dias` : ''}
                {a.employee && a.note ? ` · ${a.note}` : ''}
              </span>
            </div>
            <button className="link danger-text" onClick={() => remove(a)}>Apagar</button>
          </li>
        ))}
        {shown.length === 0 && <li className="muted">Nada registado em {year}.</li>}
      </ul>
    </section>
  );
}

// Mensagem depois de registar: o que foi juntado ou substituído automaticamente
export function placedMessage(r: { absence: Absence; merged?: AbsenceSpan[]; replaced?: AbsenceSpan[] }) {
  const range = (a: { from: string; to: string }) => (a.from === a.to ? fmtDate(a.from) : `${fmtDate(a.from)} a ${fmtDate(a.to)}`);
  const a = r.absence;
  if (r.merged?.length === 1 && !r.replaced?.length && r.merged[0].from === a.from && r.merged[0].to === a.to)
    return `Esses dias já estavam marcados como ${a.label.toLowerCase()} (${range(a)}). Nada mudou.`;
  const parts: string[] = [];
  if (r.merged?.length) {
    const t = ABSENCE_TYPES[r.merged[0].type].toLowerCase();
    parts.push(`juntou-se ${r.merged.length > 1 ? 'aos registos' : 'ao registo'} de ${t} que já ${r.merged.length > 1 ? 'existiam' : 'existia'} (${r.merged.map(range).join(' e ')}) e ficou um só`);
  }
  if (r.replaced?.length) parts.push(`substitui ${r.replaced.map((m) => `${ABSENCE_TYPES[m.type].toLowerCase()} (${range(m)})`).join(', ')} nesses dias`);
  if (!parts.length) return '';
  return `${r.absence.label} ${range(r.absence)}: ${parts.join('; ')}.`;
}

function VacationLeft({ v }: { v?: VacationBalance | null }) {
  if (!v) return <span className="vac-left" />;
  const used = v.taken + v.booked;
  const tip = `${v.year}: direito a ${v.allowance} · gozados ${v.taken} · marcados ${v.booked}${v.pending ? ` · pendentes ${v.pending}` : ''} · restam ${v.available}`;
  return (
    <span className={`vac-left${v.available < 0 ? ' neg' : v.available === 0 ? ' zero' : ''}`} title={tip}>
      <strong>{v.available}</strong>
      <small>{v.available === 1 ? 'resta' : 'restam'}</small>
      <small className="muted">{used} usado{used === 1 ? '' : 's'}{v.pending ? ` · ${v.pending} pend.` : ''}</small>
    </span>
  );
}
