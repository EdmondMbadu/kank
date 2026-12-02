import {
  amountPerformanceBusinessDate,
  amountPerformancePeriodLabel,
  performancePercentForDisplay,
  hasCollectionWithoutTarget,
  AmountPerformanceDayRecord,
  buildAmountPerformanceSummary,
  sumAmountMapThroughDate,
} from './amount-performance.util';

describe('amount performance', () => {
  it('rounds upward only when formatting the final percentage', () => {
    expect(performancePercentForDisplay(1.2)).toBe(2);
    expect(performancePercentForDisplay(1.9)).toBe(2);
    expect(performancePercentForDisplay(2)).toBe(2);
    expect(performancePercentForDisplay(0)).toBe(0);
    expect(performancePercentForDisplay(100.01)).toBe(101);
    expect(performancePercentForDisplay(null)).toBeNull();
    expect(performancePercentForDisplay(NaN)).toBeNull();
    const summary = buildAmountPerformanceSummary({ records: [record('12-1-2026', 70000, 297500)], month: 12, year: 2026, asOf: new Date(2026, 11, 1) });
    expect(performancePercentForDisplay(summary.percent)).toBe(24);
    expect(summary.percent).toBeCloseTo(23.52941176);
    expect(summary.visualPercent).toBe(summary.percent!);
  });

  it('credits a collection against a verified zero target at 100% without changing the cash totals', () => {
    const summary = buildAmountPerformanceSummary({ records: [record('12-1-2026', 14000, 0)], month: 12, year: 2026, asOf: new Date(2026, 11, 1) });
    expect(hasCollectionWithoutTarget(summary)).toBeTrue();
    expect(summary.collectedFc).toBe(14000);
    expect(summary.percent).toBe(100);
    expect(summary.visualPercent).toBe(100);
    expect(summary.expectedFc).toBe(0);
    expect(summary.status).toBe('ready');
    expect(hasCollectionWithoutTarget(null)).toBeFalse();
    expect(hasCollectionWithoutTarget({ ...summary, collectedFc: 0 })).toBeFalse();
    const noCollection = buildAmountPerformanceSummary({ records: [record('12-1-2026', 0, 0)], month: 12, year: 2026, asOf: new Date(2026, 11, 1) });
    expect(noCollection.percent).toBeNull();
    const missingTarget = buildAmountPerformanceSummary({ records: [record('12-1-2026', 14000, 0, false)], month: 12, year: 2026, asOf: new Date(2026, 11, 1) });
    expect(missingTarget.percent).toBeNull();
  });
  it('keeps the same completed Kinshasa date across UTC and browser calendar boundaries', () => {
    const beforeMidnight = amountPerformanceBusinessDate(new Date('2026-12-01T22:59:59Z'));
    const afterMidnight = amountPerformanceBusinessDate(new Date('2026-12-01T23:00:00Z'));
    expect([beforeMidnight.getFullYear(), beforeMidnight.getMonth(), beforeMidnight.getDate()]).toEqual([2026, 10, 30]);
    expect([afterMidnight.getFullYear(), afterMidnight.getMonth(), afterMidnight.getDate()]).toEqual([2026, 11, 1]);
    expect(amountPerformanceBusinessDate(new Date('2027-01-01T00:05:00Z')).getFullYear()).toBe(2026);
    expect(amountPerformanceBusinessDate(new Date('2026-12-01T23:05:00Z'), true).getDate()).toBe(2);
  });

  it('excludes the unfinished day from both numerator and denominator in Naomie’s December regression', () => {
    const summary = buildAmountPerformanceSummary({
      records: [record('12-1-2026', 70000, 297500), record('12-2-2026', 50000, 607500)],
      month: 12, year: 2026, asOf: amountPerformanceBusinessDate(new Date('2026-12-02T07:00:00Z')),
    });
    expect(summary.expectedFc).toBe(297500);
    expect(summary.collectedFc).toBe(70000);
    expect(summary.percent).toBeCloseTo(23.52941176);
    expect(amountPerformancePeriodLabel(summary)).toContain('1 décembre 2026');
    expect(summary.throughDayKey).toBe('12-1-2026');
  });

  it('shows unavailable on the first day without excluding the end of historical months', () => {
    const asOf = amountPerformanceBusinessDate(new Date('2026-12-01T12:00:00Z'));
    const summary = buildAmountPerformanceSummary({ records: [record('12-1-2026', 10, 100)], month: 12, year: 2026, asOf });
    expect(summary.percent).toBeNull(); expect(summary.collectedFc).toBe(0); expect(summary.expectedFc).toBe(0);
    expect(amountPerformancePeriodLabel(summary)).toContain('Aucune journée terminée');
    const previous = buildAmountPerformanceSummary({ records: [record('11-30-2026', 50, 100)], month: 11, year: 2026, asOf });
    expect(previous.percent).toBe(50); expect(previous.throughDayKey).toBe('11-30-2026');
  });
  const record = (
    dayKey: string,
    total: number,
    expected: number,
    expectedPresent = true
  ): AmountPerformanceDayRecord => ({
    dayKey,
    total,
    expected,
    expectedPresent,
    totalPresent: true,
  });

  it('computes the selected month only through the current day', () => {
    const summary = buildAmountPerformanceSummary({
      records: [
        record('8-3-2026', 200000, 400000),
        record('8-5-2026', 300000, 600000),
        record('8-6-2026', 900000, 900000),
        record('7-31-2026', 900000, 900000),
      ],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5, 18),
    });

    expect(summary.collectedFc).toBe(500000);
    expect(summary.expectedFc).toBe(1000000);
    expect(summary.percent).toBe(50);
    expect(summary.throughDayKey).toBe('8-5-2026');
  });

  it('keeps the raw percentage above 100 while clamping only the ring', () => {
    const summary = buildAmountPerformanceSummary({
      records: [record('8-5-2026', 1200000, 1000000)],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5),
    });

    expect(summary.percent).toBe(120);
    expect(summary.visualPercent).toBe(100);
  });

  it('marks a paid record without an expected snapshot as partial', () => {
    const summary = buildAmountPerformanceSummary({
      records: [
        record('8-4-2026', 100000, 200000),
        record('8-5-2026', 50000, 0, false),
      ],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5),
    });

    expect(summary.status).toBe('partial');
    expect(summary.missingExpectedOnPaidRecordCount).toBe(1);
  });

  it('marks a site reconciliation difference as partial', () => {
    const summary = buildAmountPerformanceSummary({
      records: [record('8-5-2026', 500000, 1000000)],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5),
      collectedOverrideFc: 533500,
      reconciliationDifferenceFc: 33500,
    });

    expect(summary.collectedFc).toBe(533500);
    expect(summary.percent).toBeCloseTo(53.35, 6);
    expect(summary.status).toBe('partial');
  });

  it('uses the ratio of site totals rather than averaging employee percentages', () => {
    const summary = buildAmountPerformanceSummary({
      records: [
        { ...record('8-5-2026', 90000, 100000), employeeUid: 'employee-1' },
        { ...record('8-5-2026', 100000, 900000), employeeUid: 'employee-2' },
      ],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5),
      collectedOverrideFc: 190000,
    });

    expect(summary.collectedFc).toBe(190000);
    expect(summary.expectedFc).toBe(1000000);
    expect(summary.percent).toBe(19);
  });

  it('returns unavailable instead of inventing a percentage with no expected amount', () => {
    const summary = buildAmountPerformanceSummary({
      records: [record('8-5-2026', 100000, 0, false)],
      month: 8,
      year: 2026,
      asOf: new Date(2026, 7, 5),
    });

    expect(summary.percent).toBeNull();
    expect(summary.status).toBe('unavailable');
  });

  it('sums site payments through today without including future days', () => {
    expect(
      sumAmountMapThroughDate(
        {
          '8-3-2026': '200000',
          '8-5-2026': 333500,
          '8-6-2026': 900000,
          '7-31-2026': 900000,
        },
        8,
        2026,
        new Date(2026, 7, 5)
      )
    ).toBe(533500);
  });
});
