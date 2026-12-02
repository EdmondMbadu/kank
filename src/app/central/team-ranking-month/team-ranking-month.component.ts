import { Component, OnDestroy, Type } from '@angular/core';
import type { PresencePerformanceSource } from './presence-performance/presence-performance.util';
import { Router } from '@angular/router';

import { Client } from 'src/app/models/client';
import {
  AttendanceAttachment,
  Employee,
  Trophy,
  WeeklyObjectiveBonus,
  WeeklyObjectiveDeduction,
} from 'src/app/models/employee';
import { User } from 'src/app/models/user';
import { IdeaSubmission } from 'src/app/models/idea';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { TimeService } from 'src/app/services/time.service';
import {
  PerformanceMetricMode,
  PerformanceMetricSettingsService,
} from 'src/app/services/performance-metric-settings.service';
import { DataService } from 'src/app/services/data.service';
import exifr from 'exifr';
import { firstValueFrom, from, merge, Subscription, timeout } from 'rxjs';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import {
  MoneyAvailabilityLocationOverride,
  MoneyAvailabilityPolicyActor,
  MoneyAvailabilityPolicyService,
} from 'src/app/services/money-availability-policy.service';
import {
  cloneMoneyAvailabilityRules,
  DEFAULT_MONEY_AVAILABILITY_POLICY,
  formatMoneyAvailabilityDate,
  formatMoneyAvailabilityRuleRange,
  formatOpenDaysLabel,
  getMoneyAvailability,
  MoneyAvailabilityPolicy,
  MoneyAvailabilityRule,
  validateMoneyAvailabilityRules,
} from 'src/app/utils/money-availability.util';
import {
  computeMonthlyPayrollAttendanceDeductions,
  computeMonthlyPayrollObjectiveAdjustments,
  computeMonthlyPayrollPayment,
  usesAttendanceOnlyPayroll,
} from 'src/app/utils/monthly-payroll.util';
import { defaultPayrollPeriod, employeeForPayrollPeriod, parsePayrollPeriod, payrollCalendarPeriod, payrollConfigurationWrite } from 'src/app/utils/payroll-period.util';
import { dedupeTrophyHistoryEmployees } from 'src/app/utils/trophy-history-employees.util';
import {
  resolveRotationPayrollEmployee,
  resolveOriginalRotationPayrollEmployee,
  RotationPayrollIssue,
} from 'src/app/utils/rotation-payroll.util';
import {
  amountPerformanceBusinessDate,
  amountPerformancePeriodLabel,
  performancePercentForDisplay,
  hasCollectionWithoutTarget,
  AmountPerformanceDayRecord,
  AmountPerformanceSummary,
  buildAmountPerformanceSummary,
  sumAmountMapThroughDate,
} from 'src/app/utils/amount-performance.util';
import { pointBusinessDay, pointDayTime, pointPerformanceDays, summarizeLogicalEmployeePoints } from 'src/app/utils/point-performance.util';
import { scalePerformanceBudget } from 'src/app/utils/performance-budget.util';
import { amountPlacementDays, habitualPlacementDays, placementDay, PlacementParticipant, PlacementSummary, PlacementValue, RankingDetailsView, summarizePlacements } from './ranking-placement.util';

type PaymentPlacementTotals = Map<string, { total: number; count: number; ownerUid: string; status: string }>;
interface PaymentPlacementSnapshot {
  days: string[];
  roster: string;
  requestId: number;
  records: Map<string, PaymentPlacementTotals>;
}

type AttendanceQuickCode = 'P' | 'A' | 'L' | '';
type AttendanceStateCode = '' | 'P' | 'A' | 'L' | 'V' | 'VP' | 'N' | 'F';
type MonthlySignatureEntry = {
  rawKey: string;
  date: Date;
  kind: 'paiement' | 'bonus';
  receiptIndex: number;
  receiptUrl: string | null;
};
type AttendanceMonthSummaryItem = {
  code: AttendanceStateCode | 'missing';
  label: string;
  count: number;
  classes: string;
};
type AttendanceMonthSummary = {
  monthLabel: string;
  scopeLabel: string;
  daysConsidered: number;
  recordedDays: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  items: AttendanceMonthSummaryItem[];
};
type PresenceCalendarCell = {
  day: number | null;
  label: string;
  dateISO: string;
  key?: string;
  status: AttendanceStateCode;
  statusLabel: string;
  timeLabel: string;
  classes: string;
  isException?: boolean;
  exceptionReason?: string;
  attachment?: any;
};
type PresenceMissedDay = {
  label: string;
  display: string;
  status: AttendanceStateCode;
  statusLabel: string;
};
type PresenceEmployeeMissSummary = {
  employee: Employee;
  name: string;
  missedDays: number;
  absentDays: number;
  unmarkedDays: number;
  anomalyDays: number;
  days: PresenceMissedDay[];
};
type PresenceStateOption = {
  code: AttendanceStateCode;
  label: string;
  hint?: string;
};
type PresenceExceptionDay = {
  dateISO: string;
  dateLabel: string;
  reason: string;
  createdAt?: any;
  createdBy?: string;
};
type EmployeePresenceWindow = {
  joinedISO: string;
  leftISO: string;
};
type TrophyModalType = 'team' | 'employee' | 'all';
type TrophyModalEntry = {
  trophy: Trophy;
  type: Exclude<TrophyModalType, 'all'>;
};
type TrophyHeatmapTile = {
  employee: Employee;
  name: string;
  initials: string;
  photoUrl: string;
  total: number;
  teamCount: number;
  employeeCount: number;
  latestLabel: string;
  latestTypeLabel: string;
  colorClass: string;
  layoutStyle: Record<string, string>;
};
type TrophyHeatmapStats = {
  totalTrophies: number;
  employeesWithTrophies: number;
  topCount: number;
};
type TrophyHistoryScope = 'employees' | 'clients' | 'teams';
type ClientTrophyRow = {
  client: Client;
  name: string;
  initials: string;
  photoUrl: string;
  locationName: string;
  phoneNumber: string;
  stars: number;
  trophyCount: number;
  latestAwardLabel: string;
  latestAwardAmount: string;
  creditScore: string;
  debtLeft: number;
  loanAmount: number;
  colorClass: string;
  layoutStyle: Record<string, string>;
};
type ClientTrophyStats = {
  totalStars: number;
  clientsWithStars: number;
  topStars: number;
};
type ClientTrophyTeamRow = {
  teamName: string;
  clients: ClientTrophyRow[];
  clientsWithStars: number;
  totalStars: number;
  topStars: number;
  topClientName: string;
  averageStars: number;
  colorClass: string;
  layoutStyle: Record<string, string>;
};
type ClientTrophyTeamStats = {
  totalStars: number;
  totalClients: number;
  teamsWithStars: number;
  topTeamStars: number;
};
type PayrollDeductionDetail = {
  kind: 'absent' | 'nothing' | 'late' | 'objective' | 'manualWithdrawal';
  label: string;
  amount: number;
  start?: string;
  end?: string;
};
type PayrollPaymentHistoryEntry = {
  rawKey: string;
  date: Date;
  dateLabel: string;
  amount: number;
  kind: 'paiement' | 'bonus';
  sourceIndex: number;
};
type TeamTransportReceipt = {
  docId: string;
  ownerUid: string;
  teamLabel: string;
  url: string;
  ts: number;
  frenchDate: string;
  amount: number;
};
type EmployeeCreditTransportReceipt = {
  docId: string;
  employeeUid: string;
  ownerUid: string;
  employeeName: string;
  locationLabel: string;
  url: string;
  ts: number;
  frenchDate: string;
  amount: number;
  reason: string;
  docPath: string;
  storagePath: string;
};
type PayrollBreakdownRow = {
  employee: Employee;
  name: string;
  role: string;
  tenureLabel: string;
  locationLabel: string;
  managerLabel: string;
  bankLabel: string;
  bankKey: string;
  base: number;
  bankFee: number;
  experience: number;
  manualAddition: number;
  objectiveBonus: number;
  additionsTotal: number;
  absent: number;
  nothing: number;
  late: number;
  objective: number;
  manualWithdrawal: number;
  deductionsTotal: number;
  net: number;
  salaryDue: number;
  salaryRemaining: number;
  bonusPerformance: number;
  bonusTeam: number;
  bonusEmployee: number;
  bonusManager: number;
  bonusTotal: number;
  bonusRemaining: number;
  totalDue: number;
  paidTotal: number;
  remainingTotal: number;
  reasons: string[];
  configured: boolean;
  attendanceOnly: boolean;
  objectiveDeductions: WeeklyObjectiveDeduction[];
  objectiveBonuses: WeeklyObjectiveBonus[];
  deductionDetails: PayrollDeductionDetail[];
};
type PayrollEditDraft = {
  base: number;
  experience: number;
  bankFee: number;
  manualAddition: number;
  manualAdditionReason: string;
  objectiveBonus: number;
  absent: number;
  nothing: number;
  late: number;
  objective: number;
  manualWithdrawal: number;
  manualWithdrawalReason: string;
  paymentSignNote: string;
  objectiveDeductions: WeeklyObjectiveDeduction[];
  objectiveBonuses: WeeklyObjectiveBonus[];
  deductionDetails: PayrollDeductionDetail[];
  weekObjectiveStartDate: string;
  weekObjectiveEndDate: string;
  weekObjectiveEndLabel: string;
  weekObjectiveAmount: number;
  bonusAmount: number;
  bonusPercentage: number;
  bestTeamBonusAmount: number;
  bestEmployeeBonusAmount: number;
  bestManagerBonusAmount: number;
  bonusSignNote: string;
};
type TrophyHeatmapRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

@Component({
  selector: 'app-team-ranking-month',
  templateUrl: './team-ranking-month.component.html',
  styleUrls: ['./team-ranking-month.component.css'],
})
export class TeamRankingMonthComponent implements OnDestroy {
  rankingDetails: RankingDetailsView | null = null;
  private rankingDetailsEmployeeKey = '';
  private rankingDetailsTimer?: ReturnType<typeof setTimeout>;
  private rankingDetailsRequestId = 0;
  private placementVersion = 0;
  private readonly placementCache = new Map<string, Map<string, PlacementSummary>>();
  private readonly paymentPlacementHistory = new Map<'week' | 'month', PaymentPlacementSnapshot>();
  private readonly requestedPlacementHistory = new Map<string, PaymentPlacementSnapshot>();
  private readonly pendingPlacementHistory = new Map<string, Promise<void>>();
  private readonly paymentPlacementRequests = { week: 0, month: 0, day: 0 };
  private amountPlacementHistory: {
    key: string;
    byEmployee: Map<string, AmountPerformanceDayRecord[]>;
    byOwner: Map<string, AmountPerformanceDayRecord[]>;
  } | null = null;
  private presenceAmountHistory: {
    key: string;
    byEmployee: Map<string, AmountPerformanceDayRecord[]>;
    byOwner: Map<string, AmountPerformanceDayRecord[]>;
  } | null = null;
  private presenceAmountRequestId = 0;
  private presenceAmountLoadingKey = '';
  presenceAmountError = '';
  get presenceAmountLoading(): boolean { return this.isAmountPerformanceMode && !!this.presenceAmountLoadingKey; }
  private readonly DEFAULT_VACATION_DAYS = 7;
  // Empty means that no trustworthy denominator exists. A real 0% remains
  // the string "0" so the UI can distinguish zero performance from no data.
  averagePerformancePercentage: string = '';
  habitualPerformanceIncomplete = false;
  private habitualDayTimer?: ReturnType<typeof setInterval>;
  private habitualLastDay = pointBusinessDay();
  currentDate = new Date();
  currentMonth = this.currentDate.getMonth() + 1;
  payrollMonth = defaultPayrollPeriod().month;
  payrollYear = defaultPayrollPeriod().year;
  givenMonth: number = this.currentMonth;
  presenceMonth: number = this.currentMonth;
  month = this.compute.getMonthNameFrench(this.currentMonth);
  year = this.currentDate.getFullYear();
  givenYear = this.year;
  presenceYear = this.year;
  monthsList: number[] = [...Array(12).keys()].map((i) => i + 1);
  day = this.currentDate.getDate();
  maxRange: number = 0;
  averagePointsMonth: string = '';
  performancePercentageMonth: string = '';
  totalPointsMonth: string = '';
  totalBonus: string = '';
  totalSalary: string = '0'; // NEW: salaries only
  showPresent: boolean = false;
  yearsList: number[] = this.time.yearsList;
  // top-level props
  paidEmployeesToday: any[] = [];
  paidEmployeesWeek: any[] = [];
  public collectionOnlyEmployees: Employee[] = [];
  public excludedEmployees: any[] = []; // holds NaN or ≤ 0 employees
  public showExcludedForAdmin = false; // admin toggle to include them

  // team-ranking-month.component.ts (add near top-level props)
  rankingMode:
    | 'performance'
    | 'dailyPayments'
    | 'weeklyPayments'
    | 'monthlyPayments'
    | 'trophyHistory' = 'dailyPayments';
  trophyHistoryScope: TrophyHistoryScope = 'employees';
  loadingDaily = false;
  loadingWeekly = false;
  todayKin: string = this.time.todaysDateKinshasFormat()

  // ===== Trophy Modal state =====
  trophyModalVisible = false;
  trophyModalType: TrophyModalType | null = null;
  trophyModalEmployee: Employee | null = null;
  employeeModalVisible = false;
  employeeModalEmployee: Employee | null = null;
  todayDayKey: string = this.time.todaysDateMonthDayYear(); // e.g. "9-15-2025"
  
  // Date picker for daily payments (visible to everyone)
  selectedPaymentDate: string = this.time.getTodaysDateYearMonthDay(); // yyyy-MM-dd format for input
  selectedWeekStartDate: string = this.time.getTodaysDateYearMonthDay();
  weekPickerStartLabel: string = '';
  weekPickerEndLabel: string = '';
  weekPickerRangeLabel: string = '';
  weeklyTargetFc: number = 300000;
  attendanceQuickOptions: Array<{
    code: AttendanceQuickCode;
    label: string;
    classes: string;
  }> = [
    {
      code: 'P',
      label: 'Présent',
      classes:
        'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100',
    },
    {
      code: 'A',
      label: 'Absent',
      classes: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',
    },
    {
      code: 'L',
      label: 'Retard',
      classes:
        'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100',
    },
    {
      code: '',
      label: 'Non marqué',
      classes:
        'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
    },
  ];

  allEmployeesAll: Employee[] = []; // includes inactive, used for partner merge
  presenceCalendarOpen = false;
  presenceAnalyticsOpen = false;
  presenceAnalyticsIncludeToday = true;
  presenceAnalyticsLoading = false;
  presenceAnalyticsError = '';
  presenceAnalyticsComponent: Type<unknown> | null = null;
  private presenceAnalyticsDestroyed = false;
  private presenceAnalyticsInputsCache: Record<string, unknown> | null = null;
  private presenceAnalyticsInputsKey = '';
  private presenceAnalyticsEmployees: Employee[] | null = null;
  private presenceExceptionLoadFailed = false;
  private presenceExceptionRequestId = 0;
  selectedPresenceEmployeeId = '';
  presenceEmployeeSearch = '';
  presenceEmployeeSearchOpen = false;
  presenceEmployeeAdminDraft = {
    vacationAcceptedNumberOfDays: '',
    vacationTotalDays: '',
    arrivalHour: '',
    arrivalMinute: '',
  };
  presenceEmployeeAdminSaving = false;
  presenceEmployeeAdminMessage = '';
  presenceSummaryIncludeSaturday = false;
  presenceSummaryIncludeAbsent = false;
  presenceSummaryIncludeAnomaly = false;
  presenceAttachmentsByLabel: Record<string, any[]> = {};
  presenceAttachmentsLoading = false;
  private presenceAttachmentsCacheKey = '';
  presenceExceptionDays: Record<string, PresenceExceptionDay> = {};
  presenceExceptionsLoading = false;
  presenceExceptionSaving = false;
  presenceExceptionDate = this.time.getTodaysDateYearMonthDay();
  presenceExceptionReason = '';
  presenceExceptionMessage = '';
  private presenceExceptionsCacheKey = '';
  presenceBulkIncludeSaturday = false;
  presenceBulkStatus: AttendanceStateCode = 'A';
  presenceBulkDeductVacation = true;
  presenceBulkModalOpen = false;
  presenceBulkSaving = false;
  presenceBulkMessage = '';
  private presenceCacheVersion = 0;
  private presenceMissSummaryCacheKey = '';
  private presenceMissSummaryCache: PresenceEmployeeMissSummary[] = [];
  private presenceMonthSummaryCacheKey = '';
  private presenceMonthSummaryCache: AttendanceMonthSummary | null = null;
  private presenceCalendarWeeksCacheKey = '';
  private presenceCalendarWeeksCache: PresenceCalendarCell[][] = [];
  private presenceBulkUnassignedCacheKey = '';
  private presenceBulkUnassignedCache: PresenceMissedDay[] = [];
  private presenceEmploymentDateCache = new Map<string, EmployeePresenceWindow>();
  private trophyHeatmapCacheKey = '';
  private trophyHeatmapCache: TrophyHeatmapTile[] = [];
  clientTrophyLoading = false;
  clientTrophyError = '';
  private clientTrophyRowsCacheKey = '';
  private clientTrophyRowsCache: ClientTrophyRow[] = [];
  private clientTrophyTeamRowsCache: ClientTrophyTeamRow[] = [];
  private clientTrophyLoadKey = '';
  private clientTrophyLoaded = false;
  selectedClientTrophyRow: ClientTrophyRow | null = null;
  selectedClientTrophyTeamRow: ClientTrophyTeamRow | null = null;
  presenceStateOptions: PresenceStateOption[] = [
    { code: '', label: 'Aucun', hint: 'Effacer la valeur' },
    { code: 'P', label: 'Présent' },
    { code: 'A', label: 'Absent' },
    { code: 'L', label: 'Retard' },
    { code: 'V', label: 'Vacances' },
    { code: 'VP', label: 'Vacances en cours' },
    { code: 'N', label: 'Néant' },
    { code: 'F', label: 'Anomalie' },
  ];
  presenceDayEditor = {
    open: false,
    employeeId: '',
    employeeName: '',
    dateLabel: '',
    dateISO: '',
    status: '' as AttendanceStateCode,
    selectedStatus: '' as AttendanceStateCode,
    saving: false,
    error: '',
  };
  presenceAttachmentViewer = {
    open: false,
    url: '',
    kind: '' as 'image' | 'video' | '',
    dateLabel: '',
    takenAt: null as Date | null,
    takenAtSource: '' as string,
  };
  loadingMonthly = false;
  paidEmployeesMonth: any[] = [];
  payrollRows: PayrollBreakdownRow[] = [];
  rotationPayrollIssues: Array<{ employee: Employee; issue: RotationPayrollIssue }> = [];
  payrollLocationSavingKey = '';
  payrollLocationError = '';
  payrollLocationMessage = '';
  payrollSearchTerm = '';
  payrollBankFilter: '' | 'rawbank' | 'equity' = '';
  payrollPaidFilter: '' | 'paid' | 'unpaid' = '';
  payrollSignedFilter: '' | 'signed' | 'unsigned' = '';
  payrollMonthlyView: 'payroll' | 'employeeCredits' = 'payroll';
  employeeCreditTransportSearchTerm = '';
  employeeCreditTransportReceiptsByEmployee: Record<
    string,
    EmployeeCreditTransportReceipt[]
  > = {};
  employeeCreditTransportModal = {
    open: false,
    mode: 'create' as 'create' | 'edit',
    row: null as PayrollBreakdownRow | null,
    receipt: null as EmployeeCreditTransportReceipt | null,
    amount: null as number | null,
    reason: '',
    file: null as File | null,
    fileName: '',
    previewUrl: '',
    submitting: false,
  };
  private employeeCreditTransportSubs: Subscription[] = [];
  private employeeCreditTransportLoadKey = '';
  payrollControlRowKey = '';
  payrollVisibilitySavingKey = '';
  payrollBankSavingKey = '';
  payrollEditRowKey = '';
  payrollEditDraft: PayrollEditDraft | null = null;
  payrollEditSaving = false;
  payrollSmsSendingKey = '';
  payrollSmsModal = {
    open: false,
    row: null as PayrollBreakdownRow | null,
    phone: '',
    message: '',
    sending: false,
    result: null as { ok: boolean; text: string } | null,
  };
  payrollReceiptTarget: {
    rowKey: string;
    employeeUid: string;
    ownerUid: string;
    sourceIndex: number;
  } | null = null;
  payrollReceiptSavingKey = '';
  transportReceiptsByTeam: Record<string, TeamTransportReceipt[]> = {};
  transportReceiptLocationSearchText = '';
  selectedTransportReceiptTeamId = '';
  newTransportReceiptAmount: number | null = null;
  transportReceiptUploading = false;
  transportReceiptSavingKey = '';
  transportReceiptSectionOpen = false;
  private transportReceiptReplaceTarget: {
    ownerUid: string;
    docId: string;
  } | null = null;
  private transportReceiptSubs: Subscription[] = [];
  showMonthlyAmounts = false;
  showDailyAmounts = false;
  showWeeklyAmounts = false;
  isCopyingMonthlyRanking = false;
  copyMonthlyRankingMessage: string | null = null;
  performanceEmployees: Employee[] = [];
  performanceMetricMode: PerformanceMetricMode = 'legacy';
  publishedEmployeePerformanceMode: PerformanceMetricMode = 'legacy';
  private performanceMetricSettingsSub?: Subscription;
  amountPerformanceSummary: AmountPerformanceSummary | null = null;
  amountPerformanceLoading = false;
  amountPerformanceError = '';
  private amountPerformanceByEmployee: Record<
    string,
    AmountPerformanceSummary
  > = {};
  private amountPerformancePending?: { key: string; work: Promise<void> };
  private amountPerformanceLoadedKey = '';
  private amountLiveSub?: Subscription;
  private amountLiveKey = '';
  private amountLiveRevision = 0;
  private amountPerformanceLoadingKey = '';
  private amountPerformanceRequestId = 0;

  // state: all closed initially
  collapse: Record<'payroll' | 'loyer', boolean> = {
    payroll: false,
    loyer: false,
  };

  // Boîte à idées feed
  ideaSubmissions: IdeaSubmission[] = [];
  ideaPanelOpen = false;
  ideaLoading = false;
  private ideaSub?: Subscription;
  ideaDeletionBusyId: string | null = null;

  // Employee Management section state
  showEmployeeManagementSection = false;

  // Global Compte Fondation attendance rule state
  globalFoundationRuleRequiredDays: number | null = 20;
  globalFoundationRuleStartMonth: number | null = null;
  globalFoundationRuleStartYear: number | null = null;
  globalFoundationRuleSaving = false;
  globalFoundationRuleMessage = '';
  private globalFoundationRuleInitialized = false;

  // Team monthly budget state
  budgetSectionOpen = false;
  budgetViewMode: 'selected' | 'all' = 'all';
  selectedBudgetTeamId = '';
  selectedBudgetInput = '';
  selectedBudgetSaving = false;
  selectedBudgetMessage = '';
  budgetFormulaOverrideHigherBudgets = false;
  budgetFormulaSaving = false;
  budgetFormulaMessage = '';

  // Money availability policy state
  moneyPolicySectionOpen = false;
  moneyPolicyView: 'global' | 'location' = 'global';
  globalMoneyPolicy: MoneyAvailabilityPolicy = {
    ...DEFAULT_MONEY_AVAILABILITY_POLICY,
    rules: cloneMoneyAvailabilityRules(
      DEFAULT_MONEY_AVAILABILITY_POLICY.rules
    ),
  };
  globalMoneyPolicyDraft: MoneyAvailabilityRule[] =
    cloneMoneyAvailabilityRules(DEFAULT_MONEY_AVAILABILITY_POLICY.rules);
  moneyPolicyOverrides: MoneyAvailabilityLocationOverride[] = [];
  selectedMoneyPolicyLocationId = '';
  locationMoneyPolicyDraft: MoneyAvailabilityRule[] =
    cloneMoneyAvailabilityRules(DEFAULT_MONEY_AVAILABILITY_POLICY.rules);
  moneyPolicyPreviewScore = 50;
  moneyPolicySaving = false;
  moneyPolicyMessage = '';
  private moneyPolicySubs: Subscription[] = [];
  
  // Employee transfer feature state
  showEmployeeCopySection = false;
  allEmployeesForCopy: Array<{
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  }> = [];
  selectedSourceEmployee: {
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  } | null = null;
  selectedTargetLocationUserId: string | null = null;
  transferType: 'rotation' | 'affectation' | null = null;
  employeeCopyInProgress = false;
  employeeCopySuccess = false;
  employeeCopyError = '';
  private employeeCopySubs: Subscription[] = [];

  // Employee merge feature state
  showEmployeeMergeSection = false;
  allEmployeesForMerge: Array<{
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  }> = [];
  selectedEmployeeA: {
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  } | null = null;
  selectedEmployeeB: {
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  } | null = null;
  employeeMergeInProgress = false;
  employeeMergeSuccess = false;
  employeeMergeError = '';
  private employeeMergeSubs: Subscription[] = [];

  // single toggle function
  toggle(section: 'payroll' | 'loyer') {
    this.collapse[section] = !this.collapse[section];
  }
  /** Small helper so all logs share same prefix */
  private logDebug(message: string, extra?: any): void {
    if (extra !== undefined) {
      console.log('[TeamRankingMonth]', message, extra);
    } else {
      console.log('[TeamRankingMonth]', message);
    }
  }

  toggleIdeaPanel(): void {
    this.ideaPanelOpen = !this.ideaPanelOpen;
  }

  toggleMonthlyAmounts(): void {
    this.showMonthlyAmounts = !this.showMonthlyAmounts;
  }
  toggleDailyAmounts(): void {
    this.showDailyAmounts = !this.showDailyAmounts;
  }
  toggleWeeklyAmounts(): void {
    this.showWeeklyAmounts = !this.showWeeklyAmounts;
  }

  weeklyProgressPercent(total: number): number {
    if (this.weeklyTargetFc === 0) return 0;
    return Math.min(100, (total / this.weeklyTargetFc) * 100);
  }

  onDailyPaymentDateChange(): void {
    this.closeRankingDetails();
    // Convert yyyy-MM-dd to MM-DD-YYYY format
    this.todayDayKey = this.time.convertDateToMonthDayYear(this.selectedPaymentDate);
    // Update display format
    this.todayKin = this.time.convertDateToDayMonthYear(this.todayDayKey);
    // Reload daily totals for the selected date
    if (this.rankingMode === 'dailyPayments') {
      this.loadDailyTotalsForEmployees();
    }
  }

  normalizeAttendanceCode(raw: unknown): AttendanceStateCode {
    const value = (raw ?? '').toString().trim().toUpperCase();
    if (!value) return '';
    if (value === 'P' || value === 'PRESENT' || value === 'PRÉSENT') return 'P';
    if (value === 'A' || value === 'ABSENT') return 'A';
    if (value === 'L' || value === 'LATE' || value === 'RETARD') return 'L';
    if (value === 'N' || value === 'NEANT' || value === 'NÉANT') return 'N';
    if (value === 'F' || value === 'ANOMALIE') return 'F';
    if (value === 'VP') return 'VP';
    if (value === 'V' || value === 'VACANCES' || value === 'VACANCE') return 'V';
    return '';
  }

  attendanceCodeForDate(employee: Employee): AttendanceStateCode {
    const dayKey = this.todayDayKey || this.time.todaysDateMonthDayYear();
    const fullEmployee =
      this.allEmployeesAll?.find((e) => e?.uid && e.uid === employee?.uid) ||
      employee;
    const attendanceMap = fullEmployee?.attendance || {};

    if (attendanceMap[dayKey] !== undefined) {
      return this.normalizeAttendanceCode(attendanceMap[dayKey]);
    }

    const keysForDay = Object.keys(attendanceMap).filter(
      (key) => this.normalizeAttendanceDayKey(key) === dayKey
    );
    if (!keysForDay.length) return '';

    const latestKey = keysForDay.reduce((prev, current) =>
      this.attendanceKeyTimeValue(current) > this.attendanceKeyTimeValue(prev)
        ? current
        : prev
    );
    return this.normalizeAttendanceCode(attendanceMap[latestKey]);
  }

  private normalizeAttendanceDayKey(rawKey: string): string {
    const parts = (rawKey || '').split('-');
    if (parts.length < 3) return '';
    const month = Number(parts[0]);
    const day = Number(parts[1]);
    const year = Number(parts[2]);
    if (!Number.isFinite(month) || !Number.isFinite(day) || !Number.isFinite(year)) {
      return '';
    }
    return `${month}-${day}-${year}`;
  }

  private attendanceKeyTimeValue(rawKey: string): number {
    const parts = (rawKey || '').split('-');
    const h = Number(parts[3] || 0);
    const m = Number(parts[4] || 0);
    const s = Number(parts[5] || 0);
    const hh = Number.isFinite(h) ? h : 0;
    const mm = Number.isFinite(m) ? m : 0;
    const ss = Number.isFinite(s) ? s : 0;
    return hh * 3600 + mm * 60 + ss;
  }

  attendanceLabelForCode(code: string): string {
    switch (code) {
      case 'P':
        return 'Présent';
      case 'A':
        return 'Absent';
      case 'L':
        return 'Retard';
      case 'V':
        return 'Vacances';
      case 'VP':
        return 'Vacances en cours';
      case 'F':
        return 'Anomalie';
      case 'N':
      case '':
      default:
        return 'Non marqué';
    }
  }

