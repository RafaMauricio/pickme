import { useEffect, useState, type FormEvent } from 'react';
import { api, tokenStore, type Employee } from './api';

export default function App() {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [checking, setChecking] = useState(!!tokenStore.get());

  useEffect(() => {
    if (!tokenStore.get()) return;
    api.me()
      .then((r) => setEmployee(r.employee))
      .catch(() => tokenStore.clear())
      .finally(() => setChecking(false));
  }, []);

  const logout = () => {
    tokenStore.clear();
    setEmployee(null);
  };

  if (checking) return <div className="screen"><p className="muted">A carregar…</p></div>;
  if (!employee) return <Login onLogin={setEmployee} />;
  if (employee.mustChangePassword)
    return <ChangePassword onDone={() => setEmployee({ ...employee, mustChangePassword: false })} onCancel={logout} />;
  return <Home employee={employee} onLogout={logout} />;
}

function Brand() {
  return (
    <div className="brand">
      <div className="logo">P</div>
      <h1>Pickme</h1>
      <p className="muted">Registo de ponto</p>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (e: Employee) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token, employee } = await api.login(identifier, password);
      tokenStore.set(token);
      onLogin(employee);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="screen">
      <form className="card" onSubmit={submit}>
        <Brand />
        <label>
          Nº de funcionário ou email
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label>
          Palavra-passe
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={loading}>{loading ? 'A entrar…' : 'Entrar'}</button>
      </form>
    </div>
  );
}

function ChangePassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setError('As palavras-passe não coincidem');
    setError('');
    setLoading(true);
    try {
      await api.changePassword(current, next);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="screen">
      <form className="card" onSubmit={submit}>
        <Brand />
        <p>É o seu primeiro acesso. Defina uma nova palavra-passe.</p>
        <label>Palavra-passe atual<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></label>
        <label>Nova palavra-passe<input type="password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} autoComplete="new-password" required /></label>
        <label>Confirmar<input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} minLength={8} autoComplete="new-password" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={loading}>{loading ? 'A guardar…' : 'Guardar'}</button>
        <button type="button" className="link" onClick={onCancel}>Sair</button>
      </form>
    </div>
  );
}

function Home({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  return (
    <div className="screen">
      <div className="card">
        <Brand />
        <p>Olá, <strong>{employee.name}</strong></p>
        <p className="muted">Nº {employee.employeeNumber}{employee.role === 'admin' ? ' · Administrador' : ''}</p>
        <p className="muted">(A picagem de ponto vem a seguir.)</p>
        <button type="button" className="link" onClick={onLogout}>Terminar sessão</button>
      </div>
    </div>
  );
}
