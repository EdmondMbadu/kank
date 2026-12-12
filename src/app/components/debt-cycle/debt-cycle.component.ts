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
  selector: 'app-debt-cycle',
  templateUrl: './debt-cycle.component.html',
  styleUrls: ['./debt-cycle.component.css'],
})
export class DebtCycleComponent implements OnInit {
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
  payRange: string = '';
  middleName: string = '';
  interestRate: string = '';
  amountToPay: string = '';
  debtCycleStartDate: string = '';
  debtCycleEndDate: string = '';

  applicationFeeOtherDisplay: boolean = false;
  memberShipFeeOtherDisplay: boolean = false;
  savingsOtherDisplay: boolean = false;
  loanAmountOtherDisplay: boolean = false;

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
    });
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
  displaySavingsOtherAmount() {
    if (this.savings === 'Autre Montant') {
      this.savingsOtherDisplay = true;
      this.savings = '';
    } else {
      this.savingsOtherDisplay = false;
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

  async initiateClientNewDebtCycle() {
    if (this.isLoading) return;
    if (this.submission) { await this.finishSubmission(); return; }
    let inputValid = this.data.numbersValid(
      this.loanAmount,
      this.savings,
      this.applicationFee,
      this.memberShipFee
    );
    if (
      this.loanAmount === '' ||
      this.applicationFee === '' ||
      this.middleName === '' ||
      this.memberShipFee === '' ||
      this.savings === '' ||
      this.amountToPay === '' ||
      this.interestRate === '' ||
      this.payRange === '' ||
      this.debtCycleStartDate === '' ||
      this.debtCycleEndDate === '' ||
      this.client.agent === ''
    ) {
      alert('Completer tous les données');
      return;
    } else if (!inputValid) {
      alert(
        'Assurez-vous que tous les nombres sont valides et supérieurs ou égaux à 0'
      );
      return;
    } else {
      let conf = confirm(
        `Vous allez emprunté ${this.loanAmount} FC a ${this.client.firstName} ${this.client.lastName}. Voulez-vous quand même continuer ?`
      );
      if (!conf) {
        return;
      }
      const client: Client = JSON.parse(JSON.stringify(this.client));
      this.setClientNewDebtCycleValues(client);
      const savings = this.savings, date = this.time.todaysDateMonthDayYear();
      this.submission = new RegistrationSubmission([
        { stage: 'save-client', save: () => this.data.initiateNewDebtCycle(client) },
        { stage: 'save-totals', save: () => this.data.updateUserInfoForClientNewDebtCycle(client, savings, date) },
        { stage: 'save-performance', save: () => this.performance.updateUserPerformance(client) },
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
      this.router.navigate(['/client-portal/' + this.id]);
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
  displayRate() {
    if (this.payRange === '' || this.loanAmount === '') {
      return;
    }
    this.rateDisplay = true;
    if (this.payRange == '8') {
      this.interestRate = '40';
    } else {
      this.interestRate = '20';
    }
    this.amountToPay = this.data.computeAmountToPay(
      this.interestRate,
      this.loanAmount
    );
    let result = this.time.computeDateRange();
    this.debtCycleStartDate = result[0];
    this.debtCycleEndDate = result[1];
    this.amountToPayDisplay = true;
    this.debtCycleDisplay = true;
  }

  resetFields() {
    this.payRange = '';
    this.debtCycleStartDate = '';
    this.debtCycleEndDate = '';
    this.applicationFee = '';
    this.memberShipFee = '';
    this.savings = '';
    this.loanAmount = '';
    this.amountToPay = '';
    this.interestRate = '';
    this.middleName = '';
  }
  setClientNewDebtCycleValues(client: Client = this.client) {
    client.savingsPayments = {};
    client.savings = (
      Number(client.savings) + Number(this.savings)
    ).toString();
    client.savingsPayments = { [this.time.todaysDate()]: this.savings };
    client.applicationFee = this.applicationFee;
    client.middleName = this.middleName;
    client.membershipFee = this.memberShipFee;
    client.amountToPay = this.amountToPay;
    client.loanAmount = this.loanAmount;
    client.paymentPeriodRange = this.payRange;
    client.debtCycleStartDate = this.debtCycleStartDate;
    client.debtCycleEndDate = this.debtCycleEndDate;
    client.interestRate = this.interestRate;
  }
}
