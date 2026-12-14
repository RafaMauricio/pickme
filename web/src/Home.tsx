import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmployeesAdmin } from './EmployeesAdmin';
import { History } from './History';
import { getPosition, PUNCH_BUTTONS, punchesApi, type Employee, type Punch, type PunchType, type WorkLocation } from './api';

const STATE_TEXT: Record<string, string> = {
  none: 'Ainda não registou entrada',
  out: 'Fora de serviço',
  in: 'Em serviço',
  break_end: 'Em serviço',
  break_start: 'Em pausa',
};
const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

export function Home({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  const [state, setState] = useState<string>('none');
  const [allowed, setAllowed] = useState<PunchType[]>([]);
  const [punches, setPunches] = useState<Punch[]>([]);
  const [tab, setTab] = useState<'picagem' | 'historico' | 'funcionarios' | 'locais'>('picagem');
  const [busy, setBusy] = useState<PunchType | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await punchesApi.today();
    setState(r.state);
    setAllowed(r.allowed);
    setPunches(r.punches);
  }, []);

  useEffect(() => {
    load().catch((e) => setMessage({ kind: 'error', text: e.message }));
  }, [load]);

  async function punch(type: PunchType) {
    setBusy(type);
    setMessage(null);
    try {
      const pos = await getPosition();
      const { punch } = await punchesApi.punch(type, pos);
      setMessage({ kind: 'ok', text: `${punch.label} ${punch.type.startsWith('break') ? 'registado' : 'registada'} às ${time(punch.at)} em ${punch.locationName}` });
      await load();
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar-brand"><div className="logo small">P</div><strong>Pickme</strong></div>
        <div className="topbar-user">
          <span>{employee.name} · Nº {employee.employeeNumber}</span>
          <button type="button" className="link" onClick={onLogout}>Sair</button>
        </div>
      </header>

      <nav className="tabs">
        {(employee.role === 'admin'
          ? (['picagem', 'historico', 'funcionarios', 'locais'] as const)
          : (['picagem', 'historico'] as const)
        ).map((t) => (
          <button key={t} className={tab === t ? 'tab active' : 'tab'} onClick={() => setTab(t)}>
            {{ picagem: 'Picagem', historico: 'Histórico', funcionarios: 'Funcionários', locais: 'Locais' }[t]}
          </button>
        ))}
      </nav>

      <main className="content">
        {tab === 'funcionarios' && <EmployeesAdmin me={employee} />}
        {tab === 'locais' && <LocationsAdmin />}
        {tab === 'historico' && <History me={employee} />}
        {tab === 'picagem' && <>
        <section className="card">
          <p className="muted">{new Date().toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h2 className={`state state-${state}`}>{STATE_TEXT[state]}</h2>
          <div className="actions">
            {allowed.map((t) => (
              <button key={t} className={t === 'out' ? 'danger' : t.startsWith('break') ? 'secondary' : ''}
                disabled={!!busy} onClick={() => punch(t)}>
                {busy === t ? 'A obter localização…' : PUNCH_BUTTONS[t]}
              </button>
            ))}
          </div>
          {message && <p className={message.kind === 'error' ? 'error' : 'success'} role="status">{message.text}</p>}
          <p className="muted small">📍 A picagem só é aceite dentro de um local de trabalho.</p>
        </section>

        <section className="card">
          <h3>Registos de hoje</h3>
          {punches.length === 0 ? <p className="muted">Sem registos.</p> : (
            <ul className="list">
              {punches.map((p) => (
                <li key={p.id}>
                  <span className="time">{time(p.at)}</span>
                  <span>{p.label}</span>
                  <span className="muted small">{p.locationName} · {p.distanceM} m · {p.source === 'mobile' ? 'telemóvel' : 'web'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        </>}
      </main>
    </div>
  );
}

function LocationsAdmin() {
  const [locations, setLocations] = useState<WorkLocation[]>([]);
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState('150');
  const [error, setError] = useState('');

  const load = () => punchesApi.locations().then((r) => setLocations(r.locations));
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);

  async function useHere() {
    setError('');
    try {
      const p = await getPosition();
      setLat(p.latitude.toFixed(6));
      setLng(p.longitude.toFixed(6));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await punchesApi.createLocation({
        name, latitude: Number(lat.replace(',', '.')), longitude: Number(lng.replace(',', '.')), radiusM: Number(radius),
      });
      setName(''); setLat(''); setLng(''); setRadius('150');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(l: WorkLocation) {
    if (!confirm(`Remover "${l.name}"?`)) return;
    await punchesApi.deleteLocation(l.id);
    await load();
  }

  return (
    <section className="card">
      <h3>Locais de trabalho <span className="badge">Admin</span></h3>
      <ul className="list">
        {locations.map((l) => (
          <li key={l.id}>
            <span><strong>{l.name}</strong></span>
            <span className="muted small">
              <a href={`https://www.google.com/maps?q=${l.latitude},${l.longitude}`} target="_blank" rel="noreferrer">
                {l.latitude.toFixed(5)}, {l.longitude.toFixed(5)}
              </a> · raio {l.radiusM} m
            </span>
            <button type="button" className="link" onClick={() => remove(l)}>Remover</button>
          </li>
        ))}
        {locations.length === 0 && <li className="muted">Nenhum local configurado — ninguém consegue picar.</li>}
      </ul>
      <form className="grid-form" onSubmit={add}>
        <label className="span-2">Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Sede Lisboa" required /></label>
        <label>Latitude<input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="38.7075" required /></label>
        <label>Longitude<input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="-9.1364" required /></label>
        <label>Raio (m)<input type="number" min={20} max={5000} value={radius} onChange={(e) => setRadius(e.target.value)} required /></label>
        <button type="button" className="secondary" onClick={useHere}>📍 Usar a minha localização</button>
        {error && <p className="error span-2">{error}</p>}
        <button className="span-2">Adicionar local</button>
      </form>
      <p className="muted small">Dica: no Google Maps, clique com o botão direito no local para copiar as coordenadas.</p>
    </section>
  );
}
