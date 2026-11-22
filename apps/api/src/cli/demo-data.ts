import {
  clientSchema,
  clientSiteSchema,
  employeeDocumentSchema,
  employeeSchema,
  jobSchema,
  serviceSchema,
  type JobStatus,
} from "@cleanflow/shared";
import type { INestApplicationContext } from "@nestjs/common";
import { ClientsService } from "../clients/clients.service.js";
import { EmployeesService } from "../employees/employees.service.js";
import { JobsService } from "../jobs/jobs.service.js";
import { ServicesService } from "../services/services.service.js";

const TIME_ZONE = "Europe/Warsaw";

const KEY_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const HOUR_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  hourCycle: "h23",
});

/** Dzień kalendarzowy „YYYY-MM-DD” w Warszawie. */
export function warsawDay(d: Date): string {
  return KEY_FORMAT.format(d);
}

/** `day` przesunięty o `n` dni (arytmetyka na kluczach, kotwiczona w UTC-południe – bez DST). */
export function shiftDay(day: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

/**
 * Moment (ISO, UTC) odpowiadający `hh:mm` czasu warszawskiego w danym dniu. Zgadujemy, że
 * Warszawa to UTC+1, sprawdzamy, która jest tam wtedy godzina, i korygujemy o różnicę – dzięki
 * temu działa i w CET, i w CEST (także w dniach zmiany czasu, poza samą nieistniejącą godziną).
 */
export function warsawInstant(day: string, hh: number, mm = 0): string {
  const [y = 1970, mo = 1, d = 1] = day.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, hh - 1, mm);
  const seen = Number(HOUR_FORMAT.format(new Date(guess)));
  const fixed = guess + (hh - seen) * 3_600_000;
  return new Date(fixed).toISOString();
}

interface DemoJob {
  client: number;
  service: number;
  employee: number | null;
  /** Dni względem „dziś” oraz godzina (Warszawa); `null` = zlecenie bez terminu. */
  when: { day: number; hh: number; mm?: number } | null;
  status: JobStatus;
  price: number;
  notes?: string;
}

const CLIENTS = [
  {
    kind: "company",
    name: "Biuro Rachunkowe Kalina",
    nip: "5252248481",
    email: "biuro@kalina.example",
    phone: "22 555 01 01",
    addr: "ul. Marszałkowska 12, Warszawa",
  },
  {
    kind: "company",
    name: "Hotel Pod Orłem",
    nip: "5260250995",
    email: "recepcja@podorlem.example",
    phone: "22 555 02 02",
    addr: "ul. Chmielna 3, Warszawa",
  },
  {
    kind: "individual",
    name: "Anna Wiśniewska",
    email: "anna.wisniewska@example.com",
    phone: "501 100 200",
    addr: "ul. Puławska 88/14, Warszawa",
  },
  {
    kind: "company",
    name: "Przychodnia Zdrowie+",
    nip: "5213000009",
    email: "admin@zdrowie.example",
    phone: "22 555 04 04",
    addr: "al. Jerozolimskie 100, Warszawa",
  },
  {
    kind: "individual",
    name: "Marek Kowalczyk",
    email: "marek.k@example.com",
    phone: "502 300 400",
    addr: "ul. Złota 59/7, Warszawa",
  },
  {
    kind: "company",
    name: "Studio Jogi Lotos",
    nip: "5272000005",
    email: "hello@lotos.example",
    phone: "22 555 06 06",
    addr: "ul. Mokotowska 41, Warszawa",
  },
] as const;

const EMPLOYEES = [
  {
    fullName: "Katarzyna Nowak",
    employmentType: "umowa_o_prace",
    rateType: "hourly",
    rateCents: 3200,
    qualifications: ["Mycie okien", "Dezynfekcja"],
    languages: ["polski", "angielski"],
  },
  {
    fullName: "Oleksandr Melnyk",
    employmentType: "zlecenie",
    rateType: "hourly",
    rateCents: 3000,
    qualifications: ["Czyszczenie tapicerki"],
    languages: ["ukraiński", "polski"],
  },
  {
    fullName: "Joanna Zielińska",
    employmentType: "b2b",
    rateType: "piece",
    rateCents: 8000,
    qualifications: ["Sprzątanie po remoncie"],
    languages: ["polski"],
  },
] as const;

