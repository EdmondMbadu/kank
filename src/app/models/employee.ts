import { User } from './user';

export class Employee {
  uid?: string;
  firstName?: string;
  age?: string;
  trackingId?: string;
  lastName?: string;
  middleName?: string;
  role?: string;
  dailyPoints?: { [key: string]: string } = {};
  payments?: { [key: string]: string } = {};
  paymentsPicturePath?: string[];
  totalDailyPoints?: { [key: string]: string } = {};
  /** Server-captured workload. null means the assignment/schedule is unverified. */
  expectedPoints?: { [dayKey: string]: number | null };
  /** First independent capture for this location-specific employee record. */
  expectedPointsSince?: string;
  averagePoints?: string;
  totalPoints?: string;
  salaryPaid?: string;
  currentTotalPoints?: number;
  phoneNumber?: string;
  sex?: string;
  letterGrade?: string;
  performancePercantage?: string;
  performancePercentageMonth?: string;
  investigationPerformanceMonthly?: {
    [monthKey: string]: InvestigationPerformanceMonth;
  };
  dateOfBirth?: string;
  dateJoined?: string;
  status?: string;
  profilePicture?: Avatar;
  dateLeft?: string;
  clients?: string[];
  currentClients?: string[];
  clientsFinishedPaying?: number;
  dailyStatus?: { [key: string]: string };
  attendance?: { [key: string]: string };
  monthToBePaid?: string;
  checkVisible?: string;
  paymentCheckVisible?: string;
  bonusAmount?: string;
  bonusSignNote?: string;
  paymentAmount?: string;
  paymentSignNote?: string;
  paymentConfiguredMonthKey?: string;
  /** Saved salary details by earned month (YYYY-MM), independent of payment date. */
  payrollMonths?: Record<string, EmployeePayrollMonth>;
  /** Explicit earned month for new salary signatures; old entries use the grace rule. */
  paymentPeriods?: Record<string, string>;
  /** Authoritative ledger after a location switch; independent of v2 archive projections. */
  payrollLedger?: EmployeePayrollLedger;
  bonusPercentage?: string;
  bestTeamBonusAmount?: string;
  bestEmployeeBonusAmount?: string;
  bestManagerBonusAmount?: string;
  totalBonusThisMonth?: string;
  paymentAbsent?: string;
  paymentNothing?: string;
  paymentIncreaseYears?: string;
  thisMonthPaymentAmount?: string;
  totalPayments?: string;
  bonusCheckUrl?: string;
  paymentCode?: string;
  tempLocationHolder?: string;
  contract?: string;
  contractSignVisible?: string;
  contractSignedAt?: string;
  contractSignedBy?: string;
  contractYear?: string;
  contractRole?: string;
  contractSignatureImage?: string | null;
  isRotation?: boolean; // Indicates if employee is in rotation (temporary transfer)
  rotationSourceLocationId?: string; // Original location ID for rotation employees
  /** Stable human identity shared by source, rotation, and affectation records. */
  canonicalEmployeeId?: string;
  /** Employee document UID from which this rotation was created. */
  rotationSourceEmployeeId?: string;
  /** Stored on the original employee; absent means payroll stays at the original site. */
  rotationPayrollLocation?: EmployeePayrollLocation | null;
  /** The previous payee cannot create another signature after a location switch. */
  payrollSigningDisabled?: boolean;
  payrollSigningLocation?: EmployeePayrollLocation | null;
  vacationRequestNumberOfDays?: string;
  vacationAcceptedNumberOfDays?: string;
  vacationTotalDays?: string;
  bank?: string;
  paymentBankProvider?: string;
  tempUser?: User;
  showAttendance?: boolean;
  receipts?: string[];
  paidThisMonth?: boolean;
  signedPaymentThisMonth?: boolean;
  signedBonusThisMonth?: boolean;
  paidPaymentThisMonth?: boolean;
  paidBonusThisMonth?: boolean;
  lastPaymentSignatureLabelThisMonth?: string;
  lastBonusSignatureLabelThisMonth?: string;
  lastPaymentPaidLabelThisMonth?: string;
  lastBonusPaidLabelThisMonth?: string;
  paymentBankFee?: string;
  paymentLate?: string;
  paymentManualWithdrawal?: string;
  paymentManualWithdrawalReason?: string;
  paymentManualAddition?: string;
  paymentManualAdditionReason?: string;
  paymentObjectiveWeekDeductionTotal?: string;
  paymentObjectiveWeekDeductions?: WeeklyObjectiveDeduction[];
  paymentObjectiveWeekBonusTotal?: string;
  paymentObjectiveWeekBonuses?: WeeklyObjectiveBonus[];
  paymentObjectiveWeekBonusesManuallyAdjusted?: boolean;
  // NEW: parallel map of attachments by date
  attendanceAttachments?: { [date: string]: AttendanceAttachment };

  arrivalHour?: string;
  arrivalMinute?: string;

  // Trophy fields - arrays to support multiple trophies
  bestTeamTrophies?: Trophy[];
  bestEmployeeTrophies?: Trophy[];
  foundationRequests?: FoundationWithdrawalRequest[];
  foundationMonthDeductions?: FoundationMonthDeduction[];
  foundationManualBonuses?: FoundationManualBonusEntry[];
  foundationAccountVisible?: boolean;
  foundationMonthlyContributionUsd?: number;
  foundationAttendanceRequiredDays?: number;
  foundationAttendanceRuleStartMonth?: number;
  foundationAttendanceRuleStartYear?: number;
  foundationAttendanceRuleCountMode?: FoundationAttendanceRuleCountMode;

