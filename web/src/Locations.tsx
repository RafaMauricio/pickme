import { useEffect, useState, type FormEvent } from 'react';
import { getPosition, punchesApi, type WorkLocation } from './api';

export function LocationsAdmin() {
  const [locations, setLocations] = useState<WorkLocation[]>([]);
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState('150');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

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
      setVersion((v) => v + 1);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(l: WorkLocation) {
    if (!confirm(`Remover "${l.name}"? Quem só podia picar aqui passa a poder picar em todos os locais.`)) return;
    await punchesApi.deleteLocation(l.id);
    await load();
    setVersion((v) => v + 1);
  }

  return (
    <>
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
    <LocationAssignments key={version} />
    </>
  );
}

type Assign = { id: number; name: string; employeeNumber: string; locationIds: number[] };

// Onde cada funcionário pode picar: uma linha por pessoa, uma coluna por local
function LocationAssignments() {
  const [locations, setLocations] = useState<WorkLocation[]>([]);
  const [rows, setRows] = useState<Assign[] | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<number | null>(null);

  useEffect(() => {
    punchesApi.assignments().then((r) => { setLocations(r.locations); setRows(r.employees); }).catch((e) => setError(e.message));
  }, []);

  async function save(emp: Assign, ids: number[]) {
    setError('');
    const before = rows;
    setRows((rs) => rs!.map((r) => (r.id === emp.id ? { ...r, locationIds: ids } : r)));
    try {
      await punchesApi.setAssignment(emp.id, ids);
      setSaved(emp.id);
      setTimeout(() => setSaved((s) => (s === emp.id ? null : s)), 1500);
    } catch (e) {
      setRows(before);
      setError((e as Error).message);
    }
  }
  const toggle = (emp: Assign, locId: number) =>
    save(emp, emp.locationIds.includes(locId) ? emp.locationIds.filter((i) => i !== locId) : [...emp.locationIds, locId]);

  if (!rows) return error ? <p className="error">{error}</p> : null;
  return (
    <section className="card">
      <h3>Onde cada funcionário pode picar</h3>
      {locations.length < 2 ? (
        <p className="muted">Com um só local, toda a equipa pica lá. Adicione mais locais para escolher onde cada pessoa pode picar.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table loc-table">
              <thead>
                <tr>
                  <th>Funcionário</th>
                  {locations.map((l) => <th key={l.id} className="loc-col">{l.name}</th>)}
                  <th>Pode picar em</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.name}</strong><div className="muted small">Nº {r.employeeNumber}</div></td>
                    {locations.map((l) => (
                      <td key={l.id} className="loc-col">
                        <input type="checkbox" aria-label={`${r.name} pode picar em ${l.name}`}
                          checked={r.locationIds.includes(l.id)} onChange={() => toggle(r, l.id)} />
                      </td>
                    ))}
                    <td className="loc-sum">
                      {r.locationIds.length === 0 ? <span className="badge grey">Todos os locais</span>
                        : r.locationIds.length === locations.length ? <span className="badge">Todos (escolhidos)</span>
                        : <span className="badge">{locations.filter((l) => r.locationIds.includes(l.id)).map((l) => l.name).join(', ')}</span>}
                      {saved === r.id && <span className="saved small"> ✓</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && <p className="error">{error}</p>}
          <p className="muted small">
            Sem nenhum local marcado, a pessoa pode picar em qualquer local. Ao marcar um ou mais, só pode picar nesses.
            Novos locais não são acrescentados automaticamente a quem já tem locais escolhidos.
          </p>
        </>
      )}
    </section>
  );
}
