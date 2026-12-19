import { of, Subject } from 'rxjs';
import { Client } from 'src/app/models/client';
import { resolveWeeklyPaymentTargetForDate } from 'src/app/utils/weekly-payment-target.util';
import { computeWeeklyObjectiveAdjustment } from 'src/app/utils/weekly-objective-adjustment.util';

import { TodayComponent } from './today.component';

describe('TodayComponent', () => {
  function createComponent(authOverrides: Record<string, any> = {}) {
    const auth: any = {
      isAdmin: true,
      currentUser: {
        uid: 'user-1',
        email: 'admin@example.com',
        firstName: 'Admin',
        teamCode: '',
        dailyReimbursement: {},
        weeklyPaymentTargetPeriods: [],
      },
      weeklyPaymentTargetFc: 900000,
      weeklyPaymentTargetPeriods: [],
      weeklyPaymentTarget$: of(900000),
      weeklyDeductionTarget$: of(900000),
      weeklyPaymentProjection$: of({
        projectedTargetFc: null,
        effectiveDateIso: '',
        isVisible: false,
      }),
      weeklyObjectiveDeductionConfig$: of({
        bandFc: 100000,
        penaltyPerBandUsd: 1,
        bonusBandFc: 100000,
        bonusPerBandUsd: 1,
      }),
      getAllClients: () => of([]),
      getAllClientsCard: () => of([]),
      loadReceipts: () => Promise.resolve([]),
      updateWeeklyPaymentTargetPeriodsForCurrentUser: jasmine
        .createSpy('updateWeeklyPaymentTargetPeriodsForCurrentUser')
        .and.returnValue(Promise.resolve()),
      ...authOverrides,
    };

    auth.resolveWeeklyPaymentTargetForDate =
      auth.resolveWeeklyPaymentTargetForDate ||
      jasmine
        .createSpy('resolveWeeklyPaymentTargetForDate')
        .and.callFake((dateKey: string, user: any) =>
          resolveWeeklyPaymentTargetForDate({
            dateInput: dateKey,
            userPeriods: user?.weeklyPaymentTargetPeriods,
            userFallbackTargetFc: user?.weeklyPaymentTargetFc,
            globalPeriods: auth.weeklyPaymentTargetPeriods,
            globalFallbackTargetFc: auth.weeklyPaymentTargetFc,
            defaultTargetFc: 600000,
          })
        );

    auth.resolveWeeklyDeductionTargetForDate =
      auth.resolveWeeklyDeductionTargetForDate ||
      ((dateKey: string, user: any) =>
        auth.resolveWeeklyPaymentTargetForDate(dateKey, user));

    const time = {
      todaysDateMonthDayYear: () => '4-1-2026',
      getTomorrowsDateMonthDayYear: () => '4-2-2026',
      convertDateToDayMonthYear: () => '1 Avril 2026',
      getTodaysDateYearMonthDay: () => '2026-04-01',
      convertDateToMonthDayYear: (isoDate: string) => {
        const [year, month, day] = isoDate.split('-').map(Number);
        return `${month}-${day}-${year}`;
      },
      toDate: (dateKey: string) => {
        const [month, day, year] = dateKey.split('-').map(Number);
        return new Date(year, month - 1, day);
      },
      getDayOfWeek: () => 'Wednesday',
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
    } as any;

    const compute = {
      convertCongoleseFrancToUsDollars: (value: string) =>
        (Number(value || 0) / 2900).toString(),
      computeWeeklyObjectiveDeductionUsd: () => 5,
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
      findTotalForToday: (entries: Record<string, any> = {}, dateKey: string) =>
        Object.keys(entries || {})
          .filter((key) => key.startsWith(`${dateKey}-`))
          .reduce((total, key) => total + Number(entries[key] || 0), 0)
          .toFixed(2),
      findTotalGiventMonth: () => 0,
      computeExpectedPerDate: () => 0,
      isNumber: (value: any) => Number.isFinite(Number(value)),
    } as any;

    const data = {
      findClientsWithDebts: (clients: any[]) => clients || [],
      didClientStartThisWeek: () => true,
    } as any;

    const component = new TodayComponent(
      {} as any,
      auth,
      time,
      compute,
      data,
      {} as any,
      {} as any
    );

    return { component, auth };
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 3, 20));
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  it('keeps receipts live through replacements and releases the listener on exit', () => {
    const { component } = createComponent();
    const snapshots = new Subject<any[]>();
    const query = jasmine.createSpy('collection').and.returnValue({
      snapshotChanges: () => snapshots,
    });
    (component as any).afs = { collection: query };
    (component as any).time.formatEpochLongFr = () => 'Lundi';
    (component as any).loadReceipts();
    for (const url of ['initial.jpg', 'replacement.jpg']) {
      snapshots.next([{ payload: { doc: { id: 'receipt', data: () => ({ url, ts: 10 }) } } }]);
      expect(component.receipts[0].url).toBe(url);
    }
    expect(query).toHaveBeenCalledTimes(1);
    component.ngOnDestroy();
    expect(snapshots.observed).toBeFalse();
  });

  it('keeps the original direct-only payment presentation when no savings transfer exists', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: { '4-1-2026': '55000' },
        dailySavingsToPayment: {},
        weeklyPaymentTargetPeriods: [],
      },
    });
    const legacyFallback = spyOn<any>(
      component,
      'deriveSavingsPaymentFromClients'
    ).and.callThrough();

    component.initalizeInputs();

    expect(component.hasSavingsPaymentBreakdown).toBeFalse();
    expect(component.dailyDirectPaymentN).toBe(55000);
    expect(component.dailySavingsPaymentN).toBe(0);
    expect(component.hasWeeklySavingsPaymentBreakdown).toBeFalse();
    expect(component.weeklyDirectPaymentN).toBe(55000);
    expect(component.weeklySavingsPaymentN).toBe(0);
    expect(legacyFallback).not.toHaveBeenCalled();
  });

  it('splits the daily total when a savings-funded payment is recorded', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: { '4-1-2026': '55000' },
        dailySavingsToPayment: { '4-1-2026': '20000' },
        weeklyPaymentTargetPeriods: [],
      },
    });

    component.initalizeInputs();

    expect(component.hasSavingsPaymentBreakdown).toBeTrue();
    expect(component.dailyDirectPaymentN).toBe(35000);
    expect(component.dailySavingsPaymentN).toBe(20000);
    expect(component.dailyDirectPaymentPercent).toBeCloseTo(63.64, 1);
    expect(component.dailySavingsPaymentPercent).toBeCloseTo(36.36, 1);
  });

  it('splits the weekly total across direct and savings-funded payments', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {
          '3-30-2026': '400000',
          '4-1-2026': '350000',
          '4-5-2026': '200000',
        },
        dailySavingsToPayment: {
          '3-30-2026': '100000',
          '4-1-2026': '200000',
        },
        weeklyPaymentTargetPeriods: [],
      },
    });

    component.initalizeInputs();

    expect(component.hasWeeklySavingsPaymentBreakdown).toBeTrue();
    expect(component.weeklyPaymentTotalN).toBe(950000);
    expect(component.weeklyDirectPaymentN).toBe(650000);
    expect(component.weeklySavingsPaymentN).toBe(300000);
    expect(component.weeklyDirectPaymentPercent).toBeCloseTo(68.42, 1);
    expect(component.weeklySavingsPaymentPercent).toBeCloseTo(31.58, 1);
    expect(Number(component.weeklyDirectPaymentDollars)).toBeCloseTo(
      224.14,
      1
    );
    expect(Number(component.weeklySavingsPaymentDollars)).toBeCloseTo(
      103.45,
      1
    );
  });

  it('derives the weekly savings breakdown from legacy client history', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {
          '3-30-2026': '30000',
          '4-2-2026': '25000',
        },
        weeklyPaymentTargetPeriods: [],
      },
    });
    component.clients = [
      Object.assign(new Client(), {
        payments: {
          '3-30-2026-9-0-0': '10000',
          '4-2-2026-10-0-0': '15000',
        },
        savingsPayments: {
          '3-30-2026-9-0-0': '-10000',
          '4-2-2026-10-0-0': '-15000',
        },
      }),
    ];

    component.initalizeInputs();

    expect(component.hasWeeklySavingsPaymentBreakdown).toBeTrue();
    expect(component.weeklyPaymentTotalN).toBe(55000);
    expect(component.weeklySavingsPaymentN).toBe(25000);
    expect(component.weeklyDirectPaymentN).toBe(30000);
  });

  it('detects a pre-existing savings transfer from matching client history', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: { '4-1-2026': '55000' },
        weeklyPaymentTargetPeriods: [],
      },
    });
    component.clients = [
      Object.assign(new Client(), {
        payments: { '4-1-2026-9-30-0': '20000' },
        savingsPayments: { '4-1-2026-9-30-0': '-20000' },
      }),
      Object.assign(new Client(), {
        savingsPayments: { '4-1-2026-11-0-0': '-5000' },
      }),
    ];

    component.initalizeInputs();

    expect(component.hasSavingsPaymentBreakdown).toBeTrue();
    expect(component.dailyDirectPaymentN).toBe(35000);
    expect(component.dailySavingsPaymentN).toBe(20000);
  });

  it('uses the target active on the monday of the selected week in the summary card', () => {
    const { component, auth } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {
          '3-30-2026': 650000,
        },
        weeklyPaymentTargetPeriods: [],
      },
      weeklyPaymentTargetFc: 900000,
      weeklyPaymentTargetPeriods: [
        {
          startDateIso: '2026-01-01',
          endDateIso: '2026-03-31',
          targetFc: 600000,
        },
      ],
    });

    component.weekPickerStartDate = '2026-04-01';

    component.updateWeekPickerTotals();

    expect(auth.resolveWeeklyPaymentTargetForDate).toHaveBeenCalledWith(
      '3-30-2026',
      auth.currentUser
    );
    expect(component.weekPickerTargetFc).toBe(600000);
    expect(component.weekPickerTargetReached).toBeTrue();
  });

  it('saves a user-specific dated weekly minimum period for admins', async () => {
    const updateSpy = jasmine
      .createSpy('updateWeeklyPaymentTargetPeriodsForCurrentUser')
      .and.returnValue(Promise.resolve());
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {},
        weeklyPaymentTargetPeriods: [
          {
            startDateIso: '2026-01-01',
            endDateIso: '2026-03-31',
            targetFc: 600000,
          },
        ],
      },
      updateWeeklyPaymentTargetPeriodsForCurrentUser: updateSpy,
    });
    spyOn(window, 'alert');
    spyOn<any>(component, 'syncWeeklyTargetFc');

    component.weeklyTargetPeriodStartDateInput = '2026-04-01';
    component.weeklyTargetPeriodEndDateInput = '2026-06-30';
    component.weeklyTargetPeriodAmountInput = '900000';

    await component.saveWeeklyTargetPeriodForUser();

    expect(updateSpy).toHaveBeenCalledWith([
      {
        startDateIso: '2026-01-01',
        endDateIso: '2026-03-31',
        targetFc: 600000,
      },
      {
        startDateIso: '2026-04-01',
        endDateIso: '2026-06-30',
        targetFc: 900000,
      },
    ]);
    expect(component.weeklyTargetPeriodStartDateInput).toBe('');
    expect(component.weeklyTargetPeriodEndDateInput).toBe('');
    expect(component.weeklyTargetPeriodAmountInput).toBe('');
    expect(window.alert).toHaveBeenCalledWith('Période spécifique enregistrée');
  });

  it('stores the historical weekly target on each deduction entry', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {
          '3-30-2026': 180000,
          '3-31-2026': 0,
          '4-1-2026': 0,
          '4-2-2026': 0,
          '4-3-2026': 0,
          '4-4-2026': 0,
          '4-5-2026': 0,
        },
        weeklyPaymentTargetPeriods: [],
      },
      weeklyPaymentTargetFc: 900000,
      weeklyPaymentTargetPeriods: [
        {
          startDateIso: '2026-01-01',
          endDateIso: '2026-03-31',
          targetFc: 600000,
        },
      ],
    });

    component.selectedShortfallMonth = '2026-04';

    (component as any).computeMonthlyWeeklyShortfalls();

    expect(component.weeklyShortfalls.length).toBeGreaterThan(0);
    expect(component.weeklyShortfalls[0].label).toContain('30 Mars - 5 Avril 2026');
    expect(component.weeklyShortfalls[0].targetFc).toBe(600000);
    expect(component.weeklyShortfalls[0].deductionTargetFc).toBe(600000);
  });

  it('shows the visible target while calculating the deduction from the payroll threshold', () => {
    const computeDeduction = jasmine
      .createSpy('computeWeeklyObjectiveDeductionUsd')
      .and.returnValue(2);
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        dailyReimbursement: {
          '4-6-2026': 700000,
        },
        weeklyPaymentTargetPeriods: [],
      },
      weeklyPaymentTargetFc: 1200000,
      resolveWeeklyDeductionTargetForDate: () => 900000,
    });
    component.compute.computeWeeklyObjectiveDeductionUsd = computeDeduction;
    component.selectedShortfallMonth = '2026-04';

    (component as any).computeMonthlyWeeklyShortfalls();

    const row = component.weeklyShortfalls.find(
      (item) => item.label.includes('6-12 Avril 2026')
    );
    expect(row?.targetFc).toBe(1200000);
    expect(row?.deductionTargetFc).toBe(900000);
    expect(computeDeduction).toHaveBeenCalledWith(700000, 900000);
  });

  it('includes entree du jour in admin editable daily cards', () => {
    const { component } = createComponent();

    expect(component.dailyFieldConfigs).toContain(
      jasmine.objectContaining({
        key: 'investments',
        label: 'Entree du Jour',
      })
    );
  });

  it('shows the summed entree du jour value for the selected date', () => {
    const { component } = createComponent({
      currentUser: {
        uid: 'user-1',
        teamCode: '',
        dailyReimbursement: {},
        investments: {
          '4-1-2026-8-0-0': '150000',
          '4-1-2026-9-0-0': '250000',
        },
      },
    });

    component.initalizeInputs();

    expect(component.getDailyFieldCurrentValue('investments')).toBe('400000.00');
  });

  it('opens a money-in-hands choice modal for entree du jour edits', async () => {
    const { component } = createComponent();
    const field = { key: 'investments', input: '200000' };

    await component.submitDailyField(field);

    expect(component.showInvestmentMoneyInHandsModal).toBeTrue();
    expect(component.pendingInvestmentValue).toBe('200000');
  });

  it('requires a personal code before showing weekly shortfall details', () => {
    const { component } = createComponent({
      isAdmin: false,
      currentUser: {
        uid: 'user-1',
        email: 'employee@example.com',
        firstName: 'Employee',
        teamCode: '2468',
        dailyReimbursement: {},
        weeklyPaymentTargetPeriods: [],
      },
    });

    component.openWeeklyShortfallDeductionModal();

    expect(component.showCodeModal).toBeTrue();
    expect(component.showWeeklyShortfallDeductionModal).toBeFalse();
    expect(component.selectedWeeklyShortfall).toBeNull();
  });

  it('opens pending weekly shortfall details after the correct code', () => {
    const { component } = createComponent({
      isAdmin: false,
      currentUser: {
        uid: 'user-1',
        email: 'employee@example.com',
        firstName: 'Employee',
        teamCode: '2468',
        dailyReimbursement: {},
        weeklyPaymentTargetPeriods: [],
      },
    });

    component.openWeeklyShortfallDeductionModal();
    component.payCodeInput.setValue('2468');
    component.unlockPayment();

    expect(component.isPayUnlocked).toBeTrue();
    expect(component.showCodeModal).toBeFalse();
    expect(component.showWeeklyShortfallDeductionModal).toBeTrue();
    expect(component.selectedWeeklyShortfall).not.toBeNull();
  });

  it('shows the essential path from deductions to the first unlimited bonus', () => {
    const { component } = createComponent();
    component.selectedWeeklyShortfall = {
      start: new Date(2026, 6, 20),
      end: new Date(2026, 6, 26),
      label: '20-26 Juillet 2026',
      targetFc: 1200000,
      deductionTargetFc: 900000,
      totalFc: 34000,
      totalUsd: 0,
      deductionUsd: 9,
      adjustmentKind: 'deduction',
      adjustmentUsd: 9,
      signedAdjustmentUsd: -9,
      isComplete: false,
    };

    expect(
      component.selectedShortfallMilestones.map((milestone) => ({
        amountFc: milestone.amountFc,
        adjustmentLabel: milestone.adjustmentLabel,
      }))
    ).toEqual([
      { amountFc: 600000, adjustmentLabel: '-$3' },
      { amountFc: 900000, adjustmentLabel: '$0' },
      { amountFc: 1200000, adjustmentLabel: '+$1' },
    ]);
  });

  it('hides the projected weekly target when projection visibility is off', () => {
    const { component } = createComponent({
      weeklyPaymentProjection$: of({
        projectedTargetFc: 1200000,
        effectiveDateIso: '2026-07-01',
        isVisible: false,
      }),
    });

    component.projectedWeeklyTargetFc = 1200000;
    component.projectedWeeklyTargetEffectiveDate = '2026-07-01';
    component.projectedWeeklyTargetVisible = false;

    expect(component.hasProjectedWeeklyTarget).toBeFalse();
  });

  it('shows the projected weekly target when projection visibility is on', () => {
    const { component } = createComponent({
      weeklyPaymentProjection$: of({
        projectedTargetFc: 1200000,
        effectiveDateIso: '2026-07-01',
        isVisible: true,
      }),
    });

    component.projectedWeeklyTargetFc = 1200000;
    component.projectedWeeklyTargetEffectiveDate = '2026-07-01';
    component.projectedWeeklyTargetVisible = true;

    expect(component.hasProjectedWeeklyTarget).toBeTrue();
  });
});
