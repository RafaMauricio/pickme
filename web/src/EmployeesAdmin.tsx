import { useEffect, useRef, useState, type FormEvent } from 'react';
import { employeesApi, type Employee } from './api';

type Credentials = { name: string; login: string; password: string };

export function EmployeesAdmin({ me, onOpenEmployee }: { me: Employee; onOpenEmployee?: (id: number) => void }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState('');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState<'ativos' | 'inativos' | 'todos'>('ativos');
  const [showForm, setShowForm] = useState(false);

  // formulário
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = () => employeesApi.list().then((r) => setEmployees(r.employees));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const r = await employeesApi.create({ employeeNumber: number, name, email: email || undefined, role: isAdmin ? 'admin' : 'employee' });
      setCredentials({ name: r.employee.name, login: r.employee.employeeNumber, password: r.temporaryPassword });
      setNumber(''); setName(''); setEmail(''); setIsAdmin(false); setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function run(action: () => Promise<unknown>) {
    setError('');
    try { await action(); await load(); } catch (err) { setError((err as Error).message); }
  }

  const resetPassword = (e: Employee) => run(async () => {
    if (!confirm(`Gerar nova palavra-passe temporária para ${e.name}?`)) return;
    const r = await employeesApi.resetPassword(e.id);
    setCredentials({ name: e.name, login: e.employeeNumber, password: r.temporaryPassword });
  });
  const toggleActive = (e: Employee) => run(async () => {
    if (e.active && !confirm(`Desativar ${e.name}? Deixa de conseguir entrar e picar o ponto.`)) return;
    await employeesApi.update(e.id, { active: !e.active });
  });
  const toggleAdmin = (e: Employee) =>
    run(() => employeesApi.update(e.id, { role: e.role === 'admin' ? 'employee' : 'admin' }));

  const q = filter.trim().toLowerCase();
  const counts = { ativos: employees.filter((e) => e.active).length, inativos: employees.filter((e) => !e.active).length, todos: employees.length };
  const visible = employees
    .filter((e) => status === 'todos' || (status === 'ativos' ? e.active : !e.active))
    .filter((e) => !q || e.name.toLowerCase().includes(q) || e.employeeNumber.toLowerCase().includes(q) || (e.email ?? '').toLowerCase().includes(q))
    .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin') || a.name.localeCompare(b.name, 'pt'));

  const actions = (e: Employee) => (
    <RowMenu items={[
      ...(onOpenEmployee ? [{ label: 'Ver histórico', onClick: () => onOpenEmployee(e.id) }] : []),
      { label: 'Nova palavra-passe', onClick: () => resetPassword(e) },
      ...(e.id !== me.id ? [
        { label: e.role === 'admin' ? 'Tirar admin' : 'Tornar admin', onClick: () => toggleAdmin(e) },
        { label: e.active ? 'Desativar' : 'Reativar', onClick: () => toggleActive(e), danger: e.active },
      ] : []),
    ]} />
  );

  return (
    <>
      {credentials && <CredentialsBox c={credentials} onClose={() => setCredentials(null)} />}
      {error && <p className="error" role="alert">{error}</p>}

      {showForm && (
        <section className="card">
          <div className="row-between">
            <h3>Novo funcionário</h3>
            <button type="button" className="link" onClick={() => setShowForm(false)}>Fechar</button>
          </div>
          <form className="grid-form emp-form" onSubmit={add}>
            <label>Nº de funcionário<input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Ex.: 1002" required autoFocus /></label>
            <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo" required /></label>
            <label className="span-2">Email (opcional)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@empresa.pt" /></label>
            <label className="checkbox span-2"><input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} /><span>Administrador <span className="muted">(pode gerir funcionários, horários e locais)</span></span></label>
            <button className="span-2" disabled={saving}>{saving ? 'A criar…' : 'Criar funcionário'}</button>
          </form>
          <p className="muted small">É gerada uma palavra-passe temporária. O funcionário tem de a mudar no primeiro acesso. O horário e os locais definem-se em Horários e Locais.</p>
        </section>
      )}

      <section className="card emp-card">
        <div className="emp-head">
          <div className="segmented">
            <button className={status === 'ativos' ? 'active' : ''} onClick={() => setStatus('ativos')}>Ativos <b>{counts.ativos}</b></button>
            <button className={status === 'inativos' ? 'active' : ''} onClick={() => setStatus('inativos')}>Desativados <b>{counts.inativos}</b></button>
            <button className={status === 'todos' ? 'active' : ''} onClick={() => setStatus('todos')}>Todos</button>
          </div>
          <input className="search" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Procurar…" aria-label="Procurar" />
          {!showForm && <button type="button" className="emp-new" onClick={() => setShowForm(true)}>+ Novo<span className="hide-sm"> funcionário</span></button>}
        </div>

        <div className="table-wrap emp-table">
          <table className="table">
            <thead><tr><th>Funcionário</th><th>Horário</th><th>Locais</th><th>Último acesso</th><th aria-label="Ações" /></tr></thead>
            <tbody>
              {visible.map((e) => (
                <tr key={e.id} className={e.active ? '' : 'idle'}>
                  <td><Who e={e} /></td>
                  <td>{e.scheduleName ?? <span className="muted">sem horário</span>}</td>
                  <td>{e.locationNames?.length ? e.locationNames.join(', ') : <span className="muted">todos</span>}</td>
                  <td>{lastLogin(e)}</td>
                  <td className="act">{actions(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul className="emp-cards">
          {visible.map((e) => (
            <li key={e.id} className={e.active ? '' : 'idle'}>
              <div className="tc-top"><Who e={e} />{actions(e)}</div>
              <div className="emp-meta">
                <span>{e.scheduleName ?? 'Sem horário'}</span>
                <span>{e.locationNames?.length ? e.locationNames.join(', ') : 'Todos os locais'}</span>
                <span>{e.lastLoginAt ? `Último acesso ${new Date(e.lastLoginAt + 'Z').toLocaleDateString('pt-PT')}` : 'Nunca entrou'}</span>
              </div>
            </li>
          ))}
        </ul>
        {visible.length === 0 && <p className="muted">{q ? 'Nenhum funcionário encontrado.' : status === 'inativos' ? 'Não há funcionários desativados.' : 'Ainda não há funcionários.'}</p>}
      </section>
    </>
  );
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function lastLogin(e: Employee) {
  if (!e.lastLoginAt) return <span className="muted">nunca entrou</span>;
  return new Date(e.lastLoginAt + 'Z').toLocaleDateString('pt-PT');
}

function Who({ e }: { e: Employee }) {
  return (
    <div className="who">
      <span className="avatar sm">{initials(e.name)}</span>
      <div>
        <strong>{e.name}</strong>
        {e.role === 'admin' && <span className="badge">Admin</span>}
        {!e.active && <span className="badge grey">Desativado</span>}
        <div className="muted small">Nº {e.employeeNumber}{e.email ? ` · ${e.email}` : ''}</div>
      </div>
    </div>
  );
}

type MenuItem = { label: string; onClick: () => void; danger?: boolean };
function RowMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (ev: MouseEvent) => { if (!ref.current?.contains(ev.target as Node)) setOpen(false); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="row-menu" ref={ref}>
      <button type="button" className="secondary icon" aria-label="Ações" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div className="row-menu-list" role="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={it.danger ? 'danger-text' : ''} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function CredentialsBox({ c, onClose }: { c: Credentials; onClose: () => void }) {
  const text = `Pickme — acesso de ${c.name}\nEndereço: ${location.origin}\nUtilizador: ${c.login}\nPalavra-passe temporária: ${c.password}`;
  const [copied, setCopied] = useState(false);
  return (
    <section className="card credentials" role="status">
      <h3>Dados de acesso de {c.name}</h3>
      <p>Utilizador: <code>{c.login}</code><br />Palavra-passe temporária: <code>{c.password}</code></p>
      <p className="muted small">Copie agora e envie ao funcionário: esta palavra-passe não volta a ser mostrada.</p>
      <div className="actions">
        <button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? 'Copiado ✓' : 'Copiar dados'}</button>
        <button type="button" className="secondary" onClick={onClose}>Fechar</button>
      </div>
    </section>
  );
}
