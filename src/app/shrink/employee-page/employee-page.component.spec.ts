import { NEVER, of, Subject } from 'rxjs';
import { resolveWeeklyPaymentTargetForDate } from 'src/app/utils/weekly-payment-target.util';
import { computeWeeklyObjectiveAdjustment } from 'src/app/utils/weekly-objective-adjustment.util';

import { EmployeePageComponent } from './employee-page.component';
import { InvestigationComponent } from 'src/app/components/investigation/investigation.component';

describe('EmployeePageComponent', () => {
  it('updates the open employee page after a payment without waiting for midnight or a point write', async () => {
    const component = createComponent({ isAdmninistrator: true, currentUser: { uid: 'site', dailyReimbursement: {} } });
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    component.employee = { uid: 'agent', role: 'Agent Marketing' };
    component.employees = [component.employee, { uid: 'other', role: 'Agent Marketing' }];
    component.givenMonth = 12; component.givenYear = 2026;
    let paid = 70000;
    const records = () => [{ dayKey: '12-2-2026', expected: 700000, total: paid, expectedPresent: true, totalPresent: true }];
    component.monthlyDayTotals = Object.fromEntries(records().map((row) => [row.dayKey, row]));
    (component as any).monthlyDayTotalsLoadedKey = '2026-12';
    const changes = new Subject<void>();
    (component as any).data.watchEmployeeMonthTotals = jasmine.createSpy('watch').and.returnValue(changes);
    spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.callFake(async () => records());
    spyOn<any>(component, 'loadHistoricalAmountPerformance').and.resolveTo();
    spyOn<any>(component, 'generateCollectionsTable');
    spyOn<any>(component, 'updatePerformanceGraphics');
    await component.setPerformanceMetricMode('amount');
    expect(component.currentPerformancePercent).toBe(10);
    paid = 140000;
    changes.next();
    // Await the day-total replacement before joining the automatically triggered calculation.
    for (let index = 0; index < 12; index++) await Promise.resolve();
    await (component as any).loadAmountPerformancePreview();
    expect(component.currentPerformancePercent).toBe(20);
    expect(component.amountPerformanceSummary?.expectedFc).toBe(700000);
    expect((component as any).data.watchEmployeeMonthTotals).toHaveBeenCalledTimes(1);
    await component.setPerformanceMetricMode('legacy');
    expect(changes.observed).toBeFalse();
  });

  it('rounds the displayed result upward without changing its raw ratio or ring', () => {
    const component = createComponent({ isAdmninistrator: true });
    component.performanceMetricMode = 'amount';
    component.amountPerformanceSummary = { percent: 1.2, visualPercent: 1.2 } as any;
    expect(component.currentPerformanceDisplayPercent).toBe(2);
    expect(component.currentPerformancePercent).toBe(1.2);
    expect(component.currentPerformanceVisualPercent).toBe(1.2);
  });

  it('shows Ruth’s zero-target collection as 100% on the employee page', async () => {
    const component = createComponent({ isAdmninistrator: true, currentUser: { uid: 'masangambila', dailyReimbursement: { '12-1-2026': '14000' } } });
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    component.employee = { uid: 'ruth', role: 'Manager' };
    component.employees = [component.employee]; component.givenMonth = 12; component.givenYear = 2026;
    component.monthlyDayTotals = { '12-1-2026': { dayKey: '12-1-2026', expected: 0, total: 14000, expectedPresent: true, totalPresent: true } };
    (component as any).monthlyDayTotalsLoadedKey = '2026-12';
    spyOn<any>(component, 'loadHistoricalAmountPerformance').and.resolveTo();
    await component.setPerformanceMetricMode('amount');
    expect(component.currentPerformancePercent).toBe(100);
    expect(component.currentPerformanceDisplayPercent).toBe(100);
    expect(component.hasCollectionWithoutTarget).toBeTrue();
    expect(component.amountPerformanceScopeLabel).toBe('Total du site');
  });
  it('matches Naomie’s live site totals and reuses an in-flight manager query', async () => {
    jasmine.clock().mockDate(new Date('2026-12-02T07:00:00Z'));
    const component = createComponent({ isAdmninistrator: true, currentUser: { uid: 'matadi', dailyReimbursement: { '12-1-2026': '70000', '12-2-2026': '50000' } } });
    component.employee = { uid: 'naomie', role: 'Manager' };
    component.employees = [component.employee, { uid: 'elise', role: 'Agent Marketing' }];
    component.givenMonth = 12; component.givenYear = 2026;
    component.monthlyDayTotals = Object.fromEntries([
      { dayKey: '12-1-2026', expected: 175000, total: 70000, expectedPresent: true, totalPresent: true },
      { dayKey: '12-2-2026', expected: 147500, total: 50000, expectedPresent: true, totalPresent: true },
    ].map((record) => [record.dayKey, record]));
    (component as any).monthlyDayTotalsLoadedKey = '2026-12';
    const fetch = spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.resolveTo([
      { dayKey: '12-1-2026', expected: 122500, total: 0, expectedPresent: true, totalPresent: true },
      { dayKey: '12-2-2026', expected: 460000, total: 0, expectedPresent: true, totalPresent: true },
    ]);
    spyOn<any>(component, 'loadHistoricalAmountPerformance').and.resolveTo();
    await Promise.all([component.setPerformanceMetricMode('amount'), component.setPerformanceMetricMode('amount')]);
    expect(component.amountPerformanceSummary?.expectedFc).toBe(905000);
    expect(component.amountPerformanceSummary?.collectedFc).toBe(120000);
    expect(component.currentPerformancePercent).toBeCloseTo(120000 / 905000 * 100);
    expect(component.amountPerformancePeriodLabel).toContain('2 décembre 2026');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('loads only the visible three history months by default', async () => {
    const component = createComponent({ isAdmninistrator: true });
    const fetch = spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.resolveTo([]);
    await (component as any).fetchEmployeeAmountHistory('site', 'employee');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.calls.allArgs().map((args) => args[2])).toEqual([3, 2, 1]);
  });

  it('does not let a slow failed employee request clear a newer employee result', async () => {
    const component = createComponent({ isAdmninistrator: true, currentUser: { uid: 'site', dailyReimbursement: { '3-27-2026': '50' } } });
    component.givenMonth = 3; component.givenYear = 2026;
    component.performanceMetricMode = 'amount';
    component.employee = { uid: 'old', role: 'Manager' };
    component.employees = [component.employee, { uid: 'colleague' }];
    component.monthlyDayTotals = { '3-27-2026': { dayKey: '3-27-2026', expected: 100, total: 50, expectedPresent: true, totalPresent: true } };
    (component as any).monthlyDayTotalsLoadedKey = '2026-03';
    let fail!: (error: Error) => void;
    const old = new Promise<any[]>((_, reject) => fail = reject);
    spyOn<any>(component, 'fetchEmployeeAmountRecordsForMonth').and.returnValues(old, Promise.resolve([]));
    const pending = (component as any).loadAmountPerformancePreview();
    component.employee = { uid: 'new', role: 'Manager' };
    component.employees = [component.employee, { uid: 'colleague' }];
    await (component as any).loadAmountPerformancePreview();
    fail(new Error('old request failed')); await pending;
    expect(component.amountPerformanceSummary?.percent).toBe(50);
    expect(component.amountPerformanceError).toBe('');
    expect(component.amountPerformanceLoading).toBeFalse();
  });
  it('follows global changes for admins while retaining an explicit private preview', () => {
    const component = createComponent({ isAdmninistrator: true });
    spyOn(component, 'updatePerformanceGraphics');
    (component as any).applyPerformanceMode('amount', null);
    expect(component.isAmountPerformanceMode).toBeTrue();
    (component as any).applyPerformanceMode('amount', 'legacy');
    expect(component.isAmountPerformanceMode).toBeFalse();
    (component as any).applyPerformanceMode('legacy', null);
    expect(component.isAmountPerformanceMode).toBeFalse();
  });

  it('ignores private previews in ordinary user and employee views', () => {
    const component = createComponent({ isAdmninistrator: false });
    spyOn(component, 'updatePerformanceGraphics');
    (component as any).applyPerformanceMode('amount', 'legacy');
    expect(component.isAmountPerformanceMode).toBeTrue();
    (component as any).applyPerformanceMode('legacy', 'amount');
    expect(component.isAmountPerformanceMode).toBeFalse();
  });

  it('employee and manager metrics include captured no-payment days without a submission', () => {
    jasmine.clock().mockDate(new Date('2026-09-16T10:00:00Z'));
    const component = createComponent({currentUser: {uid: 'site', pointExpectationSince: '9-15-2026'}});
    const employee = {uid: 'employee', role: 'Agent Marketing', status: 'Travaille',
      expectedPointsSince: '9-15-2026', dailyPoints: {'9-15-2026': '10'},
      expectedPoints: {'9-15-2026': 10, '9-16-2026': 10}};
    component.employee = employee;
    component.employees = [employee];
    component.givenMonth = 9;
    component.givenYear = 2026;
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBe(50);
    expect(component.employee.performancePercantage).toBe('0');
    expect(component.totalPointsMonth).toBe('20');
    component.employee = {uid: 'manager', role: 'Manager'};
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBe(50);
    employee.expectedPoints['9-16-2026'] = null as any;
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.habitualPerformanceIncomplete).toBeTrue();
  });

  it('manager includes inactive clients in today and month totals, and cannot hide their missing capture', () => {
    jasmine.clock().mockDate(new Date('2026-09-16T10:00:00Z'));
    const component = createComponent({currentUser: {uid: 'site', pointExpectationSince: '9-16-2026'}});
    const active = {uid: 'active', role: 'Agent Marketing', status: 'Travaille',
      expectedPointsSince: '9-16-2026', dailyPoints: {'9-16-2026': '5'}, expectedPoints: {'9-16-2026': 5}};
    const inactive: any = {uid: 'inactive', role: 'Agent Marketing', status: 'Quitté', dateLeft: '9-14-2026',
      expectedPointsSince: '9-16-2026', dailyPoints: {}, expectedPoints: {'9-16-2026': 7}};
    const manager = {uid: 'manager', role: 'Manager', status: 'Travaille', expectedPointsSince: '9-16-2026',
      dailyPoints: {}, expectedPoints: {'9-16-2026': 0}};
    component.employees = [active, inactive, manager];
    component.givenMonth = 9;
    component.givenYear = 2026;
    component.employee = active;
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBe(100);
    component.employee = manager;
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBe(42);
    expect(component.totalToday).toBe('12');
    expect(component.totalPointsMonth).toBe('12');
    expect(component.habitualPerformanceIncomplete).toBeFalse();
    inactive.dailyPoints['9-16-2026'] = '7';
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBe(100);
    delete inactive.expectedPoints['9-16-2026'];
    (component as any).refreshHabitualPerformance();
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.totalToday).toBe('');
    expect(component.habitualPerformanceIncomplete).toBeTrue();
  });
  function createComponent(authOverrides: Record<string, any> = {}) {
    const auth: any = {
      currentUser: {
        dailyReimbursement: {},
        weeklyPaymentTargetFc: 600000,
      },
      weeklyPaymentTargetFc: 600000,
      weeklyPaymentTarget$: of(600000),
      weeklyDeductionTarget$: of(600000),
      ...authOverrides,
    };

    auth.resolveWeeklyPaymentTargetForDate =
      auth.resolveWeeklyPaymentTargetForDate ||
      ((dateKey: string, user: any) =>
        resolveWeeklyPaymentTargetForDate({
          dateInput: dateKey,
          userPeriods: user?.weeklyPaymentTargetPeriods,
          userFallbackTargetFc: user?.weeklyPaymentTargetFc,
          globalPeriods: auth.weeklyPaymentTargetPeriods || [],
          globalFallbackTargetFc: auth.weeklyPaymentTargetFc,
          defaultTargetFc: 600000,
        }));
    auth.resolveWeeklyDeductionTargetForDate =
      auth.resolveWeeklyDeductionTargetForDate ||
      ((dateKey: string, user: any) =>
        auth.resolveWeeklyPaymentTargetForDate(dateKey, user));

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
      todaysDateMonthDayYear: () => '3-28-2026',
      todaysDate: () => '3-28-2026-9-0-0',
      convertDateToDayMonthYear: () => '28 Mars 2026',
      getTodaysDateYearMonthDay: () => '2026-03-28',
      toDate: (dateKey: string) => {
        const [month, day, year] = dateKey.split('-').map(Number);
        return new Date(year, month - 1, day);
      },
    } as any;

    const compute = {
      roundNumber: (value: number) => Math.round(value),
      getMonthNameFrench: (month: number) =>
        [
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
        ][month - 1],
      computeWeeklyObjectiveDeductionUsd: (
        totalFc: number,
        deductionTargetFc: number
      ) => {
        const adjustment = computeWeeklyObjectiveAdjustment(
          totalFc,
          deductionTargetFc,
          deductionTargetFc,
          {
            bandFc: 100000,
            penaltyPerBandUsd: 1,
            bonusBandFc: 100000,
            bonusPerBandUsd: 1,
          }
        );
        return adjustment.kind === 'deduction' ? adjustment.amountUsd : 0;
      },
      computeWeeklyObjectiveBonusUsd: (
        totalFc: number,
        visibleTargetFc: number
      ) => {
        const adjustment = computeWeeklyObjectiveAdjustment(
          totalFc,
          visibleTargetFc,
          visibleTargetFc,
          {
            bandFc: 100000,
            penaltyPerBandUsd: 1,
            bonusBandFc: 100000,
            bonusPerBandUsd: 1,
          }
        );
        return adjustment.kind === 'bonus' ? adjustment.amountUsd : 0;
      },
      computeWeeklyObjectiveAdjustmentUsd: (
        totalFc: number,
        deductionTargetFc: number,
        visibleTargetFc: number
      ) =>
        computeWeeklyObjectiveAdjustment(
          totalFc,
          deductionTargetFc,
          visibleTargetFc,
          {
            bandFc: 100000,
            penaltyPerBandUsd: 1,
            bonusBandFc: 100000,
            bonusPerBandUsd: 1,
          }
        ),
      getGradientColor: () => '#22c55e',
      findColor: () => '#22c55e',
      colorPositive: '#22c55e',
      convertCongoleseFrancToUsDollars: (value: string) =>
        Math.ceil(Number(value || 0) / 2900),
    } as any;
    const performanceMetricSettings = {
      employeeMode$: of('legacy'),
      viewState$: of({ publishedMode: 'legacy', previewMode: null }),
      updateEmployeeMode: jasmine
        .createSpy('updateEmployeeMode')
        .and.resolveTo(),
    } as any;

    return new EmployeePageComponent(
      {} as any,
      { watchEmployeeMonthTotals: () => NEVER } as any,
      auth,
      time,
      compute,
      {} as any,
      {
        snapshot: {
          paramMap: {
            get: () => '1',
          },
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      performanceMetricSettings
    );
  }

  function completeOperatingDayRecords(
    month: number,
    year: number,
    throughDay: number,
    employeeUid = 'employee-1'
  ): any[] {
    const records: any[] = [];
    for (let day = 1; day <= throughDay; day++) {
      if (new Date(year, month - 1, day).getDay() === 0) continue;
      records.push({
        dayKey: `${month}-${day}-${year}`,
        total: 50,
        expected: 100,
        expectedPresent: true,
        totalPresent: true,
        employeeUid,
      });
    }
    return records;
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 2, 28));
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  it('does not activate amount performance for a non-admin', async () => {
    const component = createComponent({ isAdmninistrator: false });
    const loadSpy = spyOn<any>(component as any, 'loadAmountPerformancePreview');
    const historySpy = spyOn<any>(
      component as any,
      'loadHistoricalAmountPerformance'
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.performanceMetricMode).toBe('legacy');
    expect(loadSpy).not.toHaveBeenCalled();
    expect(historySpy).not.toHaveBeenCalled();
  });

  it('uses the published amount percentage for an employee without admin mode', () => {
    const component = createComponent({ isAdmninistrator: false });
    component.employee = {
      uid: 'employee-1',
      role: 'Agent Marketing',
    };
    component.publishedEmployeePerformanceMode = 'amount';
    component.performancePercentageMonth = '40';
    component.amountPerformanceSummary = {
      percent: 64.5,
      visualPercent: 64.5,
    } as any;

    expect(component.isAmountPerformanceMode).toBeTrue();
    expect(component.isAdminUi).toBeFalse();
    expect(component.currentPerformancePercent).toBe(64.5);
    expect(component.currentPerformanceVisualPercent).toBe(64.5);
  });

  it('keeps other roles on their existing amount formula', async () => {
    const component = createComponent({ isAdmninistrator: true });
    component.employee = {
      uid: 'intern-1',
      role: 'Stagiaire Polyvalent',
    };
    component.performancePercentageMonth = '46';
    component.amountPerformanceSummary = {
      percent: 91,
      visualPercent: 91,
    } as any;
    const loadSpy = spyOn<any>(
      component as any,
      'loadAmountPerformancePreview'
    );
    const historySpy = spyOn<any>(
      component as any,
      'loadHistoricalAmountPerformance'
    );

    await component.setPerformanceMetricMode('amount');

    expect(component.performanceMetricMode).toBe('amount');
    expect(component.isAmountPerformanceMode).toBeTrue();
    expect(component.currentPerformancePercent).toBe(91);
    expect(component.currentPerformanceVisualPercent).toBe(91);
    expect(loadSpy).toHaveBeenCalled();
    expect(historySpy).toHaveBeenCalled();
  });

  function verifierWeeks() {
    return [
      { weekId: '2026-W10', weekLabel: '2–8 mars', locationName: 'A', percent: 30,
        paidFc: 300000, expectedFc: 1000000, daysIncluded: 7, currentWeek: false },
      { weekId: '2026-W11', weekLabel: '9–15 mars', locationName: 'B', percent: 70,
        paidFc: 70000, expectedFc: 100000, daysIncluded: 7, currentWeek: false },
    ];
  }

  it('rounds only the final verifier label to the nearest integer without double rounding', () => {
    const component = createComponent();
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    for (const [paidFc, displayedPercent] of [[129200, 13], [124900, 12], [124999, 12], [125000, 13]]) {
      component.investigationMonthlyPerformanceWeeks = [{
        ...verifierWeeks()[0], paidFc, expectedFc: 1000000,
      }];
      expect(component.currentPerformancePercent).toBe(paidFc / 1000000 * 100);
      expect(component.currentPerformanceDisplayPercent).toBe(displayedPercent);
      expect(component.currentPerformanceVisualPercent).toBe(paidFc / 1000000 * 100);
    }
  });

  it('shows the verifier’s weighted result and saved history in both views without amount queries', async () => {
    const component = createComponent({ isAdmninistrator: true });
    const savedMonth = { month: 3, year: 2026, percent: 50, updatedAt: '', weeks: verifierWeeks() };
    component.employee = { uid: 'verifier', role: 'Vérificateur', investigationPerformanceMonthly: { '3-2026': savedMonth } };
    component.givenMonth = 3; component.givenYear = 2026;
    const load = spyOn<any>(component, 'loadAmountPerformancePreview');
    const history = spyOn<any>(component, 'loadHistoricalAmountPerformance');
    expect((component as any).applyStoredInvestigationMonthlyPerformance()).toBeTrue();

    await component.setPerformanceMetricMode('amount');
    for (const view of ['admin', 'employee'] as const) {
      component.setViewAsMode(view);
      component.publishedEmployeePerformanceMode = 'amount';
      expect(component.isAmountPerformanceMode).toBeFalse();
      const precisePercent = 370000 / 1100000 * 100;
      expect(component.currentPerformancePercent).toBe(precisePercent);
      expect(component.currentPerformanceDisplayPercent).toBe(34);
      expect(component.currentPerformanceVisualPercent).toBe(precisePercent);
      expect(component.recentPerformanceNumbers).toEqual([precisePercent]);
      expect(component.graphPerformance.data[0].y).toEqual([precisePercent]);
    }
    component.setPerformanceRange('MAX');
    expect(load).not.toHaveBeenCalled();
    expect(history).not.toHaveBeenCalled();
    // Old stored averages are corrected in memory without rewriting historical months.
    expect(savedMonth.percent).toBe(50);
  });

  it('does not show individual amount results or a false zero for a verifier without site targets', () => {
    const component = createComponent();
    component.employee = { uid: 'verifier', role: ' Vérificateur ' };
    component.publishedEmployeePerformanceMode = 'amount';
    component.amountPerformanceSummary = { percent: 91, visualPercent: 91 } as any;
    expect(component.currentPerformancePercent).toBeNull();
    expect(component.currentPerformanceVisualPercent).toBe(0);
    expect(component.todayPerformancePercent).toBeNull();
  });

  it('loads independent verifier sites concurrently, reuses repeated sites, and saves only changed totals', async () => {
    const first = new Subject<any[]>(), second = new Subject<any[]>();
    const getClients = jasmine.createSpy('getClients').and.callFake((uid: string) => uid === 'a' ? first : second);
    const component = createComponent({ getClientsOfAUser: getClients });
    component.employee = { uid: 'verifier', role: 'Vérificateur', performancePercentageMonth: '91' };
    component.givenMonth = 3; component.givenYear = 2026;
    component.allLocations = [{ uid: 'a', firstName: 'A' }, { uid: 'b', firstName: 'B' }];
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W10': { '2026-03-02': [{ loc: 'A', employees: ['verifier'] }] },
      '2026-W11': { '2026-03-09': [{ loc: 'A', employees: ['verifier'] }] },
      '2026-W12': { '2026-03-16': [{ loc: 'B', employees: ['verifier'] }] },
    };
    spyOn<any>(component, 'isTaskForceAttendanceScheduleReady').and.returnValue(true);
    spyOn<any>(component, 'computeLocationPerformanceForDateRange').and.callFake((site: any) =>
      site.uid === 'a' ? { paidFc: 150000, expectedFc: 500000, daysIncluded: 7 }
        : { paidFc: 70000, expectedFc: 100000, daysIncluded: 7 });
    spyOn(component, 'updatePerformanceGraphics');
    const save = (component as any).data.updateEmployeeField = jasmine.createSpy('save').and.resolveTo();
    const pending = (component as any).recomputeInvestigationMonthlyPerformance();
    // Both distinct reads start before either response arrives, even with A assigned twice.
    expect(getClients.calls.allArgs()).toEqual([['a'], ['b']]);
    first.next([]); second.next([]);
    await pending;
    const precisePercent = 370000 / 1100000 * 100;
    expect(component.currentPerformancePercent).toBe(precisePercent);
    expect(component.verifierPerformanceSummary).toEqual({ paidFc: 370000, expectedFc: 1100000, percent: precisePercent });
    expect(component.employee.investigationPerformanceMonthly?.['3-2026'].percent).toBe(precisePercent);
    expect(component.employee.performancePercentageMonth).toBe('91');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.calls.mostRecent().args[1]).toBe('investigationPerformanceMonthly');
    await (component as any).recomputeInvestigationMonthlyPerformance();
    expect(getClients).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('uses Kinshasa’s date for assignment eligibility and the current week cutoff', () => {
    jasmine.clock().mockDate(new Date('2026-03-29T23:30:00Z')); // Already Monday in Kinshasa.
    const component = createComponent();
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W14': {
        '2026-03-30': [{ loc: 'A', employees: ['verifier'] }],
        '2026-03-31': [{ loc: 'B', employees: ['verifier'] }],
      },
    };
    const assignments = (component as any).investigationMonthlyAssignments(3, 2026);
    expect(assignments.map((row: any) => row.locationName)).toEqual(['A']);
    const range = (component as any).assignmentPerformanceRange(assignments[0].anchorDate, 3, 2026);
    expect(range.start.getDate()).toBe(30);
    expect(range.end.getDate()).toBe(30);
  });

  it('uses cached assigned-site amounts for today rather than a different selected payment date', () => {
    jasmine.clock().mockDate(new Date('2026-03-27T23:30:00Z'));
    const component = createComponent();
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    component.paymentPerformanceDate = '2026-03-16';
    component.allLocations = [{ uid: 'a', firstName: 'A' }];
    (component as any).taskForceLocationsByDateLabel = { '3-28-2026': ['A'] };
    (component as any).investigationPerformanceClientsCache.set('a', []);
    const calculate = spyOn<any>(component, 'computeLocationPerformanceForDateRange').and.returnValue({ paidFc: 300000, expectedFc: 1000000 });
    (component as any).refreshVerifierTodayPerformance();
    expect(component.todayPerformancePercent).toBe(30);
    expect((calculate.calls.mostRecent().args[2] as Date).getDate()).toBe(28);
  });

  it('matches investigation for the current assigned site on Sunday, including last week at that same site', () => {
    const clients = [{ uid: 'client', debtLeft: '100000', paymentDay: 'Tuesday' }];
    const getClients = jasmine.createSpy('getClients').and.returnValue(of(clients));
    const component = createComponent({ getClientsOfAUser: getClients });
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    component.givenMonth = 12; component.givenYear = 2026;
    component.paymentPerformanceDate = '2026-12-06';
    component.allLocations = [
      { uid: 'delvaux', firstName: 'Delvaux', dailyReimbursement: { '11-24-2026': '33000', '12-1-2026': '33000' } },
      { uid: 'barre', firstName: 'Barre', dailyReimbursement: { '11-24-2026': '90000', '12-1-2026': '10000' } },
    ];
    (component as any).paymentPerformanceScheduleMonthKey = '2026-12';
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W48': { '2026-11-28': [{ loc: 'Barre', employees: ['verifier'] }] },
      '2026-W49': {
        '2026-11-30': [{ loc: 'Delvaux', employees: ['verifier'] }],
        '2026-12-05': [{ loc: 'Delvaux', employees: ['verifier'] }],
        '2026-12-06': [{ loc: 'Barre', employees: ['other-verifier'] }],
      },
    };
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    (component as any).time.getDayOfWeek = (key: string) => dayNames[(component as any).time.toDate(key).getDay()];
    (component as any).data.findClientsWithDebts = (rows: any[]) => rows;
    (component as any).data.didClientStartThisWeek = () => true;
    (component as any).compute.computeExpectedPerDate = (rows: any[]) => rows.length * 100000;
    const scheduleRead = (component as any).performance.getTaskForce = jasmine.createSpy('getTaskForce');

    (component as any).updateEmployeePaymentPerformanceLocation();
    expect(component.employeePaymentPerformanceLocationLabel).toBe('Delvaux');
    expect(component.dailyPaymentPerformancePercent).toBe(0);
    expect(component.previousWeeklyExpectedProgressPercent).toBe(33);
    expect(component.weeklyExpectedProgressPercent).toBe(33);
    // The previous-week assignment was Barre: the comparison must still use Delvaux.
    const investigation = Object.create(InvestigationComponent.prototype) as InvestigationComponent;
    Object.assign(investigation, {
      time: (component as any).time, data: (component as any).data, compute: component.compute,
      locations: component.allLocations, selectedLocationId: 'delvaux', clients,
      paymentPerformanceDate: component.paymentPerformanceDate, monthNames: (component as any).time.monthFrenchNames,
    });
    (investigation as any).updateWeeklyExpectedProgress();
    expect(component.dailyPaymentPerformancePercent).toBe(investigation.dailyPaymentPerformancePercent);
    expect(component.previousWeeklyExpectedProgressPercent).toBe(investigation.previousWeeklyExpectedProgressPercent);
    expect(component.weeklyExpectedProgressPercent).toBe(investigation.weeklyExpectedProgressPercent);

    // Refreshing site totals must reuse the same listener and existing schedule data.
    component.allLocations[0].dailyReimbursement!['11-24-2026'] = '42000';
    (component as any).updateEmployeePaymentPerformanceLocation();
    expect(component.previousWeeklyExpectedProgressPercent).toBe(42);
    expect(getClients.calls.allArgs()).toEqual([['delvaux']]);
    expect(scheduleRead).not.toHaveBeenCalled();
  });

  it('finds a verifier’s site across the month boundary within the same week, without borrowing another week', () => {
    const component = createComponent();
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W09': { '2026-02-28': [{ loc: 'Delvaux', employees: ['verifier'] }] },
      '2026-W10': { '2026-03-03': [{ loc: 'Barre', employees: ['verifier'] }] },
    };
    expect((component as any).verifierPaymentLocationForDate('3-1-2026')).toBe('Delvaux');
    expect((component as any).verifierPaymentLocationForDate('3-2-2026')).toBe('');
    expect((component as any).verifierPaymentLocationForDate('3-3-2026')).toBe('Barre');
  });

  it('prefers the exact assigned site after a midweek location change', () => {
    const component = createComponent();
    component.employee = { uid: 'verifier', role: 'Vérificateur' };
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W49': {
        '2026-12-01': [{ loc: 'Delvaux', employees: ['verifier'] }],
        '2026-12-04': [{ loc: 'Barre', employees: ['verifier'] }],
      },
    };
    expect((component as any).verifierPaymentLocationForDate('12-2-2026')).toBe('Delvaux');
    expect((component as any).verifierPaymentLocationForDate('12-4-2026')).toBe('Barre');
    expect((component as any).verifierPaymentLocationForDate('12-6-2026')).toBe('Barre');
  });

  it('discards a delayed verifier calculation after switching employee or month', async () => {
    for (const selection of ['employee', 'month']) {
      const clients = new Subject<any[]>();
      const component = createComponent({ getClientsOfAUser: () => clients });
      component.employee = { uid: 'verifier', role: 'Vérificateur' };
      component.givenMonth = 3; component.givenYear = 2026;
      component.allLocations = [{ uid: 'a', firstName: 'A' }];
      (component as any).taskForceAttendanceDaysByWeek = {
        '2026-W10': { '2026-03-02': [{ loc: 'A', employees: ['verifier'] }] },
      };
      spyOn<any>(component, 'isTaskForceAttendanceScheduleReady').and.returnValue(true);
      const save = (component as any).data.updateEmployeeField = jasmine.createSpy('save');
      const pending = (component as any).recomputeInvestigationMonthlyPerformance();
      if (selection === 'employee') component.employee = { uid: 'other', role: 'Vérificateur' };
      else component.givenMonth = 4;
      clients.next([]);
      await pending;
      expect(component.currentPerformancePercent).toBeNull();
      expect(component.employee.investigationPerformanceMonthly).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
    }
  });

  it('preserves the equal-week average for interns', async () => {
    const component = createComponent({ getClientsOfAUser: () => of([]) });
    component.employee = { uid: 'intern', role: 'Stagiaire Polyvalent' };
    component.givenMonth = 3; component.givenYear = 2026;
    component.allLocations = [{ uid: 'a', firstName: 'A' }, { uid: 'b', firstName: 'B' }];
    (component as any).taskForceAttendanceDaysByWeek = {
      '2026-W10': { '2026-03-02': [{ loc: 'A', employees: ['intern'] }] },
      '2026-W11': { '2026-03-09': [{ loc: 'B', employees: ['intern'] }] },
    };
    spyOn<any>(component, 'isTaskForceAttendanceScheduleReady').and.returnValue(true);
    spyOn<any>(component, 'computeLocationPerformanceForDateRange').and.callFake((site: any) =>
      site.uid === 'a' ? { paidFc: 300000, expectedFc: 1000000, daysIncluded: 7 }
        : { paidFc: 70000, expectedFc: 100000, daysIncluded: 7 });
    (component as any).data.updateEmployeeField = jasmine.createSpy('save').and.resolveTo();
    await (component as any).recomputeInvestigationMonthlyPerformance();
    expect(component.investigationMonthlyPerformancePercent).toBe(50);
    expect(component.employee.investigationPerformanceMonthly?.['3-2026'].percent).toBe(50);
  });

  it('shows unavailable instead of a different formula when global amount data is missing', () => {
    const component = createComponent({ isAdmninistrator: false });
    component.publishedEmployeePerformanceMode = 'amount';
    component.performancePercentageMonth = '40';
    component.amountPerformanceSummary = null;

    expect(component.currentPerformancePercent).toBeNull();
    expect(component.currentPerformanceVisualPercent).toBe(0);
  });

  it('computes an individual amount preview from the already loaded month data', async () => {
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: {
        uid: 'owner-1',
        dailyReimbursement: {},
        weeklyPaymentTargetFc: 600000,
      },
    });
    component.employee = {
      uid: 'employee-1',
      firstName: 'Amina',
      role: 'Agent Marketing',
    };
    component.givenMonth = 3;
    component.givenYear = 2026;
    component.monthlyDayTotals = {
      '3-27-2026': {
        dayKey: '3-27-2026',
        total: 250000,
        expected: 500000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-1',
      },
      '3-29-2026': {
        dayKey: '3-29-2026',
        total: 900000,
        expected: 900000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-1',
      },
    };
    (component as any).monthlyDayTotalsLoadedKey = '2026-03';
    spyOn<any>(
      component as any,
      'loadHistoricalAmountPerformance'
    ).and.resolveTo();

    await component.setPerformanceMetricMode('amount');

    expect(component.performanceMetricMode).toBe('amount');
    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 250000,
        expectedFc: 500000,
        percent: 50,
        status: 'ready',
      })
    );
  });

  it('uses the full site expectation for the sole active agent after a manager leaves', async () => {
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: {
        uid: 'owner-1',
        dailyReimbursement: { '3-27-2026': 412500 },
      },
    });
    component.employee = {
      uid: 'beverly',
      firstName: 'Beverly',
      lastName: 'Nzuzi',
      role: 'Agent Marketing',
      status: 'Travaille',
    };
    component.employees = [
      component.employee,
      {
        uid: 'former-manager',
        role: 'Manager',
        status: 'Ne travaille plus',
      },
    ];
    component.givenMonth = 3;
    component.givenYear = 2026;
    component.monthlyDayTotals = {
      '3-27-2026': {
        dayKey: '3-27-2026',
        total: 412500,
        expected: 280000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'beverly',
      },
    };
    (component as any).monthlyDayTotalsLoadedKey = '2026-03';
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.resolveTo([
      {
        dayKey: '3-27-2026',
        total: 0,
        expected: 280000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'former-manager',
      },
    ]);
    spyOn<any>(
      component as any,
      'loadHistoricalAmountPerformance'
    ).and.resolveTo();

    await component.setPerformanceMetricMode('amount');

    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 412500,
        expectedFc: 560000,
        percent: 73.66071428571429,
        reconciliationDifferenceFc: 0,
        status: 'ready',
      })
    );
    expect(component.amountPerformanceScopeLabel).toBe('Total du site');
  });

  it('computes manager performance from site totals instead of averaging employees', async () => {
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: {
        uid: 'owner-1',
        dailyReimbursement: { '3-27-2026': 190000 },
        weeklyPaymentTargetFc: 600000,
      },
    });
    component.employee = {
      uid: 'manager-1',
      firstName: 'Manager',
      role: 'Manager',
    };
    component.employees = [
      component.employee,
      { uid: 'employee-2', role: 'Agent Marketing' },
    ];
    component.givenMonth = 3;
    component.givenYear = 2026;
    component.monthlyDayTotals = {
      '3-27-2026': {
        dayKey: '3-27-2026',
        total: 90000,
        expected: 100000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'manager-1',
      },
    };
    (component as any).monthlyDayTotalsLoadedKey = '2026-03';
    spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.resolveTo([
      {
        dayKey: '3-27-2026',
        total: 100000,
        expected: 900000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-2',
      },
    ]);
    spyOn<any>(
      component as any,
      'loadHistoricalAmountPerformance'
    ).and.resolveTo();

    await component.setPerformanceMetricMode('amount');

    expect(component.amountPerformanceSummary).toEqual(
      jasmine.objectContaining({
        collectedFc: 190000,
        expectedFc: 1000000,
        percent: 19,
        reconciliationDifferenceFc: 0,
        status: 'ready',
      })
    );
    expect(component.amountPerformanceScopeLabel).toBe('Total du site');
  });

  it('does not cache a manager percentage before the manager month records are loaded', async () => {
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: {
        uid: 'owner-1',
        dailyReimbursement: { '3-27-2026': 593500 },
      },
    });
    component.employee = {
      uid: 'manager-1',
      firstName: 'Manager',
      role: 'Manager',
    };
    component.employees = [
      component.employee,
      { uid: 'employee-2', role: 'Agent Marketing' },
    ];
    component.givenMonth = 3;
    component.givenYear = 2026;
    component.performanceMetricMode = 'amount';
    const employeeFetch = spyOn<any>(
      component as any,
      'fetchEmployeeAmountRecordsForMonth'
    ).and.resolveTo([
      {
        dayKey: '3-27-2026',
        total: 403500,
        expected: 825000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-2',
      },
    ]);

    await (component as any).loadAmountPerformancePreview();

    expect(employeeFetch).not.toHaveBeenCalled();
    expect(component.amountPerformanceSummary).toBeNull();
    expect((component as any).amountPerformanceLoadedKey).toBe('');

    component.monthlyDayTotals = {
      '3-27-2026': {
        dayKey: '3-27-2026',
        total: 40000,
        expected: 797500,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'manager-1',
      },
    };
    (component as any).monthlyDayTotalsLoadedKey = '2026-03';

    await (component as any).loadAmountPerformancePreview();

    expect(employeeFetch).toHaveBeenCalledTimes(1);
    expect(component.amountPerformanceSummary?.expectedFc).toBe(1622500);
    expect(component.amountPerformanceSummary?.percent).toBeCloseTo(
      36.579,
      3
    );
  });

  it('uses sparse expected records because zero-expected days are not persisted', () => {
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: { uid: 'owner-1', dailyReimbursement: {} },
    });
    component.employee = {
      uid: 'employee-1',
      role: 'Agent Marketing',
    };
    const sparseRecords = [
      {
        dayKey: '3-27-2026',
        total: 500,
        expected: 1000,
        expectedPresent: true,
        totalPresent: true,
        employeeUid: 'employee-1',
      },
    ];
    const oldPaymentOnlyRecords = [
      {
        dayKey: '2-27-2026',
        total: 500,
        expected: 0,
        expectedPresent: false,
        totalPresent: true,
        employeeUid: 'employee-1',
      },
    ];

    const sparse = (component as any).historicalAmountMonth(
      sparseRecords,
      3,
      2026,
      new Date(2026, 2, 28)
    );
    const unavailable = (component as any).historicalAmountMonth(
      oldPaymentOnlyRecords,
      2,
      2026,
      new Date(2026, 2, 28)
    );

    expect(sparse.eligible).toBeTrue();
    expect(sparse.summary.percent).toBe(50);
    expect(unavailable.eligible).toBeFalse();
    expect(unavailable.summary.percent).toBeNull();
  });

  it('keeps historical bars on the selected amount formula', () => {
    const component = createComponent({ isAdmninistrator: true });
    component.employee = {
      uid: 'employee-1',
      role: 'Agent Marketing',
      dailyPoints: {
        '1-10-2026': '10',
        '2-10-2026': '20',
        '3-10-2026': '30',
        '4-10-2026': '40',
      },
      totalDailyPoints: {
        '1-10-2026': '100',
        '2-10-2026': '100',
        '3-10-2026': '100',
        '4-10-2026': '100',
      },
    };
    component.performanceMetricMode = 'amount';
    (component as any).historicalAmountPerformanceByMonth = {
      '1-2026': {
        eligible: true,
        summary: {
          percent: 60,
          collectedFc: 600,
          expectedFc: 1000,
          visualPercent: 60,
        },
      },
      '2-2026': {
        eligible: false,
        summary: {
          percent: 70,
          collectedFc: 700,
          expectedFc: 1000,
          visualPercent: 70,
        },
      },
      '3-2026': {
        eligible: true,
        summary: {
          percent: 80,
          collectedFc: 800,
          expectedFc: 1000,
          visualPercent: 80,
        },
      },
      '4-2026': {
        eligible: true,
        summary: {
          percent: 90,
          collectedFc: 900,
          expectedFc: 1000,
          visualPercent: 90,
        },
      },
    };

    component.updatePerformanceGraphics(3);

    expect(component.recentPerformanceDates).toEqual([
      '1-2026',
      '3-2026',
      '4-2026',
    ]);
    const amountTrace = component.graphPerformance.data.find(
      (trace) => trace.name === 'Performance actuelle'
    );
    const fallbackTrace = component.graphPerformance.data.find(
      (trace) => trace.name === 'Performance habituelle (repli)'
    );
    expect(amountTrace?.y).toEqual([60, 80, 90]);
    expect(fallbackTrace).toBeUndefined();
    expect(amountTrace?.hovertemplate).toBe(
      '<b>%{y:.1f}%</b><extra></extra>'
    );
    expect(amountTrace?.text).toBeUndefined();
    expect(component.historicalAmountMonthCount).toBe(3);
    expect(component.historicalLegacyFallbackMonthCount).toBe(0);
  });

  it('changes employee histogram values without exposing source diagnostics', () => {
    const component = createComponent({ isAdmninistrator: false });
    component.publishedEmployeePerformanceMode = 'amount';
    component.employee = {
      uid: 'employee-1',
      role: 'Agent Marketing',
      dailyPoints: {
        '1-10-2026': '20',
        '2-10-2026': '30',
      },
      totalDailyPoints: {
        '1-10-2026': '100',
        '2-10-2026': '100',
      },
    };
    (component as any).historicalAmountPerformanceByMonth = {
      '1-2026': {
        eligible: true,
        summary: {
          percent: 75,
          collectedFc: 750,
          expectedFc: 1000,
          visualPercent: 75,
        },
      },
    };

    component.updatePerformanceGraphics(0);

    expect(component.recentPerformanceNumbers).toEqual([75]);
    expect(component.graphPerformance.data.length).toBe(1);
    expect(component.graphPerformance.data[0].name).toBe('Performance actuelle');
    expect(component.graphPerformance.data[0].text).toBeUndefined();
    expect(component.graphPerformance.layout.showlegend).toBeFalse();
  });

  it('uses the authoritative site total even when employee attribution needs review', () => {
    const records = completeOperatingDayRecords(3, 2026, 28);
    const siteCollected = records.reduce(
      (sum, record) => sum + record.total,
      0
    );
    const dailyReimbursement = Object.fromEntries(
      records.map((record) => [record.dayKey, record.total])
    );
    const component = createComponent({
      isAdmninistrator: true,
      currentUser: { uid: 'owner-1', dailyReimbursement },
    });
    component.employee = { uid: 'manager-1', role: 'Manager' };

    const reconciled = (component as any).historicalAmountMonth(
      records,
      3,
      2026,
      new Date(2026, 2, 28)
    );
    component.auth.currentUser.dailyReimbursement['3-28-2026'] =
      (component.auth.currentUser.dailyReimbursement['3-28-2026'] || 0) +
      100;
    const mismatched = (component as any).historicalAmountMonth(
      records,
      3,
      2026,
      new Date(2026, 2, 28)
    );

    expect(reconciled.summary.collectedFc).toBe(siteCollected);
    expect(reconciled.eligible).toBeTrue();
    expect(mismatched.summary.reconciliationDifferenceFc).toBe(100);
    expect(mismatched.summary.status).toBe('partial');
    expect(mismatched.eligible).toBeTrue();
  });

  it('uses the published metric when an admin switches to employee view', () => {
    const component = createComponent({ isAdmninistrator: true });
    component.performanceMetricMode = 'amount';
    component.publishedEmployeePerformanceMode = 'legacy';

    component.setViewAsMode('employee');

    expect(component.performanceMetricMode).toBe('amount');
    expect(component.isAmountPerformanceMode).toBeFalse();
  });

  it('skips the carryover week that ends on the first Sunday of the month', () => {
    const component = createComponent({
      currentUser: {
        dailyReimbursement: {
          '2-23-2026': 10000,
          '2-24-2026': 10000,
          '2-25-2026': 10000,
          '2-26-2026': 10000,
          '2-27-2026': 10000,
          '2-28-2026': 10000,
          '3-1-2026': 10000,
          '3-2-2026': 10000,
          '3-3-2026': 10000,
          '3-4-2026': 10000,
          '3-5-2026': 10000,
          '3-6-2026': 10000,
          '3-7-2026': 10000,
          '3-8-2026': 10000,
        },
        weeklyPaymentTargetFc: 600000,
      },
    });

    const adjustments = (component as any).computeWeeklyObjectiveAdjustments(
      3,
      2026
    );

    expect(
      adjustments.deductions.some((d: any) => d.end === '2026-03-01')
    ).toBeFalse();
    expect(
      adjustments.deductions.some((d: any) => d.end === '2026-03-08')
    ).toBeTrue();
  });

  it('filters persisted carryover deductions out of the selected month', () => {
    const component = createComponent();

    const deductions = (component as any).filterObjectiveDeductionsForMonth(
      [
        { start: '2026-02-23', end: '2026-03-01', amount: 5 },
        { start: '2026-03-02', end: '2026-03-08', amount: 5 },
      ],
      3,
      2026
    );

    expect(deductions).toEqual([
      jasmine.objectContaining({
        start: '2026-03-02',
        end: '2026-03-08',
        amount: 5,
        weeklyTargetFc: 600000,
        weeklyDeductionTargetFc: 600000,
      }),
    ]);
  });

  it('uses the target active at the start of the week for historical deductions', () => {
    const compute = {
      getMonthNameFrench: (month: number) =>
        [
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
        ][month - 1],
      computeWeeklyObjectiveDeductionUsd: jasmine
        .createSpy('computeWeeklyObjectiveDeductionUsd')
        .and.callFake((totalFc: number, deductionTargetFc: number) => {
          const adjustment = computeWeeklyObjectiveAdjustment(
            totalFc,
            deductionTargetFc,
            deductionTargetFc,
            {
              bandFc: 100000,
              penaltyPerBandUsd: 1,
              bonusBandFc: 100000,
              bonusPerBandUsd: 1,
            }
          );
          return adjustment.kind === 'deduction' ? adjustment.amountUsd : 0;
        }),
      computeWeeklyObjectiveBonusUsd: jasmine
        .createSpy('computeWeeklyObjectiveBonusUsd')
        .and.callFake((totalFc: number, visibleTargetFc: number) => {
          const adjustment = computeWeeklyObjectiveAdjustment(
            totalFc,
            visibleTargetFc,
            visibleTargetFc,
            {
              bandFc: 100000,
              penaltyPerBandUsd: 1,
              bonusBandFc: 100000,
              bonusPerBandUsd: 1,
            }
          );
          return adjustment.kind === 'bonus' ? adjustment.amountUsd : 0;
        }),
      computeWeeklyObjectiveAdjustmentUsd: jasmine
        .createSpy('computeWeeklyObjectiveAdjustmentUsd')
        .and.callFake(
          (
            totalFc: number,
            deductionTargetFc: number,
            visibleTargetFc: number
          ) =>
            computeWeeklyObjectiveAdjustment(
              totalFc,
              deductionTargetFc,
              visibleTargetFc,
              {
                bandFc: 100000,
                penaltyPerBandUsd: 1,
                bonusBandFc: 100000,
                bonusPerBandUsd: 1,
              }
            )
        ),
    } as any;

    const auth = {
      currentUser: {
        dailyReimbursement: {
          '3-30-2026': 650000,
          '3-31-2026': 0,
          '4-1-2026': 0,
          '4-2-2026': 0,
          '4-3-2026': 0,
          '4-4-2026': 0,
          '4-5-2026': 0,
        },
        weeklyPaymentTargetFc: 900000,
      },
      weeklyPaymentTargetFc: 900000,
      weeklyPaymentTargetPeriods: [
        {
          startDateIso: '2026-01-01',
          endDateIso: '2026-03-31',
          targetFc: 600000,
        },
      ],
      weeklyPaymentTarget$: of(900000),
      resolveWeeklyPaymentTargetForDate: (dateKey: string, user: any) =>
        resolveWeeklyPaymentTargetForDate({
          dateInput: dateKey,
          userPeriods: user?.weeklyPaymentTargetPeriods,
          userFallbackTargetFc: user?.weeklyPaymentTargetFc,
          globalPeriods: auth.weeklyPaymentTargetPeriods,
          globalFallbackTargetFc: auth.weeklyPaymentTargetFc,
          defaultTargetFc: 600000,
        }),
      resolveWeeklyDeductionTargetForDate: (dateKey: string, user: any) =>
        resolveWeeklyPaymentTargetForDate({
          dateInput: dateKey,
          userPeriods: user?.weeklyPaymentTargetPeriods,
          userFallbackTargetFc: user?.weeklyPaymentTargetFc,
          globalPeriods: auth.weeklyPaymentTargetPeriods,
          globalFallbackTargetFc: auth.weeklyPaymentTargetFc,
          defaultTargetFc: 600000,
        }),
    } as any;

    const time = {
      yearsList: [2026],
      todaysDateMonthDayYear: () => '4-20-2026',
      convertDateToDayMonthYear: () => '20 Avril 2026',
      getTodaysDateYearMonthDay: () => '2026-04-20',
      toDate: (dateKey: string) => {
        const [month, day, year] = dateKey.split('-').map(Number);
        return new Date(year, month - 1, day);
      },
    } as any;

    const component = new EmployeePageComponent(
      {} as any,
      {} as any,
      auth,
      time,
      compute,
      {} as any,
      {
        snapshot: {
          paramMap: {
            get: () => '1',
          },
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      { employeeMode$: of('legacy') } as any
    );

    const adjustments = (component as any).computeWeeklyObjectiveAdjustments(
      4,
      2026
    );

    expect(adjustments.deductions).toEqual([]);
    expect(adjustments.bonuses).toEqual([]);
  });

  it('uses the payroll threshold for deductions while retaining both targets', () => {
    const component = createComponent({
      currentUser: {
        dailyReimbursement: {
          '3-2-2026': 700000,
        },
        weeklyPaymentTargetFc: 1200000,
      },
      weeklyPaymentTargetFc: 1200000,
      resolveWeeklyDeductionTargetForDate: () => 900000,
    });
    const deductionSpy = spyOn(
      component.compute,
      'computeWeeklyObjectiveDeductionUsd'
    ).and.returnValue(2);
    const bonusSpy = spyOn(
      component.compute,
      'computeWeeklyObjectiveBonusUsd'
    ).and.returnValue(0);

    const adjustments = (component as any).computeWeeklyObjectiveAdjustments(
      3,
      2026
    );
    const week = adjustments.deductions.find(
      (item: any) => item.end === '2026-03-08'
    );

    expect(week).toEqual(
      jasmine.objectContaining({
        weeklyTotalFc: 700000,
        weeklyTargetFc: 1200000,
        weeklyDeductionTargetFc: 900000,
        amount: 2,
      })
    );
    expect(deductionSpy).toHaveBeenCalledWith(700000, 900000);
    expect(bonusSpy).not.toHaveBeenCalled();
  });

  it('calculates salary additions from the visible minimum, not the payroll threshold', () => {
    const component = createComponent({
      currentUser: {
        dailyReimbursement: {
          '3-2-2026': 1200000,
        },
        weeklyPaymentTargetFc: 900000,
      },
      weeklyPaymentTargetFc: 1200000,
      resolveWeeklyDeductionTargetForDate: () => 900000,
    });
    spyOn(
      component.compute,
      'computeWeeklyObjectiveDeductionUsd'
    ).and.returnValue(0);
    const bonusSpy = spyOn(
      component.compute,
      'computeWeeklyObjectiveBonusUsd'
    ).and.returnValue(1);

    const adjustments = (component as any).computeWeeklyObjectiveAdjustments(
      3,
      2026
    );
    const week = adjustments.bonuses.find(
      (item: any) => item.end === '2026-03-08'
    );

    expect(week).toEqual(
      jasmine.objectContaining({
        weeklyTotalFc: 1200000,
        weeklyTargetFc: 1200000,
        weeklyDeductionTargetFc: 900000,
        amount: 1,
      })
    );
    expect(bonusSpy).toHaveBeenCalledWith(1200000, 1200000);
  });

  it('adds completed weekly objective bonuses to salary', () => {
    const component = createComponent();
    component.paymentAmount = 100;
    component.paymentObjectiveWeekBonusTotal = 3;
    component.paymentObjectiveWeekDeductionTotal = 1;

    expect(component.computeTotalPayment()).toBe(102);
  });

  it('keeps the complete November draft on December 1 without changing calendar metrics', () => {
    jasmine.clock().mockDate(new Date('2026-12-01T10:00:00Z'));
    const component = createComponent();
    component.employee = {
      paymentConfiguredMonthKey: '2026-11', paymentAmount: '100', paymentAbsent: '3',
      paymentManualAddition: '7', paymentManualAdditionReason: 'Transport',
      paymentManualWithdrawal: '2', paymentManualWithdrawalReason: 'Avance',
      paymentSignNote: 'Novembre à payer',
      paymentObjectiveWeekBonuses: [{ start: '2026-11-16', end: '2026-11-22', amount: 4 }],
      paymentObjectiveWeekBonusTotal: '4',
    };
    const compute = spyOn<any>(component, 'computeWeeklyObjectiveAdjustments');
    component.togglePayment();
    expect(component.selectedPaymentMonthKey).toBe('2026-11');
    expect(component.employeePaymentSummary.period).toBe('novembre 2026');
    expect(component.totalPayments).toBe(106);
    expect(component.paymentManualAdditionReason).toBe('Transport');
    expect(component.paymentManualWithdrawalReason).toBe('Avance');
    expect(component.paymentSignNote).toBe('Novembre à payer');
    expect(component.currentMonth).toBe(12);
    expect(component.givenMonth).toBe(12);
    expect(compute).not.toHaveBeenCalled();
    component.setPaymentInfo();
    expect(component.employee.paymentConfiguredMonthKey).toBe('2026-11');
  });

  it('starts December on the sixth and can reopen a saved November salary', () => {
    jasmine.clock().mockDate(new Date('2026-12-06T10:00:00Z'));
    const component = createComponent();
    component.employee = {
      paymentConfiguredMonthKey: '2026-11', paymentAmount: '100',
      paymentManualAddition: '7', paymentSignNote: 'Novembre',
      attendance: { '11-20-2026': 'A', '12-2-2026': 'L' },
    };
    spyOn<any>(component, 'computeWeeklyObjectiveAdjustments').and.returnValue({ deductions: [], bonuses: [] });
    component.togglePayment();
    expect(component.selectedPaymentMonthKey).toBe('2026-12');
    expect(component.paymentAbsent).toBe(0);
    expect(component.paymentLate).toBe(1);
    expect(component.paymentManualAddition).toBe(0);
    expect(component.paymentSignNote).toBe('');
    expect(component.employee.paymentConfiguredMonthKey).toBe('2026-11');
    expect(component.employee.paymentManualAddition).toBe('7');
    component.selectedPaymentMonthKey = '2026-11';
    component.onPaymentPeriodChange();
    expect(component.paymentManualAddition).toBe(7);
    expect(component.paymentSignNote).toBe('Novembre');
    expect(component.totalPayments).toBe(107);
  });

  it('keeps the earned month on the PDF when a late signature saves an archived draft', async () => {
    jasmine.clock().mockDate(new Date('2026-12-10T10:00:00Z'));
    const component = createComponent();
    component.employee = { uid: 'employee', paymentConfiguredMonthKey: '2026-12',
      paymentAmount: '150', payrollMonths: { '2026-11': { paymentConfiguredMonthKey: '2026-11',
        paymentAmount: '100', paymentManualAddition: '7', paymentSignNote: 'Novembre' } } };
    component.selectedPaymentMonthKey = '2026-11';
    component.togglePayment();
    const data = (component as any).data;
    data.updateEmployeePaymentInfo = jasmine.createSpy('save').and.callFake(async (employee: any) => {
      // The service restores the latest active configuration after saving history.
      employee.paymentConfiguredMonthKey = '2026-12';
      employee.paymentAmount = '150';
    });
    data.toggleEmployeePaymentCheckVisibility = jasmine.createSpy('visibility').and.resolveTo();
    const generate = component.compute.generatePaymentCheck = jasmine.createSpy('pdf').and.resolveTo(new Blob(['pdf']));
    const upload = spyOn(component, 'uploadBonusCheck').and.resolveTo('invoice-url');
    spyOn(component, 'togglePaymentCheckVisible');
    spyOn(window, 'alert');
    await component.updateEmployeePaymentInfoAndSignCheck();
    expect(generate).toHaveBeenCalledWith(jasmine.objectContaining({ paymentConfiguredMonthKey: '2026-11',
      paymentAmount: '100', paymentSignNote: 'Novembre' }),
      'Paiement', '107', jasmine.objectContaining({ baseSalary: 100, manualAddition: 7 }));
    expect(upload).toHaveBeenCalled();
    expect(component.employee.paymentConfiguredMonthKey).toBe('2026-12');
    expect(component.displayPayment).toBeFalse();
  });

  it('loads an archived salary without importing current-month additions or bank fees', () => {
    jasmine.clock().mockDate(new Date('2027-01-02T10:00:00Z'));
    const component = createComponent();
    component.employee = {
      paymentConfiguredMonthKey: '2027-01', paymentAmount: '150', paymentBankFee: '10',
      paymentManualAddition: '20',
      payrollMonths: { '2026-12': { paymentConfiguredMonthKey: '2026-12',
        paymentAmount: '100', paymentBankFee: '5', paymentManualAddition: '7', paymentSignNote: 'Décembre' } },
    };
    component.togglePayment();
    expect(component.selectedPaymentMonthKey).toBe('2026-12');
    expect(component.paymentYear).toBe(2026);
    expect(component.totalPayments).toBe(112);
    expect(component.paymentSignNote).toBe('Décembre');
    expect(component.employee.paymentAmount).toBe('150');
  });

  it('presents the current payment draft without modifying its payroll amounts', () => {
    const component = createComponent();
    component.employee = { firstName: 'Edmond', lastName: 'Mbadu', role: 'Agent Marketing' };
    component.paymentAmount = 100;
    component.paymentIncreaseYears = 10;
    component.paymentBankFee = 8;
    component.paymentLate = 2;
    component.paymentObjectiveWeekDeductionTotal = 27;
    component.paymentSignNote = 'Vérifier avant signature.';
    component.computeTotalPayment();
    const view = component.employeePaymentSummary;
    expect(view.net).toBe(89);
    expect(view.withoutDeductions).toBe(118);
    expect(view.note).toBe('Vérifier avant signature.');
    expect(component.totalPayments).toBe(89);
    expect(component.paymentObjectiveWeekDeductionTotal).toBe(27);
  });

  it('presents the bonus draft for the preceding month without changing the saved amounts', () => {
    jasmine.clock().mockDate(new Date(2027, 0, 15, 12));
    const component = createComponent();
    component.employee = { firstName: 'Edmond', lastName: 'Mbadu', totalBonusThisMonth: '90.5' };
    component.bonusAmount = 20.5;
    component.bonusPercentage = 85;
    component.bestTeamBonusAmount = 70;
    component.bestEmployeeBonusAmount = 0;
    component.bestManagerBonusAmount = 0;
    component.totalBonusAmount = 90.5;
    component.bonusSignNote = 'À vérifier avant signature.';
    const savedEmployee = JSON.stringify(component.employee);
    const recompute = spyOn(component, 'computeTotalBonusAmount');
    const view = component.employeeBonusSummary;
    expect(view.kind).toBe('bonus');
    expect(view.period).toBe('décembre 2026');
    expect(view.net).toBe(90.5);
    expect(view.incomes.map(row => row.amount)).toEqual([20.5, 70]);
    expect(view.note).toBe('À vérifier avant signature.');
    expect(component.totalBonusAmount).toBe(90.5);
    expect(JSON.stringify(component.employee)).toBe(savedEmployee);
    expect(recompute).not.toHaveBeenCalled();
  });

  it('allows an admin to add and remove a weekly objective addition', () => {
    const component = createComponent();
    component.weekObjectiveBonusStartDate = '2026-03-02';
    component.weekObjectiveBonusEndDate = '2026-03-08';
    component.weekObjectiveBonusAmount = 4;

    component.addObjectiveWeekBonus();

    expect(component.paymentObjectiveWeekBonuses).toEqual([
      jasmine.objectContaining({
        start: '2026-03-02',
        end: '2026-03-08',
        amount: 4,
        weeklyTargetFc: 600000,
      }),
    ]);
    expect(component.paymentObjectiveWeekBonusTotal).toBe(4);
    expect(component.paymentObjectiveWeekBonusesManuallyAdjusted).toBeTrue();

    component.removeObjectiveWeekBonus(0);

    expect(component.paymentObjectiveWeekBonuses).toEqual([]);
    expect(component.paymentObjectiveWeekBonusTotal).toBe(0);
    expect(component.computeTotalPayment()).toBe(0);
  });

  it('preserves manually adjusted additions when reopening an unpaid draft', () => {
    const component = createComponent();
    component.employee = {
      paymentConfiguredMonthKey: '2026-03',
      paidPaymentThisMonth: false,
    };
    component.paymentObjectiveWeekBonuses = [
      { start: '2026-03-02', end: '2026-03-08', amount: 4 },
    ];
    component.paymentObjectiveWeekBonusesManuallyAdjusted = true;
    const computeSpy = spyOn<any>(
      component as any,
      'computeWeeklyObjectiveAdjustments'
    );

    (component as any).ensurePaymentDraftForCurrentMonth();

    expect(computeSpy).not.toHaveBeenCalled();
    expect(component.paymentObjectiveWeekBonuses).toEqual([
      jasmine.objectContaining({
        start: '2026-03-02',
        end: '2026-03-08',
        amount: 4,
      }),
    ]);
    expect(component.paymentObjectiveWeekBonusTotal).toBe(4);
  });

  it('removes a stale automatic addition below the global visible minimum', () => {
    const component = createComponent({
      currentUser: {
        dailyReimbursement: { '3-2-2026': 901000 },
        weeklyPaymentTargetFc: 900000,
      },
      weeklyPaymentTargetFc: 1200000,
    });
    component.employee = {
      paymentConfiguredMonthKey: '2026-03',
      paidPaymentThisMonth: true,
    };
    component.paymentObjectiveWeekBonuses = [
      {
        start: '2026-03-02',
        end: '2026-03-08',
        amount: 1,
        weeklyTotalFc: 901000,
        weeklyTargetFc: 900000,
      },
    ];
    component.paymentObjectiveWeekBonusesManuallyAdjusted = false;

    (component as any).ensurePaymentDraftForCurrentMonth();

    expect(component.paymentObjectiveWeekBonuses).toEqual([]);
    expect(component.paymentObjectiveWeekBonusTotal).toBe(0);
  });

  it('copies objective additions and their manual override into saved payment data', () => {
    const component = createComponent();
    component.employee = {};
    component.paymentObjectiveWeekBonuses = [
      { start: '2026-03-02', end: '2026-03-08', amount: 4 },
    ];
    component.paymentObjectiveWeekBonusTotal = 4;
    component.paymentObjectiveWeekBonusesManuallyAdjusted = true;

    component.setPaymentInfo();

    expect(component.employee.paymentObjectiveWeekBonusTotal).toBe('4');
    expect(component.employee.paymentObjectiveWeekBonuses).toEqual([
      jasmine.objectContaining({
        start: '2026-03-02',
        end: '2026-03-08',
        amount: 4,
      }),
    ]);
    expect(
      component.employee.paymentObjectiveWeekBonusesManuallyAdjusted
    ).toBeTrue();
  });

  it('computes the foundation balance from completed months and employee-of-the-month trophies', () => {
    const component = createComponent({ isAdmninistrator: true });

    component.employee = {
      firstName: 'Edmond',
      dateJoined: '3-15-2025',
      bestEmployeeTrophies: [
        { month: '5', year: '2025' },
        { month: '9', year: '2025' },
        { month: '1', year: '2026' },
      ],
    };

    expect(component.foundationMonthsEarned).toBe(12);
    expect(component.foundationEmployeeOfMonthCount).toBe(3);
    expect(component.foundationMonthlyContributionTotalUsd).toBe(120);
    expect(component.foundationPerformanceBonusTotalUsd).toBe(30);
    expect(component.foundationTotalUsd).toBe(150);
    expect(component.foundationWithdrawalEligible).toBeTrue();
    expect(component.foundationWithdrawableUsd).toBe(50);
  });

  it('keeps foundation withdrawals blocked before one year of service', () => {
    const component = createComponent({ isAdmninistrator: true });

    component.employee = {
      firstName: 'Noella',
      dateJoined: '10-1-2025',
      bestEmployeeTrophies: [{ month: '2', year: '2026' }],
    };

    expect(component.foundationMonthsEarned).toBe(5);
    expect(component.foundationTotalUsd).toBe(60);
    expect(component.foundationWithdrawalEligible).toBeFalse();
    expect(component.foundationWithdrawableUsd).toBe(0);
  });

  it('deducts retranched months from foundation tenure and monthly balance', () => {
    const component = createComponent({ isAdmninistrator: true });

    component.employee = {
      firstName: 'Edmond',
      dateJoined: '3-15-2025',
      bestEmployeeTrophies: [{ month: '1', year: '2026' }],
      foundationMonthDeductions: [
        {
          id: 'ded-1',
          month: 2,
          year: 2026,
          reason: 'Absence prolongée',
          amountUsd: 10,
          status: 'active',
          createdAt: Date.now(),
        },
        {
          id: 'ded-2',
          month: 1,
          year: 2026,
          reason: 'Mois non comptabilisé',
          amountUsd: 10,
          status: 'active',
          createdAt: Date.now(),
        },
      ],
    };

    expect(component.foundationRawMonthsEarned).toBe(12);
    expect(component.foundationDeductedMonthsCount).toBe(2);
    expect(component.foundationMonthsEarned).toBe(10);
    expect(component.foundationMonthlyContributionTotalUsd).toBe(100);
    expect(component.foundationPerformanceBonusTotalUsd).toBe(10);
    expect(component.foundationTotalUsd).toBe(110);
    expect(component.foundationWithdrawalEligible).toBeFalse();
  });

  it('ignores undone month deductions in foundation totals', () => {
    const component = createComponent({ isAdmninistrator: true });

    component.employee = {
      firstName: 'Edmond',
      dateJoined: '3-15-2025',
      foundationMonthDeductions: [
        {
          id: 'ded-1',
          month: 2,
          year: 2026,
          reason: 'Absence prolongée',
          amountUsd: 10,
          status: 'undone',
          createdAt: Date.now(),
        },
      ],
    };

    expect(component.foundationDeductedMonthsCount).toBe(0);
    expect(component.foundationMonthsEarned).toBe(12);
    expect(component.foundationMonthlyContributionTotalUsd).toBe(120);
    expect(component.foundationWithdrawalEligible).toBeTrue();
  });

  it('does not write attendance when the required photo upload fails', async () => {
    const data = {
      uploadAttendanceAttachment: jasmine
        .createSpy('uploadAttendanceAttachment')
        .and.rejectWith(new Error('offline')),
      verifyAttendancePhoto: jasmine.createSpy('verifyAttendancePhoto'),
      finalizeVerifiedAttendance: jasmine.createSpy(
        'finalizeVerifiedAttendance'
      ),
      updateEmployeeAttendanceForUser: jasmine.createSpy(
        'updateEmployeeAttendanceForUser'
      ),
      setAttendanceEntry: jasmine.createSpy('setAttendanceEntry'),
    };
    const component = createComponent({ currentUser: { uid: 'site-1' } });
    (component as any).data = data;
    const employee = {
      uid: 'employee-1',
      _attachmentFile: new File(['photo'], 'presence.jpg', {
        type: 'image/jpeg',
        lastModified: 1774688400000,
      }),
    };
    component.employee = employee as any;
    spyOn(window, 'alert');
    spyOn(console, 'error');

    await component.addAttendanceForEmployee(employee, 'P');

    expect(data.uploadAttendanceAttachment).toHaveBeenCalledTimes(1);
    expect(data.verifyAttendancePhoto).not.toHaveBeenCalled();
    expect(data.finalizeVerifiedAttendance).not.toHaveBeenCalled();
    expect(data.updateEmployeeAttendanceForUser).not.toHaveBeenCalled();
    expect(data.setAttendanceEntry).not.toHaveBeenCalled();
    expect(employee._attachmentFile).toBeTruthy();
  });

  it('prepares and starts uploading the optimized proof while preserving the original audit file', async () => {
    const original = new File([new Uint8Array(4_000_000)], 'presence.jpg', {
      type: 'image/jpeg',
      lastModified: 1774688400000,
    });
    const optimized = new File([new Uint8Array(280_000)], 'presence-presence.jpg', {
      type: 'image/jpeg',
      lastModified: original.lastModified,
    });
    const attachment = {
      url: 'https://firebase.test/preuploaded-presence',
      path: 'attendance_proofs/site-1/employee-1/2026-03-28/photo.jpg',
      size: optimized.size,
      contentType: optimized.type,
      uploadedAt: 1774688400000,
      uploaderId: 'site-1',
    };
    const data = {
      uploadAttendanceAttachment: jasmine
        .createSpy('uploadAttendanceAttachment')
        .and.resolveTo(attachment),
      verifyAttendancePhoto: jasmine
        .createSpy('verifyAttendancePhoto')
        .and.resolveTo({
          verificationId: 'verification-1',
          verdict: 'clear',
          reason: 'unique',
          algorithmVersion: 'test-v1',
        }),
    };
    const component = createComponent({ currentUser: { uid: 'site-1' } });
    (component as any).data = data;
    const employee: any = { uid: 'employee-1' };
    component.employee = employee;
    spyOn<any>(component, 'prepareAttendanceUploadFile').and.resolveTo({
      file: optimized,
      originalSize: original.size,
      uploadSize: optimized.size,
      width: 1280,
      height: 960,
    });
    spyOn<any>(component, 'readFirstCreated').and.resolveTo({
      date: new Date(original.lastModified),
      source: 'exif',
    });
    spyOn<any>(component, 'readExifDeviceInfo').and.resolveTo({
      make: 'Test',
      model: 'Phone',
    });
    spyOn<any>(component, 'hashFile').and.resolveTo('original-photo-hash');
    const input = document.createElement('input');
    Object.defineProperty(input, 'files', { value: [original] });

    component.onAttachmentSelected(employee, { target: input } as any);
    await employee._attendancePreparationPromise;
    await employee._attendanceUploadPromise;
    await employee._attendanceVerificationPromise;
    await employee._attachmentMetadataPromise;

    expect(data.uploadAttendanceAttachment).toHaveBeenCalledWith(
      optimized,
      'employee-1',
      'site-1',
      jasmine.any(String),
      'site-1',
      jasmine.any(String),
      jasmine.anything(),
      jasmine.objectContaining({ timeoutMs: 90_000 })
    );
    expect(employee._attachmentFile).toBe(original);
    expect(employee._attachmentHash).toBe('original-photo-hash');
    expect(employee._attendancePreparedSize).toBe(optimized.size);
    expect(employee._attendanceUploadPhase).toBe('ready');
    expect(employee._attendanceVerificationState).toBe('clear');
  });

  it('cancels and removes an uploaded proof when the modal is abandoned', async () => {
    const cancel = jasmine.createSpy('cancel').and.resolveTo(true);
    const deleteObject = jasmine.createSpy('delete').and.returnValue(of(undefined));
    const component = createComponent({ currentUser: { uid: 'site-1' } });
    (component as any).storage = {
      ref: jasmine.createSpy('ref').and.returnValue({ delete: deleteObject }),
    };
    const employee: any = {
      _attendanceUploadTask: { cancel },
      _uploadedAttendanceAttachment: {
        attachment: {
          path: 'attendance_proofs/site-1/employee-1/2026-03-28/photo.jpg',
        },
      },
    };

    component.clearAttachment(employee);
    await Promise.resolve();

    expect(cancel).toHaveBeenCalled();
    expect((component as any).storage.ref).toHaveBeenCalledWith(
      'attendance_proofs/site-1/employee-1/2026-03-28/photo.jpg'
    );
    expect(deleteObject).toHaveBeenCalled();
  });

  it('reuses a completed upload when only attendance finalization must be retried', async () => {
    const attachment = {
      url: 'https://firebase.test/presence',
      path: 'attendance_proofs/site-1/employee-1/2026-03-28/photo.jpg',
      size: 5,
      contentType: 'image/jpeg',
      uploadedAt: 1774688400000,
      uploaderId: 'site-1',
    };
    const data = {
      uploadAttendanceAttachment: jasmine
        .createSpy('uploadAttendanceAttachment')
        .and.resolveTo(attachment),
      verifyAttendancePhoto: jasmine
        .createSpy('verifyAttendancePhoto')
        .and.resolveTo({
          verificationId: 'verification-1',
          verdict: 'clear',
          reason: 'unique',
          algorithmVersion: 'test-v1',
        }),
      finalizeVerifiedAttendance: jasmine
        .createSpy('finalizeVerifiedAttendance')
        .and.returnValues(
          Promise.reject(new Error('firestore unavailable')),
          Promise.resolve({
            status: 'P',
            verdict: 'clear',
            reason: 'unique',
            attachment,
          })
        ),
    };
    const component = createComponent({ currentUser: { uid: 'site-1' } });
    (component as any).data = data;
    const employee: any = {
      uid: 'employee-1',
      attendance: {},
      attendanceAttachments: {},
      _attachmentFile: new File(['photo'], 'presence.jpg', {
        type: 'image/jpeg',
        lastModified: 1774688400000,
      }),
    };
    component.employee = employee;
    spyOn<any>(component, 'invalidateAttendanceRuleCaches').and.stub();
    spyOn(component, 'generateAttendanceTable').and.stub();
    spyOn(window, 'alert');
    spyOn(console, 'error');

    await component.addAttendanceForEmployee(employee, 'P');
    await component.addAttendanceForEmployee(employee, 'P');

    expect(data.uploadAttendanceAttachment).toHaveBeenCalledTimes(1);
    expect(data.verifyAttendancePhoto).toHaveBeenCalledTimes(1);
    expect(data.finalizeVerifiedAttendance).toHaveBeenCalledTimes(2);
    expect(employee.attendance['3-28-2026-9-0-0']).toBe('P');
    expect(employee._attachmentFile).toBeNull();
  });

  it('records a reused site photo as an anomaly even for another employee', async () => {
    const attachment = {
      url: 'https://firebase.test/reused-presence',
      path: 'attendance_proofs/site-1/employee-2/2026-03-28/photo.jpg',
      size: 5,
      contentType: 'image/jpeg',
      uploadedAt: 1774688400000,
      uploaderId: 'site-1',
    };
    const data = {
      uploadAttendanceAttachment: jasmine
        .createSpy('uploadAttendanceAttachment')
        .and.resolveTo(attachment),
      verifyAttendancePhoto: jasmine
        .createSpy('verifyAttendancePhoto')
        .and.resolveTo({
          verificationId: 'verification-duplicate',
          verdict: 'duplicate',
          reason: 'near_exact_visual',
          matchedDateISO: '2026-03-27',
          algorithmVersion: 'test-v1',
        }),
      finalizeVerifiedAttendance: jasmine
        .createSpy('finalizeVerifiedAttendance')
        .and.resolveTo({
          status: 'F',
          verdict: 'duplicate',
          reason: 'near_exact_visual',
          attachment,
        }),
    };
    const component = createComponent({ currentUser: { uid: 'site-1' } });
    (component as any).data = data;
    const employee: any = {
      uid: 'employee-2',
      attendance: {},
      attendanceAttachments: {},
      _attachmentFile: new File(['photo'], 'presence.jpg', {
        type: 'image/jpeg',
        lastModified: 1774688400000,
      }),
    };
    component.employee = employee;
    spyOn<any>(component, 'invalidateAttendanceRuleCaches').and.stub();
    spyOn(component, 'generateAttendanceTable').and.stub();
    spyOn(window, 'alert');

    await component.addAttendanceForEmployee(employee, 'P');

    expect(data.finalizeVerifiedAttendance).toHaveBeenCalledWith(
      jasmine.anything(),
      jasmine.objectContaining({
        employeeId: 'employee-2',
        requestedStatus: 'P',
        verificationId: 'verification-duplicate',
      })
    );
    expect(employee.attendance['3-28-2026-9-0-0']).toBe('F');
  });
});
