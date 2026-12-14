import { useEffect, useState, type FormEvent } from 'react';
import { getPosition, punchesApi, type WorkLocation } from './api';

export function LocationsAdmin() {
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
