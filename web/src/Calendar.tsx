import type { DayHours, PlanDay, PlanKind } from './api';

const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const SHORT: Partial<Record<PlanKind, string>> = {
  folga: 'Folga', ferias: 'Férias', feriado: 'Feriado', baixa: 'Baixa', falta_justificada: 'Justif.', falta_injustificada: 'Falta', outro: 'Ausência',
};
const LEGEND: { kind: PlanKind | 'falta'; text: string }[] = [
  { kind: 'trabalho', text: 'Trabalho' }, { kind: 'folga', text: 'Folga' }, { kind: 'ferias', text: 'Férias' },
  { kind: 'feriado', text: 'Feriado' }, { kind: 'baixa', text: 'Baixa' }, { kind: 'falta_justificada', text: 'Falta justificada' }, { kind: 'falta_injustificada', text: 'Falta injustificada' },
  { kind: 'outro', text: 'Outra ausência' }, { kind: 'falta', text: 'Falta' },
];
const short = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? String(r).padStart(2, '0') : ''}` : `${r}m`; };
const parse = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

// Calendário do período: cor por tipo de dia (trabalho, folga, férias…), horas feitas, faltas e atrasos
export function PlanCalendar({ plan, days, onPick }: { plan: PlanDay[]; days: DayHours[]; onPick: (date: string) => void }) {
  if (!plan.length) return null;
  const byDate = new Map(days.map((d) => [d.date, d]));
  const today = new Date().toLocaleDateString('sv-SE');
  const lead = (parse(plan[0].date).getDay() + 6) % 7; // células vazias antes do 1.º dia (semana começa à segunda)
  const present = new Set<string>(plan.map((p) => p.kind));
  if (days.some((d) => d.absent)) present.add('falta');

  return (
    <div className="cal">
      <div className="cal-grid">
        {WEEKDAYS.map((w) => <span key={w} className="cal-wd">{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
        {plan.map((p) => {
          const d = byDate.get(p.date);
          const past = p.date < today;
          const text = d?.punches.length ? short(d.workedMin) : d?.absent ? 'Falta' : SHORT[p.kind] ?? '';
          const title = [
            parse(p.date).toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' }),
            p.kind === 'trabalho' ? `Horário ${p.label}` : p.label, p.note && p.note !== p.label ? p.note : '',
            d?.punches.length ? `Trabalhou ${short(d.workedMin)}` : '', d?.lateMin ? `Atraso ${d.lateMin} min` : '',
            d?.absent ? 'Falta (sem picagens)' : '',
          ].filter(Boolean).join(' · ');
          return (
            <button type="button" key={p.date} title={title} aria-label={title}
              className={`cal-day k-${p.kind}${d?.absent ? ' falta' : ''}${p.date === today ? ' today' : ''}${past ? ' past' : ''}`}
              onClick={() => onPick(p.date)}>
              <span className="cal-n">{parse(p.date).getDate()}</span>
              <span className="cal-t">{text}</span>
              {d?.lateMin ? <i className="cal-late" /> : null}
            </button>
          );
        })}
      </div>
      <div className="cal-legend">
        {LEGEND.filter((l) => present.has(l.kind)).map((l) => (
          <span key={l.kind}><i className={`sw k-${l.kind}${l.kind === 'falta' ? ' falta' : ''}`} />{l.text}</span>
        ))}
        {days.some((d) => d.lateMin) && <span><i className="sw-late" />Atraso</span>}
      </div>
    </div>
  );
}
