import { useState, type FormEvent } from 'react';
import { api, type Employee } from './api';
import { Icon } from './Icons';
import { Backups } from './Backups';
import { Notifications } from './Notifications';

export function Profile({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const initials = employee.name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) return setMsg({ kind: 'error', text: 'As palavras-passe não coincidem' });
    setSaving(true);
    setMsg(null);
    try {
      await api.changePassword(current, next);
      setCurrent(''); setNext(''); setConfirm('');
      setMsg({ kind: 'ok', text: 'Palavra-passe alterada' });
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="card profile">
        <div className="avatar big">{initials}</div>
        <div>
          <h3>{employee.name}</h3>
          <p className="muted">Nº {employee.employeeNumber}{employee.email ? ` · ${employee.email}` : ''}</p>
          {employee.role === 'admin' && <span className="badge">Administrador</span>}
        </div>
      </section>

      <Notifications employee={employee} />

      <form className="card" onSubmit={submit}>
        <h3><Icon name="key" size={20} /> Alterar palavra-passe</h3>
        <label>Palavra-passe atual<input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></label>
        <label>Nova palavra-passe<input type="password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} autoComplete="new-password" required /></label>
        <label>Confirmar<input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} minLength={8} autoComplete="new-password" required /></label>
        {msg && <p className={msg.kind === 'ok' ? 'success' : 'error'}>{msg.text}</p>}
        <button disabled={saving}>{saving ? 'A guardar…' : 'Guardar'}</button>
      </form>

      {employee.role === 'admin' && <Backups />}

      <button className="logout-btn" onClick={onLogout}><Icon name="logout" size={20} /> Terminar sessão</button>
    </>
  );
}
