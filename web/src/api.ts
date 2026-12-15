// Em desenvolvimento a API corre à parte; em produção é servida no mesmo endereço
const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:4000' : '');
const TOKEN_KEY = 'pickme.token';

export type Employee = {
  vacation?: VacationBalance | null;
  id: number;
  employeeNumber: string;
  name: string;
  email: string | null;
  role: 'employee' | 'admin';
  mustChangePassword: boolean;
  active?: boolean;
  lastLoginAt?: string | null;
  scheduleId?: number | null;
  scheduleName?: string | null;
  scheduleFrom?: string | null;
  vacationDays?: number | null;
  locationNames?: string[];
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
  today: () => request<{ state: PunchType | 'none'; allowed: PunchType[]; punches: Punch[]; plan?: TodayPlan; workplaces?: { restricted: boolean; names: string[] } }>('/punches/today'),
  assignments: () => request<{ locations: WorkLocation[]; employees: { id: number; name: string; employeeNumber: string; locationIds: number[] }[] }>('/locations/assignments'),
  setAssignment: (employeeId: number, locationIds: number[]) =>
    request<{ locationIds: number[] }>(`/locations/assignments/${employeeId}`, { method: 'PUT', body: JSON.stringify({ locationIds }) }),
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
  update: (id: number, patch: Partial<Pick<Employee, 'name' | 'email' | 'role' | 'active' | 'scheduleId' | 'scheduleFrom' | 'vacationDays'>>) =>
    request<{ employee: Employee }>(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  resetPassword: (id: number) =>
    request<{ temporaryPassword: string }>(`/employees/${id}/reset-password`, { method: 'POST' }),
};

export type DayHours = {
  date: string; workedMin: number; breakMin: number; firstIn: string | null; lastOut: string | null;
  incomplete: boolean; ongoing: boolean; punches: Punch[];
  expectedMin: number; schedule: ScheduleDay | null; absence: DayAbsence | null;
  lateMin: number; absent: boolean; missingToday: boolean; balanceMin: number | null;
};
export type Totals = {
  workedMin: number; breakMin: number; daysWorked: number; incompleteDays: number;
  expectedMin: number; balanceMin: number; lateCount: number; lateMin: number; absentDays: number; absenceDays: number;
};
export type SummaryRow = Totals & { employee: { id: number; name: string; employeeNumber: string; active: boolean; scheduleName: string | null } };
export type HoursReport = {
  employee: { id: number; name: string; employeeNumber: string; scheduleName: string | null };
  days: DayHours[]; totals: Totals; hasSchedule: boolean; bankMin: number | null; plan: PlanDay[];
};
export type PlanKind = 'trabalho' | 'folga' | 'sem' | 'feriado' | 'ferias' | 'baixa' | 'falta_justificada' | 'falta_injustificada' | 'outro';
export type PlanDay = { date: string; kind: PlanKind; label: string; note: string | null };

export const reportsApi = {
  hours: (from: string, to: string, employeeId?: number) =>
    request<HoursReport>(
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
    expectedToday: number; lateToday: number; absentDays: number;
  };
  holiday: string | null;
  toleranceMin: number;
  week: { date: string; workedMin: number }[];
  weekAverageMin: number;
  alerts: {
    incidents: { employee: Ref; date: string }[]; longShifts: { employee: Ref; workedMin: number }[];
    notPunched: (Ref & { start: string })[];
    late: { employee: Ref; lateMin: number; start: string; firstIn: string }[];
    absentDays: { employee: Ref; date: string }[];
    away: { employee: Ref; type: AbsenceType; label: string }[];
    noSchedule: Ref[];
    pendingLeave: number;
    backup: { lastAt: string | null; stale: boolean; remoteFailed: boolean; remoteConfigured: boolean };
  };
  todayRows: {
    employee: Ref; location: string | null; firstIn: string | null; lastOut: string | null;
    breakMin: number; workedMin: number; status: 'servico' | 'pausa' | 'terminado' | 'incompleto'; lastAt: string;
    lateMin: number; schedule: { start: string; end: string } | null;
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

// ---------- Horários e ausências ----------
export type ScheduleDay = { start: string; end: string; breakMin: number };
export type Schedule = { id: number; name: string; days: Partial<Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', ScheduleDay>>; weeklyMin: number; employees?: number };
export type AbsenceSpan = { type: AbsenceType; from: string; to: string };
export type AbsenceType = 'feriado' | 'ferias' | 'folga' | 'baixa' | 'falta_justificada' | 'falta_injustificada' | 'outro';
export type DayAbsence = { id: number; type: AbsenceType; label: string; note: string | null; everyone: boolean };
export type Absence = { id: number; type: AbsenceType; label: string; from: string; to: string; note: string | null; employee: { id: number; name: string } | null; workdays: number | null };
export type TodayPlan = { hasSchedule?: boolean; schedule: (ScheduleDay & { expectedMin: number }) | null; absence: DayAbsence | null; lateMin: number; missing: boolean };
export const ABSENCE_TYPES: Record<AbsenceType, string> = {
  feriado: 'Feriado', ferias: 'Férias', folga: 'Folga', baixa: 'Baixa médica', falta_justificada: 'Falta justificada', falta_injustificada: 'Falta injustificada', outro: 'Outro',
};

export type MapCell = {
  date: string; kind: PlanKind; label: string; note: string | null; start: string | null; end: string | null; expectedMin: number;
  absenceId: number | null; absenceEveryone: boolean; absenceFrom: string | null; absenceTo: string | null;
  workedMin: number; hasPunches: boolean; firstIn: string | null; lastOut: string | null;
  absent: boolean; lateMin: number; incomplete: boolean; ongoing: boolean;
};
export type TeamMap = {
  month: string; today: string; toleranceMin: number;
  dates: { date: string; weekday: number; holiday: string | null; working: number }[];
  rows: {
    employee: { id: number; name: string; employeeNumber: string; active: boolean; scheduleId: number | null; scheduleName: string | null };
    cells: MapCell[];
    totals: { plannedMin: number; workedMin: number; balanceMin: number; lateCount: number; absentDays: number; folgas: number; ferias: number; baixa: number; workDays: number };
  }[];
};

export const schedulesApi = {
  map: (month: string) => request<TeamMap>(`/schedules/map?month=${month}`),
  list: () => request<{ schedules: Schedule[]; toleranceMin: number }>('/schedules'),
  create: (s: Pick<Schedule, 'name' | 'days'>) => request<{ schedule: Schedule }>('/schedules', { method: 'POST', body: JSON.stringify(s) }),
  update: (id: number, s: Pick<Schedule, 'name' | 'days'>) => request<{ schedule: Schedule }>(`/schedules/${id}`, { method: 'PUT', body: JSON.stringify(s) }),
  remove: (id: number) => request<unknown>(`/schedules/${id}`, { method: 'DELETE' }),
  absences: (year: number) => request<{ absences: Absence[] }>(`/absences?year=${year}`),
  addAbsence: (a: { employeeId?: number; type: AbsenceType; from: string; to: string; note?: string }) =>
    request<{ absence: Absence; merged?: AbsenceSpan[]; replaced?: AbsenceSpan[] }>('/absences', { method: 'POST', body: JSON.stringify(a) }),
  removeAbsence: (id: number) => request<unknown>(`/absences/${id}`, { method: 'DELETE' }),
  addHolidays: (year: number) => request<{ added: number }>('/absences/holidays', { method: 'POST', body: JSON.stringify({ year }) }),
};

// ---------- Pedidos de férias ----------
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type VacationBalance = { year: number; allowance: number; taken: number; booked: number; pending: number; available: number };
export type LeaveRequest = {
  id: number; type: 'ferias' | 'folga'; label: string; from: string; to: string; days: number; note: string | null;
  status: LeaveStatus; statusLabel: string; createdAt: string; decidedAt: string | null; decisionNote: string | null; decidedBy: string | null;
  employee?: { id: number; name: string; employeeNumber: string };
  balance?: VacationBalance;
  overlaps?: { name: string; label: string; from: string; to: string; pending: boolean }[];
};
export type MarkedAbsence = { id: number; type: AbsenceType; label: string; from: string; to: string; note: string | null };

export const leaveApi = {
  mine: (year: number) => request<{ requests: LeaveRequest[]; marked: MarkedAbsence[]; balance: VacationBalance; nextVacation?: { from: string; to: string } | null }>(`/leave/me?year=${year}`),
  preview: (from: string, to: string) => request<{ days: number; conflict: string | null }>(`/leave/preview?from=${from}&to=${to}`),
  create: (r: { type: 'ferias' | 'folga'; from: string; to: string; note?: string }) =>
    request<{ request: LeaveRequest }>('/leave', { method: 'POST', body: JSON.stringify(r) }),
  cancelMine: (id: number) => request<unknown>(`/leave/${id}`, { method: 'DELETE' }),
  list: (status?: LeaveStatus) => request<{ requests: LeaveRequest[]; pending: number }>(`/leave${status ? `?status=${status}` : ''}`),
  decide: (id: number, approve: boolean, note?: string) =>
    request<{ request: LeaveRequest }>(`/leave/${id}/decide`, { method: 'POST', body: JSON.stringify({ approve, note }) }),
  cancel: (id: number) => request<unknown>(`/leave/${id}/cancel`, { method: 'POST' }),
};

// ---------- Notificações ----------
export type PushConfig = {
  publicKey: string; prefs: { remindIn: boolean; remindOut: boolean };
  devices: { endpoint: string; device: string | null; createdAt: string }[]; toleranceMin: number; outAfterMin: number;
};
export const pushApi = {
  config: () => request<PushConfig>('/push/config'),
  subscribe: (subscription: PushSubscriptionJSON, device: string) =>
    request<{ ok: true }>('/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription, device }) }),
  unsubscribe: (endpoint: string) => request<{ ok: true }>('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  prefs: (p: Partial<PushConfig['prefs']>) => request<{ ok: true }>('/push/prefs', { method: 'PATCH', body: JSON.stringify(p) }),
  test: () => request<{ sent: number }>('/push/test', { method: 'POST' }),
};
