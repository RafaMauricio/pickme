import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View, type TextInputProps,
} from 'react-native';
import { api, punchesApi, PUNCH_BUTTONS, tokenStore, type Employee, type Punch, type PunchType } from './src/api';
import { getGpsReading } from './src/location';

const BRAND = '#2457e6';

export default function App() {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        if (await tokenStore.get()) setEmployee((await api.me()).employee);
      } catch {
        await tokenStore.clear();
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  const logout = async () => {
    await tokenStore.clear();
    setEmployee(null);
  };

  let content: ReactNode;
  if (checking) content = <ActivityIndicator color={BRAND} size="large" />;
  else if (!employee) content = <Login onLogin={setEmployee} />;
  else if (employee.mustChangePassword)
    content = <ChangePassword onDone={() => setEmployee({ ...employee, mustChangePassword: false })} onCancel={logout} />;
  else content = <Home employee={employee} onLogout={logout} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {content}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Brand() {
  return (
    <View style={styles.brand}>
      <View style={styles.logo}><Text style={styles.logoText}>P</Text></View>
      <Text style={styles.title}>Pickme</Text>
      <Text style={styles.muted}>Registo de ponto</Text>
    </View>
  );
}

function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={styles.input} placeholderTextColor="#9a9eb0" autoCapitalize="none" autoCorrect={false} {...props} />
    </View>
  );
}

function Button({ title, onPress, loading, variant = 'primary' }: {
  title: string; onPress: () => void; loading?: boolean; variant?: 'primary' | 'link';
}) {
  const primary = variant === 'primary';
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      style={({ pressed }) => [primary ? styles.button : styles.linkButton, (pressed || loading) && { opacity: 0.6 }]}
    >
      {loading ? <ActivityIndicator color="#fff" /> : <Text style={primary ? styles.buttonText : styles.linkText}>{title}</Text>}
    </Pressable>
  );
}

function ErrorText({ message }: { message: string }) {
  return message ? <Text style={styles.error}>{message}</Text> : null;
}

function Login({ onLogin }: { onLogin: (e: Employee) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit() {
    if (!identifier.trim() || !password) return setError('Preencha todos os campos');
    setError('');
    setLoading(true);
    try {
      const { token, employee } = await api.login(identifier, password);
      await tokenStore.set(token);
      onLogin(employee);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.card}>
      <Brand />
      <Field label="Nº de funcionário ou email" value={identifier} onChangeText={setIdentifier}
        textContentType="username" autoComplete="username" returnKeyType="next" />
      <Field label="Palavra-passe" value={password} onChangeText={setPassword} secureTextEntry
        textContentType="password" autoComplete="password" returnKeyType="go" onSubmitEditing={submit} />
      <ErrorText message={error} />
      <Button title="Entrar" onPress={submit} loading={loading} />
    </View>
  );
}

function ChangePassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit() {
    if (next.length < 8) return setError('A nova palavra-passe deve ter pelo menos 8 caracteres');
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
    <View style={styles.card}>
      <Brand />
      <Text style={styles.text}>É o seu primeiro acesso. Defina uma nova palavra-passe.</Text>
      <Field label="Palavra-passe atual" value={current} onChangeText={setCurrent} secureTextEntry />
      <Field label="Nova palavra-passe" value={next} onChangeText={setNext} secureTextEntry textContentType="newPassword" />
      <Field label="Confirmar" value={confirm} onChangeText={setConfirm} secureTextEntry textContentType="newPassword" />
      <ErrorText message={error} />
      <Button title="Guardar" onPress={submit} loading={loading} />
      <Button title="Sair" onPress={onCancel} variant="link" />
    </View>
  );
}

const STATE_TEXT: Record<string, string> = {
  none: 'Ainda não registou entrada', out: 'Fora de serviço',
  in: 'Em serviço', break_end: 'Em serviço', break_start: 'Em pausa',
};
const STATE_COLOR: Record<string, string> = { in: '#1b873f', break_end: '#1b873f', break_start: '#b26a00' };
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });

