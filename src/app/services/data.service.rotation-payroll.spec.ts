import { Employee } from '../models/employee';
import { DataService } from './data.service';

describe('rotation payroll location transaction', () => {
  const originalPath = 'users/home/employees/original';
  const currentPath = 'users/upn/employees/rotation';
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  let stored: Map<string, any>;
  let service: DataService;
  let auth: any;
  let records: Employee[];
  let doc: jasmine.Spy;
  let failCommit: boolean;
  let backupSequence: number;

  beforeEach(() => {
    stored = new Map<string, any>([
      ['users/home', { firstName: 'Matadikibala', teamCode: '123' }],
      ['users/upn', { firstName: 'UPN', teamCode: '456' }],
      [originalPath, { uid: 'original', status: 'Transféré', role: 'Auditrice',
        paymentConfiguredMonthKey: '2026-11', paymentAmount: '100', paymentManualAddition: '7',
        paymentManualAdditionReason: 'Transport', paymentSignNote: 'Novembre',
        paymentCode: '123', paymentBankProvider: 'Rawbank', paymentCheckVisible: 'true', checkVisible: 'true',
        payrollMonths: { '2026-10': { paymentConfiguredMonthKey: '2026-10', paymentAmount: '90' } },
        payments: { '11-20-2026-12-0-0-paiement': '107' },
        paymentPeriods: { '11-20-2026-12-0-0-paiement': '2026-11' },
        receipts: ['original-receipt'], paymentsPicturePath: ['original-invoice'],
        bonusAmount: '10', attendance: { '11-20-2026': 'P' },
      }],
      [currentPath, { uid: 'rotation', status: 'Travaille', role: 'Auditrice',
        isRotation: true, canonicalEmployeeId: 'original', rotationSourceLocationId: 'home',
        rotationSourceEmployeeId: 'original', paymentAmount: '999',
        payments: { '10-1-2026-12-0-0-paiement': '999' }, receipts: ['old-copy-receipt'],
        paymentsPicturePath: ['old-copy-invoice'],
        payrollMonths: { '2026-09': { paymentAmount: '999' } },
        attendance: { '11-20-2026': 'L' }, dailyPoints: { '11-20-2026': '8' }, clients: ['client-upn'],
      }],
    ]);
    records = [
      { ...clone(stored.get(originalPath)), tempUser: { uid: 'home' }, tempLocationHolder: 'Matadikibala' },
      { ...clone(stored.get(currentPath)), tempUser: { uid: 'upn' }, tempLocationHolder: 'UPN' },
    ];
    auth = { isAdmninistrator: true, currentUser: { uid: 'home' } };
    doc = jasmine.createSpy('doc').and.callFake((path: string) => ({ ref: { path } }));
    failCommit = false;
    backupSequence = 0;
    const merge = (previous: any, fields: any): any => {
      const result = { ...previous };
      Object.entries(fields).forEach(([key, value]) => {
        result[key] = value && typeof value === 'object' && !Array.isArray(value)
          ? merge(result[key] || {}, value) : value;
      });
      return result;
    };
    const runTransaction = async (callback: any) => {
      const writes: Array<{ path: string; fields: any; merge: boolean }> = [];
      const result = await callback({
        get: async (ref: any) => {
          expect(writes.length).withContext('all reads must precede writes').toBe(0);
          return { exists: stored.has(ref.path), data: () => clone(stored.get(ref.path) || {}) };
        },
        set: (ref: any, fields: any, options: any) => writes.push({ path: ref.path, fields, merge: !!options?.merge }),
        update: (ref: any, fields: any) => {
          if (!stored.has(ref.path)) throw new Error('missing document');
          writes.push({ path: ref.path, fields, merge: false });
        },
      });
      if (failCommit) throw new Error('commit failed');
      writes.forEach((write) => stored.set(write.path, clone(write.merge
        ? merge(stored.get(write.path), write.fields)
        : { ...stored.get(write.path), ...write.fields })));
      return result;
    };
    service = Object.create(DataService.prototype);
    Object.assign(service, { afs: { doc, createId: () => `backup-${++backupSequence}`, firestore: { runTransaction } },
      auth, time: { todaysDate: () => '12-1-2026-10-0-0' } });
  });

  it('carries the complete authoritative payroll and keeps the current assignment intact', async () => {
    await service.switchRotationPayrollLocation(records[1], records, true);
    const original = stored.get(originalPath);
    const current = stored.get(currentPath);
    expect(original.rotationPayrollLocation).toEqual({ ownerUid: 'upn', employeeUid: 'rotation', locationLabel: 'UPN' });
    expect(original.payrollSigningDisabled).toBeTrue();
    expect(original.paymentCheckVisible).toBe('false');
    expect(original.checkVisible).toBe('false');
    expect(current.payrollSigningDisabled).toBeFalse();
    expect(current.paymentCheckVisible).toBe('true');
    expect(current.checkVisible).toBe('true');
    expect(current.paymentAmount).toBe('100');
    expect(current.paymentManualAddition).toBe('7');
    expect(current.paymentManualAdditionReason).toBe('Transport');
    expect(current.paymentSignNote).toBe('Novembre');
    expect(current.paymentBankProvider).toBe('Rawbank');
    expect(current.bonusAmount).toBe('10');
    expect(current.payments).toEqual(original.payments);
    expect(current.receipts).toEqual(['original-receipt']);
    expect(current.paymentsPicturePath).toEqual(['original-invoice']);
    expect(current.paymentPeriods).toEqual(original.paymentPeriods);
    expect(current.payrollMonths).toEqual(original.payrollMonths);
    expect(current.payrollMonths['2026-09']).toBeUndefined();
    expect(current.attendance).toEqual({ '11-20-2026': 'L' });
    expect(current.dailyPoints).toEqual({ '11-20-2026': '8' });
    expect(current.clients).toEqual(['client-upn']);
    expect(current.status).toBe('Travaille');
    expect(current.isRotation).toBeTrue();
    expect(current.rotationSourceEmployeeId).toBe('original');
    expect(stored.get('users/upn').teamCode).toBe('456-123');
    const backup = stored.get('payrollLocationBackups/backup-1');
    expect(backup.previousPayroll.paymentAmount).toBe('999');
    expect(backup.previousPayroll.receipts).toEqual(['old-copy-receipt']);
    expect(backup.previousPayroll.payrollMonths['2026-09'].paymentAmount).toBe('999');
  });

  it('switches back with new payments and exact attachment indexes, using fresh server data', async () => {
    await service.switchRotationPayrollLocation(records[1], records, true);
    const current = stored.get(currentPath);
    current.payments['12-1-2026-9-0-0-paiement'] = '110';
    current.payrollLedger.payments['12-1-2026-9-0-0-paiement'] = '110';
    current.receipts.push('new-receipt');
    current.payrollLedger.receipts.push('new-receipt');
    current.paymentsPicturePath.push('new-invoice');
    current.payrollLedger.paymentsPicturePath.push('new-invoice');
    current.paymentAmount = '110';
    // records deliberately remain stale: the transaction must reload the authority.
    await service.switchRotationPayrollLocation(records[1], records, false);
    const original = stored.get(originalPath);
    expect(original.rotationPayrollLocation).toBeNull();
    expect(original.payrollSigningDisabled).toBeFalse();
    expect(stored.get(currentPath).payrollSigningDisabled).toBeTrue();
    expect(original.paymentAmount).toBe('110');
    expect(original.payments['12-1-2026-9-0-0-paiement']).toBe('110');
    expect(original.receipts).toEqual(['original-receipt', 'new-receipt']);
    expect(original.paymentsPicturePath).toEqual(['original-invoice', 'new-invoice']);
    expect(stored.get('payrollLocationBackups/backup-2').previousPayroll.paymentAmount).toBe('100');
  });

  it('keeps the already-signed status instead of creating another payment', async () => {
    stored.get(originalPath).payments['11-30-2026-16-0-0-bonus'] = '10';
    stored.get(originalPath).receipts.push('bonus-receipt');
    await service.switchRotationPayrollLocation(records[1], records, true);
    expect(Object.keys(stored.get(currentPath).payments)).toHaveSize(2);
    expect(stored.get(currentPath).receipts).toEqual(['original-receipt', 'bonus-receipt']);
    const writesBefore = [...stored.keys()];
    expect(await service.switchRotationPayrollLocation(records[1], records, true)).toEqual([]);
    expect([...stored.keys()]).toEqual(writesBefore);
  });

  it('rejects a stale original-location signature and allows one at the selected location', async () => {
    await service.switchRotationPayrollLocation(records[1], records, true);
    const before = clone(stored.get(originalPath));
    await expectAsync(service.addPaymentToEmployee({ uid: 'original', salaryPaid: '107' }, 'paiement', '2026-11'))
      .toBeRejectedWithError(/signer à UPN/);
    await expectAsync(service.updateEmployeePaymentPictureData({ uid: 'original', paymentsPicturePath: ['stale-invoice'] }))
      .toBeRejectedWithError(/signer à UPN/);
    expect(stored.get(originalPath)).toEqual(before);
    auth.currentUser.uid = 'upn';
    await service.addPaymentToEmployee({ uid: 'rotation', salaryPaid: '107' }, 'paiement', '2026-11');
    expect(Object.keys(stored.get(currentPath).payments)).toHaveSize(2);
    const latest = Object.keys(stored.get(currentPath).payments).find((key) => key.startsWith('12-1-2026'))!;
    expect(stored.get(currentPath).paymentPeriods[latest]).toBe('2026-11');
  });

  it('does not change either site or create a backup after a failed commit', async () => {
    const before = clone([...stored]);
    failCommit = true;
    await expectAsync(service.switchRotationPayrollLocation(records[1], records, true)).toBeRejectedWithError('commit failed');
    expect([...stored]).toEqual(before);
  });

  it('carries archived salary entries with their receipts and retains them after new signatures', async () => {
    const archive = { through: '2026-10', fields: ['payments'] };
    const oldKey = '10-1-2026-12-0-0-paiement';
    const original = stored.get(originalPath);
    original._firestoreV2Archive = archive;
    original.receipts.unshift('archived-receipt');
    original.paymentsPicturePath.unshift('archived-invoice');
    Object.assign(records[0], clone(original));
    records[0].payments = { [oldKey]: '90', ...original.payments };
    await service.switchRotationPayrollLocation(records[1], records, true);
    expect(stored.get(currentPath).payrollLedger.payments[oldKey]).toBe('90');
    expect(stored.get(currentPath).payrollLedger.receipts).toEqual(['archived-receipt', 'original-receipt']);
    auth.currentUser.uid = 'upn';
    await service.addPaymentToEmployee({ uid: 'rotation', salaryPaid: '107' }, 'paiement', '2026-11');
    const ledger = stored.get(currentPath).payrollLedger;
    expect(Object.keys(ledger.payments)).toHaveSize(3);
    expect(ledger.payments[oldKey]).toBe('90');
    await service.updateEmployeeFieldsForUser('upn', 'rotation', { receipts: ['updated-old', 'original-receipt', 'new'] });
    expect(stored.get(currentPath).payrollLedger.receipts[0]).toBe('updated-old');
    await service.updateEmployeeTopLevelFieldsForUser('upn', 'rotation', {
      payments: { [oldKey]: '90' }, receipts: ['updated-old'], paymentsPicturePath: ['archived-invoice'],
    });
    expect(stored.get(currentPath).payrollLedger.payments).toEqual({ [oldKey]: '90' });
    expect(stored.get(currentPath).payrollLedger.paymentsPicturePath).toEqual(['archived-invoice']);
  });

  it('refuses to copy a changed archive instead of silently dropping older salary details', async () => {
    stored.get(originalPath)._firestoreV2Archive = { through: '2026-10', fields: ['payments'] };
    const before = clone([...stored]);
    await expectAsync(service.switchRotationPayrollLocation(records[1], records, true)).toBeRejectedWithError(/Actualisez/);
    expect([...stored]).toEqual(before);
  });

  it('refuses non-admin, missing source and non-rotation records', async () => {
    auth.isAdmninistrator = false;
    await expectAsync(service.switchRotationPayrollLocation(records[1], records, true)).toBeRejected();
    expect(doc).not.toHaveBeenCalled();
    auth.isAdmninistrator = true;
    stored.get(currentPath).isRotation = false;
    await expectAsync(service.switchRotationPayrollLocation(records[1], records, true)).toBeRejected();
    stored.get(currentPath).isRotation = true;
    stored.delete(originalPath);
    await expectAsync(service.switchRotationPayrollLocation(records[1], records, true)).toBeRejected();
    expect(stored.has('payrollLocationBackups/backup-1')).toBeFalse();
    expect(stored.get(currentPath).paymentAmount).toBe('999');
  });
});
