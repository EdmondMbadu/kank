import { NewClientComponent } from '../components/new-client/new-client.component';
import { DebtCycleComponent } from '../components/debt-cycle/debt-cycle.component';
import { RequestUpdateComponent } from '../components/request-update/request-update.component';
import { TransformRegisterClientComponent } from '../components/transform-register-client/transform-register-client.component';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => resolve = yes);
  return { promise, resolve };
}

describe('registration form save failures', () => {
  function setup(kind: string) {
    const client = { uid: 'client', firstName: 'Sarah', lastName: 'Kasongo', middleName: 'Mule',
      profession: 'Commerce', businessCapital: '50000', businessAddress: 'Market', homeAddress: 'Home',
      agent: 'agent', savings: '20000', debtCycle: '1' };
    const first = jasmine.createSpy('first').and.resolveTo();
    const totals = jasmine.createSpy('totals').and.resolveTo();
    const route = { navigate: jasmine.createSpy('navigate') };
    const auth: any = { addNewClient: first };
    const data: any = { numbersValid: () => true, logClientRegistrationError: jasmine.createSpy(),
      initiateNewDebtCycle: first, registerClientRequestUpdate: first, transformRegisterClientToFullClient: first,
      updateUserInfoForNewClient: totals, updateUserInfoForClientNewDebtCycle: totals,
      updateUserInfoForRegisterClientRequestUpdate: totals, updateUserInforForRegisterClientToFullClient: totals,
      updateEmployeeInfoForClientAgentAssignment: jasmine.createSpy('assign').and.resolveTo() };
    const time: any = { todaysDate: () => '12-11-2026-11-0-0', todaysDateMonthDayYear: () => '12-11-2026',
      validateDateWithInOneWeekNotPastOrTodayCard: () => true, convertDateToMonthDayYear: () => '12-15-2026' };
    const performance: any = { updateUserPerformance: jasmine.createSpy().and.resolveTo() };
    const activated: any = { snapshot: { paramMap: { get: () => '0' } } };
    let c: any, action: () => Promise<void>;
    if (kind === 'savings registration') {
      c = new NewClientComponent(route as any, auth, data, time, performance);
      action = () => c.addNewClient();
    } else if (kind === 'debt cycle') {
      c = new DebtCycleComponent(auth, activated, data, route as any, time, performance);
      action = () => c.initiateClientNewDebtCycle();
    } else if (kind === 'request update') {
      c = new RequestUpdateComponent(auth, activated, data, route as any, time, performance);
      action = () => c.registerClientNewDebtCycle();
    } else {
      c = new TransformRegisterClientComponent(auth, activated, data, route as any, time, performance, {} as any);
      action = () => c.submitFullClient();
    }
    Object.assign(c, { client, employees: [{ uid: 'agent', clients: [] }], firstName: 'Sarah', lastName: 'Kasongo',
      middleName: 'Mule', profession: 'Commerce', bussinessCapital: '50000', homeAddress: 'Home',
      businessAddress: 'Market', phoneNumber: '0812345678', applicactionFee: '5000', applicationFee: '5000',
      memberShipFee: '0', savings: '15000', loanAmount: '50000', payRange: '4', interestRate: '20',
      amountToPay: '60000', debtCycleStartDate: '12-15-2026', debtCycleEndDate: '1-15-2027',
      requestDate: '2026-12-15', isConfirmed: true, originalLoanAmount: '0', originalRequestDate: '' });
    return { c, action, first, totals, route, data };
  }

  beforeEach(() => {
    spyOn(window, 'confirm').and.returnValue(true); spyOn(window, 'alert'); spyOn(console, 'error');
  });
  for (const kind of ['savings registration', 'debt cycle', 'request update', 'client conversion']) {
    it(`${kind} keeps entered fields when the first write fails`, async () => {
      const { c, action, first, totals, route } = setup(kind);
      first.and.rejectWith(new Error('offline'));
      await action();
      expect(c.savings).toBe('15000');
      expect(c.loanAmount).toBe('50000');
      expect(c.client.savings).toBe(kind === 'savings registration' ? '15000' : '20000');
      expect(c.isLoading).toBeFalse();
      expect(totals).not.toHaveBeenCalled();
      expect(route.navigate).not.toHaveBeenCalled();
      first.and.resolveTo();
      await action();
      expect(totals).toHaveBeenCalledTimes(1);
      expect(route.navigate).toHaveBeenCalledTimes(1);
    });
    it(`${kind} retries totals without repeating the saved client or adding savings twice`, async () => {
      const { c, action, first, totals, route } = setup(kind);
      totals.and.rejectWith(new Error('offline'));
      await action();
      const originalPayload = first.calls.mostRecent().args[0];
      expect(route.navigate).not.toHaveBeenCalled();
      expect(c.savings).toBe('15000');
      totals.and.resolveTo();
      await action();
      expect(first).toHaveBeenCalledTimes(1);
      expect(totals).toHaveBeenCalledTimes(2);
      expect(totals.calls.mostRecent().args[0]).toBe(originalPayload);
      expect(route.navigate).toHaveBeenCalledTimes(1);
    });
    it(`${kind} waits for saving and ignores a double submission`, async () => {
      const { c, action, first, totals, route } = setup(kind);
      const pending = deferred<void>();
      first.and.returnValue(pending.promise);
      const work = action();
      await action();
      expect(c.isLoading).toBeTrue();
      expect(first).toHaveBeenCalledTimes(1);
      expect(totals).not.toHaveBeenCalled();
      expect(route.navigate).not.toHaveBeenCalled();
      pending.resolve(); await work;
      expect(c.isLoading).toBeFalse();
      expect(route.navigate).toHaveBeenCalledTimes(1);
    });
  }
});
