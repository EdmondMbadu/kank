import { Employee } from '../models/employee';
import { payrollMonthSnapshot } from './payroll-period.util';

export function employeeWithPayrollLedger<T extends Record<string, any>>(employee: T): T {
  return employee['payrollLedger'] ? { ...employee, ...employee['payrollLedger'] } : employee;
}

export function hasPayrollLedgerFields(fields: Partial<Employee>): boolean {
  return ['payments', 'paymentsPicturePath', 'receipts'].some((field) => field in fields);
}

export function payrollLedgerWrite(current: Employee, fields: Partial<Employee>, replacePayments = false): Partial<Employee> {
  if (!current.payrollLedger || !hasPayrollLedgerFields(fields)) return fields;
  return { ...fields, payrollLedger: {
    payments: fields.payments
      ? replacePayments ? fields.payments : { ...current.payrollLedger.payments, ...fields.payments }
      : current.payrollLedger.payments,
    receipts: fields.receipts || current.payrollLedger.receipts,
    paymentsPicturePath: fields.paymentsPicturePath || current.payrollLedger.paymentsPicturePath,
  } };
}

/** The UI already hydrates archived history. Recent raw entries take precedence;
 * only archived months may be supplied by that hydrated snapshot. A compaction
 * change requires a refresh rather than copying an incomplete/stale archive.
 */
export function payrollTransferSource(raw: Employee, hydrated: Employee): Employee {
  if (raw.payrollLedger) return employeeWithPayrollLedger(raw);
  const archive = (raw as any)._firestoreV2Archive;
  if (!archive?.fields?.includes('payments')) return raw;
  if (JSON.stringify(archive) !== JSON.stringify((hydrated as any)._firestoreV2Archive)) {
    throw new Error('L’historique de paiement a changé. Actualisez la page puis réessayez.');
  }
  const archived = Object.fromEntries(Object.entries(hydrated.payments || {}).filter(([key]) => {
    const match = /^(\d{1,2})-\d{1,2}-(\d{4})(?:-|$)/.exec(key);
    return !!match && `${match[2]}-${match[1].padStart(2, '0')}` <= archive.through;
  }));
  const payments = { ...archived, ...raw.payments };
  if (Object.keys(payments).length < (raw.receipts?.length || 0) ||
      Object.keys(payments).length < (raw.paymentsPicturePath?.length || 0)) {
    throw new Error('L’historique de paiement est incomplet. Actualisez la page puis réessayez.');
  }
  return { ...raw, payments };
}

/** Transfer one authoritative ledger whole, keeping its parallel attachment indexes.
 * Daily points, attendance, employment status and the rotation links stay at their sites.
 * The destination's previous payroll is backed up by the transaction before replacement.
 */
export function rotationPayrollTransferFields(source: Employee): Partial<Employee> {
  source = employeeWithPayrollLedger(source);
  const result: Partial<Employee> = {
    ...payrollMonthSnapshot(source),
    payrollMonths: source.payrollMonths || {},
    paymentPeriods: source.paymentPeriods || {},
    payments: source.payments || {},
    paymentsPicturePath: source.paymentsPicturePath || [],
    receipts: source.receipts || [],
    payrollLedger: { payments: source.payments || {},
      paymentsPicturePath: source.paymentsPicturePath || [], receipts: source.receipts || [] },
    paymentCheckVisible: source.paymentCheckVisible || 'false',
    checkVisible: source.checkVisible || 'false',
  };
  for (const field of ['bonusAmount', 'bonusPercentage', 'bestTeamBonusAmount',
    'bestEmployeeBonusAmount', 'bestManagerBonusAmount', 'totalBonusThisMonth',
    'thisMonthPaymentAmount', 'salaryPaid'] as const) {
    result[field] = source[field] || '0';
  }
  for (const field of ['bonusSignNote', 'paymentBankProvider', 'bank', 'paymentCode', 'bonusCheckUrl',
    'monthToBePaid'] as const) {
    result[field] = source[field] || '';
  }
  return result;
}
