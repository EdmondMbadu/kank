import { trackClient } from 'src/app/utils/track-client';
import { OnDestroy, Component, OnInit } from '@angular/core';
import { FormControl } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, takeUntil, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import { Client } from 'src/app/models/client';
import { Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { TimeService } from 'src/app/services/time.service';
import { DataService } from 'src/app/services/data.service';

@Component({
  selector: 'app-pay-today',
  templateUrl: './pay-today.component.html',
  styleUrls: ['./pay-today.component.css'],
})
export class PayTodayComponent implements OnInit, OnDestroy {
  private readonly destroy$ = new Subject<void>();

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  clients?: Client[] = [];
  clientsWithDebts: Client[] = [];
  employees: Employee[] = [];
  selectedField: string = 'paymentDay';
  totalGivenDate: number = 0;
  numberOfPeople: number = 0;
  readonly trackClient = trackClient;
  searchControl = new FormControl();
  frenchPaymentDays: { [key: string]: string } = {
    Monday: 'Lundi',
    Tuesday: 'Mardi',
    Wednesday: 'Mercredi',
    Thursday: 'Jeudi',
    Friday: 'Vendredi',
    Saturday: 'Samedi',
  };
  paymentDayOptions = [
    { value: 'Monday', label: 'Lundi' },
    { value: 'Tuesday', label: 'Mardi' },
    { value: 'Wednesday', label: 'Mercredi' },
    { value: 'Thursday', label: 'Jeudi' },
    { value: 'Friday', label: 'Vendredi' },
    { value: 'Saturday', label: 'Samedi' },
  ];
  today = this.time.todaysDateMonthDayYear();
  filteredItems?: Client[];
  trackingIds: string[] = [];
  selectedAgentUid: string = '';
  includeFinishedClients = false;
  constructor(
    private router: Router,
    public auth: AuthService,
    private time: TimeService,
    private compute: ComputationService,
    private data: DataService
  ) {
    this.retrieveClients();
    this.retrieveEmployees();
  }
  searchCriteria: string = 'paymentDay';
  weeksWithoutPayment: number = 3; // Default to 3 weeks
  atLeastCreditScore = false;
  ngOnInit(): void {
    this.searchControl.valueChanges
      .pipe(
        debounceTime(120),
        distinctUntilChanged(),
        switchMap((value) => this.search(value)),
        takeUntil(this.destroy$)
      )
      .subscribe((results) => {
        this.filteredItems = results;
      });
  }

  retrieveClients(): void {
    this.auth.getAllClients().pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      this.clients = Array.isArray(data) ? data : [];
      this.findClientsWithDebts();
      this.addIds();
      this.filteredItems = this.clientsWithDebts;
    });
  }
  retrieveEmployees(): void {
    this.auth.getAllEmployees().pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      this.employees = Array.isArray(data) ? data : [];
      this.addIds();
    });
  }
  findClientsWithDebts() {
    this.clientsWithDebts = this.data.findClientsWithDebts(this.clients!);
  }
  getButtonClasses(field: string): string {
    const baseClasses =
      'px-4 py-2 text-sm  bg-white border border-gray-200 hover:bg-gray-100 focus:z-10 focus:ring-2 focus:ring-blue-700 dark:bg-gray-800 dark:border-gray-700 dark:text-white dark:hover:text-white dark:hover:bg-gray-700 dark:focus:ring-blue-500';

    const selectedClasses =
      field === this.selectedField
        ? 'text-blue-700 dark:text-blue-700 font-bold'
        : 'text-gray-900 dark:text-white';

    return `${baseClasses} ${selectedClasses}`;
  }
  addIds() {
    const employees = new Map<string | undefined, Employee>();
    for (const employee of this.employees) {
      // Keep the first match, like Array.find, even if an ID is missing.
      if (!employees.has(employee.uid)) employees.set(employee.uid, employee);
    }
    for (let i = 0; i < (this.clients ?? []).length; i++) {
      this.clients![i].trackingId = `${i}`;
      this.clients![i].frenchPaymentDay =
        this.frenchPaymentDays[`${this.clients![i].paymentDay}`];
      this.clients![i].employee = employees.get(this.clients![i].agent);
    }
  }

  setSerachCriteria(criteria: string) {
    this.searchCriteria = criteria;
    this.selectedField = criteria;
    if (criteria === 'agent') {
      this.searchControl.setValue('');
      this.applyAgentFilter();
    }
  }

  selectPaymentDay(day: string) {
    this.setSerachCriteria('paymentDay');
    this.searchControl.setValue(day);
  }

  isPaymentDaySelected(day: string): boolean {
    return (
      this.searchCriteria === 'paymentDay' &&
      this.normalizeDaySearchValue(this.searchControl.value) ===
        this.normalizeDaySearchValue(day)
    );
  }

  getAgentUidByName(name: string) {
    name = name.toLowerCase();
    const foundAgent = this.employees.find(
      (employee) =>
        employee.firstName?.toLowerCase().includes(name) ||
        employee.lastName?.toLowerCase().includes(name) ||
        employee.middleName?.toLowerCase().includes(name)
    );
    return foundAgent ? foundAgent.uid : null;
  }

  get agents(): Employee[] {
    return (this.employees ?? [])
      .filter(
        (employee) =>
          this.isAgentRole(employee) || this.hasAssignedClients(employee)
      )
      .sort((a, b) =>
        this.getEmployeeName(a).localeCompare(this.getEmployeeName(b), 'fr')
      );
  }

  getEmployeeName(employee?: Employee): string {
    return [
      employee?.firstName,
      employee?.lastName,
      employee?.middleName,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
  }

  getAgentClientCount(agentUid?: string): number {
    if (!agentUid) return 0;
    return this.getAgentSourceClients().filter(
      (client) => client.agent === agentUid
    ).length;
  }

  selectAgent(agent: Employee): void {
    this.setSerachCriteria('agent');
    this.selectedAgentUid = agent.uid ?? '';
    this.applyAgentFilter();
  }

  toggleIncludeFinishedClients(): void {
    this.includeFinishedClients = !this.includeFinishedClients;
    this.applyAgentFilter();
  }

  isAgentSelected(agent: Employee): boolean {
    return !!agent.uid && this.selectedAgentUid === agent.uid;
  }

  private applyAgentFilter(): void {
    if (!this.selectedAgentUid) {
      this.totalGivenDate = this.compute.computeExpectedPerDate([]);
      this.numberOfPeople = 0;
      this.filteredItems = [];
      return;
    }

    const current = this.getAgentSourceClients().filter(
      (client) => client.agent === this.selectedAgentUid
    );

    this.totalGivenDate = this.compute.computeExpectedPerDate(current);
    this.numberOfPeople = current.length;
    this.filteredItems = current;
  }

  private getAgentSourceClients(): Client[] {
    return this.includeFinishedClients
      ? this.clients ?? []
      : this.clientsWithDebts ?? [];
  }

  private isAgentRole(employee: Employee): boolean {
    const role = this.normalizeSearchValue(employee.role);
    return role === 'agent' || role.includes('agent marketing');
  }

  private hasAssignedClients(employee: Employee): boolean {
    return !!employee.uid && (this.clients ?? []).some(
      (client) => client.agent === employee.uid
    );
  }

  // search(value: string, field: string = this.searchCriteria) {
  //   if (value) {
  //     const lowerCaseValue = value.toLowerCase();

  //     let current = this.clientsWithDebts!.filter((client) => {
  //       // Switch to handle different fields for filtering
  //       switch (field) {
  //         case 'paymentDay':
  //           return (
  //             client.paymentDay?.toLowerCase().includes(lowerCaseValue) ||
  //             client.frenchPaymentDay?.toLowerCase().includes(lowerCaseValue)
  //           );
  //         case 'creditScore':
  //           return client.creditScore?.toString() === lowerCaseValue;
  //         case 'loanAmount':
  //           return client.loanAmount?.toString() === lowerCaseValue;
  //         case 'loanAmountMore':
  //           return (
  //             Number(client.loanAmount?.toString()) >= Number(lowerCaseValue)
  //           );
  //         case 'debtCycle':
  //           return client.debtCycle?.toString() === lowerCaseValue;
  //         case 'debtLeft':
  //           return client.debtLeft?.toString() === lowerCaseValue;
  //         case 'debtLeftMore':
  //           return (
  //             Number(client.debtLeft?.toString()) >= Number(lowerCaseValue)
  //           );
  //         case 'amountPaid':
  //           return client.amountPaid?.toString().includes(lowerCaseValue);
  //         // Add more cases for other fields as needed
  //         case 'agent':
  //           // Get the agent uid using the helper function
  //           const agentUid = this.getAgentUidByName(value);
  //           return client.agent?.toString().includes(agentUid!);
  //         case 'debtCycleStartDate':
  //           if (client.debtCycleStartDate) {
  //             const [month, , year] = client.debtCycleStartDate.split('-');
  //             const [searchMonth, searchYear] = lowerCaseValue.split('-');
  //             return month === searchMonth && year === searchYear;
  //           }
  //           return false;
  //         case '3+weeks':
  //           const THREE_WEEKS_IN_MS = 21 * 24 * 60 * 60 * 1000; // 3 weeks in milliseconds
  //           const now = new Date();

  //           return client.debtCycleStartDate && client.payments
  //             ? (() => {
  //                 // Check if the debt cycle start date is at least 3 weeks ago
  //                 const [startMonth, startDay, startYear] =
  //                   client.debtCycleStartDate.split('-').map(Number);
  //                 const debtCycleStartDate = new Date(
  //                   startYear,
  //                   startMonth - 1,
  //                   startDay
  //                 );

  //                 if (
  //                   now.getTime() - debtCycleStartDate.getTime() <
  //                   THREE_WEEKS_IN_MS
  //                 ) {
  //                   return false; // Client's debt cycle is too recent
  //                 }

  //                 // Check if there are any payments made in the last 3 weeks
  //                 const recentPaymentExists = Object.keys(client.payments).some(
  //                   (paymentDate) => {
  //                     const [payMonth, payDay, payYear] = paymentDate
  //                       .split('-')
  //                       .map(Number);
  //                     const paymentDateObj = new Date(
  //                       payYear,
  //                       payMonth - 1,
  //                       payDay
  //                     );
  //                     return (
  //                       now.getTime() - paymentDateObj.getTime() <
  //                       THREE_WEEKS_IN_MS
  //                     );
  //                   }
  //                 );

  //                 return !recentPaymentExists; // Client has not made recent payments
  //               })()
  //             : false; // Skip if no debtCycleStartDate or payments data exists
  //         default:
  //           return false;
  //       }
  //     });

  //     this.totalGivenDate = this.compute.computeExpectedPerDate(current);
  //     this.numberOfPeople = current.length;
  //     return of(current);
  //   } else {
  //     this.totalGivenDate = this.compute.computeExpectedPerDate([]);
  //     this.numberOfPeople = 0;
  //     return of(this.clients);
  //   }
  // }
  reapplyFilter() {
    this.search(this.searchControl.value).subscribe((results) => {
      this.filteredItems = results;
    });
  }

  private normalizeSearchValue(value: unknown): string {
    return String(value ?? '').trim().toLowerCase();
  }

  private normalizeDaySearchValue(value: unknown): string {
    return this.normalizeSearchValue(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z]/g, '');
  }

  search(value: string, field: string = this.searchCriteria) {
    if (field === 'agent') {
      this.applyAgentFilter();
      return of(this.filteredItems ?? []);
    }

    const lowerCaseValue = this.normalizeSearchValue(value);

    if (lowerCaseValue) {
      const normalizedDayValue = this.normalizeDaySearchValue(lowerCaseValue);

      let current: Client[];

      if (field === 'creditScore') {
        const score = Number(lowerCaseValue);

        current = this.clients!.filter((client) => {
          if (this.atLeastCreditScore) {
            // >= si la case est cochée
            return (Number(client.creditScore) ?? 0) >= score;
          } else {
            // égalité exacte sinon
            return client.creditScore?.toString() === lowerCaseValue;
          }
        });
      } else {
        // Search only among clients with debts for other fields
        current = this.clientsWithDebts!.filter((client) => {
          switch (field) {
            case 'paymentDay':
              return (
                this.normalizeDaySearchValue(client.paymentDay).includes(
                  normalizedDayValue
                ) ||
                this.normalizeDaySearchValue(client.frenchPaymentDay).includes(
                  normalizedDayValue
                )
              );
            case 'loanAmount':
              return client.loanAmount?.toString() === lowerCaseValue;
            case 'loanAmountMore':
              return (
                Number(client.loanAmount?.toString()) >= Number(lowerCaseValue)
              );
            case 'debtCycle':
              return client.debtCycle?.toString() === lowerCaseValue;
            case 'debtLeft':
              return client.debtLeft?.toString() === lowerCaseValue;
            case 'debtLeftMore':
              return (
                Number(client.debtLeft?.toString()) >= Number(lowerCaseValue)
              );
            case 'amountPaid':
              return client.amountPaid?.toString().includes(lowerCaseValue);
            case 'agent':
              const agentUid = this.getAgentUidByName(value);
              return client.agent?.toString().includes(agentUid!);
            case 'debtCycleStartDate':
              if (client.debtCycleStartDate) {
                const [month, , year] = client.debtCycleStartDate.split('-');
                const [searchMonth, searchYear] = lowerCaseValue.split('-');
                return month === searchMonth && year === searchYear;
              }
              return false;
            case 'xWeeksWithoutPayment': {
              // The user typed something (e.g. "3" or "5") into the search bar.
              // Convert that to a number of weeks:
              const weeks = parseInt(lowerCaseValue, 10);
              if (isNaN(weeks) || weeks <= 0) {
                // If they typed something not a valid number, skip or return false
                return false;
              }

              const WEEKS_IN_MS = weeks * 7 * 24 * 60 * 60 * 1000;
              const now = new Date();

              // We only filter if the client has a debtCycleStartDate AND payments
              if (client.debtCycleStartDate && client.payments) {
                const [startMonth, startDay, startYear] =
                  client.debtCycleStartDate.split('-').map(Number);
                const debtCycleStartDate = new Date(
                  startYear,
                  startMonth - 1,
                  startDay
                );

                // If the total time since the debt cycle started is < X weeks, exclude
                if (
                  now.getTime() - debtCycleStartDate.getTime() <
                  WEEKS_IN_MS
                ) {
                  return false;
                }

                // Check if the client made any payment within the last X weeks
                const recentPaymentExists = Object.keys(client.payments).some(
                  (paymentDate) => {
                    const [payMonth, payDay, payYear] = paymentDate
                      .split('-')
                      .map(Number);
                    const paymentDateObj = new Date(
                      payYear,
                      payMonth - 1,
                      payDay
                    );
                    return (
                      now.getTime() - paymentDateObj.getTime() < WEEKS_IN_MS
                    );
                  }
                );

                // We only want those who do NOT have a recent payment
                // (meaning no payment within the last X weeks)
                return !recentPaymentExists;
              }
              return false; // No start date or no payments
            }

            default:
              return false;
          }
        });
      }

      this.totalGivenDate = this.compute.computeExpectedPerDate(current);
      this.numberOfPeople = current.length;
      return of(current);
    } else {
      // If no search text is entered, decide whether to return all or none
      this.totalGivenDate = this.compute.computeExpectedPerDate([]);
      this.numberOfPeople = 0;
      return of(this.clients);
    }
  }
}