  // ---------- UI-only transient fields (not saved) ----------
  _attachmentFile?: File | null;
  _attachmentPreview?: string | null;
  _attachmentType?: string | null;
  _attachmentSize?: number | null;
  _attachmentError?: string | null;
  _uploading?: boolean;
  _attachmentTakenAt?: string;
  _attachmentDeviceInfo?: string;
  _attachmentUA?: string;
  _attachmentSoftId?: string;
  _attachmentHash?: string;
  _attendanceUploadPhase?:
    | ''
    | 'preparing'
    | 'uploading'
    | 'recovering'
    | 'ready'
    | 'error';
  _attendanceUploadProgress?: number;
  _attendanceOriginalSize?: number | null;
  _attendancePreparedSize?: number | null;
  _attendanceVerificationState?:
    | ''
    | 'checking'
    | 'clear'
    | 'duplicate'
    | 'error';

  // 🆕 Daily payments ranking (transient)
  _dailyTotal?: number;
  _dailyCount?: number;

  originLocation?: string;
}

export type EmployeePayrollMonth = Pick<Employee,
  | 'paymentConfiguredMonthKey' | 'paymentAmount' | 'paymentIncreaseYears'
  | 'paymentBankFee' | 'paymentAbsent' | 'paymentNothing' | 'paymentLate'
  | 'paymentManualAddition' | 'paymentManualAdditionReason'
  | 'paymentManualWithdrawal' | 'paymentManualWithdrawalReason' | 'paymentSignNote'
  | 'paymentObjectiveWeekDeductionTotal' | 'paymentObjectiveWeekDeductions'
  | 'paymentObjectiveWeekBonusTotal' | 'paymentObjectiveWeekBonuses'
  | 'paymentObjectiveWeekBonusesManuallyAdjusted' | 'totalPayments'
>;

export interface EmployeePayrollLocation {
  ownerUid: string;
  employeeUid: string;
  locationLabel?: string;
}

export interface EmployeePayrollLedger {
  payments: Record<string, string>;
  paymentsPicturePath: string[];
  receipts: string[];
}

export interface InvestigationPerformanceWeek {
  weekId: string;
  weekLabel: string;
  locationName: string;
  percent: number;
  paidFc: number;
  expectedFc: number;
  daysIncluded: number;
  currentWeek: boolean;
}

export interface InvestigationPerformanceMonth {
  month: number;
  year: number;
  percent: number;
  updatedAt: string;
  weeks: InvestigationPerformanceWeek[];
}

export type FoundationAttendanceRuleCountMode = 'present' | 'marked_workday';

export interface WeeklyObjectiveDeduction {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
  amount: number; // dollars
  weeklyTotalFc?: number;
  /** Public objective displayed to the team. Legacy records store the only target here. */
  weeklyTargetFc?: number;
  /** Internal threshold used only to calculate the payroll deduction. */
  weeklyDeductionTargetFc?: number;
}

export interface WeeklyObjectiveBonus extends WeeklyObjectiveDeduction {}

export interface FoundationWithdrawalRequest {
  id: string;
  mode: 'partial' | 'full';
  status: 'pending' | 'approved' | 'rejected';
  amount: number;
  requestedAt: number;
  requestedByUid?: string | null;
  requestedByName?: string;
  leavingReason?: string;
  resolvedAt?: number;
  resolvedByUid?: string | null;
  resolvedByName?: string;
  receiptUrl?: string;
  invoiceReference?: string;
  invoiceUrl?: string;
  balanceBeforeApproval?: number;
  balanceAfterApproval?: number;
}

export interface FoundationMonthDeduction {
  id: string;
  month: number;
  year: number;
  reason: string;
  amountUsd: number;
  status?: 'active' | 'undone';
  source?: 'manual' | 'attendance_rule';
  presentDays?: number;
  countedDays?: number;
  requiredPresentDays?: number;
  countMode?: FoundationAttendanceRuleCountMode;
  createdAt: number;
  createdByUid?: string | null;
  createdByName?: string;
  revertedAt?: number;
  revertedByUid?: string | null;
  revertedByName?: string;
}

export interface FoundationManualBonusEntry {
  id: string;
  reason: string;
  amountUsd: number;
  status?: 'active' | 'undone';
  createdAt: number;
  createdByUid?: string | null;
  createdByName?: string;
  revertedAt?: number;
  revertedByUid?: string | null;
  revertedByName?: string;
}
export class Avatar {
  path?: string;
  size?: string;
  downloadURL?: string;
  CV?: string;
  CVDownloadURL?: string;
  CVSize?: string;
}

export class Certificate {
  month?: string;
  year?: string;
  bestTeam?: string;
  bestEmployee?: string;
  bestManager?: string;
  bestEmployeePerformance?: string;
  bestTeamCertificatePath?: string;
  bestTeamCertificateDownloadUrl?: string;
  bestEmployeeCertificatePath?: string;
  bestEmployeeCertificateDownloadUrl?: string;
  bestManagerCertificatePath?: string;
  bestManagerCertificateDownloadUrl?: string;
}
export type AttendanceAttachment = {
  url: string;
  path: string;
  size: number;
  contentType: string;
  uploadedAt: number; // ISO string
  uploaderId: string;
};

export interface Trophy {
  month: string;
  year: string;
}