function Home({ employee, onLogout }: { employee: Employee; onLogout: () => void }) {
  const [state, setState] = useState('none');
  const [allowed, setAllowed] = useState<PunchType[]>([]);
  const [punches, setPunches] = useState<Punch[]>([]);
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
      const gps = await getGpsReading();
      const { punch } = await punchesApi.punch(type, gps);
      const done = type.startsWith('break') ? 'registado' : 'registada';
      setMessage({ kind: 'ok', text: `${punch.label} ${done} às ${hhmm(punch.at)} em ${punch.locationName}` });
      await load();
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        <Text style={styles.muted}>Olá, {employee.name} · Nº {employee.employeeNumber}</Text>
        <Text style={[styles.state, { color: STATE_COLOR[state] ?? '#1f2333' }]}>{STATE_TEXT[state]}</Text>
        {allowed.map((t) => (
          <Pressable key={t} disabled={!!busy} onPress={() => punch(t)}
            style={({ pressed }) => [styles.punchButton,
              t === 'out' && { backgroundColor: '#d93f3f' },
              t.startsWith('break') && { backgroundColor: '#eef0ff' },
              (pressed || !!busy) && { opacity: 0.6 }]}>
            {busy === t
              ? <ActivityIndicator color={t.startsWith('break') ? BRAND : '#fff'} />
              : <Text style={[styles.punchText, t.startsWith('break') && { color: BRAND }]}>{PUNCH_BUTTONS[t]}</Text>}
          </Pressable>
        ))}
        {message && <Text style={message.kind === 'error' ? styles.error : styles.success}>{message.text}</Text>}
        <Text style={[styles.muted, { fontSize: 13 }]}>📍 A picagem só é aceite dentro de um local de trabalho.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Registos de hoje</Text>
        {punches.length === 0 && <Text style={styles.muted}>Sem registos.</Text>}
        {punches.map((p) => (
          <View key={p.id} style={styles.row}>
            <Text style={styles.rowTime}>{hhmm(p.at)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>{p.label}</Text>
              <Text style={[styles.muted, { fontSize: 13 }]}>{p.locationName} · {p.distanceM} m</Text>
            </View>
          </View>
        ))}
      </View>
      <Button title="Terminar sessão" onPress={onLogout} variant="link" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f4f5fb' },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: {
    backgroundColor: '#fff', borderRadius: 16, padding: 24, gap: 16,
    shadowColor: '#1f2333', shadowOpacity: 0.08, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 3,
  },
  brand: { alignItems: 'center', marginBottom: 8 },
  logo: { width: 56, height: 56, borderRadius: 14, backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center' },
  logoText: { color: '#fff', fontWeight: '700', fontSize: 28 },
  title: { fontSize: 28, fontWeight: '700', color: '#1f2333', marginTop: 12 },
  text: { fontSize: 16, color: '#1f2333' },
  muted: { fontSize: 15, color: '#6b7083' },
  label: { fontSize: 14, fontWeight: '500', color: '#1f2333' },
  input: { borderWidth: 1, borderColor: '#d6d8e3', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: '#1f2333' },
  button: { backgroundColor: BRAND, borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  linkButton: { paddingVertical: 10, alignItems: 'center' },
  linkText: { color: BRAND, fontWeight: '600', fontSize: 16 },
  state: { fontSize: 26, fontWeight: '700' },
  punchButton: { backgroundColor: BRAND, borderRadius: 12, paddingVertical: 20, alignItems: 'center' },
  punchText: { color: '#fff', fontWeight: '700', fontSize: 18 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#1f2333' },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 6 },
  rowTime: { fontSize: 16, fontWeight: '700', width: 52, color: '#1f2333', fontVariant: ['tabular-nums'] },
  success: { color: '#1b6b35', backgroundColor: '#e7f6ec', padding: 10, borderRadius: 8, fontSize: 14, overflow: 'hidden' },
  error: { color: '#c62828', backgroundColor: '#fdecec', padding: 10, borderRadius: 8, fontSize: 14, overflow: 'hidden' },
});
