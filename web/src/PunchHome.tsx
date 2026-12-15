import { useCallback, useEffect, useMemo, useState } from 'react';
import { getPosition, leaveApi, PUNCH_BUTTONS, punchesApi, reportsApi, type Employee, type VacationBalance, type Punch, type PunchType, type TodayPlan } from './api';
import { fmtBalance, fmtMin } from './History';
import { PunchMeta } from './Corrections';
import { Icon } from './Icons';

type State = PunchType | 'none';
const STATUS: Record<State, { text: string; cls: string }> = {
  none: { text: 'Sem entrada hoje', cls: 'off' },
  out: { text: 'Fora de serviço', cls: 'off' },
  in: { text: 'Em serviço', cls: 'on' },
  break_end: { text: 'Em serviço', cls: 'on' },
  break_start: { text: 'Em pausa', cls: 'pause' },
};
const ACTION_ICON: Record<PunchType, 'login' | 'logout' | 'coffee' | 'play'> = {
  in: 'login', out: 'logout', break_start: 'coffee', break_end: 'play',
};
const hhmm = (d: Date | string) => new Date(d).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
const key = (d: Date) => d.toLocaleDateString('sv-SE');

// Minutos trabalhados a partir das picagens de hoje (o troço aberto conta até agora)
function workedToday(punches: Punch[], now: number) {
  let ms = 0;
  let start: number | null = null;
  for (const p of punches) {
    const t = new Date(p.at).getTime();
    if (p.type === 'in' || p.type === 'break_end') start = t;
    else if (start !== null) { ms += t - start; start = null; }
  }
  if (start !== null) ms += now - start;
  return Math.max(0, Math.floor(ms / 60000));
}

