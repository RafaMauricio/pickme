import { useEffect, useState, type FormEvent } from 'react';
import { employeesApi, type Employee } from './api';

type Credentials = { name: string; login: string; password: string };

export function EmployeesAdmin({ me }: { me: Employee }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState('');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [filter, setFilter] = useState('');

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
      setNumber(''); setName(''); setEmail(''); setIsAdmin(false);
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
  const visible = employees.filter((e) =>
    !q || e.name.toLowerCase().includes(q) || e.employeeNumber.toLowerCase().includes(q) || (e.email ?? '').toLowerCase().includes(q));

  return (
    <>
      <section className="card">
        <h3>Adicionar funcionário</h3>
        <form className="grid-form" onSubmit={add}>
          <label>Nº de funcionário<input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Ex.: 1002" required /></label>
          <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome completo" required /></label>
          <label className="span-2">Email (opcional)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@empresa.pt" /></label>
          <label className="checkbox span-2"><input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} /> Administrador (pode gerir funcionários e locais)</label>
          <button className="span-2" disabled={saving}>{saving ? 'A criar…' : 'Criar funcionário'}</button>
        </form>
        <p className="muted small">É gerada uma palavra-passe temporária. O funcionário tem de a mudar no primeiro acesso.</p>
      </section>

      {credentials && <CredentialsBox c={credentials} onClose={() => setCredentials(null)} />}
      {error && <p className="error" role="alert">{error}</p>}

      <section className="card">
        <div className="row-between">
          <h3>Funcionários <span className="badge">{employees.filter((e) => e.active).length} ativos</span></h3>
          <input className="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Procurar…" />
        </div>
        <ul className="list">
          {visible.map((e) => (
            <li key={e.id} className={e.active ? '' : 'inactive'}>
              <div className="emp">
                <strong>{e.name}</strong>
                {e.role === 'admin' && <span className="badge">Admin</span>}
                {!e.active && <span className="badge grey">Desativado</span>}
                <div className="muted small">
                  Nº {e.employeeNumber}{e.email ? ` · ${e.email}` : ''} · {e.scheduleName ?? 'sem horário'}{e.locationNames?.length ? ` · ${e.locationNames.join(', ')}` : ''} · {e.lastLoginAt ? `último acesso ${new Date(e.lastLoginAt + 'Z').toLocaleDateString('pt-PT')}` : 'nunca entrou'}
                </div>
              </div>
              <div className="emp-actions">
                <button type="button" className="link" onClick={() => resetPassword(e)}>Nova palavra-passe</button>
                {e.id !== me.id && <>
                  <button type="button" className="link" onClick={() => toggleAdmin(e)}>{e.role === 'admin' ? 'Tirar admin' : 'Tornar admin'}</button>
                  <button type="button" className={e.active ? 'link danger-text' : 'link'} onClick={() => toggleActive(e)}>{e.active ? 'Desativar' : 'Reativar'}</button>
                </>}
              </div>
            </li>
          ))}
          {visible.length === 0 && <li className="muted">Nenhum funcionário encontrado.</li>}
        </ul>
      </section>
    </>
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
