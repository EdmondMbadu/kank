import { Client } from '../models/client';

/** Display-only projection. The saved score is updated by the existing payment flow. */
export function liveCreditScore(
  client: Pick<Client, 'creditScore' | 'debtLeft' | 'paymentPeriodRange' | 'debtCycleStartDate'>,
  today = new Date()
): { score: number; lateWeeks: number } {
  const rawScore = client.creditScore;
  const stored = Number(rawScore);
  if (rawScore == null || String(rawScore).trim() === '' || !Number.isFinite(stored)) {
    return { score: 0, lateWeeks: 0 };
  }
  const unchanged = { score: stored, lateWeeks: 0 };
  const debt = Number(client.debtLeft);
  const period = Number(client.paymentPeriodRange);
  if (!Number.isFinite(debt) || debt <= 0 || (period !== 4 && period !== 8)) return unchanged;

  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:-|$)/.exec(client.debtCycleStartDate || '');
  if (!match || !Number.isFinite(today.getTime())) return unchanged;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const start = new Date(Date.UTC(year, month - 1, day));
  if (start.getUTCFullYear() !== year || start.getUTCMonth() !== month - 1 || start.getUTCDate() !== day) return unchanged;

  // Calendar days avoid daylight-saving shifts. floor preserves the existing
  // one-week buffer: 0–6 days late costs nothing, 7–13 costs 2 points, etc.
  const currentDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const daysSinceStart = (currentDay - start.getTime()) / 86400000;
  const lateWeeks = Math.max(0, Math.floor((daysSinceStart - period * 7) / 7));
  return { score: stored - 2 * lateWeeks, lateWeeks };
}
