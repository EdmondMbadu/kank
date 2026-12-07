import {
  Component,
  computed,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Employee,
  FoundationAttendanceRuleCountMode,
  FoundationManualBonusEntry,
  FoundationMonthDeduction,
  FoundationWithdrawalRequest,
  InvestigationPerformanceMonth,
  InvestigationPerformanceWeek,
  Trophy,
  WeeklyObjectiveBonus,
  WeeklyObjectiveDeduction,
} from 'src/app/models/employee';
import { Client, Comment } from 'src/app/models/client';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { TimeService } from 'src/app/services/time.service';
import {
  PerformanceMetricMode,
  PerformanceMetricSettingsService,
} from 'src/app/services/performance-metric-settings.service';

import {
  AttendancePhotoVerificationResult,
  DataService,
  FinalizedAttendancePhotoResult,
} from 'src/app/services/data.service';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { LocationCoordinates, User } from 'src/app/models/user';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { firstValueFrom, Subscription } from 'rxjs';
import firebase from 'firebase/compat/app';
import {
  computeMonthlyPayrollAttendanceDeductions,
  computeMonthlyPayrollObjectiveAdjustments,
  computeMonthlyPayrollPayment,
  usesAttendanceOnlyPayroll,
} from 'src/app/utils/monthly-payroll.util';
import {
  amountPerformanceBusinessDate,
  amountPerformancePeriodLabel,
  performancePercentForDisplay,
  hasCollectionWithoutTarget,
  AmountPerformanceDayRecord,
  AmountPerformanceSummary,
  buildAmountPerformanceSummary,
  parseAmountPerformanceDayKey,
  sumAmountMapThroughDate,
} from 'src/app/utils/amount-performance.util';
import { defaultPayrollPeriod, employeeForPayrollPeriod, parsePayrollPeriod, payrollCalendarPeriod } from 'src/app/utils/payroll-period.util';
import { buildEmployeePaymentSummary, EmployeePaymentSummary } from '../employee-payment-dialog/employee-payment-summary';
import { buildEmployeeBonusSummary, EmployeeBonusSummary } from '../employee-payment-dialog/employee-bonus-summary';
import { buildTeamMonthlyPerformanceSeries } from 'src/app/utils/team-monthly-performance.util';
import { summarizeVerifierPerformance } from 'src/app/utils/verifier-performance.util';
import { pointBusinessDay, pointPerformanceDays, summarizeTeamPoints } from 'src/app/utils/point-performance.util';
import {
  attendanceFileFingerprint,
  uploadFirstThenFinalizeAttendance,
} from 'src/app/utils/attendance-photo-finalization.util';
import {
  AttendancePreparedPhoto,
  prepareAttendancePhoto,
} from 'src/app/utils/attendance-photo-preparation.util';

// at the top, with other imports
import exifr from 'exifr'; // if TS complains, use: import * as exifr from 'exifr';

// import heic2any from 'heic2any';
/* ─── Audit-receipt model ───────────────────────── */
interface AuditReceipt {
  docId: string;
  url: string;
  ts: number;
  frenchDate: string;
  amount?: number;
  reason?: string;
  docPath: string;
  storagePath: string;
  source: 'scoped' | 'legacy';
}

type AttendanceStateCode = '' | 'P' | 'A' | 'L' | 'V' | 'VP' | 'N' | 'F';

type AttendanceMonthSummaryItem = {
  code: AttendanceStateCode | 'missing';
  label: string;
  count: number;
  toneClasses: string;
};

type AttendanceMonthSummary = {
  monthLabel: string;
  scopeLabel: string;
  daysConsidered: number;
  recordedDays: number;
  missingDays: number;
  confirmedPresenceDays: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  items: AttendanceMonthSummaryItem[];
};

type PickerStateOption = {
  code: AttendanceStateCode;
  label: string;
  hint?: string;
};

type PerformanceRangeKey = '3M' | '6M' | '9M' | '1A' | 'MAX';

type PerformanceBarTrace = {
  x: string[];
  y: Array<number | null>;
  type: 'bar';
  name?: string;
  text?: string[];
  hovertext?: string[];
  hovertemplate?: string;
  marker: {
    color: string | string[];
    line?: {
      color: string | string[];
      width?: number;
    };
  };
};

type HistoricalPerformanceSource = 'amount' | 'legacy';

type HistoricalAmountPerformanceMonth = {
  summary: AmountPerformanceSummary;
  eligible: boolean;
};

type PerformanceMonthSeriesPoint = {
  key: string;
  value: number;
  source: HistoricalPerformanceSource;
  summary?: AmountPerformanceSummary;
};

type PerformanceGraph = {
  data: PerformanceBarTrace[];
  layout: any;
};

type ContractSection = {
  title: string;
  bullets?: string[];
  paragraphs?: string[];
};

type ContractViewModel = {
  title: string;
  subject: string;
  intro: string[];
  sections: ContractSection[];
  closing: string[];
  signedDate: string;
  signedDateShort: string;
  roleLabel: 'Manager' | 'Agent Marketing' | 'Manager Regionale' | 'Auditrice';
  effectiveDate?: string;
  signatureDataUrl?: string;
};
type PaymentEntryKind = 'paiement' | 'bonus' | 'fondation';
type PaymentHistoryEntry = {
  id: string;
  date: Date;
  dateLabel: string;
  amount: number;
  kind: PaymentEntryKind;
  source: 'salary' | 'foundation';
  sourceIndex?: number;
  rawKey?: string;
  foundationRequest?: FoundationWithdrawalRequest;
};
type PaymentYearEntry = {
  rawKey: string;
  date: Date;
  dateLabel: string;
  amount: number;
  kind: PaymentEntryKind;
};
type PaymentYearMonthSummary = {
  month: number;
  monthLabel: string;
  entries: PaymentYearEntry[];
  totalPayment: number;
  totalBonus: number;
  totalFoundation: number;
};
type PaymentYearSummary = {
  year: number;
  months: PaymentYearMonthSummary[];
  totalPayment: number;
  totalBonus: number;
  totalFoundation: number;
};

type FoundationAccruedMonthOption = {
  key: string;
  month: number;
  year: number;
  label: string;
};

type FoundationDeductionDraft = {
  month: number | null;
  year: number | null;
  reason: string;
};

type TaskForceScheduleEntry = {
  loc: string;
  employees: string[];
};

type WeeklyExpectedProgressTone = 'red' | 'yellow' | 'orange' | 'green';

@Component({
  selector: 'app-employee-page',
  templateUrl: './employee-page.component.html',
  styleUrls: ['./employee-page.component.css'],
})
export class EmployeePageComponent implements OnInit, OnDestroy {
  private readonly baseSalaryLabel = 'Base mensuelle';
  // ── Attendance state picker (admin) ─────────────────────────────
  showStatePickerModal = false;
  public statePickerKey = ''; // key we will edit (e.g. "8-23-2025" or "8-23-2025-09-15-02")
  public statePickerCurr: string | undefined; // current state at that key, if any
  selectedState: AttendanceStateCode = '';
  statePickerMode: 'admin' | 'employee' = 'admin';
  showGenericSmsModal = false;
  genericSmsMessage = '';
  genericSmsPhone = '';
  genericSmsSending = false;
  genericSmsResult: { ok: boolean; text: string } | null = null;

  viewAsMode: 'admin' | 'employee' = this.auth.isAdmninistrator
    ? 'admin'
    : 'employee';

  showCollectionsEditor = false;
  editorDayKey = '';
  editorExpected = ''; // string so empty means "clear"
  editorTotal = '';
  editorBusy = false;
  editorErr = '';

  pickerStates: PickerStateOption[] = [
    { code: '', label: '— Aucun', hint: 'Effacer la valeur' },
    { code: 'P', label: 'Présent' },
    { code: 'A', label: 'Absent' },
    { code: 'L', label: 'Retard' },
    { code: 'V', label: 'Vacances' },
    { code: 'VP', label: 'Vacances en cours' },
    { code: 'N', label: 'Néant' },
  ];
  employeePickerStates: PickerStateOption[] = [
    {
      code: 'V',
      label: 'Vacances',
      hint: 'Cette journée sera marquée comme vacances.',
    },
  ];
  activePickerStates: PickerStateOption[] = this.pickerStates;

  get isAdminUi(): boolean {
    return this.auth.isAdmninistrator && this.viewAsMode === 'admin';
  }

  get isEmployeeUi(): boolean {
    return !this.auth.isAdmninistrator || this.viewAsMode === 'employee';
  }

  setViewAsMode(mode: 'admin' | 'employee') {
    if (!this.auth.isAdmninistrator) {
      return;
    }
    this.viewAsMode = mode;
    if (!this.isAmountPerformanceMode) this.stopLiveAmountPerformance();
    if (this.isAmountPerformanceMode && this.employee?.uid) {
      void Promise.all([
        this.loadAmountPerformancePreview(),
        this.loadHistoricalAmountPerformance(),
      ]).then(() =>
        this.updatePerformanceGraphics(
          this.rangeValueFromPerformanceKey(this.performanceActiveRange)
        )
      );
    }
    this.updatePerformanceGraphics(
      this.rangeValueFromPerformanceKey(this.performanceActiveRange)
    );
  }

  // ── Commentaires individuels ───────────────────────
  individualReviews: Comment[] = [];
  private individualReviewsSub?: Subscription;
  individualReviewsLoading = false;
  individualReviewDocId: string | null = null;
  readonly individualMetricDefinitions: Array<{
    key: string;
    label: string;
    measure: string;
    criteria: string;
  }> = [
    {
      key: 'ponctualite',
      label: 'Ponctualité & Présence',
      measure: 'Respect du temps de travail',
      criteria: 'Arrivée à l’heure, pauses raisonnables, disponibilité',
    },
    {
      key: 'proprete',
      label: 'Respect des Procédures & Traçabilité (e.g commentaires, etc)',
      measure: 'Professionnalisme dans la présentation et l’ordre',
      criteria: 'Uniforme propre, bureau propre, cahiers/carnets bien tenus',
    },
    {
      key: 'suiviClients',
      label: 'Suivi des Clients (Rappel & Visites)',
      measure: 'Engagement dans le suivi de portefeuille',
      criteria:
        'Appels réguliers, visites des absents, suivi des cas compliqués',
    },
    {
      key: 'relationClient',
      label: 'Qualité de l’Interaction Client',
      measure: 'Respect, écoute, transparence',
      criteria: 'Ton utilisé, patience, capacité à expliquer clairement',
    },
    {
      key: 'attitudeEquipe',
      label: 'Attitude & Esprit d’Équipe',
      measure: 'Collaboration et contribution au bon climat interne',
      criteria: 'Respect des collègues, initiative, volonté d’aider',
    },
  ];
  readonly individualMetricKeys = this.individualMetricDefinitions.map(
    ({ key, label }) => ({ key, label })
  );

  /** dayKey "M-D-YYYY" -> frozen amount-performance inputs for that day. */
  monthlyDayTotals: Record<string, AmountPerformanceDayRecord> = {};
  private monthlyDayTotalsLoadedKey = '';
  performanceMetricMode: PerformanceMetricMode = 'legacy';
  publishedEmployeePerformanceMode: PerformanceMetricMode = 'legacy';
  private performanceMetricSettingsSub?: Subscription;
  amountPerformanceSummary: AmountPerformanceSummary | null = null;
  private amountPerformanceRecords: AmountPerformanceDayRecord[] = [];
  amountPerformanceLoading = false;
  amountPerformanceError = '';
  private amountPerformancePending?: { key: string; work: Promise<void> };
  private amountPerformanceLoadedKey = '';
  private amountLiveSub?: Subscription;
  private amountLiveKey = '';
  private amountLiveRevision = 0;
  private monthlyDayTotalsRequestId = 0;
  private amountPerformanceRequestId = 0;
  historicalAmountPerformanceLoading = false;
  historicalAmountPerformanceError = '';
  private historicalAmountPerformanceLoadedKey = '';
  private historicalAmountPerformanceRequestId = 0;
  private historicalAmountPerformanceByMonth: Record<
    string,
    HistoricalAmountPerformanceMonth
  > = {};

  public friendlyFromKey(key: string): string {
    // key examples: "8-23-2025" or "8-23-2025-09-15-02" → show DD/MM/YYYY
    const [m, d, y] = key
      .split('-')
      .slice(0, 3)
      .map((n) => parseInt(n, 10));
    if (!m || !d || !y) return key;
    return `${d}/${m}/${y}`;
  }

  attachmentViewer = {
    open: false,
    url: '',
    kind: '' as 'image' | 'video',
    dateLabel: '',
    takenAt: null as Date | null,
    takenAtSource: '' as
      | 'exif'
      | 'fileLastModified'
      | 'storageUploadedAt'
      | 'unknown'
      | '',
    deviceLabel: '', // 👈 NEW
    photoHash: '' as string | undefined, // 👈 NEW
  };
  // state
  savingAttendance = false;

  // Map: 'M-D-YYYY' -> array of attachments for that day
  monthAttachmentsByLabel: Record<string, any[]> = {};
  private attendanceRuleRevision = 0;
  private attendanceIndexBuildId = 0;
  private attendanceIndexCache: {
    source: Record<string, string | undefined>;
    revision: number;
    size: number;
    version: string;
    statusByDay: Map<string, { key?: string; status: AttendanceStateCode }>;
    presentDaysByMonth: Map<string, number>;
    markedWorkdaysByMonth: Map<string, number>;
  } | null = null;
  private taskForceAttendanceSubs: Subscription[] = [];
  private taskForcePerformanceClientsSub?: Subscription;
  private allUsersSub?: Subscription;
  private paymentPerformanceScheduleMonthKey = '';
  private paymentPerformanceClientsLocationId = '';
  private taskForceAttendanceDaysByWeek: Record<string, Record<string, unknown>> =
    {};
  private taskForceAttendanceExpectedWeekIds = new Set<string>();
  private taskForceAttendanceLoadedWeekIds = new Set<string>();
  taskForceLocationsByDateLabel: Record<string, string[]> = {};
  allLocations: User[] = [];
  private investigationPerformanceClientsCache = new Map<string, Client[]>();
  private investigationPerformanceClientsPromises = new Map<
    string,
    Promise<Client[]>
  >();
  private lastSavedInvestigationPerformanceSignature = '';
  private foundationAutomaticAttendanceCacheKey = '';
  private foundationAutomaticAttendanceCache: FoundationMonthDeduction[] = [];

  // ── États UI pour le marquage automatique de présence ──
  isMarkingPresence = false;
  presenceStatus:
    | 'idle'
    | 'locating'
    | 'checking'
    | 'saving'
    | 'done'
    | 'error' = 'idle';
  warmingUp = false;

  lastAccuracy?: number;
  lastDistance?: number;
  lastFixAt?: Date;
  // Cutoff for "on time"
  // limitHour = 9;
  // limitMinutes = 5; // 09:05
  /** Ordre de rotation des statuts */
  private readonly ATT_STATES = ['P', 'A', 'L', 'V', 'VP', 'N'];

  geoStatus: 'granted' | 'prompt' | 'denied' | 'unknown' = 'unknown';

  salaryPaid: string = '';
  showRequestVacation: boolean = false;
  readonly DEFAULT_VACATION_DAYS = 7;

  /* ─── Component state ───────────────────────────── */
  auditReceipts: AuditReceipt[] = [];
  private auditReceiptsScoped: AuditReceipt[] = [];
  private auditReceiptsLegacy: AuditReceipt[] = [];
  auditSearch = '';
  private auditScopedSub?: Subscription;
  private auditLegacySub?: Subscription;
  showAllAuditReceipts = false; // For admin to expand and see all receipts
  showAllPayments = false; // For admin to expand and see all payments
  showAuditEntryModal = false;
  auditEntryMode: 'create' | 'edit' = 'create';
  auditEntryAmount: number | null = null;
  auditEntryReason = '';
  auditEntryFile: File | null = null;
  auditEntryFileName = '';
  auditEntryPreviewUrl = '';
  auditEntrySubmitting = false;
  private auditEditingReceipt: AuditReceipt | null = null;

  requestDate: string = '';

  isLoading: boolean = false;
  vacation: number = 0;
  currentDownloadUrl: string = '';
  displayMakePayment: boolean = false;
  displayAttendance: boolean = false;
  attendance: string = '';
  attendanceMode: 'today' | 'yesterday' = 'today';

  // ===== Trophy Modal state =====
  trophyModalVisible = false;
  trophyModalType: 'team' | 'employee' | null = null;
  attendanceTargetDate: Date = new Date();
  // today = this.time.todaysDateMonthDayYear();

  limitHour: number = 9;
  limitMinutes: number = 5;
  onTime: string = '';

  locationCoordinate: LocationCoordinates = {};
  // For tracking which payment index we're attaching a receipt for
  currentReceiptIndex: number | null = null;
  currentReceiptTarget:
    | { kind: 'salary'; index: number }
    | { kind: 'foundation'; requestId: string }
    | null = null;
  deletingPaymentEntryIds = new Set<string>();

  withinRadius: boolean | null = null;
  errorMessage: string | null = null;
  locationSet: boolean = false;

  currentLat: number = 0;
  currentLng: number = 0;
  radius = 1200; //Set your desired radius in meters.

  displayBonus: boolean = false;
  displayPayment: boolean = false;
  displayCode: boolean = false;
  displaySetCode: boolean = false;
  displayContract: boolean = false;
  pendingCodeAction: 'bonus' | 'payment' | null = null;
  contractView?: ContractViewModel;
  @ViewChild('signaturePad') signaturePad!: ElementRef<HTMLCanvasElement>;
  isDrawingSignature = false;
  signatureDataUrl: string = '';
  private signatureContext?: CanvasRenderingContext2D | null;
  contractSignVisible: string = 'false';
  contractSignedAt: string = '';
  contractSignedDateOnly: string = '';
  contractSignatureName: string = '';
  contractSignatureImage: string | null = null;
  code: string = '';

  attendanceComplete: boolean = true;
  currentDate = new Date();
  currentMonth = this.currentDate.getMonth() + 1;
  selectedPaymentMonthKey = defaultPayrollPeriod().key;
  get paymentMonth(): number { return parsePayrollPeriod(this.selectedPaymentMonthKey)!.month; }
  get paymentYear(): number { return parsePayrollPeriod(this.selectedPaymentMonthKey)!.year; }
  get paymentPeriodOptions(): string[] {
    return [...new Set([defaultPayrollPeriod().key, payrollCalendarPeriod().key,
      this.employee?.paymentConfiguredMonthKey || '', ...Object.keys(this.employee?.payrollMonths || {})])]
      .filter((key) => !!parsePayrollPeriod(key)).sort().reverse();
  }
  paymentPeriodLabel(key: string): string {
    const period = parsePayrollPeriod(key)!;
    return `${this.time.monthFrenchNames[period.month - 1]} ${period.year}`;
  }
  onPaymentPeriodChange(): void {
    if (!parsePayrollPeriod(this.selectedPaymentMonthKey)) return;
    this.loadPaymentFields(employeeForPayrollPeriod(this.employee, this.selectedPaymentMonthKey));
    this.ensurePaymentDraftForCurrentMonth();
  }
  givenMonth: number = this.currentMonth;
  lastMonth: number = this.currentMonth === 1 ? 12 : this.currentMonth - 1;
  lastMonthYear: number =
    this.currentMonth === 1
      ? this.currentDate.getFullYear() - 1
      : this.currentDate.getFullYear();
  month = this.compute.getMonthNameFrench(this.currentMonth);
  year = this.currentDate.getFullYear();
  contractYear: number = this.year;
  givenYear = this.year;
  monthsList: number[] = [...Array(12).keys()].map((i) => i + 1);
  day = this.currentDate.getDate();
  yearsList: number[] = this.time.yearsList;
  j: number = 1;
  monthYear = `${this.month} ${this.year}`;
  id: any = '';
  invoiceNum: string = '';
  employees: Employee[] = [];
  employee: Employee = {};
  averageToday: string = '';
  totalPointsMonth: string = '';
  paymentAmounts: string[] = [];
  paymentDates: string[] = [];
  paymentHistoryEntries: PaymentHistoryEntry[] = [];
  paymentViewMode: 'month' | 'year' = 'month';
  paymentYearSummaries: PaymentYearSummary[] = [];

  paymentNothing: number = 0;
  paymentAbsent: number = 0;
  totalPayments: number = 0;
  paymentIncreaseYears: number = 0;
  paymentBankFee: number = 0;
  paymentLate: number = 0;
  paymentManualWithdrawal: number = 0;
  paymentManualWithdrawalReason: string = '';
  paymentManualAddition: number = 0;
  paymentManualAdditionReason: string = '';
  bonusSignNote: string = '';
  paymentSignNote: string = '';
  paymentObjectiveWeekDeductionTotal: number = 0;
  paymentObjectiveWeekDeductions: WeeklyObjectiveDeduction[] = [];
  paymentObjectiveWeekBonusTotal: number = 0;
  paymentObjectiveWeekBonuses: WeeklyObjectiveBonus[] = [];
  paymentObjectiveWeekBonusesManuallyAdjusted = false;
  weekObjectiveStartDate: string = '';
  weekObjectiveEndDate: string = '';
  weekObjectiveEndLabel: string = '';
  weekObjectiveAmount: number = 0;
  weekObjectiveBonusStartDate: string = '';
  weekObjectiveBonusEndDate: string = '';
  weekObjectiveBonusEndLabel: string = '';
  weekObjectiveBonusAmount: number = 0;

  averagePointsMonth: string = '';
  performancePercentageMonth: string = '';
  habitualPerformanceIncomplete = false;
  private habitualDayTimer?: ReturnType<typeof setInterval>;
  private habitualLastDay = pointBusinessDay();
  performancePercentageTotal: string = '';
  totalToday: string = '';
  today: string = this.time.todaysDateMonthDayYear();
  frenchDate = this.time.convertDateToDayMonthYear(this.today);
  weeklyPaymentStartDate: string = this.time.getTodaysDateYearMonthDay();
  weeklyPaymentStartLabel: string = '';
  weeklyPaymentEndLabel: string = '';
  weeklyPaymentRangeLabel: string = '';
  weeklyPaymentTotalN = 0;
  weeklyPaymentTotalUsd = '0';
  weeklyPaymentCount = 0;
  showFoundationDetails = false;
  showFoundationDeductionsExpanded = false;
  showFoundationBonusesExpanded = false;
  showFoundationRulesModal = false;
  showFoundationRequestModal = false;
  showFoundationDeductionModal = false;
  showFoundationBonusModal = false;
  showFoundationContributionModal = false;
  showFoundationAttendanceRuleModal = false;
  foundationRequestMode: 'partial' | 'full' | null = null;
  foundationRequestedAmount = '';
  foundationLeavingReason = '';
  foundationRequestSubmitting = false;
  foundationDeductionSubmitting = false;
  foundationBonusSubmitting = false;
  foundationVisibilitySaving = false;
  foundationContributionSaving = false;
  foundationAttendanceRuleSaving = false;
  foundationDeductionDrafts: FoundationDeductionDraft[] = [];
  foundationBonusAmount: number | null = 10;
  foundationContributionAmount: number | null = 10;
  foundationAttendanceRequiredDaysInput: number | null = 20;
  foundationAttendanceRuleStartMonthInput: number | null = null;
  foundationAttendanceRuleStartYearInput: number | null = null;
  foundationAttendanceRuleCountModeInput: FoundationAttendanceRuleCountMode =
    'present';
  foundationBonusReason = '';
  readonly foundationDefaultMonthlyContributionUsd = 10;
  readonly foundationDefaultAttendanceRequiredDays = 20;
  readonly foundationPerformanceBonusUsd = 10;
  readonly foundationDefaultManualBonusUsd = 10;
  readonly foundationMinimumBalanceUsd = 100;
  weeklyPaymentTargetFc = 300000;
  weeklyPaymentTargetReached = false;
  weeklyPaymentProgressPercent = 0;
  paymentPerformanceDate: string = this.time.getTodaysDateYearMonthDay();
  readonly weeklyPaymentProgressMinimumPercent = 50;
  readonly weeklyPaymentProgressGoalPercent = 100;
  dailyPaymentPerformancePercent = 0;
  dailyPaymentPerformanceTone: WeeklyExpectedProgressTone = 'red';
  dailyPaymentPerformanceLabel = '';
  weeklyExpectedProgressPercent = 0;
  weeklyExpectedProgressTone: WeeklyExpectedProgressTone = 'red';
  weeklyExpectedRangeLabel = '';
  previousWeeklyExpectedProgressPercent = 0;
  previousWeeklyExpectedProgressTone: WeeklyExpectedProgressTone = 'red';
  previousWeeklyExpectedRangeLabel = '';
  employeePaymentPerformanceLocation?: User;
  employeePaymentPerformanceLocationLabel = 'Site';
  employeePaymentPerformanceClients: Client[] = [];
  investigationMonthlyPerformancePercent = 0;
  investigationMonthlyPerformanceWeeks: InvestigationPerformanceWeek[] = [];
  private verifierTodayPerformancePercent: number | null = null;
  showInvestigationPerformanceExplanation = false;
  private investigationMonthlyPerformanceRequestId = 0;
  private weeklyTargetSub?: Subscription;
  private weeklyDeductionTargetSub?: Subscription;
  recentPerformanceDates: string[] = [];
  recentPerformanceNumbers: number[] = [];
  performanceActiveRange: PerformanceRangeKey = '3M';
  private readonly performanceRangeMap: Record<PerformanceRangeKey, number> = {
    '3M': 3,
    '6M': 6,
    '9M': 9,
    '1A': 12,
    MAX: 0,
  };
  private readonly investigationPaymentPerformanceRoles = new Set([
    'verificateur',
    'stagiaire polyvalent',
    'stagaire polyvalent',
  ]);
  performanceMaxRange = 0;
  private performanceGraphLabels: string[] = [];
  private performanceGraphValues: number[] = [];
  maxRange: number = 0;
  bonusPercentage: number = 0;
  checkVisible: string = 'false';
  paymentCheckVisible: string = 'false';
  bonusMonth: number = 0;
  bonusAmount: number = 0;
  bestTeamBonusAmount: number = 0;
  bestEmployeeBonusAmount: number = 0;
  bestManagerBonusAmount: number = 0;
  thisMonthPaymentAmount: number = 0;
  totalBonusAmount: number = 0;
  paymentCode: string = '';

  paymentAmount: number = 0;
  preposition: string = '';

  totalPoints: string = '';
  baseSalary: string = '';
  averagePoints: string = '';
  totalBonusSalary: string = '';
  salaryThisMonth = '';
  yearsAtCompany: number = 0;

  /* employee-page.component.ts */
  isAuthorized = false; // page visible only when TRUE
  errorMsg = ''; // “code incorrect” feedback
  paymentCodeLoaded = false; // becomes true once we have the employee object
  private employeesSub?: Subscription;
  constructor(
    private router: Router,
    private data: DataService,
    public auth: AuthService,
    public time: TimeService,
    public compute: ComputationService,
    private performance: PerformanceService,
    public activatedRoute: ActivatedRoute,
    private storage: AngularFireStorage,
    private fns: AngularFireFunctions,
    private afs: AngularFirestore,
    private performanceMetricSettings: PerformanceMetricSettingsService
  ) {
    this.id = this.activatedRoute.snapshot.paramMap.get('id');
  }
  ngOnInit(): void {
    this.habitualDayTimer = setInterval(() => {
      const day = pointBusinessDay();
      if (day === this.habitualLastDay) return;
      this.habitualLastDay = day;
      this.refreshHabitualPerformance();
      if (this.isAmountPerformanceMode) void Promise.all([this.loadAmountPerformancePreview(), this.loadHistoricalAmountPerformance()]);
      this.updatePerformanceGraphics(this.rangeValueFromPerformanceKey(this.performanceActiveRange));
    }, 60000);
    this.performanceMetricSettingsSub =
      this.performanceMetricSettings.viewState$.subscribe(({ publishedMode, previewMode }) => {
        this.applyPerformanceMode(publishedMode, previewMode);
      });
    this.retrieveEmployees();
    this.allUsersSub = this.auth.getAllUsersInfo().subscribe((data) => {
      this.allLocations = Array.isArray(data) ? (data as User[]) : [];
      this.refreshHabitualPerformance();
      this.updateEmployeePaymentPerformanceLocation();
      this.recomputeInvestigationMonthlyPerformance();
      if (this.isAmountPerformanceMode && this.employee?.uid) {
        void Promise.all([this.loadAmountPerformancePreview(), this.loadHistoricalAmountPerformance()]);
      }
    });
    if (this.auth.isAdmninistrator) this.isAuthorized = true;
    this.attendanceTargetDate = this.resolveAttendanceTargetDate('today');
    this.weeklyTargetSub = this.auth.weeklyPaymentTarget$.subscribe(() => {
      this.updateWeeklyPaymentTotals();
    });
    this.weeklyDeductionTargetSub =
      this.auth.weeklyDeductionTarget$.subscribe(() => {
        if (this.employee?.uid) {
          this.ensurePaymentDraftForCurrentMonth();
        }
      });
  }
  ngOnDestroy(): void {
    this.stopLiveAmountPerformance();
    if (this.habitualDayTimer) clearInterval(this.habitualDayTimer);
    this.employeesSub?.unsubscribe();
    this.individualReviewsSub?.unsubscribe();
    this.weeklyTargetSub?.unsubscribe();
    this.weeklyDeductionTargetSub?.unsubscribe();
    this.auditScopedSub?.unsubscribe();
    this.auditLegacySub?.unsubscribe();
    this.allUsersSub?.unsubscribe();
    this.taskForcePerformanceClientsSub?.unsubscribe();
    this.performanceMetricSettingsSub?.unsubscribe();
    this.clearTaskForceAttendanceSubscriptions();
  }

  get canViewFoundationAccount(): boolean {
    return this.isAdminUi && this.foundationAccountVisible;
  }

  get foundationAccountVisible(): boolean {
    return this.employee?.foundationAccountVisible !== false;
  }

  get foundationMonthlyContributionUsd(): number {
    const raw = Number(this.employee?.foundationMonthlyContributionUsd);
    if (!Number.isFinite(raw) || raw < 1) {
      return this.foundationDefaultMonthlyContributionUsd;
    }
    return Math.floor(raw);
  }

  get foundationContributionAmountValue(): number {
    const raw = Number(this.foundationContributionAmount);
    if (!Number.isFinite(raw) || raw < 1) {
      return this.foundationMonthlyContributionUsd;
    }
    return Math.floor(raw);
  }

  get foundationAttendanceRequiredDaysSetting(): number {
    const raw = Number(
      this.employee?.foundationAttendanceRequiredDays ??
        this.auth.currentUser?.foundationAttendanceRequiredDays
    );
    if (!Number.isFinite(raw) || raw < 1) {
      return this.foundationDefaultAttendanceRequiredDays;
    }
    return Math.floor(raw);
  }

  get foundationAttendanceRequiredDaysValue(): number {
    const raw = Number(this.foundationAttendanceRequiredDaysInput);
    if (!Number.isFinite(raw) || raw < 1) {
      return this.foundationAttendanceRequiredDaysSetting;
    }
    return Math.floor(raw);
  }

  get foundationAttendanceRuleStartMonthSetting(): number | null {
    const raw = Number(
      this.employee?.foundationAttendanceRuleStartMonth ??
        this.auth.currentUser?.foundationAttendanceRuleStartMonth
    );
    if (!Number.isInteger(raw) || raw < 1 || raw > 12) {
      return null;
    }
    return raw;
  }

  get foundationAttendanceRuleStartYearSetting(): number | null {
    const raw = Number(
      this.employee?.foundationAttendanceRuleStartYear ??
        this.auth.currentUser?.foundationAttendanceRuleStartYear
    );
    if (!Number.isInteger(raw) || raw < 2000 || raw > 2100) {
      return null;
    }
    return raw;
  }

  get foundationAttendanceRuleCountModeSetting(): FoundationAttendanceRuleCountMode {
    const raw =
      this.employee?.foundationAttendanceRuleCountMode ??
      this.auth.currentUser?.foundationAttendanceRuleCountMode;
    return this.normalizeFoundationAttendanceRuleCountMode(raw);
  }

  get foundationAttendanceRuleCountModeValue(): FoundationAttendanceRuleCountMode {
    return this.normalizeFoundationAttendanceRuleCountMode(
      this.foundationAttendanceRuleCountModeInput
    );
  }

  get foundationAttendanceRuleCountModeLabel(): string {
    return this.foundationAttendanceRuleCountModeSetting === 'marked_workday'
      ? 'Présent + Retard + Vacance'
      : 'Présent seulement';
  }

  get foundationAttendanceRuleCountModeValueLabel(): string {
    return this.foundationAttendanceRuleCountModeValue === 'marked_workday'
      ? 'Présent + Retard + Vacance'
      : 'Présent seulement';
  }

  get foundationAttendanceRuleCountedStatusLabel(): string {
    return this.foundationAttendanceRuleCountModeSetting === 'marked_workday'
      ? 'Présent, Retard marqué ou Vacance'
      : 'Présent';
  }

  get foundationAttendanceRuleCountedStatusValueLabel(): string {
    return this.foundationAttendanceRuleCountModeValue === 'marked_workday'
      ? 'Présent, Retard marqué ou Vacance'
      : 'Présent';
  }

  get foundationAttendanceRuleExcludedStatusLabel(): string {
    return this.foundationAttendanceRuleCountModeValue === 'marked_workday'
      ? 'Les absences, anomalies, néants et journées sans statut ne comptent pas.'
      : 'Les retards, vacances, absences, anomalies et journées sans statut ne comptent pas.';
  }

  get foundationAttendanceRuleEnabled(): boolean {
    return (
      this.foundationAttendanceRuleStartMonthSetting !== null &&
      this.foundationAttendanceRuleStartYearSetting !== null
    );
  }

  private get foundationAttendanceRuleStartIndex(): number | null {
    const month = this.foundationAttendanceRuleStartMonthSetting;
    const year = this.foundationAttendanceRuleStartYearSetting;
    if (!month || !year) return null;
    return year * 12 + month;
  }

  get foundationAttendanceRuleStartLabel(): string {
    const month = this.foundationAttendanceRuleStartMonthSetting;
    const year = this.foundationAttendanceRuleStartYearSetting;
    if (!month || !year) return 'Non configurée';
    return this.formatFoundationMonthLabel(month, year);
  }

  get foundationAttendanceRuleRulesLabel(): string {
    return this.foundationAttendanceRuleEnabled
      ? this.foundationAttendanceRuleStartLabel
      : "son activation par l'administration";
  }

  get foundationAttendanceRuleSummaryLabel(): string {
    if (!this.foundationAttendanceRuleEnabled) {
      return 'Condition présence non activée';
    }

    return `${this.foundationAttendanceRequiredDaysSetting} jours ${this.foundationAttendanceRuleCountedStatusLabel} dès ${this.foundationAttendanceRuleStartLabel}`;
  }

  get foundationAttendanceRuleInputStartLabel(): string {
    const month = Number(this.foundationAttendanceRuleStartMonthInput);
    const year = Number(this.foundationAttendanceRuleStartYearInput);
    if (
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(year) ||
      year < 2000 ||
      year > 2100
    ) {
      return 'la date de début choisie';
    }

    return this.formatFoundationMonthLabel(month, year);
  }

  get foundationAttendanceRuleYearOptions(): number[] {
    const now = new Date();
    const years = new Set<number>([
      now.getFullYear() - 1,
      now.getFullYear(),
      now.getFullYear() + 1,
      now.getFullYear() + 2,
      ...this.yearsList,
      ...this.foundationAvailableDeductionYears,
    ]);

    const selectedYear = this.foundationAttendanceRuleStartYearSetting;
    if (selectedYear) {
      years.add(selectedYear);
    }

    return Array.from(years)
      .filter((year) => Number.isInteger(year) && year >= 2000 && year <= 2100)
      .sort((a, b) => b - a);
  }

  get foundationJoinDate(): Date | null {
    return this.parseEmploymentDate(this.employee?.dateJoined);
  }

  get foundationAccrualEndDate(): Date | null {
    const joinDate = this.foundationJoinDate;
    if (!joinDate) return null;

    const today = this.startOfDay(new Date());
    const leftDate = this.parseEmploymentDate(this.employee?.dateLeft);
    if (leftDate && leftDate.getTime() < today.getTime()) {
      return leftDate;
    }

    return today;
  }

  get foundationAccruedMonthOptions(): FoundationAccruedMonthOption[] {
    const joinDate = this.foundationJoinDate;
    const endDate = this.foundationAccrualEndDate;
    if (!joinDate || !endDate) return [];

    const options: FoundationAccruedMonthOption[] = [];
    let completedMonthIndex = 1;

    while (true) {
      const accrualDate = new Date(
        joinDate.getFullYear(),
        joinDate.getMonth() + completedMonthIndex,
        joinDate.getDate()
      );

      if (accrualDate.getTime() > endDate.getTime()) {
        break;
      }

      const month = accrualDate.getMonth() + 1;
      const year = accrualDate.getFullYear();
      options.push({
        key: `${year}-${month}`,
        month,
        year,
        label: this.formatFoundationMonthLabel(month, year),
      });
      completedMonthIndex += 1;
    }

    return options.sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return b.month - a.month;
    });
  }

  get foundationAvailableDeductionYears(): number[] {
    const years = new Set(
      this.foundationAccruedMonthOptions.map((option) => option.year)
    );
    return Array.from(years).sort((a, b) => b - a);
  }

  get foundationMonthDeductions(): FoundationMonthDeduction[] {
    const entries = Array.isArray(this.employee?.foundationMonthDeductions)
      ? [...this.employee.foundationMonthDeductions]
      : [];

    return entries.sort((a, b) => {
      if ((b.year || 0) !== (a.year || 0)) {
        return (b.year || 0) - (a.year || 0);
      }
      if ((b.month || 0) !== (a.month || 0)) {
        return (b.month || 0) - (a.month || 0);
      }
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  get foundationStoredActiveMonthDeductions(): FoundationMonthDeduction[] {
    return this.foundationMonthDeductions.filter(
      (entry) => (entry.status || 'active') === 'active'
    );
  }

  get foundationAutomaticAttendanceDeductions(): FoundationMonthDeduction[] {
    const startIndex = this.foundationAttendanceRuleStartIndex;
    if (!startIndex) {
      return [];
    }

    const requiredDays = this.foundationAttendanceRequiredDaysSetting;
    const countMode = this.foundationAttendanceRuleCountModeSetting;
    const storedDeductions = this.foundationStoredActiveMonthDeductions;
    const accruedOptions = this.foundationAccruedMonthOptions;
    const attendanceIndex = this.getAttendanceIndex();
    const cacheKey = [
      this.employee?.uid || '',
      attendanceIndex.version,
      startIndex,
      requiredDays,
      countMode,
      this.foundationMonthlyContributionUsd,
      accruedOptions.length,
      accruedOptions[0]?.key || '',
      accruedOptions[accruedOptions.length - 1]?.key || '',
      storedDeductions
        .map((entry) => `${entry.year}-${entry.month}-${entry.status || 'active'}`)
        .join('|'),
    ].join('::');

    if (cacheKey === this.foundationAutomaticAttendanceCacheKey) {
      return this.foundationAutomaticAttendanceCache;
    }

    const storedDeductionKeys = new Set(
      storedDeductions.map((entry) => `${entry.year}-${entry.month}`)
    );

    const deductions = accruedOptions
      .filter((option) => option.year * 12 + option.month >= startIndex)
      .filter((option) => !storedDeductionKeys.has(option.key))
      .map((option): FoundationMonthDeduction | null => {
        const countedDays = this.foundationCountedDaysForMonth(
          option.month,
          option.year,
          countMode
        );

        if (countedDays >= requiredDays) {
          return null;
        }

        const countedStatusLabel =
          countMode === 'marked_workday'
            ? 'Présent, Retard marqué ou Vacance'
            : 'Présent';
        const excludedStatusLabel =
          countMode === 'marked_workday'
            ? 'Les absences, anomalies, néants et journées sans statut ne comptent pas.'
            : 'Les vacances, retards, absences, anomalies et journées sans statut ne comptent pas.';

        return {
          id: `foundation-attendance-rule-${option.year}-${option.month}`,
          month: option.month,
          year: option.year,
          reason: `Condition présence non remplie : ${countedDays} jour${
            countedDays > 1 ? 's' : ''
          } ${countedStatusLabel} sur ${requiredDays} requis. ${excludedStatusLabel}`,
          amountUsd: this.foundationMonthlyContributionUsd,
          status: 'active' as const,
          source: 'attendance_rule' as const,
          presentDays: countedDays,
          countedDays,
          requiredPresentDays: requiredDays,
          countMode,
          createdAt: 0,
          createdByName: 'Condition automatique',
        };
      })
      .filter((entry): entry is FoundationMonthDeduction => !!entry);

    this.foundationAutomaticAttendanceCacheKey = cacheKey;
    this.foundationAutomaticAttendanceCache = deductions;
    return deductions;
  }

  get foundationActiveMonthDeductions(): FoundationMonthDeduction[] {
    return [
      ...this.foundationStoredActiveMonthDeductions,
      ...this.foundationAutomaticAttendanceDeductions,
    ].sort((a, b) => {
      if ((b.year || 0) !== (a.year || 0)) {
        return (b.year || 0) - (a.year || 0);
      }
      if ((b.month || 0) !== (a.month || 0)) {
        return (b.month || 0) - (a.month || 0);
      }
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  get foundationAutomaticDeductedMonthsCount(): number {
    return this.foundationAutomaticAttendanceDeductions.length;
  }

  get foundationManualBonuses(): FoundationManualBonusEntry[] {
    const entries = Array.isArray(this.employee?.foundationManualBonuses)
      ? [...this.employee.foundationManualBonuses]
      : [];

    return entries.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  get foundationActiveManualBonuses(): FoundationManualBonusEntry[] {
    return this.foundationManualBonuses.filter(
      (entry) => (entry.status || 'active') === 'active'
    );
  }

  get foundationManualBonusCount(): number {
    return this.foundationActiveManualBonuses.length;
  }

  get foundationManualBonusTotalUsd(): number {
    return this.foundationActiveManualBonuses.reduce(
      (sum, entry) =>
        sum + (Number(entry.amountUsd) || this.foundationDefaultManualBonusUsd),
      0
    );
  }

  get foundationBonusAmountValue(): number {
    const raw = Number(this.foundationBonusAmount);
    if (!Number.isFinite(raw) || raw < 1) {
      return this.foundationDefaultManualBonusUsd;
    }
    return Math.floor(raw);
  }

  get foundationDeductedMonthsCount(): number {
    return this.foundationActiveMonthDeductions.length;
  }

  get foundationDeductedAmountUsd(): number {
    return this.foundationActiveMonthDeductions.reduce(
      (sum, entry) => sum + (Number(entry.amountUsd) || this.foundationMonthlyContributionUsd),
      0
    );
  }

  get foundationRawMonthsEarned(): number {
    return this.foundationAccruedMonthOptions.length;
  }

  get foundationMonthsEarned(): number {
    return Math.max(
      0,
      this.foundationRawMonthsEarned - this.foundationDeductedMonthsCount
    );
  }

  get foundationEmployeeOfMonthCount(): number {
    return this.employee?.bestEmployeeTrophies?.length ?? 0;
  }

  get foundationMonthlyContributionTotalUsd(): number {
    return this.foundationMonthsEarned * this.foundationMonthlyContributionUsd;
  }

  get foundationPerformanceBonusTotalUsd(): number {
    return (
      this.foundationEmployeeOfMonthCount * this.foundationPerformanceBonusUsd
    );
  }

  get foundationRequests(): FoundationWithdrawalRequest[] {
    const requests = Array.isArray(this.employee?.foundationRequests)
      ? [...this.employee.foundationRequests]
      : [];
    return requests.sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0));
  }

  get foundationPendingRequests(): FoundationWithdrawalRequest[] {
    return this.foundationRequests.filter((request) => request.status === 'pending');
  }

  get foundationApprovedRequests(): FoundationWithdrawalRequest[] {
    return this.foundationRequests.filter((request) => request.status === 'approved');
  }

  get foundationRejectedRequests(): FoundationWithdrawalRequest[] {
    return this.foundationRequests.filter((request) => request.status === 'rejected');
  }

  get foundationHasPendingRequest(): boolean {
    return this.foundationPendingRequests.length > 0;
  }

  get foundationApprovedPayoutTotalUsd(): number {
    return this.foundationApprovedRequests.reduce(
      (sum, request) => sum + (Number(request.amount) || 0),
      0
    );
  }

  get foundationGrossTotalUsd(): number {
    return (
      this.foundationMonthlyContributionTotalUsd +
      this.foundationPerformanceBonusTotalUsd +
      this.foundationManualBonusTotalUsd
    );
  }

  get foundationTotalUsd(): number {
    return Math.max(0, this.foundationGrossTotalUsd - this.foundationApprovedPayoutTotalUsd);
  }

  private get foundationCompositionDenominator(): number {
    return (
      this.foundationGrossTotalUsd + this.foundationDeductedAmountUsd
    );
  }

  private foundationShareOf(value: number): number {
    const denom = this.foundationCompositionDenominator;
    if (!denom || denom <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, (value / denom) * 100));
  }

  get foundationContributionsShare(): number {
    return this.foundationShareOf(this.foundationMonthlyContributionTotalUsd);
  }

  get foundationPerformanceShare(): number {
    return this.foundationShareOf(this.foundationPerformanceBonusTotalUsd);
  }

  get foundationManualBonusShare(): number {
    return this.foundationShareOf(this.foundationManualBonusTotalUsd);
  }

  get foundationDeductionShare(): number {
    return this.foundationShareOf(this.foundationDeductedAmountUsd);
  }

  get foundationWithdrawableShare(): number {
    if (this.foundationTotalUsd <= 0) {
      return 0;
    }
    return Math.max(
      0,
      Math.min(100, (this.foundationWithdrawableUsd / this.foundationTotalUsd) * 100)
    );
  }

  get foundationWithdrawalEligible(): boolean {
    return this.foundationMonthsEarned >= 12;
  }

  get foundationHasLeftOrganization(): boolean {
    const leftDate = this.parseEmploymentDate(this.employee?.dateLeft);
    return !!leftDate && leftDate.getTime() <= this.startOfDay(new Date()).getTime();
  }

  get foundationWithdrawableUsd(): number {
    if (!this.foundationWithdrawalEligible) {
      return 0;
    }

    if (this.foundationHasLeftOrganization) {
      return this.foundationTotalUsd;
    }

    return Math.max(
      0,
      this.foundationTotalUsd - this.foundationMinimumBalanceUsd
    );
  }

  get foundationFinalWithdrawalEligible(): boolean {
    return this.foundationWithdrawalEligible;
  }

  get foundationCanRequestWithdrawal(): boolean {
    if (!this.foundationJoinDate) {
      return false;
    }

    if (this.foundationHasPendingRequest) {
      return false;
    }

    if (this.foundationHasLeftOrganization) {
      return this.foundationWithdrawalEligible && this.foundationTotalUsd > 0;
    }

    return this.foundationWithdrawalEligible && this.foundationWithdrawableUsd > 0;
  }

  get foundationCanRequestFullWithdrawal(): boolean {
    return (
      !this.foundationHasPendingRequest &&
      this.foundationFinalWithdrawalEligible &&
      this.foundationTotalUsd > 0
    );
  }

  get foundationRequestBlockedReason(): string {
    if (!this.foundationJoinDate) {
      return "Date d'entrée manquante pour autoriser un retrait.";
    }

    if (this.foundationHasPendingRequest) {
      return 'Une demande Compte Fondation est déjà en attente de validation.';
    }

    if (this.foundationHasLeftOrganization && !this.foundationWithdrawalEligible) {
      return "Départ avant 1 an : aucun montant du Compte Fondation n'est dû.";
    }

    if (!this.foundationWithdrawalEligible) {
      return `Retrait non autorisé avant le ${this.foundationEligibilityDateLabel}.`;
    }

    if (!this.foundationHasLeftOrganization && this.foundationWithdrawableUsd <= 0) {
      return `Retrait non autorisé : un minimum de $${this.foundationMinimumBalanceUsd} doit rester sur le compte.`;
    }

    return `Montant actuellement demandable : $${Math.floor(
      this.foundationWithdrawableUsd
    )}.`;
  }

  get foundationRequestModalTitle(): string {
    if (this.foundationRequestMode === 'full') {
      return 'Retirer tout le solde';
    }

    return 'Demander un retrait';
  }

  get foundationRequestModalAmountLabel(): string {
    return this.foundationRequestMode === 'full'
      ? 'Montant concerné'
      : 'Montant maximum autorisé';
  }

  get foundationRequestModalAmount(): number {
    return this.foundationRequestMode === 'full'
      ? this.foundationTotalUsd
      : this.foundationWithdrawableUsd;
  }

  get foundationRequestedAmountValue(): number {
    const raw = Number(this.foundationRequestedAmount);
    return Number.isFinite(raw) ? raw : 0;
  }

  get foundationPartialRequestStatusMessage(): string {
    if (!this.foundationCanRequestWithdrawal) {
      return this.foundationRequestBlockedReason;
    }

    return 'Saisissez ci-dessous le montant exact à demander.';
  }

  get foundationEligibilityLabel(): string {
    if (this.foundationHasPendingRequest) {
      return 'Demande en attente';
    }

    if (!this.foundationJoinDate) {
      return 'Date requise';
    }

    if (this.foundationHasLeftOrganization && !this.foundationFinalWithdrawalEligible) {
      return 'Départ avant 1 an';
    }

    if (this.foundationHasLeftOrganization) {
      return 'Retrait final autorisé';
    }

    return this.foundationWithdrawalEligible ? 'Retrait autorisé' : 'Encore bloqué';
  }

  get foundationStatusLabel(): string {
    if (!this.foundationJoinDate) {
      return "Date d'entrée requise pour calculer ce compte.";
    }

    if (this.foundationHasPendingRequest) {
      return 'Une demande de retrait Compte Fondation est en attente de validation.';
    }

    if (this.foundationHasLeftOrganization && !this.foundationFinalWithdrawalEligible) {
      return "Départ avant 1 an : aucun paiement du Compte Fondation n'est dû.";
    }

    if (this.foundationHasLeftOrganization) {
      return 'Employé sortant: retrait total autorisé avec justification du départ.';
    }

    if (!this.foundationWithdrawalEligible) {
      return `Retrait partiel bloqué avant ${this.foundationEligibilityDateLabel}. Le retrait final reste verrouillé tant qu'une année complète n'est pas atteinte.`;
    }

    if (this.foundationWithdrawableUsd <= 0) {
      return 'Retrait indisponible tant que le solde reste sous le minimum requis.';
    }

    return 'Retrait autorisé avec un minimum permanent de $100.';
  }

  get foundationTenureLabel(): string {
    return this.formatDurationFromMonths(this.foundationMonthsEarned);
  }

  get foundationJoinDateLabel(): string {
    return this.formatLongDate(this.foundationJoinDate);
  }

  get foundationEligibilityDateLabel(): string {
    const joinDate = this.foundationJoinDate;
    if (!joinDate) return 'la date de début';

    const eligibilityDate = new Date(
      joinDate.getFullYear() + 1,
      joinDate.getMonth() + this.foundationDeductedMonthsCount,
      joinDate.getDate()
    );
    return this.formatLongDate(eligibilityDate);
  }

  get foundationPendingSummaryLabel(): string {
    const count = this.foundationPendingRequests.length;
    return `${count} demande${count > 1 ? 's' : ''} en attente`;
  }

  get foundationCardClasses(): Record<string, boolean> {
    return {
      'border-amber-200 bg-amber-50 hover:border-amber-300 hover:bg-amber-100/70 dark:border-amber-500/30 dark:bg-amber-500/10':
        this.foundationHasPendingRequest,
      'border-orange-200 bg-orange-50 hover:border-orange-300 hover:bg-orange-100/70 dark:border-orange-500/30 dark:bg-orange-500/10':
        !this.foundationHasPendingRequest && !this.foundationWithdrawalEligible,
      'border-emerald-200 bg-emerald-50 hover:border-emerald-300 hover:bg-emerald-100/70 dark:border-emerald-500/30 dark:bg-emerald-500/10':
        !this.foundationHasPendingRequest && this.foundationWithdrawalEligible,
    };
  }

  get foundationCardIconClasses(): Record<string, boolean> {
    return {
      'border-amber-200 text-amber-700 dark:border-amber-500/30 dark:text-amber-200':
        this.foundationHasPendingRequest,
      'border-orange-200 text-orange-700 dark:border-orange-500/30 dark:text-orange-200':
        !this.foundationHasPendingRequest && !this.foundationWithdrawalEligible,
      'border-emerald-200 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-200':
        !this.foundationHasPendingRequest && this.foundationWithdrawalEligible,
    };
  }

  get foundationCardLabelClasses(): Record<string, boolean> {
    return {
      'text-amber-700 dark:text-amber-200': this.foundationHasPendingRequest,
      'text-orange-700 dark:text-orange-200':
        !this.foundationHasPendingRequest && !this.foundationWithdrawalEligible,
      'text-emerald-700 dark:text-emerald-200':
        !this.foundationHasPendingRequest && this.foundationWithdrawalEligible,
    };
  }

  openFoundationRulesModal(): void {
    this.showFoundationRulesModal = true;
  }

  closeFoundationRulesModal(): void {
    this.showFoundationRulesModal = false;
  }

  openFoundationDeductionModal(): void {
    if (!this.isAdminUi) return;
    if (!this.foundationAccruedMonthOptions.length) {
      alert("Aucun mois validé n'est encore disponible pour retranchement.");
      return;
    }

    this.foundationDeductionDrafts = [this.createDefaultFoundationDeductionDraft()];
    this.foundationDeductionSubmitting = false;
    this.showFoundationDeductionModal = true;
  }

  closeFoundationDeductionModal(): void {
    this.showFoundationDeductionModal = false;
    this.foundationDeductionSubmitting = false;
    this.foundationDeductionDrafts = [];
  }

  openFoundationBonusModal(): void {
    if (!this.isAdminUi) return;
    this.foundationBonusAmount = this.foundationDefaultManualBonusUsd;
    this.foundationBonusReason = '';
    this.foundationBonusSubmitting = false;
    this.showFoundationBonusModal = true;
  }

  closeFoundationBonusModal(): void {
    this.showFoundationBonusModal = false;
    this.foundationBonusSubmitting = false;
    this.foundationBonusAmount = this.foundationDefaultManualBonusUsd;
    this.foundationBonusReason = '';
  }

  openFoundationContributionModal(): void {
    if (!this.isAdminUi) return;
    this.foundationContributionAmount = this.foundationMonthlyContributionUsd;
    this.foundationContributionSaving = false;
    this.showFoundationContributionModal = true;
  }

  closeFoundationContributionModal(): void {
    this.showFoundationContributionModal = false;
    this.foundationContributionSaving = false;
    this.foundationContributionAmount = this.foundationMonthlyContributionUsd;
  }

  openFoundationAttendanceRuleModal(): void {
    if (!this.isAdminUi) return;
    this.foundationAttendanceRequiredDaysInput =
      this.foundationAttendanceRequiredDaysSetting;
    this.foundationAttendanceRuleStartMonthInput =
      this.foundationAttendanceRuleStartMonthSetting;
    this.foundationAttendanceRuleStartYearInput =
      this.foundationAttendanceRuleStartYearSetting;
    this.foundationAttendanceRuleCountModeInput =
      this.foundationAttendanceRuleCountModeSetting;
    this.foundationAttendanceRuleSaving = false;
    this.showFoundationAttendanceRuleModal = true;
  }

  closeFoundationAttendanceRuleModal(): void {
    this.showFoundationAttendanceRuleModal = false;
    this.foundationAttendanceRuleSaving = false;
    this.foundationAttendanceRequiredDaysInput =
      this.foundationAttendanceRequiredDaysSetting;
    this.foundationAttendanceRuleStartMonthInput =
      this.foundationAttendanceRuleStartMonthSetting;
    this.foundationAttendanceRuleStartYearInput =
      this.foundationAttendanceRuleStartYearSetting;
    this.foundationAttendanceRuleCountModeInput =
      this.foundationAttendanceRuleCountModeSetting;
  }

  async saveFoundationAttendanceRule(): Promise<void> {
    if (
      !this.isAdminUi ||
      !this.employee?.uid ||
      this.foundationAttendanceRuleSaving
    ) {
      return;
    }

    const requiredDays = Number(this.foundationAttendanceRequiredDaysInput);
    const startMonth = Number(this.foundationAttendanceRuleStartMonthInput);
    const startYear = Number(this.foundationAttendanceRuleStartYearInput);
    const countMode = this.foundationAttendanceRuleCountModeValue;

    if (!Number.isInteger(requiredDays) || requiredDays < 1 || requiredDays > 31) {
      alert('Entrez un nombre de jours requis entre 1 et 31.');
      return;
    }

    if (
      !Number.isInteger(startMonth) ||
      startMonth < 1 ||
      startMonth > 12 ||
      !Number.isInteger(startYear) ||
      startYear < 2000 ||
      startYear > 2100
    ) {
      alert('Choisissez le mois et l’année de début de la condition.');
      return;
    }

    const normalizedRequiredDays = Math.floor(requiredDays);
    this.foundationAttendanceRuleSaving = true;
    try {
      this.employee.foundationAttendanceRequiredDays = normalizedRequiredDays;
      this.employee.foundationAttendanceRuleStartMonth = startMonth;
      this.employee.foundationAttendanceRuleStartYear = startYear;
      this.employee.foundationAttendanceRuleCountMode = countMode;
      this.invalidateAttendanceRuleCaches();
      await Promise.all([
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRequiredDays',
          normalizedRequiredDays
        ),
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRuleStartMonth',
          startMonth
        ),
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRuleStartYear',
          startYear
        ),
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRuleCountMode',
          countMode
        ),
      ]);
      this.closeFoundationAttendanceRuleModal();
      alert('Condition de présence Fondation mise à jour.');
    } catch (error) {
      console.error(
        'Erreur lors de la mise à jour de la condition présence Fondation',
        error
      );
      alert("Impossible de modifier la condition présence du Compte Fondation.");
    } finally {
      this.foundationAttendanceRuleSaving = false;
    }
  }

  async disableFoundationAttendanceRule(): Promise<void> {
    if (
      !this.isAdminUi ||
      !this.employee?.uid ||
      this.foundationAttendanceRuleSaving
    ) {
      return;
    }

    const confirmed = confirm(
      'Désactiver la condition de présence du Compte Fondation ? Les mois ne seront plus automatiquement retranchés par présence.'
    );
    if (!confirmed) return;

    this.foundationAttendanceRuleSaving = true;
    try {
      this.employee.foundationAttendanceRuleStartMonth = undefined;
      this.employee.foundationAttendanceRuleStartYear = undefined;
      await Promise.all([
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRuleStartMonth',
          null
        ),
        this.data.updateEmployeeField(
          this.employee.uid,
          'foundationAttendanceRuleStartYear',
          null
        ),
      ]);
      this.closeFoundationAttendanceRuleModal();
      alert('Condition de présence Fondation désactivée.');
    } catch (error) {
      console.error(
        'Erreur lors de la désactivation de la condition présence Fondation',
        error
      );
      alert("Impossible de désactiver la condition présence du Compte Fondation.");
    } finally {
      this.foundationAttendanceRuleSaving = false;
    }
  }

  async saveFoundationContributionAmount(): Promise<void> {
    if (
      !this.isAdminUi ||
      !this.employee?.uid ||
      this.foundationContributionSaving
    ) {
      return;
    }

    const amountUsd = this.foundationContributionAmountValue;
    if (!Number.isInteger(amountUsd) || amountUsd < 1) {
      alert(
        'Entrez un montant entier valide pour la contribution mensuelle Fondation.'
      );
      return;
    }

    this.foundationContributionSaving = true;
    try {
      this.employee.foundationMonthlyContributionUsd = amountUsd;
      await this.data.updateEmployeeField(
        this.employee.uid,
        'foundationMonthlyContributionUsd',
        amountUsd
      );
      this.closeFoundationContributionModal();
      alert('Contribution mensuelle Fondation mise à jour.');
    } catch (error) {
      console.error(
        'Erreur lors de la mise à jour de la contribution Fondation',
        error
      );
      alert(
        "Impossible de modifier la contribution mensuelle du Compte Fondation."
      );
    } finally {
      this.foundationContributionSaving = false;
    }
  }

  addFoundationDeductionDraft(): void {
    this.foundationDeductionDrafts = [
      ...this.foundationDeductionDrafts,
      this.createDefaultFoundationDeductionDraft(),
    ];
  }

  removeFoundationDeductionDraft(index: number): void {
    if (this.foundationDeductionDrafts.length <= 1) {
      return;
    }

    this.foundationDeductionDrafts = this.foundationDeductionDrafts.filter(
      (_entry, draftIndex) => draftIndex !== index
    );
  }

  foundationDeductionMonthsForYear(
    year: number | null
  ): FoundationAccruedMonthOption[] {
    if (!year) return [];
    return this.foundationAccruedMonthOptions.filter(
      (option) => option.year === year
    );
  }

  toggleFoundationDetails(): void {
    this.showFoundationDetails = !this.showFoundationDetails;
  }

  async setFoundationAccountVisibility(visible: boolean): Promise<void> {
    if (!this.isAdminUi || !this.employee?.uid || this.foundationVisibilitySaving) {
      return;
    }

    this.foundationVisibilitySaving = true;
    try {
      this.employee.foundationAccountVisible = visible;
      await this.data.updateEmployeeField(
        this.employee.uid,
        'foundationAccountVisible',
        visible
      );
      if (!visible) {
        this.showFoundationDetails = false;
      }
    } catch (error) {
      console.error(
        'Erreur lors de la mise à jour de la visibilité du Compte Fondation',
        error
      );
      alert("Impossible de modifier la visibilité du Compte Fondation.");
    } finally {
      this.foundationVisibilitySaving = false;
    }
  }

  openFoundationRequestModal(mode: 'partial' | 'full'): void {
    if (this.foundationHasPendingRequest) {
      alert('Une demande Compte Fondation est déjà en attente. Traitez-la avant d’en créer une autre.');
      return;
    }

    if (mode === 'partial') {
      if (!this.foundationJoinDate) {
        alert("La date d'entrée est requise avant de demander un retrait.");
        return;
      }

      if (!this.foundationWithdrawalEligible) {
        alert(
          `Vous devez attendre d'avoir complété une année entière avant de demander un retrait. Revenez à partir du ${this.foundationEligibilityDateLabel}.`
        );
        return;
      }
    }

    if (mode === 'full' && !this.foundationFinalWithdrawalEligible) {
      alert(
        `Le retrait final n'est acquis qu'après une année complète. Avant le ${this.foundationEligibilityDateLabel}, aucun montant n'est dû en cas de départ.`
      );
      return;
    }

    this.foundationRequestMode = mode;
    this.foundationRequestedAmount =
      mode === 'partial' && this.foundationWithdrawableUsd > 0
        ? this.foundationWithdrawableUsd.toFixed(0)
        : '';
    this.foundationLeavingReason = '';
    this.showFoundationRequestModal = true;
  }

  closeFoundationRequestModal(): void {
    this.showFoundationRequestModal = false;
    this.foundationRequestMode = null;
    this.foundationRequestedAmount = '';
    this.foundationLeavingReason = '';
    this.foundationRequestSubmitting = false;
  }

  private getCurrentActorName(): string {
    const current = this.auth.currentUser as any;
    const firstName = (current?.firstName || '').trim();
    const lastName = (current?.lastName || '').trim();
    const fullName = `${firstName} ${lastName}`.trim();
    return fullName || current?.email || 'Administration';
  }

  private getViewedEmployeeName(): string {
    const firstName = (this.employee?.firstName || '').trim();
    const lastName = (this.employee?.lastName || '').trim();
    const fullName = `${firstName} ${lastName}`.trim();
    return fullName || 'Employé';
  }

  private createFoundationRequestId(): string {
    return `foundation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private async persistFoundationRequests(
    requests: FoundationWithdrawalRequest[]
  ): Promise<void> {
    if (!this.employee?.uid) {
      throw new Error("Identifiant employé introuvable.");
    }

    this.employee.foundationRequests = requests;
    await this.data.updateEmployeeField(
      this.employee.uid,
      'foundationRequests',
      requests
    );
  }

  private async persistFoundationMonthDeductions(
    deductions: FoundationMonthDeduction[]
  ): Promise<void> {
    if (!this.employee?.uid) {
      throw new Error("Identifiant employé introuvable.");
    }

    this.employee.foundationMonthDeductions = deductions;
    await this.data.updateEmployeeField(
      this.employee.uid,
      'foundationMonthDeductions',
      deductions
    );
  }

  private async persistFoundationManualBonuses(
    bonuses: FoundationManualBonusEntry[]
  ): Promise<void> {
    if (!this.employee?.uid) {
      throw new Error("Identifiant employé introuvable.");
    }

    this.employee.foundationManualBonuses = bonuses;
    await this.data.updateEmployeeField(
      this.employee.uid,
      'foundationManualBonuses',
      bonuses
    );
  }

  foundationDeductionMonthLabel(
    deduction: Pick<FoundationMonthDeduction, 'month' | 'year'>
  ): string {
    return this.formatFoundationMonthLabel(deduction.month, deduction.year);
  }

  foundationDeductionIsAutomatic(deduction: FoundationMonthDeduction): boolean {
    return deduction.source === 'attendance_rule';
  }

  foundationDeductionSourceLabel(deduction: FoundationMonthDeduction): string {
    return this.foundationDeductionIsAutomatic(deduction)
      ? 'Condition présence'
      : 'Manuel';
  }

  foundationManualBonusDateLabel(
    entry: Pick<FoundationManualBonusEntry, 'createdAt'>
  ): string {
    return this.formatLongDateTime(
      entry?.createdAt ? new Date(entry.createdAt) : null
    );
  }

  async submitFoundationManualBonus(): Promise<void> {
    if (!this.isAdminUi) return;

    const amountUsd = this.foundationBonusAmountValue;
    if (!Number.isInteger(amountUsd) || amountUsd < 1) {
      alert('Entrez un montant entier valide pour le bonus Fondation.');
      return;
    }

    const reason = this.foundationBonusReason.trim();
    if (!reason) {
      alert('Ajoutez la raison du bonus Fondation.');
      return;
    }

    const actorName = this.getCurrentActorName();
    const actorUid = (this.auth.currentUser as any)?.uid || null;
    const now = Date.now();

    const entry: FoundationManualBonusEntry = {
      id: `foundation-bonus-${now}-${Math.random().toString(36).slice(2, 7)}`,
      reason,
      amountUsd,
      status: 'active',
      createdAt: now,
      createdByUid: actorUid,
      createdByName: actorName,
    };

    try {
      this.foundationBonusSubmitting = true;
      await this.persistFoundationManualBonuses([
        entry,
        ...this.foundationManualBonuses,
      ]);
      this.closeFoundationBonusModal();
      alert('Bonus Fondation ajouté avec succès.');
    } catch (error) {
      console.error("Erreur lors de l'ajout du bonus Fondation", error);
      alert("Une erreur s'est produite pendant l'ajout du bonus.");
    } finally {
      this.foundationBonusSubmitting = false;
    }
  }

  async undoFoundationManualBonus(
    entry: FoundationManualBonusEntry
  ): Promise<void> {
    if (!this.isAdminUi || !entry?.id) return;

    const confirmed = confirm(
      `Annuler ce bonus Fondation de $${Number(
        entry.amountUsd || this.foundationDefaultManualBonusUsd
      ).toFixed(0)} ?`
    );
    if (!confirmed) return;

    const actorName = this.getCurrentActorName();
    const actorUid = (this.auth.currentUser as any)?.uid || null;

    const nextBonuses = this.foundationManualBonuses.map((bonus) =>
      bonus.id === entry.id
        ? {
            ...bonus,
            status: 'undone' as const,
            revertedAt: Date.now(),
            revertedByUid: actorUid,
            revertedByName: actorName,
          }
        : bonus
    );

    try {
      await this.persistFoundationManualBonuses(nextBonuses);
      alert('Le bonus Fondation a été annulé.');
    } catch (error) {
      console.error("Erreur lors de l'annulation du bonus Fondation", error);
      alert("Une erreur s'est produite pendant l'annulation.");
    }
  }

  async submitFoundationMonthDeductions(): Promise<void> {
    if (!this.isAdminUi) return;
    if (!this.foundationDeductionDrafts.length) {
      alert('Ajoutez au moins un mois à retrancher.');
      return;
    }

    const validMonthKeys = new Set(
      this.foundationAccruedMonthOptions.map((option) => option.key)
    );
    const activeKeys = new Set(
      this.foundationActiveMonthDeductions.map(
        (entry) => `${entry.year}-${entry.month}`
      )
    );
    const pendingKeys = new Set<string>();
    const actorName = this.getCurrentActorName();
    const actorUid = (this.auth.currentUser as any)?.uid || null;
    const now = Date.now();

    const nextEntries: FoundationMonthDeduction[] = [];

    for (const draft of this.foundationDeductionDrafts) {
      const month = Number(draft.month);
      const year = Number(draft.year);
      const reason = draft.reason.trim();

      if (!month || !year || !reason) {
        alert('Chaque ligne doit contenir une année, un mois et une raison.');
        return;
      }

      const key = `${year}-${month}`;
      if (!validMonthKeys.has(key)) {
        alert(
          `Le mois ${this.formatFoundationMonthLabel(month, year)} ne fait pas partie des mois actuellement crédités pour ce compte.`
        );
        return;
      }

      if (activeKeys.has(key) || pendingKeys.has(key)) {
        alert(
          `Le mois ${this.formatFoundationMonthLabel(month, year)} est déjà retranché ou dupliqué dans cette demande.`
        );
        return;
      }

      pendingKeys.add(key);
      nextEntries.push({
        id: `foundation-deduction-${now}-${month}-${year}-${Math.random()
          .toString(36)
          .slice(2, 7)}`,
        month,
        year,
        reason,
        amountUsd: this.foundationMonthlyContributionUsd,
        status: 'active',
        source: 'manual',
        createdAt: now,
        createdByUid: actorUid,
        createdByName: actorName,
      });
    }

    try {
      this.foundationDeductionSubmitting = true;
      await this.persistFoundationMonthDeductions([
        ...this.foundationMonthDeductions,
        ...nextEntries,
      ]);
      this.closeFoundationDeductionModal();
      alert('Mois retranchés enregistrés avec succès.');
    } catch (error) {
      console.error('Erreur lors du retranchement des mois Fondation', error);
      alert("Une erreur s'est produite pendant l'enregistrement des mois retranchés.");
    } finally {
      this.foundationDeductionSubmitting = false;
    }
  }

  async undoFoundationMonthDeduction(
    deduction: FoundationMonthDeduction
  ): Promise<void> {
    if (!this.isAdminUi || !deduction?.id) return;

    const confirmed = confirm(
      `Annuler le retranchement de ${this.foundationDeductionMonthLabel(
        deduction
      )} ?`
    );
    if (!confirmed) return;

    const actorName = this.getCurrentActorName();
    const actorUid = (this.auth.currentUser as any)?.uid || null;

    const nextDeductions = this.foundationMonthDeductions.map((entry) =>
      entry.id === deduction.id
        ? {
            ...entry,
            status: 'undone' as const,
            revertedAt: Date.now(),
            revertedByUid: actorUid,
            revertedByName: actorName,
          }
        : entry
    );

    try {
      await this.persistFoundationMonthDeductions(nextDeductions);
      alert('Le mois retranché a été rétabli.');
    } catch (error) {
      console.error('Erreur lors de l’annulation du retranchement', error);
      alert("Une erreur s'est produite pendant l'annulation.");
    }
  }

  foundationRequestDateLabel(request: FoundationWithdrawalRequest): string {
    return this.formatLongDateTime(
      request.requestedAt ? new Date(request.requestedAt) : null
    );
  }

  foundationRequestEmployeeLabel(_request: FoundationWithdrawalRequest): string {
    return this.getViewedEmployeeName();
  }

  foundationResolvedDateLabel(request: FoundationWithdrawalRequest): string {
    return request.resolvedAt
      ? this.formatLongDateTime(new Date(request.resolvedAt))
      : 'En attente';
  }

  foundationRequestTypeLabel(request: FoundationWithdrawalRequest): string {
    return request.mode === 'full' ? 'Retrait total' : 'Retrait partiel';
  }

  foundationRequestStatusBadgeClasses(
    request: FoundationWithdrawalRequest
  ): Record<string, boolean> {
    return {
      'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-100':
        request.status === 'pending',
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-100':
        request.status === 'approved',
      'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-100':
        request.status === 'rejected',
    };
  }

  foundationRequestStatusLabel(request: FoundationWithdrawalRequest): string {
    switch (request.status) {
      case 'approved':
        return 'Approuvée';
      case 'rejected':
        return 'Rejetée';
      default:
        return 'En attente';
    }
  }

  foundationInvoiceReference(request: FoundationWithdrawalRequest): string {
    return (
      request.invoiceReference ||
      `FG-CF-${new Date(request.resolvedAt || request.requestedAt)
        .getTime()
        .toString()
        .slice(-8)}`
    );
  }

  foundationInvoiceUrl(request: FoundationWithdrawalRequest): string {
    return request.invoiceUrl || '';
  }

  hasFoundationReceipt(request: FoundationWithdrawalRequest): boolean {
    return !!request.receiptUrl;
  }

  private async deleteStorageUrlIfPossible(url?: string): Promise<void> {
    if (!url) return;

    try {
      const rawStorage = (this.storage as any)?.storage;
      if (!rawStorage?.refFromURL) {
        return;
      }
      await rawStorage.refFromURL(url).delete();
    } catch (error) {
      console.warn('Suppression du fichier ignorée', url, error);
    }
  }

  private async uploadFoundationInvoice(
    request: FoundationWithdrawalRequest
  ): Promise<string> {
    const invoiceBlob = await this.compute.generateFoundationWithdrawalInvoice(
      this.employee,
      request
    );
    const path = `invoice/foundation-${this.employee.firstName}-${this.employee.lastName}-${request.id}.pdf`;
    const uploadTask = await this.storage.upload(path, invoiceBlob);
    return uploadTask.ref.getDownloadURL();
  }

  async submitFoundationRequest(): Promise<void> {
    if (!this.foundationRequestMode) {
      return;
    }

    if (this.foundationRequestSubmitting) {
      return;
    }

    this.foundationRequestSubmitting = true;

    if (this.foundationRequestMode === 'partial') {
      if (!this.foundationCanRequestWithdrawal) {
        this.foundationRequestSubmitting = false;
        return;
      }

      const requestedAmount = this.foundationRequestedAmountValue;
      if (requestedAmount <= 0) {
        this.foundationRequestSubmitting = false;
        alert('Entrez un montant valide pour la demande de retrait.');
        return;
      }

      if (requestedAmount > this.foundationWithdrawableUsd) {
        this.foundationRequestSubmitting = false;
        alert(
          `Le montant demandé ne peut pas dépasser $${this.foundationWithdrawableUsd.toFixed(
            0
          )}.`
        );
        return;
      }

      try {
        const nextRequests = [
          {
            id: this.createFoundationRequestId(),
            mode: 'partial',
            status: 'pending',
            amount: requestedAmount,
            requestedAt: Date.now(),
            requestedByUid: this.auth.currentUser?.uid || null,
            requestedByName: this.getViewedEmployeeName(),
          } as FoundationWithdrawalRequest,
          ...this.foundationRequests,
        ];

        await this.persistFoundationRequests(nextRequests);
        this.closeFoundationRequestModal();
        alert(
          `Demande de retrait enregistrée pour $${requestedAmount.toFixed(
            0
          )}. Elle apparaît maintenant en attente de validation.`
        );
      } catch (error) {
        this.foundationRequestSubmitting = false;
        console.error('Erreur lors de la sauvegarde de la demande Fondation', error);
        alert("Impossible d'enregistrer cette demande pour le moment.");
      }
      return;
    }

    if (!this.foundationCanRequestFullWithdrawal) {
      this.foundationRequestSubmitting = false;
      return;
    }

    if (!this.foundationLeavingReason.trim()) {
      this.foundationRequestSubmitting = false;
      alert('Ajoutez la raison du départ avant de retirer tout le solde.');
      return;
    }

    try {
      const nextRequests = [
        {
          id: this.createFoundationRequestId(),
          mode: 'full',
          status: 'pending',
          amount: this.foundationTotalUsd,
          requestedAt: Date.now(),
          requestedByUid: this.auth.currentUser?.uid || null,
          requestedByName: this.getViewedEmployeeName(),
          leavingReason: this.foundationLeavingReason.trim(),
        } as FoundationWithdrawalRequest,
        ...this.foundationRequests,
      ];

      await this.persistFoundationRequests(nextRequests);
      this.closeFoundationRequestModal();
      alert(
        `Demande de retrait total enregistrée pour $${this.foundationTotalUsd.toFixed(
          0
        )}. Elle apparaît maintenant en attente de validation.`
      );
    } catch (error) {
      this.foundationRequestSubmitting = false;
      console.error('Erreur lors de la sauvegarde du retrait total Fondation', error);
      alert("Impossible d'enregistrer cette demande pour le moment.");
    }
  }

  async approveFoundationRequest(request: FoundationWithdrawalRequest): Promise<void> {
    if (!this.isAdminUi || request.status !== 'pending') {
      return;
    }

    const confirmed = confirm(
      `Approuver cette demande Compte Fondation de $${Number(
        request.amount || 0
      ).toFixed(0)} ?`
    );
    if (!confirmed) {
      return;
    }

    try {
      const now = Date.now();
      const balanceBeforeApproval = this.foundationTotalUsd;
      const approvedAmount = Number(request.amount || 0);
      const approvedRequest: FoundationWithdrawalRequest = {
        ...request,
        status: 'approved',
        resolvedAt: now,
        resolvedByUid: this.auth.currentUser?.uid || null,
        resolvedByName: this.getCurrentActorName(),
        balanceBeforeApproval,
        balanceAfterApproval: Math.max(0, balanceBeforeApproval - approvedAmount),
        invoiceReference: this.foundationInvoiceReference({
          ...request,
          resolvedAt: now,
        }),
      };
      const invoiceUrl = await this.uploadFoundationInvoice(approvedRequest);
      const nextRequests: FoundationWithdrawalRequest[] = this.foundationRequests.map(
        (entry) =>
          entry.id === request.id
            ? {
                ...approvedRequest,
                invoiceUrl,
              }
            : entry
      );

      await this.persistFoundationRequests(nextRequests);
      alert('Demande Compte Fondation approuvée avec succès.');
    } catch (error) {
      console.error("Erreur lors de l'approbation de la demande Fondation", error);
      alert("Impossible d'approuver cette demande pour le moment.");
    }
  }

  async rejectFoundationRequest(request: FoundationWithdrawalRequest): Promise<void> {
    if (!this.isAdminUi || request.status !== 'pending') {
      return;
    }

    const confirmed = confirm(
      `Rejeter cette demande Compte Fondation de $${Number(
        request.amount || 0
      ).toFixed(0)} ?`
    );
    if (!confirmed) {
      return;
    }

    try {
      const now = Date.now();
      const nextRequests: FoundationWithdrawalRequest[] = this.foundationRequests.map(
        (entry) =>
          entry.id === request.id
            ? {
                ...entry,
                status: 'rejected',
                resolvedAt: now,
                resolvedByUid: this.auth.currentUser?.uid || null,
                resolvedByName: this.getCurrentActorName(),
              }
            : entry
      );

      await this.persistFoundationRequests(nextRequests);
      alert('Demande Compte Fondation rejetée.');
    } catch (error) {
      console.error('Erreur lors du rejet de la demande Fondation', error);
      alert("Impossible de rejeter cette demande pour le moment.");
    }
  }

  async retractFoundationApprovedRequest(
    request: FoundationWithdrawalRequest
  ): Promise<void> {
    if (!this.isAdminUi || request.status !== 'approved') {
      return;
    }

    const confirmed = confirm(
      `Retirer cette validation Compte Fondation de $${Number(
        request.amount || 0
      ).toFixed(0)} ? Le montant sera remis sur le compte.`
    );
    if (!confirmed) {
      return;
    }

    try {
      const nextRequests = this.foundationRequests.filter(
        (entry) => entry.id !== request.id
      );
      await this.persistFoundationRequests(nextRequests);

      await Promise.allSettled([
        this.deleteStorageUrlIfPossible(request.invoiceUrl),
        this.deleteStorageUrlIfPossible(request.receiptUrl),
      ]);

      alert(
        'Validation Compte Fondation retirée. Le montant est à nouveau remis sur le compte.'
      );
    } catch (error) {
      console.error(
        'Erreur lors du retrait de la validation Fondation',
        error
      );
      alert("Impossible de retirer cette validation pour le moment.");
    }
  }

  public graphPerformance: PerformanceGraph =
    this.createEmptyPerformanceGraph();
  /* ─── Fetch on init ─────────────────────────────── */
  private getAuditScope():
    | { ownerUid: string; employeeUid: string; collectionPath: string }
    | null {
    const ownerUid = this.auth.currentUser?.uid;
    const employeeUid = this.employee?.uid;

    if (!ownerUid || !employeeUid) {
      console.error('[AuditReceipt] Missing required uid(s)', {
        ownerUid,
        employeeUid,
        routeId: this.id,
      });
      return null;
    }

    return {
      ownerUid,
      employeeUid,
      collectionPath: `users/${ownerUid}/employees/${employeeUid}/auditReceipts`,
    };
  }

  private getAuditStoragePath(docId: string): string | null {
    const scope = this.getAuditScope();
    if (!scope) return null;
    return `users/${scope.ownerUid}/employees/${scope.employeeUid}/auditReceipts/${docId}`;
  }

  private formatFirebaseError(err: any): { code: string; message: string } {
    return {
      code: err?.code ?? 'unknown',
      message: err?.message ?? 'No error message provided',
    };
  }

  private mergeAuditReceipts() {
    const dedup = new Map<string, AuditReceipt>();
    [...this.auditReceiptsScoped, ...this.auditReceiptsLegacy]
      .sort((a, b) => b.ts - a.ts)
      .forEach((r) => {
        const key = `${r.url}|${r.ts}|${Number(r.amount ?? 0)}|${(r.reason || '').trim()}`;
        if (!dedup.has(key)) {
          dedup.set(key, r);
        }
      });
    this.auditReceipts = Array.from(dedup.values()).sort((a, b) => b.ts - a.ts);
  }

  private loadAuditReceipts() {
    const scope = this.getAuditScope();
    if (!scope) {
      this.auditScopedSub?.unsubscribe();
      this.auditLegacySub?.unsubscribe();
      this.auditReceipts = [];
      this.auditReceiptsScoped = [];
      this.auditReceiptsLegacy = [];
      return;
    }

    // Always load 50 for admin (they can expand to see all), 2 for non-admin
    const limit = this.auth.isAdmin ? 50 : 2;
    const legacyCollectionPath = `users/${scope.employeeUid}/auditReceipts`;

    this.auditScopedSub?.unsubscribe();
    this.auditLegacySub?.unsubscribe();

    this.auditScopedSub = this.afs
      .collection(scope.collectionPath, (ref) =>
        ref.orderBy('ts', 'desc').limit(limit)
      )
      .snapshotChanges()
      .subscribe({
        next: (snaps) => {
          this.auditReceiptsScoped = snaps.map((s) => {
            const d = s.payload.doc.data() as any;
            const docId = s.payload.doc.id;
            return {
              docId,
              url: d.url,
              ts: d.ts,
              frenchDate: this.time.formatEpochLongFr(d.ts),
              amount: d.amount ?? 0,
              reason: (d.reason || '').toString(),
              docPath: `${scope.collectionPath}/${docId}`,
              storagePath: `users/${scope.ownerUid}/employees/${scope.employeeUid}/auditReceipts/${docId}`,
              source: 'scoped' as const,
            };
          });
          this.mergeAuditReceipts();
        },
        error: (err) => {
          this.auditReceiptsScoped = [];
          this.mergeAuditReceipts();
          const fb = this.formatFirebaseError(err);
          console.error('[AuditReceipt] Load failed', {
            stage: 'firestore.query',
            collectionPath: scope.collectionPath,
            ...fb,
            err,
          });
        },
      });

    this.auditLegacySub = this.afs
      .collection(legacyCollectionPath, (ref) =>
        ref.orderBy('ts', 'desc').limit(limit)
      )
      .snapshotChanges()
      .subscribe({
        next: (snaps) => {
          this.auditReceiptsLegacy = snaps.map((s) => {
            const d = s.payload.doc.data() as any;
            const docId = s.payload.doc.id;
            return {
              docId,
              url: d.url,
              ts: d.ts,
              frenchDate: this.time.formatEpochLongFr(d.ts),
              amount: d.amount ?? 0,
              reason: (d.reason || '').toString(),
              docPath: `${legacyCollectionPath}/${docId}`,
              storagePath: `auditReceipts/${scope.employeeUid}/${docId}`,
              source: 'legacy' as const,
            };
          });
          this.mergeAuditReceipts();
        },
        error: (err) => {
          this.auditReceiptsLegacy = [];
          this.mergeAuditReceipts();
          const fb = this.formatFirebaseError(err);
          console.error('[AuditReceipt] Legacy load failed', {
            stage: 'firestore.query',
            collectionPath: legacyCollectionPath,
            ...fb,
            err,
          });
        },
      });
  }
  private loadIndividualReviews(targetUid?: string | null): void {
    this.individualReviewsSub?.unsubscribe();
    this.individualReviewsSub = undefined;
    this.individualReviews = [];
    this.individualReviewDocId = null;

    if (!targetUid) {
      this.individualReviewsLoading = false;
      return;
    }

    this.individualReviewsLoading = true;
    this.individualReviewsSub = this.auth
      .getReviewsForTarget(targetUid)
      .subscribe({
        next: (result) => {
          const reviewDocId = result?.reviewDocId ?? null;
          const reviews = result?.reviews ?? [];
          this.individualReviewDocId = reviewDocId;

          const scoped = reviews.filter(
            (review) => review && review.scope === 'individual'
          );

          const processed = scoped.map((review) => {
            const normalized: Comment = { ...review };
            normalized.starsNumber = Number(review.stars ?? 0);
            normalized.timeFormatted = review.time
              ? this.time.convertDateToDesiredFormat(review.time)
              : '';
            (normalized as any).__editing = false;
            (normalized as any).__draftComment = normalized.comment ?? '';
            (normalized as any).__draftPerformance =
              normalized.performance ?? 0;
            (normalized as any).__saving = false;
            return normalized;
          });

          processed.sort((a, b) => {
            const parse = (value?: string) => {
              if (!value) return 0;
              const parts = value.split('-').map(Number);
              if (parts.length < 6) return 0;
              const [month, day, year, hour, minute, second] = parts;
              return new Date(
                year,
                (month || 1) - 1,
                day || 1,
                hour || 0,
                minute || 0,
                second || 0
              ).getTime();
            };
            return parse(b.time) - parse(a.time);
          });

          this.individualReviews = processed;
          this.individualReviewsLoading = false;
        },
        error: (err) => {
          console.error('Failed to load individual reviews:', err);
          this.individualReviews = [];
          this.individualReviewDocId = null;
          this.individualReviewsLoading = false;
        },
      });
  }
  public graphMonthPerformance = {
    data: [
      {
        domain: { x: [0, 1], y: [0, 1] },
        value: 270,
        title: { text: 'Speed' },
        type: 'indicator',
        mode: 'gauge+number',
        gauge: {
          axis: { range: [0, 100], tickcolor: 'blue' }, // Color of the ticks (optional)
          bar: { color: 'blue' }, // Single color for the gauge bar (needle)
        },
      },
    ],
    layout: {
      margin: { t: 0, b: 0, l: 0, r: 0 }, // Adjust margins
      responsive: true, // Make the chart responsive
    },
  };

  private getVacationTotalDays(): number {
    const total = Number(this.employee.vacationTotalDays);
    if (Number.isNaN(total)) {
      return this.DEFAULT_VACATION_DAYS;
    }
    return Math.max(0, total);
  }

  /** Met à jour this.vacation (= jours restants) */
  findNumberOfVacationDaysLeft() {
    const acceptedDays =
      Number(this.employee.vacationAcceptedNumberOfDays) || 0;
    this.vacation = Math.max(0, this.getVacationTotalDays() - acceptedDays);
  }

  get perfColor(): string {
    return this.compute.getGradientColor(this.currentPerformanceVisualPercent);
  }

  get perfBg(): string {
    // light tint for the chip background
    return this.perfColor.replace('rgb(', 'rgba(').replace(')', ',0.12)');
  }

  get performancePercentageMonthWidth(): number {
    return this.clampPerformancePercent(this.performancePercentageMonth);
  }

  get currentPerformancePercent(): number | null {
    if (this.usesVerifierSitePerformance) {
      return this.verifierPerformanceSummary.percent;
    }
    const raw = String(this.performancePercentageMonth ?? '').trim();
    const legacyValue = raw ? Number(raw) : NaN;
    const legacyPercent = Number.isFinite(legacyValue) ? legacyValue : null;
    if (this.isAmountPerformanceMode) {
      const amountPercent = this.amountPerformanceSummary?.percent;
      if (amountPercent !== null && amountPercent !== undefined) {
        return amountPercent;
      }
      return null;
    }
    return legacyPercent;
  }

  get currentPerformanceVisualPercent(): number {
    if (this.usesVerifierSitePerformance) {
      return this.clampPerformancePercent(this.currentPerformancePercent);
    }
    if (this.isAmountPerformanceMode) {
      const amountPercent = this.amountPerformanceSummary?.percent;
      if (amountPercent !== null && amountPercent !== undefined) {
        return this.amountPerformanceSummary?.visualPercent ?? 0;
      }
      return 0;
    }
    return this.performancePercentageMonthWidth;
  }

  get currentPerformanceDisplayPercent(): number | null {
    if (this.usesVerifierSitePerformance) {
      const percent = this.currentPerformancePercent;
      return percent === null ? null : Math.round(percent);
    }
    return performancePercentForDisplay(this.currentPerformancePercent);
  }

  get usesVerifierSitePerformance(): boolean {
    return this.normalizeInvestigationRoleName(this.employee?.role) === 'verificateur';
  }

  get verifierPerformanceSummary() {
    return summarizeVerifierPerformance(this.investigationMonthlyPerformanceWeeks);
  }

  get performanceLabel(): string {
    return this.usesVerifierSitePerformance ? 'Performance des sites affectés'
      : this.isAmountPerformanceMode ? 'Performance actuelle' : 'Performance habituelle';
  }

  get hasCollectionWithoutTarget(): boolean {
    return this.isAmountPerformanceMode && hasCollectionWithoutTarget(this.amountPerformanceSummary);
  }

  get todayAmountPerformance(): AmountPerformanceSummary | null {
    if (!this.isAmountPerformanceMode || this.amountPerformanceLoading || !this.amountPerformanceSummary) return null;
    const today = pointBusinessDay();
    const [month, , year] = today.split('-').map(Number);
    const collected = this.usesSiteAmountPerformanceScope()
      ? sumAmountMapThroughDate(Object.fromEntries(Object.entries(this.amountPerformanceCollections())
          .filter(([key]) => key.split('-').slice(0, 3).join('-') === today)
          .map(([key, value]) => [key, String(value)])), month, year, amountPerformanceBusinessDate(new Date(), true))
      : undefined;
    return buildAmountPerformanceSummary({ records: this.amountPerformanceRecords.filter((record) => record.dayKey === today),
      month, year, asOf: amountPerformanceBusinessDate(new Date(), true), collectedOverrideFc: collected });
  }

  get todayPerformancePercent(): number | null {
    if (this.usesVerifierSitePerformance) {
      return this.verifierTodayPerformancePercent;
    }
    if (this.isAmountPerformanceMode) return this.todayAmountPerformance?.percent ?? null;
    const raw = String(this.employee?.performancePercantage ?? '').trim();
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
  }

  get collectionsMonthPercent(): number | null {
    return buildAmountPerformanceSummary({ records: this.currentEmployeeAmountRecords(), month: this.givenMonth,
      year: this.givenYear, asOf: amountPerformanceBusinessDate(new Date(), true) }).percent;
  }

  private applyPerformanceMode(publishedMode: PerformanceMetricMode, previewMode: PerformanceMetricMode | null): void {
    const previouslyUsingAmount = this.isAmountPerformanceMode;
    this.publishedEmployeePerformanceMode = publishedMode;
    this.performanceMetricMode = previewMode ?? publishedMode;
    const nowUsingAmount = this.isAmountPerformanceMode;

    if (nowUsingAmount && !previouslyUsingAmount && this.employee?.uid) {
      if (!this.selectedAmountMonthRecordsReady()) {
        this.amountPerformanceLoading = true;
        return;
      }
      void Promise.all([
        this.loadAmountPerformancePreview(),
        this.loadHistoricalAmountPerformance(),
      ]).then(() =>
        this.updatePerformanceGraphics(
          this.rangeValueFromPerformanceKey(this.performanceActiveRange)
        )
      );
      return;
    }

    if (!nowUsingAmount) {
      this.stopLiveAmountPerformance();
      this.amountPerformanceLoading = false;
    }

    this.updatePerformanceGraphics(
      this.rangeValueFromPerformanceKey(this.performanceActiveRange)
    );
  }

  get isAmountPerformanceMode(): boolean {
    const effectiveMode = this.isAdminUi
      ? this.performanceMetricMode
      : this.publishedEmployeePerformanceMode;
    // Verifiers track assigned sites separately; their own payment records are not their workload.
    return effectiveMode === 'amount' && !this.usesVerifierSitePerformance;
  }

  get amountPerformanceScopeLabel(): string {
    return this.usesSiteAmountPerformanceScope()
      ? 'Total du site'
      : `${this.employee?.firstName || 'Employé'} ${
          this.employee?.lastName || ''
        }`.trim();
  }

  private isActiveAmountPerformanceEmployee(employee: Employee): boolean {
    const status = String(employee?.status || '').trim().toLowerCase();
    // Missing legacy statuses are treated as active conservatively. This
    // prevents expanding an employee to site scope when coworker state is
    // unknown.
    return (
      !status ||
      status === 'travaille' ||
      status === 'transféré' ||
      status === 'transfere'
    );
  }

  private usesSiteAmountPerformanceScope(): boolean {
    if (
      String(this.employee?.role || '').trim().toLowerCase() === 'manager'
    ) {
      return true;
    }

    const employeeUid = this.employee?.uid || '';
    if (!employeeUid) return false;

    const activeEmployees = (this.employees || []).filter((employee) =>
      this.isActiveAmountPerformanceEmployee(employee)
    );
    return (
      activeEmployees.length === 1 && activeEmployees[0]?.uid === employeeUid
    );
  }

  get amountPerformanceStatusLabel(): string {
    const status = this.amountPerformanceSummary?.status;
    if (status === 'ready') return 'Données disponibles';
    if (status === 'partial') return 'Données à vérifier';
    return 'Attendu indisponible';
  }

  amountPerformanceUsd(amountFc: number): number {
    const usd = this.compute.convertCongoleseFrancToUsDollars(
      String(amountFc || 0)
    );
    return usd === '' ? 0 : usd;
  }

  async setPerformanceMetricMode(mode: PerformanceMetricMode): Promise<void> {
    if (!this.isAdminUi) return;

    this.performanceMetricMode = mode;
    if (this.isAmountPerformanceMode) {
      await Promise.all([
        this.loadAmountPerformancePreview(),
        this.loadHistoricalAmountPerformance(),
      ]);
    } else {
      this.stopLiveAmountPerformance();
    }
    this.updatePerformanceGraphics(
      this.rangeValueFromPerformanceKey(this.performanceActiveRange)
    );
  }

  async retryAmountPerformancePreview(): Promise<void> {
    if (!this.isAdminUi || !this.isAmountPerformanceMode) return;
    this.amountPerformanceLoadedKey = '';
    this.historicalAmountPerformanceLoadedKey = '';
    await Promise.all([
      this.loadAmountPerformancePreview(),
      this.loadHistoricalAmountPerformance(),
    ]);
  }

  private amountPerformanceBusinessDate(): Date {
    return amountPerformanceBusinessDate();
  }

  private stopLiveAmountPerformance(): void {
    this.amountLiveSub?.unsubscribe();
    this.amountLiveSub = undefined;
    this.amountLiveKey = '';
  }

  private amountPerformanceCollections(): Record<string, string> {
    return this.allLocations.find((owner) => owner.uid === this.auth.currentUser?.uid)?.dailyReimbursement
      || this.auth.currentUser?.dailyReimbursement || {};
  }

  private watchLiveAmountPerformance(): void {
    const month = Number(this.givenMonth), year = Number(this.givenYear);
    const monthKey = this.mmKey(year, month);
    const key = `${this.auth.currentUser?.uid || ''}|${monthKey}`;
    if (this.amountLiveKey === key) return;
    this.stopLiveAmountPerformance();
    this.amountLiveKey = key;
    this.amountLiveSub = this.data.watchEmployeeMonthTotals(monthKey).subscribe({
      next: () => {
        const revision = ++this.amountLiveRevision;
        this.amountPerformanceLoadedKey = '';
        this.historicalAmountPerformanceLoadedKey = '';
        void this.loadDayTotalsForMonth(month, year).then(async () => {
          if (this.amountLiveKey !== key || this.amountLiveRevision !== revision || !this.isAmountPerformanceMode) return;
          this.generateCollectionsTable(month, year);
          await Promise.all([this.loadAmountPerformancePreview(), this.loadHistoricalAmountPerformance()]);
          this.updatePerformanceGraphics(this.rangeValueFromPerformanceKey(this.performanceActiveRange));
        }).catch((error) => {
          console.error('Live employee amount performance unavailable:', error);
          this.amountPerformanceError = 'Actualisation en direct indisponible. Réessayez.';
        });
      },
      error: (error) => {
        console.error('Live employee totals unavailable:', error);
        this.amountLiveKey = '';
        this.amountPerformanceError = 'Actualisation en direct indisponible. Réessayez.';
      },
    });
  }

  get amountPerformancePeriodLabel(): string {
    return amountPerformancePeriodLabel(this.amountPerformanceSummary);
  }

  private amountPerformanceCacheKey(): string {
    const ownerUid = this.auth.currentUser?.uid || '';
    const employeeUid = this.employee?.uid || '';
    const employeeSet =
      this.usesSiteAmountPerformanceScope()
        ? (this.employees || [])
            .map((employee) => employee.uid || '')
            .filter(Boolean)
            .sort()
            .join(',')
        : employeeUid;
    return [
      ownerUid,
      employeeUid,
      employeeSet,
      this.givenYear,
      this.givenMonth,
      pointBusinessDay(),
      this.amountLiveRevision,
      JSON.stringify(this.amountPerformanceCollections()),
    ].join('|');
  }

  private selectedAmountMonthRecordsReady(): boolean {
    return (
      this.monthlyDayTotalsLoadedKey ===
      this.mmKey(this.givenYear, this.givenMonth)
    );
  }

  private currentEmployeeAmountRecords(): AmountPerformanceDayRecord[] {
    return Object.values(this.monthlyDayTotals || {});
  }

  private loadAmountPerformancePreview(): Promise<void> {
    if (!this.isAmountPerformanceMode) return Promise.resolve();
    this.watchLiveAmountPerformance();
    const key = this.amountPerformanceCacheKey();
    if (this.amountPerformancePending?.key === key) return this.amountPerformancePending.work;
    const work = this.calculateAmountPerformancePreview().finally(() => {
      if (this.amountPerformancePending?.work === work) this.amountPerformancePending = undefined;
    });
    this.amountPerformancePending = { key, work };
    return work;
  }

  private async calculateAmountPerformancePreview(): Promise<void> {
    if (!this.isAmountPerformanceMode) return;

    const ownerUid = this.auth.currentUser?.uid;
    const employeeUid = this.employee?.uid;
    if (!ownerUid || !employeeUid) {
      this.amountPerformanceSummary = null;
      this.amountPerformanceError = 'Employé ou site introuvable.';
      return;
    }
    if (!this.selectedAmountMonthRecordsReady()) {
      this.amountPerformanceLoading = true;
      return;
    }

    const cacheKey = this.amountPerformanceCacheKey();
    if (
      cacheKey === this.amountPerformanceLoadedKey &&
      this.amountPerformanceSummary
    ) {
      return;
    }

    const requestId = ++this.amountPerformanceRequestId;
    const month = Number(this.givenMonth), year = Number(this.givenYear);
    this.amountPerformanceLoading = true;
    this.amountPerformanceError = '';

    try {
      const asOf = this.amountPerformanceBusinessDate();
      let records = this.currentEmployeeAmountRecords();
      let collectedOverrideFc: number | undefined;
      let reconciliationDifferenceFc = 0;

      if (this.usesSiteAmountPerformanceScope()) {
        const employeeIds = Array.from(
          new Set(
            (this.employees || [])
              .map((employee) => employee.uid)
              .filter((uid): uid is string => !!uid)
          )
        );

        const recordsByEmployee = await Promise.all(
          employeeIds.map((uid) =>
            uid === employeeUid
              ? Promise.resolve(this.currentEmployeeAmountRecords())
              : this.fetchEmployeeAmountRecordsForMonth(
                  ownerUid,
                  uid,
                  month,
                  year
                )
          )
        );
        records = recordsByEmployee.flat();

        const employeeTotals = buildAmountPerformanceSummary({
          records,
          month: month,
          year: year,
          asOf,
        });
        collectedOverrideFc = sumAmountMapThroughDate(
          this.amountPerformanceCollections(),
          month,
          year,
          asOf
        );
        reconciliationDifferenceFc = Math.abs(
          collectedOverrideFc - employeeTotals.collectedFc
        );
      }

      // Do not let an older employee/month request replace a newer selection.
      if (requestId !== this.amountPerformanceRequestId || cacheKey !== this.amountPerformanceCacheKey()) return;
      this.amountPerformanceRecords = records;
      this.amountPerformanceSummary = buildAmountPerformanceSummary({
        records,
        month: month,
        year: year,
        asOf,
        collectedOverrideFc,
        reconciliationDifferenceFc,
      });
      this.amountPerformanceLoadedKey = cacheKey;
    } catch (error) {
      if (requestId !== this.amountPerformanceRequestId || cacheKey !== this.amountPerformanceCacheKey()) return;
      console.error('Failed to load amount performance:', error);
      this.amountPerformanceSummary = null;
      this.amountPerformanceError =
        'Impossible de calculer la performance actuelle.';
    } finally {
      if (requestId === this.amountPerformanceRequestId) this.amountPerformanceLoading = false;
    }
  }

  private historicalAmountScopeEmployees(): Employee[] {
    const candidates =
      this.usesSiteAmountPerformanceScope()
        ? this.employees || []
        : this.employee?.uid
        ? [this.employee]
        : [];
    const unique = new Map<string, Employee>();
    for (const employee of candidates) {
      if (employee?.uid) unique.set(employee.uid, employee);
    }
    return Array.from(unique.values());
  }

  private historicalAmountPerformanceCacheKey(): string {
    const ownerUid = this.auth.currentUser?.uid || '';
    const employeeKey = this.historicalAmountScopeEmployees()
      .map((employee) => employee.uid || '')
      .filter(Boolean)
      .sort()
      .join(',');
    return [ownerUid, this.employee?.uid || '', employeeKey, this.performanceActiveRange, pointBusinessDay(), this.amountLiveRevision,
      JSON.stringify(this.amountPerformanceCollections())].join('|');
  }

  private async fetchEmployeeAmountHistory(ownerUid: string, employeeUid: string): Promise<AmountPerformanceDayRecord[]> {
    const range = this.rangeValueFromPerformanceKey(this.performanceActiveRange);
    if (range > 0) {
      const through = this.amountPerformanceBusinessDate();
      const records = await Promise.all(Array.from({ length: range }, (_, index) => {
        const month = new Date(through.getFullYear(), through.getMonth() - index, 1);
        return this.fetchEmployeeAmountRecordsForMonth(ownerUid, employeeUid, month.getMonth() + 1, month.getFullYear());
      }));
      return records.flat();
    }
    const snapshot = await firstValueFrom(this.afs.collection(
      `users/${ownerUid}/employees/${employeeUid}/dayTotals`
    ).get());
    const records: AmountPerformanceDayRecord[] = [];
    snapshot.forEach((doc) => {
      const data: any = doc.data() || {};
      records.push({ dayKey: doc.id, employeeUid, expected: Number(data.expected ?? 0),
        total: Number(data.total ?? data.collected ?? data.paid ?? 0),
        expectedPresent: Object.prototype.hasOwnProperty.call(data, 'expected'),
        totalPresent: ['total', 'collected', 'paid'].some((key) => Object.prototype.hasOwnProperty.call(data, key)) });
    });
    return records;
  }

  private historicalAmountMonth(
    records: AmountPerformanceDayRecord[],
    month: number,
    year: number,
    asOf: Date
  ): HistoricalAmountPerformanceMonth {
    let collectedOverrideFc: number | undefined;
    let reconciliationDifferenceFc = 0;
    if (this.usesSiteAmountPerformanceScope()) {
      const employeeTotals = buildAmountPerformanceSummary({
        records,
        month,
        year,
        asOf,
      });
      collectedOverrideFc = sumAmountMapThroughDate(
        this.amountPerformanceCollections(),
        month,
        year,
        asOf
      );
      reconciliationDifferenceFc = Math.abs(
        collectedOverrideFc - employeeTotals.collectedFc
      );
    }

    const summary = buildAmountPerformanceSummary({
      records,
      month,
      year,
      asOf,
      collectedOverrideFc,
      reconciliationDifferenceFc,
    });
    // The expected-value job only writes a dayTotals document when an
    // employee actually has an expected payment that day. An absent calendar
    // day therefore represents an expected value of zero, not missing data.
    // Months without an expected denominator have no comparable amount result.
    const eligible =
      summary.expectedDayCount > 0 && summary.percent !== null;

    return {
      summary,
      eligible,
    };
  }

  private async loadHistoricalAmountPerformance(): Promise<void> {
    if (!this.isAmountPerformanceMode) return;
    const ownerUid = this.auth.currentUser?.uid;
    const scopeEmployees = this.historicalAmountScopeEmployees();
    if (!ownerUid || !scopeEmployees.length) {
      this.historicalAmountPerformanceByMonth = {};
      this.historicalAmountPerformanceError =
        'Historique des montants indisponible.';
      return;
    }

    const cacheKey = this.historicalAmountPerformanceCacheKey();
    if (cacheKey === this.historicalAmountPerformanceLoadedKey) return;

    const requestId = ++this.historicalAmountPerformanceRequestId;
    this.historicalAmountPerformanceLoading = true;
    this.historicalAmountPerformanceError = '';

    try {
      const records = (
        await Promise.all(
          scopeEmployees.map((employee) =>
            this.fetchEmployeeAmountHistory(ownerUid, employee.uid!)
          )
        )
      ).flat();
      const monthKeys = new Set<string>();
      for (const record of records) {
        const date = parseAmountPerformanceDayKey(record.dayKey);
        if (date) {
          monthKeys.add(`${date.getMonth() + 1}-${date.getFullYear()}`);
        }
      }

      const asOf = this.amountPerformanceBusinessDate();
      const months: Record<string, HistoricalAmountPerformanceMonth> = {};
      for (const key of monthKeys) {
        const [month, year] = key.split('-').map(Number);
        months[key] = this.historicalAmountMonth(
          records,
          month,
          year,
          asOf
        );
      }

      if (
        requestId !== this.historicalAmountPerformanceRequestId ||
        cacheKey !== this.historicalAmountPerformanceCacheKey()
      ) {
        return;
      }
      this.historicalAmountPerformanceByMonth = months;
      this.historicalAmountPerformanceLoadedKey = cacheKey;
      this.updatePerformanceGraphics(
        this.rangeValueFromPerformanceKey(this.performanceActiveRange)
      );
    } catch (error) {
      if (requestId !== this.historicalAmountPerformanceRequestId) return;
      console.error('Failed to load historical amount performance:', error);
      this.historicalAmountPerformanceByMonth = {};
      this.historicalAmountPerformanceError =
        "Impossible de charger l'historique des montants.";
    } finally {
      if (requestId === this.historicalAmountPerformanceRequestId) {
        this.historicalAmountPerformanceLoading = false;
      }
    }
  }

  private resetHistoricalAmountPerformance(): void {
    this.historicalAmountPerformanceRequestId += 1;
    this.historicalAmountPerformanceLoading = false;
    this.historicalAmountPerformanceError = '';
    this.historicalAmountPerformanceLoadedKey = '';
    this.historicalAmountPerformanceByMonth = {};
  }

  private setPerformancePercentageMonth(
    value: string | number | null | undefined
  ): void {
    const numericValue = Number(value);
    this.performancePercentageMonth = Number.isFinite(numericValue)
      ? String(Math.round(numericValue))
      : '0';
  }

  private clampPerformancePercent(value: string | number | null | undefined): number {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
      return 0;
    }

    return Math.max(0, Math.min(100, numericValue));
  }

  get individualReviewsForDisplay(): Comment[] {
    return this.auth.isAdmin
      ? this.individualReviews
      : this.individualReviews.filter((review) => review.visible);
  }

  getIndividualMetricLabel(key: string): string {
    return (
      this.individualMetricDefinitions.find((def) => def.key === key)?.label ||
      key
    );
  }

  getIndividualMetricDefinition(key: string) {
    return this.individualMetricDefinitions.find((def) => def.key === key);
  }

  private sanitizeReviewForPersistence(review: Comment): Comment {
    const {
      timeFormatted,
      starsNumber,
      __editingPerf,
      __perfDraft,
      __editingComment,
      __commentDraft,
      __editing,
      __draftComment,
      __draftPerformance,
      __saving,
      ...rest
    } = review as any;
    return { ...(rest as Comment) };
  }

  onToggleIndividualReviewVisibility(review: Comment, visible: boolean): void {
    if (
      !this.auth.isAdmin ||
      !this.individualReviewDocId ||
      !this.employee?.uid
    ) {
      return;
    }

    const previous = review.visible ?? false;
    review.visible = visible;
    const payload = this.sanitizeReviewForPersistence(review);

    this.auth
      .updateReviewVisibility(
        this.individualReviewDocId,
        payload,
        this.employee.uid
      )
      .catch((error) => {
        console.error('Failed to update review visibility:', error);
        review.visible = previous;
        alert(
          'Impossible de mettre à jour la visibilité du commentaire. Veuillez réessayer.'
        );
      });
  }

  onDeleteIndividualReview(review: Comment): void {
    if (
      !this.auth.isAdmin ||
      !this.individualReviewDocId ||
      !this.employee?.uid
    ) {
      return;
    }
    if (!confirm('Supprimer définitivement ce commentaire ?')) {
      return;
    }

    const payload = this.sanitizeReviewForPersistence(review);
    this.auth
      .deleteReview(this.individualReviewDocId, payload, this.employee.uid)
      .catch((error) => {
        console.error('Failed to delete review:', error);
        alert(
          'Impossible de supprimer ce commentaire. Veuillez réessayer dans un instant.'
        );
      });
  }

  onStartEditIndividualReview(review: any): void {
    if (!this.auth.isAdmin) {
      return;
    }
    review.__editing = true;
    review.__draftComment = review.comment ?? '';
    review.__draftPerformance = review.performance ?? 0;
  }

  onCancelEditIndividualReview(review: any): void {
    review.__editing = false;
    review.__draftComment = review.comment ?? '';
    review.__draftPerformance = review.performance ?? 0;
  }

  onSaveIndividualReview(review: any): void {
    if (
      !this.auth.isAdmin ||
      !this.individualReviewDocId ||
      !this.employee?.uid
    ) {
      return;
    }

    const sanitizedDraftComment = (review.__draftComment || '').trim();
    const draftPerformance = Number(review.__draftPerformance ?? 0);

    const previousComment = review.comment ?? '';
    const previousPerformance = review.performance ?? 0;

    review.comment = sanitizedDraftComment;
    review.performance = isNaN(draftPerformance) ? 0 : draftPerformance;
    review.__saving = true;

    const cleaned = this.individualReviews.map((rev) =>
      this.sanitizeReviewForPersistence(rev)
    );

    this.auth
      .updateReview(this.individualReviewDocId, cleaned, this.employee.uid)
      .then(() => {
        review.__editing = false;
        review.__saving = false;
      })
      .catch((error) => {
        console.error('Failed to update review:', error);
        review.comment = previousComment;
        review.performance = previousPerformance;
        review.__saving = false;
        alert(
          "Impossible d'enregistrer les modifications. Veuillez réessayer."
        );
      });
  }

  toggle(property: 'showRequestVacation' | 'isLoading') {
    this[property] = !this[property];
  }
  toggleBonus() {
    this.displayBonus = !this.displayBonus;
  }

  get employeeBonusSummary(): EmployeeBonusSummary {
    return buildEmployeeBonusSummary({
      employee: this.employee,
      month: this.lastMonth,
      year: this.lastMonthYear,
      net: this.totalBonusAmount,
      performance: this.bonusAmount,
      percentage: this.bonusPercentage,
      team: this.bestTeamBonusAmount,
      employeeAward: this.bestEmployeeBonusAmount,
      manager: this.bestManagerBonusAmount,
      note: this.bonusSignNote,
    });
  }

  togglePayment() {
    const opening = !this.displayPayment;
    this.displayPayment = !this.displayPayment;
    if (opening) {
      this.onPaymentPeriodChange();
    }
  }

  get employeePaymentSummary(): EmployeePaymentSummary {
    return buildEmployeePaymentSummary({
      employee: this.employee,
      month: this.paymentMonth,
      year: this.paymentYear,
      yearsAtCompany: Number(this.yearsAtCompany),
      net: this.totalPayments,
      base: this.paymentAmount,
      experience: this.paymentIncreaseYears,
      bankFee: this.paymentBankFee,
      manualAddition: this.paymentManualAddition,
      objectiveBonus: this.paymentObjectiveWeekBonusTotal,
      absent: this.paymentAbsent,
      nothing: this.paymentNothing,
      late: this.paymentLate,
      objectiveDeduction: this.paymentObjectiveWeekDeductionTotal,
      manualWithdrawal: this.paymentManualWithdrawal,
      weeks: this.paymentObjectiveWeekDeductions,
      bonusWeeks: this.paymentObjectiveWeekBonuses,
      additionReason: this.paymentManualAdditionReason,
      withdrawalReason: this.paymentManualWithdrawalReason,
      note: this.paymentSignNote,
      deductionRule: this.compute.weeklyObjectiveDeductionRule,
    });
  }
  toggleCode() {
    this.displayCode = !this.displayCode;
    if (!this.displayCode) {
      this.pendingCodeAction = null;
    }
  }
  openCodeModalFor(action: 'bonus' | 'payment') {
    this.pendingCodeAction = action;
    if (!this.displayCode) {
      this.displayCode = true;
    }
  }
  toggleSetCode() {
    this.displaySetCode = !this.displaySetCode;
  }
  private buildEmployeeName(target: Employee = this.employee): string {
    return [
      target?.firstName ?? '',
      target?.middleName ?? '',
      target?.lastName ?? '',
    ]
      .map((p) => p.toString().trim())
      .filter((p) => p)
      .join(' ')
      .trim();
  }

  private theftRules(): string[] {
    return [
      "Cas de Vol — Demander plus d'argent que ce qui est requis au client : Exemple : faire payer des frais d’adhésion ou d’épargne supérieurs aux montants officiels.",
      'Cas de Vol — Donner moins d’argent au client que ce qui est déclaré : Le montant donné au client doit toujours correspondre à ce qui est inscrit dans le système.',
      "Cas de Vol — Recevoir l'argent d'un client marqué quitter sans le déclarer : Même si le client a été marqué quitter parce qu’il ne payait plus depuis longtemps, s’il revient et paie après des mois ou des années, tout l’argent reçu doit être déclaré dans le système le jour même.",
      "Cas de Vol — Garder l'argent du client plus d'une journée : Aucun prétexte (oubli, système, budget à venir) ne justifie de garder l'argent du client. Il doit être entré dans le système le jour même.",
      'Cas de Vol — Créer de faux clients avec de fausses identités : Numéros de téléphone ou photos inventés = vol. Tolérance zéro.',
      "Cas de Vol — Prêter de l'argent à un membre de la famille ou un ami : Tout prêt doit respecter les règles sans conflit d’intérêt personnel.",
      'Cas de Vol — Prétendre être présent sur le lieu de travail alors que vous êtes absent : Se faire passer pour actif alors qu’on est en déplacement ou ailleurs est considéré comme une tentative de fraude.',
      '🚨 Toute violation de ces règles est considérée comme un vol et peut entraîner des sanctions disciplinaires, des poursuites judiciaires et une peine de prison.',
    ];
  }

  setEmployeeBonusAmounts() {
    this.bonusPercentage = this.employee.bonusPercentage
      ? parseFloat(this.employee.bonusPercentage)
      : 0;
    this.bonusAmount = this.employee.bonusAmount
      ? parseFloat(this.employee.bonusAmount)
      : 0;
    this.bonusSignNote = this.employee.bonusSignNote
      ? this.employee.bonusSignNote
      : '';
    this.bestTeamBonusAmount = this.employee.bestTeamBonusAmount
      ? parseFloat(this.employee.bestTeamBonusAmount)
      : 0;
    this.bestEmployeeBonusAmount = this.employee.bestEmployeeBonusAmount
      ? parseFloat(this.employee.bestEmployeeBonusAmount)
      : 0;
    this.bestManagerBonusAmount = this.employee.bestManagerBonusAmount
      ? parseFloat(this.employee.bestManagerBonusAmount)
      : 0;
    this.thisMonthPaymentAmount = this.employee.thisMonthPaymentAmount
      ? parseFloat(this.employee.thisMonthPaymentAmount)
      : 0;
    this.checkVisible = this.employee.checkVisible
      ? this.employee.checkVisible
      : 'false';
    this.paymentCheckVisible = this.employee.paymentCheckVisible
      ? this.employee.paymentCheckVisible
      : 'false';
    this.paymentCode = this.employee.paymentCode
      ? this.employee.paymentCode
      : '';
    this.loadPaymentFields(employeeForPayrollPeriod(this.employee, this.selectedPaymentMonthKey));
    this.contractSignVisible = this.employee.contractSignVisible
      ? this.employee.contractSignVisible
      : 'false';
    this.contractSignedAt = this.employee.contractSignedAt
      ? this.employee.contractSignedAt
      : '';
    this.contractSignatureName =
      this.employee.contractSignedBy ?? this.buildEmployeeName(this.employee);
    const signedYearFallback =
      this.extractYearFromSignedDate(this.employee.contractSignedAt || '') ??
      this.year;
    this.contractYear = this.employee.contractYear
      ? Number.parseInt(this.employee.contractYear, 10) || signedYearFallback
      : signedYearFallback;

    if (!this.weekObjectiveStartDate) {
      this.weekObjectiveStartDate = this.time.getTodaysDateYearMonthDay();
    }
    this.updateWeekObjectivePreview();
    if (!this.weekObjectiveBonusStartDate) {
      this.weekObjectiveBonusStartDate = this.time.getTodaysDateYearMonthDay();
    }
    this.updateWeekObjectiveBonusPreview();
  }

  private loadPaymentFields(payment: Employee): void {
    this.paymentAmount = payment.paymentAmount
      ? parseFloat(payment.paymentAmount)
      : 0;
    this.paymentIncreaseYears = payment.paymentIncreaseYears
      ? parseFloat(payment.paymentIncreaseYears)
      : 0;
    this.paymentAbsent = payment.paymentAbsent
      ? parseFloat(payment.paymentAbsent)
      : 0;
    this.paymentNothing = payment.paymentNothing
      ? parseFloat(payment.paymentNothing)
      : 0;
    this.paymentLate = payment.paymentLate
      ? parseFloat(payment.paymentLate)
      : 0;
    this.paymentManualWithdrawal = payment.paymentManualWithdrawal
      ? parseFloat(payment.paymentManualWithdrawal)
      : 0;
    this.paymentManualWithdrawalReason = payment.paymentManualWithdrawalReason
      ? payment.paymentManualWithdrawalReason
      : '';
    this.paymentManualAddition = payment.paymentManualAddition
      ? parseFloat(payment.paymentManualAddition)
      : 0;
    this.paymentManualAdditionReason = payment.paymentManualAdditionReason
      ? payment.paymentManualAdditionReason
      : '';
    this.paymentSignNote = payment.paymentSignNote
      ? payment.paymentSignNote
      : '';
    this.paymentBankFee = payment.paymentBankFee
      ? parseFloat(payment.paymentBankFee)
      : 0;
    this.paymentObjectiveWeekDeductionTotal =
      payment.paymentObjectiveWeekDeductionTotal
        ? parseFloat(payment.paymentObjectiveWeekDeductionTotal)
        : 0;
    this.paymentObjectiveWeekDeductions = Array.isArray(
      payment.paymentObjectiveWeekDeductions
    )
      ? payment.paymentObjectiveWeekDeductions.map((d) =>
          this.normalizeObjectiveDeduction(d)
        )
      : [];
    if (
      this.paymentObjectiveWeekDeductionTotal === 0 &&
      this.paymentObjectiveWeekDeductions.length > 0
    ) {
      this.recomputeObjectiveWeekDeductionTotal();
    }
    this.paymentObjectiveWeekBonusTotal =
      payment.paymentObjectiveWeekBonusTotal
        ? parseFloat(payment.paymentObjectiveWeekBonusTotal)
        : 0;
    this.paymentObjectiveWeekBonuses = Array.isArray(
      payment.paymentObjectiveWeekBonuses
    )
      ? payment.paymentObjectiveWeekBonuses.map((bonus) =>
          this.normalizeObjectiveBonus(bonus)
        )
      : [];
    this.paymentObjectiveWeekBonusesManuallyAdjusted =
      payment.paymentObjectiveWeekBonusesManuallyAdjusted === true;
    if (
      this.paymentObjectiveWeekBonusTotal === 0 &&
      this.paymentObjectiveWeekBonuses.length > 0
    ) {
      this.recomputeObjectiveWeekBonusTotal();
    }
    this.totalPayments = payment.totalPayments
      ? parseFloat(payment.totalPayments)
      : 0;
  }

  computeTotalBonusAmount() {
    this.totalBonusAmount =
      Number(this.bonusAmount) +
      Number(this.bestTeamBonusAmount) +
      Number(this.bestEmployeeBonusAmount) +
      Number(this.bestManagerBonusAmount);

    this.employee.totalBonusThisMonth = this.totalBonusAmount.toString();
  }
  computeTotalPayment(): number {
    const amount = Number(this.paymentAmount) || 0;
    const bankFee = Number(this.paymentBankFee) || 0;
    const increase = Number(this.paymentIncreaseYears) || 0;
    const absent = Number(this.paymentAbsent) || 0;
    const late = Number(this.paymentLate) || 0;
    const nothing = Number(this.paymentNothing) || 0;
    const manualWithdrawal = Math.max(Number(this.paymentManualWithdrawal) || 0, 0);
    const manualAddition = Math.max(Number(this.paymentManualAddition) || 0, 0);
    const attendanceOnly = usesAttendanceOnlyPayroll(this.employee?.role);
    const objectiveDeduction = attendanceOnly
      ? 0
      : Number(this.paymentObjectiveWeekDeductionTotal) || 0;
    const objectiveBonus = attendanceOnly
      ? 0
      : Number(this.paymentObjectiveWeekBonusTotal) || 0;

    this.totalPayments = computeMonthlyPayrollPayment({
      base: amount,
      bankFee,
      experience: increase,
      manualAddition,
      objectiveBonus,
      absent,
      nothing,
      late,
      objectiveDeduction,
      manualWithdrawal,
    });
    return this.totalPayments;
  }

  updateWeekObjectivePreview() {
    if (!this.weekObjectiveStartDate) {
      this.weekObjectiveEndDate = '';
      this.weekObjectiveEndLabel = '';
      this.weekObjectiveAmount = 0;
      return;
    }
    const startDate = this.parseIsoDate(this.weekObjectiveStartDate);
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6);
    this.weekObjectiveEndDate = this.formatIsoDate(endDate);
    this.weekObjectiveEndLabel = this.formatWeekDate(endDate);
    const totalFc = this.computeWeeklyPaymentTotalForLocation(
      this.formatDateKey(startDate)
    );
    this.weekObjectiveAmount = this.compute.computeWeeklyObjectiveDeductionUsd(
      totalFc,
      this.resolveWeeklyDeductionTargetFcForDate(
        this.formatDateKey(startDate)
      )
    );
  }

  updateWeekObjectiveBonusPreview() {
    if (!this.weekObjectiveBonusStartDate) {
      this.weekObjectiveBonusEndDate = '';
      this.weekObjectiveBonusEndLabel = '';
      this.weekObjectiveBonusAmount = 0;
      return;
    }

    const startDate = this.parseIsoDate(this.weekObjectiveBonusStartDate);
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6);
    this.weekObjectiveBonusEndDate = this.formatIsoDate(endDate);
    this.weekObjectiveBonusEndLabel = this.formatWeekDate(endDate);

    const dateKey = this.formatDateKey(startDate);
    const totalFc = this.computeWeeklyPaymentTotalForLocation(dateKey);
    this.weekObjectiveBonusAmount = this.compute.computeWeeklyObjectiveBonusUsd(
      totalFc,
      this.resolveWeeklySalaryBonusTargetFcForDate(dateKey)
    );
  }

  onWeeklyPaymentDateChange(): void {
    this.updateWeeklyPaymentTotals();
  }

  onPaymentPerformanceDateChange(): void {
    if (!this.paymentPerformanceDate) {
      this.paymentPerformanceDate = this.time.getTodaysDateYearMonthDay();
    }
    this.ensurePaymentPerformanceScheduleLoaded();
    this.updateEmployeePaymentPerformanceLocation();
  }

  shiftPaymentPerformanceWeek(deltaWeeks: number): void {
    const date = this.paymentPerformanceDateAsLocalDate();
    date.setDate(date.getDate() + deltaWeeks * 7);
    this.paymentPerformanceDate = this.formatIsoDate(date);
    this.ensurePaymentPerformanceScheduleLoaded();
    this.updateEmployeePaymentPerformanceLocation();
  }

  get usesInvestigationPaymentPerformance(): boolean {
    return this.shouldShowTaskForceLocationsOnAttendance();
  }

  get paymentPerformanceCardClasses(): string {
    const current = this.weeklyExpectedProgressPercent || 0;
    const previous = this.previousWeeklyExpectedProgressPercent || 0;

    if (current < this.weeklyPaymentProgressMinimumPercent || previous > current) {
      return 'border-red-200 bg-gradient-to-br from-white to-red-50/80 shadow-red-100/70 dark:border-red-900/40 dark:from-slate-900 dark:to-red-950/20';
    }

    if (current < 80) {
      return 'border-amber-200 bg-gradient-to-br from-white to-amber-50/70 shadow-amber-100/60 dark:border-amber-900/40 dark:from-slate-900 dark:to-amber-950/20';
    }

    return 'border-emerald-200 bg-gradient-to-br from-white to-emerald-50/70 shadow-emerald-100/60 dark:border-emerald-900/40 dark:from-slate-900 dark:to-emerald-950/20';
  }

  get paymentPerformanceStatusClasses(): string {
    const daily = this.dailyPaymentPerformancePercent || 0;

    if (daily < this.weeklyPaymentProgressMinimumPercent) {
      return 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200';
    }

    if (daily < 80) {
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200';
    }

    return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200';
  }

  get paymentPerformanceStatusDotClasses(): string {
    const daily = this.dailyPaymentPerformancePercent || 0;
    if (daily < this.weeklyPaymentProgressMinimumPercent) return 'bg-red-500';
    if (daily < 80) return 'bg-amber-500';
    return 'bg-emerald-500';
  }

  get paymentPerformanceStatusMessage(): string {
    const daily = Math.round(this.dailyPaymentPerformancePercent || 0);
    if (daily >= 100) return `Aujourd'hui: objectif atteint.`;
    if (daily < this.weeklyPaymentProgressMinimumPercent) {
      return `Pas encore aujourd'hui, continuez.`;
    }
    return `Aujourd'hui avance bien.`;
  }

  get weeklyPaymentPerformanceStatusClasses(): string {
    const weekly = this.weeklyExpectedProgressPercent || 0;
    const previous = this.previousWeeklyExpectedProgressPercent || 0;

    if (weekly < this.weeklyPaymentProgressMinimumPercent) {
      return 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200';
    }

    if (weekly < this.weeklyPaymentProgressGoalPercent || previous > weekly) {
      return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200';
    }

    return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-200';
  }

  get weeklyPaymentPerformanceStatusDotClasses(): string {
    const weekly = this.weeklyExpectedProgressPercent || 0;
    const previous = this.previousWeeklyExpectedProgressPercent || 0;

    if (weekly < this.weeklyPaymentProgressMinimumPercent) return 'bg-red-500';
    if (weekly < this.weeklyPaymentProgressGoalPercent || previous > weekly) {
      return 'bg-amber-500';
    }
    return 'bg-emerald-500';
  }

  get weeklyPaymentPerformanceStatusMessage(): string {
    const weekly = Math.round(this.weeklyExpectedProgressPercent || 0);
    const previous = Math.round(this.previousWeeklyExpectedProgressPercent || 0);
    const isBehindPreviousWeek = previous > weekly;

    if (weekly >= this.weeklyPaymentProgressGoalPercent) {
      return 'Objectif semaine atteint.';
    }

    if (weekly < this.weeklyPaymentProgressMinimumPercent) {
      return isBehindPreviousWeek
        ? 'Pas encore, semaine passée meilleure.'
        : 'Pas encore, viser 50%.';
    }

    if (isBehindPreviousWeek) {
      return 'Minimum atteint, rattraper la semaine passée.';
    }

    if (weekly >= 80) {
      return 'Très bon rythme, viser 100%.';
    }

    return 'Minimum atteint, viser 100%.';
  }

  private async updateWeeklyPaymentTotals(): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    const empUid = this.employee?.uid;
    if (!ownerUid || !empUid) {
      this.weeklyPaymentTotalN = 0;
      this.weeklyPaymentTotalUsd = '0';
      this.weeklyPaymentCount = 0;
      this.weeklyPaymentTargetReached = false;
      this.weeklyPaymentProgressPercent = 0;
      return;
    }

    const baseIsoDate =
      this.weeklyPaymentStartDate || this.time.getTodaysDateYearMonthDay();
    const dateKey = this.time.convertDateToMonthDayYear(baseIsoDate);
    const { start, end } = this.getWeekBounds(dateKey);
    this.weeklyPaymentTargetFc =
      this.resolveWeeklyTargetFcForDate(this.formatDateKey(start)) / 2;
    this.weeklyPaymentStartLabel = this.formatWeekDate(start);
    this.weeklyPaymentEndLabel = this.formatWeekDate(end);
    this.weeklyPaymentRangeLabel = `${this.weeklyPaymentStartLabel} - ${this.weeklyPaymentEndLabel}`;

    const weekKeys = this.weekKeysForDate(dateKey);
    let total = 0;
    let count = 0;

    await Promise.all(
      weekKeys.map(async (key) => {
        const res = await this.data.getEmployeeDayTotalsForDay(
          ownerUid,
          empUid,
          key
        );
        total += Number(res?.total || 0);
        count += Number(res?.count || 0);
      })
    );

    this.weeklyPaymentTotalN = total;
    this.weeklyPaymentCount = count;
    this.weeklyPaymentTotalUsd = this.compute
      .convertCongoleseFrancToUsDollars(String(total))
      .toString();
    this.weeklyPaymentTargetReached = total >= this.weeklyPaymentTargetFc;
    this.weeklyPaymentProgressPercent =
      this.weeklyPaymentTargetFc === 0
        ? 0
        : Math.min(100, (total / this.weeklyPaymentTargetFc) * 100);
  }

  private ensurePaymentPerformanceScheduleLoaded(): void {
    const date = this.paymentPerformanceDateAsLocalDate();
    const month = date.getMonth() + 1;
    const year = date.getFullYear();
    const key = `${year}-${month}`;

    if (month !== this.givenMonth || year !== this.givenYear) {
      return;
    }

    if (this.paymentPerformanceScheduleMonthKey === key) {
      return;
    }

    this.loadTaskForceAttendanceLocations(month, year);
  }

  private paymentPerformanceDateAsLocalDate(): Date {
    if (this.paymentPerformanceDate) {
      const [year, month, day] = this.paymentPerformanceDate
        .split('-')
        .map(Number);
      if (
        Number.isFinite(year) &&
        Number.isFinite(month) &&
        Number.isFinite(day)
      ) {
        return new Date(year, month - 1, day);
      }
    }

    return new Date();
  }

  private updateEmployeePaymentPerformanceLocation(): void {
    if (!this.usesInvestigationPaymentPerformance) {
      this.resetEmployeePaymentPerformance();
      return;
    }

    this.ensurePaymentPerformanceScheduleLoaded();
    const dateKey = this.paymentPerformanceDateKey();
    const scheduledLocation = this.usesVerifierSitePerformance
      ? this.verifierPaymentLocationForDate(dateKey)
      : this.taskForceLocationsByDateLabel[dateKey]?.[0] || '';
    const location = scheduledLocation
      ? this.resolveLocationUserByLabel(scheduledLocation)
      : undefined;

    if (!location?.uid) {
      this.employeePaymentPerformanceLocation = undefined;
      this.employeePaymentPerformanceLocationLabel =
        scheduledLocation || 'Site non planifié';
      this.employeePaymentPerformanceClients = [];
      this.paymentPerformanceClientsLocationId = '';
      this.taskForcePerformanceClientsSub?.unsubscribe();
      this.updateEmployeePaymentPerformanceProgress();
      return;
    }

    this.employeePaymentPerformanceLocation = location;
    this.employeePaymentPerformanceLocationLabel =
      location.firstName || location.email || scheduledLocation || 'Site';

    if (this.paymentPerformanceClientsLocationId === location.uid) {
      this.updateEmployeePaymentPerformanceProgress();
      return;
    }

    this.paymentPerformanceClientsLocationId = location.uid;
    this.taskForcePerformanceClientsSub?.unsubscribe();
    this.taskForcePerformanceClientsSub = this.auth
      .getClientsOfAUser(location.uid)
      .subscribe((data) => {
        const base = Array.isArray(data) ? (data.filter(Boolean) as Client[]) : [];
        this.employeePaymentPerformanceClients = base.map((client) => ({
          ...client,
          locationName: this.employeePaymentPerformanceLocationLabel,
          locationOwnerId: location.uid,
        }));
        this.updateEmployeePaymentPerformanceProgress();
      });
  }

  private verifierPaymentLocationForDate(dateKey: string): string {
    const date = this.time.toDate(dateKey);
    const days = this.taskForceAttendanceDaysByWeek[this.isoWeekIdForDate(date)] || {};
    // A non-working day keeps the latest assignment in its own week. Never borrow a
    // site from another week or choose another employee's assignment.
    const { start } = this.getWeekBounds(dateKey);
    for (const cursor = new Date(date); cursor >= start; cursor.setDate(cursor.getDate() - 1)) {
      const entries = this.taskForceEntriesFromDayValue(days[this.formatIsoDate(cursor)]);
      const assignment = entries.find((entry) => entry.employees.includes(this.employee?.uid || ''));
      if (assignment?.loc.trim()) return assignment.loc.trim();
    }
    return '';
  }

  private resetEmployeePaymentPerformance(): void {
    this.taskForcePerformanceClientsSub?.unsubscribe();
    this.paymentPerformanceClientsLocationId = '';
    this.employeePaymentPerformanceLocation = undefined;
    this.employeePaymentPerformanceLocationLabel = 'Site';
    this.employeePaymentPerformanceClients = [];
    this.dailyPaymentPerformancePercent = 0;
    this.dailyPaymentPerformanceTone = 'red';
    this.dailyPaymentPerformanceLabel = this.formatPerformanceDateLabel(
      this.paymentPerformanceDateKey()
    );
    this.weeklyExpectedProgressPercent = 0;
    this.weeklyExpectedProgressTone = 'red';
    this.weeklyExpectedRangeLabel = this.computeWeeklyRangeLabel(
      this.paymentPerformanceDateKey()
    );
    this.previousWeeklyExpectedProgressPercent = 0;
    this.previousWeeklyExpectedProgressTone = 'red';
    this.previousWeeklyExpectedRangeLabel = this.computeWeeklyRangeLabel(
      this.previousWeekDateKey(this.paymentPerformanceDateKey())
    );
  }

  private updateEmployeePaymentPerformanceProgress(): void {
    const dateKey = this.paymentPerformanceDateKey();
    this.dailyPaymentPerformanceLabel = this.formatPerformanceDateLabel(dateKey);
    this.weeklyExpectedRangeLabel = this.computeWeeklyRangeLabel(dateKey);
    this.previousWeeklyExpectedRangeLabel = this.computeWeeklyRangeLabel(
      this.previousWeekDateKey(dateKey)
    );

    const user = this.employeePaymentPerformanceLocation;
    if (!user) {
      this.dailyPaymentPerformancePercent = 0;
      this.dailyPaymentPerformanceTone = 'red';
      this.weeklyExpectedProgressPercent = 0;
      this.weeklyExpectedProgressTone = 'red';
      this.previousWeeklyExpectedProgressPercent = 0;
      this.previousWeeklyExpectedProgressTone = 'red';
      return;
    }

    const dayProgress = this.computeDailyExpectedProgressForDate(user, dateKey);
    const currentWeekProgress = this.computeWeeklyExpectedProgressForDate(
      user,
      dateKey
    );
    const previousWeekProgress = this.computeWeeklyExpectedProgressForDate(
      user,
      this.previousWeekDateKey(dateKey)
    );

    this.dailyPaymentPerformancePercent = dayProgress.percent;
    this.dailyPaymentPerformanceTone = dayProgress.tone;
    this.weeklyExpectedProgressPercent = currentWeekProgress.percent;
    this.weeklyExpectedProgressTone = currentWeekProgress.tone;
    this.previousWeeklyExpectedProgressPercent = previousWeekProgress.percent;
    this.previousWeeklyExpectedProgressTone = previousWeekProgress.tone;
  }

  private paymentPerformanceDateKey(): string {
    return this.formatDateKey(this.paymentPerformanceDateAsLocalDate());
  }

  private previousWeekDateKey(dateKey: string): string {
    const [month, day, year] = dateKey.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() - 7);
    return this.formatDateKey(date);
  }

  private computeWeeklyExpectedProgressForDate(
    user: User,
    dateKey: string
  ): { percent: number; tone: WeeklyExpectedProgressTone } {
    const weeklyExpectedFc = this.computeWeeklyExpectedTotalForClients(
      this.employeePaymentPerformanceClients,
      dateKey
    );
    const weeklyPaymentFc = this.computeWeeklyPaymentTotalForUser(user, dateKey);
    const percent =
      weeklyExpectedFc === 0
        ? weeklyPaymentFc > 0
          ? 100
          : 0
        : Math.min(100, (weeklyPaymentFc / weeklyExpectedFc) * 100);

    return {
      percent,
      tone: this.resolveExpectedProgressTone(percent),
    };
  }

  private computeDailyExpectedProgressForDate(
    user: User,
    dateKey: string
  ): { percent: number; tone: WeeklyExpectedProgressTone } {
    const dailyExpectedFc = this.computeDailyExpectedTotalForClients(
      this.employeePaymentPerformanceClients,
      dateKey
    );
    const dailyPaymentFc = this.computeDailyPaymentTotalForUser(user, dateKey);
    const percent =
      dailyExpectedFc === 0
        ? dailyPaymentFc > 0
          ? 100
          : 0
        : Math.min(100, (dailyPaymentFc / dailyExpectedFc) * 100);

    return {
      percent,
      tone: this.resolveExpectedProgressTone(percent),
    };
  }

  private computeDailyPaymentTotalForUser(user: User, dateKey: string): number {
    const amount = Number(user.dailyReimbursement?.[dateKey] ?? 0);
    return Number.isNaN(amount) ? 0 : amount;
  }

  private computeWeeklyPaymentTotalForUser(user: User, dateKey: string): number {
    const { start, end } = this.getWeekBounds(dateKey);
    const payments = user.dailyReimbursement || {};
    let total = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
      const key = this.formatDateKey(cursor);
      const amount = Number(payments[key] ?? 0);
      if (!Number.isNaN(amount)) {
        total += amount;
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    return total;
  }

  private computeDailyExpectedTotalForClients(
    clients: Client[],
    dateKey: string
  ): number {
    const dayName = this.time.getDayOfWeek(dateKey);
    const clientsExpectedForDay = this.data
      .findClientsWithDebts(clients)
      .filter((client) => {
        return (
          Number(client.debtLeft) > 0 &&
          client.paymentDay === dayName &&
          this.data.didClientStartThisWeek(client)
        );
      });

    return this.compute.computeExpectedPerDate(clientsExpectedForDay);
  }

  private computeWeeklyExpectedTotalForClients(
    clients: Client[],
    dateKey: string
  ): number {
    const clientsWithDebts = this.data.findClientsWithDebts(clients);
    const { start, end } = this.getWeekBounds(dateKey);
    const cursor = new Date(start);
    let total = 0;

    while (cursor <= end) {
      const dayName = this.time.getDayOfWeek(this.formatDateKey(cursor));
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

  private resolveExpectedProgressTone(
    percent: number
  ): WeeklyExpectedProgressTone {
    const value = Number(percent) || 0;

    if (value >= 100) return 'green';
    if (value >= 80) return 'orange';
    if (value >= 50) return 'yellow';
    return 'red';
  }

  private computeWeeklyRangeLabel(dateKey: string): string {
    const { start, end } = this.getWeekBounds(dateKey);
    return `${this.formatWeekDate(start)} - ${this.formatWeekDate(end)}`;
  }

  private formatPerformanceDateLabel(dateKey: string): string {
    const [month, day, year] = dateKey.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  private resolveWeeklyTargetFcForDate(dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyPaymentTargetForDate(
      this.formatDateKey(start),
      this.auth.currentUser
    );
  }

  private resolveWeeklySalaryBonusTargetFcForDate(dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyPaymentTargetForDate(
      this.formatDateKey(start)
    );
  }

  private resolveWeeklyDeductionTargetFcForDate(dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyDeductionTargetForDate(
      this.formatDateKey(start),
      this.auth.currentUser
    );
  }

  private weekKeysForDate(dateKey: string): string[] {
    const { start, end } = this.getWeekBounds(dateKey);
    const keys: string[] = [];
    const cursor = new Date(start);
    while (cursor <= end) {
      keys.push(this.formatDateKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return keys;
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

  private formatDateKey(date: Date): string {
    return `${date.getMonth() + 1}-${date.getDate()}-${date.getFullYear()}`;
  }

  addObjectiveWeekDeduction() {
    if (!this.weekObjectiveStartDate) {
      alert('Sélectionnez la date de début de semaine.');
      return;
    }
    const amount = Number(this.weekObjectiveAmount) || 0;
    if (amount <= 0) {
      alert('Entrez un montant valide.');
      return;
    }
    if (!this.weekObjectiveEndDate) {
      this.updateWeekObjectivePreview();
    }
    const entry: WeeklyObjectiveDeduction = {
      start: this.weekObjectiveStartDate,
      end: this.weekObjectiveEndDate,
      amount,
    };
    const normalizedEntry = this.normalizeObjectiveDeduction(entry);
    const existingIndex = this.paymentObjectiveWeekDeductions.findIndex(
      (d) => d.start === normalizedEntry.start && d.end === normalizedEntry.end
    );
    if (existingIndex >= 0) {
      this.paymentObjectiveWeekDeductions[existingIndex] = normalizedEntry;
    } else {
      this.paymentObjectiveWeekDeductions.push(normalizedEntry);
    }
    this.recomputeObjectiveWeekDeductionTotal();
    this.computeTotalPayment();
  }

  removeObjectiveWeekDeduction(index: number) {
    this.paymentObjectiveWeekDeductions.splice(index, 1);
    this.recomputeObjectiveWeekDeductionTotal();
    this.computeTotalPayment();
  }

  addObjectiveWeekBonus() {
    if (!this.weekObjectiveBonusStartDate) {
      alert('Sélectionnez la date de début de semaine.');
      return;
    }

    const amount = Number(this.weekObjectiveBonusAmount) || 0;
    if (amount <= 0) {
      alert('Entrez un montant valide.');
      return;
    }

    if (!this.weekObjectiveBonusEndDate) {
      this.updateWeekObjectiveBonusPreview();
    }

    const normalizedEntry = this.normalizeObjectiveBonus({
      start: this.weekObjectiveBonusStartDate,
      end: this.weekObjectiveBonusEndDate,
      amount,
    });
    const existingIndex = this.paymentObjectiveWeekBonuses.findIndex(
      (bonus) =>
        bonus.start === normalizedEntry.start &&
        bonus.end === normalizedEntry.end
    );

    if (existingIndex >= 0) {
      this.paymentObjectiveWeekBonuses[existingIndex] = normalizedEntry;
    } else {
      this.paymentObjectiveWeekBonuses.push(normalizedEntry);
      this.paymentObjectiveWeekBonuses.sort((a, b) =>
        a.start.localeCompare(b.start)
      );
    }

    this.paymentObjectiveWeekBonusesManuallyAdjusted = true;
    this.recomputeObjectiveWeekBonusTotal();
    this.computeTotalPayment();
  }

  removeObjectiveWeekBonus(index: number) {
    if (index < 0 || index >= this.paymentObjectiveWeekBonuses.length) return;
    this.paymentObjectiveWeekBonuses.splice(index, 1);
    this.paymentObjectiveWeekBonusesManuallyAdjusted = true;
    this.recomputeObjectiveWeekBonusTotal();
    this.computeTotalPayment();
  }

  formatObjectiveWeekLabel(d: WeeklyObjectiveDeduction): string {
    const start = this.parseIsoDate(d.start);
    const end = this.parseIsoDate(d.end);
    return `${this.formatWeekDate(start)} - ${this.formatWeekDate(end)}`;
  }

  private recomputeObjectiveWeekDeductionTotal() {
    this.paymentObjectiveWeekDeductionTotal =
      this.paymentObjectiveWeekDeductions.reduce(
        (sum, d) => sum + (Number(d.amount) || 0),
        0
      );
  }

  private recomputeObjectiveWeekBonusTotal() {
    this.paymentObjectiveWeekBonusTotal =
      this.paymentObjectiveWeekBonuses.reduce(
        (sum, bonus) => sum + (Number(bonus.amount) || 0),
        0
      );
  }

  private prefillPaymentDeductions() {
    this.applyAttendanceDeductionsForMonth(this.paymentMonth, this.paymentYear);
    this.applyWeeklyObjectiveDeductionsForMonth(this.paymentMonth, this.paymentYear);
    this.computeTotalPayment();
  }

  private paymentMonthKey(month: number, year: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  private currentPaymentMonthKey(): string {
    return this.paymentMonthKey(this.paymentMonth, this.paymentYear);
  }

  private isPaymentConfiguredForCurrentMonth(): boolean {
    return (
      (employeeForPayrollPeriod(this.employee, this.selectedPaymentMonthKey)?.paymentConfiguredMonthKey || '') ===
      this.currentPaymentMonthKey()
    );
  }

  private ensurePaymentDraftForCurrentMonth() {
    if (this.isPaymentConfiguredForCurrentMonth()) {
      if (this.selectedPaymentMonthKey < payrollCalendarPeriod().key) {
        this.computeTotalPayment();
        return;
      }
      if (usesAttendanceOnlyPayroll(this.employee?.role)) {
        this.paymentObjectiveWeekDeductions = [];
        this.paymentObjectiveWeekBonuses = [];
        this.recomputeObjectiveWeekDeductionTotal();
        this.recomputeObjectiveWeekBonusTotal();
        this.computeTotalPayment();
        return;
      }
      this.paymentObjectiveWeekDeductions = this.filterObjectiveDeductionsForMonth(
        this.paymentObjectiveWeekDeductions || [],
        this.paymentMonth,
        this.paymentYear
      );
      this.paymentObjectiveWeekBonuses = this.filterObjectiveBonusesForMonth(
        this.paymentObjectiveWeekBonuses || [],
        this.paymentMonth,
        this.paymentYear
      );
      if (
        !this.employee.paidPaymentThisMonth &&
        !this.paymentObjectiveWeekBonusesManuallyAdjusted
      ) {
        this.paymentObjectiveWeekBonuses =
          this.computeWeeklyObjectiveAdjustments(
            this.paymentMonth,
            this.paymentYear
          ).bonuses.sort((a, b) => a.start.localeCompare(b.start));
      }
      this.recomputeObjectiveWeekDeductionTotal();
      this.recomputeObjectiveWeekBonusTotal();
      this.computeTotalPayment();
      return;
    }

    // New earned-month draft: recompute only that period; leave stored months intact.
    this.prefillPaymentDeductions();
    this.paymentManualWithdrawal = 0;
    this.paymentManualWithdrawalReason = '';
    this.paymentManualAddition = 0;
    this.paymentManualAdditionReason = '';
    this.paymentObjectiveWeekBonusesManuallyAdjusted = false;
    this.paymentSignNote = '';
    this.computeTotalPayment();
  }

  private applyAttendanceDeductionsForMonth(month: number, year: number) {
    const deductions = computeMonthlyPayrollAttendanceDeductions(
      this.employee?.attendance,
      month,
      year
    );
    this.paymentAbsent = deductions.absent;
    this.paymentNothing = deductions.nothing;
    this.paymentLate = deductions.late;
  }

  private applyWeeklyObjectiveDeductionsForMonth(month: number, year: number) {
    const computed = this.computeWeeklyObjectiveAdjustments(month, year);
    this.paymentObjectiveWeekDeductions = computed.deductions.sort(
      (a, b) => a.start.localeCompare(b.start)
    );
    this.paymentObjectiveWeekBonuses = computed.bonuses.sort(
      (a, b) => a.start.localeCompare(b.start)
    );
    this.paymentObjectiveWeekBonusesManuallyAdjusted = false;
    this.recomputeObjectiveWeekDeductionTotal();
    this.recomputeObjectiveWeekBonusTotal();
  }

  private computeWeeklyObjectiveAdjustments(
    month: number,
    year: number
  ): {
    deductions: WeeklyObjectiveDeduction[];
    bonuses: WeeklyObjectiveBonus[];
  } {
    return computeMonthlyPayrollObjectiveAdjustments({
      month,
      year,
      dailyReimbursement: this.auth.currentUser?.dailyReimbursement,
      attendanceOnly: usesAttendanceOnlyPayroll(this.employee?.role),
      resolveVisibleTargetFc: (dateKey) =>
        this.resolveWeeklySalaryBonusTargetFcForDate(dateKey),
      resolveDeductionTargetFc: (dateKey) =>
        this.resolveWeeklyDeductionTargetFcForDate(dateKey),
      computeDeductionUsd: (totalFc, targetFc) =>
        this.compute.computeWeeklyObjectiveDeductionUsd(totalFc, targetFc),
      computeBonusUsd: (totalFc, targetFc) =>
        this.compute.computeWeeklyObjectiveBonusUsd(totalFc, targetFc),
    });
  }

  private isSundayOnlyCarryoverWeek(start: Date, end: Date): boolean {
    return (
      start.getFullYear() !== end.getFullYear() ||
      start.getMonth() !== end.getMonth()
    )
      ? end.getDate() === 1
      : false;
  }

  private computeWeeklyPaymentTotalForLocation(dateKey: string): number {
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

  private normalizeObjectiveDeduction(
    d: WeeklyObjectiveDeduction
  ): WeeklyObjectiveDeduction {
    if (!d?.start) {
      return { start: '', end: '', amount: 0 };
    }
    const startDate = this.parseIsoDate(d.start);
    const endDate = d.end
      ? this.parseIsoDate(d.end)
      : new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + 6);
    const dateKey = this.formatDateKey(startDate);
    const computedWeeklyTotalFc = this.computeWeeklyPaymentTotalForLocation(dateKey);
    const computedWeeklyTargetFc = this.resolveWeeklyTargetFcForDate(dateKey);
    const computedWeeklyDeductionTargetFc =
      this.resolveWeeklyDeductionTargetFcForDate(dateKey);
    const weeklyTotalFc = Number.isFinite(Number(d.weeklyTotalFc))
      ? Number(d.weeklyTotalFc)
      : computedWeeklyTotalFc;
    const weeklyTargetFc = Number.isFinite(Number(d.weeklyTargetFc)) && Number(d.weeklyTargetFc) > 0
      ? Number(d.weeklyTargetFc)
      : computedWeeklyTargetFc;
    const weeklyDeductionTargetFc =
      Number.isFinite(Number(d.weeklyDeductionTargetFc)) &&
      Number(d.weeklyDeductionTargetFc) > 0
        ? Number(d.weeklyDeductionTargetFc)
        : Number.isFinite(Number(d.weeklyTargetFc)) &&
          Number(d.weeklyTargetFc) > 0
        ? Number(d.weeklyTargetFc)
        : computedWeeklyDeductionTargetFc;
    return {
      start: d.start,
      end: this.formatIsoDate(endDate),
      amount: Number(d.amount) || 0,
      weeklyTotalFc,
      weeklyTargetFc,
      weeklyDeductionTargetFc,
    };
  }

  private normalizeObjectiveBonus(
    bonus: WeeklyObjectiveBonus
  ): WeeklyObjectiveBonus {
    const normalized = this.normalizeObjectiveDeduction(bonus);
    if (!normalized.start) return normalized;

    const startDate = this.parseIsoDate(normalized.start);
    return {
      ...normalized,
      weeklyTargetFc: this.resolveWeeklySalaryBonusTargetFcForDate(
        this.formatDateKey(startDate)
      ),
    };
  }

  private filterObjectiveDeductionsForMonth(
    deductions: WeeklyObjectiveDeduction[],
    month: number,
    year: number
  ): WeeklyObjectiveDeduction[] {
    return (deductions || [])
      .map((d) => this.normalizeObjectiveDeduction(d))
      .filter((d) => {
        if (!d?.start) return false;
        const start = this.parseIsoDate(d.start);
        const end = this.parseIsoDate(d.end);
        if (this.isSundayOnlyCarryoverWeek(start, end)) return false;
        return end.getMonth() + 1 === month && end.getFullYear() === year;
      });
  }

  private filterObjectiveBonusesForMonth(
    bonuses: WeeklyObjectiveBonus[],
    month: number,
    year: number
  ): WeeklyObjectiveBonus[] {
    return (bonuses || [])
      .map((bonus) => this.normalizeObjectiveBonus(bonus))
      .filter((bonus) => {
        if (!bonus?.start) return false;
        const start = this.parseIsoDate(bonus.start);
        const end = this.parseIsoDate(bonus.end);
        if (this.isSundayOnlyCarryoverWeek(start, end)) return false;
        if (end.getMonth() + 1 !== month || end.getFullYear() !== year) {
          return false;
        }
        if (this.paymentObjectiveWeekBonusesManuallyAdjusted) return true;
        return (
          Number(bonus.weeklyTotalFc) >= Number(bonus.weeklyTargetFc) &&
          Number(bonus.weeklyTargetFc) > 0
        );
      });
  }

  private parseIsoDate(iso: string): Date {
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  private formatIsoDate(date: Date): string {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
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
  private resetEmployeeState(): void {
    this.stopLiveAmountPerformance();
    this.monthlyDayTotalsRequestId++;
    this.auditScopedSub?.unsubscribe();
    this.auditLegacySub?.unsubscribe();
    this.auditReceipts = [];
    this.auditReceiptsScoped = [];
    this.auditReceiptsLegacy = [];
    this.closeAuditEntryModal();
    this.closeFoundationRequestModal();
    this.employee = {};
    this.employees = [];
    this.monthlyDayTotalsLoadedKey = '';
    this.amountPerformanceRequestId++;
    this.amountPerformancePending = undefined;
    this.amountPerformanceLoading = false;
    this.amountPerformanceSummary = null;
    this.amountPerformanceRecords = [];
    this.amountPerformanceError = '';
    this.amountPerformanceLoadedKey = '';
    this.resetHistoricalAmountPerformance();
    this.paymentCodeLoaded = false;
    this.individualReviews = [];
    this.individualReviewsSub?.unsubscribe();
    this.individualReviewsSub = undefined;
    this.individualReviewsLoading = false;
    this.resetEmployeePaymentPerformance();
    this.resetInvestigationMonthlyPerformance();
  }
  async retrieveEmployees(): Promise<void> {
    this.employeesSub?.unsubscribe();
    this.employeesSub = this.auth
      .getAllEmployees()
      .subscribe(async (data: any) => {
        if (!data) {
          this.resetEmployeeState();
          return;
        }

        this.employees = Array.isArray(data) ? data : Object.values(data);
        const selectedIndex = Number(this.id);
        let selectedEmployee: Employee | undefined =
          Number.isFinite(selectedIndex) && selectedIndex >= 0
            ? this.employees[selectedIndex]
            : undefined;

        if (!selectedEmployee && typeof this.id === 'string') {
          selectedEmployee = this.employees.find((em) => em.uid === this.id);
        }

        if (!selectedEmployee) {
          this.resetEmployeeState();
          return;
        }

        const employeeChanged = this.employee?.uid !== selectedEmployee.uid;
        this.employee = selectedEmployee;
        if (this.usesVerifierSitePerformance) {
          this.amountPerformanceLoading = false;
          this.stopLiveAmountPerformance();
          this.verifierTodayPerformancePercent = null;
        }
        if (employeeChanged) {
          this.monthlyDayTotalsLoadedKey = '';
        }
        this.amountPerformanceSummary = null;
        this.amountPerformanceError = '';
        this.amountPerformanceLoadedKey = '';
        if (employeeChanged) {
          this.resetHistoricalAmountPerformance();
        }
        if (this.isAmountPerformanceMode) {
          this.amountPerformanceLoading = true;
        }
        if (
          this.employee.vacationTotalDays === undefined ||
          this.employee.vacationTotalDays === null ||
          this.employee.vacationTotalDays === ''
        ) {
          this.employee.vacationTotalDays = `${this.DEFAULT_VACATION_DAYS}`;
        }
        this.loadIndividualReviews(this.employee.uid);
        this.paymentCodeLoaded = true; // we now know employee.paymentCode

        // set location coordinates
        if (
          this.auth.currentUser &&
          this.auth.currentUser.locationCoordinates
        ) {
          this.locationCoordinate = this.auth.currentUser.locationCoordinates;
          this.currentLat = Number(this.locationCoordinate.lattitude);
          this.currentLng = Number(this.locationCoordinate.longitude);
        }
        this.loadAuditReceipts();
        if (this.employee.dateJoined) {
          this.yearsAtCompany = this.compute.yearsSinceJoining(
            this.employee.dateJoined
          );
        }

        this.findNumberOfVacationDaysLeft();
        this.getAllPayments();
        this.setEmployeeBonusAmounts();
        this.computeTotalBonusAmount();
        this.preposition = this.time.findPrepositionStartWithVowelOrConsonant(
          this.time.monthFrenchNames[this.givenMonth - 1]
        );
        await this.updateWeeklyPaymentTotals();

        this.maxRange = Object.keys(this.employee.dailyPoints!).length;
        if (this.employee.role === 'Manager') {
          let result = this.performance.findAverageAndTotalAllEmployee(
            this.employees
          );
          this.employee.averagePoints = `${result[0]} / ${result[1]}`;
          this.performancePercentageTotal = this.computePerformancePercentage(
            result[0].toString(),
            result[1].toString()
          );
          this.averageToday = this.performance.findAverageTotalToday(
            this.employees
          );
          this.totalToday = this.performance.findTotalToday(this.employees);

          this.averagePointsMonth =
            this.compute.findTotalForMonthAllDailyPointsEmployees(
              this.employees,
              this.givenMonth.toString(),
              this.givenYear.toString()
            );

          this.totalPointsMonth =
            this.compute.findTotalForMonthAllTotalDailyPointsEmployees(
              this.employees,
              this.givenMonth.toString(),
              this.givenYear.toString()
            );
        } else {
          let result = this.performance.findAverageAndTotal(this.employee);

          this.employee.averagePoints = `${result[0]} / ${result[1]}`;
          this.performancePercentageTotal = this.computePerformancePercentage(
            result[0].toString(),
            result[1].toString()
          );

          const today = pointPerformanceDays(this.employee, pointBusinessDay(), this.auth.currentUser.pointExpectationSince)
            .find((day) => day.key === pointBusinessDay());
          this.averageToday = String(today?.earned ?? 0);
          this.totalToday = today?.possible === null || today?.possible === undefined ? '' : String(today.possible);

          this.averagePointsMonth = this.compute.findTotalForMonth(
            this.employee.dailyPoints!,
            this.givenMonth.toString(),
            this.givenYear.toString()
          );

          const monthly = summarizeTeamPoints([this.employee], this.givenMonth, this.givenYear,
            pointBusinessDay(), this.auth.currentUser.pointExpectationSince);
          this.totalPointsMonth = monthly.complete ? String(monthly.possible) : '';
        }
        this.employee.performancePercantage = this.computePerformancePercentage(
          this.averageToday,
          this.totalToday
        );
        if (this.usesInvestigationPaymentPerformance) {
          if (!this.applyStoredInvestigationMonthlyPerformance()) {
            this.setPerformancePercentageMonth(0);
          }
        } else {
          this.refreshHabitualPerformance();
        }

        // this.computeThisMonthSalary();
        if (
          this.employee.attendance !== undefined &&
          this.employee.attendance[this.today] !== undefined
        ) {
          // console.log('hello', this.employee.attendance[this.today]);
          this.attendanceComplete = false;
        }
        // ⬇️  Load this month’s attachments first
        await this.loadMonthAttendanceAttachments(
          this.givenMonth,
          this.givenYear
        );
        this.loadTaskForceAttendanceLocations(
          this.givenMonth,
          this.givenYear
        );

        this.generateAttendanceTable(this.givenMonth, this.givenYear);
        await this.loadDayTotalsForMonth(this.givenMonth, this.givenYear);
        this.generateCollectionsTable(this.givenMonth, this.givenYear);
        if (this.isAmountPerformanceMode) {
          await Promise.all([
            this.loadAmountPerformancePreview(),
            this.loadHistoricalAmountPerformance(),
          ]);
        }

        this.updatePerformanceGraphics(
          this.rangeValueFromPerformanceKey(this.performanceActiveRange)
        );
      });
  }

  private parseEmploymentDate(rawDate?: string | null): Date | null {
    if (!rawDate) return null;

    const trimmed = rawDate.trim();
    if (!trimmed) return null;

    const parts = trimmed.split(/[-/]/).map((part) => part.trim());
    if (parts.length === 3) {
      const isYearFirst = parts[0].length === 4;
      const year = Number(isYearFirst ? parts[0] : parts[2]);
      const month = Number(isYearFirst ? parts[1] : parts[0]);
      const day = Number(isYearFirst ? parts[2] : parts[1]);

      if (
        Number.isFinite(year) &&
        Number.isFinite(month) &&
        Number.isFinite(day)
      ) {
        const parsed = new Date(year, month - 1, day);
        if (
          !Number.isNaN(parsed.getTime()) &&
          parsed.getFullYear() === year &&
          parsed.getMonth() === month - 1 &&
          parsed.getDate() === day
        ) {
          return this.startOfDay(parsed);
        }
      }
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }

    return this.startOfDay(parsed);
  }

  private completedMonthsBetween(start: Date, end: Date): number {
    if (end.getTime() < start.getTime()) {
      return 0;
    }

    let totalMonths =
      (end.getFullYear() - start.getFullYear()) * 12 +
      (end.getMonth() - start.getMonth());

    if (end.getDate() < start.getDate()) {
      totalMonths -= 1;
    }

    return Math.max(0, totalMonths);
  }

  private formatDurationFromMonths(totalMonths: number): string {
    const safeTotalMonths = Math.max(0, totalMonths);
    const years = Math.floor(safeTotalMonths / 12);
    const months = safeTotalMonths % 12;
    const parts: string[] = [];

    if (years > 0) {
      parts.push(`${years} ${years > 1 ? 'ans' : 'an'}`);
    }
    if (months > 0 || parts.length === 0) {
      parts.push(`${months} mois`);
    }

    return parts.join(' ');
  }

  formatFoundationMonthLabel(month: number, year: number): string {
    const label = this.time.monthFrenchNames?.[month - 1] || `Mois ${month}`;
    return `${label} ${year}`;
  }

  private createDefaultFoundationDeductionDraft(): FoundationDeductionDraft {
    const preferred = this.foundationAccruedMonthOptions[0];
    return {
      month: preferred?.month ?? null,
      year: preferred?.year ?? this.foundationAvailableDeductionYears[0] ?? null,
      reason: '',
    };
  }

  private formatLongDate(date: Date | null): string {
    if (!date) return 'Date inconnue';

    return date
      .toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
      .replace(/^\d+\s+([a-zà-ÿ])/i, (match, initial) =>
        match.replace(initial, initial.toUpperCase())
      );
  }

  private formatLongDateTime(date: Date | null): string {
    if (!date) return 'Date inconnue';

    const datePart = this.formatLongDate(date);
    const timePart = date.toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    return `${datePart} à ${timePart}`;
  }

  private startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  toggleBonusIfCodeCorrect() {
    const entered = (this.code || '').trim();
    const expected = (this.paymentCode || '').trim();
    if (entered !== expected) {
      alert('Code incorrect. Essayez encore');
      return;
    }

    if (this.pendingCodeAction === 'bonus') {
      if (this.checkVisible === 'true') {
        this.toggleBonus();
        this.toggleCode();
      } else {
        alert("La signature Bonus n'est pas visible pour le moment.");
      }
      return;
    }

    if (this.pendingCodeAction === 'payment') {
      if (this.paymentCheckVisible === 'true') {
        this.togglePayment();
        this.toggleCode();
      } else {
        alert("La signature Paiement n'est pas visible pour le moment.");
      }
      return;
    }

    if (this.checkVisible === 'true') {
      this.toggleBonus();
      this.toggleCode();
    } else if (this.paymentCheckVisible === 'true') {
      this.togglePayment();
      this.toggleCode();
    } else {
      alert("Aucune signature n'est activée pour le moment.");
    }
  }
  computePerformancePercentage(average: string, total: string) {
    const earned = Number(average);
    const possible = Number(total);
    return Number.isFinite(earned) && Number.isFinite(possible) && possible > 0
      ? String(this.compute.roundNumber(earned * 100 / possible)) : '';
  }

  private refreshHabitualPerformance(): void {
    if (!this.employee?.uid || this.usesInvestigationPaymentPerformance) return;
    const team = this.employee.role === 'Manager' ? this.employees : [this.employee];
    const throughDay = pointBusinessDay();
    const ownerSince = this.allLocations.find((owner) => owner.uid === this.auth.currentUser.uid)?.pointExpectationSince ||
      this.auth.currentUser.pointExpectationSince;
    const month = summarizeTeamPoints(team || [], this.givenMonth, this.givenYear, throughDay, ownerSince);
    this.habitualPerformanceIncomplete = !month.complete;
    this.averagePointsMonth = String(month.earned);
    this.totalPointsMonth = month.complete ? String(month.possible) : '';
    this.performancePercentageMonth = month.percent === null ? '' : String(Math.round(month.percent));
    const lifetime = summarizeTeamPoints(team || [], undefined, undefined, throughDay, ownerSince);
    this.performancePercentageTotal = lifetime.percent === null ? '' : String(Math.round(lifetime.percent));
    const today = (team || []).flatMap((employee) => pointPerformanceDays(employee, throughDay, ownerSince))
      .filter((day) => day.key === throughDay);
    this.averageToday = String(today.reduce((sum, day) => sum + day.earned, 0));
    this.totalToday = today.some((day) => day.possible === null && day.independent) ? '' :
      String(today.reduce((sum, day) => sum + (day.possible || 0), 0));
    this.employee.performancePercantage = this.computePerformancePercentage(this.averageToday, this.totalToday);
  }
  private applyStoredInvestigationMonthlyPerformance(): boolean {
    const key = this.performanceMonthKey(this.givenMonth, this.givenYear);
    const monthly = this.employee?.investigationPerformanceMonthly?.[key];
    const percent = this.usesVerifierSitePerformance
      ? summarizeVerifierPerformance(monthly?.weeks || []).percent
      : Number(monthly?.percent);

    if (!monthly || percent === null || !Number.isFinite(percent)) {
      this.investigationMonthlyPerformancePercent = 0;
      this.investigationMonthlyPerformanceWeeks = [];
      return false;
    }

    this.investigationMonthlyPerformancePercent = percent;
    this.investigationMonthlyPerformanceWeeks = Array.isArray(monthly.weeks)
      ? monthly.weeks
      : [];
    this.setPerformancePercentageMonth(percent);
    return true;
  }
  private aggregatePerformanceByMonth(): [string[], string[]] {
    if (this.usesInvestigationPaymentPerformance) {
      const history = this.employee?.investigationPerformanceMonthly || {};
      const sortedEntries = Object.entries(history)
        .map(([key, value]): [string, InvestigationPerformanceMonth] => [key,
          this.usesVerifierSitePerformance
            ? { ...value, percent: summarizeVerifierPerformance(value.weeks || []).percent ?? NaN }
            : value,
        ])
        .filter(([, value]) => Number.isFinite(Number(value?.percent)))
        .sort(([keyA], [keyB]) => {
          const [monthA, yearA] = keyA.split('-').map(Number);
          const [monthB, yearB] = keyB.split('-').map(Number);
          const dateA = new Date(yearA || 0, (monthA || 1) - 1).getTime();
          const dateB = new Date(yearB || 0, (monthB || 1) - 1).getTime();
          return dateA - dateB;
        });

      return [
        sortedEntries.map(([key]) => key),
        sortedEntries.map(([, value]) => String(value.percent || 0)),
      ];
    }

    const employees =
      this.employee?.role === 'Manager'
        ? this.employees ?? []
        : [this.employee];
    const series = buildTeamMonthlyPerformanceSeries(employees, pointBusinessDay(), this.auth.currentUser.pointExpectationSince);
    const labels = series.map((point) => point.key);
    const values = series.map((point) => point.percent.toString());

    return [labels, values];
  }

  private buildPerformanceMonthSeries(): PerformanceMonthSeriesPoint[] {
    const [legacyLabels, legacyValues] = this.aggregatePerformanceByMonth();
    const legacyByMonth = new Map<string, number>();
    legacyLabels.forEach((key, index) => {
      const value = Number(legacyValues[index]);
      if (Number.isFinite(value)) legacyByMonth.set(key, value);
    });

    if (!this.isAmountPerformanceMode) {
      return Array.from(legacyByMonth.entries())
        .map(([key, value]) => ({
          key,
          value,
          source: 'legacy' as HistoricalPerformanceSource,
        }))
        .sort((a, b) => this.performanceMonthTime(a.key) - this.performanceMonthTime(b.key));
    }

    const monthKeys = new Set<string>([
      ...legacyByMonth.keys(),
      ...Object.keys(this.historicalAmountPerformanceByMonth),
    ]);
    const series: PerformanceMonthSeriesPoint[] = [];
    for (const key of monthKeys) {
      const amountMonth = this.historicalAmountPerformanceByMonth[key];
      if (
        amountMonth?.eligible &&
        amountMonth.summary.percent !== null &&
        Number.isFinite(amountMonth.summary.percent)
      ) {
        series.push({
          key,
          value: amountMonth.summary.percent,
          source: 'amount',
          summary: amountMonth.summary,
        });
      }
    }
    return series.sort(
      (a, b) => this.performanceMonthTime(a.key) - this.performanceMonthTime(b.key)
    );
  }

  private performanceMonthTime(key: string): number {
    const [month, year] = key.split('-').map(Number);
    return new Date(year || 0, (month || 1) - 1, 1).getTime();
  }

  get historicalAmountMonthCount(): number {
    return this.buildPerformanceMonthSeries().filter(
      (point) => point.source === 'amount'
    ).length;
  }

  get historicalLegacyFallbackMonthCount(): number {
    if (!this.isAmountPerformanceMode) return 0;
    return this.buildPerformanceMonthSeries().filter(
      (point) => point.source === 'legacy'
    ).length;
  }
  toggleMakePayment() {
    this.displayMakePayment = !this.displayMakePayment;
    this.currentDownloadUrl = '';
  }
  async setCode() {
    try {
      const previousCode = this.paymentCode;
      const nextCode = (this.code || '').trim();

      this.employee.paymentCode = nextCode;
      await this.data.updateEmployeePaymentCode(this.employee);

      if ((previousCode || '').trim() !== nextCode) {
        await this.auth.updateTeamCodeForPaymentCodeChange(
          previousCode,
          nextCode
        );
        this.paymentCode = nextCode;
      }
      this.toggleSetCode();
    } catch (error) {
      console.error('Error setting payment code:', error);
      // You might want to show an error message to the user here
    }
  }

  getAllPayments() {
    const salaryEntries = Object.entries(this.employee.payments || {});

    salaryEntries.sort((a, b) => {
      const [rawA] = a;
      const [rawB] = b;

      const dateA = this.time.parseFlexibleDateTime(rawA);
      const dateB = this.time.parseFlexibleDateTime(rawB);

      return dateB.getTime() - dateA.getTime();
    });

    const historyFromSalary: PaymentHistoryEntry[] = salaryEntries.map(
      ([rawKey, rawAmount], displayIndex, array) => {
        const amount = Number(rawAmount ?? 0);
        return {
          id: `salary-${rawKey}`,
          rawKey,
          date: this.time.parseFlexibleDateTime(rawKey),
          dateLabel: this.time.convertTimeFormat(rawKey),
          amount: Number.isFinite(amount) ? amount : 0,
          kind: this.resolvePaymentKind(rawKey),
          source: 'salary',
          sourceIndex: array.length - 1 - displayIndex,
        };
      }
    );

    const historyFromFoundation: PaymentHistoryEntry[] =
      this.foundationApprovedRequests.map((request) => {
        const resolvedAt = request.resolvedAt || request.requestedAt;
        return {
          id: `foundation-${request.id}`,
          date: new Date(resolvedAt),
          dateLabel: this.formatLongDate(new Date(resolvedAt)),
          amount: Number(request.amount || 0),
          kind: 'fondation',
          source: 'foundation',
          foundationRequest: request,
        };
      });

    this.paymentHistoryEntries = [...historyFromSalary, ...historyFromFoundation]
      .filter((entry) => entry.date instanceof Date && !Number.isNaN(entry.date.getTime()))
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    this.paymentAmounts = this.paymentHistoryEntries.map((entry) => `${entry.amount}`);
    this.paymentDates = this.paymentHistoryEntries.map((entry) => entry.dateLabel);
    this.buildPaymentYearSummaries();
  }

  private resolvePaymentKind(rawKey: string): PaymentEntryKind {
    const lower = (rawKey || '').toLowerCase();
    if (lower.includes('bonus')) return 'bonus';
    if (lower.includes('fondation') || lower.includes('foundation')) return 'fondation';
    if (lower.includes('paiement') || lower.includes('payment')) return 'paiement';
    return 'paiement';
  }

  private buildPaymentYearSummaries(): void {
    if (!this.paymentHistoryEntries.length) {
      this.paymentYearSummaries = [];
      return;
    }

    const entries: PaymentYearEntry[] = this.paymentHistoryEntries.map((entry) => ({
      rawKey: entry.rawKey || entry.id,
      date: entry.date,
      dateLabel: entry.dateLabel,
      amount: entry.amount,
      kind: entry.kind,
    }));

    const yearMap = new Map<number, Map<number, PaymentYearEntry[]>>();

    entries.forEach((entry) => {
      const year = entry.date.getFullYear();
      const month = entry.date.getMonth() + 1;
      if (!yearMap.has(year)) yearMap.set(year, new Map());
      const monthMap = yearMap.get(year)!;
      if (!monthMap.has(month)) monthMap.set(month, []);
      monthMap.get(month)!.push(entry);
    });

    const summaries: PaymentYearSummary[] = [];
    yearMap.forEach((monthsMap, year) => {
      const months: PaymentYearMonthSummary[] = [];
      let totalPayment = 0;
      let totalBonus = 0;
      let totalFoundation = 0;

      Array.from(monthsMap.entries())
        .sort((a, b) => a[0] - b[0])
        .forEach(([month, monthEntries]) => {
          const entriesSorted = [...monthEntries].sort(
            (a, b) => a.date.getTime() - b.date.getTime()
          );
          let monthPayment = 0;
          let monthBonus = 0;
          let monthFoundation = 0;
          entriesSorted.forEach((entry) => {
            if (entry.kind === 'bonus') {
              monthBonus += entry.amount;
            } else if (entry.kind === 'fondation') {
              monthFoundation += entry.amount;
            } else {
              monthPayment += entry.amount;
            }
          });

          totalPayment += monthPayment;
          totalBonus += monthBonus;
          totalFoundation += monthFoundation;

          months.push({
            month,
            monthLabel: this.time.monthFrenchNames[month - 1],
            entries: entriesSorted,
            totalPayment: monthPayment,
            totalBonus: monthBonus,
            totalFoundation: monthFoundation,
          });
        });

      summaries.push({
        year,
        months,
        totalPayment,
        totalBonus,
        totalFoundation,
      });
    });

    this.paymentYearSummaries = summaries.sort((a, b) => b.year - a.year);
  }

  paymentYearAnchor(year: number): string {
    return `payment-year-${year}`;
  }

  async downloadYearlyPaymentSummary(summary: PaymentYearSummary): Promise<void> {
    try {
      const blob = await this.compute.generateYearlyPaymentSummary(
        this.employee,
        summary.year,
        summary.months,
        summary.totalPayment,
        summary.totalBonus,
        summary.totalFoundation
      );
      if (!blob) {
        throw new Error('Le PDF de résumé annuel est invalide.');
      }
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (error) {
      console.error('Erreur lors de la génération du résumé annuel', error);
      alert(
        "La génération du résumé annuel a échoué. Veuillez réessayer plus tard."
      );
    }
  }

  /* ─── helper to get filtered payments for display ─────────────────────── */
  getFilteredPayments(): PaymentHistoryEntry[] {
    // All users (admin and non-admin) see 2 initially, all if expanded
    const limit = !this.showAllPayments ? 2 : this.paymentHistoryEntries.length;
    return this.paymentHistoryEntries.slice(0, limit);
  }

  get paymentAccessGranted(): boolean {
    return (
      (this.code || '').trim() === (this.paymentCode || '').trim() ||
      (this.auth.isAdmin && this.viewAsMode === 'admin')
    );
  }

  get viewedEmployeeInitials(): string {
    const first = (this.employee?.firstName || '').trim().charAt(0);
    const last = (this.employee?.lastName || '').trim().charAt(0);
    return `${first}${last}`.toUpperCase() || 'EM';
  }

  paymentEntryIndex(displayIndex: number): number {
    return this.paymentHistoryEntries.length - 1 - displayIndex;
  }

  paymentInvoiceUrl(entry: PaymentHistoryEntry): string {
    if (entry.source === 'foundation') {
      return entry.foundationRequest?.invoiceUrl || '';
    }
    return this.employee?.paymentsPicturePath?.[entry.sourceIndex ?? -1] || '';
  }

  paymentReceiptUrl(entry: PaymentHistoryEntry): string {
    if (entry.source === 'foundation') {
      return entry.foundationRequest?.receiptUrl || '';
    }
    return this.employee?.receipts?.[entry.sourceIndex ?? -1] || '';
  }

  hasPaymentReceipt(entry: PaymentHistoryEntry): boolean {
    return !!this.paymentReceiptUrl(entry);
  }

  paymentKindLabel(entry: PaymentHistoryEntry): string {
    if (entry.kind === 'bonus') return 'Bonus';
    if (entry.kind === 'fondation') return 'Compte Fondation';
    return 'Virement';
  }

  paymentKindBadgeClasses(entry: PaymentHistoryEntry): Record<string, boolean> {
    return {
      'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300':
        entry.kind === 'paiement',
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200':
        entry.kind === 'bonus',
      'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-200':
        entry.kind === 'fondation',
    };
  }

  paymentAmountBadgeClasses(entry: PaymentHistoryEntry): Record<string, boolean> {
    return {
      'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-200 dark:ring-emerald-800':
        entry.kind !== 'fondation',
      'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-900/20 dark:text-amber-100 dark:ring-amber-800':
        entry.kind === 'fondation',
    };
  }

  paymentInvoiceLabel(entry: PaymentHistoryEntry): string {
    return entry.kind === 'fondation' ? 'Facture Fondation' : 'Facture';
  }

  paymentReferenceLabel(entry: PaymentHistoryEntry): string {
    if (entry.source === 'foundation' && entry.foundationRequest) {
      return this.foundationInvoiceReference(entry.foundationRequest);
    }

    const refNumber = (entry.sourceIndex ?? 0) + 1;
    return `#${refNumber}`;
  }

  isPaymentEntryDeleting(entry: PaymentHistoryEntry): boolean {
    return this.deletingPaymentEntryIds.has(entry.id);
  }

  async removePaymentHistoryEntry(entry: PaymentHistoryEntry): Promise<void> {
    if (!this.isAdminUi || !entry || this.isPaymentEntryDeleting(entry)) {
      return;
    }

    const confirmed = confirm(
      `Supprimer cette entrée de ${this.paymentKindLabel(entry).toLowerCase()} de $${Number(
        entry.amount || 0
      ).toFixed(0)} ? La facture et le reçu liés seront aussi supprimés si possible.`
    );
    if (!confirmed) {
      return;
    }

    this.deletingPaymentEntryIds.add(entry.id);

    try {
      if (entry.source === 'foundation') {
        await this.removeFoundationPaymentHistoryEntry(entry);
      } else {
        await this.removeSalaryPaymentHistoryEntry(entry);
      }

      this.getAllPayments();
      alert('Entrée supprimée avec succès.');
    } catch (error) {
      console.error("Erreur lors de la suppression de l'entrée de paiement", error);
      alert("Impossible de supprimer cette entrée pour le moment.");
    } finally {
      this.deletingPaymentEntryIds.delete(entry.id);
    }
  }

  private async removeFoundationPaymentHistoryEntry(
    entry: PaymentHistoryEntry
  ): Promise<void> {
    const request = entry.foundationRequest;
    if (!request?.id) {
      throw new Error('Demande Fondation introuvable.');
    }

    const nextRequests = this.foundationRequests.filter(
      (item) => item.id !== request.id
    );
    await this.persistFoundationRequests(nextRequests);

    await Promise.allSettled([
      this.deleteStorageUrlIfPossible(request.invoiceUrl),
      this.deleteStorageUrlIfPossible(request.receiptUrl),
    ]);
  }

  private async removeSalaryPaymentHistoryEntry(
    entry: PaymentHistoryEntry
  ): Promise<void> {
    if (!this.employee?.uid || !entry.rawKey) {
      throw new Error('Paiement employé introuvable.');
    }

    const sourceIndex = entry.sourceIndex ?? -1;
    const nextPayments = { ...(this.employee.payments || {}) };
    delete nextPayments[entry.rawKey];

    const currentInvoices = [...(this.employee.paymentsPicturePath || [])];
    const currentReceipts = [...(this.employee.receipts || [])];
    const invoiceUrl = sourceIndex >= 0 ? currentInvoices[sourceIndex] : '';
    const receiptUrl = sourceIndex >= 0 ? currentReceipts[sourceIndex] : '';
    const nextInvoices = this.removeArrayIndex(currentInvoices, sourceIndex);
    const nextReceipts = this.removeArrayIndex(currentReceipts, sourceIndex);

    const updates: Partial<Employee> = {
      payments: nextPayments,
      paymentsPicturePath: nextInvoices,
      receipts: nextReceipts,
    };

    await this.data.updateEmployeeTopLevelFieldsForUser(
      this.auth.currentUser.uid,
      this.employee.uid,
      updates
    );

    this.employee.payments = nextPayments;
    this.employee.paymentsPicturePath = nextInvoices;
    this.employee.receipts = nextReceipts;

    await Promise.allSettled([
      this.deleteStorageUrlIfPossible(invoiceUrl),
      this.deleteStorageUrlIfPossible(receiptUrl),
    ]);
  }

  private removeArrayIndex<T>(items: T[], index: number): T[] {
    if (!Number.isInteger(index) || index < 0 || index >= items.length) {
      return items;
    }

    return items.filter((_, itemIndex) => itemIndex !== index);
  }

  togglePaymentCheckVisible() {
    this.paymentCheckVisible =
      this.paymentCheckVisible === 'true' ? 'false' : 'true';
  }
  updatePerformanceGraphics(range: number) {
    if (!this.employee) {
      this.performanceMaxRange = 0;
      this.maxRange = 0;
      this.graphPerformance = this.createEmptyPerformanceGraph();
      return;
    }

    const series = this.buildPerformanceMonthSeries();
    this.performanceMaxRange = series.length;
    this.maxRange = series.length;
    const targetRange =
      range > 0 ? Math.min(range, series.length) : series.length;
    const selected = series.slice(Math.max(series.length - targetRange, 0));

    if (!selected.length) {
      this.recentPerformanceDates = [];
      this.recentPerformanceNumbers = [];
      this.performanceGraphLabels = [];
      this.performanceGraphValues = [];
      this.graphPerformance = this.createEmptyPerformanceGraph();
      return;
    }

    this.recentPerformanceDates = selected.map((point) => point.key);
    this.recentPerformanceNumbers = selected.map((point) => point.value);
    this.performanceGraphLabels = selected.map((point) =>
      this.formatMonthYearLabel(point.key)
    );
    this.performanceGraphValues = this.recentPerformanceNumbers.map((value) =>
      Number.isFinite(value) ? (this.usesVerifierSitePerformance ? value : Math.round(value * 100) / 100) : 0
    );

    if (this.isAmountPerformanceMode) {
      const amountValues = selected.map((point) =>
        point.source === 'amount' ? point.value : null
      );
      const amountColors = selected.map((point) =>
        point.source === 'amount'
          ? this.colorForPerf(point.value)
          : 'rgba(0,0,0,0)'
      );
      const traces: PerformanceBarTrace[] = [];
      if (amountValues.some((value) => value !== null)) {
        traces.push({
          x: this.performanceGraphLabels,
          y: amountValues,
          type: 'bar',
          name: 'Performance actuelle',
          hovertemplate: '<b>%{y:.1f}%</b><extra></extra>',
          marker: {
            color: amountColors,
            line: { color: amountColors, width: 1 },
          },
        });
      }
      this.graphPerformance = {
        data: traces,
        layout: this.createPerformanceLayout(this.performanceGraphLabels),
      };
    } else {
      const valuesAsStrings = this.performanceGraphValues.map(String);
      const fallbackColor = valuesAsStrings.length
        ? this.compute.findColor(valuesAsStrings)
        : this.compute.colorPositive;
      const barColors = this.performanceGraphValues.length
        ? this.performanceGraphValues.map((value) =>
            this.colorForPerf(Number.isFinite(value) ? value : 0)
          )
        : [fallbackColor];
      this.graphPerformance = {
        data: [
          {
            x: this.performanceGraphLabels,
            y: this.performanceGraphValues,
            type: 'bar',
            ...(this.usesVerifierSitePerformance ? { hovertemplate: '<b>%{y:.0f}%</b><extra></extra>' } : {}),
            marker: {
              color: barColors,
              line: { color: barColors, width: 1 },
            },
          },
        ],
        layout: this.createPerformanceLayout(this.performanceGraphLabels),
      };
    }
    let num = Number(this.performancePercentageMonth);
    let gaugeColor = this.compute.getGradientColor(Number(num));

    this.graphMonthPerformance = {
      data: [
        {
          domain: { x: [0, 1], y: [0, 1] },
          value: num,
          title: {
            text: `Performance ${
              this.time.monthFrenchNames[this.givenMonth - 1]
            } %`,
          },
          type: 'indicator',
          mode: 'gauge+number',
          gauge: {
            axis: { range: [0, 100], tickcolor: gaugeColor }, // Color of the ticks (optional)
            bar: { color: gaugeColor }, // Single color for the gauge bar (needle)
          },
        },
      ],
      layout: {
        margin: { t: 20, b: 20, l: 20, r: 20 }, // Adjust margins
        responsive: true, // Make the chart responsive
      },
    };
  }

  setPerformanceRange(key: PerformanceRangeKey) {
    this.performanceActiveRange = key;
    if (this.isAmountPerformanceMode) void this.loadHistoricalAmountPerformance();
    this.updatePerformanceGraphics(this.rangeValueFromPerformanceKey(key));
  }

  private sliceForRange<T>(
    labels: T[],
    values: string[],
    range: number
  ): [T[], string[]] {
    if (!labels.length) {
      return [[], []];
    }

    const targetRange =
      range > 0 ? Math.min(range, labels.length) : labels.length;
    const startIndex = Math.max(labels.length - targetRange, 0);

    return [labels.slice(startIndex), values.slice(startIndex)];
  }

  private formatMonthYearLabel(key: string): string {
    const [month, year] = key.split('-');
    const monthIndex = Number(month) - 1;
    const monthName =
      this.time.monthFrenchNames?.[monthIndex] ??
      this.time.monthFrenchNames?.[((monthIndex % 12) + 12) % 12] ??
      month;
    return `${monthName} ${year}`.trim();
  }

  private rangeValueFromPerformanceKey(key: PerformanceRangeKey): number {
    return this.performanceRangeMap[key] ?? 0;
  }

  private createPerformanceLayout(categoryLabels: string[] = []) {
    const amountMode = this.isAmountPerformanceMode;
    return {
      title: this.usesVerifierSitePerformance ? 'Performance des sites affectés par mois' : amountMode
        ? 'Performance actuelle par mois'
        : 'Performance % par mois',
      barmode: 'stack',
      showlegend: amountMode && this.isAdminUi,
      legend: amountMode
        ? {
            orientation: 'h',
            x: 0.5,
            xanchor: 'center',
            y: -0.28,
          }
        : undefined,
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      font: { color: '#0f172a' },
      margin: { t: 48, r: 24, l: 48, b: amountMode ? 96 : 64 },
      xaxis: categoryLabels.length
        ? {
            categoryorder: 'array',
            categoryarray: categoryLabels,
          }
        : undefined,
      yaxis: { ticksuffix: '%', rangemode: 'tozero', ...(this.usesVerifierSitePerformance ? { tickformat: '.0f' } : {}) },
    };
  }

  private createEmptyPerformanceGraph(): PerformanceGraph {
    return {
      data: [
        {
          x: [] as string[],
          y: [] as number[],
          type: 'bar',
          marker: { color: this.compute.colorPositive },
        },
      ],
      layout: this.createPerformanceLayout(),
    };
  }

  onImageClick(): void {
    const fileInput = document.getElementById('getFile') as HTMLInputElement;
    fileInput.click();
  }

  async startUpload(event: FileList) {
    const file = event?.item(0);
    console.log('current file data', file);

    if (file?.type.split('/')[0] !== 'image') {
      console.log('unsupported file type');
      return;
    }

    if (file?.size >= 5000000) {
      alert(
        "L'image est trop grande. La taille maximale du fichier est de 5MB"
      );
      return;
    }

    let fileToUpload = file;

    // Check if the image is HEIC format and convert it
    if (file?.type === 'image/heic') {
      try {
        const heic2any = (await import('heic2any')).default;
        const convertedBlob: any = await heic2any({
          blob: file,
          toType: 'image/png',
          quality: 0.7,
        });

        fileToUpload = new File([convertedBlob], `${file.name}.png`, {
          type: 'image/png',
        });
      } catch (error) {
        console.error('Error converting HEIC to PNG:', error);
        return;
      }
    }

    const path = `invoice/${this.employee.firstName}-${this.employee.lastName}-${this.employee.paymentsPicturePath?.length}`;
    console.log('the path', path);

    const uploadTask = await this.storage.upload(path, fileToUpload);
    let url = await uploadTask.ref.getDownloadURL();
    this.currentDownloadUrl = url;
  }

  addPayment() {
    if (this.salaryPaid === '' || this.currentDownloadUrl === '') {
      alert('Remplissez toutes les données');
      return;
    } else if (Number.isNaN(Number(this.salaryPaid))) {
      alert('Entrée incorrecte. Entrez un nombre pour le montant');
      return;
    } else if (Number(this.salaryPaid) <= 0) {
      alert('le montant de paiement doit etre positifs ou plus grand que 0');
      return;
    } else {
      let conf = confirm(
        ` Vous voulez effectué un payment de  ${this.salaryPaid} $ a ${this.employee.firstName}. Voulez-vous quand même continuer ?`
      );
      if (!conf) {
        return;
      }
      this.employee.paymentsPicturePath?.push(this.currentDownloadUrl);
      this.employee.salaryPaid = this.salaryPaid;
      this.data.addPaymentToEmployee(this.employee);
      this.data
        .updateEmployeePaymentPictureData(this.employee)
        .then(() => {})
        .then(() => {
          alert('Employé Paiement ajoutée avec Succès');
        })
        .catch((err) => {
          alert(
            "Une erreur s'est produite lors de l'ajout de Paiment de l'employé . Essayez encore."
          );
          console.log(err);
        });
      this.toggleMakePayment();
    }
  }
  getVacationInProgressDates(): string[] {
    return Object.keys(this.employee.attendance!)
      .filter((date) => this.employee.attendance![date] === 'VP')
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  }

  generateInvoice() {
    this.compute.generateInvoice(this.employee);
  }
  generateInvoiceBonus() {
    this.compute.generateInvoice(this.employee, 'Bonus');
  }

  private hasAttendanceForLabel(label: string): boolean {
    const attendance = this.employee?.attendance || {};
    return Object.keys(attendance).some(
      (key) => this.normalizeLabel(key) === label
    );
  }

  private loadTaskForceAttendanceLocations(month: number, year: number): void {
    this.clearTaskForceAttendanceSubscriptions();
    this.investigationMonthlyPerformanceRequestId += 1;
    this.taskForceAttendanceDaysByWeek = {};
    this.taskForceLocationsByDateLabel = {};
    this.paymentPerformanceScheduleMonthKey = `${year}-${month}`;

    if (!this.shouldShowTaskForceLocationsOnAttendance()) {
      this.updateEmployeePaymentPerformanceLocation();
      this.resetInvestigationMonthlyPerformance();
      return;
    }

    const weekIds = this.taskForceWeekIdsForMonth(month, year);
    this.taskForceAttendanceExpectedWeekIds = new Set(weekIds);
    this.taskForceAttendanceLoadedWeekIds = new Set();

    if (!weekIds.length) {
      this.recomputeInvestigationMonthlyPerformance();
      return;
    }

    weekIds.forEach((weekId) => {
      const sub = this.performance.getTaskForce(weekId).subscribe((doc) => {
        this.taskForceAttendanceDaysByWeek[weekId] = doc?.days ?? {};
        this.taskForceAttendanceLoadedWeekIds.add(weekId);
        this.rebuildTaskForceAttendanceLocations(month, year);
        this.generateAttendanceTable(month, year);
        this.updateEmployeePaymentPerformanceLocation();
        if (this.isTaskForceAttendanceScheduleReady(month, year)) {
          this.recomputeInvestigationMonthlyPerformance();
        }
      });
      this.taskForceAttendanceSubs.push(sub);
    });
  }

  private async recomputeInvestigationMonthlyPerformance(): Promise<void> {
    if (!this.usesInvestigationPaymentPerformance || !this.employee?.uid) {
      this.resetInvestigationMonthlyPerformance();
      return;
    }

    if (!this.allLocations.length) {
      return;
    }

    const month = this.givenMonth;
    const year = this.givenYear;
    if (!this.isTaskForceAttendanceScheduleReady(month, year)) {
      this.applyStoredInvestigationMonthlyPerformance();
      return;
    }

    const requestId = ++this.investigationMonthlyPerformanceRequestId;
    const employeeUid = this.employee.uid;
    const isVerifier = this.usesVerifierSitePerformance;
    const requestIsCurrent = () => requestId === this.investigationMonthlyPerformanceRequestId &&
      employeeUid === this.employee?.uid && month === this.givenMonth && year === this.givenYear;
    const assignments = this.investigationMonthlyAssignments(month, year);
    this.verifierTodayPerformancePercent = null;

    if (!assignments.length) {
      this.investigationMonthlyPerformancePercent = 0;
      this.investigationMonthlyPerformanceWeeks = [];
      this.setPerformancePercentageMonth(0);
      this.updatePerformanceGraphics(
        this.rangeValueFromPerformanceKey(this.performanceActiveRange)
      );
      return;
    }

    // Start independent site reads together. The existing promise cache deduplicates repeat sites.
    const assignmentWeeks = await Promise.all(assignments.map(async (assignment) => {
      const location = this.resolveLocationUserByLabel(assignment.locationName);
      if (!location?.uid) {
        return null;
      }

      const clients = await this.loadInvestigationPerformanceClients(location);
      if (!requestIsCurrent()) {
        return null;
      }

      const range = this.assignmentPerformanceRange(
        assignment.anchorDate,
        month,
        year
      );

      if (!range || range.start > range.end) {
        return null;
      }

      const { paidFc, expectedFc, daysIncluded } =
        this.computeLocationPerformanceForDateRange(
          location,
          clients,
          range.start,
          range.end
        );

      if (expectedFc <= 0 && (!isVerifier || paidFc <= 0)) {
        return null;
      }

      const percent = expectedFc > 0 ? (paidFc / expectedFc) * 100 : 0;
      return {
        weekId: assignment.weekId,
        weekLabel: this.formatAssignmentWeekLabel(range.start, range.end),
        locationName: location.firstName || location.email || assignment.locationName,
        percent: isVerifier ? percent : Math.round(Math.min(100, percent) * 100) / 100,
        paidFc,
        expectedFc,
        daysIncluded,
        currentWeek: range.currentWeek,
      };
    }));
    if (!requestIsCurrent()) return;
    const weeks = assignmentWeeks.filter((week): week is InvestigationPerformanceWeek => week !== null);
    if (isVerifier) this.refreshVerifierTodayPerformance();

    const percent = isVerifier
      ? summarizeVerifierPerformance(weeks).percent ?? 0
      : weeks.length
      ? weeks.reduce((sum, week) => sum + week.percent, 0) / weeks.length
      : 0;

    if (!weeks.length) {
      this.investigationMonthlyPerformancePercent = 0;
      this.investigationMonthlyPerformanceWeeks = [];
      this.setPerformancePercentageMonth(0);
      this.updatePerformanceGraphics(
        this.rangeValueFromPerformanceKey(this.performanceActiveRange)
      );
      return;
    }

    this.applyInvestigationMonthlyPerformance({
      month,
      year,
      percent: isVerifier ? percent : Math.round(percent * 100) / 100,
      updatedAt: new Date().toISOString(),
      weeks,
    });
  }

  private resetInvestigationMonthlyPerformance(): void {
    this.investigationMonthlyPerformanceRequestId += 1;
    this.investigationMonthlyPerformancePercent = 0;
    this.investigationMonthlyPerformanceWeeks = [];
    this.verifierTodayPerformancePercent = null;
    this.lastSavedInvestigationPerformanceSignature = '';
    this.updatePerformanceGraphics(
      this.rangeValueFromPerformanceKey(this.performanceActiveRange)
    );
  }

  private applyInvestigationMonthlyPerformance(
    monthly: InvestigationPerformanceMonth
  ): void {
    this.investigationMonthlyPerformancePercent = monthly.percent;
    this.investigationMonthlyPerformanceWeeks = monthly.weeks;
    this.setPerformancePercentageMonth(monthly.percent);

    const key = this.performanceMonthKey(monthly.month, monthly.year);
    const currentHistory = this.employee.investigationPerformanceMonthly || {};
    const currentSignature = this.investigationMonthlyPerformanceSignature(
      key,
      currentHistory[key]
    );
    const nextSignature = this.investigationMonthlyPerformanceSignature(
      key,
      monthly
    );
    const nextHistory = {
      ...currentHistory,
      [key]: monthly,
    };
    this.employee.investigationPerformanceMonthly = nextHistory;
    this.updatePerformanceGraphics(
      this.rangeValueFromPerformanceKey(this.performanceActiveRange)
    );
    if (currentSignature !== nextSignature) {
      this.saveInvestigationMonthlyPerformanceIfChanged(key, monthly);
    }
  }

  private saveInvestigationMonthlyPerformanceIfChanged(
    key: string,
    monthly: InvestigationPerformanceMonth
  ): void {
    if (!this.employee?.uid) {
      return;
    }

    const signature = this.investigationMonthlyPerformanceSignature(key, monthly);

    if (signature === this.lastSavedInvestigationPerformanceSignature) {
      return;
    }

    this.lastSavedInvestigationPerformanceSignature = signature;
    this.data
      .updateEmployeeField(
        this.employee.uid,
        'investigationPerformanceMonthly',
        this.employee.investigationPerformanceMonthly || {}
      )
      .catch((error) => {
        console.error(
          'Impossible de sauvegarder la performance investigation',
          error
        );
        this.lastSavedInvestigationPerformanceSignature = '';
      });
  }

  private investigationMonthlyPerformanceSignature(
    key: string,
    monthly?: InvestigationPerformanceMonth
  ): string {
    if (!monthly) {
      return '';
    }

    return JSON.stringify({
      key,
      percent: Number(monthly.percent) || 0,
      weeks: (monthly.weeks || []).map((week) => ({
        weekId: week.weekId,
        locationName: week.locationName,
        percent: Number(week.percent) || 0,
        paidFc: Number(week.paidFc) || 0,
        expectedFc: Number(week.expectedFc) || 0,
        daysIncluded: Number(week.daysIncluded) || 0,
      })),
    });
  }

  private investigationMonthlyAssignments(
    month: number,
    year: number
  ): { weekId: string; locationName: string; anchorDate: Date }[] {
    const employeeUid = this.employee?.uid;
    if (!employeeUid) {
      return [];
    }

    const today = this.usesVerifierSitePerformance ? amountPerformanceBusinessDate() : new Date();
    today.setHours(0, 0, 0, 0);
    const assignments = new Map<
      string,
      { weekId: string; locationName: string; anchorDate: Date }
    >();

    Object.entries(this.taskForceAttendanceDaysByWeek).forEach(
      ([weekId, days]) => {
        Object.entries(days || {}).forEach(([isoDay, rawEntries]) => {
          const day = this.localDateFromIsoDay(isoDay);
          if (
            !day ||
            day.getFullYear() !== year ||
            day.getMonth() + 1 !== month ||
            day > today
          ) {
            return;
          }

          this.taskForceEntriesFromDayValue(rawEntries).forEach((entry) => {
            if (!(entry.employees || []).includes(employeeUid)) {
              return;
            }

            const locationName = entry.loc.trim();
            if (!locationName) {
              return;
            }

            const key = `${weekId}:${this.slugLocation(locationName)}`;
            const existing = assignments.get(key);
            if (!existing || day < existing.anchorDate) {
              assignments.set(key, {
                weekId,
                locationName,
                anchorDate: new Date(day),
              });
            }
          });
        });
      }
    );

    return Array.from(assignments.values()).sort(
      (a, b) => a.anchorDate.getTime() - b.anchorDate.getTime()
    );
  }

  private assignmentPerformanceRange(
    anchorDate: Date,
    month: number,
    year: number
  ): { start: Date; end: Date; currentWeek: boolean } | null {
    const { start, end } = this.getWeekBounds(this.formatDateKey(anchorDate));
    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 0);
    const today = this.usesVerifierSitePerformance ? amountPerformanceBusinessDate() : new Date();
    today.setHours(0, 0, 0, 0);

    const scopedStart = new Date(
      Math.max(start.getTime(), monthStart.getTime())
    );
    const scopedEnd = new Date(
      Math.min(end.getTime(), monthEnd.getTime(), today.getTime())
    );

    if (scopedStart > scopedEnd) {
      return null;
    }

    return {
      start: scopedStart,
      end: scopedEnd,
      currentWeek: today >= start && today <= end,
    };
  }

  private async loadInvestigationPerformanceClients(
    location: User
  ): Promise<Client[]> {
    if (!location.uid) {
      return [];
    }

    const cached = this.investigationPerformanceClientsCache.get(location.uid);
    if (cached) {
      return cached;
    }

    const existingPromise = this.investigationPerformanceClientsPromises.get(
      location.uid
    );
    if (existingPromise) {
      return existingPromise;
    }

    const promise = firstValueFrom(this.auth.getClientsOfAUser(location.uid)).then(
      (data) => {
        const clients = Array.isArray(data)
          ? (data.filter(Boolean) as Client[]).map((client) => ({
              ...client,
              locationName: location.firstName || location.email || 'Site',
              locationOwnerId: location.uid,
            }))
          : [];
        this.investigationPerformanceClientsCache.set(location.uid!, clients);
        this.investigationPerformanceClientsPromises.delete(location.uid!);
        return clients;
      }
    );

    this.investigationPerformanceClientsPromises.set(location.uid, promise);
    return promise;
  }

  private computeLocationPerformanceForDateRange(
    location: User,
    clients: Client[],
    start: Date,
    end: Date
  ): { paidFc: number; expectedFc: number; daysIncluded: number } {
    let paidFc = 0;
    let expectedFc = 0;
    let daysIncluded = 0;
    const cursor = new Date(start);

    while (cursor <= end) {
      const dateKey = this.formatDateKey(cursor);
      paidFc += this.computeDailyPaymentTotalForUser(location, dateKey);
      expectedFc += this.computeDailyExpectedTotalForClients(clients, dateKey);
      daysIncluded += 1;
      cursor.setDate(cursor.getDate() + 1);
    }

    return { paidFc, expectedFc, daysIncluded };
  }

  private refreshVerifierTodayPerformance(): void {
    // Use the same cached site data as the month calculation, never another Firestore read.
    const date = amountPerformanceBusinessDate();
    const dateKey = this.formatDateKey(date);
    const totals: Array<{ paidFc: number; expectedFc: number }> = [];
    for (const label of this.taskForceLocationsByDateLabel[dateKey] || []) {
      const location = this.resolveLocationUserByLabel(label);
      const clients = location?.uid && this.investigationPerformanceClientsCache.get(location.uid);
      if (!location || !clients) {
        this.verifierTodayPerformancePercent = null;
        return;
      }
      totals.push(this.computeLocationPerformanceForDateRange(location, clients, date, date));
    }
    this.verifierTodayPerformancePercent = summarizeVerifierPerformance(totals).percent;
  }

  private formatAssignmentWeekLabel(start: Date, end: Date): string {
    return `${this.formatWeekDate(start)} - ${this.formatWeekDate(end)}`;
  }

  private performanceMonthKey(month: number, year: number): string {
    return `${month}-${year}`;
  }

  private clearTaskForceAttendanceSubscriptions(): void {
    this.taskForceAttendanceSubs.forEach((sub) => sub.unsubscribe());
    this.taskForceAttendanceSubs = [];
    this.taskForceAttendanceExpectedWeekIds = new Set();
    this.taskForceAttendanceLoadedWeekIds = new Set();
  }

  private isTaskForceAttendanceScheduleReady(month: number, year: number): boolean {
    if (!this.shouldShowTaskForceLocationsOnAttendance()) {
      return true;
    }

    if (this.paymentPerformanceScheduleMonthKey !== `${year}-${month}`) {
      return false;
    }

    if (!this.taskForceAttendanceExpectedWeekIds.size) {
      return true;
    }

    return Array.from(this.taskForceAttendanceExpectedWeekIds).every((weekId) =>
      this.taskForceAttendanceLoadedWeekIds.has(weekId)
    );
  }

  private shouldShowTaskForceLocationsOnAttendance(): boolean {
    const role = this.normalizeInvestigationRoleName(this.employee?.role);
    return this.investigationPaymentPerformanceRoles.has(role);
  }

  private normalizeRoleName(value?: string): string {
    return (value || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  private normalizeInvestigationRoleName(value?: string): string {
    return this.normalizeRoleName(value)
      .replace(/\bpoyvalant\b/g, 'polyvalent')
      .replace(/\bpolyvalant\b/g, 'polyvalent');
  }

  private taskForceWeekIdsForMonth(month: number, year: number): string[] {
    const first = new Date(year, month - 1, 1);
    const last = new Date(year, month, 0);
    const ids = new Set<string>();

    for (let date = new Date(first); date <= last; date.setDate(date.getDate() + 1)) {
      ids.add(this.isoWeekIdForDate(date));
    }

    return Array.from(ids);
  }

  private rebuildTaskForceAttendanceLocations(month: number, year: number): void {
    const employeeUid = this.employee?.uid;
    const next: Record<string, string[]> = {};
    if (!employeeUid) {
      this.taskForceLocationsByDateLabel = next;
      return;
    }

    Object.values(this.taskForceAttendanceDaysByWeek).forEach((days) => {
      Object.entries(days || {}).forEach(([isoDay, rawEntries]) => {
        const day = this.localDateFromIsoDay(isoDay);
        if (
          !day ||
          day.getFullYear() !== year ||
          day.getMonth() + 1 !== month
        ) {
          return;
        }

        const matchingLocations = this.taskForceEntriesFromDayValue(rawEntries)
          .filter((entry) => (entry.employees || []).includes(employeeUid))
          .map((entry) => entry.loc.trim())
          .filter(Boolean);

        if (!matchingLocations.length) {
          return;
        }

        const label = `${month}-${day.getDate()}-${year}`;
        next[label] = Array.from(
          new Set([...(next[label] || []), ...matchingLocations])
        );
      });
    });

    this.taskForceLocationsByDateLabel = next;
  }

  private taskForceEntriesFromDayValue(value: unknown): TaskForceScheduleEntry[] {
    if (!value) return [];

    if (Array.isArray(value)) {
      return value
        .map((entry) => ({
          loc: (entry?.loc || '').toString(),
          employees: Array.isArray(entry?.employees) ? entry.employees : [],
        }))
        .filter((entry) => entry.loc);
    }

    if (typeof value === 'string') {
      return [{ loc: value, employees: [] }];
    }

    return Object.values(
      value as Record<string, { loc: string; employees: string[] }>
    )
      .map((entry) => ({
        loc: (entry?.loc || '').toString(),
        employees: Array.isArray(entry?.employees) ? entry.employees : [],
      }))
      .filter((entry) => entry.loc);
  }

  private taskForceLocationLabelForDay(dateLabel: string): string {
    const locations = this.taskForceLocationsByDateLabel[dateLabel] || [];
    if (!locations.length) {
      return '';
    }

    return locations.length === 1
      ? locations[0]
      : locations.slice(0, 2).join(', ') +
          (locations.length > 2 ? ` +${locations.length - 2}` : '');
  }

  private resolveLocationUserByLabel(label: string): User | undefined {
    const targetSlug = this.slugLocation(label);
    if (!targetSlug) {
      return undefined;
    }

    return this.allLocations.find((location) => {
      const locationLabel = (location.firstName || location.email || 'Site').trim();
      return this.slugLocation(locationLabel) === targetSlug;
    });
  }

  private slugLocation(value: string): string {
    return (value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  private isoWeekIdForDate(date: Date): string {
    const target = new Date(date);
    target.setHours(0, 0, 0, 0);
    target.setDate(target.getDate() + 3 - ((target.getDay() + 6) % 7));
    const week1 = new Date(target.getFullYear(), 0, 4);
    const week = 1 + Math.round(
      ((target.getTime() - week1.getTime()) / 86400000 -
        3 +
        ((week1.getDay() + 6) % 7)) /
        7
    );
    return `${date.getFullYear()}-W${String(week).padStart(2, '0')}`;
  }

  private localDateFromIsoDay(isoDay: string): Date | null {
    const [year, month, day] = isoDay.split('-').map(Number);
    if (!year || !month || !day) {
      return null;
    }

    return new Date(year, month - 1, day);
  }

  generateAttendanceTable(month: number, year: number) {
    const tableBody = document.getElementById('attendance-body');
    // Ensure the element exists before proceeding
    if (!tableBody) {
      console.warn("Element with ID 'attendance-body' not found in the DOM.");
      return;
    }
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDayIndex = new Date(year, month - 1, 1).getDay();

    tableBody!.innerHTML = '';

    let date = 1;
    for (let i = 0; i < 6; i++) {
      // Maximum 6 rows to cover all days
      const row = document.createElement('tr');

      for (let j = 0; j < 7; j++) {
        const cell = document.createElement('td');
        if (i === 0 && j < firstDayIndex) {
          // Add empty cells for days before the 1st of the month
          cell.classList.add('not-filled');
          cell.innerHTML = '';
        } else if (date > daysInMonth) {
          // Add empty cells for days after the last day of the month
          cell.classList.add('bg-gray-200', 'p-16');
          cell.innerHTML = '';
        } else {
          // Build a date string that matches the beginning of the keys
          const dateStr = `${month}-${date}-${year}`;
          const latestAttendance = this.getLatestAttendanceForLabel(dateStr);
          const matchedKey = latestAttendance.key;
          const attendance = latestAttendance.status || undefined;
          const keyUsed = matchedKey ?? dateStr;
          const dateLabel = dateStr;
          if (this.auth.isAdmninistrator) {
            cell.classList.add('cursor-pointer');
            cell.addEventListener('click', () =>
              this.onAttendanceCellClick(keyUsed, attendance, 'admin')
            );
          } else if (!attendance) {
            cell.classList.add('cursor-pointer');
            cell.addEventListener('click', () =>
              this.onAttendanceCellClick(dateLabel, undefined, 'employee')
            );
          }
          if (attendance) {
            // Extract hours and minutes from the matched key if available.
            const time = matchedKey!.split('-').slice(3, 5).join(':'); // e.g., "18:54" format

            if (attendance === 'P') {
              cell.classList.add(
                'bg-green-600',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Présent${
                time ? `<br><span class="small-time">${time}</span>` : ''
              }`;
            } else if (attendance === 'A') {
              cell.classList.add(
                'bg-red-600',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Absent${
                time ? `<br><span class="small-time">${time}</span>` : ''
              }`;
            } else if (attendance === 'VP') {
              cell.classList.add(
                'bg-blue-600',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Vacance En Cours...`;
            } else if (attendance === 'V') {
              cell.classList.add(
                'bg-yellow-400',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Vacance`;
            } else if (attendance === 'F') {
              cell.classList.add(
                'bg-rose-700',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Anomalie${
                time ? `<br><span class="small-time">${time}</span>` : ''
              }`;
            } else if (attendance === 'L') {
              cell.classList.add(
                'bg-orange-600',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Retard${
                time ? `<br><span class="small-time">${time}</span>` : ''
              }`;
            } else if (attendance === 'N') {
              cell.classList.add(
                'bg-gray-400',
                'border',
                'border-black',
                'text-white'
              );
              cell.innerHTML = `${date}<br>Néant${
                time ? `<br><span class="small-time">${time}</span>` : ''
              }`;
            }
          } else {
            // Default cell styling for days with no attendance data
            cell.classList.add('border', 'border-black', 'p-4');
            cell.innerHTML = date.toString();
          }
          const taskForceLocationLabel =
            this.taskForceLocationLabelForDay(dateLabel);
          if (taskForceLocationLabel) {
            const locationBadge = document.createElement('div');
            locationBadge.className = 'attendance-location-badge';
            locationBadge.textContent = taskForceLocationLabel;
            locationBadge.title = `Lieu d'affectation: ${taskForceLocationLabel}`;
            cell.appendChild(locationBadge);
          }
          // If an attachment exists for this date, append a small icon
          const att = this.findAttachmentForDay(dateLabel);
          if (att) {
            const btn = document.createElement('button');
            btn.className =
              'inline-flex items-center justify-center ml-1 mt-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white ring-1 ring-black/10';
            btn.title = 'Voir la pièce jointe';
            btn.innerHTML = '📷'; // replace with an <svg> if you prefer
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation(); // don't trigger cell click (admin edit)
              this.openAttachmentViewer(att, dateLabel);
            });
            cell.appendChild(btn);
          }

          date++;
        }
        row.appendChild(cell);
      }

      tableBody!.appendChild(row);

      if (date > daysInMonth) {
        break;
      }
    }
  }

  get attendanceMonthSummary(): AttendanceMonthSummary {
    return this.buildAttendanceMonthSummary(this.givenMonth, this.givenYear);
  }

  private buildAttendanceMonthSummary(
    month: number,
    year: number
  ): AttendanceMonthSummary {
    const nowKin = this.kinParts(new Date());
    const monthDelta = year * 12 + month - (nowKin.y * 12 + nowKin.m);
    const daysInMonth = new Date(year, month, 0).getDate();
    const daysConsidered =
      monthDelta < 0 ? daysInMonth : monthDelta === 0 ? nowKin.d : 0;

    const counts: Record<AttendanceStateCode, number> = {
      '': 0,
      P: 0,
      A: 0,
      L: 0,
      V: 0,
      VP: 0,
      N: 0,
      F: 0,
    };

    let eligibleDays = 0;

    for (let day = 1; day <= daysConsidered; day++) {
      if (this.isSunday(month, day, year)) continue;
      eligibleDays += 1;
      const status = this.getLatestAttendanceForLabel(`${month}-${day}-${year}`)
        .status;
      if (!status) continue;
      counts[status] += 1;
    }

    const recordedDays =
      counts.P + counts.A + counts.L + counts.V + counts.VP + counts.N + counts.F;
    const monthLabel =
      this.time.monthFrenchNames?.[month - 1] || `Mois ${month}`;

    return {
      monthLabel,
      scopeLabel:
        monthDelta === 0
          ? `Jusqu’au ${nowKin.d} ${monthLabel}`
          : monthDelta < 0
            ? 'Mois complet'
            : 'Aucun jour à résumer pour le moment',
      daysConsidered: eligibleDays,
      recordedDays,
      missingDays: Math.max(eligibleDays - recordedDays, 0),
      confirmedPresenceDays: counts.P + counts.L,
      presentDays: counts.P,
      lateDays: counts.L,
      absentDays: counts.A,
      items: [
        {
          code: 'P',
          label: 'Présent',
          count: counts.P,
          toneClasses:
            'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-400/20',
        },
        {
          code: 'L',
          label: 'Retard',
          count: counts.L,
          toneClasses:
            'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-400/20',
        },
        {
          code: 'A',
          label: 'Absent',
          count: counts.A,
          toneClasses:
            'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-200 dark:ring-rose-400/20',
        },
        {
          code: 'N',
          label: 'Néant',
          count: counts.N,
          toneClasses:
            'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-500/10 dark:text-slate-200 dark:ring-slate-400/20',
        },
        {
          code: 'V',
          label: 'Vacance',
          count: counts.V,
          toneClasses:
            'bg-yellow-50 text-yellow-700 ring-yellow-200 dark:bg-yellow-500/10 dark:text-yellow-200 dark:ring-yellow-400/20',
        },
        {
          code: 'VP',
          label: 'Vacance en cours',
          count: counts.VP,
          toneClasses:
            'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-200 dark:ring-sky-400/20',
        },
        {
          code: 'F',
          label: 'Anomalie',
          count: counts.F,
          toneClasses:
            'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200 dark:bg-fuchsia-500/10 dark:text-fuchsia-200 dark:ring-fuchsia-400/20',
        },
        {
          code: 'missing',
          label: 'Sans statut',
          count: Math.max(daysConsidered - recordedDays, 0),
          toneClasses:
            'bg-white text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700',
        },
      ],
    };
  }

  private getLatestAttendanceForLabel(baseLabel: string): {
    key?: string;
    status: AttendanceStateCode;
  } {
    return (
      this.getAttendanceIndex().statusByDay.get(baseLabel) || { status: '' }
    );
  }

  private foundationCountedDaysForMonth(
    month: number,
    year: number,
    mode: FoundationAttendanceRuleCountMode
  ): number {
    const attendanceIndex = this.getAttendanceIndex();
    const monthKey = `${year}-${month}`;
    return mode === 'marked_workday'
      ? attendanceIndex.markedWorkdaysByMonth.get(monthKey) || 0
      : attendanceIndex.presentDaysByMonth.get(monthKey) || 0;
  }

  private getAttendanceIndex(): {
    version: string;
    statusByDay: Map<string, { key?: string; status: AttendanceStateCode }>;
    presentDaysByMonth: Map<string, number>;
    markedWorkdaysByMonth: Map<string, number>;
  } {
    const attendance = (this.employee?.attendance || {}) as Record<
      string,
      string | undefined
    >;
    const keys = Object.keys(attendance);

    if (
      this.attendanceIndexCache &&
      this.attendanceIndexCache.source === attendance &&
      this.attendanceIndexCache.revision === this.attendanceRuleRevision &&
      this.attendanceIndexCache.size === keys.length
    ) {
      return this.attendanceIndexCache;
    }

    const statusWithSeconds = new Map<
      string,
      { key?: string; status: AttendanceStateCode; seconds: number }
    >();
    const presentDaysByMonth = new Map<string, number>();
    const markedWorkdaysByMonth = new Map<string, number>();

    keys.forEach((key) => {
      const rawStatus = attendance[key];
      const status = this.isAttendanceStateCode(rawStatus) ? rawStatus : '';
      const normalizedLabel = this.normalizeLabel(key);
      const seconds = this.attendanceKeySeconds(key);
      const existing = statusWithSeconds.get(normalizedLabel);

      if (!existing || seconds > existing.seconds) {
        statusWithSeconds.set(normalizedLabel, { key, status, seconds });
      }
    });

    const statusByDay = new Map<string, { key?: string; status: AttendanceStateCode }>();
    statusWithSeconds.forEach(({ key, status }, normalizedLabel) => {
      statusByDay.set(normalizedLabel, { key, status });
      if (status !== 'P' && status !== 'L' && status !== 'V' && status !== 'VP') {
        return;
      }

      const [month, day, year] = normalizedLabel
        .split('-')
        .map((part) => Number(part));
      if (!month || !day || !year || this.isSunday(month, day, year)) return;

      const monthKey = `${year}-${month}`;
      markedWorkdaysByMonth.set(
        monthKey,
        (markedWorkdaysByMonth.get(monthKey) || 0) + 1
      );
      if (status === 'P') {
        presentDaysByMonth.set(
          monthKey,
          (presentDaysByMonth.get(monthKey) || 0) + 1
        );
      }
    });

    this.attendanceIndexBuildId += 1;
    this.attendanceIndexCache = {
      source: attendance,
      revision: this.attendanceRuleRevision,
      size: keys.length,
      version: `${this.attendanceIndexBuildId}`,
      statusByDay,
      presentDaysByMonth,
      markedWorkdaysByMonth,
    };

    return this.attendanceIndexCache;
  }

  private normalizeFoundationAttendanceRuleCountMode(
    value: unknown
  ): FoundationAttendanceRuleCountMode {
    return value === 'marked_workday' ? 'marked_workday' : 'present';
  }

  private invalidateAttendanceRuleCaches(): void {
    this.attendanceRuleRevision += 1;
    this.attendanceIndexCache = null;
    this.foundationAutomaticAttendanceCacheKey = '';
    this.foundationAutomaticAttendanceCache = [];
  }

  private attendanceKeySeconds(key: string): number {
    const parts = key.split('-');
    const hh = Number(parts[3] || 0);
    const mm = Number(parts[4] || 0);
    const ss = Number(parts[5] || 0);
    return hh * 3600 + mm * 60 + ss;
  }

  private isSunday(month: number, day: number, year: number): boolean {
    return new Date(year, month - 1, day).getDay() === 0;
  }

  private isAttendanceStateCode(value: unknown): value is AttendanceStateCode {
    return ['P', 'A', 'L', 'V', 'VP', 'N', 'F', ''].includes(
      String(value ?? '')
    );
  }

  private resolveAttendanceTargetDate(mode: 'today' | 'yesterday'): Date {
    const now = new Date();
    // Get current date parts in Kinshasa timezone
    const kinPartsNow = this.kinParts(now);

    if (mode === 'yesterday') {
      // Calculate yesterday's date parts in Kinshasa timezone
      let y = kinPartsNow.y;
      let m = kinPartsNow.m;
      let d = kinPartsNow.d - 1;

      // Handle day rollover
      if (d < 1) {
        m -= 1;
        if (m < 1) {
          m = 12;
          y -= 1;
        }
        // Get the last day of the previous month
        d = new Date(y, m, 0).getDate();
      }

      // Create a Date object at noon UTC for the target day
      // This ensures that when converted to any timezone, it will still be the correct day
      // Kinshasa is UTC+1, so noon UTC = 1pm Kinshasa, safely in the middle of the day
      return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    }

    // For today, create a date at noon UTC for today in Kinshasa timezone
    return new Date(
      Date.UTC(kinPartsNow.y, kinPartsNow.m - 1, kinPartsNow.d, 12, 0, 0)
    );
  }

  private dateToMonthDayYear(d: Date): string {
    const parts = this.kinParts(d);
    return `${parts.m}-${parts.d}-${parts.y}`;
  }

  private isoFromKinDate(d: Date): string {
    const parts = this.kinParts(d);
    const mm = String(parts.m).padStart(2, '0');
    const dd = String(parts.d).padStart(2, '0');
    return `${parts.y}-${mm}-${dd}`;
  }

  private buildLabelForTarget(targetDay: Date, takenAt?: Date): string {
    const dayParts = this.kinParts(targetDay);
    const timeParts = takenAt ? this.kinParts(takenAt) : dayParts;
    const mm = String(dayParts.m);
    const dd = String(dayParts.d);
    const yyyy = String(dayParts.y);
    const hh = String(timeParts.hh).padStart(2, '0');
    const mn = String(timeParts.mm).padStart(2, '0');
    const ss = String(timeParts.ss).padStart(2, '0');
    return `${mm}-${dd}-${yyyy}-${hh}-${mn}-${ss}`;
  }

  private hasConfirmedPresenceForDay(targetDay: Date): boolean {
    if (!this.employee?.attendance) return false;
    const baseLabel = this.dateToMonthDayYear(targetDay);
    return Object.entries(this.employee.attendance).some(([key, value]) => {
      if (value !== 'P' && value !== 'L') return false;
      return this.normalizeLabel(key) === baseLabel;
    });
  }

  get attendanceModalDateLabel(): string {
    const mdY = this.dateToMonthDayYear(this.attendanceTargetDate);
    return this.time.convertDateToDayMonthYear(mdY);
  }

  get attendanceCutoffLabel(): string {
    const { hour, minute } = this.getCutoffFor(this.attendanceTargetDate);
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  get shouldShowYesterdayPresence(): boolean {
    const target = this.resolveAttendanceTargetDate('yesterday');
    return !this.hasConfirmedPresenceForDay(target);
  }

  get currentAttendanceAttachment(): any | null {
    const target = this.attendanceTargetDate || new Date();
    return this.findAttachmentForDay(this.dateToMonthDayYear(target));
  }

  private openAttendanceModal(mode: 'today' | 'yesterday') {
    this.attendanceMode = mode;
    this.attendanceTargetDate = this.resolveAttendanceTargetDate(mode);
    this.clearAttachment(this.employee);
    this.displayAttendance = true;
  }

  closeAttendanceModal() {
    if (!this.displayAttendance) return;
    this.displayAttendance = false;
    this.clearAttachment(this.employee);
    this.attendanceMode = 'today';
    this.attendanceTargetDate = this.resolveAttendanceTargetDate('today');
    this.attendance = '';
  }

  toggleAttendance(mode: 'today' | 'yesterday' = 'today') {
    if (this.displayAttendance) {
      if (this.attendanceMode === mode) {
        this.closeAttendanceModal();
      } else {
        this.openAttendanceModal(mode);
      }
      return;
    }
    this.openAttendanceModal(mode);
  }
  async updateEmployeeBonusInfoAndSignCheck() {
    // Update bonus amounts
    this.employee.bonusPercentage = this.bonusPercentage.toString();
    this.employee.bonusAmount = this.bonusAmount.toString();
    this.employee.bonusSignNote = (this.bonusSignNote || '').trim();
    this.employee.bestTeamBonusAmount = this.bestTeamBonusAmount.toString();
    this.employee.bestEmployeeBonusAmount =
      this.bestEmployeeBonusAmount.toString();
    this.employee.bestManagerBonusAmount =
      this.bestManagerBonusAmount.toString();
    this.toggle('isLoading');

    try {
      this.computeTotalBonusAmount(); // Recalculate total bonus after update
      await this.data.updateEmployeeBonusInfo(this.employee);
      const blob = await this.compute.generateBonusCheck(
        this.employee,
        'Bonus'
      );

      if (!blob) {
        throw new Error(
          "La génération du reçu de bonus a échoué. Merci d'essayer de nouveau."
        );
      }

      await this.uploadBonusCheck(blob, this.employee, 'bonus');

      await this.data.toggleEmployeeCheckVisibility(this.employee);
      this.checkVisible = this.checkVisible === 'true' ? 'false' : 'true';
      this.employee.checkVisible = this.checkVisible;

      alert('Bonus signé avec succès');
    } catch (err) {
      console.error('Erreur lors de la signature du bonus', err);
      const message =
        err instanceof Error
          ? err.message
          : "Une erreur s'est produite lors de la signature du bonus. Réessayez.";
      alert(message);
    } finally {
      this.toggleBonus();
      this.toggle('isLoading');
    }
  }
  async updateEmployeePaymentInfo() {
    this.setPaymentInfo();
    try {
      await this.data.updateEmployeePaymentInfo(this.employee);
    } catch (err) {
      alert(err);
    } finally {
      this.togglePayment();
    }
  }

  setPaymentInfo() {
    // Ensure all fields are treated as numbers
    const p = (n: any) => Number(n) || 0;

    this.employee.paymentAmount = p(this.paymentAmount).toString();
    this.employee.paymentAbsent = p(this.paymentAbsent).toString();
    this.employee.paymentNothing = p(this.paymentNothing).toString();
    this.employee.paymentIncreaseYears = p(
      this.paymentIncreaseYears
    ).toString();
    this.employee.paymentBankFee = p(this.paymentBankFee).toString();
    this.employee.paymentLate = p(this.paymentLate).toString();
    this.employee.paymentManualWithdrawal = Math.max(
      p(this.paymentManualWithdrawal),
      0
    ).toString();
    this.employee.paymentManualWithdrawalReason = (
      this.paymentManualWithdrawalReason || ''
    ).trim();
    this.employee.paymentManualAddition = Math.max(
      p(this.paymentManualAddition),
      0
    ).toString();
    this.employee.paymentManualAdditionReason = (
      this.paymentManualAdditionReason || ''
    ).trim();
    this.employee.paymentSignNote = (this.paymentSignNote || '').trim();
    this.employee.paymentConfiguredMonthKey = this.currentPaymentMonthKey();
    this.employee.paymentObjectiveWeekDeductionTotal = p(
      this.paymentObjectiveWeekDeductionTotal
    ).toString();
    this.paymentObjectiveWeekDeductions = this.paymentObjectiveWeekDeductions.map(
      (d) => this.normalizeObjectiveDeduction(d)
    );
    this.employee.paymentObjectiveWeekDeductions =
      this.paymentObjectiveWeekDeductions.map((d) => ({
        start: d.start,
        end: d.end,
        amount: Number(d.amount) || 0,
        weeklyTotalFc: Number(d.weeklyTotalFc) || 0,
        weeklyTargetFc: Number(d.weeklyTargetFc) || 0,
        weeklyDeductionTargetFc:
          Number(d.weeklyDeductionTargetFc) || Number(d.weeklyTargetFc) || 0,
      }));
    this.employee.paymentObjectiveWeekBonusTotal = p(
      this.paymentObjectiveWeekBonusTotal
    ).toString();
    this.paymentObjectiveWeekBonuses = this.paymentObjectiveWeekBonuses.map(
      (bonus) => this.normalizeObjectiveBonus(bonus)
    );
    this.employee.paymentObjectiveWeekBonuses =
      this.paymentObjectiveWeekBonuses.map((bonus) => ({
        start: bonus.start,
        end: bonus.end,
        amount: Number(bonus.amount) || 0,
        weeklyTotalFc: Number(bonus.weeklyTotalFc) || 0,
        weeklyTargetFc: Number(bonus.weeklyTargetFc) || 0,
        weeklyDeductionTargetFc:
          Number(bonus.weeklyDeductionTargetFc) ||
          Number(bonus.weeklyTargetFc) ||
          0,
      }));
    this.employee.paymentObjectiveWeekBonusesManuallyAdjusted =
      this.paymentObjectiveWeekBonusesManuallyAdjusted;
    this.employee.totalPayments = this.computeTotalPayment().toString();
  }
  async updateEmployeePaymentInfoAndSignCheck() {
    this.setPaymentInfo();
    // this.employee.paymentAmount = this.paymentAmount.toString();
    this.toggle('isLoading');
    try {
      await this.data.updateEmployeePaymentInfo(this.employee);
      const blob = await this.compute.generatePaymentCheck(
        { ...employeeForPayrollPeriod(this.employee, this.selectedPaymentMonthKey),
          paymentConfiguredMonthKey: this.selectedPaymentMonthKey },
        'Paiement',
        this.totalPayments.toString(),
        {
          baseSalary: Number(this.paymentAmount) || 0,
          expIncrease: Number(this.paymentIncreaseYears) || 0,
          bankTransfer: Number(this.paymentBankFee) || 0,
          absentDed: Number(this.paymentAbsent) || 0,
          noneDed: Number(this.paymentNothing) || 0,
          late: Number(this.paymentLate) || 0,
          objectiveDed: Number(this.paymentObjectiveWeekDeductionTotal) || 0,
          objectiveWeeks: this.paymentObjectiveWeekDeductions.map((d) => ({
            start: d.start,
            end: d.end,
            amount: Number(d.amount) || 0,
            weeklyTotalFc: Number(d.weeklyTotalFc) || 0,
            weeklyTargetFc: Number(d.weeklyTargetFc) || 0,
            weeklyDeductionTargetFc:
              Number(d.weeklyDeductionTargetFc) ||
              Number(d.weeklyTargetFc) ||
              0,
          })),
          objectiveBonus: Number(this.paymentObjectiveWeekBonusTotal) || 0,
          objectiveBonusWeeks: this.paymentObjectiveWeekBonuses.map((bonus) => ({
            start: bonus.start,
            end: bonus.end,
            amount: Number(bonus.amount) || 0,
            weeklyTotalFc: Number(bonus.weeklyTotalFc) || 0,
            weeklyTargetFc: Number(bonus.weeklyTargetFc) || 0,
            weeklyDeductionTargetFc:
              Number(bonus.weeklyDeductionTargetFc) ||
              Number(bonus.weeklyTargetFc) ||
              0,
          })),
          manualWithdrawal: Math.max(
            Number(this.paymentManualWithdrawal) || 0,
            0
          ),
          manualWithdrawalReason: (
            this.paymentManualWithdrawalReason || ''
          ).trim(),
          manualAddition: Math.max(Number(this.paymentManualAddition) || 0, 0),
          manualAdditionReason: (this.paymentManualAdditionReason || '').trim(),
        }
      );

      if (!blob) {
        throw new Error(
          "La génération du reçu de paiement a échoué. Merci d'essayer de nouveau."
        );
      }

      await this.uploadBonusCheck(blob, this.employee, 'Paiement');

      await this.data.toggleEmployeePaymentCheckVisibility(this.employee);
      this.togglePaymentCheckVisible();
      this.employee.paymentCheckVisible = this.paymentCheckVisible;

      alert('Paiement signé avec succès');
    } catch (err) {
      console.error('Erreur lors de la signature du paiement', err);
      const message =
        err instanceof Error
          ? err.message
          : "Une erreur s'est produite lors de la signature du paiement. Réessayez.";
      alert(message);
    } finally {
      this.togglePayment();
      this.toggle('isLoading');
    }
  }

  private normalizeContractRole():
    | 'Manager'
    | 'Agent Marketing'
    | 'Manager Regionale'
    | 'Auditrice' {
    const role = (this.employee.role || '').toLowerCase();
    if (role.includes('region')) return 'Manager Regionale';
    if (role.includes('auditr')) return 'Auditrice';
    if (role.includes('manager')) return 'Manager';
    return 'Agent Marketing';
  }

  private buildSignedDateTime(): { full: string; dateOnly: string } {
    const now = new Date();
    const day = now.getDate();
    const monthIndex = now.getMonth();
    const year = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const full = `${day} ${this.time.monthFrenchNames[monthIndex]} ${year} ${hh}:${mm}:${ss}`;
    return {
      full,
      dateOnly: `${day} ${this.time.monthFrenchNames[monthIndex]} ${year}`,
    };
  }

  private extractYearFromSignedDate(value: string): number | null {
    const matches = value.match(/\d{4}/g);
    if (!matches || matches.length === 0) return null;
    const year = Number.parseInt(matches[matches.length - 1], 10);
    return Number.isNaN(year) ? null : year;
  }

  private buildContractView(
    signedDate = this.contractSignedAt || this.buildSignedDateTime().full,
    signedDateShort = this.contractSignedDateOnly ||
      signedDate.replace(/\s+\d{2}:\d{2}:\d{2}$/, '')
  ): ContractViewModel {
    const role = this.normalizeContractRole();
    const name = this.contractSignatureName || this.buildEmployeeName();
    const effectiveYear =
      this.extractYearFromSignedDate(signedDateShort || signedDate) ??
      new Date().getFullYear();
    const effectiveDate = `Ce contrat est valable pour une durée d'un (1) an à compter du 1er janvier ${effectiveYear} renouvelable chaque année.`;
    // Get base salary from employee paymentAmount, fallback to role defaults if not set
    const baseSalary = this.employee?.paymentAmount 
      ? `${parseFloat(this.employee.paymentAmount)}$`
      : role === 'Manager Regionale' ? '150$' 
        : role === 'Auditrice' ? '110$'
          : role === 'Manager' ? '110$'
            : '90$'; // Agent Marketing default

    if (role === 'Manager') {
      return {
        title: 'Lettre D’Offre',
        subject:
          'Objet : Bienvenue à la Fondation Gervais - Votre rôle en tant que Manager',
        intro: [
          `Chère ${name},`,
          'Félicitations pour votre nomination en tant que Manager à la Fondation Gervais. Vous trouverez ci-dessous une description de vos responsabilités, de vos droits et des conditions de votre emploi.',
        ],
        effectiveDate,
        sections: [
          {
            title: 'Votre Rôle',
            bullets: [
              'Recruter de nouveaux clients chaque mois et assurer leur suivi actif, en se rendant sur leurs lieux de vente ou en les contactant directement lorsqu’un paiement n’est pas effectué, avec un objectif de suivi d’au moins trente (30) clients par employé.',
              'Garantir que les clients comprennent et respectent les accords, notamment les paiements à temps et l\'utilisation des crédits.',
              'Connaître vos clients et identifier ceux que vous devez visiter chaque jour.',
              'Encadrer les agents de marketing, les informer des priorités et surveiller leurs performances et les vôtres.',
              'Organiser des réunions quotidiennes pour vérifier l\'état de l\'équipe (santé, objectifs, etc.).',
              'Assurer la mise à jour des données en temps réel et résoudre tout problème signalé.',
              'Maintenir la discipline dans le bureau et veiller à la propreté de l\'espace.',
              'Mettre les commentaires claires chaque jour pour les clients qui n\'ont pas payer ce jour là.',
            ],
          },
          {
            title: 'Vos Paiements et Primes',
            bullets: [
              `Base mensuelle : ${baseSalary}`,
              'Être présent chaque jour au travail et confirmer sa présence par une photo claire prise sur le lieu de travail (logo ou élément visible du site). Toute photo floue ou non claire est considérée comme absence.',
              "Respecter les règles de travail : absence ou néant = –3 $ / jour, retard = –1 $ / jour. De plus, si l’équipe d’un site n’atteint pas l’objectif hebdomadaire de paiements collectés, une retenue progressive par employé est appliquée selon l’écart par tranche de 100 000 FC, avec une retenue renforcée lorsque la collecte reste en dessous de 600 000 FC. Ce barème peut être réajusté au cours de l’année selon l’évolution des activités.",
              'Primes de performance (%) 30+ clients : À 50 %, la prime est de 10 $. Elle augmente de 10 $ à chaque palier supplémentaire de performance (ex. : 60–69 % = 20 $, 70–79 % = 30 $, etc.).',
              'Il y a aussi des primes des montants arbitraires si vous êtes membre de la meilleure équipe, ou parmi les 3 meilleurs employés du mois.',
              'Les paiements sont effectués dans un compte bancaire (RAWBANK, EQUITY) le 1er de chaque mois et les primes le 15 de chaque mois (ou la veille si le 1er ou le 15 tombe un week-end) et une augmentation de salaire de 10$ chaque année que vous demeurez dans la fondation.',
            ],
          },
          {
            title: 'Motifs de Licenciement',
            bullets: [
              "Si vous êtes pris en train de voler de l'argent, vous serez licencié immédiatement.",
              'Si l’équipe et/ou l’employé ne parviennent pas à atteindre l’objectif de paiements hebdomadaires à cinq (5) reprises sur une période de trois (3) mois, une notification sera adressée.',
              'Si vous êtes impliqué(e) dans des insultes ou des actes de violence de quelque nature que ce soit, vous serez licencié(e) ou suspendu selon la gravité des actes commis.',
              'Pour tous les détails concernant les Cas de Vol, veuillez consulter la section "Aperçu et Tutoriels" dans le système, dernière section.',
            ],
          },
          {
            title: 'Vos Droits',
            bullets: [
              'Chaque employé a droit à sept (7) jours de congé par année civile. Les jours de congé non utilisés sont cumulables d\'une année à l\'autre, dans la limite maximale de trente (30) jours. Au-delà de ce plafond, aucun jour supplémentaire ne peut être accumulé.',
              'Paiement transparent et primes de performance.',
              'Accès aux équipements nécessaires pour superviser les opérations.',
            ],
          },
        ],
        closing: [
          'Ce document peut être mis à jour selon les besoins de la Fondation. Toute modification vous sera communiquée en temps opportun.',
          'Nous sommes convaincus que votre leadership renforcera l’impact de la Fondation Gervais et contribuera à son succès.',
          'Cordialement,',
        ],
        signedDate,
        signedDateShort,
        roleLabel: role,
        signatureDataUrl: this.signatureDataUrl || undefined,
      };
    }

    if (role === 'Manager Regionale') {
      return {
        title: 'Lettre D’Offre',
        subject:
          'Objet : Bienvenue à la Fondation Gervais - Votre rôle en tant que Manager Régionale',
        intro: [
          `Chère ${name},`,
          'Nous sommes heureux de vous accueillir à la Fondation Gervais en tant que Manager Régionale. Vous trouverez ci-dessous les détails concernant vos responsabilités, vos droits et vos obligations dans ce rôle essentiel.',
        ],
        effectiveDate,
        sections: [
          {
            title: 'Votre Rôle',
            bullets: [
              'Recruter de nouveaux clients chaque mois et assurer leur suivi actif, en se rendant sur leurs lieux de vente ou en les contactant directement lorsqu’un paiement n’est pas effectué, avec un objectif de suivi d’au moins trente (30) clients par employé.',
              'Ouvrir et établir de nouveaux emplacements.',
              'Recruter et former de nouveaux employés à la mission et à la vision de la Fondation.',
              'Faciliter la distribution des fonds aux différents emplacements.',
              "Résoudre immédiatement tout problème qui survient et, en cas d'incapacité, l'escalader auprès de l’hiérarchie.",
            ],
          },
          {
            title: 'Vos Paiements et Primes',
            bullets: [
              `Base mensuelle : ${baseSalary}`,
              'Être présent chaque jour au travail et confirmer sa présence par une photo claire prise sur le lieu de travail (logo ou élément visible du site). Toute photo floue ou non claire est considérée comme absence.',
              'Respecter les règles de travail : absence ou néant = –3 $ / jour, retard = –1 $ / jour.',
              'Primes de performance Distribution(%) par rapport au minimum de perte accru : 30$ (si la perte est de moins de 2%).',
              'Les paiements sont effectués dans un compte bancaire (RAWBANK, EQUITY) le 1er de chaque mois et les primes le 15 de chaque mois (ou la veille si le 1er ou le 15 tombe un week-end) et une augmentation de salaire de base de 10$ chaque année que vous demeurez dans la fondation.',
              "D'autres primes seront accordées en fonction de l'efficacité de votre travail dans l'accomplissement de tâches spécifiques, à la discrétion du conseil d'administration.",
            ],
          },
          {
            title: 'Motifs de Licenciement',
            bullets: [
              "Si vous êtes pris en train de voler de l'argent, vous serez licencié immédiatement.",
              'Si vous êtes pris en train de falsifier les renseignements ou de ne pas vérifier les clients et prétendre que vous avez contacté les clients, vous serez licencié immédiatement.',
              "Si vous recevez de l'argent ou un pot-de-vin du manager ou de l'agent de marketing pour leur donner des faveurs.",
              'Si vous êtes impliqué(e) dans des insultes ou des actes de violence de quelque nature que ce soit, vous serez licencié(e) ou suspendu selon la gravité des actes commis.',
              'Pour tous les détails concernant les Cas de Vol, veuillez consulter la section "Aperçu et Tutoriels" dans le système, dernière section.',
            ],
          },
          {
            title: 'Vos Droits',
            bullets: [
              'Chaque employé a droit à sept (7) jours de congé par année civile. Les jours de congé non utilisés sont cumulables d\'une année à l\'autre, dans la limite maximale de trente (30) jours. Au-delà de ce plafond, aucun jour supplémentaire ne peut être accumulé.',
              'Paiement transparent avec primes basées sur vos performances et contributions.',
              'Accès aux outils et informations nécessaires pour effectuer vos audits efficacement.',
            ],
          },
        ],
        closing: [
          'Nous avons hâte de bénéficier de votre expertise et de voir comment vos observations contribueront à l\'amélioration de nos processus et à la réussite de notre mission.',
          'Cordialement,',
        ],
        signedDate,
        signedDateShort,
        roleLabel: role,
        signatureDataUrl: this.signatureDataUrl || undefined,
      };
    }

    if (role === 'Auditrice') {
      return {
        title: 'Lettre D’Offre',
        subject:
          "Objet : Bienvenue à la Fondation Gervais - Votre rôle en tant qu'Auditrice",
        intro: [
          `Chère ${name},`,
          "Nous sommes heureux de vous accueillir à la Fondation Gervais en tant qu'auditrice. Vous trouverez ci-dessous les détails concernant vos responsabilités, vos droits et vos obligations dans ce rôle essentiel.",
        ],
        effectiveDate,
        sections: [
          {
            title: 'Votre Rôle',
            bullets: [
              'Identifier tous les types de problèmes au sein des opérations et des équipes et informer immédiatement la hiérarchie.',
              'Appeler et vérifier les clients lors de l\'enregistrement.',
              'Observer et analyser la manière dont le travail est réalisé.',
              'Inspecter une équipe pendant une semaine et acquérir une bonne connaissance de la plupart des clients de cette équipe.',
              'Comparer les informations entre le système et les carnets de notes pour s’assurer de leur concordance.',
              'Faciliter la distribution des fonds aux différents emplacements.',
              'Recruter de nouveaux candidats et autres selon les besoins.',
            ],
          },
          {
            title: 'Vos Paiements et Primes',
            bullets: [
              `Base mensuelle : ${baseSalary}`,
              'Être présent chaque jour au travail et confirmer sa présence par une photo claire prise sur le lieu de travail (logo ou élément visible du site). Toute photo floue ou non claire est considérée comme absence.',
              'Respecter les règles de travail : absence ou néant = –3 $ / jour, retard = –1 $ / jour.',
              'Primes de performance Distribution(%) par rapport au minimum de perte accru : 30$ (si la perte est de moins de 2%).',
              'Les paiements sont effectués dans un compte bancaire (RAWBANK, EQUITY) le 1er de chaque mois et les primes le 15 de chaque mois (ou la veille si le 1er ou le 15 tombe un week-end) et une augmentation de salaire de base de 10$ chaque année que vous demeurez dans la fondation.',
              "D'autres primes seront accordées en fonction de l'efficacité de votre travail dans l'accomplissement de tâches spécifiques, à la discrétion du conseil d'administration.",
            ],
          },
          {
            title: 'Motifs de Licenciement',
            bullets: [
              "Si vous êtes pris en train de voler de l'argent, vous serez licencié immédiatement.",
              'Si vous êtes pris en train de falsifier les renseignements ou de ne pas vérifier les clients et prétendre que vous avez contacté les clients, vous serez licencié immédiatement.',
              "Si vous recevez de l'argent ou un pot-de-vin du manager ou de l'agent de marketing pour leur donner des faveurs.",
              'Si vous êtes impliqué(e) dans des insultes ou des actes de violence de quelque nature que ce soit, vous serez licencié(e) ou suspendu selon la gravité des actes commis.',
              'Pour tous les détails concernant les Cas de Vol, veuillez consulter la section "Aperçu et Tutoriels" dans le système, dernière section.',
            ],
          },
          {
            title: 'Vos Droits',
            bullets: [
              'Chaque employé a droit à sept (7) jours de congé par année civile. Les jours de congé non utilisés sont cumulables d\'une année à l\'autre, dans la limite maximale de trente (30) jours. Au-delà de ce plafond, aucun jour supplémentaire ne peut être accumulé.',
              'Paiement transparent avec primes basées sur vos performances et contributions.',
              'Accès aux outils et informations nécessaires pour effectuer vos audits efficacement.',
            ],
          },
        ],
        closing: [
          'Ce document peut être mis à jour selon les besoins de la Fondation. Toute modification vous sera communiquée en temps opportun.',
          'Nous avons hâte de bénéficier de votre expertise et de voir comment vos observations contribueront à l\'amélioration de nos processus et à la réussite de notre mission.',
          'Cordialement,',
        ],
        signedDate,
        signedDateShort,
        roleLabel: role,
        signatureDataUrl: this.signatureDataUrl || undefined,
      };
    }

    return {
      title: 'Lettre D’Offre',
      subject:
        "Objet : Bienvenue à la Fondation Gervais - Votre rôle en tant qu'Agent de Marketing",
      intro: [
        `Chère ${name},`,
        'Nous sommes ravis de vous accueillir à la Fondation Gervais en tant qu’Agent de Marketing. Vous trouverez ci-dessous une description de vos responsabilités, de vos droits et des conditions de votre emploi.',
      ],
      effectiveDate,
      sections: [
        {
          title: 'Votre Rôle',
          bullets: [
            'Recruter de nouveaux clients chaque mois et assurer leur suivi actif, en se rendant sur leurs lieux de vente ou en les contactant directement lorsqu’un paiement n’est pas effectué, avec un objectif de suivi d’au moins trente (30) clients par employé.',
            'Respecter les clients et éviter tout conflit, quelles que soient les circonstances.',
            'Connaître vos clients et identifier ceux que vous devez visiter chaque jour.',
            'Mettre à jour les données de paiement des clients en temps réel.',
            'Informer votre responsable de tout problème rencontré.',
            'Escalater tout problème non résolu avec votre manager à la hiérarchie.',
            'Maintenir la propreté et l\'organisation de l\'environnement de travail.',
            'Mettre les commentaires claires chaque jour pour les clients qui n\'ont pas payer ce jour là.',
          ],
        },
        {
          title: 'Vos Paiements et Primes',
          bullets: [
            `Base mensuelle : ${baseSalary}`,
            'Être présent chaque jour au travail et confirmer sa présence par une photo claire prise sur le lieu de travail (logo ou élément visible du site). Toute photo floue ou non claire est considérée comme absence.',
            "Respecter les règles de travail : absence ou néant = –3 $ / jour, retard = –1 $ / jour. De plus, si l’équipe d’un site n’atteint pas l’objectif hebdomadaire de paiements collectés, une retenue progressive par employé est appliquée selon l’écart par tranche de 100 000 FC, avec une retenue renforcée lorsque la collecte reste en dessous de 600 000 FC. Ce barème peut être réajusté au cours de l’année selon l’évolution des activités.",
            'Primes de performance (%) 30+ clients : À 50 %, la prime est de 10 $. Elle augmente de 10 $ à chaque palier supplémentaire de performance (ex. : 60–69 % = 20 $, 70–79 % = 30 $, etc.).',
            'Il y a aussi des primes des montants arbitraires si vous êtes membre de la meilleure équipe, ou parmi les 3 meilleurs employés du mois.',
            'Les paiements sont effectués dans un compte bancaire (RAWBANK, EQUITY) le 1er de chaque mois, les primes le 15 de chaque mois (ou la veille si le 1er ou le 15 tombe un week-end) et une augmentation de salaire de 10$ chaque année que vous demeurez dans la fondation.',
          ],
        },
        {
          title: 'Motifs de Licenciement',
          bullets: [
            "Si vous êtes pris en train de voler de l'argent, vous serez licencié immédiatement.",
            'Si l’équipe et/ou l’employé ne parviennent pas à atteindre l’objectif de paiements hebdomadaires à cinq (5) reprises sur une période de trois (3) mois, une notification sera adressée.',
            'Si vous êtes impliqué(e) dans des insultes ou des actes de violence de quelque nature que ce soit, vous serez licencié(e) ou suspendu selon la gravité des actes commis.',
            'Pour tous les détails concernant les Cas de Vol, veuillez consulter la section "Aperçu et Tutoriels" dans le système, dernière section.',
          ],
        },
        {
          title: 'Vos Droits',
          bullets: [
            'Chaque employé a droit à sept (7) jours de congé par année civile. Les jours de congé non utilisés sont cumulables d\'une année à l\'autre, dans la limite maximale de trente (30) jours. Au-delà de ce plafond, aucun jour supplémentaire ne peut être accumulé.',
            'Paiement transparent et primes de performance.',
            'Accès aux équipements nécessaires pour accomplir vos tâches.',
          ],
        },
      ],
      closing: [
        'Ce document peut être mis à jour selon les besoins de la Fondation. Toute modification vous sera communiquée en temps opportun.',
        'Nous avons hâte de voir l’impact positif que vous apporterez à la Fondation Gervais.',
        'Cordialement,',
      ],
      signedDate,
      signedDateShort,
      roleLabel: role,
      signatureDataUrl: this.signatureDataUrl || undefined,
    };
  }

  isBaseSalaryBullet(text: string): boolean {
    return text.trim().toLowerCase().startsWith(this.baseSalaryLabel.toLowerCase());
  }

  getBaseSalaryAmount(text: string): string {
    const match = text.match(/base mensuelle\s*:\s*(.+)$/i);
    if (!match) return '';
    return match[1].trim();
  }

  openContractModal() {
    const signedDate = this.buildSignedDateTime();
    this.contractView = this.buildContractView(
      signedDate.full,
      signedDate.dateOnly
    );
    this.initSignaturePad();
    this.clearSignaturePad();
    this.displayContract = true;
  }

  closeContractModal() {
    this.displayContract = false;
  }

  async toggleContractSignVisibility() {
    try {
      await this.data.toggleEmployeeContractSignVisibility(this.employee);
      this.contractSignVisible =
        this.contractSignVisible === 'true' ? 'false' : 'true';
      this.employee.contractSignVisible = this.contractSignVisible;
    } catch (error) {
      console.error('Error toggling contract signature visibility:', error);
      alert(
        "Une erreur s'est produite lors du basculement de la signature du contrat."
      );
    }
  }

  async signContract() {
    if (!this.employee?.uid) {
      alert('Employé introuvable, impossible de générer le contrat.');
      return;
    }
    if (!this.contractSignatureName) {
      this.contractSignatureName = this.buildEmployeeName();
    }
    const signedDate = this.buildSignedDateTime();
    this.contractYear =
      this.extractYearFromSignedDate(signedDate.full) ?? this.year;
    this.contractView = this.buildContractView(
      signedDate.full,
      signedDate.dateOnly
    );
    if (this.signatureDataUrl) {
      this.contractView.signatureDataUrl = this.signatureDataUrl;
    }
    this.toggle('isLoading');

    try {
      const blob = await this.compute.generateContractDocument(
        this.employee,
        this.contractView
      );

      const url = await this.uploadContractDocument(
        blob,
        this.employee,
        signedDate.full,
        this.contractView.roleLabel
      );

      this.contractSignedAt = signedDate.full;
      this.contractSignedDateOnly = signedDate.dateOnly;
      this.employee.contractSignedAt = signedDate.full;
      this.employee.contractSignedBy = this.contractSignatureName;
      this.employee.contractYear = this.contractYear.toString();
      this.contractSignVisible = 'false';
      this.employee.contractSignVisible = 'false';
      this.employee.contract = url;

      alert('Contrat signé avec succès');
    } catch (err) {
      console.error('Erreur lors de la signature du contrat', err);
      const message =
        err instanceof Error
          ? err.message
          : "Une erreur s'est produite lors de la signature du contrat. Réessayez.";
      alert(message);
    } finally {
      this.toggle('isLoading');
      this.displayContract = false;
    }
  }

  private signatureCoords(event: PointerEvent): { x: number; y: number } {
    const rect = this.signaturePad.nativeElement.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return { x, y };
  }

  private initSignaturePad() {
    if (!this.signaturePad) return;
    this.signatureContext = this.signaturePad.nativeElement.getContext('2d');
    if (!this.signatureContext) return;
    this.signatureContext.strokeStyle = '#111827';
    this.signatureContext.lineWidth = 2;
    this.signatureContext.lineJoin = 'round';
    this.signatureContext.lineCap = 'round';
  }

  onSignatureStart(event: PointerEvent) {
    if (!this.signaturePad) return;
    if (!this.signatureContext) {
      this.initSignaturePad();
    }
    if (!this.signatureContext) return;
    this.isDrawingSignature = true;
    const { x, y } = this.signatureCoords(event);
    this.signatureContext.beginPath();
    this.signatureContext.moveTo(x, y);
  }

  onSignatureMove(event: PointerEvent) {
    if (!this.isDrawingSignature || !this.signatureContext) return;
    const { x, y } = this.signatureCoords(event);
    this.signatureContext.lineTo(x, y);
    this.signatureContext.stroke();
  }

  onSignatureEnd() {
    if (!this.signaturePad) return;
    if (this.isDrawingSignature && this.signatureContext) {
      this.signatureContext.closePath();
      const dataUrl = this.signaturePad.nativeElement.toDataURL('image/png');
      this.signatureDataUrl = dataUrl;
      this.contractSignatureImage = dataUrl;
    }
    this.isDrawingSignature = false;
  }

  clearSignaturePad() {
    if (!this.signaturePad) return;
    const canvas = this.signaturePad.nativeElement;
    const ctx = this.signatureContext || canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    this.signatureDataUrl = '';
    this.contractSignatureImage = null;
  }
  private async uploadContractDocument(
    blob: Blob,
    employee: Employee,
    signedDate: string,
    roleLabel: 'Manager' | 'Agent Marketing' | 'Manager Regionale' | 'Auditrice'
  ): Promise<string> {
    if (!(blob instanceof Blob)) {
      throw new Error('Le contrat généré est invalide.');
    }

    const baseName = this.buildEmployeeName(employee) || 'employe';
    const safeName = baseName.replace(/[^a-z0-9\-]+/gi, '_').toLowerCase();
    const path = `contracts/${safeName}-${Date.now()}.pdf`;
    let uploadedPath: string | null = null;

    try {
      const uploadTask = await this.storage.upload(path, blob);
      uploadedPath = path;
      const url = await uploadTask.ref.getDownloadURL();

      await this.data.updateEmployeeContractDocument(employee, {
        contract: url,
        signedAt: signedDate,
        signedBy: this.contractSignatureName || baseName,
        contractYear: this.contractYear.toString(),
        contractRole: roleLabel,
        contractSignVisible: 'false',
        contractSignatureImage: this.signatureDataUrl || null,
      });

      return url;
    } catch (error) {
      if (uploadedPath) {
        try {
          await firstValueFrom(this.storage.ref(uploadedPath).delete());
        } catch {
          // ignore cleanup failure
        }
      }

      if (error instanceof Error) {
        throw error;
      }

      throw new Error(
        "Échec lors de l'enregistrement du contrat. Veuillez réessayer."
      );
    }
  }
  async updateEmployeeBonusInfo() {
    // Update bonus amounts
    this.employee.bonusPercentage = this.bonusPercentage.toString();
    this.employee.bonusAmount = this.bonusAmount.toString();
    this.employee.bonusSignNote = (this.bonusSignNote || '').trim();
    this.employee.bestTeamBonusAmount = this.bestTeamBonusAmount.toString();
    this.employee.bestEmployeeBonusAmount =
      this.bestEmployeeBonusAmount.toString();
    this.employee.bestManagerBonusAmount =
      this.bestManagerBonusAmount.toString();

    try {
      this.computeTotalBonusAmount();
      await this.data.updateEmployeeBonusInfo(this.employee);
      // this.computeTotalBonusAmount();
    } catch (err) {
      alert(
        "Une erreur s'est produite lors de la modification de l'employé. Essayez encore."
      );
      console.error(err);
    } finally {
      this.toggleBonus();
    }
  }
  async uploadBonusCheck(
    blob: Blob,
    employee: Employee,
    total: 'bonus' | 'Paiement' = 'bonus'
  ): Promise<string> {
    if (!(blob instanceof Blob)) {
      throw new Error('Le fichier généré est invalide.');
    }

    const timestamp = Date.now();
    const path = `invoice/${employee.firstName}-${employee.lastName}-${timestamp}.pdf`;
    const previousPaths = [...(employee.paymentsPicturePath ?? [])];
    const previousSalaryPaid = employee.salaryPaid;
    let uploadedPath: string | null = null;

    try {
      const uploadTask = await this.storage.upload(path, blob);
      uploadedPath = path;
      const url = await uploadTask.ref.getDownloadURL();

      const updatedPaths = [...previousPaths, url];
      employee.paymentsPicturePath = updatedPaths;
      await this.data.updateEmployeePaymentPictureData(employee);

      const amountNumber =
        total === 'bonus' ? this.totalBonusAmount : this.totalPayments;

      if (!Number.isFinite(amountNumber)) {
        throw new Error(
          'Montant de reçu invalide. Vérifiez les données de paiement.'
        );
      }

      employee.salaryPaid = amountNumber.toString();
      const context = total === 'bonus' ? 'bonus' : 'paiement';
      await this.data.addPaymentToEmployee(
        employee, context, total === 'bonus' ? undefined : this.selectedPaymentMonthKey
      );

      return url;
    } catch (error) {
      employee.paymentsPicturePath = previousPaths;
      employee.salaryPaid = previousSalaryPaid;

      if (uploadedPath) {
        try {
          await firstValueFrom(this.storage.ref(uploadedPath).delete());
        } catch {
          // Ignore cleanup failure
        }
      }

      try {
        await this.data.updateEmployeePaymentPictureData(employee);
      } catch {
        // Ignore rollback failure
      }

      console.error('Échec lors du stockage du reçu signé', error);

      if (error instanceof Error) {
        throw error;
      }

      throw new Error(
        "Échec de l'enregistrement du reçu. Veuillez réessayer dans un instant."
      );
    }
  }

  async addAttendance(toggle = true, date = '') {
    if (this.attendance === '') {
      alert('Remplissez la presence, Réessayez');
      return;
    }
    try {
      const key = date ? date : this.time.todaysDate(); // if plain date, fine; if with time, great
      const update = { [key]: this.attendance };

      await this.data.updateEmployeeAttendance(update, this.employee.uid!);
      // await. this.data.updateAttendanceKey()

      // 🔵 local refresh
      this.employee.attendance = {
        ...(this.employee.attendance ?? {}),
        ...update,
      };
      this.invalidateAttendanceRuleCaches();
      this.generateAttendanceTable(this.givenMonth, this.givenYear);
    } catch (err) {
      alert("Une erreur s'est produite lors de l'attendance, Réessayez");
      return;
    }
    this.attendance = '';
    if (toggle) this.closeAttendanceModal();
  }

  clearAttachment(em: any, preserveUploadedObject = false) {
    if (!em) return;
    const uploadedPath = em._uploadedAttendanceAttachment?.attachment?.path;
    em._attendanceUploadGeneration =
      Number(em._attendanceUploadGeneration || 0) + 1;
    Promise.resolve(em._attendanceUploadTask?.cancel?.()).catch(() => undefined);
    if (!preserveUploadedObject && uploadedPath) {
      this.deleteUnconfirmedAttendanceObject(uploadedPath);
    }
    if (
      typeof em._attachmentPreview === 'string' &&
      em._attachmentPreview.startsWith('blob:')
    ) {
      URL.revokeObjectURL(em._attachmentPreview);
    }
    em._attachmentError = '';
    em._attachmentFile = null;
    em._attachmentPreview = null;
    em._attachmentType = null;
    em._attachmentSize = null;
    em._attachmentTakenAt = null;
    em._attachmentTakenAtSource = '';
    em._attachmentDeviceInfo = null;
    em._attachmentUA = null;
    em._attachmentSoftId = null;
    em._attachmentHash = null;
    em._attachmentTakenAtPromise = null;
    em._attachmentMetadataPromise = null;
    em._attachmentExifPromise = null;
    em._attendancePreparationPromise = null;
    em._attendanceUploadPromise = null;
    em._attendanceUploadTask = null;
    em._attendanceUploadContext = null;
    em._attendanceUploadError = null;
    em._attendanceUploadPhase = '';
    em._attendanceUploadProgress = 0;
    em._attendancePreparedFile = null;
    em._attendancePreparedSize = null;
    em._attendanceOriginalSize = null;
    em._uploadedAttendanceAttachment = null;
    em._attendanceVerificationContext = null;
    em._attendanceVerificationPromise = null;
    em._attendanceVerificationResult = null;
    em._attendanceVerificationState = '';
    em._attendanceVerificationError = null;
    em._uploading = false;
  }

  private deleteUnconfirmedAttendanceObject(path: string) {
    if (!path || !path.startsWith('attendance_proofs/')) return;
    try {
      firstValueFrom(this.storage.ref(path).delete()).catch((error) =>
        console.warn('Unable to clean up unconfirmed attendance photo:', error)
      );
    } catch (error) {
      console.warn('Unable to start attendance photo cleanup:', error);
    }
  }

  async addAttendanceForEmployee(
    employee: any,
    attendanceValue: string,
    dateLabel: string = '',
    targetDay?: Date
  ) {
    if (!attendanceValue) {
      alert('Remplissez la présence, Réessayez');
      return;
    }

    this.savingAttendance = true;
    try {
      const target = targetDay ? new Date(targetDay.getTime()) : new Date();
      const label =
        dateLabel && dateLabel.trim() ? dateLabel : this.time.todaysDate();
      const dateISO = this.isoFromKinDate(target);
      const plainLabel = this.normalizeLabel(label, dateISO);

      const originalFile = employee._attachmentFile as File | null;
      if (!originalFile) {
        alert("Ajoutez d'abord une photo (obligatoire).");
        return;
      }

      employee._uploading = true;

      if (employee._attachmentMetadataPromise) {
        await employee._attachmentMetadataPromise;
      }

      const prepared = employee._attendancePreparationPromise
        ? ((await employee._attendancePreparationPromise) as AttendancePreparedPhoto | null)
        : null;
      const uploadFile =
        prepared?.file || employee._attendancePreparedFile || originalFile;
      if (!uploadFile) {
        throw new Error("La photo n'a pas pu être préparée.");
      }

      const fingerprint = attendanceFileFingerprint(originalFile);
      const reusable = employee._uploadedAttendanceAttachment;
      let attMeta: any = null;
      let finalizedStatus = attendanceValue as 'P' | 'A' | 'L' | 'N' | 'F';
      let finalizedAttachment: any = null;

      attMeta = await uploadFirstThenFinalizeAttendance(
        async () => {
          let uploaded: any;
          if (
            reusable?.dateISO === dateISO &&
            reusable?.fingerprint === fingerprint &&
            reusable?.attachment
          ) {
            uploaded = reusable.attachment;
          } else {
            uploaded = await this.ensureAttendancePhotoUploaded(
              employee,
              uploadFile,
              fingerprint,
              dateISO,
              label
            );
          }
          const verification = await this.ensureAttendancePhotoVerified(
            employee,
            uploaded,
            dateISO,
            fingerprint
          );
          finalizedStatus =
            verification.verdict === 'duplicate'
              ? 'F'
              : (attendanceValue as 'P' | 'A' | 'L' | 'N' | 'F');
          const enriched = {
            ...uploaded,
            ...(employee._attachmentTakenAt
              ? { takenAt: employee._attachmentTakenAt.getTime() }
              : {}),
            ...(employee._attachmentTakenAtSource
              ? { takenAtSource: employee._attachmentTakenAtSource }
              : {}),
            device: employee._attachmentDeviceInfo || null,
            ua: employee._attachmentUA || this.getUaInfo(),
            softDeviceId:
              employee._attachmentSoftId || this.ensureSoftDeviceId(),
            photoHash: employee._attachmentHash || null,
            photoVerification: verification,
          };

          // Keep the successful upload available if Firestore is temporarily
          // unavailable. A second click retries only the atomic commit.
          employee._uploadedAttendanceAttachment = {
            dateISO,
            dateLabel: label,
            fingerprint,
            attachment: enriched,
          };
          return enriched;
        },
        async (uploaded) => {
          const verification = employee
            ._attendanceVerificationResult as AttendancePhotoVerificationResult;
          const result: FinalizedAttendancePhotoResult =
            await this.data.finalizeVerifiedAttendance(this.fns, {
              employeeId: employee.uid!,
              dateISO,
              dateLabel: label,
              requestedStatus: attendanceValue as
                | 'P'
                | 'A'
                | 'L'
                | 'N'
                | 'F',
              verificationId: verification.verificationId,
              auditMetadata: {
                takenAt: uploaded.takenAt,
                takenAtSource: uploaded.takenAtSource,
                device: uploaded.device,
                ua: uploaded.ua,
                softDeviceId: uploaded.softDeviceId,
                photoHash: uploaded.photoHash,
              },
            });
          finalizedStatus = result.status;
          finalizedAttachment = result.attachment;
        }
      );
      attMeta = finalizedAttachment || attMeta;

      employee.attendanceAttachments = {
        ...(employee.attendanceAttachments ?? {}),
        [label]: attMeta,
      };

      // local refresh (existing) ...
      this.employee.attendance = this.employee.attendance || {};
      this.employee.attendance[label] = finalizedStatus;
      this.invalidateAttendanceRuleCaches();
      if (attMeta) {
        this.monthAttachmentsByLabel[plainLabel] = [
          ...(this.monthAttachmentsByLabel[plainLabel] ?? []),
          attMeta,
        ];
      }
      this.generateAttendanceTable(this.givenMonth, this.givenYear);

      this.displayAttendance = false;
      this.clearAttachment(employee, true);
      alert('Présence ajoutée avec succès');
    } catch (e) {
      console.error(e);
      alert("Une erreur s'est produite lors de l'attendance, Réessayez");
    } finally {
      employee._uploading = false;
      this.savingAttendance = false;
    }
  }

  acceptVacation(date: string) {
    if (!this.employee.attendance || this.employee.attendance[date] !== 'VP') {
      console.error(`Date ${date} not in progress or not found.`);
      return;
    }

    // Update attendance from VP to V
    this.employee.attendance[date] = 'V';
    this.invalidateAttendanceRuleCaches();

    // Increase the number of accepted vacations
    let acceptedVacations =
      Number(this.employee.vacationAcceptedNumberOfDays) || 0;
    acceptedVacations += 1;
    this.employee.vacationAcceptedNumberOfDays = acceptedVacations.toString();
    this.vacation = Math.max(
      0,
      this.getVacationTotalDays() - acceptedVacations
    );

    console.log(
      'Updated attendance after acceptance:',
      this.employee.attendance
    );

    // Update the database
    this.data
      .updateEmployeeAttendance(
        { ...this.employee.attendance },
        this.employee.uid!
      )
      .then(() => {
        this.data.updateEmployeeNumberOfAcceptedVacation(
          acceptedVacations.toString(),
          this.employee.uid!
        );
        console.log('Acceptance successfully updated in the database.');
      })
      .catch((error) => {
        console.error('Error updating acceptance in the database:', error);
      });
  }

  rejectVacation(date: string) {
    if (!this.employee.attendance || !this.employee.attendance[date]) {
      console.error(`Date ${date} not found in attendance.`);
      return;
    }

    // Remove the entry from the attendance object
    delete this.employee.attendance[date];
    this.invalidateAttendanceRuleCaches();

    console.log(
      'Updated attendance after rejection:',
      this.employee.attendance
    );

    let vacationRequests =
      Number(this.employee.vacationRequestNumberOfDays) || 0;
    if (vacationRequests > 0) {
      vacationRequests -= 1;
      this.employee.vacationRequestNumberOfDays = vacationRequests.toString();
    }

    // Update the database
    this.data
      .updateEmployeeAttendanceRejection(
        { ...this.employee.attendance },
        this.employee.uid!
      )
      .then(() => {
        this.data.updateEmployeeNumberOfVacationRequest(
          vacationRequests.toString(),
          this.employee.uid!
        );
        console.log('Rejection successfully updated in the database.');
      })
      .catch((error) => {
        console.error('Error updating rejection in the database:', error);
      });
  }

  async toggleCheckVisibility() {
    try {
      await this.data.toggleEmployeeCheckVisibility(this.employee);
    } catch (error) {
      console.error('Error toggling check visibility:', error);
      alert(
        'An error occurred while toggling check visibility. Please try again.'
      );
    }
  }
  async togglePaymentCheckVisibility() {
    try {
      await this.data.toggleEmployeePaymentCheckVisibility(this.employee);
    } catch (error) {
      console.error('Error toggling payment check visibility:', error);
      alert(
        'An error occurred while toggling payment check visibility. Please try again.'
      );
    }
  }
  // Method to set the current location as the workplace
  setLocation(): void {
    this.compute
      .getLocation()
      .then((position) => {
        this.currentLat = position.coords.latitude;
        this.currentLng = position.coords.longitude;
        this.locationSet = true;
        if (this.locationSet) {
          alert("l'emplacement a été défini!");
        }
        this.errorMessage = null; // Clear any previous error
        const loc: LocationCoordinates = {
          longitude: this.currentLng.toString(),
          lattitude: this.currentLat.toString(),
        };
        try {
          // add location to the database
          const setL = this.data.setLocation(loc);
        } catch (error) {
          alert("Une erreur s'est produite. Veuillez réessayer.");
          console.error('Error setting location:', error);
          this.errorMessage = 'Failed to set location. Please try again.';
        }
        console.log(
          `Location set: Latitude ${this.currentLat}, Longitude ${this.currentLng}`
        );
      })
      .catch((error) => {
        this.errorMessage = error.message;
        this.locationSet = false;
      });
  }

  async determineAttendance(): Promise<void> {
    // Vérifie que le lieu de travail est défini ici dans la page employé
    if (
      !Number.isFinite(this.currentLat) ||
      !Number.isFinite(this.currentLng) ||
      !this.currentLat ||
      !this.currentLng
    ) {
      this.errorMessage =
        "Emplacement du travail non défini. Demandez d'abord à un administrateur de le définir.";
      this.withinRadius = null;
      this.presenceStatus = 'error';
      return;
    }

    if (
      !confirm(
        `Êtes-vous sûr de vouloir marquer votre présence pour aujourd'hui ?`
      )
    )
      return;

    this.isMarkingPresence = true;
    this.presenceStatus = 'locating';
    this.errorMessage = null;
    this.withinRadius = null;

    const { hour: cutH, minute: cutM } = this.getCutoffFor(new Date());
    const currentAttendance: 'P' | 'L' = this.time.isEmployeeOnTime(cutH, cutM)
      ? 'P'
      : 'L';

    try {
      // 1) Localisation robuste (augmente un peu le temps max en zone difficile)
      const pos = await this.compute.bestEffortGetLocation(20000);
      const { latitude, longitude, accuracy } = pos.coords;

      this.lastAccuracy = Math.round(accuracy);
      this.lastFixAt = new Date();

      // 2) Vérifie la distance avec marge = accuracy
      this.presenceStatus = 'checking';
      this.withinRadius = this.compute.checkWithinRadius(
        latitude,
        longitude,
        this.currentLat,
        this.currentLng,
        this.radius,
        accuracy
      );

      // Calcule la distance brute (info UI)
      this.lastDistance = Math.round(
        this.compute.calculateDistance(
          latitude,
          longitude,
          this.currentLat,
          this.currentLng
        )
      );

      if (!this.withinRadius) {
        // Pas d'alerte bloquante : on montre le panneau jaune avec détails
        this.presenceStatus = 'done';
        return;
      }

      // 3) Enregistre
      this.presenceStatus = 'saving';
      this.attendance = currentAttendance;
      await this.addAttendance(false);

      this.onTime = currentAttendance === 'P' ? "À l'heure" : 'En retard';
      this.presenceStatus = 'done';
      // (Optionnel) petite notif
      // alert('Présence enregistrée.');
    } catch (err: any) {
      this.errorMessage = err?.message || 'Localisation impossible.';
      this.withinRadius = null;
      this.presenceStatus = 'error';
    } finally {
      this.isMarkingPresence = false;
      this.checkGeoPermission();
    }
  }

  requestVacation() {
    if (!this.time.isValidRequestDateForVacation(this.requestDate)) {
      return;
    }
    if (this.vacation <= 0) {
      alert(
        "Vous n'avez plus de vacances disponibles. " +
          "Veuillez contacter votre superviseur ou attendre l'année prochaine."
      );
      return; // ⟵ On sort immédiatement
    }
    // Vacation in process
    this.attendance = 'VP';

    const formattedDate = this.formatDate(this.requestDate);

    // Check if the date is already requested
    if (
      this.employee.attendance &&
      this.employee.attendance[formattedDate] === 'VP'
    ) {
      alert('Cette date a déjà été demandée. Veuillez en choisir une autre.');
      return;
    }

    // Add the number of requests for vacation
    let vacationRequests =
      Number(this.employee.vacationRequestNumberOfDays) || 0;
    const maxRequests = this.getVacationTotalDays();
    if (vacationRequests >= maxRequests) {
      alert(
        "Vous avez déjà utilisé toutes vos vacances. Essayez l'année prochaine"
      );
      return;
    }

    vacationRequests += 1;
    this.employee.vacationRequestNumberOfDays = vacationRequests.toString();

    this.addAttendance(false, formattedDate);
    this.data.updateEmployeeNumberOfVacationRequest(
      vacationRequests.toString(),
      this.employee.uid!
    );

    this.toggle('showRequestVacation');
  }
  private formatDate(inputDate: string): string {
    const [year, month, day] = inputDate.split('-');
    const now = new Date();
    // const hours = now.getHours();

    // Trim leading zeros
    const trimmedMonth = month.replace(/^0/, '');
    const trimmedDay = day.replace(/^0/, '');

    // Return the formatted date
    return `${trimmedMonth}-${trimmedDay}-${year}`;
  }

  /** Called when user clicks "Attach/Change Receipt" button */
  attachReceipt(index: number) {
    // Save which index we are about to attach or replace
    this.currentReceiptIndex = index;
    this.currentReceiptTarget = { kind: 'salary', index };

    // Programmatically open the hidden file input
    const fileInput = document.getElementById(
      'receiptFileInput'
    ) as HTMLInputElement;
    fileInput.click();
  }

  attachFoundationReceipt(requestId: string) {
    this.currentReceiptIndex = null;
    this.currentReceiptTarget = { kind: 'foundation', requestId };
    const fileInput = document.getElementById(
      'receiptFileInput'
    ) as HTMLInputElement;
    fileInput.click();
  }

  /** Called when user picks a file from the system file dialog */
  async onReceiptFileSelected(fileList: FileList) {
    const file = fileList?.item(0);
    if (!file) return;

    // Optionally, check file type, size, or convert HEIC to PNG
    if (
      !['image', 'application/pdf'].includes(file.type.split('/')[0]) &&
      file.type !== 'application/pdf'
    ) {
      // NEW condition
      alert('Seuls les fichiers image ou PDF sont acceptés');
      return;
    }

    if (file.size >= 5_000_000) {
      alert('Le fichier est trop grand (max 5MB).');
      return;
    }

    let fileToUpload = file;
    // Example: if you want to convert HEIC to PNG
    if (file.type === 'image/heic') {
      try {
        const heic2any = (await import('heic2any')).default;
        const convertedBlob: any = await heic2any({
          blob: file,
          toType: 'image/png',
          quality: 0.7,
        });
        fileToUpload = new File([convertedBlob], `${file.name}.png`, {
          type: 'image/png',
        });
      } catch (error) {
        console.error('Erreur de conversion HEIC -> PNG :', error);
        return;
      }
    }

    if (!this.currentReceiptTarget) {
      console.error('No currentReceiptIndex set. Cannot attach receipt.');
      return;
    }

    try {
      if (this.currentReceiptTarget.kind === 'salary') {
        const receiptIndex = this.currentReceiptTarget.index;
        const path = `receipts/${this.employee.firstName}-${this.employee.lastName}-receipt${receiptIndex}`;
        const uploadTask = await this.storage.upload(path, fileToUpload);
        const downloadURL = await uploadTask.ref.getDownloadURL();

        if (!this.employee.receipts) {
          this.employee.receipts = [];
        }
        while (this.employee.receipts.length <= receiptIndex) {
          this.employee.receipts.push('');
        }

        this.employee.receipts[receiptIndex] = downloadURL;
        await this.data.updateEmployeeReceiptsField(this.employee);
        alert('Reçu ajouté/modifié avec succès!');
      } else {
        const extension = fileToUpload.name.split('.').pop() || 'file';
        const requestId = this.currentReceiptTarget.requestId;
        const path = `foundation-receipts/${this.employee.firstName}-${this.employee.lastName}-${requestId}-${Date.now()}.${extension}`;
        const uploadTask = await this.storage.upload(path, fileToUpload);
        const downloadURL = await uploadTask.ref.getDownloadURL();
        const nextRequests = this.foundationRequests.map((request) =>
          request.id === requestId
            ? { ...request, receiptUrl: downloadURL }
            : request
        );
        await this.persistFoundationRequests(nextRequests);
        alert('Reçu Compte Fondation ajouté/modifié avec succès!');
      }
    } catch (error) {
      console.error("Erreur d'upload :", error);
      alert("Impossible d'ajouter le reçu. Réessayez.");
    } finally {
      // Reset the index so we don't accidentally overwrite another payment
      this.currentReceiptIndex = null;
      this.currentReceiptTarget = null;
    }
  }
  /** Envoie le SMS à l'employé affiché */
  sendSMSCurrent(type: 'bonus' | 'paiement') {
    const callable = this.fns.httpsCallable('sendEmployeePayRemindersSMS');

    // empaqueter le salarié courant dans un tableau
    const payload = {
      type,
      employees: [
        {
          phoneNumber: this.employee.phoneNumber,
          // optionnel : firstName / signUrl si jamais votre message les utilise
          firstName: this.employee.firstName,
          lastName: this.employee.lastName,
        },
      ],
    };

    callable(payload).subscribe({
      next: (res: any) => alert(`SMS envoyé : ${res.sent}/1`),
      error: (err) => alert('Erreur SMS : ' + err.message),
    });
  }
  private buildPaymentSmsTemplate(): string {
    const firstName = this.employee?.firstName ?? '';
    const lastName = this.employee?.lastName ?? '';
    return (
      `FONDATION GERVAIS : ${firstName} ${lastName}, ` +
      'votre Bonus est disponible. Vous devez d\'abord signer votre contract pour acceder au bonus. ' +
      'Allez le SIGNER le Contract dans l’appl. ' +
      'Probleme? Contactez +1 2156877614.'
    );
  }
  openGenericSmsModal() {
    if (!this.isAdminUi) return;
    this.genericSmsPhone = this.employee?.phoneNumber ?? '';
    this.genericSmsMessage = this.buildPaymentSmsTemplate();
    this.genericSmsResult = null;
    this.showGenericSmsModal = true;
  }
  closeGenericSmsModal() {
    this.showGenericSmsModal = false;
  }
  genericSmsSegments(): number {
    const len = (this.genericSmsMessage || '').trim().length;
    if (!len) return 0;
    return Math.ceil(len / 160);
  }
  async sendGenericSms() {
    if (!this.isAdminUi || this.genericSmsSending) return;
    const phone = (this.genericSmsPhone || '').trim();
    const message = (this.genericSmsMessage || '').trim();
    if (!phone || !message) {
      this.genericSmsResult = {
        ok: false,
        text: 'Numéro et message requis.',
      };
      return;
    }
    this.genericSmsSending = true;
    this.genericSmsResult = null;
    try {
      const callable = this.fns.httpsCallable('sendCustomSMS');
      await firstValueFrom(
        callable({
          phoneNumber: phone,
          message,
          metadata: {
            type: 'employee_generic_sms',
            employeeId: this.employee?.uid ?? null,
            source: 'employee_page',
            template: 'paiement',
          },
        })
      );
      this.genericSmsResult = { ok: true, text: 'SMS envoyé avec succès.' };
    } catch (err: any) {
      const msg = err?.message || "Échec de l'envoi du SMS.";
      this.genericSmsResult = { ok: false, text: msg };
      console.error('Generic SMS send failed', err);
    } finally {
      this.genericSmsSending = false;
    }
  }
  verifyCode() {
    if (this.code.trim() === this.paymentCode) {
      this.isAuthorized = true;
      this.errorMsg = '';
    } else {
      this.errorMsg = 'Code incorrect. Essayez encore';
      this.code = ''; // clear the field
    }
  }
  toggleOverlay(show: boolean) {
    if (show) this.code = ''; // reset when showing
  }

  /* ─── helper used by *ngFor ─────────────────────── */
  auditFiltered() {
    const list = this.auditReceipts.filter(
      (r) =>
        !this.auditSearch ||
        r.frenchDate.toLowerCase().includes(this.auditSearch.toLowerCase()) ||
        (r.reason || '').toLowerCase().includes(this.auditSearch.toLowerCase())
    );
    // Non-admin always sees only 2
    if (!this.auth.isAdmin) {
      return list.slice(0, 2);
    }
    // Admin sees 2 initially, all if expanded
    return this.showAllAuditReceipts ? list : list.slice(0, 2);
  }

  openAuditEntryModal(mode: 'create' | 'edit', receipt?: AuditReceipt) {
    if (!this.auth.isAdmin) return;
    this.closeAuditEntryModal();
    this.auditEntryMode = mode;
    this.showAuditEntryModal = true;

    if (mode === 'edit' && receipt) {
      this.auditEditingReceipt = receipt;
      this.auditEntryAmount = Number(receipt.amount ?? 0) || null;
      this.auditEntryReason = (receipt.reason || '').trim();
    }
  }

  closeAuditEntryModal() {
    this.showAuditEntryModal = false;
    this.auditEntrySubmitting = false;
    this.auditEditingReceipt = null;
    this.auditEntryAmount = null;
    this.auditEntryReason = '';
    this.clearAuditEntrySelectedFile();
  }

  async onAuditEntryFileSelected(files: FileList | null) {
    const file = files?.item(0);
    if (!file) return;

    const prepared = await this.prepareAuditUploadFile(file);
    if (!prepared) {
      return;
    }

    this.clearAuditEntrySelectedFile();
    this.auditEntryFile = prepared;
    this.auditEntryFileName = prepared.name;

    if (prepared.type.startsWith('image/')) {
      this.auditEntryPreviewUrl = URL.createObjectURL(prepared);
    }
  }

  clearAuditEntrySelectedFile() {
    if (this.auditEntryPreviewUrl) {
      URL.revokeObjectURL(this.auditEntryPreviewUrl);
    }
    this.auditEntryPreviewUrl = '';
    this.auditEntryFile = null;
    this.auditEntryFileName = '';
  }

  async submitAuditEntryModal() {
    if (!this.auth.isAdmin || this.auditEntrySubmitting) return;

    const amount = Number(this.auditEntryAmount);
    const reason = (this.auditEntryReason || '').trim();

    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Entrez un montant valide');
      return;
    }

    if (!reason) {
      alert('Entrez une raison');
      return;
    }

    if (this.auditEntryMode === 'create' && !this.auditEntryFile) {
      alert('Ajoutez un reçu');
      return;
    }

    this.auditEntrySubmitting = true;

    if (this.auditEntryMode === 'create') {
      await this.createAuditReceipt(amount, reason);
    } else {
      await this.updateAuditReceipt(amount, reason);
    }
  }

  private async createAuditReceipt(amount: number, reason: string) {
    const scope = this.getAuditScope();
    if (!scope) {
      this.auditEntrySubmitting = false;
      alert('❌ Échec de l’envoi');
      return;
    }

    const id = this.afs.createId();
    const storagePath = this.getAuditStoragePath(id);
    if (!storagePath || !this.auditEntryFile) {
      this.auditEntrySubmitting = false;
      alert('❌ Échec de l’envoi');
      return;
    }
    const docPath = `${scope.collectionPath}/${id}`;

    try {
      const up = await this.storage.upload(storagePath, this.auditEntryFile);
      const url = await up.ref.getDownloadURL();

      await this.afs.doc(docPath).set({
        url,
        ts: Date.now(),
        amount,
        reason,
      });

      this.closeAuditEntryModal();
      alert('✅ Entrée ajoutée');
    } catch (err: any) {
      const fb = this.formatFirebaseError(err);
      console.error('[AuditReceipt] Create flow failed', {
        stage: 'create',
        storagePath,
        docPath,
        amount,
        reason,
        ...fb,
        err,
      });
      this.auditEntrySubmitting = false;
      alert('❌ Échec de l’envoi');
    }
  }

  private async updateAuditReceipt(amount: number, reason: string) {
    const selected = this.auditEditingReceipt;
    if (!selected?.docPath || !selected.storagePath) {
      this.auditEntrySubmitting = false;
      alert('❌ Impossible de mettre à jour');
      return;
    }

    const docPath = selected.docPath;
    const updatePayload: any = { amount, reason };

    try {
      if (this.auditEntryFile) {
        const up = await this.storage.upload(
          selected.storagePath,
          this.auditEntryFile
        );
        updatePayload.url = await up.ref.getDownloadURL();
      }

      await this.afs.doc(docPath).update(updatePayload);
      this.closeAuditEntryModal();
      alert('✅ Entrée mise à jour');
    } catch (err: any) {
      const fb = this.formatFirebaseError(err);
      console.error('[AuditReceipt] Update flow failed', {
        stage: 'update',
        storagePath: selected.storagePath,
        docPath,
        amount,
        reason,
        ...fb,
        err,
      });
      this.auditEntrySubmitting = false;
      alert('❌ Impossible de mettre à jour');
    }
  }

  private async prepareAuditUploadFile(file: File): Promise<File | null> {
    if (
      !['image', 'application/pdf'].includes(file.type.split('/')[0]) &&
      file.type !== 'application/pdf'
    ) {
      alert('Seuls les fichiers image ou PDF sont acceptés');
      return null;
    }

    if (file.size >= 5_000_000) {
      alert('Le fichier est trop grand (max 5MB).');
      return null;
    }

    if (file.type !== 'image/heic') {
      return file;
    }

    try {
      const heic2any = (await import('heic2any')).default;
      const convertedBlob: any = await heic2any({
        blob: file,
        toType: 'image/png',
        quality: 0.7,
      });
      return new File([convertedBlob], `${file.name}.png`, {
        type: 'image/png',
      });
    } catch (error) {
      console.error('Erreur de conversion HEIC -> PNG :', error);
      alert('Impossible de convertir cette image HEIC.');
      return null;
    }
  }

  get auditModalTitle(): string {
    return this.auditEntryMode === 'create'
      ? 'Ajouter une entrée'
      : 'Modifier l’entrée';
  }

  get auditModalSubmitLabel(): string {
    if (this.auditEntrySubmitting) {
      return this.auditEntryMode === 'create' ? 'Envoi...' : 'Mise à jour...';
    }
    return this.auditEntryMode === 'create' ? 'Enregistrer' : 'Mettre à jour';
  }

  get auditEditingReceiptUrl(): string {
    return this.auditEditingReceipt?.url || '';
  }

  get auditDisplayPreviewUrl(): string {
    if (this.auditEntryFile) {
      return this.auditEntryPreviewUrl;
    }
    return this.auditEditingReceiptUrl;
  }

  get hasAuditDisplayPreview(): boolean {
    return !!this.auditDisplayPreviewUrl && this.isAuditImageUrl(this.auditDisplayPreviewUrl);
  }

  private isAuditImageUrl(url: string): boolean {
    return /\.(png|jpe?g|gif|webp|bmp|svg|heic)(\?|$)/i.test(url);
  }

  private async checkGeoPermission() {
    try {
      const nav: any = navigator as any;
      if (!nav.permissions || !nav.permissions.query) {
        this.geoStatus = 'unknown';
        return;
      }
      const status = await nav.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      this.geoStatus = (status.state as any) ?? 'unknown';
      status.onchange = () =>
        (this.geoStatus = (status.state as any) ?? 'unknown');
    } catch {
      this.geoStatus = 'unknown';
    }
  }

  async warmUpGps() {
    if (this.warmingUp) return;
    this.warmingUp = true;
    this.errorMessage = null;
    try {
      // Regarde ~10s pour améliorer la précision avant un marquage
      await this.compute.bestEffortGetLocation(10000);
    } catch (e: any) {
      // best-effort : pas bloquant
      this.errorMessage = e?.message || null;
    } finally {
      this.warmingUp = false;
      this.checkGeoPermission();
    }
  }

  /* ─── 3.  Clic sur la cellule → ouvrir le modal ──────────────── */
  private onAttendanceCellClick(
    dateKey: string,
    curr: string | undefined,
    mode: 'admin' | 'employee' = 'admin'
  ) {
    const normalizedLabel = this.normalizeLabel(dateKey);
    if (mode === 'admin' && !this.auth.isAdmninistrator) {
      return;
    }
    if (mode === 'employee' && this.isFutureKinDateLabel(normalizedLabel)) {
      return;
    }
    this.statePickerMode = mode;
    this.activePickerStates =
      mode === 'admin' ? this.pickerStates : this.employeePickerStates;
    this.statePickerKey = dateKey;
    this.statePickerCurr = curr;
    this.selectedState =
      mode === 'employee'
        ? 'V'
        : (curr as AttendanceStateCode | undefined) ?? '';
    this.showStatePickerModal = true;
  }

  public closeAttachmentViewer() {
    this.attachmentViewer = {
      open: false,
      url: '',
      kind: '' as any,
      dateLabel: '',
      takenAt: null,
      takenAtSource: '',
      deviceLabel: '', // 👈 NEW
      photoHash: '' as string | undefined, // 👈 NEW
    };
  }
  compactDevice(dev: any): string {
    if (!dev) return '';
    const make = (dev.make || '').toString().trim();
    const model = (dev.model || '').toString().trim();
    // Common vendors sometimes put brand in model; this keeps it short and nice.
    const label = [make, model].filter(Boolean).join(' ');
    return label || 'Appareil';
  }

  private buildDeviceLabel(device?: any, ua?: any): string {
    const make = device?.make?.toString().trim();
    const model = device?.model?.toString().trim();
    if (make || model) return [make, model].filter(Boolean).join(' ');
    return ua?.platform || '';
  }

  public attachmentUrl(att: any): string {
    return (
      att?.url ||
      att?.downloadURL ||
      att?.downloadUrl ||
      att?.secureUrl ||
      ''
    )
      .toString()
      .trim();
  }

  public attachmentKind(att: any): 'image' | 'video' | '' {
    const contentType = (
      att?.contentType ||
      att?.type ||
      att?.mimeType ||
      att?.metadata?.contentType ||
      ''
    )
      .toString()
      .toLowerCase();

    if (contentType.startsWith('image/')) return 'image';
    if (contentType.startsWith('video/')) return 'video';

    const url = this.attachmentUrl(att).toLowerCase();
    if (/\.(png|jpe?g|gif|webp|bmp|svg|heic|heif)(\?|$)/.test(url)) {
      return 'image';
    }
    if (/\.(mp4|mov|webm|ogg|m4v)(\?|$)/.test(url)) {
      return 'video';
    }

    return '';
  }

  public viewAttendanceAttachment(att: any, dateLabel?: string) {
    if (!att) return;
    this.openAttachmentViewer(
      att,
      dateLabel || this.dateToMonthDayYear(this.attendanceTargetDate)
    );
  }

  // 🔧 REPLACE your current method with this:
  private openAttachmentViewer(att: any, dateLabel: string) {
    const kind = this.attachmentKind(att);
    const url = this.attachmentUrl(att);
    if (!kind || !url) return;

    const takenAtDate =
      this.coerceToDate(att?.takenAt) ||
      this.coerceToDate(att?.createdAt) ||
      this.coerceToDate(att?.uploadedAt) ||
      null;

    // Map any non-union source into the allowed set
    const proposedSource =
      (att?.takenAtSource as string) ||
      (att?.createdAt
        ? 'fileLastModified'
        : att?.uploadedAt
        ? 'storageUploadedAt'
        : 'unknown');

    const allowed = new Set([
      'exif',
      'fileLastModified',
      'storageUploadedAt',
      'unknown',
      '',
    ]);
    const normalizedSource = allowed.has(proposedSource)
      ? proposedSource
      : 'unknown';

    this.attachmentViewer = {
      open: true,
      url,
      kind,
      dateLabel,
      takenAt: takenAtDate,
      takenAtSource: normalizedSource as
        | 'exif'
        | 'fileLastModified'
        | 'storageUploadedAt'
        | 'unknown'
        | '',
      // ✅ include the new fields so the object matches the type
      deviceLabel: this.buildDeviceLabel(att?.device, att?.ua),
      photoHash: att?.photoHash || '',
    };

    // Fallback to Storage upload time if still missing
    if (!this.attachmentViewer.takenAt && att?.url) {
      this.storageUploadedAt(att.url).then((d: Date | null) => {
        if (d && !this.attachmentViewer.takenAt) {
          this.attachmentViewer.takenAt = d;
          this.attachmentViewer.takenAtSource = 'storageUploadedAt';
        }
      });
    }
  }

  // Helper to build ISO range for Firestore query
  private monthIsoRange(month: number, year: number) {
    const m = String(month).padStart(2, '0');
    const startISO = `${year}-${m}-01`;
    const daysInMonth = new Date(year, month, 0).getDate();
    const endISO = `${year}-${m}-${String(daysInMonth).padStart(2, '0')}`;
    return { startISO, endISO };
  }

  private async loadMonthAttendanceAttachments(month: number, year: number) {
    this.monthAttachmentsByLabel = {};

    const userId = this.auth.currentUser?.uid; // your current choice
    const employeeId = this.employee?.uid;
    if (!userId || !employeeId) return;

    const { startISO, endISO } = this.monthIsoRange(month, year);

    const attendanceColl = this.afs.collection(
      `users/${userId}/employees/${employeeId}/attendance`,
      (ref) =>
        ref.where('dateISO', '>=', startISO).where('dateISO', '<=', endISO)
    );

    const monthSnap = await firstValueFrom(attendanceColl.get());
    const tasks = monthSnap.docs.map(async (dayDoc) => {
      const d = dayDoc.data() as any;
      const label = this.normalizeLabel(d?.dateLabel, d?.dateISO);
      if (!label) return;

      const attColl = this.afs.collection(
        `users/${userId}/employees/${employeeId}/attendance/${dayDoc.id}/attachments`,
        (ref) => ref.orderBy('uploadedAt', 'desc') // works with numeric uploadedAt
      );
      const attSnap = await firstValueFrom(attColl.get());
      // let atts = attSnap.docs.map((s) => s.data());
      const atts = attSnap.docs
        .map((s) => s.data() as any)
        .sort((a, b) => {
          const ta = typeof a.takenAt === 'number' ? a.takenAt : -Infinity;
          const tb = typeof b.takenAt === 'number' ? b.takenAt : -Infinity;
          const ua = this.ts(a.uploadedAt);
          const ub = this.ts(b.uploadedAt);
          // Prefer takenAt; if missing, fall back to uploadedAt
          return (tb !== -Infinity ? tb : ub) - (ta !== -Infinity ? ta : ua);
        });

      if (!atts.length) return;

      if (!this.monthAttachmentsByLabel[label]) {
        this.monthAttachmentsByLabel[label] = [];
      }
      this.monthAttachmentsByLabel[label].push(...atts);
    });

    await Promise.all(tasks);
  }

  /** Normalize any of:
   * "8-12-2025"                -> "8-12-2025"
   * "8-12-2025-11-56-21"       -> "8-12-2025"
   * and if missing, use dateISO "2025-08-12" -> "8-12-2025"
   */
  private normalizeLabel(dateLabel?: string, dateISO?: string): string {
    if (dateLabel) {
      const p = dateLabel.split('-');
      if (p.length >= 3) return `${+p[0]}-${+p[1]}-${p[2]}`;
    }
    if (dateISO) {
      const [y, m, d] = dateISO.split('-').map(Number);
      return `${m}-${d}-${y}`;
    }
    return '';
  }
  private pickLatestAttachment(list: any[]) {
    return list.slice().sort((a, b) => {
      const ta = typeof a.takenAt === 'number' ? a.takenAt : -Infinity;
      const tb = typeof b.takenAt === 'number' ? b.takenAt : -Infinity;
      const ua = this.ts(a.uploadedAt);
      const ub = this.ts(b.uploadedAt);
      return (tb !== -Infinity ? tb : ub) - (ta !== -Infinity ? ta : ua);
    })[0];
  }

  private labelToDateParts(
    label: string
  ): { y: number; m: number; d: number } | null {
    if (!label) return null;
    const parts = label.split('-');
    if (parts.length < 3) return null;
    const m = Number(parts[0]);
    const d = Number(parts[1]);
    const y = Number(parts[2]);
    if (!Number.isFinite(m) || !Number.isFinite(d) || !Number.isFinite(y)) {
      return null;
    }
    return { y, m, d };
  }

  private isFutureKinDateLabel(label: string): boolean {
    const parts = this.labelToDateParts(label);
    if (!parts) return false;
    const today = this.kinParts(new Date());
    if (parts.y !== today.y) return parts.y > today.y;
    if (parts.m !== today.m) return parts.m > today.m;
    return parts.d > today.d;
  }

  private findAttachmentForDay(dateLabel: string) {
    const normalizedDate = this.normalizeLabel(dateLabel);

    // 1) subcollection cache
    const list =
      this.monthAttachmentsByLabel[normalizedDate] ||
      this.monthAttachmentsByLabel[dateLabel];
    if (list?.length) return this.pickLatestAttachment(list);

    // 2) legacy fallback (your existing code below) ...
    const legacy = (this.employee as any)?.attendanceAttachments || {};
    const keys = Object.keys(legacy).filter(
      (k) =>
        k.startsWith(dateLabel) || this.normalizeLabel(k) === normalizedDate
    );
    if (!keys.length) return null;
    const bestKey = keys.reduce((p, c) => {
      const P = p.split('-'),
        C = c.split('-');
      const tp = (+P[3] || 0) * 3600 + (+P[4] || 0) * 60 + (+P[5] || 0);
      const tc = (+C[3] || 0) * 3600 + (+C[4] || 0) * 60 + (+C[5] || 0);
      return tc > tp ? c : p;
    });
    return legacy[bestKey];
  }

  private async prepareAttendanceUploadFile(
    file: File
  ): Promise<AttendancePreparedPhoto> {
    if (file.type.startsWith('video/')) {
      return {
        file,
        originalSize: file.size,
        uploadSize: file.size,
        width: 0,
        height: 0,
      };
    }

    let decodedInput: Blob = file;
    const isHeic =
      /image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
    if (isHeic) {
      try {
        const heic2any = (await import('heic2any')).default;
        const converted = await heic2any({
          blob: file,
          toType: 'image/jpeg',
          quality: 0.9,
        });
        decodedInput = Array.isArray(converted) ? converted[0] : converted;
      } catch (error) {
        console.error('Attendance HEIC conversion failed:', error);
        throw new Error('Impossible de convertir cette photo HEIC.');
      }
    }

    return prepareAttendancePhoto(file, { decodedInput });
  }

  private runAttendancePhotoUpload(
    em: any,
    uploadFile: File,
    fingerprint: string,
    dateISO: string,
    dateLabel: string
  ): Promise<any | null> {
    const generation = Number(em._attendanceUploadGeneration || 0);
    const contextKey = `${dateISO}|${fingerprint}`;
    em._attendanceUploadContext = contextKey;
    em._attendanceUploadError = null;
    em._attendanceUploadPhase = 'uploading';
    em._attendanceUploadProgress = 0;
    em._uploading = true;

    const promise = this.data
      .uploadAttendanceAttachment(
        uploadFile,
        em.uid!,
        this.auth.currentUser.uid,
        dateISO,
        this.auth.currentUser?.uid || 'unknown',
        dateLabel,
        this.fns,
        {
          timeoutMs: 90_000,
          onProgress: (percentage) => {
            if (Number(em._attendanceUploadGeneration || 0) === generation) {
              em._attendanceUploadProgress = Math.round(percentage);
            }
          },
          onPhase: (phase) => {
            if (Number(em._attendanceUploadGeneration || 0) === generation) {
              em._attendanceUploadPhase = phase;
            }
          },
          onTask: (task) => {
            if (Number(em._attendanceUploadGeneration || 0) === generation) {
              em._attendanceUploadTask = task;
            } else {
              Promise.resolve(task?.cancel?.()).catch(() => undefined);
            }
          },
        }
      )
      .then((attachment) => {
        if (Number(em._attendanceUploadGeneration || 0) !== generation) {
          this.deleteUnconfirmedAttendanceObject(attachment.path);
          return null;
        }
        em._uploadedAttendanceAttachment = {
          dateISO,
          fingerprint,
          attachment,
        };
        em._attendanceUploadPhase = 'ready';
        em._attendanceUploadProgress = 100;
        void this.startAttendancePhotoVerification(
          em,
          attachment,
          dateISO,
          fingerprint,
          generation
        );
        return attachment;
      })
      .catch((error) => {
        if (Number(em._attendanceUploadGeneration || 0) === generation) {
          em._attendanceUploadError = error;
          em._attendanceUploadPhase = 'error';
        }
        console.error('Attendance photo upload failed:', error);
        return null;
      })
      .finally(() => {
        if (Number(em._attendanceUploadGeneration || 0) === generation) {
          em._attendanceUploadTask = null;
          em._uploading = false;
        }
      });

    em._attendanceUploadPromise = promise;
    return promise;
  }

  private async ensureAttendancePhotoUploaded(
    em: any,
    uploadFile: File,
    fingerprint: string,
    dateISO: string,
    dateLabel: string
  ): Promise<any> {
    const reusable = em._uploadedAttendanceAttachment;
    if (
      reusable?.dateISO === dateISO &&
      reusable?.fingerprint === fingerprint &&
      reusable?.attachment
    ) {
      return reusable.attachment;
    }

    const contextKey = `${dateISO}|${fingerprint}`;
    if (
      em._attendanceUploadContext === contextKey &&
      em._attendanceUploadPromise
    ) {
      const activeResult = await em._attendanceUploadPromise;
      if (activeResult) return activeResult;
    }

    const retried = await this.runAttendancePhotoUpload(
      em,
      uploadFile,
      fingerprint,
      dateISO,
      dateLabel
    );
    if (!retried) {
      throw (
        em._attendanceUploadError ||
        new Error('Le téléversement de la photo a échoué.')
      );
    }
    return retried;
  }

  private startAttendancePhotoVerification(
    em: any,
    attachment: any,
    dateISO: string,
    fingerprint: string,
    generation = Number(em._attendanceUploadGeneration || 0)
  ): Promise<AttendancePhotoVerificationResult | null> {
    const contextKey = `${dateISO}|${fingerprint}|${attachment?.path || ''}`;
    if (
      em._attendanceVerificationContext === contextKey &&
      em._attendanceVerificationPromise &&
      em._attendanceVerificationState === 'checking'
    ) {
      return em._attendanceVerificationPromise;
    }

    em._attendanceVerificationContext = contextKey;
    em._attendanceVerificationState = 'checking';
    em._attendanceVerificationError = null;
    const promise = this.data
      .verifyAttendancePhoto(
        this.fns,
        em.uid!,
        dateISO,
        attachment.path
      )
      .then((result) => {
        if (Number(em._attendanceUploadGeneration || 0) !== generation) {
          return null;
        }
        em._attendanceVerificationResult = result;
        em._attendanceVerificationState = result.verdict;
        return result;
      })
      .catch((error) => {
        if (Number(em._attendanceUploadGeneration || 0) === generation) {
          em._attendanceVerificationError = error;
          em._attendanceVerificationState = 'error';
        }
        console.error('Attendance photo verification failed:', error);
        return null;
      })
      .finally(() => {
        if (
          Number(em._attendanceUploadGeneration || 0) === generation &&
          em._attendanceVerificationState === 'error'
        ) {
          em._attendanceVerificationPromise = null;
        }
      });
    em._attendanceVerificationPromise = promise;
    return promise;
  }

  private async ensureAttendancePhotoVerified(
    em: any,
    attachment: any,
    dateISO: string,
    fingerprint: string
  ): Promise<AttendancePhotoVerificationResult> {
    const contextKey = `${dateISO}|${fingerprint}|${attachment?.path || ''}`;
    if (
      em._attendanceVerificationContext === contextKey &&
      em._attendanceVerificationResult
    ) {
      return em._attendanceVerificationResult;
    }
    const result = await this.startAttendancePhotoVerification(
      em,
      attachment,
      dateISO,
      fingerprint
    );
    if (!result) {
      throw (
        em._attendanceVerificationError ||
        new Error('La vérification de la photo a échoué. Réessayez.')
      );
    }
    return result;
  }

  onAttachmentSelected(em: any, evt: Event) {
    const input = evt.target as HTMLInputElement;
    const file = input.files?.[0];
    this.clearAttachment(em);
    em._attachmentError = '';
    em._attachmentUA = this.getUaInfo();
    em._attachmentSoftId = this.ensureSoftDeviceId();

    if (!file) return;

    // validate type/size (existing code)
    const isOkType = file.type.startsWith('image/');
    const maxBytes = 10 * 1024 * 1024;
    if (!isOkType) {
      em._attachmentError = 'Seuls les fichiers image sont autorisés.';
      return;
    }
    if (file.size > maxBytes) {
      em._attachmentError = 'Fichier trop volumineux (max 10 Mo).';
      return;
    }

    // keep file + preview
    em._attachmentFile = file;
    em._attachmentType = file.type;
    em._attachmentSize = file.size;
    em._attendanceOriginalSize = file.size;
    em._attachmentPreview = URL.createObjectURL(file);

    // Extract optional audit metadata in parallel while the employee reviews
    // the preview. Metadata failures must never prevent a valid photo upload.
    em._attachmentExifPromise = this.readAttendanceExifTags(file);
    em._attachmentTakenAtPromise = em._attachmentExifPromise
      .then((tags: any) => this.readFirstCreated(file, tags))
      .catch(() => ({
        date: file.lastModified ? new Date(file.lastModified) : null,
        source: file.lastModified ? 'fileLastModified' : 'unknown',
      }))
      .then((info: any) => {
        if (em._attachmentFile !== file) return;
        em._attachmentTakenAt = info.date;
        em._attachmentTakenAtSource = info.source;
      });
    const devicePromise = em._attachmentExifPromise
      .then((tags: any) => this.readExifDeviceInfo(file, tags))
      .catch(() => null)
      .then((device: any) => {
        if (em._attachmentFile === file) {
          em._attachmentDeviceInfo = device;
        }
      });
    const hashPromise = this.hashFile(file)
      .catch(() => null)
      .then((hash) => {
        if (em._attachmentFile === file) {
          em._attachmentHash = hash;
        }
      });
    em._attachmentMetadataPromise = Promise.all([
      em._attachmentTakenAtPromise,
      devicePromise,
      hashPromise,
    ]).then(() => undefined);

    const generation = Number(em._attendanceUploadGeneration || 0);
    em._attendanceUploadPhase = 'preparing';
    const preparationPromise = this.prepareAttendanceUploadFile(file)
      .then((prepared) => {
        if (
          Number(em._attendanceUploadGeneration || 0) !== generation ||
          em._attachmentFile !== file
        ) {
          return null;
        }

        em._attendancePreparedFile = prepared.file;
        em._attendancePreparedSize = prepared.uploadSize;
        em._attendanceUploadPhase = 'uploading';
        if (prepared.file.type.startsWith('image/')) {
          if (
            typeof em._attachmentPreview === 'string' &&
            em._attachmentPreview.startsWith('blob:')
          ) {
            URL.revokeObjectURL(em._attachmentPreview);
          }
          em._attachmentPreview = URL.createObjectURL(prepared.file);
          em._attachmentType = prepared.file.type;
        }

        const target = this.attendanceTargetDate
          ? new Date(this.attendanceTargetDate.getTime())
          : this.resolveAttendanceTargetDate(this.attendanceMode);
        const dateISO = this.isoFromKinDate(target);
        const dateLabel = this.dateToMonthDayYear(target);
        const fingerprint = attendanceFileFingerprint(file);
        this.runAttendancePhotoUpload(
          em,
          prepared.file,
          fingerprint,
          dateISO,
          dateLabel
        );
        return prepared;
      })
      .catch((error) => {
        if (Number(em._attendanceUploadGeneration || 0) === generation) {
          em._attachmentError =
            error?.message || 'Impossible de préparer cette photo.';
          em._attendanceUploadError = error;
          em._attendanceUploadPhase = 'error';
          em._uploading = false;
        }
        console.error('Attendance photo preparation failed:', error);
        return null;
      });
    em._attendancePreparationPromise = preparationPromise;
  }

  /** Try to read the original capture/creation date from EXIF/QuickTime.
   *  Falls back to the file's lastModified when EXIF isn't present. */
  private async readFirstCreated(file: File, parsedTags?: any): Promise<{
    date: Date | null;
    source:
      | 'exif'
      | 'filename'
      | 'mp4-mvhd'
      | 'mp4-mdhd'
      | 'fileLastModified'
      | 'storageUploadedAt'
      | 'unknown';
  }> {
    // 1) Try EXIF / QuickTime metadata via exifr
    try {
      const tags: any =
        parsedTags === undefined ? await exifr.parse(file) : parsedTags;
      const candidates: (Date | undefined)[] = [
        tags?.DateTimeOriginal,
        tags?.CreateDate,
        tags?.MediaCreateDate,
        tags?.TrackCreateDate,
        tags?.ModifyDate,
      ];
      const valid = candidates.filter(
        (d): d is Date => d instanceof Date && !isNaN(d.getTime())
      );
      if (valid.length) {
        const earliest = valid.reduce((a, b) =>
          a.getTime() <= b.getTime() ? a : b
        );
        return { date: earliest, source: 'exif' };
      }
    } catch {
      /* ignore */
    }

    // 2) Filename heuristics (very common on Android)
    const fromName = this.parseTakenAtFromFilename(file.name);
    if (fromName) return { date: fromName, source: 'filename' };

    // 3) MP4 container (mvhd/mdhd). Read small chunk only; good last resort.
    if (file.type.startsWith('video/')) {
      const mp4 = await this.parseMp4CreationTime(file);
      if (mp4.date) return mp4;
    }

    // 4) Fallback: file system timestamp (often "now" on Android galleries)
    if (file.lastModified)
      return { date: new Date(file.lastModified), source: 'fileLastModified' };

    return { date: null, source: 'unknown' };
  }

  /** For older attachments that don’t have EXIF saved yet, use Storage upload time */
  private async storageUploadedAt(url: string): Promise<Date | null> {
    try {
      const meta = await this.storage.storage.refFromURL(url).getMetadata();
      return meta?.timeCreated ? new Date(meta.timeCreated) : null;
    } catch {
      return null;
    }
  }
  // Put this near your other helpers
  private ts(v: any): number {
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
      const n = Date.parse(v);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  /** Try common Android/Gallery filename patterns to recover the timestamp. */
  private parseTakenAtFromFilename(name: string): Date | null {
    const n = name;

    const pats: RegExp[] = [
      // VID_YYYYMMDD_HHMMSS.mp4   (Samsung, many Android)
      /VID[_-]?(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/i,
      // PXL_YYYYMMDD_HHMMSS.*.MP4 (Google Camera / Pixel)
      /PXL[_-]?(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/i,
      // WhatsApp Video 2024-06-01 at 12.34.56.mp4
      /WhatsApp\s+Video\s+(\d{4})-(\d{2})-(\d{2})\s+at\s+(\d{2})\.(\d{2})\.(\d{2})/i,
      // Generic YYYYMMDD_HHMMSS
      /(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/,
    ];

    for (const rx of pats) {
      const m = n.match(rx);
      if (m) {
        const [, y, mo, d, h, mi, s] = m;
        const dt = new Date(
          Number(y),
          Number(mo) - 1,
          Number(d),
          Number(h),
          Number(mi),
          Number(s)
        );
        if (Number.isFinite(+dt)) return dt;
      }
    }
    return null;
  }

  /** Optional: light MP4 parser to read creation time from mvhd/mdhd (seconds since 1904-01-01 UTC). */
  private async parseMp4CreationTime(file: File): Promise<{
    date: Date | null;
    source: 'mp4-mvhd' | 'mp4-mdhd' | 'unknown';
  }> {
    try {
      // Read only the first few MB to keep it snappy; most phones place 'moov' up front.
      const CHUNK = Math.min(file.size, 2 * 1024 * 1024);
      const buf = await file.slice(0, CHUNK).arrayBuffer();
      const data = new DataView(buf);
      const len = data.byteLength;
      let offset = 0;
      const MP4_EPOCH = Math.floor(Date.UTC(1904, 0, 1) / 1000);

      const u32 = (o: number) => data.getUint32(o);
      const u64 = (o: number) =>
        data.getUint32(o) * 2 ** 32 + data.getUint32(o + 4);
      const typeAt = (o: number) =>
        String.fromCharCode(
          data.getUint8(o + 4),
          data.getUint8(o + 5),
          data.getUint8(o + 6),
          data.getUint8(o + 7)
        );

      while (offset + 8 <= len) {
        const size = u32(offset);
        if (!size || size < 8) break;
        const type = typeAt(offset);

        if (type === 'mvhd' || type === 'mdhd') {
          const boxStart = offset + 8;
          const version = data.getUint8(boxStart);
          let secs: number;
          if (version === 1) {
            // creation_time is 8 bytes at boxStart+4
            secs = Number(u64(boxStart + 4)) - MP4_EPOCH;
          } else {
            // version 0: creation_time is 4 bytes at boxStart+4
            secs = u32(boxStart + 4) - MP4_EPOCH;
          }
          if (secs > 0 && secs < 1e12) {
            return {
              date: new Date(secs * 1000),
              source: type === 'mvhd' ? 'mp4-mvhd' : 'mp4-mdhd',
            };
          }
        }

        offset += size; // jump to next box
      }
    } catch {
      // ignore
    }
    return { date: null, source: 'unknown' };
  }
  private coerceToDate(v: any): Date | null {
    if (!v) return null;
    if (v instanceof Date && !isNaN(+v)) return v;

    if (typeof v === 'number') {
      // handle seconds vs milliseconds
      const ms = v < 1e12 ? v * 1000 : v;
      const d = new Date(ms);
      return isNaN(+d) ? null : d;
    }

    if (typeof v === 'string') {
      const n = Date.parse(v);
      return Number.isFinite(n) ? new Date(n) : null;
    }

    // Firestore Timestamp (both compat and mod SDKs expose .toDate())
    if (v && typeof v.toDate === 'function') {
      try {
        const d = v.toDate();
        return d instanceof Date && !isNaN(+d) ? d : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  formatKinshasa(val: any, locale = 'fr'): string {
    const d = this.coerceToDate(val);
    if (!d) return ''; // keep empty so your UI shows only the label

    try {
      return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'medium',
        timeZone: 'Africa/Kinshasa',
      }).format(d);
    } catch {
      // Fallback for rare environments lacking the IANA zone:
      // show Kinshasa by formatting UTC after adding +1h
      const plus1h = new Date(d.getTime() + 60 * 60 * 1000);
      return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'medium',
        timeZone: 'UTC',
      }).format(plus1h);
    }
  }

  /** Turn a Date into Kinshasa local parts */
  private kinParts(d: Date) {
    const fmt = new Intl.DateTimeFormat('fr-CD', {
      timeZone: 'Africa/Kinshasa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const map: any = {};
    fmt.forEach((p) => (map[p.type] = p.value));
    return {
      y: Number(map.year),
      m: Number(map.month),
      d: Number(map.day),
      hh: Number(map.hour),
      mm: Number(map.minute),
      ss: Number(map.second),
    };
  }

  private sameKinDay(a: Date, b: Date): boolean {
    const A = this.kinParts(a),
      B = this.kinParts(b);
    return A.y === B.y && A.m === B.m && A.d === B.d;
  }

  /** Build your "M-D-YYYY-HH-mm-ss" label from Kinshasa local time */
  private kinLabelFromDate(d: Date): string {
    const p = this.kinParts(d);
    const M = String(p.m); // no leading zero as in your keys
    const D = String(p.d);
    const Y = String(p.y);
    const HH = String(p.hh).padStart(2, '0');
    const MM = String(p.mm).padStart(2, '0');
    const SS = String(p.ss).padStart(2, '0');
    return `${M}-${D}-${Y}-${HH}-${MM}-${SS}`;
  }

  /** Core rule:
   *  - same Kinshasa day & time <= 09:05 → 'P'
   *  - same Kinshasa day & time  > 09:05 → 'L'
   *  - any other day (past/future)       → 'F'
   */
  computeAttendanceFromPhoto(
    takenAt: Date | null,
    targetDay: Date = this.attendanceTargetDate
  ): 'P' | 'L' | 'F' | '' {
    if (!takenAt) return '';
    const reference = targetDay ? new Date(targetDay.getTime()) : new Date();
    if (!this.sameKinDay(takenAt, reference)) return 'F';

    const { hour: H, minute: M } = this.getCutoffFor(reference);
    const p = this.kinParts(takenAt); // expects p.hh / p.mm in Kinshasa time
    if (p.hh < H) return 'P';
    if (p.hh > H) return 'L';
    return p.mm <= M ? 'P' : 'L';
  }

  async confirmPhotoAttendance(employee: any) {
    if (!employee._attachmentFile) {
      alert("Ajoutez d'abord une photo (obligatoire).");
      return;
    }

    if (employee._attachmentTakenAtPromise) {
      await employee._attachmentTakenAtPromise;
    }

    const when: Date | null = employee._attachmentTakenAt || null;
    if (!when) {
      alert(
        'Impossible de lire la date de la photo (EXIF/dern. modif). Réessayez.'
      );
      return;
    }

    const targetDay =
      this.attendanceTargetDate ||
      this.resolveAttendanceTargetDate(this.attendanceMode);
    const status = this.computeAttendanceFromPhoto(when, targetDay);
    if (!status) {
      alert('Statut non déterminé. Ajoutez une photo valide.');
      return;
    }

    this.attendance = status; // used by your pipeline
    const label =
      this.attendanceMode === 'today'
        ? ''
        : this.buildLabelForTarget(targetDay, when);
    await this.addAttendanceForEmployee(employee, status, label, targetDay);
  }

  /** Kinshasa-localized Date from a UTC/Local Date */
  private kinDate(d: Date): Date {
    return new Date(d.toLocaleString('en-US', { timeZone: 'Africa/Kinshasa' }));
  }

  /** Saturday in Kinshasa? (0=Sun…6=Sat) */
  private isKinSaturday(d: Date): boolean {
    return this.kinDate(d).getDay() === 6;
  }

  /** Returns the cutoff (hour, minute) for a given Kinshasa day */
  private getCutoffFor(d: Date): { hour: number; minute: number } {
    // added the new set time for the employee for a particularone.
    let lH = Number(this.employee.arrivalHour) || this.limitHour;
    let lM = Number(this.employee.arrivalMinute) || this.limitMinutes;
    return this.isKinSaturday(d)
      ? { hour: 11, minute: 5 }
      : { hour: lH, minute: lM };
  }

  /** Label for today's cutoff in Kinshasa (e.g., "09:05" or "11:05" on Saturday) */
  get todayCutoffLabel(): string {
    const { hour, minute } = this.getCutoffFor(new Date());
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  /** Persist a soft, per-browser device id (clears if user wipes storage). */
  private ensureSoftDeviceId(): string {
    const KEY = 'fg_device_id';
    let id = localStorage.getItem(KEY);
    if (!id) {
      // crypto.randomUUID() supported in modern browsers
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  }

  /** User-agent info without permissions (falls back on navigator.userAgent). */
  private getUaInfo() {
    const nav: any = navigator as any;
    // UA-CH if available
    const uaData = nav.userAgentData || null;
    return {
      // High-level hints
      brands: uaData?.brands || null,
      mobile: uaData?.mobile ?? null,
      platform: uaData?.platform || null,

      // Legacy UA fallback
      ua: navigator.userAgent,

      // Some extra non-identifying signals
      language: navigator.language,
      screen: {
        w: window.screen?.width,
        h: window.screen?.height,
        dpr: window.devicePixelRatio || 1,
      },
    };
  }

  private async readAttendanceExifTags(file: File): Promise<any | null> {
    try {
      return await (exifr as any).parse(file, {
        pick: [
          'DateTimeOriginal',
          'CreateDate',
          'MediaCreateDate',
          'TrackCreateDate',
          'ModifyDate',
          'Make',
          'Model',
          'Software',
          'ImageUniqueID',
          'BodySerialNumber',
          'LensModel',
        ],
      });
    } catch (error) {
      console.warn('Attendance EXIF parse failed', error);
      return null;
    }
  }

  /** Read useful EXIF fields from an image file. */
  private async readExifDeviceInfo(file: File, parsedTags?: any) {
    try {
      const tags =
        parsedTags === undefined
          ? await (exifr as any).parse(file, {
              pick: [
                'Make',
                'Model',
                'Software',
                'ImageUniqueID',
                'BodySerialNumber',
                'LensModel',
                'CreateDate',
                'DateTimeOriginal',
              ],
            })
          : parsedTags;
      return {
        make: tags?.Make || null,
        model: tags?.Model || null,
        software: tags?.Software || null,
        imageUniqueId: tags?.ImageUniqueID || null, // often missing
        serial: tags?.BodySerialNumber || null, // almost always missing
        lens: tags?.LensModel || null,
      };
    } catch (e) {
      console.warn('EXIF parse failed', e);
      return null;
    }
  }

  /** SHA-256 of the file (detects re-uploads/reuse; not perceptual). */
  private async hashFile(file: File): Promise<string> {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const bytes = Array.from(new Uint8Array(digest));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /* ─── Appliquer le choix du modal ────────────────────────────── */
  async applySelectedAttendanceState() {
    if (!this.statePickerKey) {
      return;
    }

    if (this.statePickerMode === 'admin') {
      if (!this.auth.isAdmninistrator) {
        return;
      }
      const key = this.statePickerKey;
      const choice = this.selectedState; // '' means "empty" → delete
      const newAtt = { ...(this.employee.attendance ?? {}) };

      if (!choice) {
        if (newAtt[key] !== undefined) delete newAtt[key];
      } else {
        newAtt[key] = choice;
      }

      try {
        await this.data.updateEmployeeAttendance(newAtt, this.employee.uid!);
        this.employee.attendance = newAtt;
        this.invalidateAttendanceRuleCaches();
        this.generateAttendanceTable(this.givenMonth, this.givenYear);
      } catch (e) {
        alert('❌ Impossible de mettre à jour la présence');
        console.error(e);
      } finally {
        this.closeStatePicker();
      }
      return;
    }

    if (this.auth.isAdmninistrator) {
      return;
    }

    const normalizedLabel = this.normalizeLabel(this.statePickerKey);
    if (this.hasAttendanceForLabel(normalizedLabel)) {
      alert('Cette journée est déjà renseignée.');
      this.closeStatePicker();
      return;
    }
    if (this.isFutureKinDateLabel(normalizedLabel)) {
      this.closeStatePicker();
      return;
    }

    if (this.selectedState !== 'V') {
      alert("Option non autorisée pour l'employé.");
      return;
    }

    const employeeId = this.employee?.uid;
    if (!employeeId) {
      alert("Impossible d'identifier l'employé pour cette action.");
      return;
    }

    const acceptedVacations =
      Number(this.employee.vacationAcceptedNumberOfDays) || 0;
    const remainingDays = this.getVacationTotalDays() - acceptedVacations;
    if (remainingDays <= 0) {
      alert(
        "Vous n'avez plus de jours de vacances disponibles pour cette période."
      );
      this.closeStatePicker();
      return;
    }

    const confirmed = confirm(
      'Confirmez-vous vouloir marquer cette journée comme vacances ? Seul un administrateur pourra modifier ce choix.'
    );
    if (!confirmed) {
      return;
    }

    const newAtt = { ...(this.employee.attendance ?? {}) };
    newAtt[normalizedLabel] = 'V';
    const updatedAccepted = acceptedVacations + 1;

    try {
      await this.data.updateEmployeeAttendance(newAtt, employeeId);
      await this.data.updateEmployeeNumberOfAcceptedVacation(
        updatedAccepted.toString(),
        employeeId
      );
      this.employee.attendance = newAtt;
      this.employee.vacationAcceptedNumberOfDays = updatedAccepted.toString();
      this.invalidateAttendanceRuleCaches();
      this.vacation = Math.max(
        0,
        this.getVacationTotalDays() - updatedAccepted
      );
      this.generateAttendanceTable(this.givenMonth, this.givenYear);
    } catch (e) {
      alert('❌ Impossible de marquer cette journée comme vacances.');
      console.error(e);
    } finally {
      this.closeStatePicker();
    }
  }

  /* ─── Supprimer explicitement l’état courant ─────────────────── */
  async deleteAttendanceStateForKey() {
    if (!this.auth.isAdmninistrator || !this.statePickerKey) return;

    const key = this.statePickerKey;
    const newAtt = { ...(this.employee.attendance ?? {}) };
    if (newAtt[key] === undefined) {
      this.closeStatePicker();
      return;
    }

    try {
      //  delete this.employee.attendance[date];
      delete newAtt[key];
      this.data.updateEmployeeAttendanceRejection(newAtt, this.employee.uid!);
      // await this.data.updateEmployeeAttendance(newAtt, this.employee.uid!);
      this.employee.attendance = newAtt;
      this.invalidateAttendanceRuleCaches();
      this.generateAttendanceTable(this.givenMonth, this.givenYear);
    } catch (e) {
      alert('❌ Impossible de supprimer cet état');
      console.error(e);
    } finally {
      this.closeStatePicker();
    }
  }

  public closeStatePicker() {
    this.showStatePickerModal = false;
    this.statePickerKey = '';
    this.statePickerCurr = undefined;
    this.selectedState = '';
    this.statePickerMode = 'admin';
    this.activePickerStates = this.pickerStates;
  }

  private mmKey(y: number, m: number) {
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  private rgbaFromRgb(rgb: string, alpha = 0.88) {
    // "rgb(255, 0, 0)" -> "rgba(255, 0, 0, 0.88)"
    return rgb.replace('rgb(', 'rgba(').replace(')', `,${alpha})`);
  }

  private async loadDayTotalsForMonth(
    month: number,
    year: number
  ): Promise<void> {
    const requestId = ++this.monthlyDayTotalsRequestId;
    this.monthlyDayTotals = {};
    this.monthlyDayTotalsLoadedKey = '';
    const ownerUid = this.auth.currentUser?.uid;
    const empUid = this.employee?.uid;
    if (!ownerUid || !empUid) return;

    if (this.isAmountPerformanceMode) this.watchLiveAmountPerformance();

    const monthKey = this.mmKey(year, month);
    const records = await this.fetchEmployeeAmountRecordsForMonth(ownerUid, empUid, month, year);
    if (requestId !== this.monthlyDayTotalsRequestId || this.auth.currentUser?.uid !== ownerUid || this.employee?.uid !== empUid ||
        Number(this.givenMonth) !== month || Number(this.givenYear) !== year) return;
    this.monthlyDayTotals = Object.fromEntries(records.map((record) => [record.dayKey, record]));
    this.monthlyDayTotalsLoadedKey = monthKey;
  }

  private async fetchEmployeeAmountRecordsForMonth(
    ownerUid: string, employeeUid: string, month: number, year: number
  ): Promise<AmountPerformanceDayRecord[]> {
    const rows = await this.data.getEmployeeAmountRecordsForMonth(
      `${year}-${String(month).padStart(2, '0')}`, [ownerUid]
    );
    return rows.filter((row) => row.employeeUid === employeeUid);
  }

  generateCollectionsTable(month: number, year: number) {
    const body = document.getElementById('collections-body');
    if (!body) return;

    body.innerHTML = '';

    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDayIndex = new Date(year, month - 1, 1).getDay();

    let date = 1;
    for (let i = 0; i < 6; i++) {
      const row = document.createElement('tr');

      for (let j = 0; j < 7; j++) {
        const cell = document.createElement('td');

        if (i === 0 && j < firstDayIndex) {
          cell.classList.add('not-filled');
          cell.innerHTML = '';
        } else if (date > daysInMonth) {
          cell.classList.add('bg-gray-200', 'p-16');
          cell.innerHTML = '';
        } else {
          const dayKey = `${month}-${date}-${year}`;
          const rec = this.monthlyDayTotals[dayKey];

          cell.classList.add('border', 'border-black', 'p-4', 'text-center');

          if (rec && (rec.expected > 0 || (rec.expectedPresent && rec.expected === 0 && rec.total > 0))) {
            const pct = Math.max(
              0,
              Math.min(100, rec.expected > 0 ? Math.round((rec.total / rec.expected) * 100) : 100)
            );
            const color = this.compute.getGradientColor(pct);
            cell.style.backgroundColor = this.rgbaFromRgb(color, 0.9);
            cell.style.color = '#fff';
            cell.innerHTML = `${date}<br>${pct}%`;
            cell.title = (this.isAdminUi ? `Total: ${rec.total.toLocaleString()} • Attendu: ${rec.expected.toLocaleString()}` : `${pct}%`) + (rec.expected === 0 ? ' · Objectif nul : 100 %' : '');
          } else if (rec && rec.expected === 0) {
            cell.classList.add('bg-slate-200');
            cell.innerHTML = `${date}<br>—`;
            cell.title = 'Attendu: 0';
          } else {
            // no data for that day
            cell.innerHTML = `${date}`;
          }
          if (this.isAdminUi) {
            cell.classList.add('cursor-pointer');
            const dayKey = `${month}-${date}-${year}`;
            cell.addEventListener('click', () =>
              this.openCollectionsEditor(dayKey)
            );
          }

          date++;
        }

        row.appendChild(cell);
      }

      body.appendChild(row);
      if (date > daysInMonth) break;
    }
  }

  // OPEN the editor for a given day
  openCollectionsEditor(dayKey: string) {
    if (!this.auth.isAdmninistrator) return;
    this.editorDayKey = dayKey;
    const rec: any = this.monthlyDayTotals?.[dayKey] || {};
    // if 0 or missing → show empty
    this.editorExpected =
      rec?.expected && Number(rec.expected) > 0 ? String(rec.expected) : '';
    this.editorTotal =
      rec?.total && Number(rec.total) > 0 ? String(rec.total) : '';
    this.editorErr = '';
    this.showCollectionsEditor = true;
  }

  private pathForDayTotal(ownerUid: string, empUid: string, dayKey: string) {
    return `users/${ownerUid}/employees/${empUid}/dayTotals/${dayKey}`;
  }

  // SAVE (set / clear fields)
  async saveCollectionsEditor() {
    if (!this.auth.isAdmninistrator) return;
    const ownerUid = this.auth.currentUser?.uid;
    const empUid = this.employee?.uid;
    if (!ownerUid || !empUid || !this.editorDayKey) return;

    this.editorBusy = true;
    this.editorErr = '';
    try {
      const [mStr, , yStr] = this.editorDayKey.split('-');
      const monthKey = this.mmKey(Number(yStr), Number(mStr));
      const docRef = this.afs.doc(
        `users/${ownerUid}/employees/${empUid}/dayTotals/${this.editorDayKey}`
      );

      // 👇 Normalize to strings so trim() is always safe
      const expectedStr = String(this.editorExpected ?? '').trim();
      const totalStr = String(this.editorTotal ?? '').trim();

      const setData: any = { monthKey };
      const deletes: string[] = [];

      if (expectedStr === '') {
        deletes.push('expected');
      } else {
        const n = Number(expectedStr);
        if (Number.isNaN(n) || n < 0) throw new Error('Attendu invalide');
        setData.expected = n;
      }

      if (totalStr === '') {
        deletes.push('total');
      } else {
        const n = Number(totalStr);
        if (Number.isNaN(n) || n < 0) throw new Error('Total invalide');
        setData.total = n;
      }

      await docRef.set(setData, { merge: true });

      if (deletes.length) {
        const delPayload: any = {};
        deletes.forEach(
          (f) => (delPayload[f] = firebase.firestore.FieldValue.delete())
        );
        await docRef.update(delPayload).catch(() => {});
      }

      this.data.invalidateEmployeeMonthTotals(this.mmKey(this.givenYear, this.givenMonth));
      await this.loadDayTotalsForMonth(this.givenMonth, this.givenYear);
      this.generateCollectionsTable(this.givenMonth, this.givenYear);
      if (this.isAmountPerformanceMode) {
        this.amountPerformanceLoadedKey = '';
        this.resetHistoricalAmountPerformance();
        await Promise.all([
          this.loadAmountPerformancePreview(),
          this.loadHistoricalAmountPerformance(),
        ]);
      }
      this.showCollectionsEditor = false;
    } catch (e: any) {
      this.editorErr = e?.message || String(e);
    } finally {
      this.editorBusy = false;
    }
  }

  // QUICK helpers
  async clearExpectedOnly() {
    this.editorExpected = '';
    await this.saveCollectionsEditor();
  }
  async clearTotalOnly() {
    this.editorTotal = '';
    await this.saveCollectionsEditor();
  }

  // DELETE entire doc (table shows plain date = “empty”)
  async deleteCollectionsRecord() {
    if (!this.auth.isAdmninistrator) return;
    const ok = confirm('Supprimer entièrement cet enregistrement ?');
    if (!ok) return;

    const ownerUid = this.auth.currentUser?.uid;
    const empUid = this.employee?.uid;
    if (!ownerUid || !empUid || !this.editorDayKey) return;

    this.editorBusy = true;
    this.editorErr = '';
    try {
      await this.afs
        .doc(this.pathForDayTotal(ownerUid, empUid, this.editorDayKey))
        .delete();
      this.data.invalidateEmployeeMonthTotals(this.mmKey(this.givenYear, this.givenMonth));
      delete this.monthlyDayTotals[this.editorDayKey];
      this.generateCollectionsTable(this.givenMonth, this.givenYear);
      if (this.isAmountPerformanceMode) {
        this.amountPerformanceLoadedKey = '';
        this.resetHistoricalAmountPerformance();
        await Promise.all([
          this.loadAmountPerformancePreview(),
          this.loadHistoricalAmountPerformance(),
        ]);
      }
      this.showCollectionsEditor = false;
    } catch (e: any) {
      this.editorErr = e?.message || String(e);
    } finally {
      this.editorBusy = false;
    }
  }

  // === Ring geometry ===
  size = 220; // overall SVG size (px)
  strokeWidth = 16;

  get radius2() {
    return (this.size - this.strokeWidth) / 2;
  }
  get center() {
    return this.size / 2;
  }
  get circumference() {
    return 2 * Math.PI * this.radius2;
  }

  // The amount preview keeps its raw percentage, while the ring stays 0..100.
  get avgPerf(): number {
    return this.currentPerformanceVisualPercent;
  }

  // Unique-ish gradient id per month/year
  get gradId(): string {
    return `perfGrad-${this.givenYear}-${this.givenMonth}`;
  }

  // 0..100 -> stroke dasharray "drawn blank"
  progressDasharray(): string {
    const drawn = (this.avgPerf / 100) * this.circumference;
    return `${drawn} ${this.circumference}`;
  }

  // Use your existing gradient color util for consistency
  colorForPerf(n: number): string {
    return this.compute.getGradientColor(n); // returns e.g. "rgb(…)"
  }

  // 36 ticks from -90° baseline every 10% (i.e., 0..100 step 10 -> 11 ticks)
  ticks: number[] = Array.from({ length: 11 }, (_, i) => i * 36); // 360° * 10% = 36°

  /**
   * Check if employee has best team trophies
   */
  hasBestTeamTrophy(): boolean {
    return !!(
      this.employee.bestTeamTrophies &&
      this.employee.bestTeamTrophies.length > 0
    );
  }

  /**
   * Check if employee has best employee trophies
   */
  hasBestEmployeeTrophy(): boolean {
    return !!(
      this.employee.bestEmployeeTrophies &&
      this.employee.bestEmployeeTrophies.length > 0
    );
  }

  /**
   * Get formatted trophy date string
   */
  getTrophyDate(trophy: Trophy): string {
    if (!trophy || !trophy.month || !trophy.year) return '';
    const monthNames = [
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
    const monthIndex = parseInt(trophy.month, 10) - 1;
    const monthName =
      monthIndex >= 0 && monthIndex < 12
        ? monthNames[monthIndex]
        : trophy.month;
    return `${monthName} ${trophy.year}`;
  }

  /**
   * Get all team trophies for an employee
   */
  getTeamTrophies(): Trophy[] {
    return this.employee.bestTeamTrophies || [];
  }

  /**
   * Get all employee trophies for an employee
   */
  getEmployeeTrophies(): Trophy[] {
    return this.employee.bestEmployeeTrophies || [];
  }

  /**
   * Open trophy modal
   */
  openTrophyModal(type: 'team' | 'employee'): void {
    this.trophyModalType = type;
    this.trophyModalVisible = true;
  }

  /**
   * Close trophy modal
   */
  closeTrophyModal(): void {
    this.trophyModalVisible = false;
    this.trophyModalType = null;
  }

  /**
   * Get trophies for modal display
   */
  getModalTrophies(): Trophy[] {
    if (!this.trophyModalType) return [];
    return this.trophyModalType === 'team'
      ? this.employee.bestTeamTrophies || []
      : this.employee.bestEmployeeTrophies || [];
  }

  /**
   * Get modal title
   */
  getModalTitle(): string {
    if (!this.trophyModalType) return '';
    return this.trophyModalType === 'team'
      ? 'Trophées Meilleure Équipe'
      : 'Trophées Meilleur Employé';
  }
}
