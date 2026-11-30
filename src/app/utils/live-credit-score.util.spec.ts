import { Client } from '../models/client';
import { liveCreditScore } from './live-credit-score.util';

describe('live credit score display', () => {
  const client: Client = { creditScore: '70', debtLeft: '1000', paymentPeriodRange: '4', debtCycleStartDate: '10-1-2026' };
  const date = (month: number, day: number, year = 2026) => new Date(year, month - 1, day, 12);

  it('preserves the full first week of lateness for a four-week cycle', () => {
    for (const day of [28, 29, 30, 31]) {
      expect(liveCreditScore(client, date(10, day))).toEqual({ score: 70, lateWeeks: 0 });
    }
    expect(liveCreditScore(client, date(11, 4))).toEqual({ score: 70, lateWeeks: 0 });
    expect(liveCreditScore(client, date(11, 5))).toEqual({ score: 68, lateWeeks: 1 });
    expect(liveCreditScore(client, date(11, 11))).toEqual({ score: 68, lateWeeks: 1 });
    expect(liveCreditScore(client, date(11, 12))).toEqual({ score: 66, lateWeeks: 2 });
  });

  it('preserves the same buffer for eight-week cycles', () => {
    const longer = { ...client, paymentPeriodRange: '8' };
    expect(liveCreditScore(longer, date(12, 2))).toEqual({ score: 70, lateWeeks: 0 });
    expect(liveCreditScore(longer, date(12, 3))).toEqual({ score: 68, lateWeeks: 1 });
    expect(liveCreditScore(longer, date(12, 10))).toEqual({ score: 66, lateWeeks: 2 });
  });

  it('does not deduct twice after the loan is paid or grant the completion reward early', () => {
    expect(liveCreditScore({ ...client, debtLeft: '0', creditScore: '66' }, date(11, 12)))
      .toEqual({ score: 66, lateWeeks: 0 });
    expect(liveCreditScore(client, date(10, 10))).toEqual({ score: 70, lateWeeks: 0 });
    expect(client.creditScore).toBe('70');
  });

  it('resets the displayed penalty for a new cycle without reading payment history', () => {
    const restarted = { ...client, debtCycleStartDate: '11-12-2026' };
    Object.defineProperty(restarted, 'payments', { get: () => { throw new Error('History must not be scanned'); } });
    expect(liveCreditScore(restarted, date(11, 12))).toEqual({ score: 70, lateWeeks: 0 });
  });

  it('handles calendar weeks across daylight-saving and year boundaries', () => {
    expect(liveCreditScore({ ...client, debtCycleStartDate: '2-1-2026' }, date(3, 8)))
      .toEqual({ score: 68, lateWeeks: 1 });
    expect(liveCreditScore({ ...client, debtCycleStartDate: '12-1-2026' }, date(1, 5, 2027)))
      .toEqual({ score: 68, lateWeeks: 1 });
  });

  it('keeps invalid, missing or unsupported loan data unchanged', () => {
    for (const fields of [{ debtLeft: 'NaN' }, { paymentPeriodRange: '0' }, { debtCycleStartDate: '' },
      { debtCycleStartDate: '2-30-2026' }, { debtCycleStartDate: 'bad-date' }, { debtCycleStartDate: '12-1-2026' }]) {
      expect(liveCreditScore({ ...client, ...fields }, date(11, 12))).toEqual({ score: 70, lateWeeks: 0 });
    }
    for (const score of [undefined, '', 'NaN']) {
      expect(liveCreditScore({ ...client, creditScore: score }, date(11, 12))).toEqual({ score: 0, lateWeeks: 0 });
    }
  });

  it('supports numeric stored scores and keeps the actual value separate from ring bounds', () => {
    expect(liveCreditScore({ ...client, creditScore: 110 as any }, date(11, 12))).toEqual({ score: 106, lateWeeks: 2 });
    expect(liveCreditScore({ ...client, creditScore: '2' }, date(11, 12))).toEqual({ score: -2, lateWeeks: 2 });
  });
});
