import type { Db } from "./db.js";

export interface CommercialEvent { key: string; id: number | null; name: string; startsOn: string; endsOn: string | null }

const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => iso(new Date(Date.parse(day) + n * 86_400_000));

/** Dimanche de Pâques du calendrier grégorien (méthode de Meeus). */
export function easter(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return iso(utc(year, Math.floor(n / 31), (n % 31) + 1));
}
/** Énième jour de semaine d'un mois (0 = dimanche). */
function nth(year: number, month: number, weekday: number, rank: number) {
  const first = utc(year, month, 1).getUTCDay();
  return iso(utc(year, month, 1 + ((weekday - first + 7) % 7) + (rank - 1) * 7));
}
function mothersDay(year: number) {
  // Dernier dimanche de mai, ou premier dimanche de juin quand il tombe sur la Pentecôte.
  const last = utc(year, 5, 31), sunday = iso(utc(year, 5, 31 - last.getUTCDay()));
  return sunday === addDays(easter(year), 49) ? addDays(sunday, 7) : sunday;
}

/** Événements dont la date se calcule, pour une année. */
export function yearlyEvents(year: number): [name: string, day: string][] {
  return [
    ["Nouvel An", `${year}-01-01`], ["Saint-Valentin", `${year}-02-14`], ["Pâques", easter(year)],
    ["Fête des mères", mothersDay(year)], ["Fête des pères", nth(year, 6, 0, 3)], ["Toussaint", `${year}-11-01`],
    ["Matari'i i ni'a", `${year}-11-20`], ["Black Friday", addDays(nth(year, 11, 4, 4), 1)], ["Noël", `${year}-12-25`],
  ];
}

/** Événements en cours ou à venir, du plus proche au plus lointain. */
export async function upcomingEvents(db: Db, today: string, days = 366): Promise<CommercialEvent[]> {
  const until = addDays(today, days), year = Number(today.slice(0, 4));
  const { rows } = await db.query<{ id: number; name: string; starts_on: string; ends_on: string | null }>(
    "SELECT id, name, starts_on, ends_on FROM events WHERE COALESCE(ends_on, starts_on) >= $1 AND starts_on <= $2", [today, until]);
  const computed = [year, year + 1].flatMap(yearlyEvents).filter(([, day]) => day >= today && day <= until)
    .map(([name, day]) => ({ key: `${name}:${day}`, id: null, name, startsOn: day, endsOn: null }));
  return [...computed, ...rows.map((r) => ({ key: `${r.name}:${r.starts_on}`, id: r.id, name: r.name, startsOn: r.starts_on, endsOn: r.ends_on }))]
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name));
}