const SERVICES = [
  {
    name: "Sprzątanie biura",
    unit: "m2",
    basePriceCents: 450,
    normMinutes: 90,
    defaultChecklist: ["Odkurzanie", "Mycie podłóg", "Opróżnienie koszy", "Dezynfekcja klamek"],
  },
  {
    name: "Mycie okien",
    unit: "okno",
    basePriceCents: 2500,
    normMinutes: 20,
    defaultChecklist: ["Szyby", "Ramy", "Parapety"],
  },
  {
    name: "Sprzątanie po remoncie",
    unit: "godzina",
    basePriceCents: 6500,
    normMinutes: 240,
    defaultChecklist: ["Usunięcie pyłu", "Mycie podłóg", "Mycie okien"],
  },
  {
    name: "Pranie tapicerki",
    unit: "sztuka",
    basePriceCents: 18000,
    normMinutes: 60,
    defaultChecklist: [],
  },
] as const;

/**
 * Rozkład zleceń wokół „dziś”: kilka zakończonych z ostatnich dni (przychód miesiąca), dzisiejsze
 * w różnych statusach (pasek dnia na pulpicie), przyszłe tygodnie (kalendarz), jedno nieobsadzone
 * i jedno bez terminu (alerty i sekcja „Bez terminu”). Czas trwania zlecenia z terminem to norma
 * czasowa jego usługi (jak „Zastosuj z usługi” w UI). Jedna CELOWA kolizja ekip: Katarzyna Nowak
 * ma jutro 07:00–08:30 (biuro) i 08:00–08:20 (okna) – demo od razu pokazuje ostrzeżenie.
 */
const JOBS: readonly DemoJob[] = [
  {
    client: 0,
    service: 0,
    employee: 0,
    when: { day: -3, hh: 7 },
    status: "rozliczone",
    price: 120000,
  },
  {
    client: 1,
    service: 1,
    employee: 1,
    when: { day: -2, hh: 9 },
    status: "zakonczone",
    price: 87500,
  },
  {
    client: 2,
    service: 3,
    employee: 1,
    when: { day: -1, hh: 15 },
    status: "zakonczone",
    price: 36000,
  },
  {
    client: 3,
    service: 0,
    employee: 0,
    when: { day: 0, hh: 7 },
    status: "zakonczone",
    price: 210000,
  },
  {
    client: 1,
    service: 1,
    employee: 1,
    when: { day: 0, hh: 10 },
    status: "w_realizacji",
    price: 62500,
  },
  {
    client: 4,
    service: 2,
    employee: 2,
    when: { day: 0, hh: 13, mm: 30 },
    status: "w_drodze",
    price: 195000,
  },
  {
    client: 5,
    service: 0,
    employee: 0,
    when: { day: 0, hh: 17 },
    status: "zaplanowane",
    price: 54000,
  },
  {
    client: 0,
    service: 0,
    employee: 0,
    when: { day: 1, hh: 7 },
    status: "zaplanowane",
    price: 120000,
  },
  {
    client: 5,
    service: 1,
    employee: 0,
    when: { day: 1, hh: 8 },
    status: "zaplanowane",
    price: 25000,
  },
  {
    client: 2,
    service: 3,
    employee: null,
    when: { day: 1, hh: 12 },
    status: "nowe",
    price: 36000,
    notes: "Klientka prosi o telefon przed przyjazdem.",
  },
  {
    client: 3,
    service: 0,
    employee: 0,
    when: { day: 2, hh: 7 },
    status: "zaplanowane",
    price: 210000,
  },
  {
    client: 4,
    service: 2,
    employee: 2,
    when: { day: 3, hh: 9 },
    status: "zaplanowane",
    price: 195000,
  },
  {
    client: 1,
    service: 1,
    employee: 1,
    when: { day: 5, hh: 9 },
    status: "zaplanowane",
    price: 87500,
  },
  { client: 5, service: 0, employee: null, when: { day: 6, hh: 18 }, status: "nowe", price: 54000 },
  {
    client: 0,
    service: 0,
    employee: 0,
    when: { day: 8, hh: 7 },
    status: "zaplanowane",
    price: 120000,
  },
  {
    client: 3,
    service: 0,
    employee: 0,
    when: { day: 9, hh: 7 },
    status: "zaplanowane",
    price: 210000,
  },
  {
    client: 2,
    service: 1,
    employee: null,
    when: null,
    status: "nowe",
    price: 25000,
    notes: "Termin do uzgodnienia z klientką.",
  },
];