export function PunchHome({ employee, onShowHistory, onShowLeave, compact = false }: { employee: Employee; onShowHistory: () => void; onShowLeave?: () => void; compact?: boolean }) {
  const [state, setState] = useState<State>('none');
  const [allowed, setAllowed] = useState<PunchType[]>([]);
  const [punches, setPunches] = useState<Punch[]>([]);
  const [week, setWeek] = useState<{ min: number; at: number; bankMin: number | null } | null>(null);
  const [plan, setPlan] = useState<TodayPlan | null>(null);
  const [workplaces, setWorkplaces] = useState<{ restricted: boolean; names: string[] } | null>(null);
  const [busy, setBusy] = useState<PunchType | null>(null);
  const [vac, setVac] = useState<{ b: VacationBalance; next: { from: string; to: string } | null } | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const load = useCallback(async () => {
    const today = new Date();
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const [t, w] = await Promise.all([punchesApi.today(), reportsApi.hours(key(monday), key(sunday)).catch(() => null)]);
    setState(t.state);
    setAllowed(t.allowed);
    setPunches(t.punches);
    setPlan(t.plan ?? null);
    setWorkplaces(t.workplaces ?? null);
    if (w) setWeek({ min: w.totals.workedMin, at: Date.now(), bankMin: w.bankMin });
  }, []);

  useEffect(() => {
    load().catch((e) => setMessage({ kind: 'error', text: e.message }));
  }, [load]);

  // Férias do ano: dias disponíveis e as próximas marcadas
  useEffect(() => {
    if (compact) return;
    leaveApi.mine(new Date().getFullYear()).then((r) => {
      setVac({ b: r.balance, next: r.nextVacation ?? null });
    }).catch(() => setVac(null));
  }, [compact]);

  useEffect(() => {
    if (message?.kind !== 'ok') return;
    const id = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(id);
  }, [message]);

  async function punch(type: PunchType) {
    setBusy(type);
    setMessage(null);
    try {
      const pos = await getPosition();
      const { punch } = await punchesApi.punch(type, pos);
      const done = type.startsWith('break') ? 'registado' : 'registada';
      setMessage({ kind: 'ok', text: `${punch.label} ${done} às ${hhmm(punch.at)} · ${punch.locationName}` });
      await load();
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const working = state === 'in' || state === 'break_end';
  const todayMin = workedToday(punches, now.getTime());
  const weekMin = week ? week.min + (working ? Math.floor((now.getTime() - week.at) / 60000) : 0) : null;
  const last = punches.at(-1);
  const lastLocation = [...punches].reverse().find((p) => p.locationName)?.locationName;
  const firstIn = punches.find((p) => p.type === 'in');

  // Ação principal (botão grande) e secundária
  const primary = useMemo<PunchType | undefined>(
    () => (['out', 'in', 'break_end'] as PunchType[]).find((t) => allowed.includes(t)) ?? allowed[0], [allowed]);
  const secondary = allowed.filter((t) => t !== primary);
  const status = STATUS[state];
  const firstName = employee.name.split(' ')[0];

  return (
    <div className={compact ? 'ph compact' : 'ph'}>
      {compact && <h3 className="ph-compact-title">O meu ponto</h3>}
      {!compact && <div className="ph-hello">
        <h2>Olá, {firstName}</h2>
        <p>{now.toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </div>}

      <section className="ph-clock card">
        <div className="ph-time" aria-live="off">{now.toLocaleTimeString('pt-PT')}</div>
        {compact && <p className="ph-date">{now.toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}</p>}
        <span className={`pill pill-${status.cls}`}><i />{status.text}</span>
        {working && firstIn && <p className="muted small">Entrada às {hhmm(firstIn.at)}{plan?.schedule ? ` · saída prevista às ${plan.schedule.end}` : ''}</p>}
        {state === 'none' && !punches.length && (plan?.absence
          ? <p className="muted small">Hoje: {plan.absence.label}{plan.absence.note ? ` (${plan.absence.note})` : ''}</p>
          : plan?.schedule ? <p className={`small ${plan.missing ? 'late-text' : 'muted'}`}>Entrada prevista às {plan.schedule.start}{plan.missing ? ' · já passou da hora' : ''}</p> : null)}
        {state === 'break_start' && last && <p className="muted small">Pausa desde as {hhmm(last.at)}</p>}

        {primary && (
          <button className={`ph-main ph-${primary}`} disabled={!!busy} onClick={() => punch(primary)}>
            {busy === primary ? <span className="spinner" /> : <Icon name={ACTION_ICON[primary]} />}
            {busy === primary ? 'A obter localização…' : PUNCH_BUTTONS[primary]}
          </button>
        )}
        {secondary.map((t) => (
          <button key={t} className="ph-secondary" disabled={!!busy} onClick={() => punch(t)}>
            {busy === t ? <span className="spinner dark" /> : <Icon name={ACTION_ICON[t]} size={20} />}
            {busy === t ? 'A obter localização…' : PUNCH_BUTTONS[t]}
          </button>
        ))}

        {message && (
          <p className={`ph-msg ${message.kind}`} role="status">
            <Icon name={message.kind === 'ok' ? 'check' : 'alert'} size={18} />{message.text}
          </p>
        )}
        {compact
          ? <p className="ph-today-line">Hoje: <strong>{fmtMin(todayMin)}</strong>{lastLocation ? ` · ${lastLocation}` : ''}</p>
          : <button className="ph-link" onClick={onShowHistory}>Ver o meu histórico <Icon name="chevron" size={16} /></button>}
      </section>
      {!compact && <>

      <section className="ph-info">
        <div className="info-card">
          <span className="info-icon"><Icon name="clock" /></span>
          <div><small>Horas trabalhadas hoje</small><strong>{fmtMin(todayMin)}{plan?.schedule ? <small className="of"> de {fmtMin(plan.schedule.expectedMin)}</small> : null}</strong></div>
        </div>
        <div className="info-card">
          <span className="info-icon"><Icon name="history" /></span>
          <div><small>Horário de hoje</small><strong>
            {plan?.absence ? plan.absence.label : plan?.schedule ? `${plan.schedule.start}–${plan.schedule.end}` : plan?.hasSchedule ? 'Folga' : plan ? 'Sem horário' : '—'}
          </strong></div>
        </div>
        <div className="info-card">
          <span className="info-icon"><Icon name="calendar" /></span>
          <div><small>Esta semana</small><strong>{weekMin === null ? '—' : fmtMin(weekMin)}</strong>
            {week?.bankMin != null && <small className={week.bankMin < 0 ? 'balance-neg' : week.bankMin > 0 ? 'balance-pos' : ''}>Banco de horas: {fmtBalance(week.bankMin)}</small>}
          </div>
        </div>
        <div className="info-card">
          <span className="info-icon"><Icon name="pin" /></span>
          <div>
            <small>{lastLocation ? 'Local' : workplaces?.restricted ? (workplaces.names.length > 1 ? 'Os seus locais' : 'O seu local') : 'Local'}</small>
            <strong>{lastLocation ?? (workplaces?.restricted ? workplaces.names.join(', ') : '—')}</strong>
            {lastLocation && workplaces?.restricted && workplaces.names.length > 1 && <small>Pode picar em: {workplaces.names.join(', ')}</small>}
          </div>
        </div>
        {vac && (
          <button type="button" className="info-card info-vac" onClick={onShowLeave} disabled={!onShowLeave}>
            <span className="info-icon"><Icon name="calendar" /></span>
            <div>
              <small>Férias {vac.b.year}</small>
              <strong className={vac.b.available < 0 ? 'balance-neg' : ''}>
                {vac.b.available} {Math.abs(vac.b.available) === 1 ? 'dia disponível' : 'dias disponíveis'}<small className="of"> de {vac.b.allowance}</small>
              </strong>
              <small>
                {vac.b.taken} gozados · {vac.b.booked} marcados{vac.b.pending ? ` · ${vac.b.pending} por aprovar` : ''}
                {vac.next && ` · ${vac.next.from <= key(new Date()) ? 'de férias até' : 'próximas:'} ${vac.next.from <= key(new Date()) ? dm(vac.next.to) : shortRange(vac.next.from, vac.next.to)}`}
              </small>
            </div>
            {onShowLeave && <Icon name="chevron" size={18} />}
          </button>
        )}
      </section>

      <section className="card ph-today">
        <h3>Picagens de hoje</h3>
        {punches.length === 0 ? <p className="muted">Ainda sem picagens hoje.</p> : (
          <ol className="timeline">
            {punches.map((p) => (
              <li key={p.id} className={`tl-${p.type}`}>
                <span className="time">{hhmm(p.at)}</span>
                <span>{p.label} <PunchMeta p={p} /></span>
              </li>
            ))}
          </ol>
        )}
      </section>
      </>}
    </div>
  );
}

const dm = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' }).replace('.', ''); };
const shortRange = (from: string, to: string) => (from === to ? dm(from) : `${dm(from)} a ${dm(to)}`);