  attendanceBadgeClass(code: string): string {
    switch (code) {
      case 'P':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'A':
        return 'bg-rose-100 text-rose-800 border-rose-200';
      case 'L':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'V':
      case 'VP':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'N':
      case '':
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  }

  isAttendanceSelected(employee: Employee, code: AttendanceQuickCode): boolean {
    const current = this.attendanceCodeForDate(employee);
    if (code === '') {
      return current === '' || current === 'N';
    }
    return current === code;
  }

  get selectedPresenceEmployee(): Employee | null {
    if (!this.selectedPresenceEmployeeId) return this.allEmployees?.[0] || null;
    return (
      this.allEmployees?.find((employee) => employee.uid === this.selectedPresenceEmployeeId) ||
      null
    );
  }

  get selectedPresenceEmployeeName(): string {
    return this.formatRankingEmployeeName(this.selectedPresenceEmployee);
  }

  get selectedPresenceVacationTotalDays(): number {
    return this.vacationDaysValue(
      this.selectedPresenceEmployee?.vacationTotalDays,
      this.DEFAULT_VACATION_DAYS
    );
  }

  get selectedPresenceVacationAcceptedDays(): number {
    return this.vacationDaysValue(
      this.selectedPresenceEmployee?.vacationAcceptedNumberOfDays
    );
  }

  get selectedPresenceVacationRequestedDays(): number {
    return this.vacationDaysValue(
      this.selectedPresenceEmployee?.vacationRequestNumberOfDays
    );
  }

  get selectedPresenceVacationRemainingDays(): number {
    return Math.max(
      0,
      this.selectedPresenceVacationTotalDays -
        this.selectedPresenceVacationAcceptedDays
    );
  }

  get presenceEmployeeAdminDraftRemainingDays(): number {
    const total = this.nonNegativeNumberFromDraft(
      this.presenceEmployeeAdminDraft.vacationTotalDays,
      this.DEFAULT_VACATION_DAYS
    );
    const accepted = this.nonNegativeNumberFromDraft(
      this.presenceEmployeeAdminDraft.vacationAcceptedNumberOfDays
    );
    return Math.max(0, total - accepted);
  }

  get filteredPresenceEmployees(): Employee[] {
    const query = this.presenceEmployeeSearch.trim().toLowerCase();
    const employees = this.allEmployees || [];
    if (!query) return employees.slice(0, 8);
    return employees
      .filter((employee) =>
        this.formatRankingEmployeeName(employee).toLowerCase().includes(query)
      )
      .slice(0, 10);
  }

  private vacationDaysValue(value?: string | number | null, fallback = 0): number {
    if (value === undefined || value === null || value === '') return fallback;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : fallback;
  }

  private nonNegativeNumberFromDraft(value: string, fallback = 0): number {
    if (value === undefined || value === null || value === '') return fallback;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? Math.max(0, numeric) : fallback;
  }

  private normalizePresenceTimePart(
    value: string,
    max: number,
    label: string
  ): string | null {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    const numeric = Number(trimmed);
    if (!Number.isInteger(numeric) || numeric < 0 || numeric > max) {
      this.presenceEmployeeAdminMessage = `${label} doit être entre 0 et ${max}.`;
      return null;
    }
    return numeric.toString();
  }

  private syncPresenceEmployeeAdminDraft(): void {
    const employee = this.selectedPresenceEmployee;
    this.presenceEmployeeAdminDraft = {
      vacationAcceptedNumberOfDays:
        employee?.vacationAcceptedNumberOfDays?.toString() || '0',
      vacationTotalDays:
        employee?.vacationTotalDays?.toString() ||
        this.DEFAULT_VACATION_DAYS.toString(),
      arrivalHour: employee?.arrivalHour?.toString() || '',
      arrivalMinute: employee?.arrivalMinute?.toString() || '',
    };
    this.presenceEmployeeAdminMessage = '';
  }

  private applyPresenceEmployeeAdminFields(
    selectedEmployee: Employee,
    ownerUid: string,
    fields: Partial<Employee>
  ): void {
    Object.assign(selectedEmployee, fields);
    const applyTo = (employee: Employee) => {
      const candidateOwnerUid = employee.tempUser?.uid || this.auth.currentUser?.uid;
      if (candidateOwnerUid === ownerUid && employee.uid === selectedEmployee.uid) {
        Object.assign(employee, fields);
      }
    };
    (this.allEmployees || []).forEach(applyTo);
    (this.allEmployeesAll || []).forEach(applyTo);
    this.syncPresenceEmployeeAdminDraft();
  }

  get presenceMonthLabel(): string {
    return (
      this.time.monthFrenchNames?.[Number(this.presenceMonth) - 1] ||
      `Mois ${this.presenceMonth}`
    );
  }

  get presenceMonthSummary(): AttendanceMonthSummary | null {
    const employee = this.selectedPresenceEmployee;
    if (!employee) return null;
    const key = this.presenceSelectedCacheKey('monthSummary');
    if (this.presenceMonthSummaryCacheKey !== key) {
      this.presenceMonthSummaryCache = this.buildPresenceMonthSummary(
        employee,
        this.presenceMonth,
        this.presenceYear
      );
      this.presenceMonthSummaryCacheKey = key;
    }
    return this.presenceMonthSummaryCache;
  }

  get presenceCalendarWeeks(): PresenceCalendarCell[][] {
    const employee = this.selectedPresenceEmployee;
    if (!employee) return [];
    const key = this.presenceSelectedCacheKey('calendar');
    if (this.presenceCalendarWeeksCacheKey !== key) {
      this.presenceCalendarWeeksCache = this.buildPresenceCalendarWeeks(
        employee,
        this.presenceMonth,
        this.presenceYear
      );
      this.presenceCalendarWeeksCacheKey = key;
    }
    return this.presenceCalendarWeeksCache;
  }

  get presenceMissSummaryScopeLabel(): string {
    const today = this.presenceCutoffParts(new Date());
    const monthDelta =
      this.presenceYear * 12 +
      this.presenceMonth -
      (today.y * 12 + today.m);
    if (monthDelta === 0) {
      return `Jusqu'au ${today.d} ${this.presenceMonthLabel}`;
    }
    if (monthDelta < 0) return 'Mois complet';
    return 'Aucun jour à résumer pour le moment';
  }

  get presenceMissSummaryEmployees(): PresenceEmployeeMissSummary[] {
    const key = this.presenceCollectionCacheKey('missSummary');
    if (this.presenceMissSummaryCacheKey !== key) {
      const employees = this.allEmployees || [];
      const summaries = employees
        .map((employee) => this.buildPresenceMissSummaryForEmployee(employee))
        .filter((summary) => summary.missedDays > 0);
      summaries.sort((a, b) => b.missedDays - a.missedDays || a.name.localeCompare(b.name));
      this.presenceMissSummaryCache = summaries;
      this.presenceMissSummaryCacheKey = key;
    }
    return this.presenceMissSummaryCache;
  }

  get presenceMissSummaryTotal(): number {
    return this.presenceMissSummaryEmployees.reduce(
      (total, item) => total + item.missedDays,
      0
    );
  }

  get presenceBulkStatusOptions(): PresenceStateOption[] {
    return this.presenceStateOptions.filter((option) => !!option.code);
  }

  get presenceBulkVacationDeductionApplies(): boolean {
    return this.presenceBulkStatus === 'V' && this.presenceBulkDeductVacation;
  }

  get presenceBulkVacationDeductionDays(): number {
    if (!this.presenceBulkVacationDeductionApplies) return 0;
    return Math.min(
      this.presenceBulkUnassignedDays.length,
      this.selectedPresenceVacationRemainingDays
    );
  }

  get presenceBulkVacationRemainingAfterFill(): number {
    if (!this.presenceBulkVacationDeductionApplies) {
      return this.selectedPresenceVacationRemainingDays;
    }
    return Math.max(
      0,
      this.selectedPresenceVacationRemainingDays -
        this.presenceBulkUnassignedDays.length
    );
  }

  get presenceBulkUnassignedDays(): PresenceMissedDay[] {
    const employee = this.selectedPresenceEmployee;
    if (!employee) return [];
    const key = this.presenceSelectedCacheKey(
      `bulk:${this.presenceBulkIncludeSaturday}`
    );
    if (this.presenceBulkUnassignedCacheKey !== key) {
      this.presenceBulkUnassignedCache = this.presenceEligibleDayLabels(
        this.presenceMonth,
        this.presenceYear,
        this.presenceBulkIncludeSaturday
      )
        .filter((label) => this.isPresenceDayInsideEmployment(employee, label))
        .filter(
          (label) => !this.getLatestAttendanceForEmployeeDay(employee, label).status
        )
        .map((label) => ({
          label,
          display: this.presenceDayDisplay(label),
          status: '',
          statusLabel: 'Sans statut',
        }));
      this.presenceBulkUnassignedCacheKey = key;
    }
    return this.presenceBulkUnassignedCache;
  }

  get presenceExceptionList(): PresenceExceptionDay[] {
    return Object.values(this.presenceExceptionDays).sort((a, b) =>
      a.dateISO.localeCompare(b.dateISO)
    );
  }

  get trophyHeatmapTiles(): TrophyHeatmapTile[] {
    const employees = this.trophyHeatmapSourceEmployees();
    const key = employees
      .map((employee) =>
        [
          employee.uid || '',
          employee.status || '',
          this.trophyListSignature(employee.bestTeamTrophies),
          this.trophyListSignature(employee.bestEmployeeTrophies),
        ].join(':')
      )
      .join('|');

    if (this.trophyHeatmapCacheKey !== key) {
      this.trophyHeatmapCache = this.buildTrophyHeatmapTiles(employees);
      this.trophyHeatmapCacheKey = key;
    }

    return this.trophyHeatmapCache;
  }

  get trophyHeatmapStats(): TrophyHeatmapStats {
    const tiles = this.trophyHeatmapTiles;
    return {
      totalTrophies: tiles.reduce((total, tile) => total + tile.total, 0),
      employeesWithTrophies: tiles.length,
      topCount: tiles[0]?.total || 0,
    };
  }

  get clientTrophyRows(): ClientTrophyRow[] {
    return this.clientTrophyRowsCache;
  }

  get clientTrophyStats(): ClientTrophyStats {
    const rows = this.clientTrophyRows;
    return {
      totalStars: rows.reduce((total, row) => total + row.stars, 0),
      clientsWithStars: rows.length,
      topStars: rows[0]?.stars || 0,
    };
  }

  get clientTrophyTeamRows(): ClientTrophyTeamRow[] {
    return this.clientTrophyTeamRowsCache;
  }

  get clientTrophyTeamStats(): ClientTrophyTeamStats {
    const rows = this.clientTrophyTeamRows;
    return {
      totalStars: rows.reduce((total, row) => total + row.totalStars, 0),
      totalClients: rows.reduce((total, row) => total + row.clientsWithStars, 0),
      teamsWithStars: rows.length,
      topTeamStars: rows[0]?.totalStars || 0,
    };
  }

  private buildClientTrophyTeamRows(
    clientRows: ClientTrophyRow[]
  ): ClientTrophyTeamRow[] {
    const teams = new Map<string, ClientTrophyRow[]>();
    clientRows.forEach((row) => {
      const teamName = row.locationName || 'Site non défini';
      teams.set(teamName, [...(teams.get(teamName) || []), row]);
    });

    const sortedRows = Array.from(teams.entries())
      .map(([teamName, rows]) => {
        const sortedClients = [...rows].sort(
          (a, b) =>
            b.stars - a.stars ||
            (b.creditScore || '').localeCompare(a.creditScore || '') ||
            a.name.localeCompare(b.name)
        );
        const totalStars = rows.reduce((total, row) => total + row.stars, 0);
        const topRow = sortedClients[0];
        return {
          teamName,
          clients: sortedClients,
          clientsWithStars: rows.length,
          totalStars,
          topStars: topRow?.stars || 0,
          topClientName: topRow?.name || '—',
          averageStars: rows.length ? totalStars / rows.length : 0,
          colorClass: '',
        };
      })
      .sort(
        (a, b) =>
          b.totalStars - a.totalStars ||
          b.clientsWithStars - a.clientsWithStars ||
          a.teamName.localeCompare(b.teamName)
      );

    const rects = this.buildTrophyTreemapRects(
      sortedRows.map((row) => Math.max(row.clientsWithStars, 1))
    );

    return sortedRows.map((row, index) => ({
      ...row,
      colorClass: this.clientTrophyTeamColorClass(index),
      layoutStyle: this.trophyRectStyle(rects[index]),
    }));
  }

  get presenceMonthStartISO(): string {
    return this.monthIsoRange(this.presenceMonth, this.presenceYear).startISO;
  }

  get presenceMonthEndISO(): string {
    return this.monthIsoRange(this.presenceMonth, this.presenceYear).endISO;
  }

  private invalidatePresenceCache(): void {
    this.presenceCacheVersion += 1;
  }

  private presenceExceptionCacheSignature(): string {
    return Object.keys(this.presenceExceptionDays).sort().join(',');
  }

  private presenceSelectedCacheKey(scope: string): string {
    return [
      scope,
      this.presenceCacheVersion,
      this.selectedPresenceEmployeeId,
      this.presenceMonth,
      this.presenceYear,
      this.presenceExceptionCacheSignature(),
    ].join('|');
  }

  private presenceCollectionCacheKey(scope: string): string {
    return [
      scope,
      this.presenceCacheVersion,
      this.allEmployees?.length || 0,
      this.presenceMonth,
      this.presenceYear,
      this.presenceSummaryIncludeSaturday,
      this.presenceSummaryIncludeAbsent,
      this.presenceSummaryIncludeAnomaly,
      this.presenceExceptionCacheSignature(),
    ].join('|');
  }

  togglePresenceCalendar(): void {
    this.presenceCalendarOpen = !this.presenceCalendarOpen;
    if (this.presenceCalendarOpen) {
      this.ensurePresenceEmployeeSelection();
      this.ensurePresenceExceptionDate();
      this.loadPresenceExceptionDaysForSelection();
      this.loadPresenceAttachmentsForSelection();
    }
  }

  openRankingDetails(employee: Employee): void {
    if (this.rankingMode === 'trophyHistory') return;
    this.rankingDetailsEmployeeKey = this.employeeRecordKey(employee);
    const period = this.rankingPlacementPeriod();
    this.rankingDetails = {
      name: this.formatRankingEmployeeName(employee),
      location: employee.tempLocationHolder || employee.tempUser?.firstName || 'Employé',
      metric: this.rankingMode === 'performance'
        ? this.employeeUsesAmountPerformance(employee) ? 'Performance actuelle' : 'Performance habituelle'
        : 'Paiements',
      period: period.label, loading: true, message: '', summary: null,
    };
    this.scheduleRankingDetails();
  }

  closeRankingDetails(): void {
    this.rankingDetailsRequestId++;
    if (this.rankingDetailsTimer !== undefined) clearTimeout(this.rankingDetailsTimer);
    this.rankingDetailsTimer = undefined;
    this.rankingDetails = null;
    this.rankingDetailsEmployeeKey = '';
  }

  private invalidateRankingDetails(): void {
    this.placementVersion++;
    this.placementCache.clear();
    if (this.rankingDetails && !this.rankingDetails.error) this.scheduleRankingDetails();
  }

  retryRankingDetails(): void {
    if (this.rankingDetails && !this.rankingDetails.loading) this.scheduleRankingDetails();
  }

  private scheduleRankingDetails(): void {
    if (this.rankingDetailsTimer !== undefined) clearTimeout(this.rankingDetailsTimer);
    const requestId = ++this.rankingDetailsRequestId;
    if (this.rankingDetails) {
      this.rankingDetails = { ...this.rankingDetails, loading: true, error: false, message: '',
        summary: null, loadingLabel: 'Calcul des places…' };
    }
    // Let the dialog paint before the first local calculation on slower phones.
    this.rankingDetailsTimer = setTimeout(() => {
      this.rankingDetailsTimer = undefined;
      void this.prepareRankingDetails(requestId);
    }, 0);
  }

  private async prepareRankingDetails(requestId: number): Promise<void> {
    const isCurrent = () => !!this.rankingDetails && !this.presenceAnalyticsDestroyed &&
      requestId === this.rankingDetailsRequestId;
    if (!isCurrent()) return;
    try {
      const period = this.rankingPlacementPeriod();
      const today = pointBusinessDay();
      const roster = this.placementRosterKey();
      if (this.rankingMode !== 'performance' && !this.paymentPlacementParticipants(period.days, roster)) {
        this.rankingDetails = { ...this.rankingDetails!, loadingLabel: 'Chargement de l’historique du mois…' };
        await this.ensurePaymentPlacementHistory(period.days, roster);
        if (!isCurrent()) return;
      }
      const key = `${this.rankingMode}:${period.days.join(',')}:${this.isAmountPerformanceMode}:${today}:${this.placementVersion}:${roster}`;
      let summaries = this.placementCache.get(key);
      let message = '';
      if (!summaries) {
        const participants = this.rankingMode === 'performance'
          ? this.performancePlacementParticipants(period.month, period.year, today)
          : this.paymentPlacementParticipants(period.days, roster);
        if (!participants) {
          message = 'Les dossiers du classement ont changé. Fermez cette fenêtre et ouvrez à nouveau les détails.';
        } else {
          const days = this.rankingMode === 'performance'
            ? [...new Set(participants.flatMap((person) => [...person.days.keys()]))]
            : period.days;
          summaries = summarizePlacements(participants, days, today);
          this.placementCache.set(key, summaries);
          while (this.placementCache.size > 2) this.placementCache.delete(this.placementCache.keys().next().value!);
        }
      }
      if (!isCurrent()) return;
      const summary = summaries?.get(this.rankingDetailsEmployeeKey) || null;
      if (!summary && !message) message = 'Le dossier de cet employé a changé. Fermez les détails et sélectionnez son dossier actuel.';
      this.rankingDetails = { ...this.rankingDetails!, loading: false, message, summary };
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Unable to load ranking placement history', error);
      this.rankingDetails = { ...this.rankingDetails!, loading: false, error: true, summary: null,
        message: 'Impossible de charger l’historique. Vérifiez votre connexion, puis réessayez.' };
    }
  }

  private completedPlacementDays(days: readonly string[]): string[] {
    const cutoff = pointDayTime(pointBusinessDay())!;
    return days.filter((day) => { const time = pointDayTime(day); return time !== null && time < cutoff; });
  }

  private async ensurePaymentPlacementHistory(days: string[], roster: string): Promise<void> {
    const requiredDays = this.completedPlacementDays(days);
    const monthKeys = [...new Set(requiredDays.map((day) => {
      const [month, , year] = day.split('-');
      return `${year}-${month.padStart(2, '0')}`;
    }))];
    const everyone = (this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees)
      .filter((employee) => !!employee.uid);
    if (!everyone.length || this.rankingFailedOwners.size) throw new Error('Employee roster is incomplete');
    const ownerUids = [...new Set(everyone.map((employee) => this.employeeOwnerUid(employee)).filter(Boolean))];
    await Promise.all(monthKeys.map((monthKey) => {
      const key = `${monthKey}:${roster}`;
      const [year, month] = monthKey.split('-').map(Number);
      const monthDays = this.completedPlacementDays(this.dayKeysForMonth(month, year));
      const cached = this.requestedPlacementHistory.get(key);
      if (cached && monthDays.every((day) => cached.records.has(day))) return Promise.resolve();
      const pending = this.pendingPlacementHistory.get(key);
      if (pending) return pending;
      const load = firstValueFrom(from(this.data.getEmployeePaymentHistoryForMonth(monthKey, ownerUids))
        .pipe(timeout(30000))).then((rows) => {
          const snapshot: PaymentPlacementSnapshot = { days: monthDays, roster, requestId: 0,
            records: new Map(monthDays.map((day) => [day, new Map(everyone.map((employee) => [
              this.employeeRecordKey(employee), { total: 0, count: 0, ownerUid: this.employeeOwnerUid(employee),
                status: employee.status || 'Travaille' },
            ]))])) };
          for (const row of rows) {
            const recordKey = `${row.ownerUid}|${row.employeeUid}`;
            const record = snapshot.records.get(row.dayKey)?.get(recordKey);
            if (record) { record.total = row.total; record.count = row.count; }
          }
          if (this.presenceAnalyticsDestroyed) return;
          this.requestedPlacementHistory.set(key, snapshot);
          while (this.requestedPlacementHistory.size > 2) {
            this.requestedPlacementHistory.delete(this.requestedPlacementHistory.keys().next().value!);
          }
          this.placementVersion++;
          this.placementCache.clear();
        }).finally(() => this.pendingPlacementHistory.delete(key));
      this.pendingPlacementHistory.set(key, load);
      return load;
    }));
  }

  private rankingPlacementPeriod(): { month: number; year: number; days: string[]; label: string } {
    let month = Number(this.givenMonth), year = Number(this.givenYear);
    if (this.rankingMode === 'dailyPayments') {
      const parts = (placementDay(this.todayDayKey) || '').split('-').map(Number);
      month = parts[0]; year = parts[2];
    }
    if (this.rankingMode === 'weeklyPayments') {
      const date = this.time.convertDateToMonthDayYear(this.selectedWeekStartDate);
      return { month, year, days: this.weekKeysForDate(date), label: this.weekPickerRangeLabel };
    }
    const valid = Number.isInteger(year) && year >= 1900 && Number.isInteger(month) && month >= 1 && month <= 12;
    return {
      month, year, days: valid ? this.dayKeysForMonth(month, year) : [],
      label: valid ? new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(Date.UTC(year, month - 1, 1))) : 'Période indisponible',
    };
  }

  private placementRosterKey(): string {
    const everyone = this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees;
    return everyone.map((employee) => [this.employeeRecordKey(employee), employee.status,
      employee.role, employee.canonicalEmployeeId, employee.rotationSourceLocationId,
      employee.rotationSourceEmployeeId, this.employeeRecordKey(this.logicalRepresentativeForRecord(employee))]
      .join(':')).sort().join('|');
  }

  private beginPaymentPlacementHistory(kind: 'week' | 'month', days: string[]): PaymentPlacementSnapshot {
    const snapshot = { days, roster: this.placementRosterKey(),
      requestId: ++this.paymentPlacementRequests[kind],
      records: new Map(days.map((day) => [day, new Map() as PaymentPlacementTotals])) };
    this.paymentPlacementHistory.delete(kind);
    this.invalidateRankingDetails();
    return snapshot;
  }

  private commitPaymentPlacementHistory(kind: 'week' | 'month', snapshot: PaymentPlacementSnapshot): void {
    if (this.presenceAnalyticsDestroyed || snapshot.requestId !== this.paymentPlacementRequests[kind] ||
        snapshot.roster !== this.placementRosterKey()) return;
    this.paymentPlacementHistory.set(kind, snapshot);
    this.invalidateRankingDetails();
  }

  private paymentPlacementParticipants(requestedDays: string[], roster: string): PlacementParticipant[] | null {
    const days = this.completedPlacementDays(requestedDays);
    const snapshot = [...this.paymentPlacementHistory.values(), ...this.requestedPlacementHistory.values()].find((candidate) =>
      candidate.roster === roster && days.length > 0 && days.every((day) => candidate.records.has(day)));
    if (!snapshot && days.length) return null;
    const everyone = this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees;
    const participants = this.allEmployees.map((employee) => ({
      key: this.employeeRecordKey(employee), days: new Map<string, PlacementValue>(),
    }));
    for (const day of days) {
      const raw = snapshot!.records.get(day)!;
      const complete = [...raw.values()].every((value) => Number.isFinite(value.total) && Number.isFinite(value.count));
      const adjusted = this.aggregatePaymentTotalsByLogicalEmployee(everyone, raw);
      participants.forEach((person) => {
        const value = adjusted.get(person.key);
        person.days.set(day, { score: value?.total ?? null, count: value?.count,
          complete: complete && !!value && Number.isFinite(value.total) && Number.isFinite(value.count) });
      });
    }
    return participants;
  }

  private performancePlacementParticipants(month: number, year: number, today: string): PlacementParticipant[] | null {
    if (this.rankingFailedOwners.size || !this.allEmployees.length) return null;
    if (this.isAmountPerformanceMode && (!this.amountPlacementHistory || this.amountPerformanceLoading ||
        this.amountPlacementHistory.key !== this.amountPerformanceCacheKey())) return null;
    const everyone = this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees;
    const logicalGroups = this.logicalEmployeeGroups.length ? this.logicalEmployeeGroups : this.buildLogicalEmployeeGroups(everyone);
    const groups = logicalGroups.map((group) => this.orderedPerformanceRecords(group));
    const byOwner = new Map<string, Employee[][]>();
    const cache = new Map();
    return this.allEmployees.map((employee) => {
      const owner = this.employeeOwnerUid(employee);
      const key = this.employeeRecordKey(employee);
      let days: Map<string, PlacementValue>;
      if (this.employeeUsesAmountPerformance(employee)) {
        const siteScope = this.usesSiteAmountPerformanceScope(employee);
        const records = siteScope ? this.amountPlacementHistory!.byOwner.get(owner)
          : this.amountPlacementHistory!.byEmployee.get(this.amountPerformanceEmployeeKey(employee));
        const user = this.allUsers.find((candidate) => candidate.uid === owner);
        days = amountPlacementDays(records || [], month, year, siteScope ? user?.dailyReimbursement || {} : undefined);
      } else {
        let employeeGroups: Employee[][];
        if (this.isManagerEmployee(employee)) {
          if (!byOwner.has(owner)) {
            const siteRecords = everyone.filter((record) => this.employeeOwnerUid(record) === owner);
            byOwner.set(owner, this.buildLogicalEmployeeGroups(siteRecords).map((group) => this.orderedPerformanceRecords(group)));
          }
          employeeGroups = byOwner.get(owner)!;
        } else {
          employeeGroups = groups.filter((group) => group.some((record) => this.employeeRecordKey(record) === key));
        }
        days = habitualPlacementDays(employeeGroups, month, year, today, cache);
      }
      return { key, days };
    });
  }

  async togglePresenceAnalytics(): Promise<void> {
    // Guard the import as well as the template: regular users never download
    // the chart chunk, build rows, or initiate chart-specific reads.
    if (!this.auth.isAdmin || this.presenceAnalyticsLoading) return;
    this.presenceAnalyticsOpen = !this.presenceAnalyticsOpen;
    if (!this.presenceAnalyticsOpen) return;
    this.presenceAnalyticsError = '';
    this.presenceAnalyticsLoading = true;
    try {
      if (!this.presenceAnalyticsComponent) {
        const chart = await import('./presence-performance/presence-performance.component');
        if (this.presenceAnalyticsDestroyed || !this.auth.isAdmin) return;
        this.presenceAnalyticsComponent = chart.PresencePerformanceComponent;
      }
      await this.loadPresenceExceptionDaysForSelection();
      await this.loadPresenceAmountHistory();
    } catch (error) {
      console.error('Failed to load presence analytics', error);
      this.presenceAnalyticsError = 'Impossible de charger le graphique. Fermez puis ouvrez cette section pour réessayer.';
    } finally {
      this.presenceAnalyticsLoading = false;
    }
  }

  onPresenceAnalyticsPeriodChange(): void {
    if (!this.auth.isAdmin || !this.presenceAnalyticsOpen) return;
    this.presenceBulkMessage = '';
    this.ensurePresenceExceptionDate();
    this.invalidatePresenceCache();
    void this.loadPresenceExceptionDaysForSelection();
    void this.loadPresenceAmountHistory();
  }

  private presenceAmountKey(): string {
    return `${this.presenceYear}-${this.presenceMonth}|${this.placementRosterKey()}`;
  }

  private async loadPresenceAmountHistory(): Promise<void> {
    if (!this.auth.isAdmin || !this.presenceAnalyticsOpen || !this.isAmountPerformanceMode) return;
    const key = this.presenceAmountKey();
    if (this.presenceAmountHistory?.key === key || this.presenceAmountLoadingKey === key) return;
    const requestId = ++this.presenceAmountRequestId;
    this.presenceAmountLoadingKey = key;
    this.presenceAmountError = '';
    const month = Number(this.presenceMonth), year = Number(this.presenceYear);
    try {
      // Reuse the ranking's records when both sections show the same month.
      if (month === Number(this.givenMonth) && year === Number(this.givenYear) &&
          this.amountPlacementHistory?.key === this.amountPerformanceCacheKey()) {
        this.presenceAmountHistory = { ...this.amountPlacementHistory, key };
        return;
      }
      const pairs = this.amountPerformanceEmployeePairs();
      const fetched = await Promise.all(pairs.map(({ ownerUid, employeeUid }) =>
        this.fetchEmployeeAmountRecordsForMonth(ownerUid, employeeUid, month, year)));
      const raw = new Map(pairs.map((pair, index) => [`${pair.ownerUid}|${pair.employeeUid}`, fetched[index]]));
      const byEmployee = new Map<string, AmountPerformanceDayRecord[]>();
      const byOwner = this.siteAmountRecords(raw);
      for (const group of this.buildLogicalEmployeeGroups(this.allEmployeesAll.length ? this.allEmployeesAll : this.allEmployees)) {
        const employee = this.chooseLogicalEmployeeRepresentative(group) || group[0];
        const records = this.mergeLogicalAmountPerformanceRecords(group, employee, raw);
        byEmployee.set(this.amountPerformanceEmployeeKey(employee), records);
      }
      if (requestId === this.presenceAmountRequestId && key === this.presenceAmountKey()) {
        this.presenceAmountHistory = { key, byEmployee, byOwner };
      }
    } catch (error) {
      if (requestId === this.presenceAmountRequestId) {
        console.error('Failed to load presence amount performance:', error);
        this.presenceAmountError = 'Performance actuelle indisponible. Fermez puis ouvrez cette section pour réessayer.';
      }
    } finally {
      if (requestId === this.presenceAmountRequestId) {
        this.presenceAmountLoadingKey = '';
        this.invalidatePresenceCache();
      }
    }
  }

  get presenceAnalyticsInputs(): Record<string, unknown> | null {
    if (!this.auth.isAdmin || !this.presenceAnalyticsOpen || !this.presenceAnalyticsComponent) return null;
    // Today's attendance and collections are still being recorded. Default to
    // completed business days so a morning opening cannot imply an absence.
    const throughDay = pointBusinessDay(new Date(Date.now() - (this.presenceAnalyticsIncludeToday ? 0 : 86400000)));
    const exceptionKey = [this.presenceExceptionDocPath(), this.legacyPresenceExceptionDocPath()].filter(Boolean).join('|');
    const exceptionsReady = !this.presenceExceptionsLoading && !this.presenceExceptionLoadFailed && this.presenceExceptionsCacheKey === exceptionKey;
    // A missing expectation in the ranking's selected month must not suppress
    // a different month in this independently scoped chart. Only stream failures
    // make the already-loaded source unreliable for every month.
    const performanceReady = this.rankingFailedOwners.size === 0 && (!this.isAmountPerformanceMode || this.presenceAmountHistory?.key === this.presenceAmountKey());
    const key = [this.presenceCacheVersion, this.presenceMonth, this.presenceYear, throughDay, exceptionsReady, performanceReady, this.isAmountPerformanceMode].join('|');
    if (this.presenceAnalyticsInputsKey === key && this.presenceAnalyticsEmployees === this.allEmployees) return this.presenceAnalyticsInputsCache;
    const [todayMonth, todayDay, todayYear] = throughDay.split('-').map(Number);
    const isCurrent = this.presenceMonth === todayMonth && this.presenceYear === todayYear;
    const teamRecords = new Map<string, Employee[]>();
    for (const employee of this.allEmployeesAll.length ? this.allEmployeesAll : this.allEmployees) {
      if (!employee.uid) continue;
      const owner = this.employeeOwnerUid(employee);
      const records = teamRecords.get(owner) || [];
      records.push(employee);
      teamRecords.set(owner, records);
    }
    const teamGroups = new Map<string, Employee[][]>();
    teamRecords.forEach((records, owner) => {
      teamGroups.set(owner, this.buildLogicalEmployeeGroups(records).map((group) => {
        const representative = this.chooseLogicalEmployeeRepresentative(group) || group[0];
        return [representative, ...group.filter((record) => record !== representative)];
      }));
    });
    const source: PresencePerformanceSource = {
      month: Number(this.presenceMonth), year: Number(this.presenceYear), throughDay,
      periodLabel: `${this.presenceMonthLabel} ${this.presenceYear}${isCurrent ? ` — jusqu'au ${todayDay}` : ''} · ${this.presenceAnalyticsIncludeToday ? 'Journée en cours incluse' : 'Journées terminées'} (Kinshasa)`,
      exceptionsReady, performanceReady, amountMode: this.isAmountPerformanceMode,
      excludedDates: Object.keys(this.presenceExceptionDays),
      employees: (this.allEmployees || []).map((employee) => {
        const records = this.logicalEmployeeGroupsByRepresentativeKey.get(this.employeeRecordKey(employee)) || [employee];
        return {
          id: this.employeeRecordKey(employee), name: this.formatRankingEmployeeName(employee),
          role: employee.role?.trim() || 'Non précisée',
          location: employee.tempLocationHolder || employee.tempUser?.firstName || 'Site non précisé',
          records: [employee, ...records.filter((record) => record !== employee)],
          teamKey: this.employeeOwnerUid(employee),
          teamRecordGroups: employee.role?.toLowerCase().includes('manager') ? teamGroups.get(this.employeeOwnerUid(employee)) || [] : undefined,
          amountRecords: this.usesSiteAmountPerformanceScope(employee)
            ? this.presenceAmountHistory?.byOwner.get(this.employeeOwnerUid(employee))
            : this.presenceAmountHistory?.byEmployee.get(this.amountPerformanceEmployeeKey(employee)),
          amountSiteScope: this.usesSiteAmountPerformanceScope(employee),
          collectedAmounts: this.usesSiteAmountPerformanceScope(employee)
            ? this.allUsers.find((user) => user.uid === this.employeeOwnerUid(employee))?.dailyReimbursement
            : undefined,
        };
      }),
      isEmployed: (employee, day) => this.isPresenceDayInsideEmployment(employee, day),
      normalizeStatus: (raw) => this.normalizeAttendanceCode(raw),
    };
    this.presenceAnalyticsInputsCache = { source };
    this.presenceAnalyticsInputsKey = key;
    this.presenceAnalyticsEmployees = this.allEmployees;
    return this.presenceAnalyticsInputsCache;
  }

  onPresenceEmployeeSearchChange(): void {
    this.presenceEmployeeSearchOpen = true;
  }

  selectPresenceEmployee(employee: Employee): void {
    this.selectedPresenceEmployeeId = employee?.uid || '';
    this.presenceEmployeeSearch = this.formatRankingEmployeeName(employee);
    this.presenceEmployeeSearchOpen = false;
    this.presenceBulkMessage = '';
    this.syncPresenceEmployeeAdminDraft();
    this.invalidatePresenceCache();
    this.loadPresenceAttachmentsForSelection();
  }

  async saveSelectedPresenceEmployeeAdminFields(): Promise<void> {
    if (!this.auth.isAdmin || this.presenceEmployeeAdminSaving) return;
    const employee = this.selectedPresenceEmployee;
    if (!employee?.uid) {
      this.presenceEmployeeAdminMessage = 'Aucun employé sélectionné.';
      return;
    }

    const ownerUid = employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.presenceEmployeeAdminMessage =
        "Impossible d'identifier la localisation de cet employé.";
      return;
    }

    const vacationAccepted = this.nonNegativeNumberFromDraft(
      this.presenceEmployeeAdminDraft.vacationAcceptedNumberOfDays
    );
    const vacationTotal = this.nonNegativeNumberFromDraft(
      this.presenceEmployeeAdminDraft.vacationTotalDays,
      this.DEFAULT_VACATION_DAYS
    );
    const arrivalHour = this.normalizePresenceTimePart(
      this.presenceEmployeeAdminDraft.arrivalHour,
      23,
      'Heure arrivée'
    );
    const arrivalMinute = this.normalizePresenceTimePart(
      this.presenceEmployeeAdminDraft.arrivalMinute,
      59,
      'Minute arrivée'
    );

    if (arrivalHour === null || arrivalMinute === null) return;

    const fields: Partial<Employee> = {
      vacationAcceptedNumberOfDays: vacationAccepted.toString(),
      vacationTotalDays: vacationTotal.toString(),
      arrivalHour,
      arrivalMinute,
    };

