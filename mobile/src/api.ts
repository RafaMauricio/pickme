import * as SecureStore from 'expo-secure-store';

// No telemóvel, "localhost" é o próprio telemóvel: use o IP do computador na rede local
// (ex.: EXPO_PUBLIC_API_URL=http://192.168.1.50:4000 no ficheiro .env)
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';
const TOKEN_KEY = 'pickme.token';

export type Employee = {
  id: number;
  employeeNumber: string;
  name: string;
  email: string | null;
  role: 'employee' | 'admin';
  mustChangePassword: boolean;
};

export const tokenStore = {
  get: () => SecureStore.getItemAsync(TOKEN_KEY),
  set: (t: string) => SecureStore.setItemAsync(TOKEN_KEY, t),
  clear: () => SecureStore.deleteItemAsync(TOKEN_KEY),
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers as Record<string, string>),
      },
    });
  } catch {
    throw new Error('Sem ligação ao servidor');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Ocorreu um erro');
  return data as T;
}

export const api = {
  login: (identifier: string, password: string) =>
    request<{ token: string; employee: Employee }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),
  me: () => request<{ employee: Employee }>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
};

export type PunchType = 'in' | 'break_start' | 'break_end' | 'out';
export type Punch = { id: number; type: PunchType; label: string; at: string; locationName: string; distanceM: number; source: 'web' | 'mobile' };
export type GpsReading = { latitude: number; longitude: number; accuracy: number | null; mocked?: boolean };

export const PUNCH_BUTTONS: Record<PunchType, string> = {
  in: 'Registar entrada',
  break_start: 'Iniciar pausa',
  break_end: 'Terminar pausa',
  out: 'Registar saída',
};

export const punchesApi = {
  today: () => request<{ state: PunchType | 'none'; allowed: PunchType[]; punches: Punch[] }>('/punches/today'),
  punch: (type: PunchType, gps: GpsReading) =>
    request<{ punch: Punch }>('/punches', { method: 'POST', body: JSON.stringify({ type, ...gps, source: 'mobile' }) }),
};
