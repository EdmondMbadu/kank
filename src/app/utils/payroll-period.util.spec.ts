import { Employee } from '../models/employee';
import {
  defaultPayrollPeriod, employeeForPayrollPeriod, parsePayrollPeriod,
  payrollConfigurationWrite, payrollMonthSnapshot,
} from './payroll-period.util';

describe('payroll periods and preservation', () => {
  it('keeps November through December 5 and switches exactly at Kinshasa midnight on the 6th', () => {
    for (const instant of ['2026-11-30T12:00:00Z', '2026-11-30T23:00:00Z',
      '2026-12-01T12:00:00Z', '2026-12-05T22:59:59Z']) {
      expect(defaultPayrollPeriod(new Date(instant)).key).withContext(instant).toBe('2026-11');
    }
    expect(defaultPayrollPeriod(new Date('2026-12-05T23:00:00Z')).key).toBe('2026-12');
  });

  it('handles January, leap years and the ordinary end of a month', () => {
    expect(defaultPayrollPeriod(new Date('2027-01-05T12:00:00Z')).key).toBe('2026-12');
    expect(defaultPayrollPeriod(new Date('2027-01-06T12:00:00Z')).key).toBe('2027-01');
    expect(defaultPayrollPeriod(new Date('2028-03-01T12:00:00Z')).key).toBe('2028-02');
    expect(defaultPayrollPeriod(new Date('2026-11-29T12:00:00Z')).key).toBe('2026-11');
  });

  const november: Employee = {
    uid: 'employee', paymentConfiguredMonthKey: '2026-11', paymentAmount: '100',
    paymentManualAddition: '7', paymentManualAdditionReason: 'Transport',
    paymentManualWithdrawal: '2', paymentManualWithdrawalReason: 'Avance',
    paymentSignNote: 'Note novembre', paymentAbsent: '3', totalPayments: '106',
    paymentObjectiveWeekBonuses: [{ start: '2026-11-16', end: '2026-11-22', amount: 4 }],
    paymentObjectiveWeekBonusTotal: '4', paymentObjectiveWeekBonusesManuallyAdjusted: true,
  };

  it('archives legacy November details atomically before saving December', () => {
    const write = payrollConfigurationWrite(november, {
      paymentConfiguredMonthKey: '2026-12', paymentAmount: '120', totalPayments: '120',
    });
    expect(write.paymentConfiguredMonthKey).toBe('2026-12');
    expect(write.payrollMonths!['2026-11']).toEqual(payrollMonthSnapshot(november));
    expect(write.payrollMonths!['2026-12'].paymentAmount).toBe('120');
    expect(write.payrollMonths!['2026-11'].paymentManualAdditionReason).toBe('Transport');
    expect(november.payrollMonths).toBeUndefined();
  });

  it('edits November after rollover without replacing December or another archived month', () => {
    const current = { ...november, ...payrollConfigurationWrite(november, {
      paymentConfiguredMonthKey: '2026-12', paymentAmount: '120', totalPayments: '120',
    }) };
    current.payrollMonths!['2026-10'] = { paymentAmount: '90', paymentConfiguredMonthKey: '2026-10' };
    const write = payrollConfigurationWrite(current, { ...november, paymentManualAddition: '9' });
    expect(write.paymentConfiguredMonthKey).toBeUndefined();
    expect(write.paymentAmount).toBeUndefined();
    expect(write.payrollMonths!['2026-12'].totalPayments).toBe('120');
    expect(write.payrollMonths!['2026-11'].paymentManualAddition).toBe('9');
    expect(write.payrollMonths!['2026-10'].paymentAmount).toBe('90');
    const historical = employeeForPayrollPeriod({ ...current, ...write }, '2026-11');
    expect(historical.uid).toBe('employee');
    expect(historical.paymentSignNote).toBe('Note novembre');
    expect(historical.paymentManualAddition).toBe('9');
    expect(current.paymentAmount).toBe('120');
  });

  it('keeps the active legacy draft authoritative and snapshots detached', () => {
    const active = { ...november, payrollMonths: { '2026-11': { paymentAmount: '1' } } };
    expect(employeeForPayrollPeriod(active, '2026-11')).toBe(active);
    const saved = payrollMonthSnapshot(november);
    saved.paymentObjectiveWeekBonuses![0].amount = 999;
    expect(november.paymentObjectiveWeekBonuses![0].amount).toBe(4);
    expect(JSON.stringify(saved)).not.toContain('undefined');
    expect((saved as any).uid).toBeUndefined();
  });

  it('rejects malformed periods before constructing a write', () => {
    for (const key of ['', '2026-00', '2026-13', '2026-1', 'November']) {
      expect(parsePayrollPeriod(key)).toBeNull();
      expect(() => payrollConfigurationWrite(november, { paymentConfiguredMonthKey: key })).toThrow();
    }
  });
});
