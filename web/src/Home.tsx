import { useState } from 'react';
import type { Employee } from './api';
import { EmployeesAdmin } from './EmployeesAdmin';
import { History } from './History';
import { LocationsAdmin } from './Locations';
import { Profile } from './Profile';
import { PunchHome } from './PunchHome';
import { Icon } from './Icons';
import { AdminDashboard } from './AdminDashboard';
import { SchedulesAdmin } from './Schedules';
import { LeavePage } from './Leave';

type Tab = 'inicio' | 'historico' | 'ferias' | 'funcionarios' | 'horarios' | 'locais' | 'perfil';
const TABS: { id: Tab; label: string; icon: Parameters<typeof Icon>[0]['name']; admin?: boolean; employee?: boolean }[] = [
  { id: 'inicio', label: 'Início', icon: 'home' },
  { id: 'historico', label: 'Histórico', icon: 'history' },
  { id: 'ferias', label: 'Férias', icon: 'calendar', employee: true },
  { id: 'funcionarios', label: 'Equipa', icon: 'users', admin: true },
  { id: 'horarios', label: 'Horários', icon: 'calendar', admin: true },
  { id: 'locais', label: 'Locais', icon: 'pin', admin: true },
  { id: 'perfil', label: 'Perfil', icon: 'user' },
];
const TITLES: Record<Tab, string> = {
  inicio: 'Registo de ponto', historico: 'Histórico', ferias: 'Férias e folgas', funcionarios: 'Funcionários', horarios: 'Horários da equipa', locais: 'Locais de trabalho', perfil: 'O meu perfil',
};

export function Home({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('inicio');
  const [historyFor, setHistoryFor] = useState<number | undefined>();
  const isAdmin = employee.role === 'admin';
  const tabs = TABS.filter((t) => (!t.admin || isAdmin) && (!t.employee || !isAdmin));
  const [horariosPart, setHorariosPart] = useState<'mapa' | 'pedidos' | 'config'>('mapa');
  const initials = employee.name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  const go = (t: Tab, who?: number) => { setHistoryFor(who); setTab(t); window.scrollTo({ top: 0 }); };

  return (
    <div className="shell">
      {/* Barra lateral (computador) */}
      <aside className="sidebar">
        <div className="side-brand"><div className="logo small">P</div><div><strong>Pickme</strong><small>Registo de ponto</small></div></div>
        <nav>
          {tabs.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => { if (t.id === 'horarios') setHorariosPart('mapa'); go(t.id); }}>
              <Icon name={t.icon} size={20} />{t.label}
            </button>
          ))}
        </nav>
        <div className="side-user">
          <div className="avatar">{initials}</div>
          <div><strong>{employee.name}</strong><small>{employee.role === 'admin' ? 'Administrador' : `Nº ${employee.employeeNumber}`}</small></div>
          <button className="icon-btn" title="Terminar sessão" onClick={onLogout}><Icon name="logout" size={20} /></button>
        </div>
      </aside>

      <div className="main">
        {/* Barra superior (telemóvel) */}
        <header className="appbar">
          <div className="logo small light">P</div>
          <strong>{tab === 'inicio' ? (isAdmin ? 'Painel' : 'Pickme') : TITLES[tab]}</strong>
          <button className="icon-btn light" title="Perfil" onClick={() => go('perfil')}><Icon name="user" /></button>
        </header>
        <header className={`deskbar${isAdmin && (tab === 'inicio' || tab === 'horarios') ? ' wide' : isAdmin && (tab === 'historico' || tab === 'funcionarios') ? ' medium' : ''}`}>
          <h1>{isAdmin && tab === 'inicio' ? 'Painel' : TITLES[tab]}</h1>
          {isAdmin && tab === 'inicio' && <p className="muted">Olá, {employee.name.split(' ')[0]}. Aqui tem o resumo de hoje.</p>}
        </header>

        <main className={`content${isAdmin && (tab === 'inicio' || tab === 'horarios') ? ' wide' : isAdmin && (tab === 'historico' || tab === 'funcionarios') ? ' medium' : ''}`}>
          {tab === 'inicio' && (isAdmin
            ? <AdminDashboard me={employee} onShowHistory={() => go('historico')} onOpenEmployee={(id) => go('historico', id)} onShowBackups={() => go('perfil')} onShowSchedules={() => { setHorariosPart('config'); go('horarios'); }} onShowLeave={() => { setHorariosPart('pedidos'); go('horarios'); }} />
            : <PunchHome employee={employee} onShowHistory={() => go('historico')} onShowLeave={() => go('ferias')} />)}
          {tab === 'historico' && <History key={historyFor ?? 'x'} me={employee} initialEmployeeId={historyFor} />}
          {tab === 'funcionarios' && <EmployeesAdmin me={employee} onOpenEmployee={(id) => go('historico', id)} />}
          {tab === 'horarios' && <SchedulesAdmin key={horariosPart} initialPart={horariosPart} onOpenEmployee={(id) => go('historico', id)} />}
          {tab === 'ferias' && <LeavePage />}
          {tab === 'locais' && <LocationsAdmin />}
          {tab === 'perfil' && <Profile employee={employee} onLogout={onLogout} />}
        </main>
      </div>

      {/* Navegação inferior (telemóvel) */}
      <nav className="bottomnav">
        {tabs.filter((t) => !(isAdmin && t.id === 'perfil')).map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
            <Icon name={t.icon} size={22} /><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