    this.presenceEmployeeAdminSaving = true;
    this.presenceEmployeeAdminMessage = '';
    try {
      await this.data.updateEmployeeFieldsForUser(ownerUid, employee.uid, fields);
      this.applyPresenceEmployeeAdminFields(employee, ownerUid, fields);
      this.invalidatePresenceCache();
      this.presenceEmployeeAdminMessage = 'Informations mises à jour.';
    } catch (error) {
      console.error('Failed to update selected presence employee', error);
      this.presenceEmployeeAdminMessage =
        "Impossible d'enregistrer ces informations.";
    } finally {
      this.presenceEmployeeAdminSaving = false;
    }
  }

  onPresencePeriodChange(): void {
    this.presenceBulkMessage = '';
    this.ensurePresenceExceptionDate();
    this.invalidatePresenceCache();
    this.loadPresenceExceptionDaysForSelection();
    this.loadPresenceAttachmentsForSelection();
  }

  onPresenceSummarySaturdayChange(): void {
    this.invalidatePresenceCache();
  }

  onPresenceSummaryFilterChange(): void {
    this.invalidatePresenceCache();
  }

  onPresenceBulkSaturdayChange(): void {
    this.presenceBulkMessage = '';
    this.invalidatePresenceCache();
  }

  openPresenceBulkModal(): void {
    this.presenceBulkMessage = '';
    this.presenceBulkDeductVacation = true;
    this.presenceBulkModalOpen = true;
  }

  closePresenceBulkModal(): void {
    if (this.presenceBulkSaving) return;
    this.presenceBulkModalOpen = false;
  }

  async applyPresenceBulkFill(): Promise<void> {
    if (!this.auth.isAdmin) return;
    const employee = this.selectedPresenceEmployee;
    if (!employee?.uid || !this.presenceBulkStatus) return;

    const ownerUid = employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.presenceBulkMessage = "Impossible d'identifier le propriétaire.";
      return;
    }

    const targetDays = this.presenceBulkUnassignedDays;
    if (!targetDays.length) {
      this.presenceBulkMessage = 'Aucun jour non assigné à remplir.';
      return;
    }

    const confirmed = confirm(
      `Marquer ${targetDays.length} jour${
        targetDays.length > 1 ? 's' : ''
      } non assigné${
        targetDays.length > 1 ? 's' : ''
      } comme ${this.attendanceLabelForCode(this.presenceBulkStatus)} pour ${this.selectedPresenceEmployeeName} ?`
    );
    if (!confirmed) return;

    const nextAttendance = { ...(employee.attendance || {}) };
    targetDays.forEach((day) => {
      nextAttendance[day.label] = this.presenceBulkStatus;
    });
    const shouldDeductVacation = this.presenceBulkVacationDeductionApplies;
    const vacationDeductionDays = this.presenceBulkVacationDeductionDays;
    const vacationAcceptedAfterBulk = shouldDeductVacation
      ? this.selectedPresenceVacationAcceptedDays +
        vacationDeductionDays
      : this.selectedPresenceVacationAcceptedDays;
    const employeeUpdates: Partial<Employee> = {
      attendance: nextAttendance,
    };
    if (shouldDeductVacation) {
      employeeUpdates.vacationAcceptedNumberOfDays =
        vacationAcceptedAfterBulk.toString();
    }

    this.presenceBulkSaving = true;
    this.presenceBulkMessage = '';
    try {
      await this.data.updateEmployeeTopLevelFieldsForUser(
        ownerUid,
        employee.uid,
        employeeUpdates
      );

      employee.attendance = nextAttendance;
      if (shouldDeductVacation) {
        employee.vacationAcceptedNumberOfDays =
          vacationAcceptedAfterBulk.toString();
      }
      const fullEmployee = this.allEmployeesAll.find((item) => item.uid === employee.uid);
      if (fullEmployee) {
        fullEmployee.attendance = nextAttendance;
        if (shouldDeductVacation) {
          fullEmployee.vacationAcceptedNumberOfDays =
            vacationAcceptedAfterBulk.toString();
        }
      }
      this.invalidatePresenceCache();
      this.presenceBulkMessage = `${targetDays.length} jour${
        targetDays.length > 1 ? 's' : ''
      } mis à jour.${
        shouldDeductVacation
          ? ` ${vacationDeductionDays} jour${
              vacationDeductionDays > 1 ? 's' : ''
            } de vacances déduit${
              vacationDeductionDays > 1 ? 's' : ''
            }.`
          : ''
      }`;
      this.presenceBulkModalOpen = false;

      Promise.allSettled(
        targetDays.map((day) =>
          this.afs
            .doc(
              `users/${ownerUid}/employees/${employee.uid}/attendance/${this.dateIsoFromLabel(day.label)}`
            )
            .set(
              {
                status: this.presenceBulkStatus,
                dateISO: this.dateIsoFromLabel(day.label),
                dateLabel: day.label,
                updatedAt: new Date(),
                updatedBy: this.auth.currentUser?.uid || 'unknown',
                source: 'admin_bulk_fill',
              },
              { merge: true }
            )
        )
      ).then((results) => {
        const failed = results.filter((result) => result.status === 'rejected');
        if (failed.length) {
          console.warn('Some attendance day documents failed to sync', failed);
        }
      });
    } catch (error) {
      console.error('Failed to bulk fill presence days', error);
      this.presenceBulkMessage =
        'Impossible de remplir les jours non assignés.';
    } finally {
      this.presenceBulkSaving = false;
    }
  }

  async addPresenceExceptionDay(): Promise<void> {
    if (!this.auth.isAdmin || !this.presenceExceptionDate) return;
    if (
      this.presenceExceptionDate < this.presenceMonthStartISO ||
      this.presenceExceptionDate > this.presenceMonthEndISO
    ) {
      this.presenceExceptionMessage =
        'Choisissez une date dans le mois sélectionné.';
      return;
    }

    const dateLabel = this.normalizeAttendanceLabelFromInputs(
      '',
      this.presenceExceptionDate
    );
    if (!dateLabel) return;

    const nextDays = {
      ...this.presenceExceptionDays,
      [this.presenceExceptionDate]: {
        dateISO: this.presenceExceptionDate,
        dateLabel,
        reason: this.presenceExceptionReason.trim() || 'Exception',
        createdAt: new Date(),
        createdBy: this.auth.currentUser?.uid || 'unknown',
      },
    };

    await this.savePresenceExceptionDays(nextDays, 'Jour exception ajouté.');
    this.presenceExceptionReason = '';
  }

  async deletePresenceExceptionDay(dateISO: string): Promise<void> {
    if (!this.auth.isAdmin || !dateISO) return;
    const nextDays = { ...this.presenceExceptionDays };
    delete nextDays[dateISO];
    await this.savePresenceExceptionDays(nextDays, 'Jour exception supprimé.');
  }

  openPresenceDayEditor(cell: PresenceCalendarCell): void {
    const employee = this.selectedPresenceEmployee;
    if (!this.auth.isAdmin || !employee || !cell.day) return;
    this.presenceDayEditor = {
      open: true,
      employeeId: employee.uid || '',
      employeeName: this.formatRankingEmployeeName(employee),
      dateLabel: cell.label,
      dateISO: cell.dateISO,
      status: cell.status,
      selectedStatus: cell.status,
      saving: false,
      error: '',
    };
  }

  closePresenceDayEditor(): void {
    this.presenceDayEditor = {
      open: false,
      employeeId: '',
      employeeName: '',
      dateLabel: '',
      dateISO: '',
      status: '',
      selectedStatus: '',
      saving: false,
      error: '',
    };
  }

  async applyPresenceDayEditor(): Promise<void> {
    if (!this.auth.isAdmin || !this.presenceDayEditor.open) return;
    const employee = this.allEmployees.find(
      (item) => item.uid === this.presenceDayEditor.employeeId
    );
    if (!employee?.uid) return;

    const ownerUid = employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      this.presenceDayEditor.error = "Impossible d'identifier le propriétaire.";
      return;
    }

    const label = this.normalizeAttendanceLabel(this.presenceDayEditor.dateLabel);
    const nextStatus = this.presenceDayEditor.selectedStatus;
    const nextAttendance = { ...(employee.attendance || {}) };
    Object.keys(nextAttendance).forEach((key) => {
      if (this.normalizeAttendanceLabel(key) === label) {
        delete nextAttendance[key];
      }
    });
    if (nextStatus) {
      nextAttendance[label] = nextStatus;
    }

    this.presenceDayEditor.saving = true;
    this.presenceDayEditor.error = '';
    try {
      await this.data.updateEmployeeTopLevelFieldsForUser(ownerUid, employee.uid, {
        attendance: nextAttendance,
      });

      const attendanceDoc = this.afs.doc(
        `users/${ownerUid}/employees/${employee.uid}/attendance/${this.presenceDayEditor.dateISO}`
      );
      await attendanceDoc.set(
        {
          status: nextStatus || '',
          dateISO: this.presenceDayEditor.dateISO,
          dateLabel: label,
          updatedAt: new Date(),
          updatedBy: this.auth.currentUser?.uid || 'unknown',
        },
        { merge: true }
      );

      employee.attendance = nextAttendance;
      const fullEmployee = this.allEmployeesAll.find((item) => item.uid === employee.uid);
      if (fullEmployee) {
        fullEmployee.attendance = nextAttendance;
      }
      this.invalidatePresenceCache();
      this.closePresenceDayEditor();
    } catch (error) {
      console.error('Failed to update presence day', error);
      this.presenceDayEditor.error = 'Impossible de mettre à jour cette journée.';
    } finally {
      if (this.presenceDayEditor.open) {
        this.presenceDayEditor.saving = false;
      }
    }
  }

  private ensurePresenceEmployeeSelection(): void {
    if (!this.allEmployees?.length) {
      this.selectedPresenceEmployeeId = '';
      this.presenceEmployeeSearch = '';
      this.syncPresenceEmployeeAdminDraft();
      return;
    }

    const stillExists = this.allEmployees.some(
      (employee) => employee.uid === this.selectedPresenceEmployeeId
    );
    if (!stillExists) {
      this.selectedPresenceEmployeeId = this.allEmployees[0].uid || '';
    }
    this.syncPresenceEmployeeAdminDraft();
  }

  private buildPresenceMonthSummary(
    employee: Employee,
    month: number,
    year: number
  ): AttendanceMonthSummary {
    const today = this.presenceCutoffParts(new Date());
    const monthDelta = year * 12 + month - (today.y * 12 + today.m);
    const daysInMonth = new Date(year, month, 0).getDate();
    const daysConsidered =
      monthDelta < 0 ? daysInMonth : monthDelta === 0 ? today.d : 0;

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
      const label = `${month}-${day}-${year}`;
      if (this.isPresenceExceptionLabel(label)) continue;
      if (!this.isPresenceDayInsideEmployment(employee, label)) continue;
      eligibleDays += 1;
      const status = this.getLatestAttendanceForEmployeeDay(
        employee,
        label
      ).status;
      if (!status) continue;
      counts[status] += 1;
    }

    const recordedDays =
      counts.P + counts.A + counts.L + counts.V + counts.VP + counts.N + counts.F;
    const monthLabel = this.time.monthFrenchNames?.[month - 1] || `Mois ${month}`;

    return {
      monthLabel,
      scopeLabel:
        monthDelta === 0
          ? `Jusqu'au ${today.d} ${monthLabel}`
          : monthDelta < 0
          ? 'Mois complet'
          : 'Aucun jour à résumer pour le moment',
      daysConsidered: eligibleDays,
      recordedDays,
      presentDays: counts.P,
      lateDays: counts.L,
      absentDays: counts.A,
      items: [
        { code: 'L', label: 'Retard', count: counts.L, classes: this.presenceSummaryClasses('L') },
        { code: 'A', label: 'Absent', count: counts.A, classes: this.presenceSummaryClasses('A') },
        { code: 'N', label: 'Néant', count: counts.N, classes: this.presenceSummaryClasses('N') },
        { code: 'V', label: 'Vacance', count: counts.V, classes: this.presenceSummaryClasses('V') },
        { code: 'VP', label: 'Vacance en cours', count: counts.VP, classes: this.presenceSummaryClasses('VP') },
        { code: 'F', label: 'Anomalie', count: counts.F, classes: this.presenceSummaryClasses('F') },
        {
          code: 'missing',
          label: 'Sans statut',
          count: Math.max(eligibleDays - recordedDays, 0),
          classes: 'bg-white text-slate-700 ring-slate-200',
        },
      ],
    };
  }

  private buildPresenceCalendarWeeks(
    employee: Employee,
    month: number,
    year: number
  ): PresenceCalendarCell[][] {
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDayIndex = new Date(year, month - 1, 1).getDay();
    const weeks: PresenceCalendarCell[][] = [];
    let day = 1;

    for (let rowIndex = 0; rowIndex < 6; rowIndex++) {
      const week: PresenceCalendarCell[] = [];
      for (let columnIndex = 0; columnIndex < 7; columnIndex++) {
        if ((rowIndex === 0 && columnIndex < firstDayIndex) || day > daysInMonth) {
          week.push(this.emptyPresenceCell());
          continue;
        }

        const label = `${month}-${day}-${year}`;
        const dateISO = this.dateIsoFromParts(month, day, year);
        const exception = this.presenceExceptionDays[dateISO];
        const latest = this.getLatestAttendanceForEmployeeDay(employee, label);
        const timeLabel = latest.key ? latest.key.split('-').slice(3, 5).join(':') : '';
        week.push({
          day,
          label,
          dateISO,
          key: latest.key,
          status: latest.status,
          statusLabel: this.attendanceLabelForCode(latest.status),
          timeLabel,
          classes: this.presenceCellClasses(latest.status),
          isException: !!exception,
          exceptionReason: exception?.reason || '',
          attachment: this.findPresenceAttachmentForDay(employee, label),
        });
        day += 1;
      }
      weeks.push(week);
      if (day > daysInMonth) break;
    }

    return weeks;
  }

  private emptyPresenceCell(): PresenceCalendarCell {
    return {
      day: null,
      label: '',
      dateISO: '',
      status: '',
      statusLabel: '',
      timeLabel: '',
      classes: 'bg-slate-50 text-slate-300',
    };
  }

  private buildPresenceMissSummaryForEmployee(
    employee: Employee
  ): PresenceEmployeeMissSummary {
    const days = this.presenceEligibleDayLabels(
      this.presenceMonth,
      this.presenceYear,
      this.presenceSummaryIncludeSaturday
    );
    const missed = days
      .filter((label) => this.isPresenceDayInsideEmployment(employee, label))
      .map((label) => {
        const status = this.getLatestAttendanceForEmployeeDay(employee, label).status;
        if (!this.isPresenceSummaryIncludedStatus(status)) return null;
        return {
          label,
          display: this.presenceDayDisplay(label),
          status,
          statusLabel: status ? this.attendanceLabelForCode(status) : 'Sans statut',
        } as PresenceMissedDay;
      })
      .filter((item): item is PresenceMissedDay => !!item);

    return {
      employee,
      name: this.formatRankingEmployeeName(employee),
      missedDays: missed.length,
      absentDays: missed.filter((item) => item.status === 'A').length,
      unmarkedDays: missed.filter((item) => !item.status).length,
      anomalyDays: missed.filter((item) => item.status === 'F').length,
      days: missed,
    };
  }

  private presenceEligibleDayLabels(
    month: number,
    year: number,
    includeSaturday: boolean
  ): string[] {
    const today = this.presenceCutoffParts(new Date());
    const monthDelta = year * 12 + month - (today.y * 12 + today.m);
    const daysInMonth = new Date(year, month, 0).getDate();
    const daysConsidered =
      monthDelta < 0 ? daysInMonth : monthDelta === 0 ? today.d : 0;
    const labels: string[] = [];

    for (let day = 1; day <= daysConsidered; day++) {
      const dayOfWeek = new Date(year, month - 1, day).getDay();
      if (dayOfWeek === 0) continue;
      if (!includeSaturday && dayOfWeek === 6) continue;
      const label = `${month}-${day}-${year}`;
      if (this.isPresenceExceptionLabel(label)) continue;
      labels.push(label);
    }

    return labels;
  }

  private isPresenceSummaryIncludedStatus(status: AttendanceStateCode): boolean {
    if (!status) return true;
    if (status === 'A') return this.presenceSummaryIncludeAbsent;
    if (status === 'F') return this.presenceSummaryIncludeAnomaly;
    return false;
  }

  private presenceDayDisplay(label: string): string {
    const [month, day, year] = label.split('-').map(Number);
    if (!month || !day || !year) return label;
    const monthName = this.time.monthFrenchNames?.[month - 1] || `Mois ${month}`;
    return `${day} ${monthName}`;
  }

  private isPresenceExceptionLabel(label: string): boolean {
    const dateISO = this.dateIsoFromLabel(label);
    return !!dateISO && !!this.presenceExceptionDays[dateISO];
  }

  private dateIsoFromLabel(label: string): string {
    const [month, day, year] = label.split('-').map(Number);
    if (!month || !day || !year) return '';
    return this.dateIsoFromParts(month, day, year);
  }

  private isPresenceDayInsideEmployment(
    employee: Employee,
    label: string
  ): boolean {
    const dateISO = this.dateIsoFromLabel(label);
    if (!dateISO) return true;

    const { joinedISO, leftISO } = this.presenceEmploymentWindow(employee);
    if (joinedISO && dateISO < joinedISO) return false;
    if (leftISO && dateISO > leftISO) return false;
    return true;
  }

  private presenceEmploymentWindow(employee: Employee): EmployeePresenceWindow {
    const cacheKey = [
      employee?.uid || '',
      employee?.dateJoined || '',
      employee?.dateLeft || '',
    ].join('|');
    const cached = this.presenceEmploymentDateCache.get(cacheKey);
    if (cached) return cached;

    const window = {
      joinedISO: this.parsePresenceEmploymentDateISO(employee?.dateJoined),
      leftISO: this.parsePresenceEmploymentDateISO(employee?.dateLeft),
    };
    this.presenceEmploymentDateCache.set(cacheKey, window);
    return window;
  }

  private parsePresenceEmploymentDateISO(rawDate?: unknown): string {
    if (!rawDate) return '';

    if (rawDate instanceof Date) {
      return this.isoFromDateObject(rawDate);
    }

    const timestampLike = rawDate as { toDate?: () => Date; seconds?: number };
    if (typeof timestampLike.toDate === 'function') {
      return this.isoFromDateObject(timestampLike.toDate());
    }
    if (typeof timestampLike.seconds === 'number') {
      return this.isoFromDateObject(new Date(timestampLike.seconds * 1000));
    }

    if (typeof rawDate !== 'string') return '';
    const trimmed = rawDate.trim();
    if (!trimmed) return '';

    const parts = trimmed.split(/[-/]/).map((part) => part.trim());
    if (parts.length === 3) {
      const yearFirst = parts[0].length === 4;
      const year = Number(yearFirst ? parts[0] : parts[2]);
      const month = Number(yearFirst ? parts[1] : parts[0]);
      const day = Number(yearFirst ? parts[2] : parts[1]);
      const parsed = new Date(year, month - 1, day);

      if (
        Number.isFinite(year) &&
        Number.isFinite(month) &&
        Number.isFinite(day) &&
        !Number.isNaN(parsed.getTime()) &&
        parsed.getFullYear() === year &&
        parsed.getMonth() === month - 1 &&
        parsed.getDate() === day
      ) {
        return this.isoFromDateObject(parsed);
      }
    }

    const fallback = new Date(trimmed);
    if (Number.isNaN(fallback.getTime())) return '';
    return this.isoFromDateObject(fallback);
  }

  private isoFromDateObject(date: Date): string {
    if (Number.isNaN(date.getTime())) return '';
    return this.dateIsoFromParts(
      date.getMonth() + 1,
      date.getDate(),
      date.getFullYear()
    );
  }

  private presenceExceptionMonthKey(): string {
    return `${this.presenceYear}-${String(this.presenceMonth).padStart(2, '0')}`;
  }

  private presenceExceptionDocPath(): string {
    return `presenceExceptionMonths/${this.presenceExceptionMonthKey()}`;
  }

  private legacyPresenceExceptionDocPath(): string {
    const uid = this.auth.currentUser?.uid || '';
    return uid
      ? `users/${uid}/presenceExceptionMonths/${this.presenceExceptionMonthKey()}`
      : '';
  }

  private ensurePresenceExceptionDate(): void {
    const { startISO, endISO } = this.monthIsoRange(
      this.presenceMonth,
      this.presenceYear
    );
    if (
      !this.presenceExceptionDate ||
      this.presenceExceptionDate < startISO ||
      this.presenceExceptionDate > endISO
    ) {
      this.presenceExceptionDate = startISO;
    }
  }

  private async loadPresenceExceptionDaysForSelection(): Promise<void> {
    const path = this.presenceExceptionDocPath();
    const legacyPath = this.legacyPresenceExceptionDocPath();
    const cacheKey = [path, legacyPath].filter(Boolean).join('|');
    if (this.presenceExceptionsCacheKey === cacheKey) return;

    this.presenceExceptionsCacheKey = cacheKey;
    const requestId = ++this.presenceExceptionRequestId;
    this.presenceExceptionsLoading = true;
    this.presenceExceptionLoadFailed = false;
    this.presenceExceptionMessage = '';
    try {
      const [snapshot, legacySnapshot] = await Promise.all([
        firstValueFrom(this.afs.doc(path).get()),
        legacyPath
          ? firstValueFrom(this.afs.doc(legacyPath).get())
          : Promise.resolve(null),
      ]);
      if (requestId !== this.presenceExceptionRequestId) return;
      const data = snapshot.data() as any;
      const legacyData = legacySnapshot?.data() as any;
      const globalDays = data?.days || {};
      const legacyDays = legacyData?.days || {};
      this.presenceExceptionDays = {
        ...legacyDays,
        ...globalDays,
      };
      if (
        this.auth.isAdmin &&
        Object.keys(legacyDays).some((dateISO) => !globalDays[dateISO])
      ) {
        this.promoteLegacyPresenceExceptionDays(path, this.presenceExceptionDays);
      }
      this.invalidatePresenceCache();
    } catch (error) {
      if (requestId !== this.presenceExceptionRequestId) return;
      console.error('Failed to load presence exception days', error);
      this.presenceExceptionLoadFailed = true;
      this.presenceExceptionsCacheKey = '';
      this.presenceExceptionDays = {};
      this.invalidatePresenceCache();
      this.presenceExceptionMessage =
        'Impossible de charger les jours exception.';
    } finally {
      if (requestId === this.presenceExceptionRequestId) this.presenceExceptionsLoading = false;
    }
  }

  private promoteLegacyPresenceExceptionDays(
    path: string,
    days: Record<string, PresenceExceptionDay>
  ): void {
    this.afs
      .doc(path)
      .set(
        {
          monthKey: this.presenceExceptionMonthKey(),
          days,
          updatedAt: new Date(),
          updatedBy: this.auth.currentUser?.uid || 'unknown',
          migratedFrom: 'legacy_user_presenceExceptionMonths',
        },
        { merge: true }
      )
      .catch((error) => {
        console.warn('Failed to promote legacy presence exception days', error);
      });
  }

  private async savePresenceExceptionDays(
    days: Record<string, PresenceExceptionDay>,
    successMessage: string
  ): Promise<void> {
    const path = this.presenceExceptionDocPath();
    if (!path) {
      this.presenceExceptionMessage = "Impossible d'identifier le calendrier.";
      return;
    }

    this.presenceExceptionSaving = true;
    this.presenceExceptionMessage = '';
    try {
      await this.afs.doc(path).set(
        {
          monthKey: this.presenceExceptionMonthKey(),
          days,
          updatedAt: new Date(),
          updatedBy: this.auth.currentUser?.uid || 'unknown',
        },
        { merge: true }
      );
      this.presenceExceptionDays = days;
      this.presenceExceptionsCacheKey = path;
      this.presenceExceptionMessage = successMessage;
      this.invalidatePresenceCache();
    } catch (error) {
      console.error('Failed to save presence exception days', error);
      this.presenceExceptionMessage =
        "Impossible d'enregistrer les jours exception.";
    } finally {
      this.presenceExceptionSaving = false;
    }
  }

  private getLatestAttendanceForEmployeeDay(
    employee: Employee,
    baseLabel: string
  ): { key?: string; status: AttendanceStateCode } {
    const attendance = employee?.attendance || {};
    const matches = Object.keys(attendance)
      .filter((key) => this.normalizeAttendanceLabel(key) === baseLabel)
      .map((key) => ({
        key,
        status: this.normalizeAttendanceCode(attendance[key]) as AttendanceStateCode,
        seconds: this.attendanceKeySeconds(key),
      }));

    if (!matches.length) return { status: '' };
    matches.sort((a, b) => b.seconds - a.seconds);
    return { key: matches[0].key, status: matches[0].status };
  }

  private async loadPresenceAttachmentsForSelection(): Promise<void> {
    const employee = this.selectedPresenceEmployee;
    const ownerUid = employee?.tempUser?.uid || this.auth.currentUser?.uid;
    const employeeId = employee?.uid;
    if (!ownerUid || !employeeId) {
      this.presenceAttachmentsByLabel = {};
      this.presenceAttachmentsCacheKey = '';
      return;
    }

    const cacheKey = `${ownerUid}:${employeeId}:${this.presenceYear}-${this.presenceMonth}`;
    if (this.presenceAttachmentsCacheKey === cacheKey) return;

    this.presenceAttachmentsCacheKey = cacheKey;
    this.presenceAttachmentsByLabel = {};
    this.presenceAttachmentsLoading = true;

    try {
      const { startISO, endISO } = this.monthIsoRange(
        this.presenceMonth,
        this.presenceYear
      );
      const attendanceColl = this.afs.collection(
        `users/${ownerUid}/employees/${employeeId}/attendance`,
        (ref) =>
          ref.where('dateISO', '>=', startISO).where('dateISO', '<=', endISO)
      );
      const monthSnap = await firstValueFrom(attendanceColl.get());
      const tasks = monthSnap.docs.map(async (dayDoc) => {
        const data = dayDoc.data() as any;
        const label = this.normalizeAttendanceLabelFromInputs(
          data?.dateLabel,
          data?.dateISO
        );
        if (!label) return;

        const attColl = this.afs.collection(
          `users/${ownerUid}/employees/${employeeId}/attendance/${dayDoc.id}/attachments`,
          (ref) => ref.orderBy('uploadedAt', 'desc')
        );
        const attSnap = await firstValueFrom(attColl.get());
        const attachments = attSnap.docs
          .map((snapshot) => snapshot.data() as any)
          .sort((a, b) => this.attachmentSortTime(b) - this.attachmentSortTime(a));
        if (!attachments.length) return;
        this.presenceAttachmentsByLabel[label] = [
          ...(this.presenceAttachmentsByLabel[label] || []),
          ...attachments,
        ];
      });

      await Promise.all(tasks);
      this.invalidatePresenceCache();
    } catch (error) {
      console.error('Failed to load presence attachments', error);
    } finally {
      this.presenceAttachmentsLoading = false;
    }
  }

  private monthIsoRange(month: number, year: number): {
    startISO: string;
    endISO: string;
  } {
    const m = String(month).padStart(2, '0');
    const daysInMonth = new Date(year, month, 0).getDate();
    return {
      startISO: `${year}-${m}-01`,
      endISO: `${year}-${m}-${String(daysInMonth).padStart(2, '0')}`,
    };
  }

  private dateIsoFromParts(month: number, day: number, year: number): string {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(
      2,
      '0'
    )}`;
  }

  private normalizeAttendanceLabelFromInputs(
    dateLabel?: string,
    dateISO?: string
  ): string {
    if (dateLabel) return this.normalizeAttendanceLabel(dateLabel);
    if (dateISO) {
      const [year, month, day] = dateISO.split('-').map(Number);
      if (year && month && day) return `${month}-${day}-${year}`;
    }
    return '';
  }

  private findPresenceAttachmentForDay(employee: Employee, dateLabel: string) {
    const normalized = this.normalizeAttendanceLabel(dateLabel);
    const attachments =
      this.presenceAttachmentsByLabel[normalized] ||
      this.presenceAttachmentsByLabel[dateLabel];
    if (attachments?.length) return this.pickLatestPresenceAttachment(attachments);

    const legacy = (employee as any)?.attendanceAttachments || {};
    const keys = Object.keys(legacy).filter(
      (key) =>
        key.startsWith(dateLabel) ||
        this.normalizeAttendanceLabel(key) === normalized
    );
    if (!keys.length) return null;
    const bestKey = keys.reduce((previous, current) =>
      this.attendanceKeySeconds(current) > this.attendanceKeySeconds(previous)
        ? current
        : previous
    );
    return legacy[bestKey];
  }

  private pickLatestPresenceAttachment(attachments: any[]): any {
    return [...attachments].sort(
      (a, b) => this.attachmentSortTime(b) - this.attachmentSortTime(a)
    )[0];
  }

  private attachmentSortTime(att: any): number {
    const takenAt = typeof att?.takenAt === 'number' ? att.takenAt : -Infinity;
    if (takenAt !== -Infinity) return takenAt;
    return this.toTimestamp(att?.uploadedAt);
  }

  private toTimestamp(value: any): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (value?.toMillis) return value.toMillis();
    if (value?.seconds) return value.seconds * 1000;
    return 0;
  }

  attachmentUrl(att: any): string {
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

  attachmentKind(att: any): 'image' | 'video' | '' {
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

  openPresenceAttachment(att: any, dateLabel: string): void {
    const kind = this.attachmentKind(att);
    const url = this.attachmentUrl(att);
    if (!kind || !url) return;
    this.presenceAttachmentViewer = {
      open: true,
      url,
      kind,
      dateLabel,
      takenAt:
        this.coerceToDate(att?.takenAt) ||
        this.coerceToDate(att?.createdAt) ||
        this.coerceToDate(att?.uploadedAt) ||
        null,
      takenAtSource:
        att?.takenAtSource || (att?.uploadedAt ? 'storageUploadedAt' : 'unknown'),
    };
  }

  closePresenceAttachment(): void {
    this.presenceAttachmentViewer.open = false;
  }

  private coerceToDate(value: any): Date | null {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number') return new Date(value);
    if (typeof value === 'string') {
      const date = new Date(value);
      return isNaN(date.getTime()) ? null : date;
    }
    if (value?.toDate) return value.toDate();
    if (value?.seconds) return new Date(value.seconds * 1000);
    return null;
  }

  formatKinshasa(date: Date): string {
    return new Intl.DateTimeFormat('fr-CD', {
      timeZone: 'Africa/Kinshasa',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }

  private presenceCutoffParts(date: Date): { y: number; m: number; d: number } {
    return {
      y: date.getFullYear(),
      m: date.getMonth() + 1,
      d: date.getDate(),
    };
  }

  private normalizeAttendanceLabel(key?: string): string {
    if (!key) return '';
    const parts = key.split('-');
    if (parts.length < 3) return '';
    return `${Number(parts[0])}-${Number(parts[1])}-${parts[2]}`;
  }

  private attendanceKeySeconds(key: string): number {
    const parts = key.split('-');
    const hh = Number(parts[3] || 0);
    const mm = Number(parts[4] || 0);
    const ss = Number(parts[5] || 0);
    return hh * 3600 + mm * 60 + ss;
  }

  private kinParts(date: Date): { y: number; m: number; d: number } {
    const parts = new Intl.DateTimeFormat('fr-CD', {
      timeZone: 'Africa/Kinshasa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map: Record<string, string> = {};
    parts.forEach((part) => {
      map[part.type] = part.value;
    });
    return {
      y: Number(map['year']),
      m: Number(map['month']),
      d: Number(map['day']),
    };
  }

  private isSunday(month: number, day: number, year: number): boolean {
    return new Date(year, month - 1, day).getDay() === 0;
  }

  presenceCellClasses(code: string): string {
    switch (code) {
      case 'P':
        return 'bg-emerald-600 text-white ring-emerald-700';
      case 'A':
        return 'bg-rose-600 text-white ring-rose-700';
      case 'L':
        return 'bg-amber-500 text-white ring-amber-600';
      case 'V':
        return 'bg-yellow-400 text-slate-900 ring-yellow-500';
      case 'VP':
        return 'bg-sky-600 text-white ring-sky-700';
      case 'F':
        return 'bg-fuchsia-700 text-white ring-fuchsia-800';
      case 'N':
        return 'bg-slate-400 text-white ring-slate-500';
      case '':
      default:
        return 'bg-white text-slate-700 ring-slate-200';
    }
  }

  private presenceSummaryClasses(code: AttendanceStateCode): string {
    switch (code) {
      case 'L':
        return 'bg-amber-50 text-amber-700 ring-amber-200';
      case 'A':
        return 'bg-rose-50 text-rose-700 ring-rose-200';
      case 'V':
        return 'bg-yellow-50 text-yellow-700 ring-yellow-200';
      case 'VP':
        return 'bg-sky-50 text-sky-700 ring-sky-200';
      case 'F':
        return 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200';
      case 'N':
      case '':
      default:
        return 'bg-slate-100 text-slate-700 ring-slate-200';
    }
  }

  async setAttendanceForSelectedDate(
    employee: Employee,
    code: AttendanceQuickCode
  ): Promise<void> {
    if (!this.auth.isAdmin) return;
    if (!employee?.uid) return;
    const ownerUid = employee?.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) return;
    const e: any = employee;
    if (e._attendanceSaving) return;

    e._attendanceSaving = true;
    const label = this.time.todaysDateMonthDayYear();
    const dateISO = this.time.getTodaysDateYearMonthDay();

    try {
      if (code === '') {
        await this.data.clearAttendanceKey(ownerUid, employee.uid, label);
        if (!employee.attendance) employee.attendance = {};
        delete employee.attendance[label];
        return;
      }

      await this.data.updateAttendanceKey(ownerUid, employee.uid, label, code);
      await this.data.setAttendanceEntry(
        ownerUid,
        employee.uid,
        dateISO,
        code,
        label,
        this.auth.currentUser?.uid || 'unknown'
      );

      if (!employee.attendance) employee.attendance = {};
      employee.attendance[label] = code;
    } catch (error) {
      console.error('Failed to set attendance status for selected date', error);
      alert("Impossible d'enregistrer la présence pour cette date.");
    } finally {
      e._attendanceSaving = false;
    }
  }

  onWeeklyPaymentDateChange(): void {
    this.closeRankingDetails();
    this.updateWeekPickerLabels();
    if (this.rankingMode === 'weeklyPayments') {
      this.loadWeeklyTotalsForEmployees();
    }
  }

  private listenToIdeaBox(): void {
    this.ideaLoading = true;
    this.ideaSub?.unsubscribe();
    this.ideaSub = this.auth.getIdeaSubmissions().subscribe((ideas) => {
      this.ideaSubmissions = ideas ?? [];
      this.ideaLoading = false;
    });
  }

  get visibleIdeaSubmissions(): IdeaSubmission[] {
    return this.auth.isAdmin
      ? this.ideaSubmissions
      : this.ideaSubmissions.slice(0, 2);
  }

  get hasMoreIdeas(): boolean {
    return !this.auth.isAdmin && this.ideaSubmissions.length > 2;
  }

  get totalDailyAmount(): number {
    return this.paidEmployeesToday.reduce(
      (sum, e: any) => sum + Number(e._dailyTotal || 0),
      0
    );
  }

  get totalDailyAmountUsd(): number {
    const total = this.totalDailyAmount;
    const usd = this.compute.convertCongoleseFrancToUsDollars(String(total));
    return usd === '' ? 0 : usd;
  }

  get totalMonthlyAmount(): number {
    return this.paidEmployeesMonth.reduce(
      (sum, e: any) => sum + Number(e._monthTotal || 0),
      0
    );
  }

  get totalMonthlyAmountUsd(): number {
    const total = this.totalMonthlyAmount;
    const usd = this.compute.convertCongoleseFrancToUsDollars(String(total));
    return usd === '' ? 0 : usd;
  }

  get totalWeeklyAmount(): number {
    return this.paidEmployeesWeek.reduce(
      (sum, e: any) => sum + Number(e._weekTotal || 0),
      0
    );
  }

  get totalWeeklyAmountUsd(): number {
    const total = this.totalWeeklyAmount;
    const usd = this.compute.convertCongoleseFrancToUsDollars(String(total));
    return usd === '' ? 0 : usd;
  }

  get filteredPayrollRows(): PayrollBreakdownRow[] {
    const query = this.normalizePayrollSearch(this.payrollSearchTerm);
    const bankFilter = this.payrollBankFilter;
    const paidFilter = this.payrollPaidFilter;
    const signedFilter = this.payrollSignedFilter;

    return this.payrollRows.filter((row) => {
      const matchesSearch = !query || this.payrollSearchText(row).includes(query);
      const matchesBank = !bankFilter || row.bankKey === bankFilter;
      const matchesPaid =
        !paidFilter ||
        (paidFilter === 'paid' && this.payrollRowFullyPaid(row)) ||
        (paidFilter === 'unpaid' && row.remainingTotal > 0);
      const matchesSigned =
        !signedFilter ||
        (signedFilter === 'signed' && this.payrollRowFullySigned(row)) ||
        (signedFilter === 'unsigned' && !this.payrollRowFullySigned(row));
      return matchesSearch && matchesBank && matchesPaid && matchesSigned;
    });
  }

  get totalPayrollBase(): number {
    return this.filteredPayrollRows.reduce((sum, row) => sum + row.base, 0);
  }

  get totalPayrollAdditions(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.additionsTotal,
      0
    );
  }

  get totalPayrollDeductions(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.deductionsTotal,
      0
    );
  }

  get totalFilteredPayrollNet(): number {
    return this.filteredPayrollRows.reduce((sum, row) => sum + row.net, 0);
  }

  get totalFilteredPayrollBonus(): number {
    return this.filteredPayrollRows.reduce((sum, row) => sum + row.bonusTotal, 0);
  }

  get totalFilteredPayrollDue(): number {
    return this.filteredPayrollRows.reduce((sum, row) => sum + row.totalDue, 0);
  }

  get totalPayrollPaidAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.paidTotal,
      0
    );
  }

  get totalPayrollSalaryPaidAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) =>
        row.employee.paidPaymentThisMonth ? sum + row.salaryDue : sum,
      0
    );
  }

  get totalPayrollBonusPaidAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) =>
        row.employee.paidBonusThisMonth ? sum + row.bonusTotal : sum,
      0
    );
  }

  get totalPayrollLeftAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.remainingTotal,
      0
    );
  }

  get totalPayrollSalaryLeftAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.salaryRemaining,
      0
    );
  }

  get totalPayrollBonusLeftAmount(): number {
    return this.filteredPayrollRows.reduce(
      (sum, row) => sum + row.bonusRemaining,
      0
    );
  }

  get totalPayrollPaidPeople(): number {
    return this.filteredPayrollRows.filter(
      (row) => this.payrollRowFullyPaid(row)
    ).length;
  }

  get totalPayrollSalaryPaidPeople(): number {
    return this.filteredPayrollRows.filter(
      (row) => row.salaryDue > 0 && row.employee.paidPaymentThisMonth
    ).length;
  }

  get totalPayrollBonusPaidPeople(): number {
    return this.filteredPayrollRows.filter(
      (row) => row.bonusTotal > 0 && row.employee.paidBonusThisMonth
    ).length;
  }

  get totalPayrollLeftPeople(): number {
    return this.filteredPayrollRows.filter(
      (row) => row.remainingTotal > 0
    ).length;
  }

  get totalPayrollSalaryLeftPeople(): number {
    return this.filteredPayrollRows.filter(
      (row) => row.salaryRemaining > 0
    ).length;
  }

  get totalPayrollBonusLeftPeople(): number {
    return this.filteredPayrollRows.filter((row) => row.bonusRemaining > 0).length;
  }

  clearPayrollSearch(): void {
    this.payrollSearchTerm = '';
  }

  private payrollSearchText(row: PayrollBreakdownRow): string {
    const employee = row.employee;
    const paymentVisible = this.payrollPaymentVisible(employee)
      ? 'paiement visible'
      : 'paiement masque paiement masqué';
    const bonusVisible = this.payrollBonusVisible(employee)
      ? 'bonus visible'
      : 'bonus masque bonus masqué';
    const paymentSigned = employee.signedPaymentThisMonth
      ? 'paiement signe paiement signé'
      : 'paiement non signe paiement non signé';
    const paymentPaid = employee.paidPaymentThisMonth
      ? 'paiement paye paiement payé'
      : 'paiement non paye paiement non payé';
    const bonusSigned = employee.signedBonusThisMonth
      ? 'bonus signe bonus signé'
      : 'bonus non signe bonus non signé';
    const bonusPaid = employee.paidBonusThisMonth
      ? 'bonus paye bonus payé'
      : 'bonus non paye bonus non payé';

    return this.normalizePayrollSearch(
      [
        row.name,
        row.role,
        employee.firstName,
        employee.middleName,
        employee.lastName,
        employee.uid,
        employee.trackingId,
        employee.phoneNumber,
        row.tenureLabel,
        row.locationLabel,
        row.managerLabel,
        row.bankLabel,
        paymentVisible,
        bonusVisible,
        paymentSigned,
        paymentPaid,
        bonusSigned,
        bonusPaid,
        row.bonusTotal ? `bonus ${row.bonusTotal}` : '',
        row.totalDue ? `total ${row.totalDue}` : '',
        ...row.reasons,
      ]
        .filter(Boolean)
        .join(' ')
    );
  }

  private normalizePayrollSearch(value: string | null | undefined): string {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  payrollRowFullyPaid(row: PayrollBreakdownRow): boolean {
    return row.totalDue > 0 && row.remainingTotal <= 0;
  }

  payrollRowFullySigned(row: PayrollBreakdownRow): boolean {
    const salaryNeedsSignature = row.salaryDue > 0;
    const bonusNeedsSignature = row.bonusTotal > 0;
    if (!salaryNeedsSignature && !bonusNeedsSignature) return false;

    const salarySigned =
      !salaryNeedsSignature || !!row.employee.signedPaymentThisMonth;
    const bonusSigned = !bonusNeedsSignature || !!row.employee.signedBonusThisMonth;
    return salarySigned && bonusSigned;
  }

  latestPayrollPaymentHistory(
    row: PayrollBreakdownRow
  ): PayrollPaymentHistoryEntry[] {
    const salaryEntries = Object.entries(row.employee.payments || {});
    salaryEntries.sort(([rawA], [rawB]) => {
      const dateA = this.time.parseFlexibleDateTime(rawA);
      const dateB = this.time.parseFlexibleDateTime(rawB);
      return dateB.getTime() - dateA.getTime();
    });

    return salaryEntries
      .map(([rawKey, rawAmount], displayIndex, array) => {
        const amount = Number(rawAmount ?? 0);
        return {
          rawKey,
          date: this.time.parseFlexibleDateTime(rawKey),
          dateLabel: this.time.convertTimeFormat(rawKey),
          amount: Number.isFinite(amount) ? amount : 0,
          kind: this.resolvePaymentKind(rawKey),
          sourceIndex: array.length - 1 - displayIndex,
        };
      })
      .filter(
        (entry) => entry.date instanceof Date && !Number.isNaN(entry.date.getTime())
      )
      .slice(0, 2);
  }

  payrollHistoryKindLabel(entry: PayrollPaymentHistoryEntry): string {
    return entry.kind === 'bonus' ? 'Bonus' : 'Paiement';
  }

  payrollHistoryInvoiceUrl(
    row: PayrollBreakdownRow,
    entry: PayrollPaymentHistoryEntry
  ): string {
    return row.employee.paymentsPicturePath?.[entry.sourceIndex] || '';
  }

  payrollHistoryReceiptUrl(
    row: PayrollBreakdownRow,
    entry: PayrollPaymentHistoryEntry
  ): string {
    return row.employee.receipts?.[entry.sourceIndex] || '';
  }

  payrollHistoryReceiptSaving(
    row: PayrollBreakdownRow,
    entry: PayrollPaymentHistoryEntry
  ): boolean {
    return (
      this.payrollReceiptSavingKey ===
      `${this.payrollRowKey(row)}:${entry.sourceIndex}`
    );
  }

  openPayrollReceiptPicker(
    row: PayrollBreakdownRow,
    entry: PayrollPaymentHistoryEntry
  ): void {
    if (!this.auth.isAdmninistrator || !row?.employee?.uid) return;
    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      alert("Impossible d'identifier la localisation de cet employé.");
      return;
    }

    this.payrollReceiptTarget = {
      rowKey: this.payrollRowKey(row),
      employeeUid: row.employee.uid,
      ownerUid,
      sourceIndex: entry.sourceIndex,
    };

    const fileInput = document.getElementById(
      'payrollReceiptFileInput'
    ) as HTMLInputElement | null;
    fileInput?.click();
  }

  async onPayrollReceiptFileSelected(fileList: FileList): Promise<void> {
    const file = fileList?.item(0);
    const target = this.payrollReceiptTarget;
    if (!file || !target) return;

    if (
      !['image', 'application/pdf'].includes(file.type.split('/')[0]) &&
      file.type !== 'application/pdf'
    ) {
      alert('Seuls les fichiers image ou PDF sont acceptés');
      return;
    }

    if (file.size >= 5_000_000) {
      alert('Le fichier est trop grand (max 5MB).');
      return;
    }

    const row = this.payrollRows.find(
      (candidate) => this.payrollRowKey(candidate) === target.rowKey
    );
    if (!row) {
      alert("Impossible de retrouver l'employé sélectionné.");
      this.payrollReceiptTarget = null;
      return;
    }

    let fileToUpload = file;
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
        alert("Impossible de convertir l'image HEIC.");
        return;
      }
    }

    this.payrollReceiptSavingKey = `${target.rowKey}:${target.sourceIndex}`;
    try {
      const path = `receipts/${row.employee.firstName}-${row.employee.lastName}-receipt${target.sourceIndex}`;
      const uploadTask = await this.storage.upload(path, fileToUpload);
      const downloadURL = await uploadTask.ref.getDownloadURL();
      const receipts = [...(row.employee.receipts || [])];
      while (receipts.length <= target.sourceIndex) {
        receipts.push('');
      }
      receipts[target.sourceIndex] = downloadURL;

      await this.data.updateEmployeeFieldsForUser(
        target.ownerUid,
        target.employeeUid,
        { receipts }
      );
      row.employee.receipts = receipts;
      const fullEmployee = this.allEmployeesAll.find(
        (employee) =>
          employee.uid === target.employeeUid &&
          (employee.tempUser?.uid || this.auth.currentUser?.uid) === target.ownerUid
      );
      if (fullEmployee) {
        fullEmployee.receipts = receipts;
      }
      this.recomputePayrollRowsForAdmin();
      alert('Reçu ajouté/modifié avec succès!');
    } catch (error) {
      console.error('Failed to upload payroll receipt', error);
      alert("Impossible d'ajouter le reçu. Réessayez.");
    } finally {
      this.payrollReceiptSavingKey = '';
      this.payrollReceiptTarget = null;
    }
  }

  private payrollBankLabel(employee: Employee): string {
    const raw = String(employee.paymentBankProvider || '').trim();
    if (!raw) return 'Banque non définie';
    const normalized = this.normalizePayrollSearch(raw);
    if (normalized.includes('raw')) return 'Rawbank';
    if (normalized.includes('equity')) return 'Equity';
    return raw;
  }

  private payrollBankKey(employee: Employee): string {
    const normalized = this.normalizePayrollSearch(
      employee.paymentBankProvider || ''
    );
    if (normalized.includes('raw')) return 'rawbank';
    if (normalized.includes('equity')) return 'equity';
    return '';
  }

  payrollEmployeeInitials(employee: Employee): string {
    const first = (employee.firstName || '?').charAt(0);
    const last = (employee.lastName || '').charAt(0);
    return `${first}${last}`.toUpperCase();
  }

  payrollRowIsOpen(row: PayrollBreakdownRow): boolean {
    return this.payrollControlRowKey === this.payrollRowKey(row);
  }

  togglePayrollControl(row: PayrollBreakdownRow): void {
    const key = this.payrollRowKey(row);
    this.payrollControlRowKey =
      this.payrollControlRowKey === key ? '' : key;
  }

  payrollVisibilitySaving(row: PayrollBreakdownRow, field: 'payment' | 'bonus'): boolean {
    return this.payrollVisibilitySavingKey === `${this.payrollRowKey(row)}:${field}`;
  }

  payrollBankSaving(row: PayrollBreakdownRow): boolean {
    return this.payrollBankSavingKey === this.payrollRowKey(row);
  }

  payrollLocationSwitch(row: PayrollBreakdownRow): {
    rotation: Employee; useCurrentLocation: boolean; targetLabel: string;
  } | null {
    const rotations = this.allEmployees.filter((employee) => employee.isRotation === true &&
      this.employeeRecordKey(this.payrollEmployeeForRepresentative(employee) || {}) ===
        this.employeeRecordKey(row.employee));
    if (rotations.length !== 1) return null;
    const rotation = rotations[0];
    const original = resolveOriginalRotationPayrollEmployee(
      rotation, this.allEmployeesAll, this.auth.currentUser?.uid
    ).employee;
    if (!original) return null;
    const useCurrentLocation = this.employeeRecordKey(row.employee) !== this.employeeRecordKey(rotation);
    return { rotation, useCurrentLocation,
      targetLabel: this.getPayrollLocationLabel(useCurrentLocation ? rotation : original) };
  }

  async switchPayrollLocation(row: PayrollBreakdownRow): Promise<void> {
    if (!this.auth.isAdmninistrator || this.payrollLocationSavingKey || this.payrollEditSaving) return;
    const selection = this.payrollLocationSwitch(row);
    if (!selection) return;
    this.payrollLocationSavingKey = this.payrollRowKey(row);
    this.payrollLocationError = '';
    this.payrollLocationMessage = '';
    try {
      const records = this.logicalEmployeeGroupsByRepresentativeKey.get(
        this.employeeRecordKey(selection.rotation)
      ) || [];
      const updates = await this.data.switchRotationPayrollLocation(
        selection.rotation, records, selection.useCurrentLocation
      );
      updates.forEach((update) => {
        const employee = this.allEmployeesAll.find((item) => item.uid === update.employeeUid &&
          (item.tempUser?.uid || this.auth.currentUser?.uid) === update.ownerUid);
        if (employee) Object.assign(employee, update.fields);
      });
      this.closePayrollEdit();
      this.filterAndInitializeEmployees(this.allEmployeesAll, this.currentClients);
      this.recomputePayrollRowsForAdmin();
      const next = this.payrollRows.find((candidate) => candidate.employee.uid ===
        this.payrollEmployeeForRepresentative(selection.rotation)?.uid &&
        candidate.locationLabel === selection.targetLabel);
      this.payrollControlRowKey = next ? this.payrollRowKey(next) : '';
      this.payrollLocationMessage = `Lieu de paiement : ${selection.targetLabel}. Paie et historique conservés.`;
    } catch (error) {
      this.payrollLocationError = error instanceof Error ? error.message : 'Impossible de changer le lieu de paiement.';
    } finally {
      this.payrollLocationSavingKey = '';
    }
  }

  payrollRowIsEditing(row: PayrollBreakdownRow): boolean {
    return this.payrollEditRowKey === this.payrollRowKey(row);
  }

  openPayrollEdit(row: PayrollBreakdownRow): void {
    const key = this.payrollRowKey(row);
    if (this.payrollEditRowKey === key) {
      this.closePayrollEdit();
      return;
    }

    this.payrollEditRowKey = key;
    this.payrollEditDraft = this.buildPayrollEditDraft(row);
  }

  closePayrollEdit(): void {
    if (this.payrollEditSaving) return;
    this.payrollEditRowKey = '';
    this.payrollEditDraft = null;
  }

  payrollEditNetPreview(): number {
    const draft = this.payrollEditDraft;
    if (!draft) return 0;
    return computeMonthlyPayrollPayment({
      base: this.numberFrom(draft.base),
      experience: this.numberFrom(draft.experience),
      bankFee: this.numberFrom(draft.bankFee),
      manualAddition: this.numberFrom(draft.manualAddition),
      objectiveBonus: this.numberFrom(draft.objectiveBonus),
      absent: this.numberFrom(draft.absent),
      nothing: this.numberFrom(draft.nothing),
      late: this.numberFrom(draft.late),
      objectiveDeduction: this.numberFrom(draft.objective),
      manualWithdrawal: this.numberFrom(draft.manualWithdrawal),
    });
  }

  payrollEditBonusPreview(): number {
    const draft = this.payrollEditDraft;
    if (!draft) return 0;
    return (
      this.numberFrom(draft.bonusAmount) +
      this.numberFrom(draft.bestTeamBonusAmount) +
      this.numberFrom(draft.bestEmployeeBonusAmount) +
      this.numberFrom(draft.bestManagerBonusAmount)
    );
  }

  removePayrollDraftDeduction(index: number): void {
    const draft = this.payrollEditDraft;
    const detail = draft?.deductionDetails?.[index];
    if (!draft || !detail) return;

    if (detail.kind === 'absent') {
      draft.absent = Math.max(0, this.numberFrom(draft.absent) - detail.amount);
    } else if (detail.kind === 'nothing') {
      draft.nothing = Math.max(0, this.numberFrom(draft.nothing) - detail.amount);
    } else if (detail.kind === 'late') {
      draft.late = Math.max(0, this.numberFrom(draft.late) - detail.amount);
    } else if (detail.kind === 'objective') {
      draft.objective = Math.max(
        0,
        this.numberFrom(draft.objective) - detail.amount
      );
      draft.objectiveDeductions = draft.objectiveDeductions.filter(
        (item) => item.start !== detail.start || item.end !== detail.end
      );
    } else if (detail.kind === 'manualWithdrawal') {
      draft.manualWithdrawal = 0;
      draft.manualWithdrawalReason = '';
    }

    draft.deductionDetails.splice(index, 1);
  }

  onPayrollWeekObjectiveStartChange(row: PayrollBreakdownRow): void {
    this.updatePayrollWeekObjectivePreview(row);
  }

  addPayrollDraftObjectiveDeduction(row: PayrollBreakdownRow): void {
    const draft = this.payrollEditDraft;
    if (!draft || row.attendanceOnly) return;

    this.updatePayrollWeekObjectivePreview(row);
    const amount = this.numberFrom(draft.weekObjectiveAmount);
    if (!draft.weekObjectiveStartDate || !draft.weekObjectiveEndDate || amount <= 0) {
      return;
    }

    const entry: WeeklyObjectiveDeduction = {
      start: draft.weekObjectiveStartDate,
      end: draft.weekObjectiveEndDate,
      amount,
    };
    const owner = row.employee.tempUser || this.auth.currentUser;
    const normalizedEntry = this.normalizePayrollObjectiveDeduction(entry, owner);
    const existingIndex = draft.objectiveDeductions.findIndex(
      (item) => item.start === normalizedEntry.start && item.end === normalizedEntry.end
    );

    if (existingIndex >= 0) {
      draft.objectiveDeductions[existingIndex] = normalizedEntry;
    } else {
      draft.objectiveDeductions.push(normalizedEntry);
    }

    this.recomputePayrollDraftObjectiveDeductions();
  }

  async savePayrollEdit(row: PayrollBreakdownRow): Promise<void> {
    const draft = this.payrollEditDraft;
    if (!this.auth.isAdmninistrator || !draft || !row?.employee?.uid) return;

    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      alert("Impossible d'identifier la localisation de cet employé.");
      return;
    }

    const net = this.payrollEditNetPreview();
    const bonusTotal = this.payrollEditBonusPreview();
    const paymentDeductions = row.attendanceOnly
      ? []
      : draft.objectiveDeductions.map((item) =>
          this.normalizePayrollObjectiveDeduction(
            item,
            row.employee.tempUser || this.auth.currentUser
          )
        );
    const paymentBonuses = row.attendanceOnly
      ? []
      : draft.objectiveBonuses.map((item) =>
          this.normalizePayrollObjectiveDeduction(
            item,
            row.employee.tempUser || this.auth.currentUser
          )
        );
    const fields: Partial<Employee> = {
      paymentAmount: this.numberFrom(draft.base).toString(),
      paymentIncreaseYears: this.numberFrom(draft.experience).toString(),
      paymentBankFee: this.numberFrom(draft.bankFee).toString(),
      paymentManualAddition: Math.max(
        this.numberFrom(draft.manualAddition),
        0
      ).toString(),
      paymentManualAdditionReason: (draft.manualAdditionReason || '').trim(),
      paymentAbsent: this.numberFrom(draft.absent).toString(),
      paymentNothing: this.numberFrom(draft.nothing).toString(),
      paymentLate: this.numberFrom(draft.late).toString(),
      paymentObjectiveWeekDeductionTotal: row.attendanceOnly
        ? '0'
        : this.numberFrom(draft.objective).toString(),
      paymentObjectiveWeekDeductions: paymentDeductions,
      paymentObjectiveWeekBonusTotal: row.attendanceOnly
        ? '0'
        : this.numberFrom(draft.objectiveBonus).toString(),
      paymentObjectiveWeekBonuses: paymentBonuses,
      paymentObjectiveWeekBonusesManuallyAdjusted:
        row.employee.paymentObjectiveWeekBonusesManuallyAdjusted === true,
      paymentManualWithdrawal: Math.max(
        this.numberFrom(draft.manualWithdrawal),
        0
      ).toString(),
      paymentManualWithdrawalReason: (
        draft.manualWithdrawalReason || ''
      ).trim(),
      paymentSignNote: (draft.paymentSignNote || '').trim(),
      paymentConfiguredMonthKey: this.payrollPaymentMonthKey(),
      totalPayments: net.toString(),
      bonusAmount: this.numberFrom(draft.bonusAmount).toString(),
      bonusPercentage: this.numberFrom(draft.bonusPercentage).toString(),
      bestTeamBonusAmount: this.numberFrom(
        draft.bestTeamBonusAmount
      ).toString(),
      bestEmployeeBonusAmount: this.numberFrom(
        draft.bestEmployeeBonusAmount
      ).toString(),
      bestManagerBonusAmount: this.numberFrom(
        draft.bestManagerBonusAmount
      ).toString(),
      bonusSignNote: (draft.bonusSignNote || '').trim(),
      totalBonusThisMonth: bonusTotal.toString(),
    };

    this.payrollEditSaving = true;
    try {
      await this.data.updateEmployeeFieldsForUser(
        ownerUid,
        row.employee.uid,
        fields
      );
      const source = this.payrollSourceEmployee(row.employee);
      Object.assign(source, payrollConfigurationWrite(source, fields));
      this.recomputePayrollRowsForAdmin();
      this.payrollEditDraft = this.buildPayrollEditDraft(
        this.payrollRows.find(
          (candidate) => this.payrollRowKey(candidate) === this.payrollEditRowKey
        ) || row
      );
    } catch (error) {
      console.error('Failed to save payroll details', error);
      alert("Impossible d'enregistrer les valeurs de paiement.");
    } finally {
      this.payrollEditSaving = false;
    }
  }

  payrollPaymentVisible(employee: Employee): boolean {
    return employee.paymentCheckVisible === 'true';
  }

  payrollBonusVisible(employee: Employee): boolean {
    return employee.checkVisible === 'true';
  }

  async setPayrollPaymentVisible(
    row: PayrollBreakdownRow,
    visible: boolean
  ): Promise<void> {
    await this.setPayrollVisibility(row, 'paymentCheckVisible', visible);
  }

  async setPayrollBonusVisible(
    row: PayrollBreakdownRow,
    visible: boolean
  ): Promise<void> {
    await this.setPayrollVisibility(row, 'checkVisible', visible);
  }

  async setPayrollBank(
    row: PayrollBreakdownRow,
    bankKey: string
  ): Promise<void> {
    if (!this.auth.isAdmninistrator || !row?.employee?.uid) return;

    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      alert("Impossible d'identifier la localisation de cet employé.");
      return;
    }

    const previousBank = row.employee.paymentBankProvider || '';
    const previousLabel = row.bankLabel;
    const previousKey = row.bankKey;
    const nextBank =
      bankKey === 'rawbank' ? 'Rawbank' : bankKey === 'equity' ? 'Equity' : '';

    this.payrollBankSavingKey = this.payrollRowKey(row);
    row.employee.paymentBankProvider = nextBank;
    row.bankLabel = this.payrollBankLabel(row.employee);
    row.bankKey = this.payrollBankKey(row.employee);

    try {
      await this.data.updateEmployeeFieldsForUser(ownerUid, row.employee.uid, {
        paymentBankProvider: nextBank,
      });
      this.payrollSourceEmployee(row.employee).paymentBankProvider = nextBank;
    } catch (error) {
      row.employee.paymentBankProvider = previousBank;
      row.bankLabel = previousLabel;
      row.bankKey = previousKey;
      console.error('Failed to update payroll bank', error);
      alert("Impossible de changer la banque pour cet employé.");
    } finally {
      this.payrollBankSavingKey = '';
    }
  }

  payrollSmsSending(
    row: PayrollBreakdownRow,
    type: 'bonus' | 'paiement'
  ): boolean {
    return this.payrollSmsSendingKey === `${this.payrollRowKey(row)}:${type}`;
  }

  async sendPayrollReminderSms(
    row: PayrollBreakdownRow,
    type: 'bonus' | 'paiement'
  ): Promise<void> {
    if (!this.auth.isAdmninistrator || !row?.employee) return;
    if (!row.employee.phoneNumber) {
      alert("Numéro de téléphone manquant pour cet employé.");
      return;
    }

    this.payrollSmsSendingKey = `${this.payrollRowKey(row)}:${type}`;
    try {
      const callable = this.fns.httpsCallable('sendEmployeePayRemindersSMS');
      const res: any = await firstValueFrom(
        callable({
          type,
          employees: [
            {
              phoneNumber: row.employee.phoneNumber,
              firstName: row.employee.firstName,
              lastName: row.employee.lastName,
            },
          ],
        })
      );
      alert(`SMS envoyé : ${res?.sent ?? 0}/1`);
    } catch (error: any) {
      console.error('Payroll reminder SMS failed', error);
      alert('Erreur SMS : ' + (error?.message || "Impossible d'envoyer le SMS."));
    } finally {
      this.payrollSmsSendingKey = '';
    }
  }

  openPayrollSmsModal(row: PayrollBreakdownRow): void {
    if (!this.auth.isAdmninistrator || !row?.employee) return;
    this.payrollSmsModal = {
      open: true,
      row,
      phone: row.employee.phoneNumber || '',
      message: this.buildPayrollSmsTemplate(row),
      sending: false,
      result: null,
    };
  }

  closePayrollSmsModal(): void {
    if (this.payrollSmsModal.sending) return;
    this.payrollSmsModal.open = false;
  }

  payrollSmsSegments(): number {
    const len = (this.payrollSmsModal.message || '').trim().length;
    return len ? Math.ceil(len / 160) : 0;
  }

  async sendPayrollCustomSms(): Promise<void> {
    if (!this.auth.isAdmninistrator || this.payrollSmsModal.sending) return;
    const row = this.payrollSmsModal.row;
    const phoneNumber = (this.payrollSmsModal.phone || '').trim();
    const message = (this.payrollSmsModal.message || '').trim();

    if (!row || !phoneNumber || !message) {
      this.payrollSmsModal.result = {
        ok: false,
        text: 'Numéro et message requis.',
      };
      return;
    }

    this.payrollSmsModal.sending = true;
    this.payrollSmsModal.result = null;
    try {
      const callable = this.fns.httpsCallable('sendCustomSMS');
      await firstValueFrom(
        callable({
          phoneNumber,
          message,
          metadata: {
            type: 'employee_generic_sms',
            employeeId: row.employee?.uid || null,
            ownerUid: row.employee?.tempUser?.uid || this.auth.currentUser?.uid || null,
            source: 'team_ranking_month_payroll',
            template: 'paiement_libre',
          },
        })
      );
      this.payrollSmsModal.result = {
        ok: true,
        text: 'SMS envoyé avec succès.',
      };
    } catch (error: any) {
      console.error('Payroll custom SMS failed', error);
      this.payrollSmsModal.result = {
        ok: false,
        text: error?.message || "Échec de l'envoi du SMS.",
      };
    } finally {
      this.payrollSmsModal.sending = false;
    }
  }

  private buildPayrollSmsTemplate(row: PayrollBreakdownRow): string {
    const firstName = row.employee?.firstName || '';
    const lastName = row.employee?.lastName || '';
    const visibleItems: string[] = [];
    if (this.payrollPaymentVisible(row.employee)) visibleItems.push('paiement');
    if (this.payrollBonusVisible(row.employee)) visibleItems.push('bonus');
    const itemLabel =
      visibleItems.length === 2
        ? 'paiement et votre bonus'
        : visibleItems[0] || 'paiement';

    return (
      `FONDATION GERVAIS : ${firstName} ${lastName}, ` +
      `votre ${itemLabel} est disponible. ` +
      `Allez le SIGNER dans l’appli pour déclencher le virement. ` +
      `Montant incorrect? Contactez +1 2156877614.`
    );
  }

  private recomputePayrollRowsForAdmin(): void {
    if (!this.auth.isAdmninistrator) {
      this.payrollRows = [];
      this.totalSalary = '0';
      this.total = String(Number(this.totalHouse || 0));
      return;
    }

    // Keep one payroll row per original record, independently of the rotation
    // representative used by every performance view. All payment controls,
    // histories and receipt paths already use row.employee's owner and UID.
    const payrollEmployees = new Map<string, Employee>();
    for (const representative of this.allEmployees) {
      const employee = this.payrollEmployeeForRepresentative(representative);
      if (!employee) continue;
      const selected = employeeForPayrollPeriod(employee, this.payrollPaymentMonthKey());
      // Payroll may show a different period from performance and attendance.
      const view = selected !== employee || this.payrollMonth !== Number(this.givenMonth) ||
        this.payrollYear !== Number(this.givenYear) ? { ...selected } : employee;
      this.decorateMonthlySignatureState(view, employee, { month: this.payrollMonth, year: this.payrollYear });
      payrollEmployees.set(this.employeeRecordKey(employee), view);
    }
    this.refreshRepresentativePaymentStates();
    this.payrollRows = Array.from(payrollEmployees.values()).map((employee) =>
      this.buildPayrollBreakdownRow(employee)
    );
    this.loadEmployeeCreditTransportReceiptsForPayroll();

    const netSalaryTotal = this.payrollRows.reduce(
      (sum, row) => sum + row.net,
      0
    );
    this.totalSalary = netSalaryTotal.toString();
    this.total = (netSalaryTotal + Number(this.totalHouse || 0)).toString();
  }

  get employeeCreditTransportRows(): Array<{
    row: PayrollBreakdownRow;
    receipts: EmployeeCreditTransportReceipt[];
  }> {
    const query = this.normalizePayrollSearch(
      this.employeeCreditTransportSearchTerm
    );

    return this.payrollRows
      .map((row) => ({
        row,
        receipts: this.employeeCreditTransportReceipts(row).filter((receipt) => {
          if (!query) return true;
          const haystack = this.normalizePayrollSearch(
            [
              row.name,
              row.locationLabel,
              row.role,
              receipt.frenchDate,
              receipt.reason,
              String(receipt.amount ?? ''),
            ].join(' ')
          );
          return haystack.includes(query);
        }),
      }))
      .filter(({ row, receipts }) => {
        if (receipts.length > 0) return true;
        if (!query) return false;
        const haystack = this.normalizePayrollSearch(
          [row.name, row.locationLabel, row.role].join(' ')
        );
        return haystack.includes(query);
      });
  }

  get employeeCreditTransportTotalAmount(): number {
    return this.employeeCreditTransportRows.reduce(
      (sum, item) =>
        sum +
        item.receipts.reduce(
          (receiptSum, receipt) => receiptSum + Number(receipt.amount || 0),
          0
        ),
      0
    );
  }

  get employeeCreditTransportEntryCount(): number {
    return this.employeeCreditTransportRows.reduce(
      (sum, item) => sum + item.receipts.length,
      0
    );
  }

  clearEmployeeCreditTransportSearch(): void {
    this.employeeCreditTransportSearchTerm = '';
  }

  employeeCreditTransportReceipts(
    row: PayrollBreakdownRow
  ): EmployeeCreditTransportReceipt[] {
    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid || '';
    const employeeUid = row.employee.uid || '';
    return (
      this.employeeCreditTransportReceiptsByEmployee[
        this.employeeCreditTransportKey(ownerUid, employeeUid)
      ] || []
    );
  }

  private loadEmployeeCreditTransportReceiptsForPayroll(): void {
    const targets = this.payrollRows
      .map((row) => ({
        row,
        ownerUid: row.employee.tempUser?.uid || this.auth.currentUser?.uid || '',
        employeeUid: row.employee.uid || '',
      }))
      .filter((target) => !!target.ownerUid && !!target.employeeUid);

    const loadKey = targets
      .map((target) => `${target.ownerUid}:${target.employeeUid}`)
      .sort()
      .join('|');
    if (loadKey === this.employeeCreditTransportLoadKey) return;

    this.employeeCreditTransportLoadKey = loadKey;
    this.employeeCreditTransportSubs.forEach((sub) => sub.unsubscribe());
    this.employeeCreditTransportSubs = [];
    this.employeeCreditTransportReceiptsByEmployee = {};

    targets.forEach((target) => {
      const key = this.employeeCreditTransportKey(
        target.ownerUid,
        target.employeeUid
      );
      const collectionPath = `users/${target.ownerUid}/employees/${target.employeeUid}/auditReceipts`;
      const sub = this.afs
        .collection(collectionPath, (ref) => ref.orderBy('ts', 'desc').limit(2))
        .snapshotChanges()
        .subscribe((snaps) => {
          this.employeeCreditTransportReceiptsByEmployee = {
            ...this.employeeCreditTransportReceiptsByEmployee,
            [key]: snaps.map((snap) => {
              const data = snap.payload.doc.data() as any;
              const ts = Number(data?.ts) || 0;
              const docId = snap.payload.doc.id;
              return {
                docId,
                employeeUid: target.employeeUid,
                ownerUid: target.ownerUid,
                employeeName: target.row.name,
                locationLabel: target.row.locationLabel,
                url: data?.url || '',
                ts,
                frenchDate: ts
                  ? this.time.formatEpochLongFr(ts)
                  : 'Date inconnue',
                amount: Number(data?.amount ?? 0) || 0,
                reason: (data?.reason || '').toString(),
                docPath: `${collectionPath}/${docId}`,
                storagePath: `users/${target.ownerUid}/employees/${target.employeeUid}/auditReceipts/${docId}`,
              };
            }),
          };
        });
      this.employeeCreditTransportSubs.push(sub);
    });
  }

  private employeeCreditTransportKey(ownerUid: string, employeeUid: string): string {
    return `${ownerUid}:${employeeUid}`;
  }

  openEmployeeCreditTransportModal(
    mode: 'create' | 'edit',
    row: PayrollBreakdownRow,
    receipt?: EmployeeCreditTransportReceipt
  ): void {
    if (!this.auth.isAdmninistrator || !row?.employee?.uid) return;

    this.closeEmployeeCreditTransportModal();
    this.employeeCreditTransportModal.open = true;
    this.employeeCreditTransportModal.mode = mode;
    this.employeeCreditTransportModal.row = row;
    this.employeeCreditTransportModal.receipt = receipt || null;

    if (mode === 'edit' && receipt) {
      this.employeeCreditTransportModal.amount = Number(receipt.amount ?? 0) || null;
      this.employeeCreditTransportModal.reason = (receipt.reason || '').trim();
    }
  }

  closeEmployeeCreditTransportModal(): void {
    this.clearEmployeeCreditTransportFile();
    this.employeeCreditTransportModal = {
      open: false,
      mode: 'create',
      row: null,
      receipt: null,
      amount: null,
      reason: '',
      file: null,
      fileName: '',
      previewUrl: '',
      submitting: false,
    };
  }

  async onEmployeeCreditTransportFileSelected(
    files: FileList | null
  ): Promise<void> {
    const file = files?.item(0);
    if (!file) return;
    if (!this.isAcceptedTransportReceiptFile(file)) return;

    const prepared = await this.prepareTransportReceiptFile(file);
    if (!prepared) return;

    this.clearEmployeeCreditTransportFile();
    this.employeeCreditTransportModal.file = prepared;
    this.employeeCreditTransportModal.fileName = prepared.name;
    if (prepared.type.startsWith('image/')) {
      this.employeeCreditTransportModal.previewUrl =
        URL.createObjectURL(prepared);
    }
  }

  clearEmployeeCreditTransportFile(): void {
    if (this.employeeCreditTransportModal.previewUrl) {
      URL.revokeObjectURL(this.employeeCreditTransportModal.previewUrl);
    }
    this.employeeCreditTransportModal.file = null;
    this.employeeCreditTransportModal.fileName = '';
    this.employeeCreditTransportModal.previewUrl = '';
  }

  async submitEmployeeCreditTransportModal(): Promise<void> {
    if (
      !this.auth.isAdmninistrator ||
      this.employeeCreditTransportModal.submitting
    ) {
      return;
    }

    const row = this.employeeCreditTransportModal.row;
    if (!row?.employee?.uid) {
      alert("Impossible d'identifier l'employé.");
      return;
    }

    const amount = Number(this.employeeCreditTransportModal.amount);
    const reason = (this.employeeCreditTransportModal.reason || '').trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Entrez un montant valide.');
      return;
    }
    if (!reason) {
      alert('Entrez un motif.');
      return;
    }
    if (
      this.employeeCreditTransportModal.mode === 'create' &&
      !this.employeeCreditTransportModal.file
    ) {
      alert('Ajoutez un reçu.');
      return;
    }

    this.employeeCreditTransportModal.submitting = true;
    try {
      const mode = this.employeeCreditTransportModal.mode;
      if (this.employeeCreditTransportModal.mode === 'create') {
        await this.createEmployeeCreditTransportReceipt(row, amount, reason);
      } else {
        await this.updateEmployeeCreditTransportReceipt(amount, reason);
      }
      this.closeEmployeeCreditTransportModal();
      alert(
        mode === 'create'
          ? 'Entrée ajoutée.'
          : 'Entrée mise à jour.'
      );
    } catch (error) {
      console.error('Erreur crédits/transports employé', error);
      alert("Impossible d'enregistrer cette entrée. Réessayez.");
      this.employeeCreditTransportModal.submitting = false;
    }
  }

  private async createEmployeeCreditTransportReceipt(
    row: PayrollBreakdownRow,
    amount: number,
    reason: string
  ): Promise<void> {
    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid;
    const employeeUid = row.employee.uid;
    const file = this.employeeCreditTransportModal.file;
    if (!ownerUid || !employeeUid || !file) {
      throw new Error('Missing employee credit transport create target.');
    }

    const docId = this.afs.createId();
    const storagePath = `users/${ownerUid}/employees/${employeeUid}/auditReceipts/${docId}`;
    const upload = await this.storage.upload(storagePath, file);
    const url = await upload.ref.getDownloadURL();
    await this.afs
      .doc(`users/${ownerUid}/employees/${employeeUid}/auditReceipts/${docId}`)
      .set({
        url,
        ts: Date.now(),
        amount,
        reason,
        type: file.type || 'application/octet-stream',
        createdBy: this.auth.currentUser?.uid || 'unknown',
      });
  }

  private async updateEmployeeCreditTransportReceipt(
    amount: number,
    reason: string
  ): Promise<void> {
    const receipt = this.employeeCreditTransportModal.receipt;
    if (!receipt?.docPath) {
      throw new Error('Missing employee credit transport edit target.');
    }

    const update: any = {
      amount,
      reason,
      updatedAt: Date.now(),
      updatedBy: this.auth.currentUser?.uid || 'unknown',
    };
    const file = this.employeeCreditTransportModal.file;
    if (file) {
      const upload = await this.storage.upload(receipt.storagePath, file);
      update.url = await upload.ref.getDownloadURL();
      update.type = file.type || 'application/octet-stream';
    }

    await this.afs.doc(receipt.docPath).update(update);
  }

  private async setPayrollVisibility(
    row: PayrollBreakdownRow,
    field: 'paymentCheckVisible' | 'checkVisible',
    visible: boolean
  ): Promise<void> {
    if (!this.auth.isAdmninistrator || !row?.employee?.uid) return;

    const ownerUid = row.employee.tempUser?.uid || this.auth.currentUser?.uid;
    if (!ownerUid) {
      alert("Impossible d'identifier la localisation de cet employé.");
      return;
    }

    const savingType = field === 'paymentCheckVisible' ? 'payment' : 'bonus';
    this.payrollVisibilitySavingKey = `${this.payrollRowKey(row)}:${savingType}`;
    const previousValue = row.employee[field];
    const nextValue = visible ? 'true' : 'false';
    row.employee[field] = nextValue;

    try {
      await this.data.updateEmployeeFieldsForUser(ownerUid, row.employee.uid, {
        [field]: nextValue,
      } as Partial<Employee>);
      this.payrollSourceEmployee(row.employee)[field] = nextValue;
    } catch (error) {
      row.employee[field] = previousValue;
      console.error('Failed to update payroll visibility', error);
      alert("Impossible de changer la visibilité pour cet employé.");
    } finally {
      this.payrollVisibilitySavingKey = '';
    }
  }

  private payrollRowKey(row: PayrollBreakdownRow): string {
    return `${row.employee.tempUser?.uid || this.auth.currentUser?.uid || 'local'}:${
      row.employee.uid || row.name
    }`;
  }

  private payrollSourceEmployee(employee: Employee): Employee {
    return this.allEmployeesAll.find((source) =>
      this.employeeRecordKey(source) === this.employeeRecordKey(employee)
    ) || employee;
  }

  private buildPayrollEditDraft(row: PayrollBreakdownRow): PayrollEditDraft {
    const employee = row.employee;
    const draft: PayrollEditDraft = {
      base: row.base,
      experience: row.experience,
      bankFee: row.bankFee,
      manualAddition: row.manualAddition,
      manualAdditionReason: employee.paymentManualAdditionReason || '',
      objectiveBonus: row.objectiveBonus,
      absent: row.absent,
      nothing: row.nothing,
      late: row.late,
      objective: row.objective,
      manualWithdrawal: row.manualWithdrawal,
      manualWithdrawalReason: employee.paymentManualWithdrawalReason || '',
      paymentSignNote: employee.paymentSignNote || '',
      objectiveDeductions: row.objectiveDeductions.map((item) => ({
        start: item.start,
        end: item.end,
        amount: Number(item.amount) || 0,
        weeklyTotalFc: Number(item.weeklyTotalFc) || 0,
        weeklyTargetFc: Number(item.weeklyTargetFc) || 0,
        weeklyDeductionTargetFc:
          Number(item.weeklyDeductionTargetFc) ||
          Number(item.weeklyTargetFc) ||
          0,
      })),
      objectiveBonuses: row.objectiveBonuses.map((item) => ({
        start: item.start,
        end: item.end,
        amount: Number(item.amount) || 0,
        weeklyTotalFc: Number(item.weeklyTotalFc) || 0,
        weeklyTargetFc: Number(item.weeklyTargetFc) || 0,
        weeklyDeductionTargetFc:
          Number(item.weeklyDeductionTargetFc) ||
          Number(item.weeklyTargetFc) ||
          0,
      })),
      deductionDetails: row.deductionDetails.map((item) => ({ ...item })),
      weekObjectiveStartDate: this.time.getTodaysDateYearMonthDay(),
      weekObjectiveEndDate: '',
      weekObjectiveEndLabel: '',
      weekObjectiveAmount: 0,
      bonusAmount: this.numberFrom(employee.bonusAmount),
      bonusPercentage: this.numberFrom(employee.bonusPercentage),
      bestTeamBonusAmount: this.numberFrom(employee.bestTeamBonusAmount),
      bestEmployeeBonusAmount: this.numberFrom(
        employee.bestEmployeeBonusAmount
      ),
      bestManagerBonusAmount: this.numberFrom(
        employee.bestManagerBonusAmount
      ),
      bonusSignNote: employee.bonusSignNote || '',
    };
    this.updatePayrollWeekObjectivePreview(row, draft);
    return draft;
  }

  private updatePayrollWeekObjectivePreview(
    row: PayrollBreakdownRow,
    targetDraft: PayrollEditDraft | null = this.payrollEditDraft
  ): void {
    const draft = targetDraft;
    if (!draft || row.attendanceOnly || !draft.weekObjectiveStartDate) {
      if (draft) {
        draft.weekObjectiveEndDate = '';
        draft.weekObjectiveEndLabel = '';
        draft.weekObjectiveAmount = 0;
      }
      return;
    }

    const start = this.parseIsoDate(draft.weekObjectiveStartDate);
    if (start.getTime() === 0) {
      draft.weekObjectiveEndDate = '';
      draft.weekObjectiveEndLabel = '';
      draft.weekObjectiveAmount = 0;
      return;
    }

    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    draft.weekObjectiveEndDate = this.formatIsoDate(end);
    draft.weekObjectiveEndLabel = this.formatWeekDate(end);

    const owner = row.employee.tempUser || this.auth.currentUser;
    if (!owner) {
      draft.weekObjectiveAmount = 0;
      return;
    }

    const dateKey = this.formatDateKey(start);
    const weeklyTotalFc = this.computeWeeklyPaymentTotalForPayroll(owner, dateKey);
    const weeklyDeductionTargetFc =
      this.resolvePayrollWeeklyDeductionTargetFc(owner, dateKey);
    draft.weekObjectiveAmount =
      this.compute.computeWeeklyObjectiveDeductionUsd(
        weeklyTotalFc,
        weeklyDeductionTargetFc
      );
  }

  private recomputePayrollDraftObjectiveDeductions(): void {
    const draft = this.payrollEditDraft;
    if (!draft) return;

    draft.objectiveDeductions = draft.objectiveDeductions
      .map((item) => ({
        start: item.start,
        end: item.end,
        amount: Number(item.amount) || 0,
        weeklyTotalFc: Number(item.weeklyTotalFc) || 0,
        weeklyTargetFc: Number(item.weeklyTargetFc) || 0,
        weeklyDeductionTargetFc:
          Number(item.weeklyDeductionTargetFc) ||
          Number(item.weeklyTargetFc) ||
          0,
      }))
      .filter((item) => item.start && item.end && item.amount > 0)
      .sort((a, b) => a.start.localeCompare(b.start));
    draft.objective = draft.objectiveDeductions.reduce(
      (sum, item) => sum + this.numberFrom(item.amount),
      0
    );
    draft.deductionDetails = draft.deductionDetails.filter(
      (detail) => detail.kind !== 'objective'
    );
    draft.objectiveDeductions.forEach((item) => {
      draft.deductionDetails.push({
        kind: 'objective',
        label: this.formatPayrollObjectiveLabel(item),
        amount: Number(item.amount) || 0,
        start: item.start,
        end: item.end,
      });
    });
  }

  private payrollPaymentMonthKey(): string {
    return `${this.payrollYear}-${String(this.payrollMonth).padStart(2, '0')}`;
  }

  private buildPayrollBreakdownRow(employee: Employee): PayrollBreakdownRow {
    employee = employeeForPayrollPeriod(employee, this.payrollPaymentMonthKey());
    const closed = this.payrollPaymentMonthKey() < payrollCalendarPeriod().key;
    const base = this.numberFrom(employee.paymentAmount);
    const bankFee = this.numberFrom(employee.paymentBankFee);
    const experience = this.numberFrom(employee.paymentIncreaseYears);
    const configured = this.employeePaymentConfiguredForSelectedMonth(employee);
    const attendanceOnly = this.employeeUsesAttendanceOnlyPayroll(employee);

    const attendanceDeductions = configured
      ? {
          absent: this.numberFrom(employee.paymentAbsent),
          nothing: this.numberFrom(employee.paymentNothing),
          late: this.numberFrom(employee.paymentLate),
        }
      : this.computeAttendanceDeductionsForPayroll(employee);

    const manualAddition = configured
      ? Math.max(this.numberFrom(employee.paymentManualAddition), 0)
      : 0;
    const manualWithdrawal = configured
      ? Math.max(this.numberFrom(employee.paymentManualWithdrawal), 0)
      : 0;
    const computedObjectiveAdjustments = attendanceOnly
      ? { deductions: [], bonuses: [] }
      : this.computePayrollWeeklyObjectiveAdjustments(employee);
    const objectiveDeductions = attendanceOnly
      ? []
      : configured && closed
      ? employee.paymentObjectiveWeekDeductions || []
      : configured
      ? this.filterPayrollObjectiveDeductionsForSelectedMonth(
          employee,
          employee.paymentObjectiveWeekDeductions || []
        )
      : computedObjectiveAdjustments.deductions;
    const objectiveBonuses = attendanceOnly
      ? []
      : configured && closed
      ? employee.paymentObjectiveWeekBonuses || []
      : configured &&
        (employee.paidPaymentThisMonth ||
          employee.paymentObjectiveWeekBonusesManuallyAdjusted === true)
      ? this.filterPayrollObjectiveBonusesForSelectedMonth(
          employee,
          employee.paymentObjectiveWeekBonuses || []
        )
      : computedObjectiveAdjustments.bonuses;
    const objective = attendanceOnly
      ? 0
      : objectiveDeductions.reduce(
          (sum, item) => sum + this.numberFrom(item.amount),
          0
        );
    const objectiveBonus = attendanceOnly
      ? 0
      : objectiveBonuses.reduce(
          (sum, item) => sum + this.numberFrom(item.amount),
          0
        );
    const additionsTotal =
      bankFee + experience + manualAddition + objectiveBonus;
    const deductionsTotal =
      attendanceDeductions.absent +
      attendanceDeductions.nothing +
      attendanceDeductions.late +
      objective +
      manualWithdrawal;
    const net = computeMonthlyPayrollPayment({
      base,
      bankFee,
      experience,
      manualAddition,
      objectiveBonus,
      absent: attendanceDeductions.absent,
      nothing: attendanceDeductions.nothing,
      late: attendanceDeductions.late,
      objectiveDeduction: objective,
      manualWithdrawal,
    });
    const salaryDue = net;
    const bonusPerformance = this.numberFrom(employee.bonusAmount);
    const bonusTeam = this.numberFrom(employee.bestTeamBonusAmount);
    const bonusEmployee = this.numberFrom(employee.bestEmployeeBonusAmount);
    const bonusManager = this.numberFrom(employee.bestManagerBonusAmount);
    const computedBonusTotal =
      bonusPerformance + bonusTeam + bonusEmployee + bonusManager;
    const bonusTotal = computedBonusTotal;
    const salaryRemaining = employee.paidPaymentThisMonth ? 0 : salaryDue;
    const bonusRemaining = employee.paidBonusThisMonth ? 0 : bonusTotal;
    const totalDue = salaryDue + bonusTotal;
    const paidTotal =
      (employee.paidPaymentThisMonth ? salaryDue : 0) +
      (employee.paidBonusThisMonth ? bonusTotal : 0);
    const remainingTotal = salaryRemaining + bonusRemaining;
    const deductionDetails = this.buildPayrollDeductionDetails({
      employee,
      absent: attendanceDeductions.absent,
      nothing: attendanceDeductions.nothing,
      late: attendanceDeductions.late,
      objectiveDeductions,
      objective,
      manualWithdrawal,
    });

    return {
      employee,
      name: `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim(),
      role: employee.role || 'Employé',
      tenureLabel: this.formatPayrollTenure(employee.dateJoined),
      locationLabel: this.getPayrollLocationLabel(employee),
      managerLabel: this.getPayrollManagerLabel(employee),
      bankLabel: this.payrollBankLabel(employee),
      bankKey: this.payrollBankKey(employee),
      base,
      bankFee,
      experience,
      manualAddition,
      objectiveBonus,
      additionsTotal,
      absent: attendanceDeductions.absent,
      nothing: attendanceDeductions.nothing,
      late: attendanceDeductions.late,
      objective,
      manualWithdrawal,
      deductionsTotal,
      net,
      salaryDue,
      salaryRemaining,
      bonusPerformance,
      bonusTeam,
      bonusEmployee,
      bonusManager,
      bonusTotal,
      bonusRemaining,
      totalDue,
      paidTotal,
      remainingTotal,
      reasons: this.buildPayrollReasonLabels({
        employee,
        absent: attendanceDeductions.absent,
        nothing: attendanceDeductions.nothing,
        late: attendanceDeductions.late,
        objective,
        manualWithdrawal,
        attendanceOnly,
      }),
      configured,
      attendanceOnly,
      objectiveDeductions,
      objectiveBonuses,
      deductionDetails,
    };
  }

  private formatPayrollTenure(rawDate?: string | null): string {
    const parsed = this.parsePayrollDate(rawDate);
    if (!parsed) return '';

    const today = new Date();
    let totalMonths =
      (today.getFullYear() - parsed.getFullYear()) * 12 +
      (today.getMonth() - parsed.getMonth());

    if (today.getDate() < parsed.getDate()) {
      totalMonths -= 1;
    }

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

  private parsePayrollDate(rawDate?: string | null): Date | null {
    if (!rawDate) return null;

    const dateParts = rawDate.split(/[-/]/);
    let normalized = rawDate.trim();

    if (dateParts.length === 3 && dateParts[0].length !== 4) {
      const [month, day, year] = dateParts;
      normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }

    const parsed = new Date(normalized);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private getPayrollLocationLabel(employee: Employee): string {
    const owner = employee.tempUser;
    const label =
      employee.tempLocationHolder ||
      [owner?.firstName, owner?.lastName].filter(Boolean).join(' ').trim();

    return label || 'Site non défini';
  }

  private getPayrollManagerLabel(employee: Employee): string {
    const manager = this.getTeamManager(employee.tempUser || this.auth.currentUser);
    const name = [manager?.firstName, manager?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();

    return name || 'Manager non trouvé';
  }

  private buildPayrollDeductionDetails(input: {
    employee: Employee;
    absent: number;
    nothing: number;
    late: number;
    objectiveDeductions: WeeklyObjectiveDeduction[];
    objective: number;
    manualWithdrawal: number;
  }): PayrollDeductionDetail[] {
    const details: PayrollDeductionDetail[] = [];
    const attendanceDetails = this.computeAttendanceDeductionDetailsForPayroll(
      input.employee
    );
    const pushWithinTotal = (
      kind: PayrollDeductionDetail['kind'],
      targetTotal: number
    ) => {
      let remaining = this.numberFrom(targetTotal);
      for (const detail of attendanceDetails.filter((item) => item.kind === kind)) {
        if (remaining <= 0) break;
        const amount = Math.min(detail.amount, remaining);
        details.push({ ...detail, amount });
        remaining -= amount;
      }
      if (remaining > 0) {
        details.push({
          kind,
          label:
            kind === 'absent'
              ? 'Absent manuel'
              : kind === 'nothing'
              ? 'Néant manuel'
              : 'Retard manuel',
          amount: remaining,
        });
      }
    };

    pushWithinTotal('absent', input.absent);
    pushWithinTotal('nothing', input.nothing);
    pushWithinTotal('late', input.late);

    if (input.objective > 0) {
      let remainingObjective = this.numberFrom(input.objective);
      for (const item of input.objectiveDeductions) {
        if (remainingObjective <= 0) break;
        const amount = Math.min(this.numberFrom(item.amount), remainingObjective);
        details.push({
          kind: 'objective',
          label: this.formatPayrollObjectiveLabel(item),
          amount,
          start: item.start,
          end: item.end,
        });
        remainingObjective -= amount;
      }
      if (remainingObjective > 0) {
        details.push({
          kind: 'objective',
          label: 'Objectif semaine manuel',
          amount: remainingObjective,
        });
      }
    }

    if (input.manualWithdrawal > 0) {
      const reason = (input.employee.paymentManualWithdrawalReason || '').trim();
      details.push({
        kind: 'manualWithdrawal',
        label: reason ? `Retrait manuel: ${reason}` : 'Retrait manuel',
        amount: input.manualWithdrawal,
      });
    }

    return details;
  }

  private buildPayrollReasonLabels(input: {
    employee: Employee;
    absent: number;
    nothing: number;
    late: number;
    objective: number;
    manualWithdrawal: number;
    attendanceOnly: boolean;
  }): string[] {
    const reasons: string[] = [];
    if (input.absent > 0) reasons.push(`Absent -${input.absent}$`);
    if (input.nothing > 0) reasons.push(`Néant -${input.nothing}$`);
    if (input.late > 0) reasons.push(`Retard -${input.late}$`);
    if (input.objective > 0) reasons.push(`Semaines -${input.objective}$`);
    if (input.manualWithdrawal > 0) {
      const reason = (input.employee.paymentManualWithdrawalReason || '').trim();
      reasons.push(
        reason
          ? `Retrait -${input.manualWithdrawal}$ (${reason})`
          : `Retrait -${input.manualWithdrawal}$`
      );
    }
    if (input.attendanceOnly && input.objective <= 0) {
      reasons.push('Règles: présence seulement');
    }
    return reasons;
  }

  private computeAttendanceDeductionsForPayroll(employee: Employee): {
    absent: number;
    nothing: number;
    late: number;
  } {
    return computeMonthlyPayrollAttendanceDeductions(
      employee.attendance,
      Number(this.payrollMonth),
      Number(this.payrollYear)
    );
  }

  private computeAttendanceDeductionDetailsForPayroll(
    employee: Employee
  ): PayrollDeductionDetail[] {
    const attendance = employee.attendance || {};
    const byDate = new Map<string, string>();
    Object.entries(attendance).forEach(([key, value]) => {
      const label = this.normalizeAttendanceLabel(key);
      if (label) byDate.set(label, String(value));
    });

    return Array.from(byDate.entries())
      .map(([label, value]) => ({ label, value, parts: this.attendanceLabelDateParts(label) }))
      .filter(
        (item) =>
          !!item.parts &&
          item.parts.month === Number(this.payrollMonth) &&
          item.parts.year === Number(this.payrollYear)
      )
      .sort((a, b) => (a.parts?.day || 0) - (b.parts?.day || 0))
      .flatMap((item): PayrollDeductionDetail[] => {
        const display = this.presenceDayDisplay(item.label);
        if (item.value === 'A') {
          return [{ kind: 'absent', label: `Absent - ${display}`, amount: 3 }];
        }
        if (item.value === 'N') {
          return [{ kind: 'nothing', label: `Néant - ${display}`, amount: 3 }];
        }
        if (item.value === 'L') {
          return [{ kind: 'late', label: `Retard - ${display}`, amount: 1 }];
        }
        return [];
      });
  }

  private computePayrollWeeklyObjectiveAdjustments(
    employee: Employee
  ): {
    deductions: WeeklyObjectiveDeduction[];
    bonuses: WeeklyObjectiveBonus[];
  } {
    const owner = employee.tempUser || this.auth.currentUser;
    if (!owner) return { deductions: [], bonuses: [] };

    return computeMonthlyPayrollObjectiveAdjustments({
      month: Number(this.payrollMonth),
      year: Number(this.payrollYear),
      dailyReimbursement: owner.dailyReimbursement,
      attendanceOnly: this.employeeUsesAttendanceOnlyPayroll(employee),
      resolveVisibleTargetFc: (dateKey) =>
        this.resolvePayrollWeeklyTargetFc(owner, dateKey),
      resolveDeductionTargetFc: (dateKey) =>
        this.resolvePayrollWeeklyDeductionTargetFc(owner, dateKey),
      computeDeductionUsd: (totalFc, targetFc) =>
        this.compute.computeWeeklyObjectiveDeductionUsd(totalFc, targetFc),
      computeBonusUsd: (totalFc, targetFc) =>
        this.compute.computeWeeklyObjectiveBonusUsd(totalFc, targetFc),
    });
  }

  private filterPayrollObjectiveDeductionsForSelectedMonth(
    employee: Employee,
    deductions: WeeklyObjectiveDeduction[]
  ): WeeklyObjectiveDeduction[] {
    const month = Number(this.payrollMonth);
    const year = Number(this.payrollYear);
    const owner = employee.tempUser || this.auth.currentUser;
    return (deductions || [])
      .map((item) => this.normalizePayrollObjectiveDeduction(item, owner))
      .filter((item) => {
        const end = this.parseIsoDate(item.end);
        return end.getMonth() + 1 === month && end.getFullYear() === year;
      });
  }

  private filterPayrollObjectiveBonusesForSelectedMonth(
    employee: Employee,
    bonuses: WeeklyObjectiveBonus[]
  ): WeeklyObjectiveBonus[] {
    const month = Number(this.payrollMonth);
    const year = Number(this.payrollYear);
    const owner = employee.tempUser || this.auth.currentUser;
    return (bonuses || [])
      .map((item) => this.normalizePayrollObjectiveBonus(item, owner))
      .filter((item) => {
        const end = this.parseIsoDate(item.end);
        if (end.getMonth() + 1 !== month || end.getFullYear() !== year) {
          return false;
        }
        if (employee.paymentObjectiveWeekBonusesManuallyAdjusted === true) {
          return true;
        }
        return (
          Number(item.weeklyTotalFc) >= Number(item.weeklyTargetFc) &&
          Number(item.weeklyTargetFc) > 0
        );
      });
  }

  private normalizePayrollObjectiveDeduction(
    deduction: WeeklyObjectiveDeduction,
    owner?: User
  ): WeeklyObjectiveDeduction {
    const start = deduction?.start || '';
    const startDate = this.parseIsoDate(start);
    const dateKey = startDate.getTime() === 0 ? '' : this.formatDateKey(startDate);
    const computedWeeklyTotalFc =
      owner && dateKey ? this.computeWeeklyPaymentTotalForPayroll(owner, dateKey) : 0;
    const computedWeeklyTargetFc =
      owner && dateKey ? this.resolvePayrollWeeklyTargetFc(owner, dateKey) : 0;
    const computedWeeklyDeductionTargetFc =
      owner && dateKey
        ? this.resolvePayrollWeeklyDeductionTargetFc(owner, dateKey)
        : 0;
    const weeklyTotalFc = Number.isFinite(Number(deduction?.weeklyTotalFc))
      ? Number(deduction?.weeklyTotalFc)
      : computedWeeklyTotalFc;
    const weeklyTargetFc =
      Number.isFinite(Number(deduction?.weeklyTargetFc)) &&
      Number(deduction?.weeklyTargetFc) > 0
        ? Number(deduction?.weeklyTargetFc)
        : computedWeeklyTargetFc;
    const weeklyDeductionTargetFc =
      Number.isFinite(Number(deduction?.weeklyDeductionTargetFc)) &&
      Number(deduction?.weeklyDeductionTargetFc) > 0
        ? Number(deduction?.weeklyDeductionTargetFc)
        : Number.isFinite(Number(deduction?.weeklyTargetFc)) &&
          Number(deduction?.weeklyTargetFc) > 0
        ? Number(deduction?.weeklyTargetFc)
        : computedWeeklyDeductionTargetFc;

    return {
      start,
      end: deduction?.end || deduction?.start || '',
      amount: this.numberFrom(deduction?.amount),
      weeklyTotalFc,
      weeklyTargetFc,
      weeklyDeductionTargetFc,
    };
  }

  private normalizePayrollObjectiveBonus(
    bonus: WeeklyObjectiveBonus,
    owner?: User
  ): WeeklyObjectiveBonus {
    const normalized = this.normalizePayrollObjectiveDeduction(bonus, owner);
    if (!owner || !normalized.start) return normalized;
    const start = this.parseIsoDate(normalized.start);
    if (start.getTime() === 0) return normalized;
    return {
      ...normalized,
      weeklyTargetFc: this.resolvePayrollWeeklyTargetFc(
        owner,
        this.formatDateKey(start)
      ),
    };
  }

  formatPayrollObjectiveLabel(deduction: WeeklyObjectiveDeduction): string {
    const start = this.parseIsoDate(deduction.start);
    const end = this.parseIsoDate(deduction.end);
    if (start.getTime() === 0 || end.getTime() === 0) {
      return 'Objectif semaine';
    }
    return `Semaine ${this.formatWeekDate(start)} - ${this.formatWeekDate(end)}`;
  }

  private computeWeeklyPaymentTotalForPayroll(owner: User, dateKey: string): number {
    const { start, end } = this.getWeekBounds(dateKey);
    const payments = owner.dailyReimbursement || {};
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

  private resolvePayrollWeeklyTargetFc(_owner: User, dateKey: string): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyPaymentTargetForDate(
      this.formatDateKey(start)
    );
  }

  private resolvePayrollWeeklyDeductionTargetFc(
    owner: User,
    dateKey: string
  ): number {
    const { start } = this.getWeekBounds(dateKey);
    return this.auth.resolveWeeklyDeductionTargetForDate(
      this.formatDateKey(start),
      owner
    );
  }

  private employeePaymentConfiguredForSelectedMonth(employee: Employee): boolean {
    return (
      (employee.paymentConfiguredMonthKey || '') ===
      `${this.payrollYear}-${String(this.payrollMonth).padStart(2, '0')}`
    );
  }

  private employeeUsesAttendanceOnlyPayroll(employee: Employee): boolean {
    return usesAttendanceOnlyPayroll(employee.role);
  }

  private attendanceLabelDateParts(
    label: string
  ): { month: number; day: number; year: number } | null {
    const [month, day, year] = label.split('-').map(Number);
    if (!month || !day || !year) return null;
    return { month, day, year };
  }

  private parseIsoDate(value: string): Date {
    const [year, month, day] = (value || '').split('-').map(Number);
    if (!year || !month || !day) return new Date(0);
    return new Date(year, month - 1, day);
  }

  private formatIsoDate(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private numberFrom(value: unknown): number {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
  }

  async copyMonthlyPaymentsRanking(): Promise<void> {
    if (
      !this.auth.isAdmin ||
      this.isCopyingMonthlyRanking ||
      !this.paidEmployeesMonth.length
    ) {
      return;
    }

    this.isCopyingMonthlyRanking = true;
    this.copyMonthlyRankingMessage = null;

    try {
      const monthName = this.time.monthFrenchNames[this.givenMonth - 1] ?? '';
      const lines: string[] = [
        `Classement Individiuel ${monthName} ${this.givenYear}`,
        '=============================================',
        '',
      ];

      this.paidEmployeesMonth.forEach((employee, index) => {
        lines.push(`${index + 1}. ${this.formatRankingEmployeeName(employee)}`);
      });

      await this.copyToClipboard(lines.join('\n'));
      this.copyMonthlyRankingMessage = 'Classement copié';
    } catch (error) {
      console.error('Failed to copy monthly payment ranking', error);
      this.copyMonthlyRankingMessage = 'Impossible de copier le classement.';
    } finally {
      this.isCopyingMonthlyRanking = false;
      if (this.copyMonthlyRankingMessage) {
        setTimeout(() => (this.copyMonthlyRankingMessage = null), 2200);
      }
    }
  }

  private formatRankingEmployeeName(employee?: Employee | null): string {
    if (!employee) return '';
    const parts = [employee.firstName, employee.lastName]
      .map((value) => (value || '').trim())
      .filter(Boolean);
    return parts.join(' ') || employee.middleName || 'Employé';
  }

  private buildClientTrophyRows(clients: Client[]): ClientTrophyRow[] {
    const unique = new Map<string, Client>();
    clients.forEach((client) => {
      const key = this.clientUniqueKey(client);
      if (!unique.has(key)) unique.set(key, client);
    });

    const rows = Array.from(unique.values())
      .map((client) => {
        const latestAward = this.latestClientTrophyAward(client);
        const stars = this.getStarsCount(client);
        return {
          client,
          name: this.formatClientName(client),
          initials: this.clientInitials(client),
          photoUrl: this.clientPhotoUrl(client),
          locationName: client.locationName || '',
          phoneNumber: this.formatClientPhone(client.phoneNumber),
          stars,
          trophyCount: Object.keys(client.trophyAwards || {}).length,
          latestAwardLabel: latestAward
            ? this.formatClientTrophyAwardDate(latestAward)
            : '',
          latestAwardAmount: latestAward?.amountUsd || '',
          creditScore: client.creditScore || '',
          debtLeft: this.safeNumber(client.debtLeft),
          loanAmount: this.safeNumber(client.loanAmount),
          colorClass: this.clientTrophyColorClass(stars),
          layoutStyle: {},
        };
      })
      .filter((row) => row.stars > 0)
      .sort(
        (a, b) =>
          b.stars - a.stars ||
          b.trophyCount - a.trophyCount ||
          a.name.localeCompare(b.name)
      );

    const rects = this.buildTrophyTreemapRects(
      rows.map((row) => Math.max(row.stars, 1))
    );
    return rows.map((row, index) => ({
      ...row,
      layoutStyle: this.trophyRectStyle(rects[index]),
    }));
  }

  private clientTrophyColorClass(stars: number): string {
    if (stars >= 5) return 'client-trophy-tile--legend';
    if (stars === 4) return 'client-trophy-tile--elite';
    if (stars === 3) return 'client-trophy-tile--strong';
    if (stars === 2) return 'client-trophy-tile--special';
    return 'client-trophy-tile--one';
  }

  private clientPhotoUrl(client?: Client | null): string {
    const picture = client?.profilePicture as
      | { downloadURL?: string }
      | string
      | undefined;
    if (!picture) return '';
    return typeof picture === 'string' ? picture : picture.downloadURL || '';
  }

  getStarsCount(client: Client | null | undefined): number {
    if (!client || client.stars === undefined || client.stars === null) return 0;
    const count = Number(client.stars);
    return Number.isFinite(count) && count > 0 ? count : 0;
  }

  private clientUniqueKey(client: Client): string {
    return (
      client.uid ||
      client.trackingId ||
      [
        client.locationOwnerId || '',
        client.firstName || '',
        client.lastName || '',
        client.phoneNumber || '',
      ].join('|')
    );
  }

  formatClientName(client?: Client | null): string {
    if (!client) return '';
    const parts = [client.firstName, client.lastName, client.middleName]
      .map((value) => (value || '').trim())
      .filter(Boolean);
    return parts.join(' ') || client.name || 'Client';
  }

  clientInitials(client?: Client | null): string {
    const first = (client?.firstName || client?.name || '').trim();
    const last = (client?.lastName || '').trim();
    const a = first ? first[0] : '';
    const b = last ? last[0] : '';
    return (a + b || 'C').toUpperCase();
  }

  formatClientPhone(raw?: string | null): string {
    if (!raw) return '—';
    const digits = `${raw}`.replace(/\D/g, '');
    if (digits.length === 10) {
      return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    return raw;
  }

  private latestClientTrophyAward(client: Client): any | null {
    const awards = Object.values(client.trophyAwards || {});
    if (!awards.length) return null;
    return awards.sort(
      (a: any, b: any) =>
        this.clientTrophyAwardSortValue(b) - this.clientTrophyAwardSortValue(a)
    )[0];
  }

  private clientTrophyAwardSortValue(award: any): number {
    const raw = award?.awardedOn || award?.createdAt || '';
    const parsed = raw ? new Date(raw) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed.getTime() : 0;
  }

  private formatClientTrophyAwardDate(award: any): string {
    const raw = award?.awardedOn || award?.createdAt || '';
    if (!raw) return '';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return raw;
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  private safeNumber(value?: string | number | null): number {
    const numeric = Number(value || 0);
    return Number.isFinite(numeric) ? numeric : 0;
  }

  private async copyToClipboard(text: string): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    if (typeof document === 'undefined') {
      throw new Error('Clipboard API not available');
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  }

  formatIdeaDate(idea: IdeaSubmission): string {
    if (idea?.createdAtISO) {
      const date = new Date(idea.createdAtISO);
      if (!isNaN(date.getTime())) {
        return date.toLocaleString('fr-FR', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      }
    }
    return idea?.createdAt ?? '';
  }

  displayIdeaText(idea: IdeaSubmission): string {
    return idea?.ideaText?.trim() ?? '';
  }

  canViewIdeaDetails(): boolean {
    return this.auth.isAdmin;
  }

  async deleteIdea(idea: IdeaSubmission): Promise<void> {
    if (!this.auth.isAdmin || !idea?.id) {
      return;
    }
    if (!confirm('Supprimer définitivement cette idée ?')) {
      return;
    }
    this.ideaDeletionBusyId = idea.id;
    try {
      await this.auth.deleteIdeaSubmission(idea.id);
    } catch (error) {
      console.error("Erreur lors de la suppression de l'idée :", error);
      alert("Impossible de supprimer cette idée pour l'instant.");
    } finally {
      this.ideaDeletionBusyId = null;
    }
  }

  allLocations: any[] = [];
  constructor(
    private router: Router,
    public auth: AuthService,
    public time: TimeService,
    private performance: PerformanceService,
    private compute: ComputationService,
    private data: DataService,
    private afs: AngularFirestore,
    private fns: AngularFireFunctions,
    private storage: AngularFireStorage,
    private moneyPolicy: MoneyAvailabilityPolicyService,
    private performanceMetricSettings: PerformanceMetricSettingsService
  ) {}
  isFetchingClients = false;
  currentEmployees: any = [];
  currentClients: Client[] = [];
  total: string = '0';
  totalHouse: string = '0';
  allUsers: User[] = [];
  ngOnInit(): void {
    this.observePayrollTargetSettings();
    this.habitualDayTimer = setInterval(() => {
      const day = pointBusinessDay();
      if (day === this.habitualLastDay) return;
      this.habitualLastDay = day;
      this.refreshLogicalPerformanceMetrics();
      if (this.isAmountPerformanceMode) void this.loadAmountPerformancePreview();
    }, 60000);
    this.resetAmountPerformancePreview();
    this.performanceMetricSettingsSub =
      this.performanceMetricSettings.viewState$.subscribe(({ publishedMode, previewMode }) => {
        this.applyPublishedEmployeePerformanceMode(publishedMode, previewMode);
      });
    if (this.auth.isInvestigator) {
      this.rankingMode = 'performance';
    }
    this.updateWeekPickerLabels();
    this.listenToMoneyAvailabilityPolicies();
    this.rankingUsersSub = this.auth.getAllUsersInfo().subscribe((data) => {
      this.allUsers = data;
      this.initializeMoneyPolicyLocationSelection();
      this.initializeBudgetTeamSelection();
      this.initializeTransportReceiptTeamSelection();
      this.loadTransportReceiptsForTeams();
      this.logDebug('Locations fetched', {
        count: this.allUsers?.length ?? 0,
        ids: this.allUsers?.map((u) => u.uid) ?? [],
      });
      if (!this.allUsers?.length) {
        this.logDebug(
          'No locations returned from Firestore; the ranking page will stay empty until data arrives.'
        );
      }
      // this is really weird. maybe some apsect of angular. but it works for now
      if (this.allUsers.length > 0) {
        this.getAllEmployees();
      } else {
        this.logDebug(
          'Still waiting for at least one location before fetching employees.'
        );
      }
    });
    this.logDebug('Initializing idea listener');
    this.listenToIdeaBox();
  }

  ngOnDestroy(): void {
    this.stopLiveAmountPerformance();
    this.closeRankingDetails();
    this.presenceAnalyticsDestroyed = true;
    if (this.habitualDayTimer) clearInterval(this.habitualDayTimer);
    this.rankingUsersSub?.unsubscribe();
    this.payrollTargetSettingsSub?.unsubscribe();
    this.rankingEmployeeSubs.forEach((sub) => sub.unsubscribe());
    this.rankingEmployeeSubs = [];
    this.rankingAggregationVersion += 1;
    this.ideaSub?.unsubscribe();
    this.transportReceiptSubs.forEach((sub) => sub.unsubscribe());
    this.transportReceiptSubs = [];
    this.employeeCreditTransportSubs.forEach((sub) => sub.unsubscribe());
    this.employeeCreditTransportSubs = [];
    this.employeeCopySubs.forEach((sub) => sub.unsubscribe());
    this.employeeCopySubs = [];
    this.employeeMergeSubs.forEach((sub) => sub.unsubscribe());
    this.employeeMergeSubs = [];
    this.moneyPolicySubs.forEach((sub) => sub.unsubscribe());
    this.moneyPolicySubs = [];
    this.performanceMetricSettingsSub?.unsubscribe();
  }

  private observePayrollTargetSettings(): void {
    this.payrollTargetSettingsSub?.unsubscribe();
    // Employees can arrive before management's dated thresholds. Rebuild only
    // payroll when either threshold arrives/changes; never keep startup totals.
    this.payrollTargetSettingsSub = merge(
      this.auth.weeklyPaymentTarget$,
      this.auth.weeklyDeductionTarget$
    ).subscribe(() => this.recomputePayrollRowsForAdmin());
  }

  private listenToMoneyAvailabilityPolicies(): void {
    this.moneyPolicySubs.push(
      this.moneyPolicy.globalPolicy$.subscribe((policy) => {
        this.globalMoneyPolicy = {
          ...policy,
          rules: cloneMoneyAvailabilityRules(policy.rules),
        };
        if (!this.moneyPolicySaving) {
          this.globalMoneyPolicyDraft = cloneMoneyAvailabilityRules(
            policy.rules
          );
        }
        if (!this.selectedMoneyPolicyOverride) {
          this.locationMoneyPolicyDraft = cloneMoneyAvailabilityRules(
            policy.rules
          );
        }
      })
    );
    this.moneyPolicySubs.push(
      this.moneyPolicy.locationOverrides$.subscribe((overrides) => {
        this.moneyPolicyOverrides = overrides;
        this.loadSelectedLocationPolicyDraft();
      })
    );
  }

  get activeMoneyPolicyOverrides(): MoneyAvailabilityLocationOverride[] {
    const currentLocationIds = new Set(
      (this.allUsers || []).map((user) => user.uid).filter(Boolean)
    );
    return this.moneyPolicyOverrides.filter(
      (override) =>
        override.enabled &&
        override.isValid !== false &&
        (currentLocationIds.size === 0 ||
          currentLocationIds.has(override.locationId))
    );
  }

  get selectedMoneyPolicyLocation(): User | undefined {
    return (this.allUsers || []).find(
      (user) => user.uid === this.selectedMoneyPolicyLocationId
    );
  }

  get selectedMoneyPolicyOverride():
    | MoneyAvailabilityLocationOverride
    | undefined {
    return this.moneyPolicyOverrides.find(
      (override) =>
        override.locationId === this.selectedMoneyPolicyLocationId
    );
  }

  get selectedMoneyPolicyUsesOverride(): boolean {
    return (
      this.selectedMoneyPolicyOverride?.enabled === true &&
      this.selectedMoneyPolicyOverride?.isValid !== false
    );
  }

  get moneyPolicyAffectedLocationCount(): number {
    return Math.max(
      0,
      (this.allUsers?.length || 0) - this.activeMoneyPolicyOverrides.length
    );
  }

  get globalMoneyPolicyErrors(): string[] {
    return validateMoneyAvailabilityRules(this.globalMoneyPolicyDraft);
  }

  get locationMoneyPolicyErrors(): string[] {
    return validateMoneyAvailabilityRules(this.locationMoneyPolicyDraft);
  }

  get globalMoneyPolicyPreviewLabel(): string {
    const availability = getMoneyAvailability(
      Number(this.moneyPolicyPreviewScore),
      new Date(),
      {
        ...this.globalMoneyPolicy,
        rules:
          this.globalMoneyPolicyErrors.length === 0
            ? this.globalMoneyPolicyDraft
            : this.globalMoneyPolicy.rules,
      }
    );
    return `${formatOpenDaysLabel(
      availability.openDays
    )} · ${formatMoneyAvailabilityDate(availability.earliestDate)}`;
  }

  get locationMoneyPolicyPreviewLabel(): string {
    const rules =
      this.locationMoneyPolicyErrors.length === 0
        ? this.locationMoneyPolicyDraft
        : this.globalMoneyPolicy.rules;
    const availability = getMoneyAvailability(
      Number(this.moneyPolicyPreviewScore),
      new Date(),
      {
        version:
          this.selectedMoneyPolicyOverride?.version ||
          this.globalMoneyPolicy.version,
        rules,
      }
    );
    return `${formatOpenDaysLabel(
      availability.openDays
    )} · ${formatMoneyAvailabilityDate(availability.earliestDate)}`;
  }

  moneyPolicyRangeLabel(rule: MoneyAvailabilityRule): string {
    return formatMoneyAvailabilityRuleRange(rule);
  }

  setMoneyPolicyView(view: 'global' | 'location'): void {
    this.moneyPolicyView = view;
    this.moneyPolicyMessage = '';
    if (view === 'location') {
      this.initializeMoneyPolicyLocationSelection();
      this.loadSelectedLocationPolicyDraft();
    }
  }

  onMoneyPolicyLocationChange(): void {
    this.moneyPolicyMessage = '';
    this.loadSelectedLocationPolicyDraft();
  }

  copyGlobalMoneyPolicyToLocationDraft(): void {
    this.locationMoneyPolicyDraft = cloneMoneyAvailabilityRules(
      this.globalMoneyPolicy.rules
    );
    this.moneyPolicyMessage = '';
  }

  onMoneyPolicyMaxScoreChange(
    rules: MoneyAvailabilityRule[],
    index: number
  ): void {
    const current = rules[index];
    const next = rules[index + 1];
    if (!current || !next || current.maxScore === null) return;
    const maxScore = Number(current.maxScore);
    if (Number.isInteger(maxScore)) {
      current.maxScore = maxScore;
      next.minScore = maxScore + 1;
    }
  }

  addMoneyPolicyRule(rules: MoneyAvailabilityRule[]): void {
    const lastIndex = rules.length - 1;
    const last = rules[lastIndex];
    if (!last || last.minScore === null) return;
    const splitEnd = last.minScore + 9;
    rules.splice(lastIndex, 0, {
      id: `custom-${Date.now()}`,
      minScore: last.minScore,
      maxScore: splitEnd,
      openDays: last.openDays,
    });
    last.minScore = splitEnd + 1;
    this.moneyPolicyMessage = '';
  }

  removeMoneyPolicyRule(
    rules: MoneyAvailabilityRule[],
    index: number
  ): void {
    if (rules.length <= 2 || index < 0 || index >= rules.length) return;
    const removed = rules[index];
    if (index === 0) {
      rules[index + 1].minScore = null;
    } else {
      rules[index - 1].maxScore = removed.maxScore;
    }
    rules.splice(index, 1);
    this.moneyPolicyMessage = '';
  }

  async saveGlobalMoneyPolicy(applyToAllLocations: boolean): Promise<void> {
    if (!this.auth.isAdmninistrator || this.moneyPolicySaving) return;
    if (this.globalMoneyPolicyErrors.length > 0) {
      this.moneyPolicyMessage = this.globalMoneyPolicyErrors.join(' ');
      return;
    }

    if (
      applyToAllLocations &&
      this.activeMoneyPolicyOverrides.length > 0 &&
      !confirm(
        `Appliquer ces règles aux ${this.allUsers.length} localisations et désactiver ${this.activeMoneyPolicyOverrides.length} dérogation(s) ? Les anciennes règles resteront dans l'historique.`
      )
    ) {
      return;
    }

    this.moneyPolicySaving = true;
    this.moneyPolicyMessage = '';
    try {
      await this.ensurePersistedAdminWriteAccess();
      const result = await this.moneyPolicy.saveGlobalRules(
        this.globalMoneyPolicyDraft,
        this.moneyPolicyActor(),
        applyToAllLocations
      );
      this.moneyPolicyMessage = applyToAllLocations
        ? `Règles appliquées à toutes les localisations. ${result.disabledLocationIds.length} dérogation(s) désactivée(s).`
        : `Règle générale enregistrée. ${this.activeMoneyPolicyOverrides.length} dérogation(s) conservée(s).`;
    } catch (error: any) {
      this.moneyPolicyMessage =
        error?.message || "Impossible d'enregistrer les règles.";
    } finally {
      this.moneyPolicySaving = false;
    }
  }

  async saveSelectedLocationMoneyPolicy(): Promise<void> {
    if (
      !this.auth.isAdmninistrator ||
      this.moneyPolicySaving ||
      !this.selectedMoneyPolicyLocationId
    ) {
      return;
    }
    if (this.locationMoneyPolicyErrors.length > 0) {
      this.moneyPolicyMessage = this.locationMoneyPolicyErrors.join(' ');
      return;
    }

    this.moneyPolicySaving = true;
    this.moneyPolicyMessage = '';
    try {
      await this.ensurePersistedAdminWriteAccess();
      await this.moneyPolicy.saveLocationOverride(
        this.selectedMoneyPolicyLocationId,
        this.locationMoneyPolicyDraft,
        this.moneyPolicyActor()
      );
      this.moneyPolicyMessage = `Dérogation enregistrée pour ${this.getBudgetTeamLabel(
        this.selectedMoneyPolicyLocation
      )}.`;
    } catch (error: any) {
      this.moneyPolicyMessage =
        error?.message || "Impossible d'enregistrer la dérogation.";
    } finally {
      this.moneyPolicySaving = false;
    }
  }

  async disableSelectedLocationMoneyPolicy(): Promise<void> {
    if (
      !this.auth.isAdmninistrator ||
      this.moneyPolicySaving ||
      !this.selectedMoneyPolicyLocationId ||
      !this.selectedMoneyPolicyUsesOverride
    ) {
      return;
    }

    this.moneyPolicySaving = true;
    this.moneyPolicyMessage = '';
    try {
      await this.ensurePersistedAdminWriteAccess();
      await this.moneyPolicy.disableLocationOverride(
        this.selectedMoneyPolicyLocationId,
        this.moneyPolicyActor()
      );
      this.locationMoneyPolicyDraft = cloneMoneyAvailabilityRules(
        this.globalMoneyPolicy.rules
      );
      this.moneyPolicyMessage =
        'Dérogation désactivée. Cette localisation utilise maintenant la règle générale.';
    } catch (error: any) {
      this.moneyPolicyMessage =
        error?.message || 'Impossible de désactiver la dérogation.';
    } finally {
      this.moneyPolicySaving = false;
    }
  }

  private initializeMoneyPolicyLocationSelection(): void {
    if (!this.allUsers?.length) {
      this.selectedMoneyPolicyLocationId = '';
      return;
    }
    if (
      this.allUsers.some(
        (user) => user.uid === this.selectedMoneyPolicyLocationId
      )
    ) {
      return;
    }
    this.selectedMoneyPolicyLocationId =
      this.auth.currentUser?.uid || this.allUsers[0]?.uid || '';
    this.loadSelectedLocationPolicyDraft();
  }

  private loadSelectedLocationPolicyDraft(): void {
    const override = this.selectedMoneyPolicyOverride;
    this.locationMoneyPolicyDraft = cloneMoneyAvailabilityRules(
      override?.rules || this.globalMoneyPolicy.rules
    );
  }

  private moneyPolicyActor(): MoneyAvailabilityPolicyActor {
    const user = this.auth.currentUser || {};
    return {
      uid: user.uid || '',
      name:
        [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
        user.email ||
        'Administrateur',
    };
  }

  private async ensurePersistedAdminWriteAccess(): Promise<void> {
    const roles = Array.isArray(this.auth.currentUser?.roles)
      ? this.auth.currentUser.roles
      : [];
    const hasPersistedAdmin =
      this.auth.currentUser?.admin === 'true' || roles.includes('admin');
    if (hasPersistedAdmin || !this.auth.isAdmninistrator) {
      return;
    }
    await this.auth.makeAdmin();
    this.auth.currentUser = {
      ...this.auth.currentUser,
      admin: 'true',
    };
  }
  // --- Performance ring geometry ---
  size = 220; // svg canvas
  strokeWidth = 14; // arc thickness
  center = this.size / 2;
  radius = this.center - this.strokeWidth - 6; // a bit of padding
  gradId = 'gradPerf-' + Math.random().toString(36).slice(2, 8);

  get circumference(): number {
    return 2 * Math.PI * this.radius;
  }

  // clamp + parse the avg string you already compute
  get avgPerf(): number {
    if (this.isAmountPerformanceMode) {
      const amountPercent = this.amountPerformanceSummary?.percent;
      if (amountPercent !== null && amountPercent !== undefined) {
        return this.amountPerformanceSummary?.visualPercent ?? 0;
      }
      return 0;
    }
    const n = parseFloat(this.averagePerformancePercentage || '0');
    return Math.min(100, Math.max(0, isNaN(n) ? 0 : n));
  }

  get currentPerformancePercent(): number | null {
    if (this.isAmountPerformanceMode) {
      const amountPercent = this.amountPerformanceSummary?.percent;
      if (amountPercent !== null && amountPercent !== undefined) {
        return amountPercent;
      }
      return null;
    }
    const rawValue = String(this.averagePerformancePercentage ?? '').trim();
    if (!rawValue) return null;
    const value = Number(rawValue);
    return Number.isFinite(value) ? value : null;
  }

  get currentPerformanceDisplayPercent(): number | null {
    return performancePercentForDisplay(this.currentPerformancePercent);
  }

  get globalHasCollectionWithoutTarget(): boolean {
    return this.isAmountPerformanceMode && hasCollectionWithoutTarget(this.amountPerformanceSummary);
  }

  employeePerformanceDisplayPercent(employee: Employee): number | null {
    return performancePercentForDisplay(this.employeePerformancePercent(employee));
  }

  employeeHasCollectionWithoutTarget(employee: Employee): boolean {
    return this.employeeUsesAmountPerformance(employee) && hasCollectionWithoutTarget(this.employeeAmountPerformanceSummary(employee));
  }

  get isAmountPerformanceMode(): boolean {
    const effectiveMode = this.auth.isAdmin
      ? this.performanceMetricMode
      : this.publishedEmployeePerformanceMode;
    return effectiveMode === 'amount';
  }

  get showAmountPerformanceDiagnostics(): boolean {
    return this.auth.isAdmin && this.isAmountPerformanceMode;
  }

  employeeAmountPerformanceSummary(
    employee: Employee
  ): AmountPerformanceSummary | null {
    return this.amountPerformanceByEmployee[
      this.amountPerformanceEmployeeKey(employee)
    ] || null;
  }

  employeePerformancePercent(employee: Employee): number | null {
    if (this.employeeUsesAmountPerformance(employee)) {
      const amountPercent =
        this.employeeAmountPerformanceSummary(employee)?.percent;
      if (amountPercent !== null && amountPercent !== undefined) {
        return amountPercent;
      }
      return null;
    }
    const rawValue = String(employee.performancePercentageMonth ?? '').trim();
    if (!rawValue) return null;
    const value = Number(rawValue);
    return Number.isFinite(value) ? value : null;
  }

  employeePerformanceVisualPercent(employee: Employee): number {
    if (this.employeeUsesAmountPerformance(employee)) {
      const amountSummary = this.employeeAmountPerformanceSummary(employee);
      if (amountSummary?.percent !== null && amountSummary?.percent !== undefined) {
        return amountSummary.visualPercent;
      }
      return 0;
    }
    const value = this.employeePerformancePercent(employee);
    return value === null ? 0 : Math.max(0, Math.min(100, value));
  }

  employeeAmountPerformanceScopeLabel(employee: Employee): string {
    return this.usesSiteAmountPerformanceScope(employee)
      ? 'Total du site'
      : 'Individuel';
  }

  employeeUsesAmountPerformance(employee: Employee): boolean {
    return this.isAmountPerformanceMode;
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

  private applyPublishedEmployeePerformanceMode(
    mode: PerformanceMetricMode, previewMode: PerformanceMetricMode | null = null
  ): void {
    this.closeRankingDetails();
    this.publishedEmployeePerformanceMode = mode;

    this.performanceMetricMode = this.auth.isAdmin ? previewMode ?? mode : mode;
    if (this.isAmountPerformanceMode) {
      if (this.allEmployeesAll?.length) {
        void this.loadAmountPerformancePreview().then(() => this.loadPresenceAmountHistory());
      } else {
        // Employees/sites load independently. Keep the amount view in a loading
        // state until afterEmployeesAggregated() can launch the cached query.
        this.amountPerformanceLoading = true;
      }
      return;
    }

    this.amountPerformanceLoading = false;
    this.stopLiveAmountPerformance();
    this.presenceAmountError = '';
    this.sortEmployeesByPerformance();
    this.setGraphics();
  }

  async setPerformanceMetricMode(mode: PerformanceMetricMode): Promise<void> {
    if (mode === 'amount' && !this.auth.isAdmin) return;
    this.performanceMetricMode = mode;
    if (mode === 'amount') {
      await this.loadAmountPerformancePreview();
    } else {
      this.stopLiveAmountPerformance();
    }
    this.sortEmployeesByPerformance();
  }

  async retryAmountPerformancePreview(): Promise<void> {
    if (!this.auth.isAdmin || !this.isAmountPerformanceMode) return;
    this.amountPerformanceLoadedKey = '';
    await this.loadAmountPerformancePreview();
  }

  private resetAmountPerformancePreview(): void {
    this.amountPlacementHistory = null;
    this.invalidateRankingDetails();
    this.amountPerformanceRequestId += 1;
    this.amountPerformancePending = undefined;
    this.amountPerformanceSummary = null;
    this.amountPerformanceByEmployee = {};
    this.amountPerformanceLoading = false;
    this.amountPerformanceError = '';
    this.amountPerformanceLoadedKey = '';
    this.amountPerformanceLoadingKey = '';
  }

  private amountPerformanceBusinessDate(): Date {
    return amountPerformanceBusinessDate();
  }

  private stopLiveAmountPerformance(): void {
    this.amountLiveSub?.unsubscribe();
    this.amountLiveSub = undefined;
    this.amountLiveKey = '';
  }

  private watchLiveAmountPerformance(): void {
    const monthKey = `${this.givenYear}-${String(this.givenMonth).padStart(2, '0')}`;
    const key = `${this.auth.currentUser?.uid || ''}|${monthKey}`;
    if (this.amountLiveKey === key) return;
    this.stopLiveAmountPerformance();
    this.amountLiveKey = key;
    this.amountLiveSub = this.data.watchEmployeeMonthTotals(monthKey).subscribe({
      next: () => {
        this.amountLiveRevision++;
        this.amountPerformanceLoadedKey = '';
        this.presenceAmountHistory = null;
        this.presenceAmountRequestId++;
        this.presenceAmountLoadingKey = '';
        void this.loadAmountPerformancePreview().then(() => this.loadPresenceAmountHistory());
      },
      error: (error) => {
        console.error('Live amount performance unavailable:', error);
        this.amountLiveKey = '';
        this.amountPerformanceError = 'Actualisation en direct indisponible. Réessayez.';
      },
    });
  }

  get amountPerformancePeriodLabel(): string {
    return amountPerformancePeriodLabel(this.amountPerformanceSummary);
  }

  private amountPerformanceEmployeePairs(): Array<{
    ownerUid: string;
    employeeUid: string;
  }> {
    const uniquePairs = new Map<
      string,
      { ownerUid: string; employeeUid: string }
    >();
    const employees = this.allEmployeesAll?.length
      ? this.allEmployeesAll
      : this.allEmployees;

    for (const employee of employees || []) {
      const ownerUid = employee?.tempUser?.uid || '';
      const employeeUid = employee?.uid || '';
      if (!ownerUid || !employeeUid) continue;
      const key = `${ownerUid}|${employeeUid}`;
      uniquePairs.set(key, { ownerUid, employeeUid });
    }
    return Array.from(uniquePairs.values());
  }

  private amountPerformanceEmployeeKey(employee: Employee): string {
    return `${employee?.tempUser?.uid || ''}|${employee?.uid || ''}`;
  }

  private mergeLogicalAmountPerformanceRecords(
    group: Employee[],
    representative: Employee,
    recordsByEmployeeKey: ReadonlyMap<
      string,
      AmountPerformanceDayRecord[]
    >
  ): AmountPerformanceDayRecord[] {
    const recordsByDay = new Map<string, AmountPerformanceDayRecord>();
    const ordered = [
      representative,
      ...group.filter((employee) => employee !== representative),
    ];

    for (const employee of ordered) {
      const employeeKey = this.amountPerformanceEmployeeKey(employee);
      for (const record of recordsByEmployeeKey.get(employeeKey) || []) {
        if (!record?.dayKey || recordsByDay.has(record.dayKey)) continue;
        recordsByDay.set(record.dayKey, {
          ...record,
          employeeUid: representative.uid,
        });
      }
    }

    return Array.from(recordsByDay.values());
  }

  private siteAmountRecords(raw: ReadonlyMap<string, AmountPerformanceDayRecord[]>): Map<string, AmountPerformanceDayRecord[]> {
    const byOwner = new Map<string, Employee[]>();
    for (const employee of this.allEmployeesAll.length ? this.allEmployeesAll : this.allEmployees) {
      const owner = this.employeeOwnerUid(employee);
      byOwner.set(owner, [...(byOwner.get(owner) || []), employee]);
    }
    return new Map([...byOwner].map(([owner, employees]) => [owner,
      this.buildLogicalEmployeeGroups(employees).flatMap((group) =>
        this.mergeLogicalAmountPerformanceRecords(group, this.chooseLogicalEmployeeRepresentative(group) || group[0], raw)),
    ]));
  }

  private isManagerEmployee(employee: Employee): boolean {
    return String(employee?.role || '').trim().toLowerCase() === 'manager';
  }

  /**
   * Managers always represent their whole site. The same site scope is needed
   * when a non-manager is the site's only active employee: all collections are
   * attributed to that employee, so comparing them with only that employee's
   * expected records would mix a site numerator with an individual denominator.
   *
   * allEmployees is already the status-filtered active ranking list. Scope it
   * by owner so an employee who is alone at one location is not affected by
   * employees at another location.
   */
  private usesSiteAmountPerformanceScope(employee: Employee): boolean {
    if (this.isManagerEmployee(employee)) return true;

    const ownerUid = employee?.tempUser?.uid || '';
    const employeeUid = employee?.uid || '';
    if (!ownerUid || !employeeUid) return false;

    const activeAtSite = (this.allEmployees || []).filter(
      (candidate) => candidate?.tempUser?.uid === ownerUid
    );
    return (
      activeAtSite.length === 1 && activeAtSite[0]?.uid === employeeUid
    );
  }

  private amountPerformanceCacheKey(): string {
    const employeeKey = this.amountPerformanceEmployeePairs()
      .map(({ ownerUid, employeeUid }) => `${ownerUid}:${employeeUid}`)
      .sort()
      .join(',');
    // Active membership determines whether a non-manager uses individual or
    // site scope, so it must invalidate the cache even when the underlying
    // employee documents (and therefore employeeKey) have not changed.
    const activeScopeKey = (this.allEmployees || [])
      .map(
        (employee) =>
          `${employee?.tempUser?.uid || ''}:${employee?.uid || ''}`
      )
      .filter((key) => key !== ':')
      .sort()
      .join(',');
    const ownerKey = (this.allUsers || [])
      .map((user) => user.uid || '')
      .filter(Boolean)
      .sort()
      .join(',');
    return [
      ownerKey,
      employeeKey,
      activeScopeKey,
      (this.allUsers || []).map((user) => sumAmountMapThroughDate(user.dailyReimbursement, Number(this.givenMonth), Number(this.givenYear), this.amountPerformanceBusinessDate())).join(','),
      this.givenYear,
      this.givenMonth,
      pointBusinessDay(),
      this.amountLiveRevision,
    ].join('|');
  }

  private async fetchEmployeeAmountRecordsForMonth(
    ownerUid: string, employeeUid: string, month: number, year: number
  ): Promise<AmountPerformanceDayRecord[]> {
    const rows = await this.data.getEmployeeAmountRecordsForMonth(
      `${year}-${String(month).padStart(2, '0')}`, [ownerUid]
    );
    return rows.filter((row) => row.employeeUid === employeeUid);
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

    const employeePairs = this.amountPerformanceEmployeePairs();
    if (!employeePairs.length || !this.allUsers?.length) {
      this.amountPerformanceSummary = null;
      this.amountPerformanceError =
        'Aucun site ou employé disponible pour ce calcul.';
      return;
    }

    const cacheKey = this.amountPerformanceCacheKey();
    if (
      cacheKey === this.amountPerformanceLoadedKey &&
      this.amountPerformanceSummary
    ) {
      return;
    }
    if (
      this.amountPerformanceLoading &&
      this.amountPerformanceLoadingKey === cacheKey
    ) {
      return;
    }

    const requestId = ++this.amountPerformanceRequestId;
    this.amountPerformanceLoading = true;
    this.amountPerformanceLoadingKey = cacheKey;
    this.amountPerformanceError = '';

    try {
      const asOf = this.amountPerformanceBusinessDate();
      const recordsByEmployee = await Promise.all(
        employeePairs.map(({ ownerUid, employeeUid }) =>
          this.fetchEmployeeAmountRecordsForMonth(
            ownerUid,
            employeeUid,
            this.givenMonth,
            this.givenYear
          )
        )
      );
      const recordsByEmployeeKey = new Map<string, AmountPerformanceDayRecord[]>();
      employeePairs.forEach((pair, index) => {
        const pairKey = `${pair.ownerUid}|${pair.employeeUid}`;
        const employeeRecords = recordsByEmployee[index] || [];
        recordsByEmployeeKey.set(pairKey, employeeRecords);
      });

      const logicalRecordsByEmployeeKey = new Map<
        string,
        AmountPerformanceDayRecord[]
      >();
      // A manager owns every workload at their site, including a source
      // record whose employee is currently represented at a rotation site.
      const recordsByOwner = this.siteAmountRecords(recordsByEmployeeKey);
      const logicalGroups = this.buildLogicalEmployeeGroups(
        this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees
      );
      for (const group of logicalGroups) {
        const representative =
          this.chooseLogicalEmployeeRepresentative(group) || group[0];
        if (!representative) continue;
        const mergedRecords = this.mergeLogicalAmountPerformanceRecords(
          group,
          representative,
          recordsByEmployeeKey
        );
        const representativeKey =
          this.amountPerformanceEmployeeKey(representative);
        logicalRecordsByEmployeeKey.set(representativeKey, mergedRecords);
      }
      const records = Array.from(logicalRecordsByEmployeeKey.values()).flat();
      const employeeTotals = buildAmountPerformanceSummary({
        records,
        month: this.givenMonth,
        year: this.givenYear,
        asOf,
      });
      const collectedFc = (this.allUsers || []).reduce(
        (sum, user) =>
          sum +
          sumAmountMapThroughDate(
            user.dailyReimbursement,
            this.givenMonth,
            this.givenYear,
            asOf
          ),
        0
      );
      const reconciliationDifferenceFc = Math.abs(
        collectedFc - employeeTotals.collectedFc
      );

      const summary = buildAmountPerformanceSummary({
        records,
        month: this.givenMonth,
        year: this.givenYear,
        asOf,
        collectedOverrideFc: collectedFc,
        reconciliationDifferenceFc,
      });
      const usersByUid = new Map(
        (this.allUsers || [])
          .filter((user) => !!user?.uid)
          .map((user) => [user.uid as string, user] as const)
      );
      const siteSummaries = new Map<string, AmountPerformanceSummary>();
      for (const [ownerUid, ownerRecords] of recordsByOwner.entries()) {
        const owner = usersByUid.get(ownerUid);
        const ownerEmployeeTotals = buildAmountPerformanceSummary({
          records: ownerRecords,
          month: this.givenMonth,
          year: this.givenYear,
          asOf,
        });
        const ownerCollectedFc = sumAmountMapThroughDate(
          owner?.dailyReimbursement,
          this.givenMonth,
          this.givenYear,
          asOf
        );
        siteSummaries.set(
          ownerUid,
          buildAmountPerformanceSummary({
            records: ownerRecords,
            month: this.givenMonth,
            year: this.givenYear,
            asOf,
            collectedOverrideFc: ownerCollectedFc,
            reconciliationDifferenceFc: Math.abs(
              ownerCollectedFc - ownerEmployeeTotals.collectedFc
            ),
          })
        );
      }
      const employeeSummaries: Record<string, AmountPerformanceSummary> = {};
      for (const employee of this.allEmployees || []) {
        const employeeKey = this.amountPerformanceEmployeeKey(employee);
        const ownerUid = employee?.tempUser?.uid || '';
        const employeeSummary = this.usesSiteAmountPerformanceScope(employee)
          ? siteSummaries.get(ownerUid)
          : buildAmountPerformanceSummary({
              records: logicalRecordsByEmployeeKey.get(employeeKey) || [],
              month: this.givenMonth,
              year: this.givenYear,
              asOf,
            });
        if (employeeSummary) {
          employeeSummaries[employeeKey] = employeeSummary;
        }
      }
      if (
        requestId !== this.amountPerformanceRequestId ||
        cacheKey !== this.amountPerformanceCacheKey()
      ) {
        return;
      }
      this.amountPerformanceSummary = summary;
      this.amountPerformanceByEmployee = employeeSummaries;
      this.amountPlacementHistory = { key: cacheKey, byEmployee: logicalRecordsByEmployeeKey, byOwner: recordsByOwner };
      this.invalidateRankingDetails();
      this.amountPerformanceLoadedKey = cacheKey;
      this.sortEmployeesByPerformance();
    } catch (error) {
      if (requestId !== this.amountPerformanceRequestId) return;
      console.error('Failed to load global amount performance:', error);
      this.amountPerformanceSummary = null;
      this.amountPerformanceError =
        'Impossible de calculer la performance actuelle globale.';
    } finally {
      if (requestId === this.amountPerformanceRequestId) {
        this.amountPerformanceLoading = false;
        this.amountPerformanceLoadingKey = '';
        this.invalidateRankingDetails();
      }
    }
  }

  // stroke offset for the arc
  progressOffset(): number {
    const pct = this.avgPerf / 100;
    return this.circumference * (1 - pct);
  }

  // use your existing gradient color logic to tint chips/accents

  allEmployees: Employee[] = [];
  private payrollEmployeeByRepresentativeKey = new Map<string, Employee | null>();
  private logicalRepresentativeByRecordKey = new Map<string, Employee>();
  private logicalEmployeeGroupsByRepresentativeKey = new Map<
    string,
    Employee[]
  >();
  private logicalEmployeeGroups: Employee[][] = [];
  private monthlyPerformanceByRepresentativeKey = new Map<
    string,
    { earned: number; possible: number }
  >();
  private monthlyPerformanceByOwner = new Map<
    string,
    { earned: number; possible: number }
  >();
  private monthlyPerformanceContributorComponents: Array<{
    earned: number;
    possible: number;
  }> = [];
  performanceFallbackActive = false;
  performanceFallbackReason = '';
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

  valuesConvertedToDollars: string[] = [];

  private rankingEmployeeSubs: Subscription[] = [];
  private rankingUsersSub?: Subscription;
  private payrollTargetSettingsSub?: Subscription;
  private rankingOwners: User[] = [];
  private rankingOwnerEmployees = new Map<string, Employee[]>();
  private rankingFailedOwners = new Set<string>();
  private rankingOwnersKey = '';
  private rankingAggregationVersion = 0;
  private rankingInitialSnapshotReady = false;

  getAllEmployees(): void {
    const owners = (this.allUsers?.length ? this.allUsers : [this.auth.currentUser])
      .filter((owner): owner is User => !!owner?.uid);
    const ownersKey = owners.map((owner) => owner.uid).sort().join('|');
    this.rankingOwners = owners;
    // User documents update for every payment. Reuse the employee listeners
    // instead of re-querying every site and accumulating subscriptions.
    if (ownersKey === this.rankingOwnersKey && this.rankingEmployeeSubs.length && !this.rankingFailedOwners.size) {
      this.rebuildRankingEmployeeSnapshot();
      return;
    }
    this.rankingEmployeeSubs.forEach((sub) => sub.unsubscribe());
    this.rankingEmployeeSubs = [];
    this.rankingOwnerEmployees.clear();
    this.rankingFailedOwners.clear();
    this.rankingOwnersKey = ownersKey;
    this.rankingInitialSnapshotReady = false;
    const version = ++this.rankingAggregationVersion;
    this.isFetchingClients = owners.length > 0;
    if (!owners.length) {
      this.afterEmployeesAggregated([]);
      return;
    }
    owners.forEach((owner) => {
      const sub = this.auth.getAllEmployeesGivenUser(owner).subscribe({
        next: (employees: unknown) => {
          if (version !== this.rankingAggregationVersion) return;
          this.rankingOwnerEmployees.set(owner.uid!, Array.isArray(employees) ? employees : []);
          this.rebuildRankingEmployeeSnapshot();
        },
        error: (error: unknown) => {
          if (version !== this.rankingAggregationVersion) return;
          console.error('Ranking employee snapshot failed', {ownerUid: owner.uid, error});
          this.rankingFailedOwners.add(owner.uid!);
          this.habitualPerformanceIncomplete = true;
          this.averagePerformancePercentage = '';
          this.performanceEmployees = [];
          this.isFetchingClients = false;
        },
      });
      this.rankingEmployeeSubs.push(sub);
    });
  }

  private rebuildRankingEmployeeSnapshot(): void {
    if (this.rankingFailedOwners.size) return;
    if (this.rankingOwners.some((owner) => !this.rankingOwnerEmployees.has(owner.uid!))) return;
    this.total = '0';
    this.totalSalary = '0';
    this.totalHouse = '0';
    this.totalBonus = '0';
    this.payrollRows = [];
    this.currentClients = [];
    this.currentEmployees = [];
    const employees: Employee[] = [];
    for (const owner of this.rankingOwners) {
      this.totalHouse = String(Number(this.totalHouse) + (Number(owner.housePayment) || 0));
      this.mergeOwnerEmployees(owner, this.rankingOwnerEmployees.get(owner.uid!) || [], employees);
    }
    const initial = !this.rankingInitialSnapshotReady;
    this.rankingInitialSnapshotReady = true;
    // Live point captures/collections refresh calculations, not cash-flow
    // queries. These ledgers keep their existing explicit load/cache workflow.
    this.afterEmployeesAggregated(employees, initial);
  }

  private resolvePaymentKind(rawKey: string): 'paiement' | 'bonus' {
    const lower = (rawKey || '').toLowerCase();
    if (lower.includes('bonus')) return 'bonus';
    if (lower.includes('paiement') || lower.includes('payment')) {
      return 'paiement';
    }
    return 'paiement';
  }

  private formatSignatureLabel(rawKey: string, parsedDate: Date): string {
    const parts = (rawKey || '').split('-');
    if (parts.length >= 6) {
      return this.time.convertTimeFormat(parts.slice(0, 6).join('-'));
    }
    return parsedDate.toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private getSignatureTargetMonthYear(): { month: number; year: number } {
    const month = Number(this.givenMonth);
    const year = Number(this.givenYear);
    if (
      Number.isFinite(month) &&
      Number.isFinite(year) &&
      month >= 1 &&
      month <= 12 &&
      year >= 1900
    ) {
      return { month, year };
    }

    const now = new Date();
    return { month: now.getMonth() + 1, year: now.getFullYear() };
  }

  private getEffectiveSignatureMonthYear(
    date: Date,
    kind: 'paiement' | 'bonus'
  ): { month: number; year: number } {
    let month = date.getMonth() + 1;
    let year = date.getFullYear();

    // Edge case: payroll signed from day 1..5 counts toward previous month.
    if (kind === 'paiement' && date.getDate() >= 1 && date.getDate() <= 5) {
      month -= 1;
      if (month === 0) {
        month = 12;
        year -= 1;
      }
    }

    return { month, year };
  }

  private buildMonthlySignatureEntries(
    employee: Employee
  ): MonthlySignatureEntry[] {
    const payments = employee?.payments;
    if (!payments || typeof payments !== 'object') return [];

    const parsed = Object.keys(payments)
      .map((rawKey) => {
        const date = this.time.parseFlexibleDateTime(rawKey);
        if (Number.isNaN(date.getTime())) return null;
        return {
          rawKey,
          date,
          kind: this.resolvePaymentKind(rawKey),
        };
      })
      .filter(
        (
          entry
        ): entry is { rawKey: string; date: Date; kind: 'paiement' | 'bonus' } =>
          !!entry
      )
      .sort((a, b) => b.date.getTime() - a.date.getTime());

    const receipts = Array.isArray(employee?.receipts) ? employee.receipts : [];
    const total = parsed.length;

    return parsed.map((entry, sortedIndex) => {
      const receiptIndex = total - 1 - sortedIndex;
      const rawReceipt = receipts[receiptIndex];
      const receiptUrl =
        typeof rawReceipt === 'string' && rawReceipt.trim().length > 0
          ? rawReceipt.trim()
          : null;

      return {
        ...entry,
        receiptIndex,
        receiptUrl,
      };
    });
  }

  private getLatestSignatureThisMonth(
    employee: Employee,
    kind: 'paiement' | 'bonus',
    target = this.getSignatureTargetMonthYear()
  ): MonthlySignatureEntry | null {
    let latest: MonthlySignatureEntry | null = null;
    const entries = this.buildMonthlySignatureEntries(employee);

    entries.forEach((entry) => {
      if (entry.kind !== kind) return;
      const explicit = kind === 'paiement' ? parsePayrollPeriod(employee.paymentPeriods?.[entry.rawKey]) : null;
      const effective = explicit || this.getEffectiveSignatureMonthYear(entry.date, kind);
      if (
        effective.month !== target.month ||
        effective.year !== target.year
      ) {
        return;
      }

      if (!latest || entry.date.getTime() > latest.date.getTime()) {
        latest = entry;
      }
    });

    return latest;
  }

  private decorateMonthlySignatureState(
    employee: Employee,
    paymentEmployee: Employee | null = employee,
    target = this.getSignatureTargetMonthYear()
  ): void {
    const latestPayment = paymentEmployee
      ? this.getLatestSignatureThisMonth(paymentEmployee, 'paiement', target) : null;
    const latestBonus = paymentEmployee
      ? this.getLatestSignatureThisMonth(paymentEmployee, 'bonus', target) : null;
    const paymentPaid = !!latestPayment?.receiptUrl;
    const bonusPaid = !!latestBonus?.receiptUrl;

    employee.signedPaymentThisMonth = !!latestPayment;
    employee.signedBonusThisMonth = !!latestBonus;
    employee.paidPaymentThisMonth = paymentPaid;
    employee.paidBonusThisMonth = bonusPaid;
    employee.lastPaymentSignatureLabelThisMonth = latestPayment
      ? this.formatSignatureLabel(latestPayment.rawKey, latestPayment.date)
      : undefined;
    employee.lastBonusSignatureLabelThisMonth = latestBonus
      ? this.formatSignatureLabel(latestBonus.rawKey, latestBonus.date)
      : undefined;
    employee.lastPaymentPaidLabelThisMonth =
      latestPayment && paymentPaid
        ? this.formatSignatureLabel(latestPayment.rawKey, latestPayment.date)
        : undefined;
    employee.lastBonusPaidLabelThisMonth =
      latestBonus && bonusPaid
        ? this.formatSignatureLabel(latestBonus.rawKey, latestBonus.date)
        : undefined;

    // Keep legacy flag aligned with real payment state.
    employee.paidThisMonth = paymentPaid;
  }

  private payrollEmployeeForRepresentative(employee: Employee): Employee | null {
    const key = this.employeeRecordKey(employee);
    if (this.payrollEmployeeByRepresentativeKey.has(key)) {
      return this.payrollEmployeeByRepresentativeKey.get(key) || null;
    }
    // Also support callers before the employee aggregation has completed.
    return resolveRotationPayrollEmployee(
      employee, this.allEmployeesAll || [], this.auth.currentUser?.uid
    ).employee;
  }

  private refreshRepresentativePaymentStates(): void {
    this.allEmployees.forEach((employee) => this.decorateMonthlySignatureState(
      employee, this.payrollEmployeeForRepresentative(employee)
    ));
  }

  rankingPaymentLocationLabel(employee: Employee): string {
    const source = this.payrollEmployeeForRepresentative(employee);
    return source ? this.getPayrollLocationLabel(source) : 'source à vérifier';
  }

  rotationPayrollIssueLabel(issue: RotationPayrollIssue): string {
    if (issue === 'ambiguous-source') return 'plusieurs sources ou identifiants contradictoires';
    if (issue === 'cyclic-source') return 'liens de rotation circulaires';
    if (issue === 'invalid-payroll-location') return 'lieu de paiement sélectionné introuvable ou incohérent';
    return 'employé ou site d’origine introuvable';
  }

  filterAndInitializeEmployees(
    allEmployees: Employee[],
    currentClients: Client[]
  ) {
    this.logDebug('filterAndInitializeEmployees()', {
      incoming: allEmployees?.length ?? 0,
    });
    const uniqueEmployeeRecords = new Map<string, Employee>();
    this.allEmployees = [];
    this.payrollEmployeeByRepresentativeKey.clear();
    this.rotationPayrollIssues = [];
    this.logicalRepresentativeByRecordKey.clear();
    this.logicalEmployeeGroupsByRepresentativeKey.clear();
    this.logicalEmployeeGroups = [];
    this.monthlyPerformanceByRepresentativeKey.clear();
    this.monthlyPerformanceByOwner.clear();
    this.monthlyPerformanceContributorComponents = [];

    allEmployees.forEach((employee) => {
      // Filter out clients without debt for each employee
      employee.currentClients =
        this.compute.filterClientsWithoutDebtFollowedByEmployee(
          currentClients,
          employee
        );
      if (!employee.uid) {
        this.logDebug('Employee without uid skipped during filtering', {
          name: `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim(),
        });
        return;
      }

      this.decorateMonthlySignatureState(employee);

      const recordKey = this.employeeRecordKey(employee);
      if (!uniqueEmployeeRecords.has(recordKey)) {
        uniqueEmployeeRecords.set(recordKey, employee);
      }
    });

    const employeeRecords = Array.from(uniqueEmployeeRecords.values());
    const logicalGroups = this.buildLogicalEmployeeGroups(employeeRecords);
    this.logicalEmployeeGroups = logicalGroups;
    const representatives: Employee[] = [];

    logicalGroups.forEach((group) => {
      const representative = this.chooseLogicalEmployeeRepresentative(group);
      if (!representative) return;

      representatives.push(representative);
      const payment = resolveRotationPayrollEmployee(
        representative,
        employeeRecords,
        this.auth.currentUser?.uid
      );
      this.payrollEmployeeByRepresentativeKey.set(
        this.employeeRecordKey(representative), payment.employee
      );
      if (payment.issue) {
        this.rotationPayrollIssues.push({ employee: representative, issue: payment.issue });
      }
      this.logicalEmployeeGroupsByRepresentativeKey.set(
        this.employeeRecordKey(representative),
        group
      );
      group.forEach((employee) => {
        this.logicalRepresentativeByRecordKey.set(
          this.employeeRecordKey(employee),
          representative
        );
      });

    });

    this.allEmployees = representatives;
    this.refreshRepresentativePaymentStates();
    this.logDebug('Logical employees after rotation dedupe', {
      rawRecordCount: uniqueEmployeeRecords.size,
      logicalGroupCount: logicalGroups.length,
      activeCount: this.allEmployees.length,
    });

    this.refreshLogicalPerformanceMetrics();

    this.allLocations = Array.from(
      new Set(this.allEmployees!.map((e) => e.tempLocationHolder))
    );
    if (!this.allEmployees.length) {
      this.logDebug(
        'No employees left after filtering; the ranking list will be empty for now.'
      );
    }
  }

  private refreshLogicalPerformanceMetrics(): void {
    this.invalidateRankingDetails();
    this.prepareMonthlyPerformanceComponents();

    for (const employee of this.allEmployees || []) {
      let components: { earned: number; possible: number } | null = null;

      if (this.normalizeRole(employee.role) === 'manager') {
        components =
          this.monthlyPerformanceByOwner.get(this.employeeOwnerUid(employee)) ||
          null;
      } else {
        components =
          this.monthlyPerformanceByRepresentativeKey.get(
            this.employeeRecordKey(employee)
          ) || null;
      }

      employee.performancePercentageMonth = components
        ? this.computePerformancePercentage(
            String(components.earned),
            String(components.possible)
          )
        : '';
    }

    this.sortEmployeesByPerformance();
    this.calculateAveragePerformancePercentage();
  }

  // Add this method to calculate the average performance percentage
  calculateAveragePerformancePercentage() {
    if (this.habitualPerformanceIncomplete) {
      this.averagePerformancePercentage = '';
      return;
    }
    if (!this.allEmployees || this.allEmployees.length === 0) {
      this.averagePerformancePercentage = '';
      this.logDebug(
        'Average performance unavailable because there are no employees.'
      );
      return;
    }

    // Use every person who contributed during the selected month, including
    // employees who have since left or transferred. Rotation/source documents
    // are grouped first so the same logical person and date are counted once.
    const validComponents = this.monthlyPerformanceContributorComponents;

    const totalPossible = validComponents.reduce(
      (sum, components) => sum + components.possible,
      0
    );
    const totalEarned = validComponents.reduce(
      (sum, components) => sum + components.earned,
      0
    );
    if (!Number.isFinite(totalPossible) || totalPossible <= 0) {
      this.averagePerformancePercentage = '';
      this.logDebug(
        'Average performance unavailable because no monthly contributor has a valid denominator.'
      );
      return;
    }

    this.averagePerformancePercentage = this.compute
      .roundNumber((totalEarned * 100) / totalPossible)
      .toString();
    this.logDebug('Average performance recalculated', {
      employeeCount: validComponents.length,
      totalEarned,
      totalPossible,
      value: this.averagePerformancePercentage,
    });
  }

  getBackgroundColor(value: string): string {
    return this.compute.getGradientColorLite(Number(value)).background;
  }
  setGraphics() {
    let num = Number(this.averagePerformancePercentage);
    let gaugeColor = this.compute.getGradientColor(Number(num));
    this.graphMonthPerformance = {
      data: [
        {
          domain: { x: [0, 1], y: [0, 1] },
          value: num,
          title: {
            text: `Performance Moyenne`,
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

  computePerformances(employees: any, employee: Employee) {
    this.maxRange = Object.keys(employee.dailyPoints!).length;
    if (employee.role === 'Manager') {
      this.averagePointsMonth =
        this.compute.findTotalForMonthAllDailyPointsEmployees(
          employees,
          this.givenMonth.toString(),
          this.givenYear.toString()
        );

      this.totalPointsMonth =
        this.compute.findTotalForMonthAllTotalDailyPointsEmployees(
          employees,
          this.givenMonth.toString(),
          this.givenYear.toString()
        );
    } else {
      this.averagePointsMonth = this.compute.findTotalForMonth(
        employee.dailyPoints!,
        this.givenMonth.toString(),
        this.givenYear.toString()
      );

      this.totalPointsMonth = this.compute.findTotalForMonth(
        employee.totalDailyPoints!,
        this.givenMonth.toString(),
        this.givenYear.toString()
      );
    }

    this.performancePercentageMonth = this.computePerformancePercentage(
      this.averagePointsMonth,
      this.totalPointsMonth
    );
    employee.performancePercentageMonth = this.performancePercentageMonth;

    return this.performancePercentageMonth;

    // this.computeThisMonthSalary();
  }
  computePerformancePercentage(average: string, total: string) {
    const earned = Number(average);
    const possible = Number(total);
    if (
      !Number.isFinite(earned) ||
      !Number.isFinite(possible) ||
      possible <= 0
    ) {
      return '';
    }

    return this.compute
      .roundNumber((earned * 100) / possible)
      .toString();
  }
  getVacationInProgressDates(employee: Employee): string[] {
    return Object.keys(employee.attendance!)
      .filter((date) => employee.attendance![date] === 'VP')
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  }
  sortKeysAndValuesPerformance(time: number, employee: Employee) {
    const days = pointPerformanceDays(employee).slice(-time);
    return [days.map((day) => day.key), days.map((day) =>
      day.possible !== null && day.possible > 0 ? String(day.earned * 100 / day.possible) : '')];
  }

  // In team-ranking-month.component.ts
  // async addAttendanceForEmployee(
  //   employee: Employee,
  //   attendanceValue: string,
  //   date: string = ''
  // ) {
  //   if (!attendanceValue || attendanceValue === '') {
  //     alert('Remplissez la présence, Réessayez');
  //     return;
  //   }
  //   try {
  //     // Build the attendance record object
  //     let attendanceRecord: any = { [this.time.todaysDate()]: attendanceValue };
  //     if (date !== '') {
  //       attendanceRecord = { [date]: attendanceValue };
  //     }

  //     if (!employee.tempUser || !employee.tempUser.uid) {
  //       alert('Aucun utilisateur associé à cet employé.');
  //       return;
  //     }

  //     await this.data.updateEmployeeAttendanceForUser(
  //       attendanceRecord,
  //       employee.uid!,
  //       employee.tempUser.uid
  //     );
  //     // add a success message here
  //     alert('Présence ajoutée avec succès');

  //     // Optionally show a success message here
  //   } catch (err) {
  //     alert("Une erreur s'est produite lors de l'attendance, Réessayez");
  //     return;
  //   }
  //   // Optionally clear inputs or do other post-submission tasks here
  // }

  onAttachmentSelected(em: any, evt: Event) {
    const input = evt.target as HTMLInputElement;
    const file = input.files?.[0];

    em._attachmentError = '';
    em._attachmentFile = null;
    em._attachmentPreview = null;
    em._attachmentType = null;
    em._attachmentSize = null;

    // NEW: init preview date fields
    em._attachmentTakenAt = null;
    em._attachmentTakenAtSource = '';

    if (!file) return;

    const isOkType =
      file.type.startsWith('image/') || file.type.startsWith('video/');
    const maxBytes = 10 * 1024 * 1024;
    if (!isOkType) {
      em._attachmentError = 'Seuls les fichiers image ou vidéo sont autorisés.';
      return;
    }
    if (file.size > maxBytes) {
      em._attachmentError = 'Fichier trop volumineux (max 10 Mo).';
      return;
    }

    em._attachmentFile = file;
    em._attachmentType = file.type;
    em._attachmentSize = file.size;

    const reader = new FileReader();
    reader.onload = () => (em._attachmentPreview = reader.result as string);
    reader.readAsDataURL(file);

    // 🔵 NEW: figure out the original capture date, for display
    this.readFirstCreated(file).then((info) => {
      em._attachmentTakenAt = info.date;
      em._attachmentTakenAtSource = info.source; // optional if you want to surface the source
    });
  }

  clearAttachment(em: any) {
    em._attachmentError = '';
    em._attachmentFile = null;
    em._attachmentPreview = null;
    em._attachmentType = null;
    em._attachmentSize = null;
  }

  async addAttendanceForEmployee(
    employee: any,
    attendanceValue: string,
    dateLabel: string = ''
  ) {
    if (!attendanceValue) {
      alert('Remplissez la présence, Réessayez');
      return;
    }

    try {
      const label =
        dateLabel && dateLabel.trim() ? dateLabel : this.time.todaysDate();
      const now = new Date();
      const dateISO = now.toISOString().slice(0, 10);

      if (!employee.tempUser?.uid) {
        alert('Aucun utilisateur associé à cet employé.');
        return;
      }

      // 1) legacy map (keeps current UI working)
      await this.data.updateEmployeeAttendanceForUser(
        { [label]: attendanceValue },
        employee.uid!,
        employee.tempUser.uid
      );

      // 2) scalable day doc
      await this.data.setAttendanceEntry(
        employee.tempUser.uid,
        employee.uid!,
        dateISO,
        attendanceValue as any,
        label,
        this.auth.currentUser?.uid || 'unknown'
      );

      // 3) optional attachment
      if (employee._attachmentFile) {
        employee._uploading = true;

        // 🔵 NEW: read original capture date BEFORE upload
        const when = await this.readFirstCreated(employee._attachmentFile);

        const att = await this.data.uploadAttendanceAttachment(
          employee._attachmentFile,
          employee.uid!,
          employee.tempUser.uid,
          dateISO,
          this.auth.currentUser?.uid || 'unknown',
          label
        );

        // 🔵 NEW: persist takenAt (+ source) alongside your existing metadata
        let attMeta: any = { ...att };
        if (when.date) {
          attMeta.takenAt = when.date.getTime();
          attMeta.takenAtSource = when.source; // 'exif' | 'fileLastModified' | 'unknown'
        }

        await this.data.addAttendanceAttachmentDoc(
          employee.tempUser.uid,
          employee.uid!,
          dateISO,
          attMeta
        );

        employee._uploading = false;
        this.clearAttachment(employee);
      }

      alert('Présence ajoutée avec succès');
    } catch (e) {
      console.error(e);
      alert("Une erreur s'est produite lors de l'attendance, Réessayez");
    }
  }

  /** Read original capture/creation date for image/video.
   *  Falls back to file.lastModified when metadata isn't present. */
  private async readFirstCreated(file: File): Promise<{
    date: Date | null;
    source: 'exif' | 'fileLastModified' | 'unknown';
  }> {
    try {
      const tags: any = await exifr.parse(file);
      const candidates: (Date | undefined)[] = [
        tags?.DateTimeOriginal, // photos
        tags?.CreateDate, // photos/videos
        tags?.MediaCreateDate, // videos (QuickTime/MP4)
        tags?.TrackCreateDate, // videos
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

    if (file.lastModified) {
      return { date: new Date(file.lastModified), source: 'fileLastModified' };
    }
    return { date: null, source: 'unknown' };
  }

  // team-ranking-month.component.ts (add these methods inside the class)
  setRankingMode(
    mode:
      | 'performance'
      | 'dailyPayments'
      | 'weeklyPayments'
      | 'monthlyPayments'
      | 'trophyHistory'
  ) {
    if (this.rankingMode === mode) return;
    this.closeRankingDetails();
    this.logDebug('Switching ranking mode', { from: this.rankingMode, to: mode });
    this.rankingMode = mode;

    if (mode === 'dailyPayments') {
      this.loadDailyTotalsForEmployees();
    } else if (mode === 'weeklyPayments') {
      this.loadWeeklyTotalsForEmployees();
    } else if (mode === 'monthlyPayments') {
      this.loadMonthlyTotalsForEmployees();
    } else if (mode === 'performance') {
      this.sortEmployeesByPerformance();
    } else if (
      mode === 'trophyHistory' &&
      (this.trophyHistoryScope === 'clients' || this.trophyHistoryScope === 'teams')
    ) {
      this.loadClientTrophyRows();
    }
  }

  onPayrollMonthChange(): void {
    if (this.payrollEditSaving) return;
    this.closePayrollEdit();
    this.recomputePayrollRowsForAdmin();
  }

  setTrophyHistoryScope(scope: TrophyHistoryScope): void {
    if (this.trophyHistoryScope === scope) return;
    this.trophyHistoryScope = scope;
    if (scope === 'clients' || scope === 'teams') {
      this.loadClientTrophyRows();
    }
  }

  openClientTrophyModal(row: ClientTrophyRow): void {
    this.selectedClientTrophyRow = row;
  }

  closeClientTrophyModal(): void {
    this.selectedClientTrophyRow = null;
  }

  openClientTrophyTeamModal(row: ClientTrophyTeamRow): void {
    this.selectedClientTrophyTeamRow = row;
  }

  closeClientTrophyTeamModal(): void {
    this.selectedClientTrophyTeamRow = null;
  }

  private clientTrophyTeamColorClass(index: number): string {
    if (index === 0) return 'client-trophy-tile--legend';
    if (index === 1) return 'client-trophy-tile--elite';
    if (index === 2) return 'client-trophy-tile--strong';
    return 'client-trophy-tile--one';
  }

  private clientTrophyOwnerUsers(): User[] {
    const owners =
      Array.isArray(this.allUsers) && this.allUsers.length > 0
        ? this.allUsers.filter((user) => !!user?.uid)
        : this.auth.currentUser?.uid
        ? [this.auth.currentUser as User]
        : [];
    return owners;
  }

  private clientTrophyOwnerKey(): string {
    return this.clientTrophyOwnerUsers()
      .map((user) => user.uid || '')
      .sort()
      .join('|');
  }

  private async loadClientTrophyRows(): Promise<void> {
    const owners = this.clientTrophyOwnerUsers();
    const loadKey = this.clientTrophyOwnerKey();
    if (!owners.length) {
      this.clientTrophyRowsCache = [];
      this.clientTrophyTeamRowsCache = [];
      this.clientTrophyRowsCacheKey = '';
      this.clientTrophyLoaded = false;
      this.selectedClientTrophyRow = null;
      this.selectedClientTrophyTeamRow = null;
      this.clientTrophyError = 'Aucun site disponible pour charger les clients.';
      return;
    }
    if (this.clientTrophyLoaded && this.clientTrophyLoadKey === loadKey) return;
    if (this.clientTrophyLoading) return;

    this.clientTrophyLoading = true;
    this.clientTrophyError = '';
    try {
      const snapshots = await Promise.all(
        owners.map(async (owner) => {
          const snapshot = await firstValueFrom(
            this.afs
              .collection<Client>(`users/${owner.uid}/clients`, (ref) =>
                ref.where('stars', '>', '0')
              )
              .get()
          );
          return { owner, snapshot };
        })
      );

      const clients: Client[] = [];
      snapshots.forEach(({ owner, snapshot }) => {
        snapshot.docs.forEach((doc) => {
          const data = doc.data() as Client;
          clients.push({
            ...data,
            uid: data.uid || doc.id,
            locationName: data.locationName || owner.firstName || '',
            locationOwnerId: data.locationOwnerId || owner.uid,
          });
        });
      });

      const key = clients
        .map((client) =>
          [
            this.clientUniqueKey(client),
            client.stars || '',
            Object.keys(client.trophyAwards || {}).join(','),
          ].join(':')
        )
        .sort()
        .join('|');
      if (this.clientTrophyRowsCacheKey !== key) {
        this.clientTrophyRowsCache = this.buildClientTrophyRows(clients);
        this.clientTrophyTeamRowsCache = this.buildClientTrophyTeamRows(
          this.clientTrophyRowsCache
        );
        this.clientTrophyRowsCacheKey = key;
        if (this.selectedClientTrophyRow) {
          const selectedKey = this.clientUniqueKey(
            this.selectedClientTrophyRow.client
          );
          if (
            !this.clientTrophyRowsCache.some(
              (row) => this.clientUniqueKey(row.client) === selectedKey
            )
          ) {
            this.selectedClientTrophyRow = null;
          }
        }
        if (this.selectedClientTrophyTeamRow) {
          const selectedTeam = this.selectedClientTrophyTeamRow.teamName;
          this.selectedClientTrophyTeamRow =
            this.clientTrophyTeamRowsCache.find(
              (row) => row.teamName === selectedTeam
            ) || null;
        }
      }
      this.clientTrophyLoadKey = loadKey;
      this.clientTrophyLoaded = true;
    } catch (error) {
      console.error('Failed to load starred clients', error);
      this.clientTrophyError = 'Impossible de charger les clients étoilés.';
    } finally {
      this.clientTrophyLoading = false;
    }
  }

  private async paymentTotalsForDays(days: readonly string[], employees: Employee[]): Promise<Map<string, { total: number; count: number }>> {
    const owners = [...new Set(employees.map((employee) => this.employeeOwnerUid(employee) || this.auth.currentUser?.uid || '').filter(Boolean))];
    const months = [...new Set(days.map((day) => {
      const [month, , year] = day.split('-').map(Number);
      return `${year}-${String(month).padStart(2, '0')}`;
    }))];
    const requested = new Set(days);
    const records = (await Promise.all(months.map((month) => this.data.getEmployeePaymentHistoryForMonth(month, owners)))).flat();
    return new Map(records.filter((record) => requested.has(record.dayKey))
      .map((record) => [`${record.ownerUid}|${record.employeeUid}|${record.dayKey}`, { total: record.total, count: record.count }]));
  }

  private async loadDailyTotalsForEmployees() {
    if (!this.allEmployees?.length) {
      this.logDebug(
        'loadDailyTotalsForEmployees() skipped because no active employees are available.'
      );
      return; // visible list = actives
    }
    this.logDebug('loadDailyTotalsForEmployees() triggered', {
      activeCount: this.allEmployees.length,
      allKnownCount: this.allEmployeesAll?.length ?? 0,
      dayKey: this.todayDayKey,
    });
    this.loadingDaily = true;
    const selectedDay = this.todayDayKey;
    const requestId = ++this.paymentPlacementRequests.day;
    const roster = this.placementRosterKey();

    try {
      // Use the full set (active + inactive) to fetch day totals
      const everyone = (
        this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees
      ) as any[];

      const paymentRecords = await this.paymentTotalsForDays([selectedDay], everyone);
      // Aggregate only the selected day from the shared monthly snapshot.
      const totalsByRecordKey = new Map<
        string,
        { total: number; count: number; ownerUid: string; status: string }
      >();
      await Promise.all(
        everyone.map(async (e) => {
          if (!e?.uid) return;
          const ownerUid = e?.tempUser?.uid || this.auth.currentUser.uid;
          const { total, count } = paymentRecords.get(`${ownerUid}|${e.uid}|${selectedDay}`) || { total: 0, count: 0 };
          totalsByRecordKey.set(this.employeeRecordKey(e), {
            total,
            count,
            ownerUid,
            status: e.status || 'Travaille',
          });
        })
      );
      this.logDebug('Daily totals fetched', {
        employees: totalsByRecordKey.size,
      });
      if (requestId !== this.paymentPlacementRequests.day || selectedDay !== this.todayDayKey || roster !== this.placementRosterKey()) return;
      // A normal daily refresh can update a day already retained by the month/week.
      // It never expands the retained period or initiates another read.
      [...this.paymentPlacementHistory.values(), ...this.requestedPlacementHistory.values()].forEach((snapshot) => {
        if (snapshot.roster === roster && snapshot.records.has(selectedDay)) {
          snapshot.records.set(selectedDay, totalsByRecordKey);
        }
      });
      this.invalidateRankingDetails();

      // 2) Fold source + rotation records into one displayed logical person.
      // Unrelated inactive employees retain the existing coworker fallback.
      const adjusted = this.aggregatePaymentTotalsByLogicalEmployee(
        everyone,
        totalsByRecordKey
      );

      // 3) Write the adjusted totals back to the displayed employees and sort
      this.allEmployees.forEach((e: any) => {
        const a = adjusted.get(this.employeeRecordKey(e)) || {
          total: 0,
          count: 0,
        };
        e._dailyTotal = a.total;
        e._dailyCount = a.count;
        const usd = this.compute.convertCongoleseFrancToUsDollars(
          String(a.total ?? 0)
        );
        e._dailyTotalUsd = usd === '' ? 0 : usd;
      });

      // Sort by adjusted totals: total desc, then count desc, then name asc
      this.allEmployees.sort((a: any, b: any) => {
        const ta = Number(a._dailyTotal || 0),
          tb = Number(b._dailyTotal || 0);
        const ca = Number(a._dailyCount || 0),
          cb = Number(b._dailyCount || 0);
        if (tb !== ta) return tb - ta;
        if (cb !== ca) return cb - ca;
        const an = `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim();
        const bn = `${b.firstName ?? ''} ${b.lastName ?? ''}`.trim();
        return an.localeCompare(bn);
      });
      // keep only employees with > 0 for today's payments
      this.paidEmployeesToday = this.allEmployees.filter(
        (e: any) => Number(e._dailyTotal || 0) > 0
      );
      this.logDebug('Daily totals computed', {
        paidCount: this.paidEmployeesToday.length,
      });
    } catch (error) {
      console.error('Failed to load daily totals', error);
      if (requestId === this.paymentPlacementRequests.day) this.paidEmployeesToday = [];
    } finally {
      if (requestId === this.paymentPlacementRequests.day) this.loadingDaily = false;
    }
  }

  private updateWeekPickerLabels(): void {
    const baseIsoDate =
      this.selectedWeekStartDate || this.time.getTodaysDateYearMonthDay();
    const dateKey = this.time.convertDateToMonthDayYear(baseIsoDate);
    const { start, end } = this.getWeekBounds(dateKey);
    this.weekPickerStartLabel = this.formatWeekDate(start);
    this.weekPickerEndLabel = this.formatWeekDate(end);
    this.weekPickerRangeLabel = `${this.weekPickerStartLabel} - ${this.weekPickerEndLabel}`;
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

  private async loadWeeklyTotalsForEmployees() {
    if (!this.allEmployees?.length) {
      this.logDebug(
        'loadWeeklyTotalsForEmployees() skipped because no active employees are available.'
      );
      return;
    }
    this.updateWeekPickerLabels();
    const dateKey = this.time.convertDateToMonthDayYear(
      this.selectedWeekStartDate || this.time.getTodaysDateYearMonthDay()
    );
    const weekKeys = this.weekKeysForDate(dateKey);
    this.logDebug('loadWeeklyTotalsForEmployees() triggered', {
      activeCount: this.allEmployees.length,
      allKnownCount: this.allEmployeesAll?.length ?? 0,
      weekKeys,
    });
    this.loadingWeekly = true;
    const placementSnapshot = this.beginPaymentPlacementHistory('week', weekKeys);

    try {
      const everyone = (
        this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees
      ) as any[];

      const paymentRecords = await this.paymentTotalsForDays(weekKeys, everyone);
      const weekTotalsByRecordKey = new Map<
        string,
        { total: number; count: number; ownerUid: string; status: string }
      >();

      await Promise.all(
        everyone.map(async (e) => {
          if (!e?.uid) return;
          const ownerUid = e?.tempUser?.uid || this.auth.currentUser.uid;
          let sumTotal = 0;
          let sumCount = 0;

          await Promise.all(
            weekKeys.map(async (k) => {
              const { total, count } =
                paymentRecords.get(`${ownerUid}|${e.uid}|${k}`) || { total: 0, count: 0 };
              placementSnapshot.records.get(k)!.set(this.employeeRecordKey(e), {
                total, count, ownerUid, status: e.status || 'Travaille',
              });
              sumTotal += Number(total || 0);
              sumCount += Number(count || 0);
            })
          );

          weekTotalsByRecordKey.set(this.employeeRecordKey(e), {
            total: sumTotal,
            count: sumCount,
            ownerUid,
            status: e.status || 'Travaille',
          });
        })
      );
      this.logDebug('Weekly totals fetched', {
        employees: weekTotalsByRecordKey.size,
        daysCount: weekKeys.length,
      });
      this.commitPaymentPlacementHistory('week', placementSnapshot);
      if (placementSnapshot.requestId !== this.paymentPlacementRequests.week || placementSnapshot.roster !== this.placementRosterKey()) return;

      const adjusted = this.aggregatePaymentTotalsByLogicalEmployee(
        everyone,
        weekTotalsByRecordKey
      );

      this.allEmployees.forEach((e: any) => {
        const a = adjusted.get(this.employeeRecordKey(e)) || {
          total: 0,
          count: 0,
        };
        e._weekTotal = a.total;
        e._weekCount = a.count;
        const usd = this.compute.convertCongoleseFrancToUsDollars(
          String(a.total ?? 0)
        );
        e._weekTotalUsd = usd === '' ? 0 : usd;
      });

      this.allEmployees.sort((a: any, b: any) => {
        const ta = Number(a._weekTotal || 0),
          tb = Number(b._weekTotal || 0);
        if (tb !== ta) return tb - ta;
        const ca = Number(a._weekCount || 0),
          cb = Number(b._weekCount || 0);
        if (cb !== ca) return cb - ca;
        const an = `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim();
        const bn = `${b.firstName ?? ''} ${b.lastName ?? ''}`.trim();
        return an.localeCompare(bn);
      });

      this.paidEmployeesWeek = this.allEmployees.filter(
        (e: any) => Number(e._weekTotal || 0) > 0
      );
      this.logDebug('Weekly totals computed', {
        paidCount: this.paidEmployeesWeek.length,
      });
    } catch (error) {
      console.error('Failed to load weekly totals', error);
      if (placementSnapshot.requestId === this.paymentPlacementRequests.week) this.paidEmployeesWeek = [];
    } finally {
      if (placementSnapshot.requestId === this.paymentPlacementRequests.week) this.loadingWeekly = false;
    }
  }

  // Keep your existing performance sorting, but factor it out for reuse
  // private sortEmployeesByPerformance() {
  //   if (!Array.isArray(this.allEmployees)) {
  //     this.performanceEmployees = [];
  //     return;
  //   }

  //   this.allEmployees.sort((a, b) => {
  //     const aVal = parseFloat(a.performancePercentageMonth ?? '0');
  //     const bVal = parseFloat(b.performancePercentageMonth ?? '0');
  //     const aPerf = isNaN(aVal) ? 0 : aVal;
  //     const bPerf = isNaN(bVal) ? 0 : bVal;
  //     return bPerf - aPerf;
  //   });

  //   this.performanceEmployees = this.allEmployees.filter((employee) => {
  //     const value = parseFloat(employee.performancePercentageMonth ?? '0');
  //     return !isNaN(value) && value > 0;
  //   });
  // }
  public sortEmployeesByPerformance() {
    if (!Array.isArray(this.allEmployees)) {
      this.performanceEmployees = [];
      this.excludedEmployees = [];
      this.collectionOnlyEmployees = [];
      this.performanceFallbackActive = false;
      this.performanceFallbackReason = '';
      return;
    }

    this.allEmployees.sort((a, b) => {
      const aVal = this.employeePerformancePercent(a);
      const bVal = this.employeePerformancePercent(b);
      const aPerf = aVal === null ? -Infinity : aVal;
      const bPerf = bVal === null ? -Infinity : bVal;
      return bPerf - aPerf;
    });

    const valid: any[] = [];
    const excluded: any[] = [];
    this.performanceFallbackActive = false;
    this.performanceFallbackReason = '';

    for (const employee of this.allEmployees) {
      const value = this.employeePerformancePercent(employee);
      if (value !== null && value > 0) valid.push(employee);
      else excluded.push(employee);
    }

    this.excludedEmployees = excluded;
    this.collectionOnlyEmployees = excluded.filter((employee) => this.employeeHasCollectionWithoutTarget(employee));

    // If admin enabled the toggle, merge excluded back into the displayed list
    if (this.auth?.isAdmin && this.showExcludedForAdmin) {
      this.performanceEmployees = [...valid, ...excluded];
      if (!valid.length && excluded.length) {
        this.performanceFallbackActive = true;
        this.performanceFallbackReason =
          'Tous les employés ont 0% ou des données manquantes — affichage complet forcé (admin).';
        this.logDebug('Performance fallback (admin toggle)', {
          excludedCount: excluded.length,
        });
      }
    } else {
      // Zero and unavailable/NaN rows stay outside the public leaderboard.
      // Admins can still inspect them with the explicit toggle above.
      this.performanceEmployees = valid;
    }

    if (!this.performanceEmployees.length) {
      this.logDebug(
        "Aucun employé disponible après tri — vérifier les permissions ou l'état des données."
      );
    } else {
      this.logDebug('Performance list ready', {
        displayed: this.performanceEmployees.length,
        fallback: this.performanceFallbackActive,
      });
    }
  }

  trophyMeta(rank: number) {
    // 1 = Gold (Or), 2 = Bronze, 3 = Silver (Argent)
    if (rank === 1) {
      return {
        emoji: '🥇',
        label: 'OR',
        cardClass: 'bg-gradient-to-br from-amber-50 to-white ring-amber-200',
        ringClass: 'ring-amber-400',
        labelClass: 'text-amber-700',
        avatarClass: 'bg-amber-500',
        badgeClass: 'bg-amber-500',
      };
    }
    if (rank === 2) {
      return {
        emoji: '🥉',
        label: 'BRONZE',
        cardClass: 'bg-gradient-to-br from-orange-50 to-white ring-orange-200',
        ringClass: 'ring-orange-400',
        labelClass: 'text-orange-700',
        avatarClass: 'bg-orange-500',
        badgeClass: 'bg-orange-500',
      };
    }
    return {
      emoji: '🥈',
      label: 'ARGENT',
      cardClass: 'bg-gradient-to-br from-slate-50 to-white ring-slate-200',
      ringClass: 'ring-slate-400',
      labelClass: 'text-slate-700',
      avatarClass: 'bg-slate-500',
      badgeClass: 'bg-slate-500',
    };
  }
  // Returns a safe number (0–100-ish) from any string/number
  toNum(v: any): number {
    const n = parseFloat(v ?? '0');
    return isNaN(n) ? 0 : n;
  }

  // Use your gradient color for borders (single color based on %)
  colorForPerf(p: any): string {
    return this.compute.getGradientColor(Number(p || 0)); // e.g. "#22c55e"
  }

  // Subtle podium highlight for top 3 (different from daily podium)
  perfPodiumClass(rank: number): string {
    switch (rank) {
      case 1:
        return 'bg-gradient-to-br from-amber-50 to-white ring-amber-200';
      case 2:
        return 'bg-gradient-to-br from-slate-50 to-white ring-slate-200';
      case 3:
        return 'bg-gradient-to-br from-orange-50 to-white ring-orange-200';
      default:
        return 'bg-white ring-gray-200';
    }
  }

  // Badge color for the rank number chip
  perfBadgeClass(rank: number): string {
    switch (rank) {
      case 1:
        return 'bg-amber-500';
      case 2:
        return 'bg-slate-500';
      case 3:
        return 'bg-orange-500';
      default:
        return 'bg-gray-400';
    }
  }
  // Replace the old offset method with this:
  progressDasharray(): string {
    // clamp and compute the lengths
    const pct = Math.max(0, Math.min(100, this.avgPerf)) / 100;
    let filled = pct * this.circumference;
    let empty = this.circumference - filled;

    // tiny nudge so round linecap looks nice at 0% / 100%
    if (pct > 0 && pct < 1) {
      filled = Math.max(filled, 0.001);
      empty = Math.max(empty, 0.001);
    }

    return `${filled} ${empty}`;
  }
  private dayKeysForMonth(month: number, year: number): string[] {
    // month is 1–12
    const daysInMonth = new Date(year, month, 0).getDate();
    const keys: string[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      keys.push(`${month}-${d}-${year}`); // matches your dayKey format "M-D-YYYY"
    }
    return keys;
  }

  private readonly allowedRecipientRoles = [
    'manager',
    'agent marketing',
    'agent',
  ];

  private normalizeRole(role?: string | null): string {
    return (role || '').trim().toLowerCase();
  }

  private normalizePhone(value?: string | null): string {
    return String(value || '').replace(/\D/g, '');
  }

  private normalizeEmployeeName(employee?: Employee | null): string {
    return [employee?.firstName, employee?.middleName, employee?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim()
      .toLowerCase();
  }

  private employeeOwnerUid(employee?: Employee | null): string {
    return employee?.tempUser?.uid || this.auth.currentUser?.uid || '';
  }

  private employeeRecordKey(employee?: Employee | null): string {
    return `${this.employeeOwnerUid(employee)}|${employee?.uid || ''}`;
  }

  private isActiveRankingEmployee(employee?: Employee | null): boolean {
    const status = String(employee?.status || '').trim().toLowerCase();
    return (
      status === 'travaille' ||
      status === 'transféré' ||
      status === 'transfere'
    );
  }

  private areSameLogicalEmployee(
    first?: Employee | null,
    second?: Employee | null
  ): boolean {
    if (!first || !second || !first.uid || !second.uid) return false;
    if (this.employeeRecordKey(first) === this.employeeRecordKey(second)) {
      return true;
    }

    const firstCanonical = String(first.canonicalEmployeeId || '').trim();
    const secondCanonical = String(second.canonicalEmployeeId || '').trim();
    if (
      firstCanonical &&
      secondCanonical &&
      firstCanonical === secondCanonical
    ) {
      return true;
    }
    if (firstCanonical && firstCanonical === second.uid) return true;
    if (secondCanonical && secondCanonical === first.uid) return true;

    const firstSourceId = String(first.rotationSourceEmployeeId || '').trim();
    const secondSourceId = String(second.rotationSourceEmployeeId || '').trim();
    if (
      (firstSourceId && firstSourceId === second.uid) ||
      (secondSourceId && secondSourceId === first.uid)
    ) {
      return true;
    }

    const hasTransferLink =
      first.isRotation === true ||
      second.isRotation === true ||
      !!firstCanonical ||
      !!secondCanonical ||
      !!firstSourceId ||
      !!secondSourceId;
    const firstPaymentCode = String(first.paymentCode || '').trim();
    const secondPaymentCode = String(second.paymentCode || '').trim();
    if (
      hasTransferLink &&
      firstPaymentCode &&
      secondPaymentCode &&
      firstPaymentCode === secondPaymentCode
    ) {
      return true;
    }

    const firstPhone = this.normalizePhone(first.phoneNumber);
    const secondPhone = this.normalizePhone(second.phoneNumber);
    if (
      hasTransferLink &&
      firstPhone &&
      secondPhone &&
      firstPhone === secondPhone
    ) {
      return true;
    }

    // Existing rotation records predate canonicalEmployeeId. Use the source
    // location plus an exact normalized name only for those legacy rotations;
    // name alone is never enough to merge two ordinary employees.
    const rotation = first.isRotation ? first : second.isRotation ? second : null;
    const source = rotation === first ? second : rotation === second ? first : null;
    if (
      rotation &&
      source &&
      rotation.rotationSourceLocationId === this.employeeOwnerUid(source)
    ) {
      const rotationName = this.normalizeEmployeeName(rotation);
      const sourceName = this.normalizeEmployeeName(source);
      return !!rotationName && rotationName === sourceName;
    }

    return false;
  }

  private chooseLogicalEmployeeRepresentative(
    employees: Employee[]
  ): Employee | null {
    const active = employees.filter((employee) =>
      this.isActiveRankingEmployee(employee)
    );
    if (!active.length) return null;

    return [...active].sort((first, second) => {
      const score = (employee: Employee) => {
        const status = String(employee.status || '').trim().toLowerCase();
        const copiedIdentity =
          !!employee.canonicalEmployeeId &&
          employee.canonicalEmployeeId !== employee.uid;
        return (
          (employee.isRotation ? 100 : 0) +
          (copiedIdentity ? 40 : 0) +
          (status === 'travaille' ? 20 : 10)
        );
      };
      const scoreDifference = score(second) - score(first);
      if (scoreDifference !== 0) return scoreDifference;
      return this.employeeRecordKey(first).localeCompare(
        this.employeeRecordKey(second)
      );
    })[0];
  }

  private buildLogicalEmployeeGroups(employees: Employee[]): Employee[][] {
    const groups: Employee[][] = [];

    employees.forEach((employee) => {
      const matchingIndexes = groups
        .map((group, index) =>
          group.some((candidate) =>
            this.areSameLogicalEmployee(candidate, employee)
          )
            ? index
            : -1
        )
        .filter((index) => index >= 0);

      if (!matchingIndexes.length) {
        groups.push([employee]);
        return;
      }

      const firstIndex = matchingIndexes[0];
      groups[firstIndex].push(employee);
      for (let index = matchingIndexes.length - 1; index >= 1; index--) {
        const groupIndex = matchingIndexes[index];
        groups[firstIndex].push(...groups[groupIndex]);
        groups.splice(groupIndex, 1);
      }
    });

    return groups;
  }

  private prepareMonthlyPerformanceComponents(): void {
    this.habitualPerformanceIncomplete = this.rankingFailedOwners.size > 0;
    this.monthlyPerformanceByRepresentativeKey.clear();
    this.monthlyPerformanceByOwner.clear();

    const byGroup = new Map<
      Employee[],
      { earned: number; possible: number } | null
    >();
    this.monthlyPerformanceContributorComponents = this.logicalEmployeeGroups
      .map((group) => {
        const components = this.monthlyPerformanceComponentsForRecords(group);
        byGroup.set(group, components);
        return components;
      })
      .filter(
        (components): components is { earned: number; possible: number } =>
          !!components
      );

    this.logicalEmployeeGroupsByRepresentativeKey.forEach((group, key) => {
      const components = byGroup.get(group);
      if (components) {
        this.monthlyPerformanceByRepresentativeKey.set(key, components);
      }
    });

    const recordsByOwner = new Map<string, Employee[]>();
    const records = this.allEmployeesAll?.length
      ? this.allEmployeesAll
      : this.allEmployees;
    records.forEach((employee) => {
      if (!employee?.uid) return;
      const ownerUid = this.employeeOwnerUid(employee);
      if (!ownerUid) return;
      const ownerRecords = recordsByOwner.get(ownerUid) || [];
      ownerRecords.push(employee);
      recordsByOwner.set(ownerUid, ownerRecords);
    });

    recordsByOwner.forEach((ownerRecords, ownerUid) => {
      if (!summarizeLogicalEmployeePoints(ownerRecords, this.givenMonth, this.givenYear).complete) return;
      const validComponents = this.buildLogicalEmployeeGroups(ownerRecords)
        .map((group) => this.monthlyPerformanceComponentsForRecords(group))
        .filter(
          (components): components is { earned: number; possible: number } =>
            !!components
        );
      const possible = validComponents.reduce(
        (sum, components) => sum + components.possible,
        0
      );
      if (!Number.isFinite(possible) || possible <= 0) return;
      const earned = validComponents.reduce(
        (sum, components) => sum + components.earned,
        0
      );
      if (Number.isFinite(earned)) {
        this.monthlyPerformanceByOwner.set(ownerUid, { earned, possible });
      }
    });
  }

  private monthlyPerformanceComponentsForRecords(
    records: Employee[]
  ): { earned: number; possible: number } | null {
    const summary = summarizeLogicalEmployeePoints(this.orderedPerformanceRecords(records), this.givenMonth, this.givenYear);
    if (!summary.complete) this.habitualPerformanceIncomplete = true;
    return summary.percent !== null ? {earned: summary.earned, possible: summary.possible} : null;
  }

  private orderedPerformanceRecords(records: Employee[]): Employee[] {
    const priority = (employee: Employee): number => {
      const active = this.isActiveRankingEmployee(employee) ? 100 : 0;
      const rotation = employee.isRotation ? 50 : 0;
      const copiedIdentity =
        employee.canonicalEmployeeId &&
        employee.canonicalEmployeeId !== employee.uid
          ? 25
          : 0;
      return active + rotation + copiedIdentity;
    };
    return [...records].sort((first, second) => {
      const scoreDifference = priority(second) - priority(first);
      if (scoreDifference !== 0) return scoreDifference;
      return this.employeeRecordKey(first).localeCompare(
        this.employeeRecordKey(second)
      );
    });
  }

  private logicalRepresentativeForRecord(
    employee: Employee
  ): Employee | undefined {
    return this.logicalRepresentativeByRecordKey.get(
      this.employeeRecordKey(employee)
    );
  }

  private aggregatePaymentTotalsByLogicalEmployee(
    everyone: Employee[],
    totalsByRecordKey: ReadonlyMap<
      string,
      { total: number; count: number; ownerUid: string; status: string }
    >
  ): Map<string, { total: number; count: number }> {
    const adjusted = new Map<string, { total: number; count: number }>();

    const addToRecipient = (
      recipient: Employee,
      total: number,
      count: number
    ) => {
      const recipientKey = this.employeeRecordKey(recipient);
      const current = adjusted.get(recipientKey) || { total: 0, count: 0 };
      current.total += Number(total) || 0;
      current.count += Number(count) || 0;
      adjusted.set(recipientKey, current);
    };

    for (const employee of everyone) {
      const meta = totalsByRecordKey.get(this.employeeRecordKey(employee));
      if (!meta) continue;

      const logicalRepresentative =
        this.logicalRepresentativeForRecord(employee);
      if (logicalRepresentative) {
        addToRecipient(logicalRepresentative, meta.total, meta.count);
        continue;
      }

      if (this.isActiveRankingEmployee(employee)) continue;
      const fallbackRecipient = this.resolveRecipientForTotals(
        employee,
        meta.ownerUid
      );
      if (fallbackRecipient) {
        addToRecipient(fallbackRecipient, meta.total, meta.count);
      }
    }

    // Keep a stable zero row for every displayed logical employee.
    this.allEmployees.forEach((employee) => {
      const key = this.employeeRecordKey(employee);
      if (!adjusted.has(key)) adjusted.set(key, { total: 0, count: 0 });
    });

    return adjusted;
  }

  private isSameEmployeeIdentity(
    first?: Employee | null,
    second?: Employee | null
  ): boolean {
    if (!first || !second) return false;

    const firstPaymentCode = String(first.paymentCode || '').trim();
    const secondPaymentCode = String(second.paymentCode || '').trim();
    if (
      firstPaymentCode &&
      secondPaymentCode &&
      firstPaymentCode === secondPaymentCode
    ) {
      return true;
    }

    const firstPhone = this.normalizePhone(first.phoneNumber);
    const secondPhone = this.normalizePhone(second.phoneNumber);
    if (firstPhone && secondPhone && firstPhone === secondPhone) {
      return true;
    }

    const firstName = this.normalizeEmployeeName(first);
    const secondName = this.normalizeEmployeeName(second);
    return !!firstName && !!secondName && firstName === secondName;
  }

  private findRotationRecipientForTotals(
    donor: Employee,
    ownerUid: string
  ): Employee | undefined {
    return this.allEmployees.find((candidate: any) => {
      if (!candidate?.uid || candidate.uid === donor?.uid) {
        return false;
      }

      const candidateOwnerUid =
        candidate?.tempUser?.uid || this.auth.currentUser.uid;
      if (candidateOwnerUid === ownerUid) {
        return false;
      }

      const candidateStatus = String(candidate.status || '')
        .trim()
        .toLowerCase();
      const candidateEligible =
        candidateStatus === 'travaille' ||
        candidateStatus === 'transféré' ||
        candidateStatus === 'transfere';
      if (!candidateEligible) {
        return false;
      }

      if (!candidate.isRotation || candidate.rotationSourceLocationId !== ownerUid) {
        return false;
      }

      return this.isSameEmployeeIdentity(donor, candidate);
    });
  }

  private resolveRecipientForTotals(
    donor: Employee,
    ownerUid: string
  ): Employee | undefined {
    return (
      this.findRotationRecipientForTotals(donor, ownerUid) ||
      this.findRecipientForTotals(ownerUid)
    );
  }

  private findRecipientForTotals(ownerUid: string): Employee | undefined {
    const eligible = this.allEmployees.filter((r: any) => {
      const sameOwner =
        (r?.tempUser?.uid || this.auth.currentUser.uid) === ownerUid;
      const working = (r.status || '') === 'Travaille';
      const roleOk = this.allowedRecipientRoles.includes(
        this.normalizeRole(r.role)
      );
      return sameOwner && working && roleOk;
    });

    const manager = eligible.find(
      (e) => this.normalizeRole(e.role) === 'manager'
    );
    if (manager) return manager;

    const agentMarketing = eligible.find(
      (e) => this.normalizeRole(e.role) === 'agent marketing'
    );
    if (agentMarketing) return agentMarketing;

    return eligible.find((e) => this.normalizeRole(e.role) === 'agent');
  }

  private async loadMonthlyTotalsForEmployees() {
    if (!this.allEmployees?.length) {
      this.logDebug(
        'loadMonthlyTotalsForEmployees() skipped because no active employees are available.'
      );
      return;
    }
    this.logDebug('loadMonthlyTotalsForEmployees() triggered', {
      activeCount: this.allEmployees.length,
      allKnownCount: this.allEmployeesAll?.length ?? 0,
      month: this.givenMonth,
      year: this.givenYear,
    });
    this.loadingMonthly = true;
    const monthKeys = this.dayKeysForMonth(this.givenMonth, this.givenYear);
    const placementSnapshot = this.beginPaymentPlacementHistory('month', monthKeys);

    try {
      const everyone = (
        this.allEmployeesAll?.length ? this.allEmployeesAll : this.allEmployees
      ) as any[];

      // 1) collect raw per-employee monthly totals
      const paymentRecords = await this.paymentTotalsForDays(monthKeys, everyone);
      const monthTotalsByRecordKey = new Map<
        string,
        { total: number; count: number; ownerUid: string; status: string }
      >();

      await Promise.all(
        everyone.map(async (e) => {
          if (!e?.uid) return;
          const ownerUid = e?.tempUser?.uid || this.auth.currentUser.uid;

          let sumTotal = 0;
          let sumCount = 0;
          await Promise.all(
            monthKeys.map(async (k) => {
              const { total, count } =
                paymentRecords.get(`${ownerUid}|${e.uid}|${k}`) || { total: 0, count: 0 };
              placementSnapshot.records.get(k)!.set(this.employeeRecordKey(e), {
                total, count, ownerUid, status: e.status || 'Travaille',
              });
              sumTotal += Number(total || 0);
              sumCount += Number(count || 0);
            })
          );

          monthTotalsByRecordKey.set(this.employeeRecordKey(e), {
            total: sumTotal,
            count: sumCount,
            ownerUid,
            status: e.status || 'Travaille',
          });
        })
      );
      this.logDebug('Monthly totals fetched', {
        employees: monthTotalsByRecordKey.size,
        daysCount: monthKeys.length,
      });
      this.commitPaymentPlacementHistory('month', placementSnapshot);
      if (placementSnapshot.requestId !== this.paymentPlacementRequests.month || placementSnapshot.roster !== this.placementRosterKey()) return;

      // 2) aggregate every physical employee exactly once, even when source
      // and rotation documents both have payment activity during the month.
      const adjusted = this.aggregatePaymentTotalsByLogicalEmployee(
        everyone,
        monthTotalsByRecordKey
      );

      // 3) write back to displayed logical employees and sort
      this.allEmployees.forEach((e: any) => {
        const a = adjusted.get(this.employeeRecordKey(e)) || {
          total: 0,
          count: 0,
        };
        e._monthTotal = a.total;
        e._monthCount = a.count;
        const usd = this.compute.convertCongoleseFrancToUsDollars(
          String(a.total ?? 0)
        );
        e._monthTotalUsd = usd === '' ? 0 : usd;
      });

      this.allEmployees.sort((a: any, b: any) => {
        const ta = Number(a._monthTotal || 0),
          tb = Number(b._monthTotal || 0);
        if (tb !== ta) return tb - ta;
        const ca = Number(a._monthCount || 0),
          cb = Number(b._monthCount || 0);
        if (cb !== ca) return cb - ca;
        const an = `${a.firstName ?? ''} ${a.lastName ?? ''}`.trim();
        const bn = `${b.firstName ?? ''} ${b.lastName ?? ''}`.trim();
        return an.localeCompare(bn);
      });

      // 5) show only those who actually have > 0 this month
      this.paidEmployeesMonth = this.allEmployees.filter(
        (e: any) => Number(e._monthTotal || 0) > 0
      );
      this.logDebug('Monthly totals computed', {
        paidCount: this.paidEmployeesMonth.length,
      });
    } catch (error) {
      console.error('Failed to load monthly totals', error);
      if (placementSnapshot.requestId === this.paymentPlacementRequests.month) this.paidEmployeesMonth = [];
    } finally {
      if (placementSnapshot.requestId === this.paymentPlacementRequests.month) this.loadingMonthly = false;
    }
  }

  /**
   * Check if employee has best team trophies
   */
  hasBestTeamTrophy(employee: Employee): boolean {
    return !!(employee.bestTeamTrophies && employee.bestTeamTrophies.length > 0);
  }

  /**
   * Check if employee has best employee trophies
   */
  hasBestEmployeeTrophy(employee: Employee): boolean {
    return !!(employee.bestEmployeeTrophies && employee.bestEmployeeTrophies.length > 0);
  }

  /**
   * Get formatted trophy date string
   */
  getTrophyDate(trophy: Trophy): string {
    if (!trophy || !trophy.month || !trophy.year) return '';
    const monthNames = [
      'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
      'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
    ];
    const monthIndex = parseInt(trophy.month, 10) - 1;
    const monthName = monthIndex >= 0 && monthIndex < 12 ? monthNames[monthIndex] : trophy.month;
    return `${monthName} ${trophy.year}`;
  }

  /**
   * Get all team trophies for an employee
   */
  getTeamTrophies(employee: Employee): Trophy[] {
    return employee.bestTeamTrophies || [];
  }

  /**
   * Get all employee trophies for an employee
   */
  getEmployeeTrophies(employee: Employee): Trophy[] {
    return employee.bestEmployeeTrophies || [];
  }

  /**
   * Open trophy modal
   */
  openTrophyModal(employee: Employee, type: TrophyModalType): void {
    this.trophyModalEmployee = employee;
    this.trophyModalType = type;
    this.trophyModalVisible = true;
  }

  /**
   * Close trophy modal
   */
  closeTrophyModal(): void {
    this.trophyModalVisible = false;
    this.trophyModalType = null;
    this.trophyModalEmployee = null;
  }

  openEmployeeModal(employee: Employee): void {
    this.employeeModalEmployee = employee;
    this.employeeModalVisible = true;
  }

  closeEmployeeModal(): void {
    this.employeeModalVisible = false;
    this.employeeModalEmployee = null;
  }

  employeeInitials(employee?: Employee | null): string {
    const first = (employee?.firstName || '').trim();
    const last = (employee?.lastName || '').trim();
    const a = first ? first[0] : '';
    const b = last ? last[0] : '';
    return (a + b || '•').toUpperCase();
  }

  /**
   * Get trophies for modal display
   */
  getModalTrophies(): Trophy[] {
    if (!this.trophyModalType || !this.trophyModalEmployee) return [];
    return this.getModalTrophyEntries().map((entry) => entry.trophy);
  }

  get modalTotalTrophyCount(): number {
    return this.modalTeamTrophyCount + this.modalEmployeeTrophyCount;
  }

  get modalTeamTrophyCount(): number {
    return this.trophyModalEmployee?.bestTeamTrophies?.length || 0;
  }

  get modalEmployeeTrophyCount(): number {
    return this.trophyModalEmployee?.bestEmployeeTrophies?.length || 0;
  }

  get selectedTrophyModalEmployeeName(): string {
    return this.formatRankingEmployeeName(this.trophyModalEmployee);
  }

  getModalTrophyEntries(): TrophyModalEntry[] {
    if (!this.trophyModalType || !this.trophyModalEmployee) return [];

    const teamEntries = (this.trophyModalEmployee.bestTeamTrophies || []).map(
      (trophy) => ({ trophy, type: 'team' as const })
    );
    const employeeEntries = (
      this.trophyModalEmployee.bestEmployeeTrophies || []
    ).map((trophy) => ({ trophy, type: 'employee' as const }));

    const entries =
      this.trophyModalType === 'team'
        ? teamEntries
        : this.trophyModalType === 'employee'
        ? employeeEntries
        : [...teamEntries, ...employeeEntries];

    return entries.sort(
      (a, b) => this.trophySortValue(b.trophy) - this.trophySortValue(a.trophy)
    );
  }

  /**
   * Get modal title
   */
  getModalTitle(): string {
    if (!this.trophyModalType) return '';
    if (this.trophyModalType === 'all') return 'Historique des trophées';
    return this.trophyModalType === 'team'
      ? 'Trophées Meilleure Équipe'
      : 'Trophées Meilleur Employé';
  }

  getTrophyEntryLabel(type: Exclude<TrophyModalType, 'all'>): string {
    return type === 'team' ? 'Meilleure Équipe' : 'Meilleur Employé';
  }

  getTrophyEntryClasses(type: Exclude<TrophyModalType, 'all'>): string {
    return type === 'team'
      ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
      : 'border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20';
  }

  getTrophyEntryBadgeClasses(type: Exclude<TrophyModalType, 'all'>): string {
    return type === 'team'
      ? 'bg-gradient-to-br from-emerald-500 to-teal-700'
      : 'bg-gradient-to-br from-amber-400 to-yellow-600';
  }

  private trophyHeatmapSourceEmployees(): Employee[] {
    const source = this.allEmployeesAll?.length
      ? this.allEmployeesAll
      : this.allEmployees || [];
    return dedupeTrophyHistoryEmployees(source);
  }

  employeePhotoUrl(employee?: Employee | null): string {
    return employee?.profilePicture?.downloadURL || '';
  }

  private buildTrophyHeatmapTiles(employees: Employee[]): TrophyHeatmapTile[] {
    const tiles = employees
      .map((employee) => {
        const teamCount = employee.bestTeamTrophies?.length || 0;
        const employeeCount = employee.bestEmployeeTrophies?.length || 0;
        const total = teamCount + employeeCount;
        const latest = this.latestTrophyEntry(employee);
        return {
          employee,
          name: this.formatRankingEmployeeName(employee),
          initials: this.employeeInitials(employee),
          photoUrl: this.employeePhotoUrl(employee),
          total,
          teamCount,
          employeeCount,
          latestLabel: latest ? this.getTrophyDate(latest.trophy) : '',
          latestTypeLabel: latest ? this.getTrophyEntryLabel(latest.type) : '',
          colorClass: this.trophyHeatmapColorClass(teamCount, employeeCount, total),
          layoutStyle: {},
        };
      })
      .filter((tile) => tile.total > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

    const rects = this.buildTrophyTreemapRects(
      tiles.map((tile) => tile.total)
    );
    return tiles.map((tile, index) => ({
      ...tile,
      layoutStyle: this.trophyRectStyle(rects[index]),
    }));
  }

  private trophyHeatmapColorClass(
    teamCount: number,
    employeeCount: number,
    total: number
  ): string {
    if (total >= 10) return 'trophy-tile--elite';
    if (employeeCount > teamCount) return 'trophy-tile--employee';
    if (teamCount > employeeCount) return 'trophy-tile--team';
    return 'trophy-tile--balanced';
  }

  private latestTrophyEntry(employee: Employee): TrophyModalEntry | null {
    const entries: TrophyModalEntry[] = [
      ...(employee.bestTeamTrophies || []).map((trophy) => ({
        trophy,
        type: 'team' as const,
      })),
      ...(employee.bestEmployeeTrophies || []).map((trophy) => ({
        trophy,
        type: 'employee' as const,
      })),
    ];
    if (!entries.length) return null;
    return entries.sort(
      (a, b) => this.trophySortValue(b.trophy) - this.trophySortValue(a.trophy)
    )[0];
  }

  private trophyListSignature(trophies?: Trophy[]): string {
    return (trophies || [])
      .map((trophy) => `${trophy.month || ''}-${trophy.year || ''}`)
      .sort()
      .join(',');
  }

  private buildTrophyTreemapRects(weights: number[]): TrophyHeatmapRect[] {
    const rects: TrophyHeatmapRect[] = weights.map(() => ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }));
    const items = weights.map((weight, index) => ({
      index,
      weight: Math.max(weight, 1),
    }));

    this.partitionTrophyTreemap(items, { x: 0, y: 0, width: 100, height: 100 }, rects);
    return rects;
  }

  private partitionTrophyTreemap(
    items: Array<{ index: number; weight: number }>,
    rect: TrophyHeatmapRect,
    output: TrophyHeatmapRect[]
  ): void {
    if (!items.length) return;
    if (items.length === 1) {
      output[items[0].index] = rect;
      return;
    }

    const total = items.reduce((sum, item) => sum + item.weight, 0);
    const target = total / 2;
    let splitIndex = 1;
    let running = items[0].weight;

    for (let index = 1; index < items.length - 1; index++) {
      const next = running + items[index].weight;
      if (Math.abs(target - next) > Math.abs(target - running)) break;
      running = next;
      splitIndex = index + 1;
    }

    const first = items.slice(0, splitIndex);
    const second = items.slice(splitIndex);
    const firstWeight = first.reduce((sum, item) => sum + item.weight, 0);
    const ratio = total > 0 ? firstWeight / total : 0.5;

    if (rect.width >= rect.height) {
      const firstWidth = rect.width * ratio;
      this.partitionTrophyTreemap(
        first,
        { ...rect, width: firstWidth },
        output
      );
      this.partitionTrophyTreemap(
        second,
        {
          x: rect.x + firstWidth,
          y: rect.y,
          width: rect.width - firstWidth,
          height: rect.height,
        },
        output
      );
    } else {
      const firstHeight = rect.height * ratio;
      this.partitionTrophyTreemap(
        first,
        { ...rect, height: firstHeight },
        output
      );
      this.partitionTrophyTreemap(
        second,
        {
          x: rect.x,
          y: rect.y + firstHeight,
          width: rect.width,
          height: rect.height - firstHeight,
        },
        output
      );
    }
  }

  private trophyRectStyle(rect: TrophyHeatmapRect): Record<string, string> {
    return {
      left: `${rect.x}%`,
      top: `${rect.y}%`,
      width: `${rect.width}%`,
      height: `${rect.height}%`,
    };
  }

  private trophySortValue(trophy: Trophy): number {
    const year = Number(trophy?.year || 0);
    const month = Number(trophy?.month || 0);
    return year * 100 + month;
  }

  /** ---------- Employee Management Section ---------- */
  toggleEmployeeManagementSection(): void {
    this.showEmployeeManagementSection = !this.showEmployeeManagementSection;
  }

  private initializeGlobalFoundationRuleDefaults(employees: Employee[]): void {
    if (this.globalFoundationRuleInitialized) {
      return;
    }

    const currentUser = this.auth.currentUser || {};
    const source =
      this.hasCompleteFoundationRule(currentUser) &&
      Number.isFinite(Number(currentUser.foundationAttendanceRequiredDays))
        ? currentUser
        : employees.find((employee) => this.hasCompleteFoundationRule(employee));

    if (source) {
      this.globalFoundationRuleRequiredDays = Number(
        (source as any).foundationAttendanceRequiredDays
      );
      this.globalFoundationRuleStartMonth = Number(
        (source as any).foundationAttendanceRuleStartMonth
      );
      this.globalFoundationRuleStartYear = Number(
        (source as any).foundationAttendanceRuleStartYear
      );
    } else {
      this.globalFoundationRuleRequiredDays = 20;
      this.globalFoundationRuleStartMonth = this.currentMonth;
      this.globalFoundationRuleStartYear = this.year;
    }

    this.globalFoundationRuleInitialized = true;
  }

  private hasCompleteFoundationRule(source: any): boolean {
    const requiredDays = Number(source?.foundationAttendanceRequiredDays);
    const month = Number(source?.foundationAttendanceRuleStartMonth);
    const year = Number(source?.foundationAttendanceRuleStartYear);
    return (
      Number.isInteger(requiredDays) &&
      requiredDays >= 1 &&
      requiredDays <= 31 &&
      Number.isInteger(month) &&
      month >= 1 &&
      month <= 12 &&
      Number.isInteger(year) &&
      year >= 2000 &&
      year <= 2100
    );
  }

  get globalFoundationRuleYearOptions(): number[] {
    const years = new Set<number>([
      this.year - 1,
      this.year,
      this.year + 1,
      this.year + 2,
      ...this.yearsList,
    ]);

    const selectedYear = Number(this.globalFoundationRuleStartYear);
    if (Number.isInteger(selectedYear)) {
      years.add(selectedYear);
    }

    return Array.from(years)
      .filter((year) => Number.isInteger(year) && year >= 2000 && year <= 2100)
      .sort((a, b) => b - a);
  }

  get globalFoundationRuleStartLabel(): string {
    const month = Number(this.globalFoundationRuleStartMonth);
    const year = Number(this.globalFoundationRuleStartYear);
    if (
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(year) ||
      year < 2000 ||
      year > 2100
    ) {
      return 'Non configuré';
    }

    return `${this.time.monthFrenchNames?.[month - 1] || `Mois ${month}`} ${year}`;
  }

  get globalFoundationRuleEmployeeCount(): number {
    return this.uniqueFoundationRuleTargets().length;
  }

  get sortedBudgetTeams(): User[] {
    return [...(this.allUsers || [])].sort((a, b) =>
      this.getBudgetTeamLabel(a).localeCompare(this.getBudgetTeamLabel(b))
    );
  }

  get selectedBudgetTeam(): User | undefined {
    return (this.allUsers || []).find(
      (user) => user.uid === this.selectedBudgetTeamId
    );
  }

  get selectedBudgetAmount(): number {
    return this.getBudgetAmount(this.selectedBudgetTeam);
  }

  get averageBudgetManagerPerformance(): number {
    const performances = this.sortedBudgetTeams
      .map((team) => this.getTeamManagerPerformance(team))
      .filter((value) => value > 0);
    if (!performances.length) return 0;
    const total = performances.reduce((sum, value) => sum + value, 0);
    return this.compute.roundNumber(total / performances.length);
  }

  get totalBudgetAmount(): number {
    return this.sortedBudgetTeams.reduce(
      (sum, team) => sum + this.getBudgetAmount(team),
      0
    );
  }

  get totalProjectedBudgetAmount(): number {
    return this.sortedBudgetTeams.reduce(
      (sum, team) => sum + this.getProjectedBudgetAmount(team),
      0
    );
  }

  get totalRecommendedBudgetAmount(): number {
    return this.sortedBudgetTeams.reduce(
      (sum, team) => sum + this.getRecommendedBudgetAmount(team),
      0
    );
  }

  get budgetFormulaTeamsToUpdateCount(): number {
    return this.getBudgetFormulaUpdates().length;
  }

  get budgetFormulaTeamsSkippedCount(): number {
    return this.sortedBudgetTeams.length - this.budgetFormulaTeamsToUpdateCount;
  }

  toggleBudgetSection(): void {
    this.budgetSectionOpen = !this.budgetSectionOpen;
    if (this.budgetSectionOpen) {
      this.budgetViewMode = 'all';
    }
  }

  private initializeBudgetTeamSelection(): void {
    if (!this.allUsers?.length) {
      this.selectedBudgetTeamId = '';
      return;
    }

    const selectedStillExists = this.allUsers.some(
      (user) => user.uid === this.selectedBudgetTeamId
    );
    if (selectedStillExists) {
      return;
    }

    const currentUserId = this.auth.currentUser?.uid;
    const currentTeam = this.allUsers.find((user) => user.uid === currentUserId);
    this.selectedBudgetTeamId = currentTeam?.uid || this.allUsers[0]?.uid || '';
  }

  setBudgetViewMode(mode: 'selected' | 'all'): void {
    this.budgetViewMode = mode;
    this.selectedBudgetMessage = '';
    if (mode === 'selected') {
      this.initializeBudgetTeamSelection();
    }
  }

  onBudgetTeamChange(): void {
    this.selectedBudgetMessage = '';
    this.selectedBudgetInput = '';
  }

  selectBudgetTeam(userId?: string): void {
    if (!userId) return;
    this.selectedBudgetTeamId = userId;
    this.budgetViewMode = 'selected';
    this.onBudgetTeamChange();
  }

  getBudgetTeamLabel(user?: User): string {
    if (!user) return 'Equipe inconnue';
    return (
      [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
      user.email ||
      user.uid ||
      'Equipe inconnue'
    );
  }

  getTransportReceiptTeamLabel(user?: User): string {
    return this.getBudgetTeamLabel(user);
  }

  getTransportReceiptTeamInitials(user?: User): string {
    const label = this.getTransportReceiptTeamLabel(user);
    const initials = label
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('');
    return initials || 'EQ';
  }

  get transportReceiptTeams(): User[] {
    const teams = this.sortedBudgetTeams;
    if (teams.length) return teams;
    return this.auth.currentUser?.uid ? [this.auth.currentUser as User] : [];
  }

  get filteredTransportReceiptTeams(): User[] {
    const query = this.transportReceiptLocationSearchText.trim().toLowerCase();
    if (!query) return this.transportReceiptTeams;

    return this.transportReceiptTeams.filter((team) =>
      [
        this.getTransportReceiptTeamLabel(team),
        team?.email || '',
        team?.uid || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query)
    );
  }

  selectTransportReceiptTeam(team?: User): void {
    if (!team?.uid) return;
    this.selectedTransportReceiptTeamId = team.uid;
  }

  isSelectedTransportReceiptTeam(team?: User): boolean {
    return !!team?.uid && team.uid === this.selectedTransportReceiptTeamId;
  }

  private initializeTransportReceiptTeamSelection(): void {
    const teams = this.transportReceiptTeams;
    if (!teams.length) {
      this.selectedTransportReceiptTeamId = '';
      return;
    }

    const selectedStillExists = teams.some(
      (team) => team.uid === this.selectedTransportReceiptTeamId
    );
    if (selectedStillExists) return;

    const currentUserId = this.auth.currentUser?.uid;
    const currentTeam = teams.find((team) => team.uid === currentUserId);
    this.selectedTransportReceiptTeamId =
      currentTeam?.uid || teams[0]?.uid || '';
  }

  private loadTransportReceiptsForTeams(): void {
    this.transportReceiptSubs.forEach((sub) => sub.unsubscribe());
    this.transportReceiptSubs = [];
    this.transportReceiptsByTeam = {};

    const teams = this.transportReceiptTeams.filter((team) => !!team?.uid);
    teams.forEach((team) => {
      const ownerUid = team.uid!;
      const sub = this.afs
        .collection(`users/${ownerUid}/transportReceipts`, (ref) =>
          ref.orderBy('ts', 'desc').limit(2)
        )
        .snapshotChanges()
        .subscribe((snaps) => {
          const teamLabel = this.getTransportReceiptTeamLabel(team);
          this.transportReceiptsByTeam = {
            ...this.transportReceiptsByTeam,
            [ownerUid]: snaps.map((snap) => {
              const data = snap.payload.doc.data() as any;
              const ts = Number(data?.ts) || 0;
              return {
                docId: snap.payload.doc.id,
                ownerUid,
                teamLabel,
                url: data?.url || '',
                ts,
                frenchDate: ts
                  ? this.time.formatEpochLongFr(ts)
                  : 'Date inconnue',
                amount: Number(data?.amount ?? 0) || 0,
              };
            }),
          };
        });
      this.transportReceiptSubs.push(sub);
    });
  }

  filteredTransportReceiptsForTeam(team: User): TeamTransportReceipt[] {
    const ownerUid = team?.uid || '';
    const receipts = this.transportReceiptsByTeam[ownerUid] || [];
    return receipts.slice(0, 2);
  }

  trackTransportReceiptByDocId(
    _index: number,
    receipt: TeamTransportReceipt
  ): string {
    return `${receipt.ownerUid}-${receipt.docId}`;
  }

  openTransportReceiptForUpdate(receipt: TeamTransportReceipt): void {
    if (!this.auth.isAdmin || !receipt?.ownerUid || !receipt?.docId) return;
    this.transportReceiptReplaceTarget = {
      ownerUid: receipt.ownerUid,
      docId: receipt.docId,
    };
    const input = document.getElementById(
      'teamTransportReceiptReplaceInput'
    ) as HTMLInputElement | null;
    input?.click();
  }

  async onTransportReceiptUpload(files: FileList | null): Promise<void> {
    if (!this.auth.isAdmin || !files?.length || this.transportReceiptUploading) {
      return;
    }

    const ownerUid = this.selectedTransportReceiptTeamId;
    if (!ownerUid) {
      alert('Choisissez une équipe avant de joindre un reçu.');
      return;
    }

    const amount = Number(this.newTransportReceiptAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Entrez un montant valide avant d’envoyer le reçu.');
      return;
    }

    const file = files.item(0);
    if (!file) return;
    if (!this.isAcceptedTransportReceiptFile(file)) return;

    const id = this.afs.createId();
    const fileToUpload = await this.prepareTransportReceiptFile(file);
    if (!fileToUpload) return;

    this.transportReceiptUploading = true;
    try {
      const path = `transportReceipts/${ownerUid}/${id}`;
      const task = await this.storage.upload(path, fileToUpload);
      const url = await task.ref.getDownloadURL();
      await this.afs
        .doc(`users/${ownerUid}/transportReceipts/${id}`)
        .set({
          url,
          ts: Date.now(),
          amount,
          type: fileToUpload.type || file.type || 'application/octet-stream',
          createdBy: this.auth.currentUser?.uid || 'unknown',
        });
      this.newTransportReceiptAmount = null;
      alert('Reçu ajouté avec succès.');
    } catch (error) {
      console.error("Erreur lors de l'ajout du reçu transport", error);
      alert('Échec de l’envoi — réessayez.');
    } finally {
      this.transportReceiptUploading = false;
    }
  }

  async onTransportReceiptReplace(files: FileList | null): Promise<void> {
    const target = this.transportReceiptReplaceTarget;
    if (!this.auth.isAdmin || !files?.length || !target) return;

    const file = files.item(0);
    if (!file) return;
    if (!this.isAcceptedTransportReceiptFile(file)) return;

    const fileToUpload = await this.prepareTransportReceiptFile(file);
    if (!fileToUpload) return;

    this.transportReceiptSavingKey = `${target.ownerUid}-${target.docId}`;
    try {
      const path = `transportReceipts/${target.ownerUid}/${target.docId}`;
      const upload = await this.storage.upload(path, fileToUpload);
      const url = await upload.ref.getDownloadURL();
      await this.afs
        .doc(`users/${target.ownerUid}/transportReceipts/${target.docId}`)
        .update({
          url,
          type: fileToUpload.type || file.type || 'application/octet-stream',
          updatedAt: Date.now(),
          updatedBy: this.auth.currentUser?.uid || 'unknown',
        });
      alert('Reçu mis à jour.');
    } catch (error) {
      console.error('Erreur lors du remplacement du reçu transport', error);
      alert('Impossible de remplacer le reçu — réessayez.');
    } finally {
      this.transportReceiptSavingKey = '';
      this.transportReceiptReplaceTarget = null;
    }
  }

  async updateTransportReceiptAmount(
    receipt: TeamTransportReceipt
  ): Promise<void> {
    if (!this.auth.isAdmin || !receipt?.ownerUid || !receipt?.docId) return;

    const amount = Number(receipt.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Montant invalide.');
      return;
    }

    const key = `${receipt.ownerUid}-${receipt.docId}`;
    this.transportReceiptSavingKey = key;
    try {
      await this.afs
        .doc(`users/${receipt.ownerUid}/transportReceipts/${receipt.docId}`)
        .update({
          amount,
          updatedAt: Date.now(),
          updatedBy: this.auth.currentUser?.uid || 'unknown',
        });
    } catch (error) {
      console.error('Erreur lors de la mise à jour du montant', error);
      alert('Erreur lors de la mise à jour du montant.');
    } finally {
      if (this.transportReceiptSavingKey === key) {
        this.transportReceiptSavingKey = '';
      }
    }
  }

  async deleteTransportReceipt(receipt: TeamTransportReceipt): Promise<void> {
    if (!this.auth.isAdmin || !receipt?.ownerUid || !receipt?.docId) return;
    if (!confirm('Supprimer définitivement cette entrée et son reçu ?')) return;

    const key = `${receipt.ownerUid}-${receipt.docId}`;
    this.transportReceiptSavingKey = key;
    try {
      const storageRef = this.storage.ref(
        `transportReceipts/${receipt.ownerUid}/${receipt.docId}`
      );
      try {
        await storageRef.delete().toPromise();
      } catch (error: any) {
        if (error?.code !== 'storage/object-not-found') throw error;
      }

      await this.afs
        .doc(`users/${receipt.ownerUid}/transportReceipts/${receipt.docId}`)
        .delete();
      alert('Entrée supprimée.');
    } catch (error) {
      console.error('Erreur lors de la suppression du reçu transport', error);
      alert("Impossible de supprimer l'entrée — réessayez.");
    } finally {
      if (this.transportReceiptSavingKey === key) {
        this.transportReceiptSavingKey = '';
      }
    }
  }

  transportReceiptIsSaving(receipt: TeamTransportReceipt): boolean {
    return (
      this.transportReceiptSavingKey ===
      `${receipt.ownerUid}-${receipt.docId}`
    );
  }

  private isAcceptedTransportReceiptFile(file: File): boolean {
    const majorType = file.type.split('/')[0];
    if (majorType !== 'image' && file.type !== 'application/pdf') {
      alert('Seuls les fichiers image ou PDF sont acceptés.');
      return false;
    }
    if (file.size >= 5_000_000) {
      alert('Le fichier est trop grand (max 5MB).');
      return false;
    }
    return true;
  }

  private async prepareTransportReceiptFile(file: File): Promise<File | null> {
    if (file.type !== 'image/heic') return file;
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
      alert("Impossible de convertir l'image HEIC.");
      return null;
    }
  }

  getBudgetAmount(user?: User): number {
    const value = Number(user?.monthBudget);
    return Number.isFinite(value) ? value : 0;
  }

  getTeamManager(team?: User): Employee | undefined {
    if (!team?.uid) return undefined;

    const managers = (this.allEmployeesAll || []).filter((employee) => {
      const ownerUid = employee?.tempUser?.uid || this.auth.currentUser?.uid;
      return (
        ownerUid === team.uid &&
        this.normalizeRole(employee?.role).includes('manager')
      );
    });

    const activeManager = managers.find((employee) => {
      const status = this.normalizeRole(employee?.status);
      return (
        status === 'travaille' ||
        status === 'transféré' ||
        status === 'transfere'
      );
    });

    return activeManager || managers[0];
  }

  getTeamManagerName(team?: User): string {
    const manager = this.getTeamManager(team);
    const name = [manager?.firstName, manager?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();
    return name || 'Manager non trouvé';
  }

  getTeamManagerPerformance(team?: User): number {
    const manager = this.getTeamManager(team);
    const value = Number(manager?.performancePercentageMonth);
    return Number.isFinite(value) ? value : 0;
  }

  getProjectedBudgetAmount(team?: User): number {
    return scalePerformanceBudget(
      this.getTeamManagerPerformance(team) * 100000,
      this.auth.performanceBudgetProportionPercent
    );
  }

  get budgetPerformanceRateFc(): number {
    return scalePerformanceBudget(100000, this.auth.performanceBudgetProportionPercent);
  }

  getRecommendedBudgetAmount(team?: User): number {
    const projected = this.getProjectedBudgetAmount(team);
    if (this.budgetFormulaOverrideHigherBudgets) {
      return projected;
    }
    return Math.max(this.getBudgetAmount(team), projected);
  }

  getBudgetFormulaStatus(team?: User): string {
    const current = this.getBudgetAmount(team);
    const projected = this.getProjectedBudgetAmount(team);
    if (this.budgetFormulaOverrideHigherBudgets) {
      return current === projected ? 'Déjà aligné' : 'Sera remplacé';
    }
    if (current > projected) return 'Conservé';
    if (current === projected) return 'Déjà aligné';
    return 'À augmenter';
  }

  getBudgetFormulaStatusClass(team?: User): string {
    const status = this.getBudgetFormulaStatus(team);
    if (status === 'À augmenter' || status === 'Sera remplacé') {
      return 'text-emerald-700 dark:text-emerald-300';
    }
    if (status === 'Conservé') {
      return 'text-amber-700 dark:text-amber-300';
    }
    return 'text-slate-500 dark:text-slate-400';
  }

  getTeamManagerPerformanceClass(team?: User): string {
    const value = this.getTeamManagerPerformance(team);
    if (value >= 80) {
      return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300';
    }
    if (value >= 50) {
      return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-300';
    }
    if (value > 0) {
      return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-900/30 dark:text-rose-300';
    }
    return 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400';
  }

  trackBudgetTeamByUid(_index: number, team: User): string {
    return team.uid || `${team.email || 'team'}-${_index}`;
  }

  private getBudgetFormulaUpdates(): Array<{ userId: string; budget: number }> {
    return this.sortedBudgetTeams
      .map((team) => {
        const userId = team.uid || '';
        const projected = this.getProjectedBudgetAmount(team);
        const current = this.getBudgetAmount(team);
        const nextBudget = this.budgetFormulaOverrideHigherBudgets
          ? projected
          : Math.max(current, projected);
        return { userId, budget: nextBudget, current };
      })
      .filter(
        (item) =>
          !!item.userId &&
          Number.isFinite(item.budget) &&
          item.budget !== item.current
      )
      .map(({ userId, budget }) => ({ userId, budget }));
  }

  async applyBudgetFormulaToTeams(): Promise<void> {
    if (this.budgetFormulaSaving) return;

    const updates = this.getBudgetFormulaUpdates();
    if (!updates.length) {
      this.budgetFormulaMessage = 'Aucun budget à modifier.';
      return;
    }

    const confirmed = confirm(
      `Appliquer la formule Performance manager x ${this.budgetPerformanceRateFc.toLocaleString('fr-FR')} FC à ${updates.length} équipe${
        updates.length > 1 ? 's' : ''
      } ?`
    );
    if (!confirmed) return;

    this.budgetFormulaSaving = true;
    this.budgetFormulaMessage = '';
    try {
      await Promise.all(
        updates.map((update) =>
          this.auth.updateUserFieldForUserId(
            update.userId,
            'monthBudget',
            update.budget.toString()
          )
        )
      );

      const budgetByUserId = new Map(
        updates.map((update) => [update.userId, update.budget.toString()])
      );
      this.allUsers = this.allUsers.map((user) =>
        user.uid && budgetByUserId.has(user.uid)
          ? { ...user, monthBudget: budgetByUserId.get(user.uid) }
          : user
      );

      if (
        this.auth.currentUser?.uid &&
        budgetByUserId.has(this.auth.currentUser.uid)
      ) {
        this.auth.currentUser = {
          ...(this.auth.currentUser || {}),
          monthBudget: budgetByUserId.get(this.auth.currentUser.uid),
        };
      }

      this.budgetFormulaMessage = `Formule appliquée à ${updates.length} équipe${
        updates.length > 1 ? 's' : ''
      }.`;
    } catch (error) {
      console.error("Erreur lors de l'application de la formule budget", error);
      this.budgetFormulaMessage =
        "Impossible d'appliquer la formule à toutes les équipes.";
    } finally {
      this.budgetFormulaSaving = false;
    }
  }

  async saveSelectedTeamBudget(): Promise<void> {
    if (this.selectedBudgetSaving) return;
    if (!this.selectedBudgetTeamId) {
      alert('Choisissez une équipe.');
      return;
    }

    const value = Number(this.selectedBudgetInput);
    if (!Number.isFinite(value) || value < 0) {
      alert('Entrez un budget valide.');
      return;
    }

    const payload = value.toString();
    this.selectedBudgetSaving = true;
    this.selectedBudgetMessage = '';
    try {
      await this.auth.updateUserFieldForUserId(
        this.selectedBudgetTeamId,
        'monthBudget',
        payload
      );
      this.allUsers = this.allUsers.map((user) =>
        user.uid === this.selectedBudgetTeamId
          ? { ...user, monthBudget: payload }
          : user
      );
      if (this.auth.currentUser?.uid === this.selectedBudgetTeamId) {
        this.auth.currentUser = {
          ...(this.auth.currentUser || {}),
          monthBudget: payload,
        };
      }
      this.selectedBudgetInput = '';
      this.selectedBudgetMessage = 'Budget mis à jour.';
    } catch (error) {
      console.error("Erreur lors de la mise à jour du budget d'équipe", error);
      this.selectedBudgetMessage =
        "Impossible d'enregistrer le budget de cette équipe.";
    } finally {
      this.selectedBudgetSaving = false;
    }
  }

  private uniqueFoundationRuleTargets(): Array<{
    ownerUid: string;
    employee: Employee;
  }> {
    const map = new Map<string, { ownerUid: string; employee: Employee }>();
    (this.allEmployeesAll || []).forEach((employee) => {
      const ownerUid = employee?.tempUser?.uid || this.auth.currentUser?.uid;
      if (!ownerUid || !employee?.uid) {
        return;
      }
      map.set(`${ownerUid}-${employee.uid}`, { ownerUid, employee });
    });
    return Array.from(map.values());
  }

  async saveGlobalFoundationAttendanceRule(): Promise<void> {
    if (this.globalFoundationRuleSaving) {
      return;
    }

    const requiredDays = Number(this.globalFoundationRuleRequiredDays);
    const startMonth = Number(this.globalFoundationRuleStartMonth);
    const startYear = Number(this.globalFoundationRuleStartYear);

    if (!Number.isInteger(requiredDays) || requiredDays < 1 || requiredDays > 31) {
      alert('Entrez un nombre de jours présents entre 1 et 31.');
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
      alert('Choisissez le mois et l’année de début.');
      return;
    }

    const targets = this.uniqueFoundationRuleTargets();
    if (!targets.length) {
      alert('Aucun employé chargé pour appliquer cette règle.');
      return;
    }

    const confirmed = confirm(
      `Appliquer cette règle Compte Fondation à ${targets.length} employé${
        targets.length > 1 ? 's' : ''
      } ?\n\n${requiredDays} jours Présent à partir de ${this.globalFoundationRuleStartLabel}.`
    );
    if (!confirmed) {
      return;
    }

    const fields: Partial<Employee> = {
      foundationAttendanceRequiredDays: requiredDays,
      foundationAttendanceRuleStartMonth: startMonth,
      foundationAttendanceRuleStartYear: startYear,
    };
    const ownerIds = Array.from(
      new Set([
        ...targets.map((target) => target.ownerUid),
        this.auth.currentUser?.uid,
      ].filter((id): id is string => !!id))
    );

    this.globalFoundationRuleSaving = true;
    this.globalFoundationRuleMessage = '';
    try {
      await Promise.all([
        this.auth.updateUsersFieldBulk(
          ownerIds,
          'foundationAttendanceRequiredDays',
          requiredDays
        ),
        this.auth.updateUsersFieldBulk(
          ownerIds,
          'foundationAttendanceRuleStartMonth',
          startMonth
        ),
        this.auth.updateUsersFieldBulk(
          ownerIds,
          'foundationAttendanceRuleStartYear',
          startYear
        ),
        ...targets.map((target) =>
          this.data.updateEmployeeFieldsForUser(
            target.ownerUid,
            target.employee.uid!,
            fields
          )
        ),
      ]);

      this.auth.currentUser = {
        ...(this.auth.currentUser || {}),
        foundationAttendanceRequiredDays: requiredDays,
        foundationAttendanceRuleStartMonth: startMonth,
        foundationAttendanceRuleStartYear: startYear,
      };

      targets.forEach(({ employee }) => {
        employee.foundationAttendanceRequiredDays = requiredDays;
        employee.foundationAttendanceRuleStartMonth = startMonth;
        employee.foundationAttendanceRuleStartYear = startYear;
      });

      this.globalFoundationRuleMessage = `Règle appliquée à ${targets.length} employé${
        targets.length > 1 ? 's' : ''
      }.`;
    } catch (error) {
      console.error(
        'Erreur lors de la mise à jour globale de la règle Compte Fondation',
        error
      );
      this.globalFoundationRuleMessage =
        "Impossible d'appliquer la règle à tous les employés.";
    } finally {
      this.globalFoundationRuleSaving = false;
    }
  }

  /** ---------- Employee Transfer Feature ---------- */
  toggleEmployeeCopySection(): void {
    this.showEmployeeCopySection = !this.showEmployeeCopySection;
    if (this.showEmployeeCopySection && this.allEmployeesForCopy.length === 0) {
      this.loadAllEmployeesForCopy();
    }
  }

  private loadAllEmployeesForCopy(): void {
    this.allEmployeesForCopy = [];
    if (!this.allUsers?.length) {
      return;
    }

    let completedRequests = 0;
    const totalRequests = this.allUsers.length;

    this.allUsers.forEach((user) => {
      const sub = this.auth.getAllEmployeesGivenUser(user).subscribe(
        (employees) => {
          const employeeList: Employee[] = Array.isArray(employees)
            ? (employees as Employee[])
            : [];

          employeeList.forEach((employee) => {
            if (!employee?.uid) {
              return;
            }

            // Only include active employees
            const normalizedStatus = (employee.status || '')
              .toString()
              .trim()
              .toLowerCase();
            if (normalizedStatus !== 'travaille') {
              return;
            }

            const userLabel =
              user.firstName || user.lastName || user.email || 'Unknown';

            this.allEmployeesForCopy.push({
              employee,
              sourceUserId: user.uid!,
              sourceUserLabel: userLabel,
            });
          });

          // Sort by employee name
          this.allEmployeesForCopy.sort((a, b) => {
            const nameA = `${(a.employee.firstName || '').trim()} ${(
              a.employee.lastName || ''
            ).trim()}`
              .trim()
              .toLowerCase();
            const nameB = `${(b.employee.firstName || '').trim()} ${(
              b.employee.lastName || ''
            ).trim()}`
              .trim()
              .toLowerCase();
            return nameA.localeCompare(nameB);
          });

          completedRequests++;
          if (completedRequests === totalRequests) {
            sub.unsubscribe();
          }
        },
        (err) => {
          console.error('Error loading employees for copy:', err);
          completedRequests++;
          if (completedRequests === totalRequests) {
            sub.unsubscribe();
          }
        }
      );
      this.employeeCopySubs.push(sub);
    });
  }

  getEmployeeCopyDisplayLabel(item: {
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  }): string {
    const name = [
      item.employee.firstName,
      item.employee.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    return name
      ? `${name} – ${item.sourceUserLabel}`
      : `${item.sourceUserLabel} (${item.employee.uid})`;
  }

  async copyEmployeeToLocation(): Promise<void> {
    if (!this.selectedSourceEmployee) {
      alert('Veuillez sélectionner un employé à copier.');
      return;
    }

    if (!this.selectedTargetLocationUserId) {
      alert('Veuillez sélectionner une localisation de destination.');
      return;
    }

    if (
      this.selectedSourceEmployee.sourceUserId ===
      this.selectedTargetLocationUserId
    ) {
      alert(
        "L'employé est déjà dans cette localisation. Veuillez sélectionner une autre localisation."
      );
      return;
    }

    if (!this.transferType) {
      alert('Veuillez sélectionner le type de transfert (Rotation ou Affectation).');
      return;
    }

    const transferTypeLabel =
      this.transferType === 'rotation' ? 'Rotation' : 'Affectation';
    const transferTypeDescription =
      this.transferType === 'rotation'
        ? 'temporaire (rotation)'
        : 'définitive (affectation)';

    if (
      !confirm(
        `Êtes-vous sûr de vouloir transférer cet employé vers la nouvelle localisation ?\n\nType: ${transferTypeLabel} (${transferTypeDescription})\n\nLes clients ne seront pas copiés (spécifiques à la localisation).`
      )
    ) {
      return;
    }

    this.employeeCopyInProgress = true;
    this.employeeCopySuccess = false;
    this.employeeCopyError = '';

    try {
      await this.auth.copyEmployeeToLocation(
        this.selectedSourceEmployee.sourceUserId,
        this.selectedSourceEmployee.employee.uid!,
        this.selectedTargetLocationUserId,
        this.transferType === 'rotation'
      );

      this.employeeCopySuccess = true;
      this.employeeCopyError = '';

      // Reset selections
      this.selectedSourceEmployee = null;
      this.selectedTargetLocationUserId = null;
      this.transferType = null;

      // Reload employees list
      this.allEmployeesForCopy = [];
      this.loadAllEmployeesForCopy();

      setTimeout(() => {
        this.employeeCopySuccess = false;
      }, 5000);
    } catch (error: any) {
      console.error('Error copying employee:', error);
      this.employeeCopyError =
        error?.message ||
        "Une erreur s'est produite lors de la copie de l'employé.";
      this.employeeCopySuccess = false;
    } finally {
      this.employeeCopyInProgress = false;
    }
  }

  /** ---------- Employee Merge Feature ---------- */
  toggleEmployeeMergeSection(): void {
    this.showEmployeeMergeSection = !this.showEmployeeMergeSection;
    if (this.showEmployeeMergeSection && this.allEmployeesForMerge.length === 0) {
      this.loadAllEmployeesForMerge();
    }
  }

  private loadAllEmployeesForMerge(): void {
    this.allEmployeesForMerge = [];
    if (!this.allUsers?.length) {
      return;
    }

    // Use a Map to track employees by UID to avoid duplicates
    const employeeMap = new Map<
      string,
      {
        employee: Employee;
        sourceUserId: string;
        sourceUserLabel: string;
      }
    >();

    let completedRequests = 0;
    const totalRequests = this.allUsers.length;

    this.allUsers.forEach((user) => {
      const sub = this.auth.getAllEmployeesGivenUser(user).subscribe(
        (employees) => {
          const employeeList: Employee[] = Array.isArray(employees)
            ? (employees as Employee[])
            : [];

          employeeList.forEach((employee) => {
            if (!employee?.uid) {
              return;
            }

            // Only add if we haven't seen this UID before
            // If we have, keep the existing one (first occurrence wins)
            if (!employeeMap.has(employee.uid)) {
              const userLabel =
                user.firstName || user.lastName || user.email || 'Unknown';

              employeeMap.set(employee.uid, {
                employee,
                sourceUserId: user.uid!,
                sourceUserLabel: userLabel,
              });
            }
          });

          // Convert map to array and sort by employee name
          this.allEmployeesForMerge = Array.from(employeeMap.values()).sort(
            (a, b) => {
              const nameA = `${(a.employee.firstName || '').trim()} ${(
                a.employee.lastName || ''
              ).trim()}`
                .trim()
                .toLowerCase();
              const nameB = `${(b.employee.firstName || '').trim()} ${(
                b.employee.lastName || ''
              ).trim()}`
                .trim()
                .toLowerCase();
              return nameA.localeCompare(nameB);
            }
          );

          completedRequests++;
          if (completedRequests === totalRequests) {
            sub.unsubscribe();
          }
        },
        (err) => {
          console.error('Error loading employees for merge:', err);
          completedRequests++;
          if (completedRequests === totalRequests) {
            sub.unsubscribe();
          }
        }
      );
      this.employeeMergeSubs.push(sub);
    });
  }

  getEmployeeMergeDisplayLabel(item: {
    employee: Employee;
    sourceUserId: string;
    sourceUserLabel: string;
  }): string {
    const name = [
      item.employee.firstName,
      item.employee.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    
    const status = (item.employee.status || '')
      .toString()
      .trim()
      .toLowerCase();
    const statusLabel = status === 'travaille' ? '✓' : `[${status}]`;
    
    return name
      ? `${name} ${statusLabel} – ${item.sourceUserLabel}`
      : `${item.sourceUserLabel} (${item.employee.uid}) ${statusLabel}`;
  }

  async mergeEmployees(): Promise<void> {
    if (!this.selectedEmployeeA) {
      alert('Veuillez sélectionner l\'employé A (cible).');
      return;
    }

    if (!this.selectedEmployeeB) {
      alert('Veuillez sélectionner l\'employé B (source).');
      return;
    }

    if (this.selectedEmployeeA === this.selectedEmployeeB) {
      alert('Vous ne pouvez pas fusionner un employé avec lui-même.');
      return;
    }

    const employeeAName = [
      this.selectedEmployeeA.employee.firstName,
      this.selectedEmployeeA.employee.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim() || `Employé ${this.selectedEmployeeA.employee.uid}`;

    const employeeBName = [
      this.selectedEmployeeB.employee.firstName,
      this.selectedEmployeeB.employee.lastName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim() || `Employé ${this.selectedEmployeeB.employee.uid}`;

    if (
      !confirm(
        `Êtes-vous sûr de vouloir fusionner les informations de l'employé B dans l'employé A ?\n\n` +
        `Employé A (cible): ${employeeAName}\n` +
        `Employé B (source): ${employeeBName}\n\n` +
        `Les informations de l'employé B seront fusionnées dans l'employé A.\n` +
        `Les clients ne seront pas fusionnés.\n` +
        `L'employé B sera conservé dans le système.`
      )
    ) {
      return;
    }

    this.employeeMergeInProgress = true;
    this.employeeMergeSuccess = false;
    this.employeeMergeError = '';

    try {
      await this.auth.mergeEmployeeData(
        this.selectedEmployeeA.sourceUserId,
        this.selectedEmployeeA.employee.uid!,
        this.selectedEmployeeB.sourceUserId,
        this.selectedEmployeeB.employee.uid!
      );

      this.employeeMergeSuccess = true;
      this.employeeMergeError = '';

      // Reset selections
      this.selectedEmployeeA = null;
      this.selectedEmployeeB = null;

      // Reload employees list
      this.allEmployeesForMerge = [];
      this.loadAllEmployeesForMerge();

      setTimeout(() => {
        this.employeeMergeSuccess = false;
      }, 5000);
    } catch (error: any) {
      console.error('Error merging employees:', error);
      this.employeeMergeError =
        error?.message ||
        "Une erreur s'est produite lors de la fusion des employés.";
      this.employeeMergeSuccess = false;
    } finally {
      this.employeeMergeInProgress = false;
    }
  }

  private mergeOwnerEmployees(
    owner: User,
    employees: Employee[],
    accumulator: Employee[]
  ): void {
    employees.forEach((source: Employee) => {
      const previous = this.allEmployeesAll.find((record) => record.uid === source.uid && record.tempUser?.uid === owner.uid) as any;
      const em = {...source,
        _dailyTotal: previous?._dailyTotal, _dailyCount: previous?._dailyCount,
        _dailyTotalUsd: previous?._dailyTotalUsd,
        _weekTotal: previous?._weekTotal, _weekCount: previous?._weekCount,
        _weekTotalUsd: previous?._weekTotalUsd,
        _monthTotal: previous?._monthTotal, _monthCount: previous?._monthCount,
        _monthTotalUsd: previous?._monthTotalUsd,
      };
      if (!em?.uid) {
        this.logDebug('Discarded employee without uid', {
          ownerUid: owner?.uid,
          name: `${em?.firstName ?? ''} ${em?.lastName ?? ''}`.trim(),
        });
        return;
      }

      if (em?.totalBonusThisMonth) {
        this.totalBonus = (
          Number(this.totalBonus) + Number(em.totalBonusThisMonth)
        ).toString();
      }

      em.tempUser = owner;
      em.tempLocationHolder = owner.firstName;
      em.showAttendance = previous?.showAttendance ?? false;
      accumulator.push(em);
    });
  }

  private afterEmployeesAggregated(allEmployees: Employee[], refreshLedgers = true): void {
    this.allEmployeesAll = allEmployees;
    this.presenceAmountHistory = null;
    this.presenceAmountLoadingKey = '';
    this.presenceAmountRequestId++;
    this.initializeGlobalFoundationRuleDefaults(allEmployees);
    this.filterAndInitializeEmployees(allEmployees, this.currentClients);
    this.ensurePresenceEmployeeSelection();
    this.invalidatePresenceCache();
    this.logDebug('Finished aggregating employees', {
      totalRaw: allEmployees.length,
      totalDisplay: this.allEmployees.length,
    });
    this.isFetchingClients = false;
    if (!refreshLedgers) {
      const current = new Map(this.allEmployees.map((employee) => [this.employeeRecordKey(employee), employee]));
      const refresh = (employees: Employee[]) => employees.map((employee) => current.get(this.employeeRecordKey(employee)))
        .filter((employee): employee is Employee => !!employee);
      this.paidEmployeesToday = refresh(this.paidEmployeesToday || []);
      this.paidEmployeesWeek = refresh(this.paidEmployeesWeek || []);
      this.paidEmployeesMonth = refresh(this.paidEmployeesMonth || []);
    }

    if (refreshLedgers && this.rankingMode === 'dailyPayments') {
      this.loadDailyTotalsForEmployees();
    } else if (refreshLedgers && this.rankingMode === 'weeklyPayments') {
      this.loadWeeklyTotalsForEmployees();
    } else if (refreshLedgers && this.rankingMode === 'monthlyPayments') {
      this.loadMonthlyTotalsForEmployees();
    } else {
      this.sortEmployeesByPerformance();
    }

    this.setGraphics();

    if (this.isAmountPerformanceMode) {
      void this.loadAmountPerformancePreview();
    }
    void this.loadPresenceAmountHistory();

    this.recomputePayrollRowsForAdmin();
  }

}
