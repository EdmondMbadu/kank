import { Employee, EmployeePayrollMonth } from '../models/employee';

export interface PayrollPeriod { month: number; year: number; key: string; }

export function payrollPeriod(month: number, year: number): PayrollPeriod {
  return { month, year, key: `${year}-${String(month).padStart(2, '0')}` };
}

export function parsePayrollPeriod(key?: string): PayrollPeriod | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key || '');
  return match ? payrollPeriod(Number(match[2]), Number(match[1])) : null;
}

function payrollBusinessDate(now: Date): { month: number; year: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Kinshasa', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { month: value('month'), year: value('year'), day: value('day') };
}

export function payrollCalendarPeriod(now = new Date()): PayrollPeriod {
  const { month, year } = payrollBusinessDate(now);
  return payrollPeriod(month, year);
}

/** Salary remains on the earned month through day 5, using the business timezone. */
export function defaultPayrollPeriod(now = new Date()): PayrollPeriod {
  let { month, year, day } = payrollBusinessDate(now);
  if (day <= 5) {
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
  }
  return payrollPeriod(month, year);
}

export const PAYROLL_VALUE_FIELDS = [
  'paymentAmount', 'paymentIncreaseYears', 'paymentBankFee', 'paymentAbsent',
  'paymentNothing', 'paymentLate', 'paymentManualAddition', 'paymentManualWithdrawal',
  'paymentObjectiveWeekDeductionTotal', 'paymentObjectiveWeekBonusTotal', 'totalPayments',
] as const;
const TEXT_FIELDS = [
  'paymentManualAdditionReason', 'paymentManualWithdrawalReason', 'paymentSignNote',
] as const;

/** Complete, detached snapshot; never persist undefined or UI-only employee fields. */
export function payrollMonthSnapshot(employee: EmployeePayrollMonth): EmployeePayrollMonth {
  const result: EmployeePayrollMonth = {
    paymentConfiguredMonthKey: employee.paymentConfiguredMonthKey || '',
    paymentObjectiveWeekDeductions: (employee.paymentObjectiveWeekDeductions || []).map((v) => ({ ...v })),
    paymentObjectiveWeekBonuses: (employee.paymentObjectiveWeekBonuses || []).map((v) => ({ ...v })),
    paymentObjectiveWeekBonusesManuallyAdjusted: employee.paymentObjectiveWeekBonusesManuallyAdjusted === true,
  };
  PAYROLL_VALUE_FIELDS.forEach((field) => result[field] = employee[field] ?? '0');
  TEXT_FIELDS.forEach((field) => result[field] = employee[field] ?? '');
  return result;
}

export function employeeForPayrollPeriod(employee: Employee, key: string): Employee {
  // The flat configuration is authoritative for legacy clients and the active draft.
  if (employee.paymentConfiguredMonthKey === key) return employee;
  const saved = employee.payrollMonths?.[key];
  return saved ? { ...employee, ...payrollMonthSnapshot(saved), paymentConfiguredMonthKey: key } : employee;
}

/** Build an atomic write from the latest server document, preserving the outgoing month. */
export function payrollConfigurationWrite(current: Employee, fields: Partial<Employee>): Partial<Employee> {
  const key = fields.paymentConfiguredMonthKey;
  if (!parsePayrollPeriod(key)) throw new Error('Période de paie invalide.');
  const months = { ...current.payrollMonths };
  const previousKey = current.paymentConfiguredMonthKey;
  if (parsePayrollPeriod(previousKey)) months[previousKey!] = payrollMonthSnapshot(current);
  months[key!] = payrollMonthSnapshot(fields);

  const write: Partial<Employee> = { ...fields, ...months[key!], payrollMonths: months };
  // Editing an archived month must never replace a more recent active configuration.
  if (parsePayrollPeriod(previousKey) && previousKey! > key!) {
    Object.keys(payrollMonthSnapshot(fields)).forEach((field) => delete (write as any)[field]);
  }
  return write;
}
