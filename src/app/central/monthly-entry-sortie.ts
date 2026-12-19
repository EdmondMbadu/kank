import { User } from '../models/user';

export interface MonthlyBalance {
  monthKey: number; // YYYYMM
  balanceFc: number;
}

export function parseDailyAmount(value: unknown): number {
  if (typeof value === 'number') return value;
  return typeof value === 'string' ? parseFloat(value.replace(/[\s,]/g, '')) : NaN;
}

/** Sum in FC before converting to dollars. Date keys can include a time suffix. */
export function aggregateMonthlyEntrySortie(
  users: User[],
  throughDay = Infinity // inclusive YYYYMMDD, or all days for administrators
): MonthlyBalance[] {
  const totals = new Map<number, number>();
  for (const user of users) {
    for (const field of ['reserve', 'investments'] as const) {
      const entries = user[field];
      if (!entries) continue;
      const sign = field === 'reserve' ? 1 : -1;
      for (const key of Object.keys(entries)) {
        const [month, day, year] = key.split('-', 3).map(Number);
        if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31 && year > 0)) continue;
        const monthKey = year * 100 + month;
        if (monthKey * 100 + day > throughDay) continue;

        const amount = parseDailyAmount(entries[key]);
        if (Number.isFinite(amount)) {
          totals.set(monthKey, (totals.get(monthKey) ?? 0) + sign * amount);
        }
      }
    }
  }

  return Array.from(totals, ([monthKey, balanceFc]) => ({ monthKey, balanceFc }))
    .sort((a, b) => a.monthKey - b.monthKey);
}
