import { Subject, takeUntil } from 'rxjs';
import { OnDestroy, Component, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import {
  AuthService,
  WeeklyObjectiveDeductionConfig,
  WeeklyPaymentProjection,
} from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { TimeService } from 'src/app/services/time.service';
import { Client } from 'src/app/models/client';
import { DataService } from 'src/app/services/data.service';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { ElementRef } from '@angular/core';
import { FormControl } from '@angular/forms';
import { Card } from 'src/app/models/card';
import { WeeklyPaymentTargetPeriod } from 'src/app/models/weekly-payment-target';
import {
  hasOverlappingWeeklyPaymentTargetPeriods,
  normalizeWeeklyPaymentTargetPeriods,
  parseWeeklyPaymentTargetDate,
} from 'src/app/utils/weekly-payment-target.util';
import { WeeklyObjectiveAdjustmentKind } from 'src/app/utils/weekly-objective-adjustment.util';
interface Receipt {
  docId: string;
  url: string;
  ts: number;
  frenchDate: string;
  amount?: number;
}
interface WeeklyShortfall {
  start: Date;
  end: Date;
  label: string;
  targetFc: number;
  deductionTargetFc: number;
  totalFc: number;
  totalUsd: number;
  deductionUsd: number;
  adjustmentKind: WeeklyObjectiveAdjustmentKind;
  adjustmentUsd: number;
  signedAdjustmentUsd: number;
  isComplete: boolean;
}
interface WeeklyAdjustmentMilestone {
  amountFc: number;
  label: string;
  adjustmentLabel: string;
  kind: WeeklyObjectiveAdjustmentKind;
}
type WeeklyProgressTone = 'red' | 'yellow' | 'orange' | 'green';
type PaymentPerformanceMode = 'day' | 'week';
interface WeeklyProgressMarker {
  amountFc: number;
  label: string;
  percent: number;
}
interface PaymentPerformanceWeekRow {
  label: string;
  rangeLabel: string;
  expectedFc: number;
  expectedDollars: number;
  actualFc: number;
  actualDollars: number;
  remainingFc: number;
  remainingDollars: number;
  percent: number;
  tone: WeeklyProgressTone;
}
@Component({
  selector: 'app-today',
  templateUrl: './today.component.html',
  styleUrls: ['./today.component.css'],
})
export class TodayComponent implements OnDestroy {
  private readonly destroy$ = new Subject<void>();

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;
  newReceiptAmount: number | null = null; // ➋ binds the upload field

  // === Simplified verification state (no Math in template) ===
  moneyInHands: string = '0';
  moneyInHandsN: number = 0; // numeric version for comparisons
  requestTotalToday: number = 0; // identical logic to "Total" in request-today
  moneyInHandsTotalN: number = 0;
  okMoney: boolean = true;
  okRequested: boolean = true;
  okCount: number = 0;

  // ── NEW: reasons (comments) completeness summary ────────────────
  reasonsMissing: number = 0; // number of clients w/o comment for the date
  reasonsTotal: number = 0; // number of clients who should have paid but didn't
  okReasons: boolean = true; // true when reasonsMissing === 0

  cards: Card[] = [];
  detailOpen = false;

  dailyCardPayments: string = '0'; // for + side (carte)
  dailyCardReturns: string = '0'; // for + side (carte)
  formulaPlus: { label: string; v: number }[] = [];
  formulaMinus: { label: string; v: number }[] = [];
  formulaPlusSumN = 0;
  formulaMinusSumN = 0;
  formulaNetN = 0;

  notPaidAmountTodayN: number = 0;
  requestTotalTomorrow: number = 0;

  constructor(
    private router: Router,
    public auth: AuthService,
    private time: TimeService,
    public compute: ComputationService,
    private data: DataService,
    private afs: AngularFirestore,
    private storage: AngularFireStorage
  ) {}
  ngOnInit() {
    this.paymentPerformanceDate = this.requestDate;
    this.initalizeInputs();
    this.detailOpen = new Date().getHours() >= 16; // 4pm works better
    this.weekPickerStartDate = this.requestDate;
    this.selectedShortfallMonth = this.currentMonthKey();
    this.updateWeekPickerTotals();
    this.auth.weeklyPaymentTarget$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.syncWeeklyTargetFc();
    });
    this.auth.weeklyDeductionTarget$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.computeMonthlyWeeklyShortfalls();
    });
    this.auth.weeklyPaymentProjection$.pipe(takeUntil(this.destroy$)).subscribe(
      (projection: WeeklyPaymentProjection) => {
        this.projectedWeeklyTargetFc = projection.projectedTargetFc;
        this.projectedWeeklyTargetEffectiveDate = projection.effectiveDateIso;
        this.projectedWeeklyTargetVisible = projection.isVisible;
      }
    );
    this.auth.weeklyObjectiveDeductionConfig$.pipe(takeUntil(this.destroy$)).subscribe(
      (config: WeeklyObjectiveDeductionConfig) => {
        this.weeklyObjectiveDeductionConfig = { ...config };
      }
    );
    this.auth.getAllClients().pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      this.clients = data;
      this.weeklyExpectedTotalN = this.computeWeeklyExpectedTotal(
        this.requestDateCorrectFormat
      );
      this.weeklyExpectedTotalDollars = this.compute
        .convertCongoleseFrancToUsDollars(this.weeklyExpectedTotalN.toString())
        .toString();
      this.syncWeeklyExpectedProgress();
      this.updateWeekPickerTotals();

      this.recomputeHeaderReasons();
      this.syncDailyPaymentBreakdown();
      this.syncWeeklyPaymentBreakdown(this.requestDateCorrectFormat);

      this.findClientsWithDebts();
      this.computeRequestTotalSameAsRequestToday(); // NEW
      this.updatePaymentPerformanceWeeks();
    });

    this.auth.getAllClientsCard().pipe(takeUntil(this.destroy$)).subscribe((cards: any) => {
      this.cards = cards;
      this.computeRequestTotalSameAsRequestToday(); // NEW
    });
    this.loadReceipts();
  }
  clients?: Client[] = [];
  clientsWithDebts: Client[] = [];
  receipts: Receipt[] = [];
  receiptDeletingId = '';
  selectedTs = 0; //  ←  add this line
  showAllReceipts = false; // For admin to expand and see all receipts

  percentage: string = '0';
  perc: number = 0;
  dailyLending: string = '0';
  dailyPayment: string = '0';
  dailyDirectPaymentN: number = 0;
  dailySavingsPaymentN: number = 0;
  dailyDirectPaymentDollars: string = '0';
  dailySavingsPaymentDollars: string = '0';
  dailyDirectPaymentPercent: number = 100;
  dailySavingsPaymentPercent: number = 0;
  dailyMobileMoneyPayment: string = '0';
  dailyMobileMoneyPaymentN: number = 0;
  dailyPaymentDollars: string = '0';
  weeklyPaymentTotalN: number = 0;
  weeklyPaymentTotalDollars: string = '0';
  weeklyDirectPaymentN: number = 0;
  weeklySavingsPaymentN: number = 0;
  weeklyDirectPaymentDollars: string = '0';
  weeklySavingsPaymentDollars: string = '0';
  weeklyDirectPaymentPercent: number = 100;
  weeklySavingsPaymentPercent: number = 0;
  weeklyExpectedTotalN: number = 0;
  weeklyExpectedTotalDollars: string = '0';
  weeklyExpectedProgressPercent: number = 0;
  weeklyExpectedProgressTone: WeeklyProgressTone = 'red';
  weeklyTargetFc: number = 600000;
  projectedWeeklyTargetFc: number | null = null;
  projectedWeeklyTargetEffectiveDate = '';
  projectedWeeklyTargetVisible = false;
  weeklyTargetInput: string = '';
  weeklyTargetPeriodStartDateInput = '';
  weeklyTargetPeriodEndDateInput = '';
  weeklyTargetPeriodAmountInput = '';
  weeklyTargetPeriodSaving = false;
  weeklyProgressPercent: number = 0;
  weeklyTargetReached: boolean = false;
  weeklyProgressTone: WeeklyProgressTone = 'red';
  weeklyProgressStatusLabel = 'À faire';
  weeklyProgressMarkers: WeeklyProgressMarker[] = [];
  weeklyRangeLabel: string = '';
  paymentPerformanceMode: PaymentPerformanceMode = 'day';
  paymentPerformanceDate: string = '';
  paymentPerformanceWeeks: PaymentPerformanceWeekRow[] = [];
  weekPickerStartDate: string = '';
  weekPickerRangeLabel: string = '';
  weekPickerStartLabel: string = '';
  weekPickerEndLabel: string = '';
  weekPickerTotalN: number = 0;
  weekPickerTotalDollars: string = '0';
  weekPickerExpectedTotalN: number = 0;
  weekPickerExpectedTotalDollars: string = '0';
  weekPickerTargetFc: number = 600000;
  weekPickerTargetReached: boolean = false;
  weekPickerProgressPercent: number = 0;
  weekPickerProgressTone: WeeklyProgressTone = 'red';
  weekPickerProgressStatusLabel = 'À faire';
  weekPickerProgressMarkers: WeeklyProgressMarker[] = [];
  weeklyShortfalls: WeeklyShortfall[] = [];
  selectedShortfallMonth = '';
  selectedWeeklyShortfall: WeeklyShortfall | null = null;
  showWeeklyShortfallDeductionModal = false;
  private weeklyShortfallModalPending = false;
  private pendingWeeklyShortfall?: WeeklyShortfall;
  weeklyObjectiveDeductionConfig: WeeklyObjectiveDeductionConfig = {
    bandFc: 100000,
    penaltyPerBandUsd: 1,
    bonusBandFc: 100000,
    bonusPerBandUsd: 1,
  };
  dailyFees: string = '0';
  dailyReserve: string = '0';
  dailyInvestment: string = '0';
  monthlyEntryExitAmount: string = '0';
  monthlyEntryExitPeriodLabel: string = '';
  dailySaving: string = '0';
  dailySavingReturns: string = '0';
  dailyFeesReturns: string = '0';
  dailyMoneyRequests: string = '0';
  tomorrowMoneyRequests: string = '0';
  dailyExpense: string = '0';
  dailyLoss: string = '0';
  expectedReserve: string = '0';
  expectedReserveInDollars: string = '0';
  // ➊ clef de date déjà au bon format « MM-DD-YYYY »
  todayKey = '';

  // ➋ configuration des champs à éditer
  dailyFieldConfigs = [
    { key: 'dailyReimbursement', label: 'Paiement du Jour', input: '' },
    { key: 'dailyLending', label: 'Emprunt du Jour', input: '' },
    { key: 'investments', label: 'Entree du Jour', input: '' },
    { key: 'dailySaving', label: 'Épargne du Jour', input: '' },
    { key: 'dailySavingReturns', label: 'Retrait Épargne Du Jour', input: '' },
    { key: 'dailyFeesReturns', label: 'Retrait Frais', input: '' },
    { key: 'feesData', label: 'Frais Du Jour', input: '' },
    { key: 'dailyCardPayments', label: 'Paiement Carte Du Jour', input: '' },
    { key: 'dailyCardReturns', label: 'Retrait Carte Du Jour', input: '' },
    { key: 'dailyCardBenefits', label: 'Carte Benefice Du Jour', input: '' },
  ];
  showInvestmentMoneyInHandsModal = false;
  pendingInvestmentValue = '';

  totalPerfomance: number = 0;

  linkPaths: (string | null)[] = [
    '/not-paid-today',
    '/daily-payments',
    '/daily-lendings',
    '/daily-fees',
    '/add-reserve',
    '/add-investment',
    '/daily-savings',
    '/daily-savings-returns',
    '/daily-returns',
    '/request-today',
    '/request-tomorrow',
    '/add-expense',
    '/add-loss',
    null,
  ];
  summary: string[] = [
    "N'ont pas Payé Aujourdhui",
    'Paiement Du Jour',
    'Emprunt Du Jour',
    'Frais De Membre Du Jour',
    'Reserve Du Jour',
    'Entrée Du Jour',
    'Epargne Du Jour',
    'Retrait Epargne Du Jour',
    `Retrait Frais De Membre Du Jour`,
    'Argent Demandé Pour Aujourdhui',
    'Argent Demandé Pour Demain',
    'Depense Du Jour',
    'Perte Du Jour',
    'Entrées / Sorties Du Mois',
  ];
  summarySubtitles: string[] = [
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  valuesConvertedToDollars: string[] = [];

  imagePaths: string[] = [
    '../../../assets/img/late-payment.png',
    '../../../assets/img/daily-reimbursement.png',
    '../../../assets/img/daily-payment.png',
    '../../../assets/img/member.svg',
    '../../../assets/img/reserve.svg',
    '../../../assets/img/invest.svg',
    '../../../assets/img/saving.svg',
    '../../../assets/img/saving.svg',
    '../../../assets/img/return.png',
    '../../../assets/img/request-money.png',
    '../../../assets/img/request-money.png',
    '../../../assets/img/expense.svg',
    '../../../assets/img/loss.png',
    '../../../assets/img/reserve.svg',
  ];

  today = this.time.todaysDateMonthDayYear();
  tomorrow = this.time.getTomorrowsDateMonthDayYear();
  frenchDate = this.time.convertDateToDayMonthYear(this.today);
  private readonly weeklyFloorMilestoneFc = 600000;
  private readonly weeklyStretchMilestoneFc = 900000;
  requestDate: string = this.time.getTodaysDateYearMonthDay();
  requestDateCorrectFormat = this.today;
  day: string = new Date().toLocaleString('en-US', { weekday: 'long' });
  summaryContent: string[] = [];
  selectedDocId: string | null = null;
  searchText = '';
  isSunday = new Date().getDay() === 0;

  // ───── unlocking state ─────────────────────────────────────────
  codesStored: string[] = (this.auth.currentUser?.teamCode ?? '')
    .split('-')
    .map((c: any) => c.trim())
    .filter((c: any) => !!c);

  isPayUnlocked = false; // everyone starts locked
  isSavingUnlocked = false; // everyone starts locked
  isPercentageUnlocked = false; // percentage display starts locked for non-admin
  showCodeModal = false; // controls the modal visibility
  payCodeInput = new FormControl('');
  payErrMsg = '';

  openCodeModal() {
    this.showCodeModal = true;
  }
  closeCodeModal() {
    this.showCodeModal = false;
    this.weeklyShortfallModalPending = false;
    this.pendingWeeklyShortfall = undefined;
  }

  unlockPayment() {
    const entered = this.payCodeInput.value?.trim() || '';
    if (this.codesStored.includes(entered)) {
      const shouldOpenWeeklyShortfallModal =
        this.weeklyShortfallModalPending;
      const pendingWeeklyShortfall = this.pendingWeeklyShortfall;

      this.isPayUnlocked = true;
      this.isSavingUnlocked = true;
      this.isPercentageUnlocked = true; // also unlock percentage display
      this.showCodeModal = false;
      this.payErrMsg = '';
      this.weeklyShortfallModalPending = false;
      this.pendingWeeklyShortfall = undefined;

      if (shouldOpenWeeklyShortfallModal) {
        this.openWeeklyShortfallDeductionModal(pendingWeeklyShortfall);
      }
    } else {
      this.payErrMsg = 'Code incorrect – réessayez !';
      this.payCodeInput.setValue('');
    }
  }
  onDetailsToggle(evt: Event) {
    this.detailOpen = (evt.target as HTMLDetailsElement).open;
  }

  trackBySummaryIndex(index: number) {
    return index;
  }

  private getCurrentMonthYear(): { month: number; year: number } {
    const today = new Date();
    return { month: today.getMonth() + 1, year: today.getFullYear() };
  }

  initalizeInputs() {
    // ➊ clef de date déjà au bon format « MM-DD-YYYY »
    this.todayKey = this.requestDateCorrectFormat;

    this.dailyCardPayments =
      this.auth.currentUser?.dailyCardPayments?.[
        this.requestDateCorrectFormat
      ] ?? '0';
    this.dailyCardReturns =
      this.auth.currentUser?.dailyCardReturns?.[
        this.requestDateCorrectFormat
      ] ?? '0';

    // ✅ Argent en main = moneyInHands + cardsMoney (both can be string or undefined)
    const moneyInHandsStr = this.auth.currentUser?.moneyInHands ?? '0';
    const cardsMoneyStr = this.auth.currentUser?.cardsMoney ?? '0';
    this.moneyInHandsTotalN =
      (Number(moneyInHandsStr) || 0) + (Number(cardsMoneyStr) || 0);

    this.updateOkChips(); // reflect any immediate change
    this.dailyLending =
      this.auth.currentUser?.dailyLending?.[this.requestDateCorrectFormat] ??
      '0';
    this.dailySaving =
      this.auth.currentUser?.dailySaving?.[this.requestDateCorrectFormat] ??
      '0';
    this.dailySavingReturns =
      this.auth.currentUser?.dailySavingReturns?.[
        this.requestDateCorrectFormat
      ] ?? '0';
    this.dailyFeesReturns =
      this.auth.currentUser?.dailyFeesReturns?.[
        this.requestDateCorrectFormat
      ] ?? '0';

    console.log('fees returns', this.dailyFeesReturns);
    this.dailyMoneyRequests =
      this.auth.currentUser?.dailyMoneyRequests?.[
        this.requestDateCorrectFormat
      ] ?? '0';
    this.tomorrowMoneyRequests =
      this.auth.currentUser?.dailyMoneyRequests?.[this.tomorrow] ?? '0';
    this.dailyPayment =
      this.auth.currentUser?.dailyReimbursement?.[
        this.requestDateCorrectFormat
      ] ?? '0';
    this.syncDailyPaymentBreakdown();
    this.dailyMobileMoneyPayment =
      this.auth.currentUser?.dailyMobileMoneyPayment?.[
        this.requestDateCorrectFormat
      ] ?? '0';
    this.dailyMobileMoneyPaymentN = Number(this.dailyMobileMoneyPayment) || 0;
    this.dailyFees =
      this.auth.currentUser?.feesData?.[this.requestDateCorrectFormat] ?? '0';
    this.dailyReserve = this.compute
      .findTotalForToday(
        this.auth.currentUser.reserve,
        this.requestDateCorrectFormat
      )
      .toString();
    this.dailyExpense = this.compute
      .findTotalForToday(
        this.auth.currentUser.expenses,
        this.requestDateCorrectFormat
      )
      .toString();
    this.dailyLoss = this.compute
      .findTotalForToday(
        this.auth.currentUser.losses,
        this.requestDateCorrectFormat
      )
      .toString();

    this.dailyInvestment = this.compute
      .findTotalForToday(
        this.auth.currentUser.investments,
        this.requestDateCorrectFormat
      )
      .toString();
    const currentMonthYear = this.getCurrentMonthYear();
    const monthlyReserve = this.compute.findTotalGiventMonth(
      this.auth.currentUser.reserve,
      currentMonthYear.month,
      currentMonthYear.year
    );
    const monthlyInvestment = this.compute.findTotalGiventMonth(
      this.auth.currentUser.investments,
      currentMonthYear.month,
      currentMonthYear.year
    );
    this.monthlyEntryExitAmount = (
      Number(monthlyReserve) - Number(monthlyInvestment)
    ).toString();
    this.monthlyEntryExitPeriodLabel = `${
      this.time.monthFrenchNames[currentMonthYear.month - 1]
    } ${currentMonthYear.year}`;
    this.summarySubtitles[
      13
    ] = `Reserve Du Mois - Investissement Du Mois · ${this.monthlyEntryExitPeriodLabel}`;

    this.dailyMoneyRequests =
      this.dailyMoneyRequests === undefined ? '0' : this.dailyMoneyRequests;
    this.tomorrowMoneyRequests =
      this.tomorrowMoneyRequests === undefined
        ? '0'
        : this.tomorrowMoneyRequests;
    this.summaryContent = [
      `${this.notPaidAmountTodayN}`, // was ``
      ` ${this.dailyPayment}`,
      ` ${this.dailyLending}`,
      ` ${this.dailyFees}`,
      ` ${this.dailyReserve}`,
      `${this.dailyInvestment}`,
      `${this.dailySaving}`,
      `${this.dailySavingReturns}`,
      `${this.dailyFeesReturns}`,
      `${this.requestTotalToday}`, // was ''
      `${this.requestTotalTomorrow}`, // was ''
      `${this.dailyExpense}`,
      `${this.dailyLoss}`,
      `${this.monthlyEntryExitAmount}`,
    ];
    this.dailyPaymentDollars = this.compute
      .convertCongoleseFrancToUsDollars(this.dailyPayment)
      .toString();
    this.weeklyPaymentTotalN = this.computeWeeklyPaymentTotal(
      this.requestDateCorrectFormat
    );
    this.weeklyPaymentTotalDollars = this.compute
      .convertCongoleseFrancToUsDollars(this.weeklyPaymentTotalN.toString())
      .toString();
    this.syncWeeklyPaymentBreakdown(this.requestDateCorrectFormat);
    this.weeklyExpectedTotalN = this.computeWeeklyExpectedTotal(
      this.requestDateCorrectFormat
    );
    this.weeklyExpectedTotalDollars = this.compute
      .convertCongoleseFrancToUsDollars(this.weeklyExpectedTotalN.toString())
      .toString();
    this.weeklyRangeLabel = this.computeWeeklyRangeLabel(
      this.requestDateCorrectFormat
    );
    this.syncWeeklyTargetFc();
    this.valuesConvertedToDollars = [
      `${this.compute.convertCongoleseFrancToUsDollars(
        this.notPaidAmountTodayN.toString()
      )}`, // was ``
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyPayment)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyLending)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyFees)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyReserve)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyInvestment)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailySaving)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(
        this.dailySavingReturns
      )}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyFeesReturns)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(
        this.requestTotalToday.toString()
      )}`, // was ``
      `${this.compute.convertCongoleseFrancToUsDollars(
        this.requestTotalTomorrow.toString()
      )}`, // was ``
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyExpense)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(this.dailyLoss)}`,
      `${this.compute.convertCongoleseFrancToUsDollars(
        this.monthlyEntryExitAmount
      )}`,
    ];
    this.recomputeMoneyInHandsTrace();
    this.updatePaymentPerformanceWeeks();
  }

  get hasSavingsPaymentBreakdown(): boolean {
    return this.dailySavingsPaymentN > 0;
  }

  get hasWeeklySavingsPaymentBreakdown(): boolean {
    return this.weeklySavingsPaymentN > 0;
  }

  private syncDailyPaymentBreakdown(): void {
    const total = this.nonNegativeFiniteNumber(this.dailyPayment);
    const savingsTotals = this.auth.currentUser?.dailySavingsToPayment;
    const hasSourceTracking = savingsTotals !== undefined;
    const recordedSavings = total === 0
      ? 0
      : hasSourceTracking
      ? this.nonNegativeFiniteNumber(
          savingsTotals?.[this.requestDateCorrectFormat]
        )
      : this.deriveSavingsPaymentFromClients(this.requestDateCorrectFormat);

    this.dailySavingsPaymentN = Math.min(total, recordedSavings);
    this.dailyDirectPaymentN = Math.max(
      0,
      total - this.dailySavingsPaymentN
    );
    this.dailyDirectPaymentDollars = this.compute
      .convertCongoleseFrancToUsDollars(
        this.dailyDirectPaymentN.toString()
      )
      .toString();
    this.dailySavingsPaymentDollars = this.compute
      .convertCongoleseFrancToUsDollars(
        this.dailySavingsPaymentN.toString()
      )
      .toString();
    this.dailyDirectPaymentPercent =
      total > 0 ? (this.dailyDirectPaymentN / total) * 100 : 100;
    this.dailySavingsPaymentPercent =
      total > 0 ? (this.dailySavingsPaymentN / total) * 100 : 0;
  }

  private syncWeeklyPaymentBreakdown(dateKey: string): void {
    const { start, end } = this.getWeekBounds(dateKey);
    const payments = this.auth.currentUser?.dailyReimbursement || {};
    const savingsTotals = this.auth.currentUser?.dailySavingsToPayment;
    const hasSourceTracking = savingsTotals !== undefined;
    let recordedSavings = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
      const dayKey = this.formatDateKey(cursor);
      const dayTotal = this.nonNegativeFiniteNumber(
        (payments as Record<string, unknown>)[dayKey]
      );
      const daySavings = dayTotal === 0
        ? 0
        : hasSourceTracking
        ? this.nonNegativeFiniteNumber(savingsTotals?.[dayKey])
        : this.deriveSavingsPaymentFromClients(dayKey);

      recordedSavings += Math.min(dayTotal, daySavings);
      cursor.setDate(cursor.getDate() + 1);
    }

    const total = this.nonNegativeFiniteNumber(this.weeklyPaymentTotalN);
    this.weeklySavingsPaymentN = Math.min(total, recordedSavings);
    this.weeklyDirectPaymentN = Math.max(
      0,
      total - this.weeklySavingsPaymentN
    );
    this.weeklyDirectPaymentDollars = this.compute
      .convertCongoleseFrancToUsDollars(
        this.weeklyDirectPaymentN.toString()
      )
      .toString();
    this.weeklySavingsPaymentDollars = this.compute
      .convertCongoleseFrancToUsDollars(
        this.weeklySavingsPaymentN.toString()
      )
      .toString();
    this.weeklyDirectPaymentPercent =
      total > 0 ? (this.weeklyDirectPaymentN / total) * 100 : 100;
    this.weeklySavingsPaymentPercent =
      total > 0 ? (this.weeklySavingsPaymentN / total) * 100 : 0;
  }

  private deriveSavingsPaymentFromClients(dateKey: string): number {
    return (this.clients || []).reduce((total, client) => {
      const currentSavings = client.savingsPayments || {};
      const currentTransferTotal = this.sumMatchingSavingsTransfers(
        client,
        currentSavings,
        dateKey
      );
      const previousTransferTotal = this.sumMatchingSavingsTransfers(
        client,
        client.previousSavingsPayments || {},
        dateKey,
        currentSavings
      );

      return total + currentTransferTotal + previousTransferTotal;
    }, 0);
  }

  private sumMatchingSavingsTransfers(
    client: Client,
    savingsPayments: Record<string, string>,
    dateKey: string,
    keysToSkip: Record<string, string> = {}
  ): number {
    return Object.entries(savingsPayments).reduce(
      (total, [entryKey, savingsValue]) => {
        if (
          keysToSkip[entryKey] !== undefined ||
          !entryKey.startsWith(`${dateKey}-`)
        ) {
          return total;
        }

        const savingsWithdrawal = -Number(savingsValue);
        if (!Number.isFinite(savingsWithdrawal) || savingsWithdrawal <= 0) {
          return total;
        }

        const matchingPayment = this.nonNegativeFiniteNumber(
          client.payments?.[entryKey] ?? client.previousPayments?.[entryKey]
        );
        return total + Math.min(savingsWithdrawal, matchingPayment);
      },
      0
    );
  }

  private nonNegativeFiniteNumber(value: unknown): number {
    const numberValue = Number(value ?? 0);
    return Number.isFinite(numberValue) ? Math.max(0, numberValue) : 0;
  }

  private computeWeeklyPaymentTotal(dateKey: string): number {
    const { start, end } = this.getWeekBounds(dateKey);
    const payments = this.auth.currentUser?.dailyReimbursement || {};
    let total = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
      const key = this.formatDateKey(cursor);
      const amount = Number((payments as any)[key] ?? 0);
      if (!Number.isNaN(amount)) {
        total += amount;
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    return total;
  }

  private computeWeeklyExpectedTotal(dateKey: string): number {
    const { start, end } = this.getWeekBounds(dateKey);
    const clientsWithDebts = this.data.findClientsWithDebts(this.clients || []);
    let total = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
      const dayKey = this.formatDateKey(cursor);
      const dayName = this.time.getDayOfWeek(dayKey);
      const clientsExpectedForDay = clientsWithDebts.filter((client) => {
        return (
          Number(client.debtLeft) > 0 &&
          client.paymentDay === dayName &&
          this.data.didClientStartThisWeek(client)
        );
      });

      total += this.compute.computeExpectedPerDate(clientsExpectedForDay);
      cursor.setDate(cursor.getDate() + 1);
    }

    return total;
  }

  private computeWeeklyRangeLabel(dateKey: string): string {
    const { start, end } = this.getWeekBounds(dateKey);
    return `${this.formatWeekDate(start)} - ${this.formatWeekDate(end)}`;
  }

  get currentUserWeeklyTargetPeriods(): WeeklyPaymentTargetPeriod[] {
    return normalizeWeeklyPaymentTargetPeriods(
      this.auth.currentUser?.weeklyPaymentTargetPeriods || []
    );
  }

  private resolveWeeklyTargetFcForDate(dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyPaymentTargetForDate(
      this.formatDateKey(start),
      this.auth.currentUser
    );
  }

  private resolveWeeklyDeductionTargetFcForDate(dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyDeductionTargetForDate(
      this.formatDateKey(start),
      this.auth.currentUser
    );
  }

  updateWeekPickerTotals() {
    const baseIsoDate = this.weekPickerStartDate || this.requestDate;
    const dateKey = this.time.convertDateToMonthDayYear(baseIsoDate);
    const { start, end } = this.getWeekBounds(dateKey);
    this.weekPickerStartLabel = this.formatWeekDate(start);
    this.weekPickerEndLabel = this.formatWeekDate(end);
    this.weekPickerRangeLabel = `${this.weekPickerStartLabel} - ${this.weekPickerEndLabel}`;
    this.weekPickerTotalN = this.computeWeeklyPaymentTotal(dateKey);
    this.weekPickerTotalDollars = this.compute
      .convertCongoleseFrancToUsDollars(this.weekPickerTotalN.toString())
      .toString();
    this.weekPickerExpectedTotalN = this.computeWeeklyExpectedTotal(dateKey);
    this.weekPickerExpectedTotalDollars = this.compute
      .convertCongoleseFrancToUsDollars(
        this.weekPickerExpectedTotalN.toString()
      )
      .toString();
    this.weekPickerTargetFc = this.resolveWeeklyTargetFcForDate(dateKey);
    this.weekPickerTargetReached =
      this.weekPickerTotalN >= this.weekPickerTargetFc;
    this.weekPickerProgressPercent =
      this.weekPickerTargetFc === 0
        ? 0
        : Math.min(
            100,
            (this.weekPickerTotalN / this.weekPickerTargetFc) * 100
          );
    const weekPickerProgressState = this.resolveWeeklyProgressState(
      this.weekPickerTotalN,
      this.weekPickerTargetFc
    );
    this.weekPickerProgressTone = weekPickerProgressState.tone;
    this.weekPickerProgressStatusLabel = weekPickerProgressState.statusLabel;
    this.weekPickerProgressMarkers =
      this.buildWeeklyProgressMarkers(this.weekPickerTargetFc);
  }

  private getWeekBounds(dateKey: string): { start: Date; end: Date } {
    const dateObj = this.time.toDate(dateKey);
    const dayIndex = dateObj.getDay();
    const daysSinceMonday = (dayIndex + 6) % 7;
    const start = new Date(dateObj);
    start.setDate(dateObj.getDate() - daysSinceMonday);
    start.setHours(0, 0, 0, 0);

    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    end.setHours(0, 0, 0, 0);

    return { start, end };
  }

  private formatWeekDate(date: Date): string {
    const days = [
      'Dimanche',
      'Lundi',
      'Mardi',
      'Mercredi',
      'Jeudi',
      'Vendredi',
      'Samedi',
    ];
    const months = [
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
    ];
    const dayName = days[date.getDay()];
    const monthName = months[date.getMonth()];
    return `${dayName} ${date.getDate()} ${monthName} ${date.getFullYear()}`;
  }

  private formatDateKey(date: Date): string {
    return `${date.getMonth() + 1}-${date.getDate()}-${date.getFullYear()}`;
  }

  private formatFc(value: number): string {
    return new Intl.NumberFormat('fr-FR').format(value);
  }

  private formatWeekShortLabel(start: Date, end: Date): string {
    const months = [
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
    ];
    const startMonthName = months[start.getMonth()];
    const endMonthName = months[end.getMonth()];

    if (
      start.getFullYear() === end.getFullYear() &&
      start.getMonth() === end.getMonth()
    ) {
      return `${start.getDate()}-${end.getDate()} ${startMonthName} ${start.getFullYear()}`;
    }

    if (start.getFullYear() === end.getFullYear()) {
      return `${start.getDate()} ${startMonthName} - ${end.getDate()} ${endMonthName} ${end.getFullYear()}`;
    }

    return `${start.getDate()} ${startMonthName} ${start.getFullYear()} - ${end.getDate()} ${endMonthName} ${end.getFullYear()}`;
  }

  private computeMonthlyWeeklyShortfalls() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const { year, month } = this.resolveShortfallMonth();
    const lastDay = new Date(year, month + 1, 0);
    const shortfalls: WeeklyShortfall[] = [];

    for (let day = 1; day <= lastDay.getDate(); day += 1) {
      const end = new Date(year, month, day);
      if (end.getDay() !== 0) continue; // Sunday only
      if (today <= end) continue; // current/future week isn't deducted yet

      const start = new Date(end);
      start.setDate(end.getDate() - 6);
      if (this.isSundayOnlyCarryoverWeek(start, end)) continue;

      const weeklyTargetFc = this.auth.resolveWeeklyPaymentTargetForDate(
        this.formatDateKey(start),
        this.auth.currentUser
      );
      const weeklyDeductionTargetFc =
        this.auth.resolveWeeklyDeductionTargetForDate(
          this.formatDateKey(start),
          this.auth.currentUser
        );
      const totalFc = this.computeWeeklyPaymentTotal(
        this.formatDateKey(start)
      );
      if (totalFc >= weeklyDeductionTargetFc) continue;

      const totalUsd = Number(
        this.compute.convertCongoleseFrancToUsDollars(totalFc.toString())
      );
      const deductionUsd = this.compute.computeWeeklyObjectiveDeductionUsd(
        totalFc,
        weeklyDeductionTargetFc
      );
      const isComplete = today > end;

      shortfalls.push({
        start,
        end,
        label: this.formatWeekShortLabel(start, end),
        targetFc: weeklyTargetFc,
        deductionTargetFc: weeklyDeductionTargetFc,
        totalFc,
        totalUsd: Number.isNaN(totalUsd) ? 0 : totalUsd,
        deductionUsd,
        adjustmentKind: 'deduction',
        adjustmentUsd: deductionUsd,
        signedAdjustmentUsd: -deductionUsd,
        isComplete,
      });
    }

    this.weeklyShortfalls = shortfalls;
  }

  private isSundayOnlyCarryoverWeek(start: Date, end: Date): boolean {
    return (
      start.getFullYear() !== end.getFullYear() ||
      start.getMonth() !== end.getMonth()
    )
      ? end.getDate() === 1
      : false;
  }

  onShortfallMonthChange(): void {
    if (!this.auth.isAdmin) return;
    if (!this.selectedShortfallMonth) {
      this.selectedShortfallMonth = this.currentMonthKey();
    }
    this.computeMonthlyWeeklyShortfalls();
  }

  openWeeklyShortfallDeductionModal(shortfall?: WeeklyShortfall): void {
    if (!this.auth.isAdmin && !this.isPayUnlocked) {
      this.weeklyShortfallModalPending = true;
      this.pendingWeeklyShortfall = shortfall;
      this.openCodeModal();
      return;
    }

    this.weeklyShortfallModalPending = false;
    this.pendingWeeklyShortfall = undefined;
    this.selectedWeeklyShortfall =
      shortfall ||
      this.buildWeeklyShortfallForModalDate(
        this.weekPickerStartDate || this.requestDate
      );
    this.showWeeklyShortfallDeductionModal = true;
  }

  closeWeeklyShortfallDeductionModal(): void {
    this.showWeeklyShortfallDeductionModal = false;
    this.selectedWeeklyShortfall = null;
  }

  get weeklyObjectiveDeductionHeaderLabel(): string {
    return `-$${this.weeklyObjectiveDeductionConfig.penaltyPerBandUsd} ou +$${this.weeklyObjectiveDeductionConfig.bonusPerBandUsd} / tranche / personne`;
  }

  private buildWeeklyShortfallForModalDate(
    isoDate: string
  ): WeeklyShortfall | null {
    const dateKey = this.time.convertDateToMonthDayYear(isoDate);
    const { start, end } = this.getWeekBounds(dateKey);
    const targetFc = this.resolveWeeklyTargetFcForDate(dateKey);
    const deductionTargetFc =
      this.resolveWeeklyDeductionTargetFcForDate(dateKey);
    const totalFc = this.computeWeeklyPaymentTotal(dateKey);
    const totalUsd = Number(
      this.compute.convertCongoleseFrancToUsDollars(totalFc.toString())
    );

    if (!Number.isFinite(targetFc) || targetFc <= 0) {
      return null;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const adjustment = this.compute.computeWeeklyObjectiveAdjustmentUsd(
      totalFc,
      deductionTargetFc,
      targetFc
    );

    return {
      start,
      end,
      label: this.formatWeekShortLabel(start, end),
      targetFc,
      deductionTargetFc,
      totalFc,
      totalUsd: Number.isNaN(totalUsd) ? 0 : totalUsd,
      deductionUsd:
        adjustment.kind === 'deduction' ? adjustment.amountUsd : 0,
      adjustmentKind: adjustment.kind,
      adjustmentUsd: adjustment.amountUsd,
      signedAdjustmentUsd: adjustment.signedAmountUsd,
      isComplete: today > end,
    };
  }

  get selectedShortfallMissingFc(): number {
    const row = this.selectedWeeklyShortfall;
    if (!row) return 0;
    return Math.max(
      0,
      Number(row.deductionTargetFc || row.targetFc || 0) -
        Number(row.totalFc || 0)
    );
  }

  get selectedShortfallBandCount(): number {
    const week = this.selectedWeeklyShortfall;
    if (!week) return 0;
    return this.compute.computeWeeklyObjectiveAdjustmentUsd(
      week.totalFc,
      week.deductionTargetFc,
      week.targetFc
    ).bandCount;
  }

  get selectedShortfallAdjustmentLabel(): string {
    switch (this.selectedWeeklyShortfall?.adjustmentKind) {
      case 'deduction':
        return 'Retenue';
      case 'bonus':
        return 'Bonus';
      default:
        return 'Aucun ajustement';
    }
  }

  get selectedShortfallFormulaLabel(): string {
    const week = this.selectedWeeklyShortfall;
    if (!week) return '';

    if (week.adjustmentKind === 'deduction') {
      return `Retenue = ${this.selectedShortfallBandCount} tranche(s) manquante(s) × $${this.weeklyObjectiveDeductionConfig.penaltyPerBandUsd}.`;
    }
    if (week.adjustmentKind === 'neutral') {
      return 'Le seuil paie est atteint. Le bonus commence à l’objectif visible.';
    }
    return `Bonus = ${this.selectedShortfallBandCount} tranche(s) atteinte(s) × $${this.weeklyObjectiveDeductionConfig.bonusPerBandUsd}.`;
  }

  get selectedShortfallToneClasses(): string {
    switch (this.selectedWeeklyShortfall?.adjustmentKind) {
      case 'deduction':
        return 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-100';
      case 'bonus':
        return 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100';
      default:
        return 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
    }
  }

  get selectedShortfallSignedAmountLabel(): string {
    const week = this.selectedWeeklyShortfall;
    if (!week || week.adjustmentUsd === 0) return '$ 0';
    return `${week.adjustmentKind === 'bonus' ? '+' : '-'}$ ${this.formatFc(
      week.adjustmentUsd
    )}`;
  }

  get selectedShortfallMilestones(): WeeklyAdjustmentMilestone[] {
    const week = this.selectedWeeklyShortfall;
    if (!week) return [];

    const deductionBandFc =
      Number(this.weeklyObjectiveDeductionConfig.bandFc) || 100000;
    const deductionTargetFc = Number(week.deductionTargetFc) || 0;
    const visibleTargetFc = Number(week.targetFc) || deductionTargetFc;
    const candidates = [
      {
        amountFc: Math.max(0, deductionTargetFc - 3 * deductionBandFc),
        label: 'Moins de retenue',
      },
      { amountFc: deductionTargetFc, label: 'Paie protégée' },
      { amountFc: visibleTargetFc, label: 'Bonus commence' },
    ];

    return candidates
      .filter(
        (candidate, index, all) =>
          candidate.amountFc > 0 &&
          all.findIndex((item) => item.amountFc === candidate.amountFc) ===
            index
      )
      .map((candidate) => {
        const adjustment = this.compute.computeWeeklyObjectiveAdjustmentUsd(
          candidate.amountFc,
          deductionTargetFc,
          visibleTargetFc
        );
        return {
          ...candidate,
          adjustmentLabel:
            adjustment.signedAmountUsd > 0
              ? `+$${this.formatFc(adjustment.signedAmountUsd)}`
              : adjustment.signedAmountUsd < 0
              ? `-$${this.formatFc(Math.abs(adjustment.signedAmountUsd))}`
              : '$0',
          kind: adjustment.kind,
        };
      });
  }

  get selectedShortfallScaleMaxFc(): number {
    const visibleTargetFc =
      Number(this.selectedWeeklyShortfall?.targetFc) || 0;
    const bonusBandFc =
      Number(this.weeklyObjectiveDeductionConfig.bonusBandFc) || 100000;
    return Math.max(visibleTargetFc + 3 * bonusBandFc, 1);
  }

  get selectedShortfallCurrentPositionPercent(): number {
    const totalFc = Number(this.selectedWeeklyShortfall?.totalFc) || 0;
    return Math.min(
      97,
      Math.max(3, (totalFc / this.selectedShortfallScaleMaxFc) * 100)
    );
  }

  get selectedShortfallDeductionZonePercent(): number {
    return Math.min(
      100,
      Math.max(
        0,
        ((Number(this.selectedWeeklyShortfall?.deductionTargetFc) || 0) /
          this.selectedShortfallScaleMaxFc) *
          100
      )
    );
  }

  get selectedShortfallNeutralZonePercent(): number {
    const week = this.selectedWeeklyShortfall;
    if (!week) return 0;
    return Math.max(
      0,
      ((Number(week.targetFc) - Number(week.deductionTargetFc)) /
        this.selectedShortfallScaleMaxFc) *
        100
    );
  }

  get selectedShortfallBonusZonePercent(): number {
    return Math.max(
      0,
      100 -
        this.selectedShortfallDeductionZonePercent -
        this.selectedShortfallNeutralZonePercent
    );
  }

  private currentMonthKey(): string {
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  }

  private resolveShortfallMonth(): { year: number; month: number } {
    if (!this.auth.isAdmin || !this.selectedShortfallMonth) {
      const now = new Date();
      return { year: now.getFullYear(), month: now.getMonth() };
    }
    const [y, m] = this.selectedShortfallMonth.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
      const now = new Date();
      return { year: now.getFullYear(), month: now.getMonth() };
    }
    return { year: y, month: m - 1 };
  }

  private recomputeMoneyInHandsTrace() {
    const n = (x: any) => Number(x) || 0;
    const cardPaymentsSigned = n(this.dailyCardPayments);
    const cardPaymentsIn = Math.max(cardPaymentsSigned, 0);
    const cardPartialWithdraw = Math.max(-cardPaymentsSigned, 0);

    const plusRaw = [
      { label: 'Paiement total', v: n(this.dailyPayment) },
      { label: 'Frais', v: n(this.dailyFees) },
      { label: 'Entrée', v: n(this.dailyInvestment) },
      { label: 'Épargne', v: n(this.dailySaving) },
      { label: 'Paiement carte', v: cardPaymentsIn },
    ];

    const minusRaw = [
      { label: 'Mobile Money', v: n(this.dailyMobileMoneyPayment) },
      { label: 'Emprunts', v: n(this.dailyLending) },
      { label: 'Retrait épargne', v: n(this.dailySavingReturns) },
      { label: 'Retrait frais', v: n(this.dailyFeesReturns) },
      { label: 'Dépenses', v: n(this.dailyExpense) },
      { label: 'Pertes', v: n(this.dailyLoss) },
      { label: 'Retrait partielle carte', v: cardPartialWithdraw },
      { label: 'Retrait carte', v: n(this.dailyCardReturns) },
      { label: 'Reserve', v: n(this.dailyReserve) },
    ];

    // keep only non-zero entries (trace stays compact)
    this.formulaPlus = plusRaw.filter((i) => i.v > 0);
    this.formulaMinus = minusRaw.filter((i) => i.v > 0);

    this.formulaPlusSumN = this.formulaPlus.reduce((a, b) => a + b.v, 0);
    this.formulaMinusSumN = this.formulaMinus.reduce((a, b) => a + b.v, 0);
    this.formulaNetN = this.formulaPlusSumN - this.formulaMinusSumN;
  }

  findDailyActivitiesAmount() {
    this.paymentPerformanceDate = this.requestDate;
    this.requestDateCorrectFormat = this.time.convertDateToMonthDayYear(
      this.requestDate
    );
    this.frenchDate = this.time.convertDateToDayMonthYear(
      this.requestDateCorrectFormat
    );

    this.day = this.time.getDayOfWeek(this.requestDateCorrectFormat); // ✅ same as good page

    this.initalizeInputs();
    this.findClientsWithDebts();
    this.recomputeHeaderReasons(); // ⬅ use new function
    this.computeRequestTotalSameAsRequestToday();
    this.updatePaymentPerformanceWeeks();
  }

  findClientsWithDebts() {
    let total = 0;

    // Filter clients who have debt and whose payment day matches today
    if (this.clients) {
      this.clientsWithDebts = this.data.findClientsWithDebts(this.clients);
    }
    this.clientsWithDebts = this.clientsWithDebts!.filter((data) => {
      return (
        data.paymentDay === this.day && this.data.didClientStartThisWeek(data)
      );
    });

    // Calculate the total debt for these clients
    this.expectedReserve = this.compute
      .computeExpectedPerDate(this.clientsWithDebts)
      .toString();
    this.expectedReserveInDollars = this.compute
      .convertCongoleseFrancToUsDollars(this.expectedReserve)
      .toString();
    const expected = Number(this.expectedReserve);
    const actual = Number(this.dailyPayment);

    if (expected === 0) {
      this.percentage = actual > 0 ? '100.00' : '0.00';
    } else {
      this.percentage = ((actual / expected) * 100).toFixed(2);
    }
    this.perc = Number(this.percentage);
  }
  async setDailyField(
    mapField: string,
    value: any,
    affectMoneyInHands: boolean = true
  ) {
    if (!this.compute.isNumber(value)) {
      alert('Entrez un nombre valide');
      return false;
    }

    try {
      if (mapField === 'investments') {
        await this.data.rewriteUserInvestmentDayTotal(
          this.requestDateCorrectFormat,
          `${value}`,
          affectMoneyInHands
        );
      } else {
        await this.auth.updateNestedUserField(
          mapField,
          this.requestDateCorrectFormat, // ex. "5-17-2025"
          `${value}` // ex. value
        );
      }
      alert('Montant changé avec succès');
      this.initalizeInputs(); // rafraîchit l’écran
      return true;
    } catch (err) {
      alert('Erreur lors de la mise à jour, réessayez');
      return false;
    }
  }

  async submitDailyField(field: { key: string; input: string }) {
    if (field.key === 'investments') {
      if (!this.compute.isNumber(field.input)) {
        alert('Entrez un nombre valide');
        return;
      }

      this.pendingInvestmentValue = `${field.input}`;
      this.showInvestmentMoneyInHandsModal = true;
      return;
    }

    const saved = await this.setDailyField(field.key, field.input);
    if (saved) {
      field.input = '';
    }
  }

  closeInvestmentMoneyInHandsModal() {
    this.showInvestmentMoneyInHandsModal = false;
    this.pendingInvestmentValue = '';
  }

  async confirmInvestmentDailyFieldUpdate(affectMoneyInHands: boolean) {
    const pendingValue = this.pendingInvestmentValue;
    const saved = await this.setDailyField(
      'investments',
      pendingValue,
      affectMoneyInHands
    );

    if (!saved) return;

    const investmentField = this.dailyFieldConfigs.find(
      (field) => field.key === 'investments'
    );
    if (investmentField) {
      investmentField.input = '';
    }

    this.closeInvestmentMoneyInHandsModal();
  }

  getDailyFieldCurrentValue(mapField: string): string {
    if (mapField === 'investments') {
      return this.dailyInvestment;
    }

    return (
      this.auth.currentUser?.[mapField]?.[this.requestDateCorrectFormat] || '0'
    );
  }

  private parseIsoDate(dateIso: string): Date | null {
    const value = (dateIso || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return null;
    }
    const [y, m, d] = value.split('-').map((v) => Number(v));
    const parsed = new Date(y, m - 1, d);
    if (
      parsed.getFullYear() !== y ||
      parsed.getMonth() + 1 !== m ||
      parsed.getDate() !== d
    ) {
      return null;
    }
    return parsed;
  }

  private formatIsoDate(date: Date): string {
    const pad = (value: number) => value.toString().padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
      date.getDate()
    )}`;
  }

  private paymentPerformanceDateKey(): string {
    const parsed = this.parseIsoDate(this.paymentPerformanceDate);
    if (!parsed) return this.requestDateCorrectFormat;
    return this.formatDateKey(parsed);
  }

  onPaymentPerformanceDateChange(): void {
    if (!this.parseIsoDate(this.paymentPerformanceDate)) {
      this.paymentPerformanceDate = this.requestDate;
      this.updatePaymentPerformanceWeeks();
      return;
    }

    this.requestDate = this.paymentPerformanceDate;
    this.findDailyActivitiesAmount();
  }

  setPaymentPerformanceMode(mode: PaymentPerformanceMode): void {
    this.paymentPerformanceMode = mode;
    this.updatePaymentPerformanceWeeks();
  }

  shiftPaymentPerformanceWeek(deltaWeeks: number): void {
    const base =
      this.parseIsoDate(this.paymentPerformanceDate) ||
      this.parseIsoDate(this.requestDate) ||
      new Date();

    base.setDate(base.getDate() + deltaWeeks * 7);
    this.paymentPerformanceDate = this.formatIsoDate(base);
    this.requestDate = this.paymentPerformanceDate;
    this.findDailyActivitiesAmount();
  }

  shiftPaymentPerformancePeriod(direction: number): void {
    if (this.paymentPerformanceMode === 'week') {
      this.shiftPaymentPerformanceWeek(direction);
      return;
    }

    const base =
      this.parseIsoDate(this.paymentPerformanceDate) ||
      this.parseIsoDate(this.requestDate) ||
      new Date();

    base.setDate(base.getDate() + direction);
    this.paymentPerformanceDate = this.formatIsoDate(base);
    this.requestDate = this.paymentPerformanceDate;
    this.findDailyActivitiesAmount();
  }

  private resolvePaymentProgressTone(percent: number): WeeklyProgressTone {
    const value = Number(percent) || 0;
    if (value >= 100) return 'green';
    if (value >= 80) return 'orange';
    if (value >= 50) return 'yellow';
    return 'red';
  }

  private buildPaymentPerformanceWeekRow(
    label: string,
    dateKey: string
  ): PaymentPerformanceWeekRow {
    const expectedFc = this.computeWeeklyExpectedTotal(dateKey);
    const actualFc = this.computeWeeklyPaymentTotal(dateKey);
    const remainingFc = Math.max(expectedFc - actualFc, 0);
    const percent =
      expectedFc === 0
        ? actualFc > 0
          ? 100
          : 0
        : Math.min(100, (actualFc / expectedFc) * 100);

    return {
      label,
      rangeLabel: this.computeWeeklyRangeLabel(dateKey),
      expectedFc,
      expectedDollars: Number(
        this.compute.convertCongoleseFrancToUsDollars(expectedFc.toString())
      ),
      actualFc,
      actualDollars: Number(
        this.compute.convertCongoleseFrancToUsDollars(actualFc.toString())
      ),
      remainingFc,
      remainingDollars: Number(
        this.compute.convertCongoleseFrancToUsDollars(remainingFc.toString())
      ),
      percent,
      tone: this.resolvePaymentProgressTone(percent),
    };
  }

  private updatePaymentPerformanceWeeks(): void {
    const dateKey = this.paymentPerformanceDateKey();
    this.paymentPerformanceWeeks = [
      this.buildPaymentPerformanceWeekRow('Semaine sélectionnée', dateKey),
    ];
  }

  get selectedPaymentPerformanceWeek(): PaymentPerformanceWeekRow | null {
    return this.paymentPerformanceWeeks[0] || null;
  }

  get hasProjectedWeeklyTarget(): boolean {
    return (
      this.projectedWeeklyTargetVisible &&
      this.projectedWeeklyTargetFc != null &&
      Number.isFinite(this.projectedWeeklyTargetFc) &&
      this.projectedWeeklyTargetFc > 0 &&
      !!this.projectedWeeklyTargetEffectiveDate
    );
  }

  get projectedWeeklyTargetEffectiveDateLabel(): string {
    const parsed = this.parseIsoDate(this.projectedWeeklyTargetEffectiveDate);
    if (!parsed) {
      return this.projectedWeeklyTargetEffectiveDate || 'date non définie';
    }
    return parsed.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  private resolveWeeklyProgressState(
    totalFc: number,
    targetFc: number
  ): { tone: WeeklyProgressTone; statusLabel: string } {
    const total = Number(totalFc) || 0;
    const target = Number(targetFc) || 0;

    if (!Number.isFinite(target) || target <= 0) {
      return { tone: 'red', statusLabel: 'À faire' };
    }

    if (total >= target) {
      return { tone: 'green', statusLabel: 'Atteint' };
    }

    if (
      target > this.weeklyStretchMilestoneFc &&
      total >= this.weeklyStretchMilestoneFc
    ) {
      return { tone: 'orange', statusLabel: 'Palier 900K' };
    }

    if (
      target > this.weeklyFloorMilestoneFc &&
      total >= this.weeklyFloorMilestoneFc
    ) {
      return { tone: 'yellow', statusLabel: 'Palier 600K' };
    }

    return { tone: 'red', statusLabel: 'À faire' };
  }

  private buildWeeklyProgressMarkers(targetFc: number): WeeklyProgressMarker[] {
    const target = Number(targetFc) || 0;

    if (!Number.isFinite(target) || target <= 0) {
      return [];
    }

    return [
      {
        amountFc: this.weeklyFloorMilestoneFc,
        label: 'Palier 600K',
        percent: (this.weeklyFloorMilestoneFc / target) * 100,
      },
      {
        amountFc: this.weeklyStretchMilestoneFc,
        label: 'Palier 900K',
        percent: (this.weeklyStretchMilestoneFc / target) * 100,
      },
    ].filter(
      (marker) =>
        marker.amountFc < target &&
        Number.isFinite(marker.percent) &&
        marker.percent > 0 &&
        marker.percent < 100
    );
  }

  private syncWeeklyTargetFc() {
    this.weeklyTargetFc = this.resolveWeeklyTargetFcForDate(
      this.requestDateCorrectFormat
    );
    this.syncWeeklyExpectedProgress();
    this.weeklyTargetReached = this.weeklyPaymentTotalN >= this.weeklyTargetFc;
    this.weeklyProgressPercent =
      this.weeklyTargetFc === 0
        ? 0
        : Math.min(
            100,
            (this.weeklyPaymentTotalN / this.weeklyTargetFc) * 100
          );
    const weeklyProgressState = this.resolveWeeklyProgressState(
      this.weeklyPaymentTotalN,
      this.weeklyTargetFc
    );
    this.weeklyProgressTone = weeklyProgressState.tone;
    this.weeklyProgressStatusLabel = weeklyProgressState.statusLabel;
    this.weeklyProgressMarkers =
      this.buildWeeklyProgressMarkers(this.weeklyTargetFc);
    this.updateWeekPickerTotals();
    this.computeMonthlyWeeklyShortfalls();
  }

  private syncWeeklyExpectedProgress() {
    const expected = Number(this.weeklyExpectedTotalN) || 0;
    const actual = Number(this.weeklyPaymentTotalN) || 0;
    this.weeklyExpectedProgressPercent =
      expected <= 0 ? (actual > 0 ? 100 : 0) : Math.min(100, (actual / expected) * 100);
    this.weeklyExpectedProgressTone = this.resolvePaymentProgressTone(
      this.weeklyExpectedProgressPercent
    );
  }

  async setWeeklyTargetForUser() {
    if (!this.auth.isAdmin) return;
    const value = Number(this.weeklyTargetInput);
    if (!Number.isFinite(value) || value <= 0) {
      alert('Entrez un nombre valide');
      return;
    }

    try {
      await this.auth.setUserField('weeklyPaymentTargetFc', value.toString());
      this.auth.currentUser.weeklyPaymentTargetFc = value.toString();
      this.weeklyTargetInput = '';
      this.syncWeeklyTargetFc();
      alert('Objectif mis à jour');
    } catch (err) {
      alert('Erreur lors de la mise à jour, réessayez');
    }
  }

  async saveWeeklyTargetPeriodForUser(): Promise<void> {
    if (!this.auth.isAdmin) return;
    if (this.weeklyTargetPeriodSaving) return;

    const amount = Number(this.weeklyTargetPeriodAmountInput);
    const start = parseWeeklyPaymentTargetDate(
      this.weeklyTargetPeriodStartDateInput
    );
    const end = parseWeeklyPaymentTargetDate(this.weeklyTargetPeriodEndDateInput);

    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Entrez un montant valide pour la période.');
      return;
    }
    if (!start || !end) {
      alert('Renseignez une date de début et une date de fin valides.');
      return;
    }
    if (end < start) {
      alert('La date de fin doit être postérieure ou égale à la date de début.');
      return;
    }

    const nextPeriods = normalizeWeeklyPaymentTargetPeriods([
      ...this.currentUserWeeklyTargetPeriods,
      {
        startDateIso: this.weeklyTargetPeriodStartDateInput,
        endDateIso: this.weeklyTargetPeriodEndDateInput,
        targetFc: amount,
      },
    ]);

    if (hasOverlappingWeeklyPaymentTargetPeriods(nextPeriods)) {
      alert(
        'Ces périodes se chevauchent. Corrigez les dates pour garder des intervalles distincts.'
      );
      return;
    }

    this.weeklyTargetPeriodSaving = true;
    try {
      await this.auth.updateWeeklyPaymentTargetPeriodsForCurrentUser(nextPeriods);
      this.weeklyTargetPeriodStartDateInput = '';
      this.weeklyTargetPeriodEndDateInput = '';
      this.weeklyTargetPeriodAmountInput = '';
      this.syncWeeklyTargetFc();
      alert('Période spécifique enregistrée');
    } catch (err) {
      alert('Erreur lors de la mise à jour, réessayez');
    } finally {
      this.weeklyTargetPeriodSaving = false;
    }
  }

  async removeWeeklyTargetPeriodForUser(index: number): Promise<void> {
    if (!this.auth.isAdmin) return;
    if (this.weeklyTargetPeriodSaving) return;

    const nextPeriods = this.currentUserWeeklyTargetPeriods.filter(
      (_period, periodIndex) => periodIndex !== index
    );

    this.weeklyTargetPeriodSaving = true;
    try {
      await this.auth.updateWeeklyPaymentTargetPeriodsForCurrentUser(nextPeriods);
      this.syncWeeklyTargetFc();
      alert('Période supprimée');
    } catch (err) {
      alert('Erreur lors de la suppression, réessayez');
    } finally {
      this.weeklyTargetPeriodSaving = false;
    }
  }

  formatWeeklyTargetPeriodLabel(period: WeeklyPaymentTargetPeriod): string {
    const start = parseWeeklyPaymentTargetDate(period.startDateIso);
    const end = parseWeeklyPaymentTargetDate(period.endDateIso);
    if (!start || !end) {
      return `${period.startDateIso} - ${period.endDateIso}`;
    }
    const fmt = (date: Date) =>
      date.toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
    return `${fmt(start)} - ${fmt(end)}`;
  }

  // This live query also reflects receipt uploads and replacements.
  private loadReceipts() {
    const limit = this.auth.isAdmin ? 50 : 2;
    this.afs
      .collection(
        `users/${this.auth.currentUser.uid}/transportReceipts`,
        (ref) => ref.orderBy('ts', 'desc').limit(limit)
      )
      .snapshotChanges()
      .pipe(takeUntil(this.destroy$))
      .subscribe((snaps) => {
        this.receipts = snaps.map((s) => {
          const data = s.payload.doc.data() as any;
          const id = s.payload.doc.id;
          return {
            docId: id,
            url: data.url,
            ts: data.ts,
            frenchDate: this.time.formatEpochLongFr(data.ts),
            // inside map()
            amount: data.amount ?? 0,
            type: data.type ?? 'image/*',
          };
        });
      });
  }

  // ④  helper used by *ngFor to apply search & admin-limit
  filteredReceipts() {
    const list = this.receipts.filter(
      (r) =>
        !this.searchText ||
        r.frenchDate.toLowerCase().includes(this.searchText.toLowerCase())
    );

    // Non-admin always sees only 2
    if (!this.auth.isAdmin) {
      return list.slice(0, 2);
    }
    // Admin sees 2 initially, all if expanded
    return this.showAllReceipts ? list : list.slice(0, 2);
  }

  // ⑤  when admin clicks “Changer”
  prepareUpdate(r: Receipt) {
    this.selectedDocId = r.docId;
    this.selectedTs = r.ts; //  ←  remember current timestamp
    this.fileInput.nativeElement.click();
  }

  // ⑥  upload & overwrite the existing document
  async replaceReceipt(files: FileList | null) {
    if (!files?.length || !this.selectedDocId) return;

    const file = files.item(0)!;
    const type = file.type;
    /* … same size/type/HEIC checks … */
    try {
      const path = `transportReceipts/${this.auth.currentUser.uid}/${this.selectedDocId}`;
      const upload = await this.storage.upload(path, file);
      const url = await upload.ref.getDownloadURL();

      // ⚠️  update the document WITHOUT touching ts
      await this.afs
        .doc(
          `users/${this.auth.currentUser.uid}/transportReceipts/${this.selectedDocId}`
        )
        .update({ url, type });
      alert('✅ Reçu mis à jour');
    } catch (e) {
      alert('❌ Impossible de remplacer le reçu — réessayez.');
    }

    this.selectedDocId = '';
    this.fileInput.nativeElement.value = '';
  }

  async uploadReceipt(files: FileList | null) {
    if (!this.auth.isAdmin || !files?.length) return;
    if (this.newReceiptAmount == null || this.newReceiptAmount <= 0) {
      alert('Entrez un montant valide avant d’envoyer le reçu');
      return;
    }

    const file = files.item(0)!;
    const id = this.afs.createId();
    const path = `transportReceipts/${this.auth.currentUser.uid}/${id}`;

    try {
      const task = await this.storage.upload(path, file);
      const url = await task.ref.getDownloadURL();
      const amount = Number(this.newReceiptAmount);
      const type = file.type; // NEW

      await this.afs
        .doc(`users/${this.auth.currentUser.uid}/transportReceipts/${id}`)
        .set({ url, ts: Date.now(), amount, type });

      alert('📸 Reçu ajouté avec succès');
      this.newReceiptAmount = null; // reset the field
    } catch (e) {
      alert('❌ Échec de l’envoi — réessayez.');
    }
  }
  async updateAmount(r: Receipt) {
    if (r.amount == null || r.amount <= 0) {
      alert('Montant invalide');
      return;
    }
    try {
      await this.afs
        .doc(`users/${this.auth.currentUser.uid}/transportReceipts/${r.docId}`)
        .update({ amount: Number(r.amount) });
    } catch {
      alert('Erreur lors de la mise à jour du montant');
    }
  }

  async deleteReceipt(r: Receipt): Promise<void> {
    if (!this.auth.isAdmin || !r?.docId || this.receiptDeletingId) return;
    if (!confirm('Supprimer définitivement cette entrée et son reçu ?')) return;

    this.receiptDeletingId = r.docId;
    const ownerUid = this.auth.currentUser.uid;
    try {
      const storageRef = this.storage.ref(
        `transportReceipts/${ownerUid}/${r.docId}`
      );
      try {
        await storageRef.delete().toPromise();
      } catch (error: any) {
        if (error?.code !== 'storage/object-not-found') throw error;
      }

      await this.afs
        .doc(`users/${ownerUid}/transportReceipts/${r.docId}`)
        .delete();
      alert('Entrée supprimée.');
    } catch (error) {
      console.error('Erreur lors de la suppression du reçu transport', error);
      alert("Impossible de supprimer l'entrée — réessayez.");
    } finally {
      this.receiptDeletingId = '';
    }
  }

  private computeRequestTotalSameAsRequestToday() {
    const todayKey = this.requestDateCorrectFormat;
    const tomorrowKey = this.addDaysToKey(todayKey, 1);

    // today
    this.requestTotalToday = this.sumRequestTotalForDate(todayKey);

    // tomorrow (relative to currently selected date)
    this.requestTotalTomorrow = this.sumRequestTotalForDate(tomorrowKey);

    // push into tiles
    this.summaryContent[9] = `${this.requestTotalToday}`;
    this.valuesConvertedToDollars[9] = `${this.compute.convertCongoleseFrancToUsDollars(
      this.requestTotalToday.toString()
    )}`;

    this.summaryContent[10] = `${this.requestTotalTomorrow}`;
    this.valuesConvertedToDollars[10] = `${this.compute.convertCongoleseFrancToUsDollars(
      this.requestTotalTomorrow.toString()
    )}`;

    this.updateOkChips(); // keeps your header status logic in sync
  }

  private updateOkChips() {
    this.okMoney = this.moneyInHandsTotalN === 0;
    this.okRequested = this.requestTotalToday === 0;

    // include the new reasons criterion
    this.okCount =
      (this.okMoney ? 1 : 0) +
      (this.okRequested ? 1 : 0) +
      (this.okReasons ? 1 : 0);
  }

  /** Did this client register any payment on the selected date? */
  private hasPaidOnDate(c: Client, dateKey: string): boolean {
    const req = this.normDateOnly(dateKey);
    const keys = Object.keys(c?.payments || {});
    return keys.some((k) => {
      const nk = this.normDateOnly(k);
      // accept exact normalized match, OR literal startsWith to match your older pattern
      return nk === req || k.startsWith(dateKey);
    });
  }

  private getTodaysComment(client: Client) {
    if (!client?.comments?.length) return null;
    const req = this.normDateOnly(this.requestDateCorrectFormat);
    return (
      client.comments.find((c: any) => {
        const t = (c?.time || c?.date || '').toString();
        const nt = this.normDateOnly(t);
        return nt === req || t.startsWith(this.requestDateCorrectFormat);
      }) || null
    );
  }

  /** Normalise a "MM-DD-YYYY" string to "M-D-YYYY" (no leading zeros). */
  /** Normalize any date-ish string (MM-DD-YYYY, M/D/YYYY, YYYY-MM-DD, with or without time) to "M-D-YYYY". */
  private normDateOnly(s?: string): string {
    if (!s) return '';
    const nums = (s.match(/\d+/g) || []).map(Number);
    if (nums.length < 3) return '';
    let y: number, m: number, d: number;
    if (String(nums[0]).length === 4) {
      // YYYY-...
      y = nums[0];
      m = nums[1];
      d = nums[2];
    } else {
      // M-D-YYYY ...
      m = nums[0];
      d = nums[1];
      y = nums[2];
    }
    if (!y || !m || !d) return '';
    return `${m}-${d}-${y}`;
  }

  /** True if client’s debt cycle started >6 days before the selected date. */
  private startedBeforeSelectedWeek(c: Client): boolean {
    const s = this.normDateOnly((c as any).debtCycleStartDate || '');
    if (!s) return true;
    const [sm, sd, sy] = s.split('-').map(Number);

    const [tm, td, ty] = this.normDateOnly(this.requestDateCorrectFormat)
      .split('-')
      .map(Number);
    const ref = new Date(ty, tm - 1, td); // selected day
    ref.setDate(ref.getDate() - 6); // a week window

    const start = new Date(sy, sm - 1, sd);
    return start <= ref;
  }

  private buildShouldPayToday(): Client[] {
    const dayName = this.time.getDayOfWeek(this.requestDateCorrectFormat);
    return (this.clients || []).filter((c) => c.paymentDay === dayName);
  }
  /** Mirror NotPaidToday's pipeline to drive Δ Raisons in the header */
  private recomputeHeaderReasons() {
    if (!this.clients?.length) {
      this.reasonsMissing = 0;
      this.reasonsTotal = 0;
      this.okReasons = true;
      this.updateOkChips();
      return;
    }

    // 1) who should pay today
    const shouldPay = this.buildShouldPayToday();

    // 2) who already paid today
    const paidTodaySet = new Set(
      shouldPay
        .filter((c) => this.hasPaidOnDate(c, this.requestDateCorrectFormat))
        .map((c) => c.uid || c.trackingId || `${c.firstName}|${c.lastName}`)
    );

    const idOf = (c: Client) =>
      c.uid || c.trackingId || `${c.firstName}|${c.lastName}`;
    const isAlive = (c: Client) =>
      !c.vitalStatus || c.vitalStatus.toLowerCase() === 'vivant';

    // 3) common criteria (same spirit as NotPaidToday)
    const notStartedToday = (c: Client) =>
      this.normDateOnly((c as any).debtCycleStartDate || '') !==
      this.normDateOnly(this.requestDateCorrectFormat);

    const common = (c: Client) =>
      !paidTodaySet.has(idOf(c)) &&
      Number(c.debtLeft ?? 0) > 0 &&
      notStartedToday(c) &&
      this.startedBeforeSelectedWeek(c);
    // 4) split like the good page (current vs away), then merge for global check
    const notPaidCurrent = shouldPay.filter((c) => common(c) && isAlive(c));
    // const notPaidAway = shouldPay.filter((c) => common(c) && !isAlive(c));
    const notPaidAll = [...notPaidCurrent];

    // 5) header numbers
    this.reasonsTotal = notPaidAll.length;
    this.reasonsMissing = notPaidAll.filter(
      (c) => !this.getTodaysComment(c)
    ).length;
    this.okReasons = this.reasonsMissing === 0;

    // NEW: amount outstanding for those who did not pay today
    this.notPaidAmountTodayN = this.compute.computeExpectedPerDate(notPaidAll);

    // push into tile #0 (FC + $)
    this.summaryContent[0] = `${this.notPaidAmountTodayN}`;
    this.valuesConvertedToDollars[0] = `${this.compute.convertCongoleseFrancToUsDollars(
      this.notPaidAmountTodayN.toString()
    )}`;

    this.updateOkChips();
  }

  get isMoneyLocked(): boolean {
    return !this.auth.isAdmin && !this.isPayUnlocked;
  }

  get canShowPercentage(): boolean {
    return this.auth.isAdmin || this.isPercentageUnlocked;
  }

  get todayPaymentProgressTone(): WeeklyProgressTone {
    return this.resolvePaymentProgressTone(this.clampedPerc);
  }

  get activePaymentPerformancePercent(): number {
    if (this.paymentPerformanceMode === 'week') {
      return Math.max(
        0,
        Math.min(100, Number(this.selectedPaymentPerformanceWeek?.percent) || 0)
      );
    }

    return this.clampedPerc;
  }

  get activePaymentPerformancePercentText(): string {
    return this.activePaymentPerformancePercent.toFixed(2);
  }

  get activePaymentPerformanceTone(): WeeklyProgressTone {
    return this.resolvePaymentProgressTone(this.activePaymentPerformancePercent);
  }

  get activePaymentPerformanceTitle(): string {
    const percent = this.activePaymentPerformancePercent;
    if (percent === 0) return '🚨 0 % — Pas encore de paiement';
    if (percent < 30) return '🧭 Encore loin';
    if (percent < 50) return '👍 Bon début';
    if (percent < 70) return '💪 Bien joué';
    if (percent < 80) return '✅ Très bien';
    if (percent < 90) return '🌟 Super travail';
    return '🏆 Excellent';
  }

  get activePaymentPerformanceMotivation(): string {
    const percent = this.activePaymentPerformancePercent;
    if (percent === 0) return 'On s’y met maintenant : vous pouvez le faire 💪';
    if (percent < 30) return 'C’est un début ; continuez, chaque visite compte.';
    if (percent < 50) return 'Beau rythme — cap sur 50 %, puis 70 %.';
    if (percent < 70) return 'Vous êtes sur la bonne voie — poussez jusqu’à 70 %.';
    if (percent < 80) return 'Dernière ligne droite vers 80 %.';
    if (percent < 90) return 'Plus que quelques pas vers 90 %.';
    return 'Vous êtes une inspiration — cap sur 100 % !';
  }

  get activePaymentPerformanceObjectiveLabel(): string {
    return this.paymentPerformanceMode === 'week'
      ? 'Objectif de la semaine atteint à'
      : 'Objectif du jour atteint à';
  }

  get activePaymentPerformanceContextLabel(): string {
    return this.paymentPerformanceMode === 'week'
      ? this.selectedPaymentPerformanceWeek?.rangeLabel || this.weekPickerRangeLabel
      : 'Retard à combler avant la clôture.';
  }

  get todayPaymentProgressLabel(): string {
    const expected = Number(this.expectedReserve) || 0;
    const actual = Number(this.dailyPayment) || 0;

    if (expected <= 0) {
      return actual > 0
        ? 'Paiement saisi sans attente planifiée.'
        : 'Aucune attente planifiée pour ce jour.';
    }

    if (actual >= expected) return 'Objectif du jour couvert.';
    if (this.clampedPerc >= 80) return 'Presque couvert, reste à finaliser.';
    if (this.clampedPerc >= 50) return 'Plus de la moitié est couverte.';
    return 'Retard à combler avant la clôture.';
  }

  get todayPaymentRemainingFc(): number {
    const expected = Number(this.expectedReserve) || 0;
    const actual = Number(this.dailyPayment) || 0;
    return Math.max(expected - actual, 0);
  }

  get todayPaymentRemainingDollars(): number {
    return Number(
      this.compute.convertCongoleseFrancToUsDollars(
        this.todayPaymentRemainingFc.toString()
      )
    );
  }

  get dailyReserveDollars(): number {
    return Number(
      this.compute.convertCongoleseFrancToUsDollars(this.dailyReserve)
    );
  }

  /** Pour sécuriser l’affichage de la jauge et des classes */
  get clampedPerc(): number {
    const p = Number(this.perc || 0);
    return Math.max(0, Math.min(100, isFinite(p) ? p : 0));
  }

  /** Add (or subtract) days to a "M-D-YYYY" or "MM-DD-YYYY" key and return "M-D-YYYY". */
  private addDaysToKey(mdY: string, days: number): string {
    const [m, d, y] = this.normDateOnly(mdY).split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return `${dt.getMonth() + 1}-${dt.getDate()}-${dt.getFullYear()}`;
  }

  /** Sum request amounts for a target date (mirrors your request-today logic). */
  private sumRequestTotalForDate(target: string): number {
    let total = 0;

    // Clients (lending/savings/rejection)
    for (const c of this.clients || []) {
      if (c.requestStatus && c.requestDate === target) {
        if (
          c.requestType === 'lending' &&
          c.agentSubmittedVerification === 'true'
        ) {
          total += Number(c.requestAmount ?? 0);
        } else if (
          c.requestType === 'savings' ||
          c.requestType === 'rejection'
        ) {
          total += Number(c.requestAmount ?? 0);
        }
      }
    }

    // Cards
    for (const k of this.cards || []) {
      if (
        k.requestStatus &&
        k.requestType === 'card' &&
        k.requestDate === target
      ) {
        total += Number(k.requestAmount ?? 0);
      }
    }

    return total;
  }
}
