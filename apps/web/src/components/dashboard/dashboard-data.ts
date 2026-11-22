/** Typy odpowiedzi `GET /dashboard` (API). Mają kopii być trafniejsze niż
 *  import z kodu NestJS – strona jest w wirtualnym repo web, API w osobnym. */
export interface DashboardJobsToday {
  planned: number;
  inProgress: number;
  done: number;
  total: number;
}

export interface DashboardUnassignedJob {
  id: string;
  clientName: string;
  scheduledAt: string | null;
}

export interface DashboardExpiringDocument {
  id: string;
  employeeId: string;
  employeeName: string;
  label: string;
  expiresAt: string;
  daysLeft: number;
}

export interface DashboardAlerts {
  unassignedJobsTotal: number;
  unassignedJobs: DashboardUnassignedJob[];
  expiringDocumentsTotal: number;
  expiringDocuments: DashboardExpiringDocument[];
}

export interface Dashboard {
  today: string;
  jobsToday: DashboardJobsToday;
  revenueTodayCents: number;
  revenueMonthCents: number;
  jobsMonth: number;
  avgJobCents: number | null;
  newClientsMonth: number;
  totalClients: number;
  alerts: DashboardAlerts;
}
