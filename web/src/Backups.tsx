import { useEffect, useState } from 'react';
import { backupsApi, type BackupInfo } from './api';
import { Icon } from './Icons';

const when = (iso: string) => new Date(iso).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Cópias de segurança (admin): estado, criar agora e descarregar */
export function Backups() {
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const load = () => backupsApi.list().then(setInfo).catch((e) => setMsg({ kind: 'error', text: e.message }));
  useEffect(() => { load(); }, []);

  async function createNow() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await backupsApi.create();
      setMsg({ kind: 'ok', text: `Cópia criada: ${r.employees} funcionários, ${r.punches} picagens.` });
      await load();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function download(name: string) {
    setMsg(null);
    try { await backupsApi.download(name); } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  const last = info?.backups[0];
  const r = info?.remote;
  const list = showAll ? info?.backups ?? [] : (info?.backups ?? []).slice(0, 4);

  return (
    <section className="card">
      <h3><Icon name="shield" size={20} /> Cópias de segurança</h3>
      {!info ? <p className="muted">A carregar…</p> : <>
        <div className="backup-status">
          <div className={`bs ${last ? 'good' : 'bad'}`}>
            <Icon name={last ? 'check' : 'alert'} size={18} />
            <div>
              <strong>{last ? `Última cópia: ${when(last.createdAt)}` : 'Ainda não há cópias'}</strong>
              <small>Cópia automática todos os dias · guarda as últimas {info.keep}</small>
            </div>
          </div>
          <div className={`bs ${!r?.configured ? 'warn' : r.ok === false ? 'bad' : 'good'}`}>
            <Icon name={!r?.configured || r.ok === false ? 'alert' : 'check'} size={18} />
            <div>
              {!r?.configured ? <>
                <strong>Cópia externa não configurada</strong>
                <small>As cópias ficam no mesmo disco do servidor. Descarregue uma cópia regularmente ou configure um armazenamento externo (ver README).</small>
              </> : r.ok === false ? <>
                <strong>Falhou o envio para o armazenamento externo</strong>
                <small>{r.error}</small>
              </> : <>
                <strong>Cópia externa ativa ({r.bucket})</strong>
                <small>{r.at ? `Último envio: ${when(r.at)}` : 'Será enviada na próxima cópia'}</small>
              </>}
            </div>
          </div>
        </div>

        <div className="actions">
          <button onClick={createNow} disabled={busy}><Icon name="shield" size={18} /> {busy ? 'A criar…' : 'Criar cópia agora'}</button>
          {last && <button className="secondary" onClick={() => download(last.name)}><Icon name="download" size={18} /> Descarregar a mais recente</button>}
        </div>
        {msg && <p className={msg.kind === 'ok' ? 'success' : 'error'}>{msg.text}</p>}

        {info.backups.length > 0 && (
          <ul className="list compact backups">
            {list.map((b) => (
              <li key={b.name}>
                <span>{when(b.createdAt)} {b.manual && <span className="badge">manual</span>}</span>
                <span className="muted small push">{size(b.size)}</span>
                <button className="link" onClick={() => download(b.name)}>Descarregar</button>
              </li>
            ))}
          </ul>
        )}
        {info.backups.length > 4 && (
          <button className="link left" onClick={() => setShowAll(!showAll)}>{showAll ? 'Mostrar menos' : `Ver todas (${info.backups.length})`}</button>
        )}
      </>}
    </section>
  );
}
