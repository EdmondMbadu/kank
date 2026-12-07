import { TeamRankingMonthComponent } from './team-ranking-month.component';
import { EmployeePageComponent } from 'src/app/shrink/employee-page/employee-page.component';
import { BehaviorSubject, NEVER, of, Subject } from 'rxjs';
import { TimeService } from 'src/app/services/time.service';
import { rotationPayrollTransferFields } from 'src/app/utils/rotation-payroll-transfer.util';

describe('TeamRankingMonthComponent', () => {
  it('updates a payment in the open ranking against today’s target and releases its listener', async () => {
    const { component, auth, data } = createComponent();
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    auth.isAdmin = true; auth.currentUser = { uid: 'admin' };
    component.givenMonth = 12; component.givenYear = 2026;
    const site = { uid: 'site', dailyReimbursement: { '12-1-2026': '70000', '12-2-2026': '0' } };
    const manager = { uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site };
    component.allUsers = [site]; component.allEmployeesAll = [manager];
    component.filterAndInitializeEmployees([manager], []);
    const changes = new Subject<void>();
    data.watchEmployeeMonthTotals.and.returnValue(changes);
    let paidToday = 0;
    spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.callFake(async () => [
      { dayKey: '12-1-2026', expected: 300000, total: 70000, expectedPresent: true, totalPresent: true },
      { dayKey: '12-2-2026', expected: 400000, total: paidToday, expectedPresent: true, totalPresent: true },
    ]);
    await component.setPerformanceMetricMode('amount');
    expect(component.employeePerformancePercent(manager)).toBe(10);
    paidToday = 70000; site.dailyReimbursement['12-2-2026'] = '70000';
    changes.next();
    await (component as any).loadAmountPerformancePreview();
    expect(component.employeeAmountPerformanceSummary(manager)?.expectedFc).toBe(700000);
    expect(component.employeePerformancePercent(manager)).toBe(20);
    expect(component.currentPerformancePercent).toBe(20);
    expect(data.watchEmployeeMonthTotals).toHaveBeenCalledTimes(1);
    await component.setPerformanceMetricMode('legacy');
    expect(changes.observed).toBeFalse();
  });

  it('rounds the final labels upward while ranking by the original precise percentages', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true; component.performanceMetricMode = 'amount';
    const first = { uid: 'first', role: 'Manager' }, second = { uid: 'second', role: 'Agent Marketing' };
    component.allEmployees = [first, second];
    (component as any).amountPerformanceByEmployee = {
      '|first': { percent: 1.2, visualPercent: 1.2 }, '|second': { percent: 1.9, visualPercent: 1.9 },
    };
    component.amountPerformanceSummary = { percent: 1.2, visualPercent: 1.2 } as any;
    component.sortEmployeesByPerformance();
    expect(component.currentPerformanceDisplayPercent).toBe(2);
    expect(component.employeePerformanceDisplayPercent(first)).toBe(2);
    expect(component.employeePerformanceDisplayPercent(second)).toBe(2);
    expect(component.performanceEmployees.map((row) => row.uid)).toEqual(['second', 'first']);
    expect(component.employeePerformancePercent(first)).toBe(1.2);
    expect(component.employeePerformanceVisualPercent(first)).toBe(1.2);
  });

  it('includes Ruth in the ranked results with 100% for a verified zero-target collection', async () => {
    const { component, auth } = createComponent();
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    auth.isAdmin = true;
    component.givenMonth = 12; component.givenYear = 2026;
    const site = { uid: 'masangambila', dailyReimbursement: { '12-1-2026': '14000' } };
    const ruth = { uid: 'ruth', firstName: 'Ruth', lastName: 'Luyeye', role: 'Manager', status: 'Travaille', tempUser: site };
    component.allUsers = [site]; component.allEmployeesAll = [ruth];
    component.filterAndInitializeEmployees([ruth], []);
    spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.resolveTo([
      { dayKey: '12-1-2026', expected: 0, total: 14000, expectedPresent: true, totalPresent: true },
    ]);
    await component.setPerformanceMetricMode('amount');
    expect(component.employeeAmountPerformanceSummary(ruth)?.collectedFc).toBe(14000);
    expect(component.employeeAmountPerformanceSummary(ruth)?.expectedFc).toBe(0);
    expect(component.employeePerformancePercent(ruth)).toBe(100);
    expect(component.employeePerformanceDisplayPercent(ruth)).toBe(100);
    expect(component.performanceEmployees.map((row) => row.uid)).toEqual(['ruth']);
    expect(component.employeeAmountPerformanceScopeLabel(ruth)).toBe('Total du site');
  });
  function createComponent() {
    const auth = {
      currentUser: {},
      resolveWeeklyPaymentTargetForDate: jasmine
        .createSpy('resolveWeeklyPaymentTargetForDate')
        .and.returnValue(1200000),
      resolveWeeklyDeductionTargetForDate: jasmine
        .createSpy('resolveWeeklyDeductionTargetForDate')
        .and.returnValue(900000),
    } as any;
    const time = {
      yearsList: [2026],
      monthFrenchNames: [
        'Janvier',
        'Février',
        'Mars',
        'Avril',
        'Mai',
        'Juin',
        'Juillet',
        'Août',
        'Septembre',
        'Octobre',
        'Novembre',
        'Décembre',
      ],
      todaysDateKinshasFormat: () => '23 Juillet 2026',
      todaysDateMonthDayYear: () => '7-23-2026',
      convertDateToDayMonthYear: () => '23 Juillet 2026',
      getTodaysDateYearMonthDay: () => '2026-07-23',
      parseFlexibleDateTime: (raw: string) => new TimeService().parseFlexibleDateTime(raw),
      convertTimeFormat: (raw: string) => new TimeService().convertTimeFormat(raw),
      toDate: (dateKey: string) => {
        const [month, day, year] = dateKey.split('-').map(Number);
        return new Date(year, month - 1, day);
      },
    } as any;
    const compute = {
      getMonthNameFrench: () => 'Juillet',
      computeWeeklyObjectiveDeductionUsd: jasmine
        .createSpy('computeWeeklyObjectiveDeductionUsd')
        .and.callFake((totalFc: number, targetFc: number) =>
          totalFc < targetFc
            ? Math.ceil((targetFc - totalFc) / 100000)
            : 0
        ),
      computeWeeklyObjectiveBonusUsd: jasmine
        .createSpy('computeWeeklyObjectiveBonusUsd')
        .and.callFake((totalFc: number, visibleTargetFc: number) =>
          totalFc >= visibleTargetFc
            ? Math.floor((totalFc - visibleTargetFc) / 100000) + 1
            : 0
        ),
      computeWeeklyObjectiveAdjustmentUsd: jasmine
        .createSpy('computeWeeklyObjectiveAdjustmentUsd')
        .and.returnValue({
          kind: 'deduction',
          amountUsd: 2,
          signedAmountUsd: -2,
          bandCount: 2,
        }),
      filterClientsWithoutDebtFollowedByEmployee: () => [],
      roundNumber: (value: number) => Math.floor(value),
      convertCongoleseFrancToUsDollars: (value: string) =>
        Number(value) / 3000,
    } as any;
    const data = {
      watchEmployeeMonthTotals: jasmine.createSpy('watchEmployeeMonthTotals').and.returnValue(NEVER),
      getEmployeePaymentHistoryForMonth: jasmine.createSpy('getEmployeePaymentHistoryForMonth').and.resolveTo([]),
      getEmployeeDayTotalsForDay: jasmine
        .createSpy('getEmployeeDayTotalsForDay')
        .and.resolveTo({ total: 0, count: 0 }),
    } as any;
    const performanceMetricSettings = {
      employeeMode$: of('legacy'),
      viewState$: of({ publishedMode: 'legacy', previewMode: null }),
      updateEmployeeMode: jasmine
        .createSpy('updateEmployeeMode')
        .and.resolveTo(),
    } as any;

    const component = new TeamRankingMonthComponent(
      {} as any,
      auth,
      time,
      {} as any,
      compute,
      data,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      performanceMetricSettings
    );
    return { component, auth, compute, data, performanceMetricSettings };
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 6, 23));
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  it('should create', () => {
    expect(createComponent().component).toBeTruthy();
  });

  function setupPlacementRanking() {
    const setup = createComponent();
    const { component, auth } = setup;
    auth.currentUser = { uid: 'site' };
    auth.isAdmin = false;
    component.givenMonth = 7; component.givenYear = 2026;
    component.rankingMode = 'performance';
    const owner = { uid: 'site', firstName: 'Bandal' };
    component.allUsers = [owner];
    const a = { uid: 'a', firstName: 'Alice', status: 'Travaille', role: 'Agent', tempUser: owner,
      dailyPoints: { '7-20-2026': '10', '7-21-2026': '5' },
      totalDailyPoints: { '7-20-2026': '10', '7-21-2026': '10' } };
    const b = { ...a, uid: 'b', firstName: 'Bob', dailyPoints: { '7-20-2026': '5', '7-21-2026': '10' } };
    component.allEmployeesAll = [a, b];
    component.filterAndInitializeEmployees([a, b], []);
    return { ...setup, a, b };
  }

  function paymentMonthRows(month: number, employees: string[], value: (employee: string, day: string) => {total: number; count: number}) {
    return employees.flatMap((employeeUid) => Array.from({length: new Date(2026, month, 0).getDate()}, (_, index) => {
      const dayKey = `${month}-${index + 1}-2026`;
      return {ownerUid: 'site', employeeUid, dayKey, ...value(employeeUid, dayKey)};
    }));
  }

  async function settleRequestedDetails(component: TeamRankingMonthComponent): Promise<void> {
    jasmine.clock().tick(0);
    await Promise.allSettled([...(component as any).pendingPlacementHistory.values()]);
    // Settle the joined month loads and the dialog update after their cache commits.
    for (let i = 0; i < 4; i++) await Promise.resolve();
  }

  it('calculates details only on request and reuses one result for every employee without reads', () => {
    const { component, data, a, b } = setupPlacementRanking();
    const calculate = spyOn<any>(component, 'performancePlacementParticipants').and.callThrough();
    expect(component.rankingDetails).toBeNull();
    expect(calculate).not.toHaveBeenCalled();
    component.openRankingDetails(a);
    expect(component.rankingDetails!.loading).toBeTrue();
    jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 1 }, { rank: 2, days: 1 }]);
    expect(component.rankingDetails!.summary!.days).toBe(2);
    component.closeRankingDetails();
    component.openRankingDetails(b); jasmine.clock().tick(0);
    expect(component.rankingDetails!.name).toContain('Bob');
    expect(calculate).toHaveBeenCalledTimes(1);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('invalidates after point updates and cancels work when a modal closes before calculation', () => {
    const { component, a } = setupPlacementRanking();
    component.openRankingDetails(a); jasmine.clock().tick(0);
    a.dailyPoints['7-20-2026'] = '1';
    (component as any).refreshLogicalPerformanceMetrics();
    jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 2, days: 2 }]);
    component.closeRankingDetails();
    const calculate = spyOn<any>(component, 'performancePlacementParticipants').and.callThrough();
    component.openRankingDetails(a); component.closeRankingDetails();
    jasmine.clock().tick(0);
    expect(component.rankingDetails).toBeNull();
    expect(calculate).not.toHaveBeenCalled();
  });

  it('loads a cold daily detail month only on click, then shares it across all employees', async () => {
    const { component, data, a, b } = setupPlacementRanking();
    component.rankingMode = 'dailyPayments';
    data.getEmployeePaymentHistoryForMonth.and.resolveTo([
      { ownerUid: 'site', employeeUid: 'a', dayKey: '7-20-2026', total: 200, count: 2 },
      { ownerUid: 'site', employeeUid: 'b', dayKey: '7-20-2026', total: 100, count: 1 },
    ]);
    expect(data.getEmployeePaymentHistoryForMonth).not.toHaveBeenCalled();
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.loading).toBeTrue();
    expect(component.rankingDetails!.loadingLabel).toContain('Chargement');
    await settleRequestedDetails(component);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 1 }]);
    expect(component.rankingDetails!.message).toBe('');
    component.closeRankingDetails(); component.openRankingDetails(b);
    await settleRequestedDetails(component);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 2, days: 1 }]);
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledOnceWith('2026-07', ['site']);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('joins a slow request across closing and reopening and never reopens a dismissed modal', async () => {
    const { component, data, a, b } = setupPlacementRanking();
    let resolve!: (rows: any[]) => void;
    data.getEmployeePaymentHistoryForMonth.and.returnValue(new Promise<any[]>((done) => resolve = done));
    component.rankingMode = 'dailyPayments';
    component.openRankingDetails(a); jasmine.clock().tick(0);
    component.closeRankingDetails(); component.openRankingDetails(b); jasmine.clock().tick(0);
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledTimes(1);
    resolve([{ ownerUid: 'site', employeeUid: 'b', dayKey: '7-20-2026', total: 100, count: 1 }]);
    await settleRequestedDetails(component);
    expect(component.rankingDetails!.name).toContain('Bob');
    expect(component.rankingDetails!.summary!.topThree).toBe(1);
    component.closeRankingDetails();
    expect(component.rankingDetails).toBeNull();
  });

  it('leaves connection failures retryable and does not automatically repeat failed reads', async () => {
    const { component, data, a } = setupPlacementRanking();
    component.rankingMode = 'dailyPayments';
    data.getEmployeePaymentHistoryForMonth.and.rejectWith(new Error('offline'));
    component.openRankingDetails(a); await settleRequestedDetails(component);
    expect(component.rankingDetails!.summary).toBeNull();
    expect(component.rankingDetails!.error).toBeTrue();
    (component as any).invalidateRankingDetails();
    jasmine.clock().tick(0);
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledTimes(1);
    data.getEmployeePaymentHistoryForMonth.and.resolveTo([]);
    component.retryRankingDetails(); await settleRequestedDetails(component);
    expect(component.rankingDetails!.error).toBeFalse();
    expect(component.rankingDetails!.summary!.days).toBe(0);
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledTimes(2);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('ignores an old requested month that finishes after the selected month changes', async () => {
    const { component, data, a } = setupPlacementRanking();
    jasmine.clock().mockDate(new Date(2026, 8, 23));
    let resolveOld!: (rows: any[]) => void;
    const old = new Promise<any[]>((done) => resolveOld = done);
    data.getEmployeePaymentHistoryForMonth.and.callFake((month: string) => month === '2026-07' ? old
      : Promise.resolve([{ ownerUid: 'site', employeeUid: 'a', dayKey: '8-20-2026', total: 100, count: 1 }]));
    component.rankingMode = 'dailyPayments';
    component.openRankingDetails(a); jasmine.clock().tick(0);
    component.closeRankingDetails(); component.todayDayKey = '8-23-2026';
    component.openRankingDetails(a); jasmine.clock().tick(0);
    // Resolve July too: its cached result must never overwrite the August dialog.
    resolveOld([]); await settleRequestedDetails(component);
    expect(component.rankingDetails!.period).toContain('août');
    expect(component.rankingDetails!.summary!.topThree).toBe(1);
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledTimes(2);
    component.closeRankingDetails();
  });

  it('uses one monthly read for details and reuses them in the daily view', async () => {
    const { component, data, a, b } = setupPlacementRanking();
    data.getEmployeePaymentHistoryForMonth.and.resolveTo(paymentMonthRows(7, ['a', 'b'], (employee, day) =>
      ({ total: day === '7-20-2026' ? employee === 'a' ? 200 : 100
        : day === '7-21-2026' ? employee === 'b' ? 200 : 100 : 0, count: 1 })));
    component.rankingMode = 'monthlyPayments';
    await (component as any).loadMonthlyTotalsForEmployees();
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    expect(data.getEmployeePaymentHistoryForMonth).toHaveBeenCalledOnceWith('2026-07', ['site']);
    expect((component as any).placementCache.size).toBe(0);
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 1 }, { rank: 2, days: 1 }]);
    component.closeRankingDetails();
    component.rankingMode = 'dailyPayments';
    component.openRankingDetails(b); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.days).toBe(2);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
    component.allEmployeesAll = [a]; component.allEmployees = [a];
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary).toBeNull();
    component.closeRankingDetails();
  });

  it('uses one weekly month snapshot, includes only completed days and adds no reads on reopening', async () => {
    const { component, data, a } = setupPlacementRanking();
    (component as any).time.convertDateToMonthDayYear = () => '7-20-2026';
    component.selectedWeekStartDate = '2026-07-20';
    component.rankingMode = 'weeklyPayments';
    data.getEmployeePaymentHistoryForMonth.and.resolveTo(paymentMonthRows(7, ['a', 'b'], () => ({ total: 100, count: 1 })));
    await (component as any).loadWeeklyTotalsForEmployees();
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 3 }]);
    component.closeRankingDetails(); component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('does not publish partial or failed payment history', async () => {
    const { component, data, a } = setupPlacementRanking();
    component.rankingMode = 'monthlyPayments';
    data.getEmployeeDayTotalsForDay.and.rejectWith(new Error('offline'));
    data.getEmployeePaymentHistoryForMonth.and.rejectWith(new Error('offline'));
    await (component as any).loadMonthlyTotalsForEmployees();
    component.openRankingDetails(a); await settleRequestedDetails(component);
    expect(component.rankingDetails!.summary).toBeNull();
    expect(component.rankingDetails!.error).toBeTrue();
    component.closeRankingDetails();
  });

  it('excludes a corrupt payment day instead of turning its invalid total into a false zero', async () => {
    const { component, data, a } = setupPlacementRanking();
    component.rankingMode = 'monthlyPayments';
    data.getEmployeePaymentHistoryForMonth.and.resolveTo(paymentMonthRows(7, ['a', 'b'], (employee, day) =>
      ({ total: day === '7-20-2026' && employee === 'b' ? NaN : 100, count: 1 })));
    await (component as any).loadMonthlyTotalsForEmployees();
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.incomplete).toBe(1);
    expect(component.rankingDetails!.summary!.days).toBe(21);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('keeps the latest month when a previous period finishes loading later', async () => {
    const { component, data, a } = setupPlacementRanking();
    jasmine.clock().mockDate(new Date(2026, 8, 23));
    let resolveOld!: (value: any[]) => void;
    const old = new Promise<any[]>((resolve) => resolveOld = resolve);
    data.getEmployeePaymentHistoryForMonth.and.callFake((monthKey: string) =>
      monthKey === '2026-07' ? old : Promise.resolve(paymentMonthRows(8, ['a', 'b'], (employee) => ({ total: employee === 'a' ? 200 : 100, count: 1 }))));
    component.rankingMode = 'monthlyPayments';
    const pending = (component as any).loadMonthlyTotalsForEmployees();
    component.givenMonth = 8;
    await (component as any).loadMonthlyTotalsForEmployees();
    resolveOld(paymentMonthRows(7, ['a', 'b'], () => ({ total: 999, count: 99 }))); await pending;
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.period).toContain('août');
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 31 }]);
    expect(component.paidEmployeesMonth[0]._monthTotal).toBe(6200);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('reuses already fetched amount records for non-admin details with manager site scope', async () => {
    const { component, auth, data, a, b } = setupPlacementRanking();
    auth.isAdmin = true;
    a.role = 'Manager';
    component.allUsers[0].dailyReimbursement = { '7-20-2026': '150' };
    const fetch = spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.resolveTo([
      { dayKey: '7-20-2026', expected: 100, total: 75, expectedPresent: true, totalPresent: true },
    ]);
    await component.setPerformanceMetricMode('amount');
    auth.isAdmin = false;
    component.publishedEmployeePerformanceMode = 'amount';
    component.openRankingDetails(a); jasmine.clock().tick(0);
    expect(component.rankingDetails!.metric).toBe('Performance actuelle');
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 1 }]);
    component.closeRankingDetails(); component.openRankingDetails(b); jasmine.clock().tick(0);
    // Every role uses the globally selected formula; these two ratios are tied.
    expect(component.rankingDetails!.metric).toBe('Performance actuelle');
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 1 }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('never opens or prepares the attendance analytics for regular users', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = false;
    const exceptions = spyOn<any>(component, 'loadPresenceExceptionDaysForSelection');
    await component.togglePresenceAnalytics();
    component.onPresenceAnalyticsPeriodChange();
    expect(component.presenceAnalyticsOpen).toBeFalse();
    expect(component.presenceAnalyticsComponent).toBeNull();
    expect(component.presenceAnalyticsInputs).toBeNull();
    expect(exceptions).not.toHaveBeenCalled();
  });

  it('memoizes chart inputs and invalidates after attendance edits or employee snapshots', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.presenceAnalyticsOpen = true;
    component.presenceAnalyticsComponent = class {};
    component.allEmployees = [{ uid: 'a', role: 'Agent', firstName: 'Alice' }];
    const first = component.presenceAnalyticsInputs;
    expect(component.presenceAnalyticsInputs).toBe(first);
    (component as any).invalidatePresenceCache();
    const edited = component.presenceAnalyticsInputs;
    expect(edited).not.toBe(first);
    component.allEmployees = [...component.allEmployees];
    expect(component.presenceAnalyticsInputs).not.toBe(edited);
    component.presenceAnalyticsOpen = false;
    expect(component.presenceAnalyticsInputs).toBeNull();
  });

  it('ignores stale calendar exception responses when changing months quickly', async () => {
    const { component } = createComponent();
    const first = new Subject<any>(), second = new Subject<any>();
    (component as any).afs.doc = (path: string) => ({ get: () => path.endsWith('2026-07') ? first : second });
    component.presenceMonth = 7; component.presenceYear = 2026;
    const pendingFirst = (component as any).loadPresenceExceptionDaysForSelection();
    component.presenceMonth = 8;
    const pendingSecond = (component as any).loadPresenceExceptionDaysForSelection();
    second.next({ data: () => ({ days: { '2026-08-03': { reason: 'Fermé' } } }) });
    await pendingSecond;
    first.next({ data: () => ({ days: { '2026-07-01': { reason: 'Ancien mois' } } }) });
    await pendingFirst;
    expect(Object.keys(component.presenceExceptionDays)).toEqual(['2026-08-03']);
    expect(component.presenceExceptionsLoading).toBeFalse();
  });

  it('scopes chart availability to source health rather than another month’s missing expectations', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.presenceAnalyticsOpen = true;
    component.presenceAnalyticsComponent = class {};
    component.presenceMonth = 9;
    component.givenMonth = 10;
    component.habitualPerformanceIncomplete = true;
    expect((component.presenceAnalyticsInputs!['source'] as any).performanceReady).toBeTrue();
    (component as any).rankingFailedOwners.add('failed-site');
    expect((component.presenceAnalyticsInputs!['source'] as any).performanceReady).toBeFalse();
  });

  it('uses the shared admin proportion for projected budgets without modifying current budgets', () => {
    const { component, auth } = createComponent();
    spyOn(component, 'getTeamManagerPerformance').and.returnValue(60);
    const team = { uid: 'site', monthBudget: '8000000' } as any;
    auth.performanceBudgetProportionPercent = 50;
    expect(component.getProjectedBudgetAmount(team)).toBe(3000000);
    expect(component.budgetPerformanceRateFc).toBe(50000);
    expect(component.getRecommendedBudgetAmount(team)).toBe(8000000);
    auth.performanceBudgetProportionPercent = 100;
    expect(component.getProjectedBudgetAmount(team)).toBe(6000000);
    expect(team.monthBudget).toBe('8000000');
  });

  it('employee snapshots refresh continuously without duplicate listeners or extra ledger queries', () => {
    const {component, auth, data} = createComponent();
    const first = new Subject<any[]>();
    const second = new Subject<any[]>();
    auth.getAllEmployeesGivenUser = jasmine.createSpy('employeeStream').and.callFake((owner: any) => owner.uid === 'a' ? first : second);
    const aggregate = spyOn<any>(component, 'afterEmployeesAggregated');
    component.allUsers = [{uid: 'a'}, {uid: 'b'}];
    component.getAllEmployees();
    first.next([{uid: 'employee', expectedPoints: {'7-23-2026': 10}}]);
    first.next([{uid: 'employee', expectedPoints: {'7-23-2026': 20}}]);
    expect(aggregate).not.toHaveBeenCalled();
    second.next([]);
    expect((aggregate.calls.mostRecent().args[0] as any[])[0].expectedPoints['7-23-2026']).toBe(20);
    first.next([{uid: 'employee', expectedPoints: {'7-23-2026': 30}}]);
    expect((aggregate.calls.mostRecent().args[0] as any[])[0].expectedPoints['7-23-2026']).toBe(30);
    expect(aggregate.calls.mostRecent().args[1]).toBeFalse();
    component.allUsers = [{uid: 'a', pointExpectationSince: '7-23-2026'}, {uid: 'b'}];
    component.getAllEmployees();
    expect(auth.getAllEmployeesGivenUser.calls.count()).toBe(2);
    expect(first.observers.length).toBe(1);
    expect(second.observers.length).toBe(1);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.ngOnDestroy();
    expect(first.observers.length).toBe(0);
    expect(second.observers.length).toBe(0);
  });

  it('a failed site stream cannot silently restore a cached high average', () => {
    const { component, auth } = createComponent();
    const first = new Subject<any[]>();
    const second = new Subject<any[]>();
    auth.getAllEmployeesGivenUser = jasmine.createSpy('employeeStream')
      .and.callFake((owner: any) => owner.uid === 'a' ? first : second);
    const aggregate = spyOn<any>(component, 'afterEmployeesAggregated');
    component.allUsers = [{ uid: 'a' }, { uid: 'b' }];
    component.getAllEmployees();
    first.next([]);
    second.next([]);
    const initialCalls = aggregate.calls.count();
    spyOn(console, 'error');
    first.error(new Error('Connection failed'));
    second.next([]);
    expect(aggregate.calls.count()).toBe(initialCalls);
    expect(component.habitualPerformanceIncomplete).toBeTrue();
    expect(component.averagePerformancePercentage).toBe('');
    (component as any).prepareMonthlyPerformanceComponents();
    expect(component.habitualPerformanceIncomplete).toBeTrue();
    component.ngOnDestroy();
  });

  it('does not load the amount performance metric for non-admin users', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = false;
    const loadSpy = spyOn<any>(
      component as any,
      'loadAmountPerformancePreview'
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.performanceMetricMode).toBe('legacy');
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('uses the published amount metric for employees without exposing diagnostics', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = false;
    component.publishedEmployeePerformanceMode = 'amount';
    component.averagePerformancePercentage = '41';
    component.amountPerformanceSummary = {
      percent: 62.5,
      visualPercent: 62.5,
    } as any;
    const employee = {
      uid: 'employee-1',
      role: 'Agent Marketing',
      performancePercentageMonth: '35',
    } as any;
    (component as any).amountPerformanceByEmployee = {
      '|employee-1': { percent: 70, visualPercent: 70 },
    };

    expect(component.isAmountPerformanceMode).toBeTrue();
    expect(component.showAmountPerformanceDiagnostics).toBeFalse();
    expect(component.currentPerformancePercent).toBe(62.5);
    expect(component.employeePerformancePercent(employee)).toBe(70);
  });

  it('initializes the admin ranking preview from the published amount mode', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.performanceMetricMode = 'legacy';
    component.allEmployeesAll = [{ uid: 'employee-1' } as any];
    const loadSpy = spyOn<any>(
      component as any,
      'loadAmountPerformancePreview'
    ).and.resolveTo();

    (component as any).applyPublishedEmployeePerformanceMode('amount');

    expect(component.publishedEmployeePerformanceMode).toBe('amount');
    expect(component.performanceMetricMode).toBe('amount');
    expect(component.isAmountPerformanceMode).toBeTrue();
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it('shares an explicit preview while ordinary users follow the global mode', () => {
    const { component, auth } = createComponent();
    spyOn(component, 'setGraphics');
    auth.isAdmin = true;
    (component as any).applyPublishedEmployeePerformanceMode('amount', 'legacy');
    expect(component.publishedEmployeePerformanceMode).toBe('amount');
    expect(component.isAmountPerformanceMode).toBeFalse();
    auth.isAdmin = false;
    (component as any).applyPublishedEmployeePerformanceMode('amount', 'legacy');
    expect(component.isAmountPerformanceMode).toBeTrue();
  });

  it('loads the independently selected amount chart month and retains site totals', async () => {
    const { component, auth, a, b } = setupPlacementRanking();
    auth.isAdmin = true;
    a.role = 'Manager';
    component.presenceAnalyticsOpen = true;
    component.performanceMetricMode = 'amount';
    component.presenceMonth = 6; component.presenceYear = 2026;
    const fetch = spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.resolveTo([
      { dayKey: '6-1-2026', expected: 100, total: 50, expectedPresent: true, totalPresent: true },
    ]);
    await (component as any).loadPresenceAmountHistory();
    expect(fetch).toHaveBeenCalledWith('site', 'a', 6, 2026);
    expect(fetch).toHaveBeenCalledWith('site', 'b', 6, 2026);
    const history = (component as any).presenceAmountHistory;
    expect(history.byOwner.get('site').length).toBe(2);
    expect(history.byEmployee.get('site|b').length).toBe(1);
    await (component as any).loadPresenceAmountHistory();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not launch amount queries when the published mode is habitual', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.performanceMetricMode = 'amount';
    component.allEmployeesAll = [{ uid: 'employee-1' } as any];
    const loadSpy = spyOn<any>(
      component as any,
      'loadAmountPerformancePreview'
    );
    spyOn(component, 'setGraphics');

    (component as any).applyPublishedEmployeePerformanceMode('legacy');

    expect(component.performanceMetricMode).toBe('legacy');
    expect(component.isAmountPerformanceMode).toBeFalse();
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('does not silently substitute habitual results for missing globally selected amount data', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = false;
    component.publishedEmployeePerformanceMode = 'amount';
    component.averagePerformancePercentage = '41';
    const employee = { uid: 'employee-1', performancePercentageMonth: '35' } as any;

    expect(component.currentPerformancePercent).toBeNull();
    expect(component.employeePerformancePercent(employee)).toBeNull();
    expect(component.employeePerformanceVisualPercent(employee)).toBe(0);
  });

  it('applies amount mode to every employee role', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.performanceMetricMode = 'amount';
    const verifier = {
      uid: 'verifier-1',
      role: 'Vérificateur',
      performancePercentageMonth: '46',
    } as any;
    (component as any).amountPerformanceByEmployee = {
      '|verifier-1': {
        percent: 91,
        visualPercent: 91,
      },
    };

    expect(component.employeeUsesAmountPerformance(verifier)).toBeTrue();
    expect(component.employeePerformancePercent(verifier)).toBe(91);
    expect(component.employeePerformanceVisualPercent(verifier)).toBe(91);
  });

  it('keeps the verifier’s assigned-site tracking out of individual and overall ranking percentages', () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.performanceMetricMode = 'amount';
    const weeks = [{ paidFc: 300000, expectedFc: 1000000 }, { paidFc: 70000, expectedFc: 100000 }];
    const verifier = { uid: 'verifier', role: 'Vérificateur', investigationPerformanceMonthly: {
      '3-2026': { percent: 33.64, weeks },
    } } as any;
    component.amountPerformanceSummary = { percent: 62.5, visualPercent: 62.5 } as any;
    (component as any).amountPerformanceByEmployee = { '|verifier': { percent: 91, visualPercent: 91 } };
    const ownPage = Object.create(EmployeePageComponent.prototype) as EmployeePageComponent;
    ownPage.employee = verifier;
    ownPage.investigationMonthlyPerformanceWeeks = weeks as any;
    expect(ownPage.currentPerformancePercent).toBe(370000 / 1100000 * 100);
    expect(ownPage.currentPerformanceDisplayPercent).toBe(34);
    expect(component.employeePerformancePercent(verifier)).toBe(91);
    expect(component.currentPerformancePercent).toBe(62.5);
  });

  describe('rotation payroll routing', () => {
    function scenario() {
      const setup = createComponent();
      const { component, auth, data } = setup;
      auth.isAdmin = true;
      auth.isAdmninistrator = true;
      component.givenMonth = 7;
      component.givenYear = 2026;
      data.updateEmployeeFieldsForUser = jasmine.createSpy('updateEmployeeFieldsForUser').and.resolveTo();
      const collection = jasmine.createSpy('collection').and.returnValue({ snapshotChanges: () => of([]) });
      (component as any).afs = { collection };
      const source: any = {
        uid: 'original', firstName: 'Mercisse', lastName: 'Tsimba', role: 'Auditrice', status: 'Transféré',
        tempUser: { uid: 'home', firstName: 'Matadikibala' }, tempLocationHolder: 'Matadikibala',
        paymentConfiguredMonthKey: '2026-07', paymentAmount: '100', paymentBankFee: '5',
        paymentIncreaseYears: '10', paymentManualAddition: '2', paymentManualWithdrawal: '4',
        paymentAbsent: '3', paymentNothing: '0', paymentLate: '1', bonusAmount: '7',
        paymentBankProvider: 'Rawbank', paymentCheckVisible: 'true', checkVisible: 'true',
        payments: { '7-20-2026-12-0-0-paiement': '109', '7-21-2026-12-0-0-bonus': '7' },
        receipts: ['home-payment-receipt', ''], paymentsPicturePath: ['home-payment-invoice', 'home-bonus-invoice'],
        dailyPoints: { '7-1-2026': '8' }, totalDailyPoints: { '7-1-2026': '10' },
      };
      const rotation: any = {
        uid: 'rotation', firstName: 'Mercisse', lastName: 'Tsimba', role: 'Auditrice', status: 'Travaille',
        tempUser: { uid: 'upn', firstName: 'UPN' }, tempLocationHolder: 'UPN',
        isRotation: true, canonicalEmployeeId: 'original',
        rotationSourceLocationId: 'home', rotationSourceEmployeeId: 'original',
        paymentAmount: '999', paymentBankProvider: 'Equity', paymentCheckVisible: 'false',
        payments: {}, receipts: [],
        dailyPoints: { '7-1-2026': '8', '7-2-2026': '9' },
        totalDailyPoints: { '7-1-2026': '10', '7-2-2026': '10' },
      };
      const refresh = (records = [source, rotation]) => {
        component.allEmployeesAll = records;
        component.filterAndInitializeEmployees(records, []);
        (component as any).recomputePayrollRowsForAdmin();
      };
      refresh();
      return { ...setup, source, rotation, collection, refresh };
    }

    it('keeps one UPN performance card and one original-site payroll row with original amounts', () => {
      const { component, source, rotation, collection } = scenario();
      expect(component.allEmployees).toEqual([rotation]);
      expect(rotation.tempLocationHolder).toBe('UPN');
      expect(rotation.performancePercentageMonth).toBe('85');
      expect(component.currentPerformancePercent).toBe(85);
      expect(component.payrollRows.length).toBe(1);
      const row = component.payrollRows[0];
      expect(row.employee).toBe(source);
      expect(row.locationLabel).toBe('Matadikibala');
      expect(row.base).toBe(100);
      expect(row.net).toBe(109);
      expect(row.bonusTotal).toBe(7);
      expect(row.bankLabel).toBe('Rawbank');
      expect(component.payrollPaymentVisible(row.employee)).toBeTrue();
      expect(component.totalSalary).toBe('109');
      expect(component.rotationPayrollIssues).toEqual([]);
      expect(collection.calls.mostRecent().args[0]).toBe('users/home/employees/original/auditReceipts');
      expect(rotation.paymentAmount).toBe('999');
      expect(rotation.payments).toEqual({});
    });

    it('uses original signatures, receipts and invoices on both payroll and the rotation card', () => {
      const { component, source, rotation } = scenario();
      expect(rotation.signedPaymentThisMonth).toBeTrue();
      expect(rotation.paidPaymentThisMonth).toBeTrue();
      expect(rotation.signedBonusThisMonth).toBeTrue();
      expect(rotation.paidBonusThisMonth).toBeFalse();
      expect(rotation.lastPaymentSignatureLabelThisMonth).toBe(source.lastPaymentSignatureLabelThisMonth);
      expect(component.rankingPaymentLocationLabel(rotation)).toBe('Matadikibala');
      const row = component.payrollRows[0];
      expect(row.salaryRemaining).toBe(0);
      expect(row.bonusRemaining).toBe(7);
      const payment = component.latestPayrollPaymentHistory(row).find((entry) => entry.kind === 'paiement')!;
      expect(component.payrollHistoryReceiptUrl(row, payment)).toBe('home-payment-receipt');
      expect(component.payrollHistoryInvoiceUrl(row, payment)).toBe('home-payment-invoice');
    });

    it('switches the one payroll row to the current site while retaining amounts, signatures and ranking', async () => {
      const { component, source, rotation, data } = scenario();
      const row = component.payrollRows[0];
      expect(component.payrollLocationSwitch(row)?.targetLabel).toBe('UPN');
      data.switchRotationPayrollLocation = jasmine.createSpy('switchRotationPayrollLocation').and.resolveTo([
        { ownerUid: 'home', employeeUid: 'original', fields: {
          rotationPayrollLocation: { ownerUid: 'upn', employeeUid: 'rotation' },
          payrollSigningDisabled: true, paymentCheckVisible: 'false', checkVisible: 'false' } },
        { ownerUid: 'upn', employeeUid: 'rotation', fields: {
          ...rotationPayrollTransferFields(source), payrollSigningDisabled: false } },
      ]);
      await component.switchPayrollLocation(row);
      expect(data.switchRotationPayrollLocation).toHaveBeenCalledWith(rotation,
        jasmine.arrayContaining([source, rotation]), true);
      expect(component.payrollRows).toHaveSize(1);
      const moved = component.payrollRows[0];
      expect(moved.employee).toBe(rotation);
      expect(moved.locationLabel).toBe('UPN');
      expect(moved.net).toBe(109);
      expect(moved.employee.paidPaymentThisMonth).toBeTrue();
      expect(moved.salaryRemaining).toBe(0);
      expect(component.payrollPaymentVisible(moved.employee)).toBeTrue();
      expect(component.rankingPaymentLocationLabel(rotation)).toBe('UPN');
      expect(component.payrollLocationSwitch(moved)?.targetLabel).toBe('Matadikibala');
      expect(component.payrollLocationSwitch(moved)?.useCurrentLocation).toBeFalse();
      expect(component.payrollRowIsOpen(moved)).toBeTrue();
      expect(component.currentPerformancePercent).toBe(85);
      expect(rotation.isRotation).toBeTrue();
      expect(rotation.rotationSourceEmployeeId).toBe('original');
      const payment = component.latestPayrollPaymentHistory(moved).find((entry) => entry.kind === 'paiement')!;
      expect(component.payrollHistoryReceiptUrl(moved, payment)).toBe('home-payment-receipt');
      expect(component.payrollHistoryInvoiceUrl(moved, payment)).toBe('home-payment-invoice');
      await component.setPayrollPaymentVisible(moved, false);
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('upn', 'rotation', { paymentCheckVisible: 'false' });
    });

    it('leaves payroll and controls at the original site after a failed switch', async () => {
      const { component, source, data } = scenario();
      data.switchRotationPayrollLocation = jasmine.createSpy('switch').and.rejectWith(new Error('offline'));
      await component.switchPayrollLocation(component.payrollRows[0]);
      expect(component.payrollRows[0].employee).toBe(source);
      expect(component.payrollRows[0].locationLabel).toBe('Matadikibala');
      expect(source.paymentCheckVisible).toBe('true');
      expect(source.rotationPayrollLocation).toBeUndefined();
      expect(component.payrollLocationError).toBe('offline');
      expect(component.payrollLocationSavingKey).toBe('');
    });

    it('offers no location switch for ordinary employees or permanent affectations', () => {
      const { component, rotation, refresh } = scenario();
      rotation.isRotation = false;
      refresh([rotation]);
      expect(component.payrollLocationSwitch(component.payrollRows[0])).toBeNull();
    });

    it('ignores stale payment evidence copied into a rotation', () => {
      const { component, source, rotation, refresh } = scenario();
      source.payments = {};
      source.receipts = [];
      rotation.payments = { '7-20-2026-12-0-0-paiement': '999' };
      rotation.receipts = ['stale-copy'];
      refresh();
      expect(rotation.signedPaymentThisMonth).toBeFalse();
      expect(rotation.paidPaymentThisMonth).toBeFalse();
      expect(component.payrollRows[0].salaryRemaining).toBe(109);
      expect(component.latestPayrollPaymentHistory(component.payrollRows[0])).toEqual([]);
    });

    it('selects a payroll period without changing ranking dates or signature badges', () => {
      const { component, source, rotation } = scenario();
      component.payrollMonth = 8;
      component.onPayrollMonthChange();
      expect(component.payrollRows[0].employee.signedPaymentThisMonth).toBeFalse();
      expect(component.givenMonth).toBe(7);
      expect(source.signedPaymentThisMonth).toBeTrue();
      expect(rotation.signedPaymentThisMonth).toBeTrue();
      component.payrollMonth = 7;
      component.onPayrollMonthChange();
      expect(component.payrollRows[0].employee.signedPaymentThisMonth).toBeTrue();
    });

    it('preserves the previous-month rule for legacy payroll signed on days one through five', () => {
      const { component, source, rotation, refresh } = scenario();
      source.payments = { '8-3-2026-12-0-0-paiement': '109' };
      source.receipts = ['receipt'];
      refresh();
      expect(rotation.signedPaymentThisMonth).toBeTrue();
      component.payrollMonth = 8;
      component.onPayrollMonthChange();
      expect(component.payrollRows[0].employee.signedPaymentThisMonth).toBeFalse();
    });

    it('uses the explicit earned month for a payment after day five', () => {
      const { component, source, refresh } = scenario();
      const key = '8-10-2026-12-0-0-paiement';
      source.payments = { [key]: '109' };
      source.paymentPeriods = { [key]: '2026-07' };
      source.receipts = ['receipt'];
      refresh();
      expect(component.payrollRows[0].employee.paidPaymentThisMonth).toBeTrue();
      component.payrollMonth = 8;
      component.onPayrollMonthChange();
      expect(component.payrollRows[0].employee.signedPaymentThisMonth).toBeFalse();
    });

    it('writes payroll edits, bank and visibility controls to the original record only', async () => {
      const { component, source, rotation, data } = scenario();
      const row = component.payrollRows[0];
      component.openPayrollEdit(row);
      component.payrollEditDraft!.base = 130;
      await component.savePayrollEdit(row);
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('home', 'original',
        jasmine.objectContaining({ paymentAmount: '130', paymentConfiguredMonthKey: '2026-07' }));
      await component.setPayrollBank(component.payrollRows[0], 'equity');
      await component.setPayrollPaymentVisible(component.payrollRows[0], false);
      await component.setPayrollBonusVisible(component.payrollRows[0], false);
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('home', 'original', { paymentBankProvider: 'Equity' });
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('home', 'original', { paymentCheckVisible: 'false' });
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('home', 'original', { checkVisible: 'false' });
      expect(data.updateEmployeeFieldsForUser.calls.allArgs().every((args: any[]) => args[0] === 'home' && args[1] === 'original')).toBeTrue();
      expect(source.paymentAmount).toBe('130');
      expect(rotation.paymentAmount).toBe('999');
    });

    it('keeps archived edits and controls on the original employee without replacing the newer draft', async () => {
      const { component, source, rotation } = scenario();
      source.paymentConfiguredMonthKey = '2026-08';
      source.paymentAmount = '150';
      source.payrollMonths = { '2026-07': { paymentConfiguredMonthKey: '2026-07',
        paymentAmount: '100', paymentManualAddition: '7', paymentSignNote: 'Juillet' } };
      component.onPayrollMonthChange();
      const row = component.payrollRows[0];
      expect(row.employee).not.toBe(source);
      expect(row.base).toBe(100);
      component.openPayrollEdit(row);
      component.payrollEditDraft!.base = 110;
      await component.savePayrollEdit(row);
      expect(source.paymentConfiguredMonthKey).toBe('2026-08');
      expect(source.paymentAmount).toBe('150');
      expect(source.payrollMonths!['2026-07'].paymentAmount).toBe('110');
      expect(component.payrollRows[0].base).toBe(110);
      await component.setPayrollBank(component.payrollRows[0], 'equity');
      await component.setPayrollPaymentVisible(component.payrollRows[0], false);
      component.onPayrollMonthChange();
      expect(component.payrollRows[0].bankLabel).toBe('Equity');
      expect(source.paymentCheckVisible).toBe('false');
      expect(component.payrollPaymentVisible(component.payrollRows[0].employee)).toBeFalse();
      expect(rotation.paymentAmount).toBe('999');
    });

    it('attaches a receipt to the original and immediately refreshes badges and payroll totals', async () => {
      const { component, source, rotation, data } = scenario();
      spyOn(window, 'alert');
      source.receipts = ['', ''];
      (component as any).recomputePayrollRowsForAdmin();
      const row = component.payrollRows[0];
      const payment = component.latestPayrollPaymentHistory(row).find((entry) => entry.kind === 'paiement')!;
      const upload = jasmine.createSpy('upload').and.resolveTo({ ref: { getDownloadURL: () => Promise.resolve('new-receipt') } });
      (component as any).storage = { upload };
      component.payrollReceiptTarget = { rowKey: (component as any).payrollRowKey(row), ownerUid: 'home', employeeUid: 'original', sourceIndex: payment.sourceIndex };
      await component.onPayrollReceiptFileSelected(
        { item: () => new File(['receipt'], 'receipt.png', { type: 'image/png' }) } as unknown as FileList
      );
      expect(data.updateEmployeeFieldsForUser).toHaveBeenCalledWith('home', 'original', { receipts: ['new-receipt', ''] });
      expect(rotation.receipts).toEqual([]);
      expect(rotation.paidPaymentThisMonth).toBeTrue();
      expect(component.payrollRows[0].salaryRemaining).toBe(0);
      expect(component.totalPayrollSalaryPaidPeople).toBe(1);
    });

    it('flags a missing original and excludes it from payroll without hiding its performance', () => {
      const { component, source, rotation, refresh } = scenario();
      refresh([rotation]);
      expect(component.allEmployees).toEqual([rotation]);
      expect(rotation.performancePercentageMonth).toBe('85');
      expect(component.payrollRows).toEqual([]);
      expect(component.totalSalary).toBe('0');
      expect(component.rotationPayrollIssues).toEqual([{ employee: rotation, issue: 'missing-source' }]);
      expect(component.rankingPaymentLocationLabel(rotation)).toBe('source à vérifier');
      expect(rotation.signedPaymentThisMonth).toBeFalse();
      refresh([source, rotation]);
      expect(component.rotationPayrollIssues).toEqual([]);
      expect(component.payrollRows[0].employee).toBe(source);
      expect(rotation.signedPaymentThisMonth).toBeTrue();
    });

    it('keeps the original payroll authority across successive rotations', () => {
      const { component, source, rotation, refresh } = scenario();
      rotation.status = 'Transféré';
      const latest = { ...rotation, uid: 'latest', status: 'Travaille',
        tempUser: { uid: 'third', firstName: 'Third site' }, tempLocationHolder: 'Third site',
        rotationSourceLocationId: 'upn', rotationSourceEmployeeId: 'rotation' };
      refresh([source, rotation, latest]);
      expect(component.allEmployees).toEqual([latest]);
      expect(component.payrollRows.length).toBe(1);
      expect(component.payrollRows[0].employee).toBe(source);
      expect(component.rankingPaymentLocationLabel(latest)).toBe('Matadikibala');
      expect(latest.signedPaymentThisMonth).toBeTrue();
      expect(component.currentPerformancePercent).toBe(85);
    });

    it('flags ambiguous legacy sources while continuing to pay ordinary employees', () => {
      const { component, source, rotation, refresh } = scenario();
      delete rotation.canonicalEmployeeId;
      delete rotation.rotationSourceEmployeeId;
      const duplicate = { ...source, uid: 'duplicate' };
      const ordinary = { ...source, uid: 'ordinary', firstName: 'Other', status: 'Travaille' };
      refresh([source, duplicate, rotation, ordinary]);
      expect(component.payrollRows.length).toBe(1);
      expect(component.payrollRows[0].employee).toBe(ordinary);
      expect(component.rotationPayrollIssues).toEqual([{ employee: rotation, issue: 'ambiguous-source' }]);
      expect(component.allEmployees).toContain(rotation);
      expect(rotation.signedPaymentThisMonth).toBeFalse();
    });

    it('leaves ordinary employees and permanent affectations on their current payment records', () => {
      const { component, source, rotation, refresh } = scenario();
      const ordinary = { ...rotation, uid: 'ordinary', isRotation: false, canonicalEmployeeId: undefined,
        rotationSourceEmployeeId: undefined, rotationSourceLocationId: undefined, firstName: 'Ordinary' };
      const affectation = { ...rotation, uid: 'affectation', isRotation: false, status: 'Travaille' };
      // An inactive former record remains available for grouping/history.
      source.status = 'Quitté';
      refresh([source, affectation, ordinary]);
      expect(component.payrollRows.map((row) => row.employee)).toContain(affectation);
      expect(component.payrollRows.map((row) => row.employee)).toContain(ordinary);
      expect(component.payrollRows.map((row) => row.employee)).not.toContain(source);
      expect(component.rotationPayrollIssues).toEqual([]);
      expect(component.payrollRows.every((row) => row.locationLabel === 'UPN')).toBeTrue();
    });
  });

  it('shows one rotation row and computes legacy performance once per person', () => {
    const { component } = createComponent();
    const auditSite = { uid: 'audit-site', firstName: 'Audit' } as any;
    const upnSite = { uid: 'upn-site', firstName: 'UPN' } as any;
    const sourceEmployee = {
      uid: 'audit-employee',
      firstName: 'Alice',
      lastName: 'Test',
      phoneNumber: '+243 999 000 111',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      dailyPoints: { '7-1-2026': '8' },
      totalDailyPoints: { '7-1-2026': '10' },
      tempUser: auditSite,
    } as any;
    const rotationEmployee = {
      uid: 'upn-rotation',
      firstName: 'Alice',
      lastName: 'Test',
      phoneNumber: '+243 999 000 111',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      isRotation: true,
      rotationSourceLocationId: 'audit-site',
      rotationSourceEmployeeId: 'audit-employee',
      canonicalEmployeeId: 'audit-employee',
      dailyPoints: { '7-1-2026': '8', '7-2-2026': '9' },
      totalDailyPoints: { '7-1-2026': '10', '7-2-2026': '10' },
      tempUser: upnSite,
    } as any;
    const manager = {
      uid: 'upn-manager',
      firstName: 'Manager',
      role: 'Manager',
      status: 'Travaille',
      performancePercentageMonth: '100',
      dailyPoints: { '7-1-2026': '10' },
      totalDailyPoints: { '7-1-2026': '10' },
      tempUser: upnSite,
    } as any;

    component.givenMonth = 7;
    component.givenYear = 2026;
    component.filterAndInitializeEmployees(
      [sourceEmployee, rotationEmployee, manager],
      []
    );

    expect(
      component.allEmployees.filter((employee) =>
        ['audit-employee', 'upn-rotation'].includes(employee.uid || '')
      ).map((employee) => employee.uid)
    ).toEqual(['upn-rotation']);
    expect(rotationEmployee.performancePercentageMonth).toBe('85');
    expect(manager.performancePercentageMonth).toBe('90');
    expect(component.averagePerformancePercentage).toBe('90');
    expect(component.currentPerformancePercent).toBe(90);
  });

  it('independent expected-only day lowers employee, manager and global performance without any payment', () => {
    const {component} = createComponent();
    const site = {uid: 'site', firstName: 'UPN', pointExpectationSince: '7-22-2026'} as any;
    const auditor = {uid: 'auditor', firstName: 'Mercisse', role: 'Auditrice', status: 'Travaille', tempUser: site,
      dailyPoints: {'7-22-2026': '10'}, totalDailyPoints: {'7-22-2026': '0'},
      expectedPointsSince: '7-22-2026', expectedPoints: {'7-22-2026': 10, '7-23-2026': 10}} as any;
    const manager = {uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site, dailyPoints: {},
      expectedPointsSince: '7-22-2026', expectedPoints: {'7-22-2026': 0, '7-23-2026': 0}} as any;
    component.givenMonth = 7;
    component.givenYear = 2026;
    component.filterAndInitializeEmployees([auditor, manager], []);
    expect(auditor.performancePercentageMonth).toBe('50');
    expect(manager.performancePercentageMonth).toBe('50');
    expect(component.currentPerformancePercent).toBe(50);
    expect(component.habitualPerformanceIncomplete).toBeFalse();
  });

  it('inactive assignments count for the manager and global score, but not the public employee list', () => {
    const { component } = createComponent();
    const site = {uid: 'site', firstName: 'UPN', pointExpectationSince: '7-23-2026'} as any;
    const active = {uid: 'active', role: 'Agent Marketing', status: 'Travaille', tempUser: site,
      dailyPoints: {'7-23-2026': '5'}, expectedPoints: {'7-23-2026': 5}} as any;
    const inactive = {uid: 'inactive', role: 'Agent Marketing', status: 'Quitté', tempUser: site,
      dateLeft: '7-1-2026', dailyPoints: {}, expectedPoints: {'7-23-2026': 7}} as any;
    const manager = {uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site,
      dailyPoints: {}, expectedPoints: {'7-23-2026': 0}} as any;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const records = [active, inactive, manager];
    component.allEmployeesAll = records;
    component.filterAndInitializeEmployees(records, []);
    expect(active.performancePercentageMonth).toBe('100');
    // Preserve the existing ranking's floor-to-integer display policy.
    expect(manager.performancePercentageMonth).toBe('41');
    expect(component.currentPerformancePercent).toBe(41);
    expect((component as any).monthlyPerformanceByOwner.get('site')).toEqual({earned: 5, possible: 12});
    expect(component.habitualPerformanceIncomplete).toBeFalse();
    expect(component.allEmployees.map(employee => employee.uid)).not.toContain('inactive');
    inactive.dailyPoints['7-23-2026'] = '7';
    component.filterAndInitializeEmployees(records, []);
    expect(manager.performancePercentageMonth).toBe('100');
    expect(component.currentPerformancePercent).toBe(100);
    delete inactive.expectedPoints['7-23-2026'];
    component.filterAndInitializeEmployees(records, []);
    expect(active.performancePercentageMonth).toBe('100');
    expect(manager.performancePercentageMonth).toBe('');
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.habitualPerformanceIncomplete).toBeTrue();
  });

  it('restored vacation zero unblocks the total while retaining work from before vacation', () => {
    const {component} = createComponent();
    const site = {uid: 'site', firstName: 'UPN', pointExpectationSince: '7-22-2026'} as any;
    const active = {uid: 'active', role: 'Agent Marketing', status: 'Travaille', tempUser: site,
      dailyPoints: {'7-22-2026': '5'}, expectedPoints: {'7-22-2026': 10, '7-23-2026': 10}} as any;
    const vacation = {uid: 'vacation', role: 'Agent Marketing', status: 'Vacance', tempUser: site,
      dailyPoints: {'7-22-2026': '5'}, expectedPoints: {'7-22-2026': 5}} as any;
    const manager = {uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site,
      expectedPoints: {'7-22-2026': 0, '7-23-2026': 0}} as any;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const records = [active, vacation, manager];
    component.allEmployeesAll = records;
    component.filterAndInitializeEmployees(records, []);
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.habitualPerformanceIncomplete).toBeTrue();
    vacation.expectedPoints['7-23-2026'] = 0;
    component.filterAndInitializeEmployees(records, []);
    expect(component.currentPerformancePercent).toBe(40);
    expect(manager.performancePercentageMonth).toBe('40');
    expect(component.habitualPerformanceIncomplete).toBeFalse();
    expect(component.allEmployees.map(employee => employee.uid)).not.toContain('vacation');
    expect((component as any).monthlyPerformanceByOwner.get('site')).toEqual({earned: 10, possible: 25});
  });

  it('missing capture cannot be excluded from the global average leaving a misleading high score', () => {
    const {component} = createComponent();
    const site = {uid: 'site', firstName: 'UPN', pointExpectationSince: '7-22-2026'} as any;
    const auditor = {uid: 'auditor', role: 'Auditrice', status: 'Travaille', tempUser: site,
      dailyPoints: {'7-22-2026': '10'}, totalDailyPoints: {'7-22-2026': '10'},
      expectedPointsSince: '7-22-2026', expectedPoints: {'7-22-2026': 10}} as any;
    const manager = {uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site,
      expectedPointsSince: '7-22-2026', expectedPoints: {'7-22-2026': 0, '7-23-2026': 0}} as any;
    component.givenMonth = 7;
    component.givenYear = 2026;
    component.filterAndInitializeEmployees([auditor, manager], []);
    expect(auditor.performancePercentageMonth).toBe('');
    expect(manager.performancePercentageMonth).toBe('');
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.habitualPerformanceIncomplete).toBeTrue();
  });

  it('shows unavailable performance as a dash instead of a false zero', () => {
    const { component } = createComponent();
    component.filterAndInitializeEmployees(
      [
        {
          uid: 'no-data',
          role: 'Agent Marketing',
          status: 'Travaille',
          dailyPoints: {},
          totalDailyPoints: {},
          tempUser: { uid: 'site-a' },
        } as any,
      ],
      []
    );

    expect(component.averagePerformancePercentage).toBe('');
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.performanceEmployees).toEqual([]);
    expect(component.excludedEmployees.map((employee) => employee.uid)).toEqual([
      'no-data',
    ]);
  });

  it('keeps a manager visible and includes former monthly contributors in the site and global percentages', () => {
    jasmine.clock().mockDate(new Date(2026, 8, 16));
    const { component } = createComponent();
    const site = { uid: 'delvaux-site', firstName: 'Delvaux' } as any;
    const formerEmployee = {
      uid: 'former-employee',
      firstName: 'Former',
      role: 'Agent Marketing',
      status: 'Quitté',
      dailyPoints: { '9-1-2026': '3.9' },
      totalDailyPoints: { '9-1-2026': '13' },
      tempUser: site,
    } as any;
    const manager = {
      uid: 'esther-manager',
      firstName: 'Esther',
      lastName: 'Thuadi Mvumbi',
      role: 'Manager',
      status: 'Travaille',
      dailyPoints: { '9-1-2026': '1.2' },
      totalDailyPoints: { '9-1-2026': '9' },
      tempUser: site,
    } as any;

    component.givenMonth = 9;
    component.givenYear = 2026;
    component.allEmployeesAll = [formerEmployee, manager];
    component.filterAndInitializeEmployees(component.allEmployeesAll, []);

    expect(manager.performancePercentageMonth).toBe('23');
    expect(
      component.performanceEmployees.map((employee) => employee.uid)
    ).toEqual(['esther-manager']);
    expect(component.averagePerformancePercentage).toBe('23');
    expect(component.currentPerformancePercent).toBe(23);
  });

  it('combines source and rotation payment totals into one monthly row', async () => {
    const { component, data } = createComponent();
    const auditSite = { uid: 'audit-site', firstName: 'Audit' } as any;
    const upnSite = { uid: 'upn-site', firstName: 'UPN' } as any;
    const sourceEmployee = {
      uid: 'audit-employee',
      firstName: 'Alice',
      lastName: 'Test',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      dailyPoints: {},
      totalDailyPoints: {},
      tempUser: auditSite,
    } as any;
    const rotationEmployee = {
      uid: 'upn-rotation',
      firstName: 'Alice',
      lastName: 'Test',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      isRotation: true,
      rotationSourceLocationId: 'audit-site',
      rotationSourceEmployeeId: 'audit-employee',
      canonicalEmployeeId: 'audit-employee',
      dailyPoints: {},
      totalDailyPoints: {},
      tempUser: upnSite,
    } as any;
    component.givenMonth = 7;
    component.givenYear = 2026;
    component.allEmployeesAll = [sourceEmployee, rotationEmployee];
    component.filterAndInitializeEmployees(component.allEmployeesAll, []);
    data.getEmployeePaymentHistoryForMonth.and.resolveTo([
      { ownerUid: 'audit-site', employeeUid: 'audit-employee', dayKey: '7-1-2026', total: 100000, count: 1 },
      { ownerUid: 'upn-site', employeeUid: 'upn-rotation', dayKey: '7-2-2026', total: 200000, count: 2 },
    ]);

    await (component as any).loadMonthlyTotalsForEmployees();

    expect(component.paidEmployeesMonth.map((employee) => employee.uid)).toEqual([
      'upn-rotation',
    ]);
    expect(component.paidEmployeesMonth[0]._monthTotal).toBe(300000);
    expect(component.paidEmployeesMonth[0]._monthCount).toBe(3);
    expect(component.totalMonthlyAmount).toBe(300000);
    component.openRankingDetails(rotationEmployee); jasmine.clock().tick(0);
    expect(component.rankingDetails!.summary!.ranks).toEqual([{ rank: 1, days: 2 }]);
    expect(data.getEmployeeDayTotalsForDay).not.toHaveBeenCalled();
    component.closeRankingDetails();
  });

  it('computes and caches the global amount performance from all sites', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7;
    component.givenYear = 2026;

    const siteA = {
      uid: 'site-a',
      dailyReimbursement: {
        '7-1-2026': '300',
        '7-2-2026': '200',
      },
    } as any;
    const siteB = {
      uid: 'site-b',
      dailyReimbursement: { '7-1-2026': '100' },
    } as any;
    component.allUsers = [siteA, siteB];
    component.allEmployeesAll = [
      { uid: 'employee-a', tempUser: siteA },
      { uid: 'employee-b', tempUser: siteB },
    ] as any;

    const fetchSpy = spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.callFake((_ownerUid: string, employeeUid: string) =>
      Promise.resolve(
        employeeUid === 'employee-a'
          ? [
              {
                dayKey: '7-1-2026',
                expected: 400,
                total: 300,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
              {
                dayKey: '7-2-2026',
                expected: 300,
                total: 200,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
            ]
          : [
              {
                dayKey: '7-1-2026',
                expected: 200,
                total: 100,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
            ]
      )
    );

    await component.setPerformanceMetricMode('amount');
    await component.setPerformanceMetricMode('amount');

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 600,
        expectedFc: 900,
        percent: 66.66666666666666,
        reconciliationDifferenceFc: 0,
        status: 'ready',
      })
    );
    expect(component.currentPerformancePercent).toBeCloseTo(66.67, 2);
  });

  it('includes today for every role and joins overlapping amount calculations', async () => {
    const { component, auth } = createComponent();
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    auth.isAdmin = true;
    component.givenMonth = 12; component.givenYear = 2026;
    const site = { uid: 'matadi', dailyReimbursement: { '12-1-2026': '70000', '12-2-2026': '50000' } };
    const manager = { uid: 'naomie', role: 'Manager', status: 'Travaille', tempUser: site };
    const agent = { uid: 'elise', role: 'Agent Marketing', status: 'Travaille', tempUser: site };
    component.allUsers = [site]; component.allEmployeesAll = [manager, agent];
    component.filterAndInitializeEmployees(component.allEmployeesAll, []);
    const fetch = spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.callFake(async (_owner: string, employee: string) => [
      { dayKey: '12-1-2026', expected: employee === 'naomie' ? 175000 : 122500, total: employee === 'naomie' ? 70000 : 0, expectedPresent: true, totalPresent: true },
      { dayKey: '12-2-2026', expected: employee === 'naomie' ? 147500 : 460000, total: employee === 'naomie' ? 50000 : 0, expectedPresent: true, totalPresent: true },
    ]);
    await Promise.all([component.setPerformanceMetricMode('amount'), component.setPerformanceMetricMode('amount')]);
    const summary = component.employeeAmountPerformanceSummary(manager)!;
    expect(summary.expectedFc).toBe(905000); expect(summary.collectedFc).toBe(120000);
    expect(summary.percent).toBeCloseTo(120000 / 905000 * 100);
    expect(component.amountPerformancePeriodLabel).toContain('2 décembre 2026');
    expect(fetch).toHaveBeenCalledTimes(2);
    const key = (component as any).amountPerformanceCacheKey();
    jasmine.clock().mockDate(new Date('2026-12-02T23:00:01Z'));
    expect((component as any).amountPerformanceCacheKey()).not.toBe(key);
  });

  it('keeps a site manager’s expected workloads when a colleague is represented at a rotation site', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7; component.givenYear = 2026;
    const site = { uid: 'site-a', dailyReimbursement: { '7-1-2026': '150' } };
    const rotationSite = { uid: 'site-b', dailyReimbursement: {} };
    const manager = { uid: 'manager', role: 'Manager', status: 'Travaille', tempUser: site };
    const source = { uid: 'source', canonicalEmployeeId: 'source', role: 'Agent Marketing', status: 'Travaille', tempUser: site };
    const rotation = { ...source, uid: 'rotation', isRotation: true, tempUser: rotationSite, rotationSourceEmployeeId: 'source', rotationSourceLocationId: 'site-a' };
    component.allUsers = [site, rotationSite];
    component.allEmployeesAll = [manager, source, rotation];
    component.filterAndInitializeEmployees(component.allEmployeesAll, []);
    spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.callFake(async (_owner: string, employeeUid: string) => [
      { dayKey: '7-1-2026', total: 50, expected: employeeUid === 'manager' ? 100 : employeeUid === 'source' ? 200 : 400, expectedPresent: true, totalPresent: true },
    ]);
    await component.setPerformanceMetricMode('amount');
    const summary = component.employeeAmountPerformanceSummary(manager);
    expect(summary?.expectedFc).toBe(300);
    expect(summary?.collectedFc).toBe(150);
    expect(summary?.percent).toBe(50);
  });

  it('deduplicates rotation history in global amount performance', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const auditSite = {
      uid: 'audit-site',
      firstName: 'Audit',
      dailyReimbursement: { '7-1-2026': '50' },
    } as any;
    const upnSite = {
      uid: 'upn-site',
      firstName: 'UPN',
      dailyReimbursement: { '7-2-2026': '100' },
    } as any;
    const sourceEmployee = {
      uid: 'audit-employee',
      firstName: 'Alice',
      lastName: 'Test',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      dailyPoints: {},
      totalDailyPoints: {},
      tempUser: auditSite,
    } as any;
    const rotationEmployee = {
      uid: 'upn-rotation',
      firstName: 'Alice',
      lastName: 'Test',
      paymentCode: 'ALICE-01',
      role: 'Agent Marketing',
      status: 'Travaille',
      isRotation: true,
      rotationSourceLocationId: 'audit-site',
      rotationSourceEmployeeId: 'audit-employee',
      canonicalEmployeeId: 'audit-employee',
      dailyPoints: {},
      totalDailyPoints: {},
      tempUser: upnSite,
    } as any;
    component.allUsers = [auditSite, upnSite];
    component.allEmployeesAll = [sourceEmployee, rotationEmployee];
    component.filterAndInitializeEmployees(component.allEmployeesAll, []);
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.callFake((_ownerUid: string, employeeUid: string) =>
      Promise.resolve(
        employeeUid === 'audit-employee'
          ? [
              {
                dayKey: '7-1-2026',
                expected: 100,
                total: 50,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
            ]
          : [
              {
                dayKey: '7-1-2026',
                expected: 100,
                total: 50,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
              {
                dayKey: '7-2-2026',
                expected: 100,
                total: 100,
                expectedPresent: true,
                totalPresent: true,
                employeeUid,
              },
            ]
      )
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 150,
        expectedFc: 200,
        percent: 75,
      })
    );
    expect(component.currentPerformancePercent).toBe(75);
  });

  it('uses site totals as the global numerator and exposes reconciliation gaps', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const site = {
      uid: 'site-a',
      dailyReimbursement: { '7-1-2026': '600' },
    } as any;
    component.allUsers = [site];
    component.allEmployeesAll = [
      { uid: 'employee-a', tempUser: site },
    ] as any;
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.resolveTo([
      {
        dayKey: '7-1-2026',
        expected: 900,
        total: 550,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-a',
      },
    ]);

    await component.setPerformanceMetricMode('amount');

    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 600,
        expectedFc: 900,
        reconciliationDifferenceFc: 50,
        status: 'partial',
      })
    );
  });

  it('switches every employee row to amount performance and keeps managers site-scoped', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const site = {
      uid: 'site-a',
      dailyReimbursement: { '7-1-2026': '400' },
    } as any;
    const manager = {
      uid: 'manager-a',
      role: 'Manager',
      performancePercentageMonth: '90',
      tempUser: site,
    } as any;
    const employee = {
      uid: 'employee-a',
      role: 'Agent Marketing',
      performancePercentageMonth: '20',
      tempUser: site,
    } as any;
    component.allUsers = [site];
    component.allEmployees = [manager, employee];
    component.allEmployeesAll = [manager, employee];
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.callFake((_ownerUid: string, employeeUid: string) =>
      Promise.resolve([
        employeeUid === 'manager-a'
          ? {
              dayKey: '7-1-2026',
              expected: 200,
              total: 100,
              expectedPresent: true,
              totalPresent: true,
              employeeUid,
            }
          : {
              dayKey: '7-1-2026',
              expected: 400,
              total: 300,
              expectedPresent: true,
              totalPresent: true,
              employeeUid,
            },
      ])
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.employeePerformancePercent(employee)).toBe(75);
    expect(component.employeePerformancePercent(manager)).toBeCloseTo(
      66.67,
      2
    );
    expect(component.employeeAmountPerformanceScopeLabel(employee)).toBe(
      'Individuel'
    );
    expect(component.employeeAmountPerformanceScopeLabel(manager)).toBe(
      'Total du site'
    );
    expect(component.performanceEmployees.map((item) => item.uid)).toEqual([
      'employee-a',
      'manager-a',
    ]);
  });

  it('uses site totals for the sole active agent when their manager has left', async () => {
    const { component, auth } = createComponent();
    auth.isAdmin = true;
    component.givenMonth = 7;
    component.givenYear = 2026;
    const site = {
      uid: 'site-beverly',
      dailyReimbursement: { '7-1-2026': 412500 },
    } as any;
    const beverly = {
      uid: 'beverly',
      firstName: 'Beverly',
      lastName: 'Nzuzi',
      role: 'Agent Marketing',
      status: 'Travaille',
      tempUser: site,
    } as any;
    const formerManager = {
      uid: 'former-manager',
      role: 'Manager',
      status: 'Ne travaille plus',
      tempUser: site,
    } as any;
    component.allUsers = [site];
    component.allEmployees = [beverly];
    component.allEmployeesAll = [beverly, formerManager];
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.callFake((_ownerUid: string, employeeUid: string) =>
      Promise.resolve([
        {
          dayKey: '7-1-2026',
          expected: 280000,
          total: employeeUid === 'beverly' ? 412500 : 0,
          expectedPresent: true,
          totalPresent: true,
          employeeUid,
        },
      ])
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.employeeAmountPerformanceSummary(beverly)).toEqual(
      jasmine.objectContaining({
        collectedFc: 412500,
        expectedFc: 560000,
        percent: 73.66071428571429,
      })
    );
    expect(component.employeeAmountPerformanceScopeLabel(beverly)).toBe(
      'Total du site'
    );
  });

  it('invalidates amount performance when active site membership changes', () => {
    const { component } = createComponent();
    const site = { uid: 'site-a' } as any;
    const employee = {
      uid: 'employee-a',
      role: 'Agent Marketing',
      tempUser: site,
    } as any;
    const manager = {
      uid: 'manager-a',
      role: 'Manager',
      tempUser: site,
    } as any;
    component.allUsers = [site];
    component.allEmployeesAll = [employee, manager];
    component.allEmployees = [employee, manager];
    const teamCacheKey = (component as any).amountPerformanceCacheKey();

    component.allEmployees = [employee];
    const soleEmployeeCacheKey = (component as any)
      .amountPerformanceCacheKey();

    expect(soleEmployeeCacheKey).not.toBe(teamCacheKey);
  });

  it('includes former and vacationing employees only in the trophy history map', () => {
    const { component } = createComponent();
    const activeEmployee = {
      uid: 'active',
      firstName: 'Active',
      lastName: 'Employee',
      status: 'Travaille',
      bestEmployeeTrophies: [{ month: '1', year: '2026' }],
    } as any;
    const formerEmployee = {
      uid: 'former',
      firstName: 'Former',
      lastName: 'Employee',
      status: 'Ne travaille plus',
      bestTeamTrophies: [{ month: '2', year: '2025' }],
    } as any;
    const vacationingEmployee = {
      uid: 'vacation',
      firstName: 'Vacation',
      lastName: 'Employee',
      status: 'Vacances',
      bestEmployeeTrophies: [{ month: '3', year: '2024' }],
    } as any;
    const formerDuplicateOfActive = {
      uid: 'active-old-record',
      firstName: 'Active',
      lastName: 'Employee',
      status: 'Ne travaille plus',
      bestEmployeeTrophies: [{ month: '1', year: '2026' }],
      bestTeamTrophies: [{ month: '4', year: '2025' }],
    } as any;

    component.allEmployees = [activeEmployee];
    component.allEmployeesAll = [
      formerDuplicateOfActive,
      activeEmployee,
      formerEmployee,
      vacationingEmployee,
    ];

    expect(
      component.trophyHeatmapTiles.map((tile) => tile.employee.uid)
    ).toEqual(jasmine.arrayWithExactContents(['active', 'former', 'vacation']));
    expect(component.trophyHeatmapStats.employeesWithTrophies).toBe(3);
    expect(component.allEmployees).toEqual([activeEmployee]);
    const activeTile = component.trophyHeatmapTiles.find(
      (tile) => tile.employee.uid === 'active'
    );
    expect(activeTile?.total).toBe(2);
  });

  it('refreshes Ruth’s November payroll when management thresholds arrive after employees', () => {
    jasmine.clock().mockDate(new Date('2026-11-30T12:00:00Z'));
    const { component, auth } = createComponent();
    auth.isAdmninistrator = true;
    const visible = new BehaviorSubject(600000);
    const deduction = new BehaviorSubject(600000);
    auth.weeklyPaymentTarget$ = visible.asObservable();
    auth.weeklyDeductionTarget$ = deduction.asObservable();
    auth.resolveWeeklyPaymentTargetForDate.and.callFake(() => visible.value);
    auth.resolveWeeklyDeductionTargetForDate.and.callFake(() => deduction.value);
    const ruth: any = {
      uid: 'ruth', firstName: 'Ruth', lastName: 'Luyeye', role: 'Manager',
      paymentConfiguredMonthKey: '2026-10', paymentAmount: '100', paymentBankFee: '8', paymentIncreaseYears: '20',
      tempUser: { uid: 'masangambila', firstName: 'Masangambila', dailyReimbursement: {
        '11-2-2026': '45000', '11-3-2026': '90000', '11-4-2026': '55000',
        '11-5-2026': '85500', '11-6-2026': '100500', '11-7-2026': '234500',
        '11-9-2026': '5000', '11-10-2026': '82000', '11-11-2026': '25000',
        '11-12-2026': '25000', '11-13-2026': '52500', '11-14-2026': '410500',
        '11-16-2026': '10000', '11-17-2026': '5000', '11-18-2026': '5000',
        '11-19-2026': '22500', '11-20-2026': '150000', '11-21-2026': '208000',
        '11-23-2026': '10000', '11-24-2026': '25500', '11-25-2026': '5000',
        '11-26-2026': '50000', '11-27-2026': '75000', '11-28-2026': '236000',
      } },
    };
    component.allEmployees = [ruth];
    component.allEmployeesAll = [ruth];
    spyOn<any>(component, 'loadEmployeeCreditTransportReceiptsForPayroll');
    (component as any).observePayrollTargetSettings();
    expect(component.payrollRows[0].objective).toBe(4);
    expect(component.payrollRows[0].objectiveBonus).toBe(2);
    expect(component.payrollRows[0].net).toBe(126);
    visible.next(1200000);
    deduction.next(900000);
    const row = component.payrollRows[0];
    expect(row.objectiveDeductions.map((item) => item.amount)).toEqual([3, 3, 5, 5]);
    expect(row.objective).toBe(16);
    expect(row.objectiveBonus).toBe(0);
    expect(row.net).toBe(112);
    expect(ruth.paymentConfiguredMonthKey).toBe('2026-10');
    (component as any).observePayrollTargetSettings();
    expect(visible.observers.length).toBe(1);
    expect(deduction.observers.length).toBe(1);
    component.ngOnDestroy();
    expect(visible.observers.length).toBe(0);
    expect(deduction.observers.length).toBe(0);
  });

  it('applies 900K deductions and a separate 1.2M bonus minimum to all November teams', () => {
    jasmine.clock().mockDate(new Date('2026-11-30T12:00:00Z'));
    const { component } = createComponent();
    const teams = [
      { name: 'Pumbu', weeks: [1132500, 1034500, 935500, 1011250], expected: 0 },
      { name: 'Badiadingi', weeks: [196500, 170000, 230000, 239500], expected: 30 },
      { name: 'Masangambila', weeks: [610500, 600000, 400500, 401500], expected: 16 },
      { name: 'Regi', weeks: [125000, 195000, 55000, 176000], expected: 33 },
      { name: 'Barre', weeks: [245000, 240000, 206000, 216250], expected: 28 },
      { name: 'Matadikibala', weeks: [800000, 1047500, 717500, 700000], expected: 5 },
      { name: 'Delvaux', weeks: [546000, 481500, 107500, 480000], expected: 22 },
      { name: 'Mitendi', weeks: [220000, 278000, 250500, 324500], expected: 27 },
      { name: 'UPN', weeks: [89000, 65000, 40000, 155000], expected: 35 },
    ];
    teams.forEach((team) => {
      const row = (component as any).buildPayrollBreakdownRow({ role: 'Manager',
        tempUser: { dailyReimbursement: Object.fromEntries(team.weeks.map((total, index) =>
          [`11-${2 + index * 7}-2026`, total])) } });
      expect(row.objective).withContext(team.name).toBe(team.expected);
      expect(row.objectiveBonus).withContext(team.name).toBe(0);
    });
  });

  it('keeps the visible objective but calculates payroll from the internal threshold', () => {
    const { component, compute } = createComponent();
    component.payrollMonth = 6;
    component.payrollYear = 2026;
    const owner = {
      dailyReimbursement: {
        '6-1-2026': 700000,
      },
    };
    const employee = { tempUser: owner } as any;

    const adjustments = (component as any)
      .computePayrollWeeklyObjectiveAdjustments(employee);
    const week = adjustments.deductions.find(
      (item: any) => item.end === '2026-06-07'
    );

    expect(week).toEqual(
      jasmine.objectContaining({
        weeklyTotalFc: 700000,
        weeklyTargetFc: 1200000,
        weeklyDeductionTargetFc: 900000,
        amount: 2,
      })
    );
    expect(compute.computeWeeklyObjectiveDeductionUsd).toHaveBeenCalledWith(
      700000,
      900000
    );
  });

  it('does not add a bonus at 901K when the global visible minimum is 1.2M', () => {
    const { component, auth, compute } = createComponent();
    component.givenMonth = 7;
    component.givenYear = 2026;
    const owner = {
      weeklyPaymentTargetFc: 900000,
      dailyReimbursement: {
        '7-13-2026': 901000,
      },
    };
    const employee = { tempUser: owner } as any;

    const adjustments = (component as any)
      .computePayrollWeeklyObjectiveAdjustments(employee);

    expect(
      adjustments.bonuses.some(
        (item: any) => item.end === '2026-07-19'
      )
    ).toBeFalse();
    expect(compute.computeWeeklyObjectiveBonusUsd).toHaveBeenCalledWith(
      901000,
      1200000
    );
    expect(auth.resolveWeeklyPaymentTargetForDate).toHaveBeenCalledWith(
      '7-13-2026'
    );
  });

  it('defaults only payroll to November during the December grace period', () => {
    jasmine.clock().mockDate(new Date('2026-12-01T10:00:00Z'));
    const { component } = createComponent();
    expect(component.payrollMonth).toBe(11);
    expect(component.payrollYear).toBe(2026);
    expect(component.givenMonth).toBe(12);
    expect(component.presenceMonth).toBe(12);
    const row = (component as any).buildPayrollBreakdownRow({
      paymentConfiguredMonthKey: '2026-11', paymentAmount: '100', paymentManualAddition: '7',
      paymentSignNote: 'Novembre', paymentAbsent: '3',
      paymentObjectiveWeekBonuses: [{ start: '2026-11-16', end: '2026-11-22', amount: 4 }],
      paymentObjectiveWeekBonusTotal: '4',
    });
    expect(row.configured).toBeTrue();
    expect(row.net).toBe(108);
    expect(row.employee.paymentSignNote).toBe('Novembre');
  });

  it('reads archived payroll amounts after the active draft has moved on', () => {
    jasmine.clock().mockDate(new Date('2027-01-06T10:00:00Z'));
    const { component } = createComponent();
    expect(component.payrollMonth).toBe(1);
    component.payrollMonth = 12;
    component.payrollYear = 2026;
    const row = (component as any).buildPayrollBreakdownRow({
      paymentConfiguredMonthKey: '2027-01', paymentAmount: '150', paymentBankFee: '10',
      payrollMonths: { '2026-12': { paymentConfiguredMonthKey: '2026-12',
        paymentAmount: '100', paymentBankFee: '5', paymentManualAddition: '7', paymentAbsent: '3' } },
    });
    expect(row.net).toBe(109);
    expect(row.configured).toBeTrue();
    expect(row.employee.paymentAmount).toBe('100');
    expect(component.givenMonth).toBe(1);
  });

  it('matches the employee page salary and bonus totals for the same saved draft', () => {
    const { component, auth, compute } = createComponent();
    component.givenMonth = 7;
    component.givenYear = 2026;
    const employee: any = {
      uid: 'employee-1',
      firstName: 'Test',
      lastName: 'Employé',
      role: 'Agent Marketing',
      paymentConfiguredMonthKey: '2026-07',
      paymentAmount: '100',
      paymentBankFee: '5',
      paymentIncreaseYears: '10',
      paymentManualAddition: '3',
      paymentManualWithdrawal: '4',
      paymentAbsent: '3',
      paymentNothing: '0',
      paymentLate: '1',
      paymentObjectiveWeekDeductionTotal: '99',
      paymentObjectiveWeekDeductions: [
        { start: '2026-07-06', end: '2026-07-12', amount: 2 },
      ],
      paymentObjectiveWeekBonusTotal: '99',
      paymentObjectiveWeekBonuses: [
        {
          start: '2026-07-13',
          end: '2026-07-19',
          amount: 2,
          weeklyTotalFc: 1300000,
          weeklyTargetFc: 1200000,
        },
      ],
      paymentObjectiveWeekBonusesManuallyAdjusted: true,
      bonusAmount: '7',
      bestTeamBonusAmount: '2',
      bestEmployeeBonusAmount: '1',
      bestManagerBonusAmount: '0',
      totalBonusThisMonth: '999',
      tempUser: { dailyReimbursement: {} },
    };

    const employeePage = new EmployeePageComponent(
      {} as any,
      {} as any,
      auth,
      {
        yearsList: [2026],
        todaysDateMonthDayYear: () => '7-23-2026',
        convertDateToDayMonthYear: () => '23 Juillet 2026',
        getTodaysDateYearMonthDay: () => '2026-07-23',
        toDate: (dateKey: string) => {
          const [month, day, year] = dateKey.split('-').map(Number);
          return new Date(year, month - 1, day);
        },
      } as any,
      compute,
      {} as any,
      { snapshot: { paramMap: { get: () => 'employee-1' } } } as any,
      {} as any,
      {} as any,
      {} as any,
      { employeeMode$: of('legacy') } as any
    );
    employeePage.employee = employee;
    employeePage.paymentAmount = 100;
    employeePage.paymentBankFee = 5;
    employeePage.paymentIncreaseYears = 10;
    employeePage.paymentManualAddition = 3;
    employeePage.paymentManualWithdrawal = 4;
    employeePage.paymentAbsent = 3;
    employeePage.paymentNothing = 0;
    employeePage.paymentLate = 1;
    employeePage.paymentObjectiveWeekDeductions = [
      { start: '2026-07-06', end: '2026-07-12', amount: 2 },
    ];
    employeePage.paymentObjectiveWeekDeductionTotal = 99;
    employeePage.paymentObjectiveWeekBonuses = [
      {
        start: '2026-07-13',
        end: '2026-07-19',
        amount: 2,
        weeklyTotalFc: 1300000,
        weeklyTargetFc: 1200000,
      },
    ];
    employeePage.paymentObjectiveWeekBonusTotal = 99;
    employeePage.paymentObjectiveWeekBonusesManuallyAdjusted = true;
    employeePage.bonusAmount = 7;
    employeePage.bestTeamBonusAmount = 2;
    employeePage.bestEmployeeBonusAmount = 1;
    employeePage.bestManagerBonusAmount = 0;

    (employeePage as any).ensurePaymentDraftForCurrentMonth();
    employeePage.computeTotalBonusAmount();
    const row = (component as any).buildPayrollBreakdownRow(employee);

    expect(row.net).toBe(employeePage.totalPayments);
    expect(row.bonusTotal).toBe(employeePage.totalBonusAmount);
    expect(row.totalDue).toBe(
      employeePage.totalPayments + employeePage.totalBonusAmount
    );
    expect(row.objective).toBe(2);
    expect(row.objectiveBonus).toBe(2);
  });
});
