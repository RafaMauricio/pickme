// Em desenvolvimento a API corre à parte; em produção é servida no mesmo endereço
const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:4000' : '');
const TOKEN_KEY = 'pickme.token';

export type Employee = {
  id: number;
  employeeNumber: string;
  name: string;
  email: string | null;
  role: 'employee' | 'admin';
  mustChangePassword: boolean;
  active?: boolean;
  lastLoginAt?: string | null;
};

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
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
export type Punch = {
  id: number; type: PunchType; label: string; at: string; locationName: string | null; distanceM: number | null;
  source: 'web' | 'mobile' | 'admin'; edited?: boolean; manual?: boolean; note?: string | null;
};
export type WorkLocation = { id: number; name: string; latitude: number; longitude: number; radiusM: number };
export type Position = { latitude: number; longitude: number; accuracy: number };

export const PUNCH_BUTTONS: Record<PunchType, string> = {
  in: 'Registar entrada',
  break_start: 'Iniciar pausa',
  break_end: 'Terminar pausa',
  out: 'Registar saída',
};

export const punchesApi = {
  today: () => request<{ state: PunchType | 'none'; allowed: PunchType[]; punches: Punch[] }>('/punches/today'),
  punch: (type: PunchType, pos: Position) =>
    request<{ punch: Punch }>('/punches', { method: 'POST', body: JSON.stringify({ type, ...pos, source: 'web' }) }),
  locations: () => request<{ locations: WorkLocation[] }>('/locations'),
  createLocation: (l: Omit<WorkLocation, 'id'>) =>
    request<{ location: WorkLocation }>('/locations', { method: 'POST', body: JSON.stringify(l) }),
  deleteLocation: (id: number) => request<{ ok: true }>(`/locations/${id}`, { method: 'DELETE' }),
};

// Obtém a posição atual do browser (requer HTTPS ou localhost)
export function getPosition(): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Este browser não suporta localização'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) =>
        reject(new Error(
          err.code === err.PERMISSION_DENIED
            ? 'Permissão de localização negada. Ative-a nas definições do browser.'
            : 'Não foi possível obter a localização. Tente novamente.',
        )),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export type NewEmployee = { employeeNumber: string; name: string; email?: string; role: 'employee' | 'admin' };

export const employeesApi = {
  list: () => request<{ employees: Employee[] }>('/employees'),
  create: (e: NewEmployee) =>
    request<{ employee: Employee; temporaryPassword: string }>('/employees', { method: 'POST', body: JSON.stringify(e) }),
  update: (id: number, patch: Partial<Pick<Employee, 'name' | 'email' | 'role' | 'active'>>) =>
    request<{ employee: Employee }>(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  resetPassword: (id: number) =>
    request<{ temporaryPassword: string }>(`/employees/${id}/reset-password`, { method: 'POST' }),
};

export type DayHours = {
  date: string; workedMin: number; breakMin: number; firstIn: string | null; lastOut: string | null;
  incomplete: boolean; ongoing: boolean; punches: Punch[];
};
export type Totals = { workedMin: number; breakMin: number; daysWorked: number; incompleteDays: number };
export type SummaryRow = Totals & { employee: { id: number; name: string; employeeNumber: string; active: boolean } };

export const reportsApi = {
  hours: (from: string, to: string, employeeId?: number) =>
    request<{ employee: { id: number; name: string; employeeNumber: string }; days: DayHours[]; totals: Totals }>(
      `/reports/hours?from=${from}&to=${to}${employeeId ? `&employeeId=${employeeId}` : ''}`),
  summary: (from: string, to: string) => request<{ rows: SummaryRow[] }>(`/reports/summary?from=${from}&to=${to}`),
};

export type AuditEntry = {
  id: number; at: string; action: 'create' | 'update' | 'delete'; reason: string; punchId: number; admin: string;
  employee: { id: number; name: string; employeeNumber: string };
  before: { type: PunchType; label: string; at: string } | null;
  after: { type: PunchType; label: string; at: string } | null;
};

export const correctionsApi = {
  add: (employeeId: number, type: PunchType, at: string, reason: string) =>
    request<{ ok: true; id: number }>('/corrections/punches', { method: 'POST', body: JSON.stringify({ employeeId, type, at, reason }) }),
  update: (id: number, patch: { type?: PunchType; at?: string }, reason: string) =>
    request<{ ok: true }>(`/corrections/punches/${id}`, { method: 'PATCH', body: JSON.stringify({ ...patch, reason }) }),
  remove: (id: number, reason: string) =>
    request<{ ok: true }>(`/corrections/punches/${id}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  audit: (employeeId?: number) => request<{ entries: AuditEntry[] }>(`/audit${employeeId ? `?employeeId=${employeeId}` : ''}`),
};

type Ref = { id: number; name: string; employeeNumber: string };
export type Dashboard = {
  today: string;
  kpis: {
    activeEmployees: number; totalEmployees: number; punchedToday: number; workingNow: number; onBreakNow: number;
    hoursTodayMin: number; hoursWeekMin: number; incidents: number;
  };
  week: { date: string; workedMin: number }[];
  weekAverageMin: number;
  alerts: {
    incidents: { employee: Ref; date: string }[]; longShifts: { employee: Ref; workedMin: number }[]; notPunched: Ref[];
    backup: { lastAt: string | null; stale: boolean; remoteFailed: boolean; remoteConfigured: boolean };
  };
  todayRows: {
    employee: Ref; location: string | null; firstIn: string | null; lastOut: string | null;
    breakMin: number; workedMin: number; status: 'servico' | 'pausa' | 'terminado' | 'incompleto'; lastAt: string;
  }[];
};
export const dashboardApi = { get: () => request<Dashboard>('/dashboard') };

// Descarrega o Excel (precisa do token, por isso não pode ser um link simples)
export function downloadExcel(from: string, to: string, employeeId?: number) {
  return downloadFile(`/reports/export.xlsx?from=${from}&to=${to}${employeeId ? `&employeeId=${employeeId}` : ''}`, `pickme-horas-${from}_a_${to}.xlsx`);
}


export type BackupInfo = {
  backups: { name: string; size: number; createdAt: string; manual: boolean }[];
  keep: number;
  remote: { configured: false } | { configured: true; bucket: string; at: string | null; ok: boolean | null; error: string | null; file: string | null };
};
export const backupsApi = {
  list: () => request<BackupInfo>('/backups'),
  create: () => request<{ name: string; employees: number; punches: number }>('/backups', { method: 'POST' }),
  download: (name: string) => downloadFile(`/backups/${encodeURIComponent(name)}`, name),
};

// Descarrega um ficheiro protegido (com o token de sessão)
export async function downloadFile(path: string, fallbackName: string) {
  const token = tokenStore.get();
  const res = await fetch(`${API_URL}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .catch(() => { throw new Error('Sem ligação ao servidor'); });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? 'Não foi possível descarregar');
  }
  const blob = await res.blob();
  const name = res.headers.get('Content-Disposition')?.match(/filename="(.+)"/)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
