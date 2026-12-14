import { useState } from 'react';
import type { Employee } from './api';
import { EmployeesAdmin } from './EmployeesAdmin';
import { History } from './History';
import { LocationsAdmin } from './Locations';
import { Profile } from './Profile';
import { PunchHome } from './PunchHome';
import { Icon } from './Icons';

type Tab = 'inicio' | 'historico' | 'funcionarios' | 'locais' | 'perfil';
const TABS: { id: Tab; label: string; icon: Parameters<typeof Icon>[0]['name']; admin?: boolean }[] = [
  { id: 'inicio', label: 'Início', icon: 'home' },
  { id: 'historico', label: 'Histórico', icon: 'history' },
  { id: 'funcionarios', label: 'Equipa', icon: 'users', admin: true },
  { id: 'locais', label: 'Locais', icon: 'pin', admin: true },
  { id: 'perfil', label: 'Perfil', icon: 'user' },
];
const TITLES: Record<Tab, string> = {
  inicio: 'Registo de ponto', historico: 'Histórico', funcionarios: 'Funcionários', locais: 'Locais de trabalho', perfil: 'O meu perfil',
};

export function Home({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('inicio');
  const tabs = TABS.filter((t) => !t.admin || employee.role === 'admin');
  const initials = employee.name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  const go = (t: Tab) => { setTab(t); window.scrollTo({ top: 0 }); };

  return (
    <div className="shell">
      {/* Barra lateral (computador) */}
      <aside className="sidebar">
        <div className="side-brand"><div className="logo small">P</div><div><strong>Pickme</strong><small>Registo de ponto</small></div></div>
        <nav>
          {tabs.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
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
          <strong>{tab === 'inicio' ? 'Pickme' : TITLES[tab]}</strong>
          <button className="icon-btn light" title="Perfil" onClick={() => go('perfil')}><Icon name="user" /></button>
        </header>
        <header className="deskbar"><h1>{TITLES[tab]}</h1></header>

        <main className="content">
          {tab === 'inicio' && <PunchHome employee={employee} onShowHistory={() => go('historico')} />}
          {tab === 'historico' && <History me={employee} />}
          {tab === 'funcionarios' && <EmployeesAdmin me={employee} />}
          {tab === 'locais' && <LocationsAdmin />}
          {tab === 'perfil' && <Profile employee={employee} onLogout={onLogout} />}
        </main>
      </div>

      {/* Navegação inferior (telemóvel) */}
      <nav className="bottomnav">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => go(t.id)}>
            <Icon name={t.icon} size={22} /><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
