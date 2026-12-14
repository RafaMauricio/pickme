import { useEffect, useState } from 'react';
import { dashboardApi, type Dashboard, type Employee } from './api';
import { fmtMin } from './History';
import { Icon } from './Icons';
import { PunchHome } from './PunchHome';
import { WeekChart } from './WeekChart';

const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—');
const shortDate = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric', month: 'short' }); };
const STATUS = {
  servico: { text: 'Em serviço', cls: 'on' },
  pausa: { text: 'Em pausa', cls: 'pause' },
  terminado: { text: 'Terminado', cls: 'done' },
  incompleto: { text: 'Incompleto', cls: 'warn' },
} as const;
const PAGE = 8;

export function AdminDashboard({ me, onOpenEmployee, onShowHistory, onShowBackups, onShowSchedules, onShowLeave }: {
  me: Employee; onOpenEmployee: (id: number) => void; onShowHistory: () => void; onShowBackups: () => void; onShowSchedules: () => void; onShowLeave: () => void;
}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);

  const load = () => dashboardApi.get().then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const id = setInterval(load, 60_000); // atualiza a cada minuto
    return () => clearInterval(id);
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">A carregar painel…</p>;

  const k = data.kpis;
  const a = data.alerts;
  const pct = k.activeEmployees ? Math.round((k.punchedToday / k.activeEmployees) * 100) : 0;
  const pages = Math.max(1, Math.ceil(data.todayRows.length / PAGE));
  const rows = data.todayRows.slice(page * PAGE, page * PAGE + PAGE);
  const backupAlert = a.backup.stale || a.backup.remoteFailed;
  const alertCount = [a.incidents, a.longShifts, a.notPunched, a.late, a.absentDays, a.away, a.noSchedule]
    .filter((l) => l.length).length + (backupAlert ? 1 : 0) + (a.pendingLeave ? 1 : 0);
  const punchedSub = data.holiday
    ? `Feriado: ${data.holiday}`
    : k.expectedToday
      ? `de ${k.expectedToday} com horário hoje · ${k.workingNow} em serviço${k.onBreakNow ? `, ${k.onBreakNow} em pausa` : ''}`
      : `${pct}% da equipa · ${k.workingNow} em serviço${k.onBreakNow ? `, ${k.onBreakNow} em pausa` : ''}`;

  return (
    <div className="dash">
      <section className="kpis">
        <Kpi icon="users" tone="blue" label="Funcionários ativos" value={String(k.activeEmployees)}
          sub={k.totalEmployees > k.activeEmployees ? `de ${k.totalEmployees} registados` : 'toda a equipa'} />
        <Kpi icon="check" tone="green" label="Picaram hoje" value={String(k.punchedToday)}
          sub={punchedSub} />
        <Kpi icon="clock" tone="amber" label="Horas hoje" value={fmtMin(k.hoursTodayMin)} sub={`Esta semana: ${fmtMin(k.hoursWeekMin)}`} />
        <Kpi icon="alert" tone={k.incidents || k.absentDays ? 'red' : 'grey'} label="Incidências" value={String(k.incidents + k.absentDays)}
          sub={k.incidents || k.absentDays
            ? [k.incidents && `${k.incidents} sem saída`, k.absentDays && `${k.absentDays} ${k.absentDays === 1 ? 'falta' : 'faltas'}`].filter(Boolean).join(' · ') + ' (14 dias)'
            : 'nada por corrigir'} />
      </section>

      <section className="dash-row">
        <div className="dash-punch"><PunchHome employee={me} onShowHistory={onShowHistory} compact /></div>

        <div className="card dash-chart">
          <div className="row-between">
            <h3>Horas da equipa · últimos 7 dias</h3>
            <button className="link small-link" onClick={onShowHistory}>Ver relatório</button>
          </div>
          <WeekChart days={data.week} average={data.weekAverageMin} today={data.today} />
        </div>

        <div className="card dash-alerts">
          <div className="row-between"><h3>Alertas</h3>{alertCount > 0 && <span className="badge red-badge">{alertCount}</span>}</div>
          {alertCount === 0 && <p className="muted"><Icon name="check" size={18} /> Sem alertas.</p>}
          {backupAlert && (
            <div className="alert-item">
              <span className="kpi-icon red sm"><Icon name="shield" size={18} /></span>
              <div>
                <strong>{a.backup.remoteFailed ? 'Falhou a cópia externa' : 'Sem cópia de segurança recente'}</strong>
                <button className="alert-link" onClick={onShowBackups}>Ver cópias de segurança</button>
              </div>
            </div>
          )}
          {a.pendingLeave > 0 && (
            <div className="alert-item">
              <span className="kpi-icon blue sm"><Icon name="calendar" size={18} /></span>
              <div>
                <strong>{a.pendingLeave} {a.pendingLeave === 1 ? 'pedido' : 'pedidos'} de férias por aprovar</strong>
                <button className="alert-link" onClick={onShowLeave}>Ver pedidos</button>
              </div>
            </div>
          )}
          {a.incidents.length > 0 && (
            <Alert tone="red" icon="alert" title={`${a.incidents.length} ${a.incidents.length === 1 ? 'dia' : 'dias'} sem saída`}
              items={a.incidents.slice(0, 3).map((i) => ({ id: i.employee.id, text: `${i.employee.name} · ${shortDate(i.date)}` }))}
              onPick={onOpenEmployee} />
          )}
          {a.longShifts.length > 0 && (
            <Alert tone="amber" icon="clock" title={`${a.longShifts.length} com mais de 10h hoje`}
              items={a.longShifts.slice(0, 3).map((l) => ({ id: l.employee.id, text: `${l.employee.name} · ${fmtMin(l.workedMin)}` }))}
              onPick={onOpenEmployee} />
          )}
          {a.notPunched.length > 0 && (
            <Alert tone="blue" icon="user" title={`${a.notPunched.length} ainda sem entrada`}
              items={a.notPunched.slice(0, 3).map((e) => ({ id: e.id, text: `${e.name} · entrada às ${e.start}` }))} more={a.notPunched.length - 3}
              onPick={onOpenEmployee} />
          )}
          {a.late.length > 0 && (
            <Alert tone="amber" icon="clock" title={`${a.late.length} ${a.late.length === 1 ? 'atraso' : 'atrasos'} hoje`}
              items={a.late.slice(0, 3).map((l) => ({ id: l.employee.id, text: `${l.employee.name} · ${hhmm(l.firstIn)} (+${fmtMin(l.lateMin)})` }))}
              more={a.late.length - 3} onPick={onOpenEmployee} />
          )}
          {a.absentDays.length > 0 && (
            <Alert tone="red" icon="calendar" title={`${a.absentDays.length} ${a.absentDays.length === 1 ? 'falta' : 'faltas'} sem justificação`}
              items={a.absentDays.slice(0, 3).map((f) => ({ id: f.employee.id, text: `${f.employee.name} · ${shortDate(f.date)}` }))}
              more={a.absentDays.length - 3} onPick={onOpenEmployee} />
          )}
          {a.away.length > 0 && (
            <Alert tone="grey" icon="calendar" title={`${a.away.length} ${a.away.length === 1 ? 'ausente' : 'ausentes'} hoje`}
              items={a.away.slice(0, 3).map((w) => ({ id: w.employee.id, text: `${w.employee.name} · ${w.label}` }))}
              more={a.away.length - 3} onPick={onOpenEmployee} />
          )}
          {a.noSchedule.length > 0 && (
            <div className="alert-item">
              <span className="kpi-icon grey sm"><Icon name="clock" size={18} /></span>
              <div>
                <strong>{a.noSchedule.length} sem horário atribuído</strong>
                <span className="muted small">Sem horário não há atrasos nem faltas.</span>
                <button className="alert-link" onClick={onShowSchedules}>Configurar horários</button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="row-between">
          <h3>Picagens de hoje</h3>
          <span className="muted small">Atualizado às {new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        {data.todayRows.length === 0 ? <p className="muted">Ninguém picou ainda hoje.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Funcionário</th><th>Local</th><th>Entrada</th><th>Saída</th><th>Pausas</th><th>Horas</th><th>Estado</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employee.id} onClick={() => onOpenEmployee(r.employee.id)} title="Ver histórico">
                    <td>
                      <div className="who">
                        <span className="avatar sm">{r.employee.name.split(' ').slice(0, 2).map((w) => w[0]).join('')}</span>
                        <div><strong>{r.employee.name}</strong><div className="muted small">Nº {r.employee.employeeNumber}</div></div>
                      </div>
                    </td>
                    <td>{r.location ?? '—'}</td>
                    <td><span className="dot-time"><i className="g" />{hhmm(r.firstIn)}</span>
                      {r.lateMin > 0 && <div className="late-text small" title={`Entrada prevista às ${r.schedule?.start}`}>+{fmtMin(r.lateMin)}</div>}</td>
                    <td>{r.lastOut ? <span className="dot-time"><i className="r" />{hhmm(r.lastOut)}</span> : '—'}</td>
                    <td>{r.breakMin ? fmtMin(r.breakMin) : '—'}</td>
                    <td><strong>{fmtMin(r.workedMin)}</strong></td>
                    <td><span className={`state-chip ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {/* No telemóvel: lista de cartões em vez da tabela */}
        <ul className="today-cards">
          {rows.map((r) => (
            <li key={r.employee.id} onClick={() => onOpenEmployee(r.employee.id)}>
              <div className="who">
                <span className="avatar sm">{r.employee.name.split(' ').slice(0, 2).map((w) => w[0]).join('')}</span>
                <div><strong>{r.employee.name}</strong>
                  <div className="muted small">{hhmm(r.firstIn)} → {r.lastOut ? hhmm(r.lastOut) : '…'}{r.breakMin ? ` · pausa ${fmtMin(r.breakMin)}` : ''}
                    {r.lateMin > 0 && <span className="late-text"> · +{fmtMin(r.lateMin)}</span>}</div>
                </div>
              </div>
              <div className="tc-right">
                <strong>{fmtMin(r.workedMin)}</strong>
                <span className={`state-chip ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span>
              </div>
            </li>
          ))}
        </ul>
        {pages > 1 && (
          <div className="pager">
            <span className="muted small">{page * PAGE + 1}–{Math.min((page + 1) * PAGE, data.todayRows.length)} de {data.todayRows.length}</span>
            <div>
              {Array.from({ length: pages }, (_, i) => (
                <button key={i} className={i === page ? 'pg active' : 'pg'} onClick={() => setPage(i)}>{i + 1}</button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Kpi({ icon, tone, label, value, sub }: {
  icon: Parameters<typeof Icon>[0]['name']; tone: string; label: string; value: string; sub: string;
}) {
  return (
    <div className="kpi">
      <span className={`kpi-icon ${tone}`}><Icon name={icon} /></span>
      <div><small>{label}</small><strong>{value}</strong><span className="muted small">{sub}</span></div>
    </div>
  );
}

function Alert({ tone, icon, title, items, more = 0, onPick }: {
  tone: string; icon: Parameters<typeof Icon>[0]['name']; title: string;
  items: { id: number; text: string }[]; more?: number; onPick: (id: number) => void;
}) {
  return (
    <div className="alert-item">
      <span className={`kpi-icon ${tone} sm`}><Icon name={icon} size={18} /></span>
      <div>
        <strong>{title}</strong>
        {items.map((i, n) => (
          <button key={`${i.id}-${n}`} className="alert-link" onClick={() => onPick(i.id)}>{i.text}</button>
        ))}
        {more > 0 && <span className="muted small">e mais {more}</span>}
      </div>
    </div>
  );
}