/** Dokumenty pracowników: jeden przeterminowany, jeden pilny, jeden w oknie 14–30 dni, reszta daleko. */
const DOCUMENTS = [
  { employee: 1, label: "Badania lekarskie", inDays: -4 },
  { employee: 0, label: "Szkolenie BHP", inDays: 6 },
  { employee: 2, label: "Zezwolenie na pracę", inDays: 21 },
  { employee: 0, label: "Badania lekarskie", inDays: 200 },
] as const;

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`demo-data: brak elementu o indeksie ${String(i)}`);
  return v;
}

/**
 * Zasiewa przykładowe dane firmy demo. Nic nie robi, gdy firma ma już klientów – ręcznie
 * dodane dane testerów nigdy nie są kasowane ani dublowane. Zwraca liczbę dodanych zleceń
 * (0 = pominięto).
 */
export async function seedDemoData(
  app: INestApplicationContext,
  tenantId: string,
  now: Date = new Date(),
): Promise<number> {
  const clients = app.get(ClientsService, { strict: false });
  const employees = app.get(EmployeesService, { strict: false });
  const services = app.get(ServicesService, { strict: false });
  const jobs = app.get(JobsService, { strict: false });

  if ((await clients.list(tenantId)).length > 0) return 0;
  const today = warsawDay(now);

  // Najpierw walidujemy WSZYSTKO, dopiero potem zapisujemy: błąd w danych (np. zły NIP) nie
  // może zostawić w bazie połowicznego zestawu, bo kolejne uruchomienie uznałoby firmę za „niepustą”.
  const clientInputs = CLIENTS.map((c) => ({
    client: clientSchema.parse({
      kind: c.kind,
      name: c.name,
      nip: "nip" in c ? c.nip : undefined,
      email: c.email,
      phone: c.phone,
    }),
    site: clientSiteSchema.parse({ label: "Główny obiekt", address: c.addr }),
  }));
  const employeeInputs = EMPLOYEES.map((e) => employeeSchema.parse(e));
  const serviceInputs = SERVICES.map((s) => serviceSchema.parse(s));
  const documentInputs = DOCUMENTS.map((d) => ({
    employee: d.employee,
    input: employeeDocumentSchema.parse({
      label: d.label,
      expiresAt: shiftDay(today, d.inDays),
    }),
  }));
  const placeholder = "00000000-0000-4000-8000-000000000000";
  const buildJob = (
    j: DemoJob,
    ids: { client: string; site: string; employee?: string | undefined; service: string },
  ) =>
    jobSchema.parse({
      clientId: ids.client,
      siteId: ids.site,
      employeeId: ids.employee,
      serviceId: ids.service,
      status: j.status,
      scheduledAt: j.when
        ? warsawInstant(shiftDay(today, j.when.day), j.when.hh, j.when.mm ?? 0)
        : undefined,
      // Czas trwania tylko przy terminie (bez terminu nie ma przedziału); domyślnie norma usługi.
      durationMinutes: j.when ? at(SERVICES, j.service).normMinutes : undefined,
      priceCents: j.price,
      checklist: at(SERVICES, j.service).defaultChecklist.map((label) => ({
        label,
        done: j.status === "zakonczone" || j.status === "rozliczone",
      })),
      notes: j.notes,
    });
  for (const j of JOBS) {
    buildJob(j, {
      client: placeholder,
      site: placeholder,
      employee: placeholder,
      service: placeholder,
    });
  }

  const clientIds: { id: string; siteId: string }[] = [];
  for (const { client, site } of clientInputs) {
    const created = await clients.create(tenantId, client);
    const createdSite = await clients.addSite(tenantId, created.id, site);
    clientIds.push({ id: created.id, siteId: createdSite.id });
  }

  const employeeIds: string[] = [];
  for (const input of employeeInputs) {
    employeeIds.push((await employees.create(tenantId, input)).id);
  }

  const serviceIds: string[] = [];
  for (const input of serviceInputs) {
    serviceIds.push((await services.create(tenantId, input)).id);
  }

  for (const { employee, input } of documentInputs) {
    await employees.addDocument(tenantId, at(employeeIds, employee), input);
  }

  for (const j of JOBS) {
    const client = at(clientIds, j.client);
    await jobs.create(
      tenantId,
      buildJob(j, {
        client: client.id,
        site: client.siteId,
        employee: j.employee === null ? undefined : at(employeeIds, j.employee),
        service: at(serviceIds, j.service),
      }),
    );
  }
  return JOBS.length;
}
