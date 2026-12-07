import { summarizeVerifierPerformance } from './verifier-performance.util';

describe('summarizeVerifierPerformance', () => {
  it('weights the user’s 30% and 70% locations by their expected amounts', () => {
    expect(summarizeVerifierPerformance([
      { paidFc: 300000, expectedFc: 1000000 },
      { paidFc: 70000, expectedFc: 100000 },
    ])).toEqual({ paidFc: 370000, expectedFc: 1100000, percent: 370000 / 1100000 * 100 });
  });

  it('combines raw amounts before rounding or capping individual percentages', () => {
    expect(summarizeVerifierPerformance([
      { paidFc: 150000, expectedFc: 100000 },
      { paidFc: 0, expectedFc: 200000 },
    ]).percent).toBe(50);
    expect(summarizeVerifierPerformance([{ paidFc: 150000, expectedFc: 100000 }]).percent).toBe(150);
  });

  it('counts zero-target collections but does not invent a percentage without a denominator', () => {
    expect(summarizeVerifierPerformance([
      { paidFc: 50000, expectedFc: 0 }, { paidFc: 50000, expectedFc: 200000 },
    ]).percent).toBe(50);
    expect(summarizeVerifierPerformance([{ paidFc: 50000, expectedFc: 0 }]).percent).toBeNull();
    expect(summarizeVerifierPerformance([]).percent).toBeNull();
  });

  it('excludes invalid amount pairs without corrupting the remaining totals', () => {
    expect(summarizeVerifierPerformance([
      { paidFc: NaN, expectedFc: 100 }, { paidFc: 100, expectedFc: Infinity },
      { paidFc: -1, expectedFc: 100 }, { paidFc: 100, expectedFc: -1 },
      { paidFc: 10, expectedFc: 100 },
    ])).toEqual({ paidFc: 10, expectedFc: 100, percent: 10 });
  });
});
