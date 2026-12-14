import { useEffect, useState } from 'react';
import { pushApi, type Employee, type PushConfig } from './api';
import { Icon } from './Icons';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
const deviceName = () => {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : isIOS() ? 'iPhone/iPad' : /windows/i.test(ua) ? 'Windows' : /mac/i.test(ua) ? 'Mac' : 'Computador';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${br}`;
};
// A chave pública VAPID vem em base64url; o browser quer bytes
const keyBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export function Notifications({ employee }: { employee: Employee }) {
  const [cfg, setCfg] = useState<PushConfig | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null); // subscrição deste dispositivo
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'default'));

  const load = async () => {
    const c = await pushApi.config();
    setCfg(c);
    if (supported()) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setEndpoint(sub && c.devices.some((d) => d.endpoint === sub.endpoint) ? sub.endpoint : null);
    }
  };
  useEffect(() => { load().catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);

  async function enable() {
    setBusy(true); setMsg(null);
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p !== 'granted') throw new Error('Sem autorização para notificações. Pode ativá-la nas definições do browser para este site.');
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg!.publicKey) });
      await pushApi.subscribe(sub.toJSON(), deviceName());
      await load();
      await pushApi.test().catch(() => {});
      setMsg({ kind: 'ok', text: 'Notificações ativadas. Enviámos uma notificação de teste.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message || 'Não foi possível ativar as notificações' });
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true); setMsg(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) { await pushApi.unsubscribe(sub.endpoint); await sub.unsubscribe(); }
      await load();
      setMsg({ kind: 'ok', text: 'Notificações desativadas neste dispositivo.' });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setMsg(null);
    try { await pushApi.test(); setMsg({ kind: 'ok', text: 'Notificação de teste enviada. Deve aparecer dentro de segundos.' }); }
    catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }

  async function setPref(key: 'remindIn' | 'remindOut', value: boolean) {
    setCfg((c) => (c ? { ...c, prefs: { ...c.prefs, [key]: value } } : c));
    await pushApi.prefs({ [key]: value }).catch((e) => setMsg({ kind: 'error', text: e.message }));
  }

  const isAdmin = employee.role === 'admin';
  return (
    <section className="card notif">
      <h3><Icon name="bell" size={20} /> Notificações</h3>
      <p className="muted small">
        Avisos no telemóvel se se esquecer de picar a entrada ou a saída
        {isAdmin ? ', e quando há pedidos de férias novos.' : ', e quando um pedido de férias é aprovado ou recusado.'}
      </p>

      {!supported() ? (
        isIOS() && !installed() ? (
          <div className="notif-hint">
            <strong>No iPhone, primeiro instale a Pickme:</strong>
            <ol>
              <li>No Safari, toque em <b>Partilhar</b> (o quadrado com a seta).</li>
              <li>Escolha <b>Adicionar ao ecrã principal</b>.</li>
              <li>Abra a Pickme a partir do ícone e volte aqui para ativar.</li>
            </ol>
          </div>
        ) : <p className="notif-hint">Este browser não suporta notificações. Use o Chrome (Android/computador) ou o Safari no iPhone.</p>
      ) : endpoint ? (
        <div className="notif-on">
          <span className="state-chip st-approved"><Icon name="check" size={14} /> Ativas neste dispositivo</span>
          <div className="notif-btns">
            <button className="secondary" onClick={test}>Enviar teste</button>
            <button className="secondary danger-text" disabled={busy} onClick={disable}>Desativar</button>
          </div>
        </div>
      ) : perm === 'denied' ? (
        <p className="notif-hint">As notificações estão bloqueadas para este site. Ative-as nas definições do browser (ícone do cadeado ao lado do endereço) e recarregue a página.</p>
      ) : (
        <button disabled={busy || !cfg} onClick={enable}><Icon name="bell" size={18} /> {busy ? 'A ativar…' : 'Ativar notificações neste dispositivo'}</button>
      )}

      {cfg && (
        <div className="notif-prefs">
          <label className="checkbox">
            <input type="checkbox" checked={cfg.prefs.remindIn} onChange={(e) => setPref('remindIn', e.target.checked)} />
            <span>Lembrar de picar a <b>entrada</b> <small className="muted">({cfg.toleranceMin} min depois da hora do horário)</small></span>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={cfg.prefs.remindOut} onChange={(e) => setPref('remindOut', e.target.checked)} />
            <span>Lembrar de picar a <b>saída</b> <small className="muted">({cfg.outAfterMin} min depois da hora de saída)</small></span>
          </label>
          {cfg.devices.length > 0 && (
            <p className="muted small">Dispositivos com notificações: {cfg.devices.map((d) => d.device ?? 'dispositivo').join(', ')}</p>
          )}
        </div>
      )}
      {msg && <p className={msg.kind === 'ok' ? 'success' : 'error'}>{msg.text}</p>}
    </section>
  );
}
