import { RegistrationSubmission, registrationFailureMessage } from 'src/app/utils/registration-submission.util';
import { Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Client } from 'src/app/models/client';
import { Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { TimeService } from 'src/app/services/time.service';

@Component({
  selector: 'app-request-update',
  templateUrl: './request-update.component.html',
  styleUrls: ['./request-update.component.css'],
})
export class RequestUpdateComponent implements OnInit {
  rateDisplay: boolean = false;
  id: any = '';
  employees: Employee[] = [];
  amountToPayDisplay: boolean = false;
  debtCycleDisplay: boolean = false;
  client = new Client();
  private submission?: RegistrationSubmission;
  isLoading = false;
  applicationFee: string = '';
  memberShipFee: string = '';
  savings: string = '';
  loanAmount: string = '';
  middleName: string = '';
  requestDate: string = '';

  applicationFeeOtherDisplay: boolean = false;
  memberShipFeeOtherDisplay: boolean = false;
  savingsOtherDisplay: boolean = false;
  loanAmountOtherDisplay: boolean = false;
  private originalLoanAmount: string = '';
  private originalRequestDate: string = '';
  private originalPhoneNumber: string = '';
  private originalPhoneNumberCaptured = false;

  constructor(
    public auth: AuthService,
    public activatedRoute: ActivatedRoute,
    private data: DataService,
    private router: Router,
    private time: TimeService,
    private performance: PerformanceService
  ) {
    this.id = this.activatedRoute.snapshot.paramMap.get('id');
  }
  ngOnInit(): void {
    this.retrieveClient();
    this.retrieveEmployees();
  }

  retrieveClient(): void {
    this.auth.getAllClients().subscribe((data: any) => {
      if (this.client?.uid) return;
      const selected = data[Number(this.id)];
      if (!selected?.uid) return;
      this.client = JSON.parse(JSON.stringify(selected));
      if (!this.originalPhoneNumberCaptured) {
        this.originalPhoneNumber = this.client?.phoneNumber || '';
        this.originalPhoneNumberCaptured = true;
      }
      this.previousFieldReset();
    });
  }
  previousFieldReset() {
    // reset fields in case nothing is
    this.middleName =
      this.client.middleName === undefined ? '' : this.client.middleName;
    this.applicationFee =
      this.client.applicationFee === undefined
        ? ''
        : this.client.applicationFee;
    this.memberShipFee =
      this.client.membershipFee === undefined ? '' : this.client.membershipFee;
    this.loanAmount =
      this.client.loanAmount === undefined ? '' : this.client.loanAmount;
    this.requestDate =
      this.client.requestDate === undefined ? '' : this.client.requestDate;
    this.originalLoanAmount = this.loanAmount;
    this.originalRequestDate = this.requestDate;
  }

  retrieveEmployees(): void {
    this.auth.getAllEmployees().subscribe((data: any) => {
      this.employees = data;
    });
  }

  displayApplicationFeeOtherAmount() {
    if (this.applicationFee === 'Autre Montant') {
      this.applicationFeeOtherDisplay = true;
      this.applicationFee = '';
    } else {
      this.applicationFeeOtherDisplay = false;
    }
  }
  displaymemberShipFeeOtherAmount() {
    if (this.memberShipFee === 'Autre Montant') {
      this.memberShipFeeOtherDisplay = true;
      this.memberShipFee = '';
    } else {
      this.memberShipFeeOtherDisplay = false;
    }
  }

  displayLoanOtherAmount() {
    if (this.loanAmount === 'Autre Montant') {
      this.loanAmountOtherDisplay = true;
      this.loanAmount = '';
    } else {
      this.loanAmountOtherDisplay = false;
    }
  }

  async registerClientNewDebtCycle() {
    if (this.isLoading) return;
    if (this.submission) { await this.finishSubmission(); return; }
    let inputValid = this.data.numbersValid(
      ...[this.loanAmount, this.savings, this.applicationFee, this.memberShipFee]
        .filter((value) => this.hasValue(value))
        .map((value) => String(value))
    );
    let checkDate =
      !this.hasValue(this.requestDate) ||
      !this.isDateInputValue(this.requestDate) ||
      this.time.validateDateWithInOneWeekNotPastOrTodayCard(this.requestDate);
    if (!inputValid) {
      alert(
        'Assurez-vous que tous les nombres sont valides et supérieurs ou égaux à 0'
      );
      return;
    } else if (!checkDate) {
      alert(`Assurez-vous que la date de Donner L'argent au client\n
        - Est Dans L'intervalle D'Une Semaine\n
        - N'est Pas Aujourdhui ou au Passé
        `);
      return;
    } else {
      let conf = confirm(
        `Vous allez  mettre à jour les information de  ${this.client.firstName} ${this.client.lastName}. Voulez-vous quand même continuer?`
      );
      if (!conf) {
        return;
      }
      this.ensurePhoneHistoryIfChanged();
      const client: Client = JSON.parse(JSON.stringify(this.client));
      this.setClientNewDebtCycleValues(client);
      const changedRequest = this.hasValue(client.requestAmount) && this.hasValue(client.requestDate) &&
        (client.requestAmount !== this.originalLoanAmount || client.requestDate !== this.originalRequestDate);
      const savings = this.savings, date = this.time.todaysDateMonthDayYear();
      const originalAmount = this.originalLoanAmount;
      this.submission = new RegistrationSubmission([
        { stage: 'save-client', save: () => this.data.registerClientRequestUpdate(client) },
        ...(changedRequest ? [{ stage: 'save-totals' as const,
          save: () => this.data.updateUserInfoForRegisterClientRequestUpdate(client, savings, date, originalAmount) }] : []),
      ]);
      await this.finishSubmission();
      return;
    }
  }

  private async finishSubmission(): Promise<void> {
    if (this.isLoading || !this.submission) return;
    this.isLoading = true;
    try {
      await this.submission.run();
      this.submission = undefined;
      this.resetFields();
      this.router.navigate(['/register-portal/' + this.id]);
    } catch (error) {
      const partial = !!this.submission?.completedSteps;
      this.data.logClientRegistrationError(error, this.submission?.stage || 'save-client', this.client.uid);
      if (!partial) this.submission = undefined;
      console.error(error);
      alert(registrationFailureMessage(error, partial));
    } finally {
      this.isLoading = false;
    }
  }
  findAgentWithId(id: string) {
    for (let em of this.employees) {
      if (em.uid === id) {
        return em;
      }
    }
    return null;
  }

  resetFields() {
    this.applicationFee = '';
    this.memberShipFee = '';
    this.savings = '';
    this.loanAmount = '';
    this.middleName = '';
  }
  setClientNewDebtCycleValues(client: Client = this.client) {
    client.requestDate = this.hasValue(this.requestDate) && this.isDateInputValue(this.requestDate)
      ? this.time.convertDateToMonthDayYear(this.requestDate) : this.requestDate;

    if (this.hasValue(this.savings)) {
      client.savingsPayments = { [this.time.todaysDate()]: this.savings };
    }
    client.applicationFee = this.applicationFee;
    client.middleName = this.middleName;
    client.membershipFee = this.memberShipFee;
    client.loanAmount = this.loanAmount;
    client.requestAmount = this.loanAmount;
    client.auditConversationCycleStartedAt ||= client.dateOfRequest;
    client.dateOfRequest = this.time.todaysDate();
  }

  private ensurePhoneHistoryIfChanged(): void {
    const oldPhone = this.originalPhoneNumber;
    const oldNormalized = this.normalizePhone(oldPhone);
    const newNormalized = this.normalizePhone(this.client?.phoneNumber);

    if (!oldNormalized || !newNormalized || oldNormalized === newNormalized) {
      return;
    }

    const history = Array.isArray(this.client.previousPhoneNumbers)
      ? [...this.client.previousPhoneNumbers]
      : [];

    if (!history.some((phone) => this.normalizePhone(phone) === oldNormalized)) {
      history.push(oldPhone);
    }

    this.client.previousPhoneNumbers = history;
  }

  private normalizePhone(value?: string): string {
    return (value || '').replace(/\D+/g, '');
  }

  private hasValue(value: any): boolean {
    return value !== undefined && value !== null && String(value).trim() !== '';
  }

  private isDateInputValue(value: string): boolean {
    return /^\d{4}-\d{1,2}-\d{1,2}$/.test(value);
  }

  get canUpdateClientFields(): boolean {
    return this.auth.isAdmin || this.auth.isAuditTeamViewer;
  }
}
