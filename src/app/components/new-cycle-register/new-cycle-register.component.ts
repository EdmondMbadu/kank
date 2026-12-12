import { Component, OnDestroy, OnInit } from '@angular/core';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFireStorage, AngularFireUploadTask } from '@angular/fire/compat/storage';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subscription } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { Client } from 'src/app/models/client';
import { Avatar, Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { MoneyAvailabilityPolicyService } from 'src/app/services/money-availability-policy.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { recoverOrRetryClientPhotoUpload } from 'src/app/utils/client-photo-recovery.util';
import { RegistrationSubmission, registrationFailureMessage } from 'src/app/utils/registration-submission.util';
import { toAppDate, toAppDateFull } from 'src/app/utils/date-util';
import { emptyAuditConversationAudioFields } from 'src/app/utils/audit-conversation-audio.util';
import {
  createMoneyAvailabilityPolicySnapshot,
  DEFAULT_MONEY_AVAILABILITY_POLICY,
  formatOpenDaysLabel,
  formatMoneyAvailabilityDate,
  getMoneyAvailability,
  MoneyAvailability,
  ResolvedMoneyAvailabilityPolicy,
} from 'src/app/utils/money-availability.util';
import { coerceToNumber } from 'src/app/utils/number-utils';
import {
  calculateLoanBudgetAvailability,
  isLoanBudgetExempt,
} from 'src/app/utils/pending-loan-budget.util';
import {
  OTHER_PRODUCT_SERVICE_OPTION,
  PRODUCT_SERVICE_OPTIONS,
  productServiceSelectionFromStoredValue,
  productServiceStoredValue,
} from 'src/app/utils/product-service.util';
@Component({
  selector: 'app-new-cycle-register',
  templateUrl: './new-cycle-register.component.html',
  styleUrls: ['./new-cycle-register.component.css'],
})
export class NewCycleRegisterComponent implements OnInit, OnDestroy {
  private readonly MIN_LOAN_AMOUNT = 50000;

  rateDisplay: boolean = false;
  id: any = '';
  employees: Employee[] = [];
  amountToPayDisplay: boolean = false;
  debtCycleDisplay: boolean = false;
  client = new Client();
  readonly productServiceOptions = PRODUCT_SERVICE_OPTIONS;
  readonly otherProductServiceOption = OTHER_PRODUCT_SERVICE_OPTION;
  productServiceSelection: string = '';
  otherProductService: string = '';
  applicationFee: string = '0';
  memberShipFee: string = '0';
  savings: string = '';
  loanAmount: string = '';
  middleName: string = '';
  moneyAvailability: MoneyAvailability = getMoneyAvailability(50);
  resolvedMoneyPolicy: ResolvedMoneyAvailabilityPolicy = {
    policy: DEFAULT_MONEY_AVAILABILITY_POLICY,
    source: 'fallback',
    locationId: '',
  };
  requestDate: string = this.moneyAvailability.earliestDateIso;
  private moneyPolicySubscription?: Subscription;
  moneyPolicyLoaded = false;
  maxLoanAmount: number = 0;
  lastPaymentDate: Date | null = null;
  nextEligibleCreditDate: Date | null = null;
  allClients: Client[] = [];
  private clientsLoaded = false;
  private readonly FIXED_APPLICATION_FEE = '5000'; // 5 000 FC
  private readonly FIXED_MEMBERSHIP_FEE = '0'; // 0 FC

  /** phone the client had when this page loaded */
  private originalPhoneNumberAtLoad: string = '';
  private originalHomePictureAtLoad?: Avatar;
  birthDateInput: string = ''; // yyyy-mm-dd (si saisie)
  age: number | null = null; // affichage uniquement

  code: string = '';
  userEnteredCode: string = '';
  isLoading: boolean = false;
  codeVerificationStatus: 'waiting' | 'correct' | 'incorrect' | null = null;
  blockChangeNumber: boolean = false;
  showConfirmation: boolean = false;
  isConfirmed: boolean = false;

  applicationFeeOtherDisplay: boolean = false;
  memberShipFeeOtherDisplay: boolean = false;
  savingsOtherDisplay: boolean = false;
  loanAmountOtherDisplay: boolean = false;

  maxNumberOfClients: number = 0;
  maxNumberOfDaysToLend: Number = 0;
  numberOfCurrentClients = 0;
  references: string[] = [];
  newReference: string = '';
  newReferenceName: string = '';
  newReferencePhone: string = '';
  homePictureUrl: string = '';
  homePictureUploading: boolean = false;
  homeUploadProgress: number | null = null;
  homePictureUploadFailed = false;
  private photoProgressSubscription?: Subscription;
  private submission?: RegistrationSubmission;
  get hasPendingSubmission(): boolean { return !!this.submission; }
  readonly photoUploadMessage = 'La photo de la maison est encore en cours d’envoi. Veuillez patienter avant d’enregistrer.';

  private photoReady(): boolean {
    if (this.homePictureUploading) { alert(this.photoUploadMessage); return false; }
    if (this.homePictureUploadFailed || !this.client.homePicture?.downloadURL) {
      alert('Veuillez sélectionner la photo de la maison et attendre la fin de son envoi.');
      return false;
    }
    return true;
  }

  /** Normalize text so “  Élodie ” === “elodie” */
  private norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

  constructor(
    public auth: AuthService,
    public activatedRoute: ActivatedRoute,
    private data: DataService,
    private router: Router,
    private time: TimeService,
    private performance: PerformanceService,
    private compute: ComputationService,
    private fns: AngularFireFunctions,
    private storage: AngularFireStorage,
    private moneyPolicy: MoneyAvailabilityPolicyService
  ) {
    this.id = this.activatedRoute.snapshot.paramMap.get('id');
  }
  ngOnInit(): void {
    this.moneyPolicySubscription = (this.auth.user$ || of(this.auth.currentUser))
      .pipe(
        switchMap((user) =>
          this.moneyPolicy.resolvedPolicy$(
            user?.uid || this.auth.currentUser?.uid || ''
          )
        )
      )
      .subscribe((resolvedPolicy) => {
        this.resolvedMoneyPolicy = resolvedPolicy;
        this.moneyPolicyLoaded = true;
        if (this.client?.uid) {
          this.syncMoneyAvailability();
        }
      });
    this.retrieveClient();
    this.retrieveEmployees();
  }

  ngOnDestroy(): void {
    this.moneyPolicySubscription?.unsubscribe();
    this.photoProgressSubscription?.unsubscribe();
  }
  phonePattern = /^[0-9]{10}$/;

  isClientPhoneNumberValid(): boolean {
    return this.phonePattern.test((this.client?.phoneNumber || '').trim());
  }

  get clientPhoneValidationMessage(): string {
    const phoneNumber = (this.client?.phoneNumber || '').trim();

    if (!phoneNumber || this.isClientPhoneNumberValid()) return '';
    if (!/^\d+$/.test(phoneNumber)) {
      return 'Entrez uniquement des chiffres (10 chiffres requis).';
    }

    const missingDigits = 10 - phoneNumber.length;
    if (missingDigits > 0) {
      return `Il manque ${missingDigits} chiffre${
        missingDigits > 1 ? 's' : ''
      }. Entrez exactement 10 chiffres.`;
    }

    return 'Entrez exactement 10 chiffres.';
  }

  canAddRef(): boolean {
    return (
      this.newReferenceName?.trim().length > 1 &&
      this.phonePattern.test((this.newReferencePhone || '').trim())
    );
  }

  retrieveClient(): void {
    this.auth.getAllClients().subscribe((data: any) => {
      const clients = Array.isArray(data) ? data : [];
      this.allClients = clients.filter(Boolean);
      this.clientsLoaded = Array.isArray(data);
      this.numberOfCurrentClients = this.data.findClientsWithDebts(
        this.allClients
      ).length; // clients with debt number
      this.maxNumberOfClients = Number(this.auth.currentUser.maxNumberOfClients)
        ? Number(this.auth.currentUser.maxNumberOfClients)
        : this.data.generalMaxNumberOfClients;
      this.maxNumberOfDaysToLend = Number(
        this.auth.currentUser.maxNumberOfDaysToLend
      )
        ? Number(this.auth.currentUser.maxNumberOfDaysToLend)
        : this.data.generalMaxNumberOfDaysToLend;
      if (this.client?.uid) {
        // Refresh derived eligibility without replacing edits or upload state.
        this.refreshCreditEligibility();
        return;
      }
      const selected = clients[Number(this.id)];
      if (!selected?.uid) return;
      this.client = JSON.parse(JSON.stringify(selected));
      this.initializeProductServiceSelection(this.client?.profession);
      this.homePictureUrl = this.client?.homePicture?.downloadURL || '';
      this.originalPhoneNumberAtLoad = this.client?.phoneNumber || '';
      this.originalHomePictureAtLoad = this.client?.homePicture
        ? { ...this.client.homePicture }
        : undefined;
      // Guarantee the array exists so later merges are predictable
      if (!Array.isArray(this.client.previousPhoneNumbers)) {
        this.client.previousPhoneNumbers = [];
      }
      if (!Array.isArray(this.client.previousHomePictures)) {
        this.client.previousHomePictures = [];
      }
      this.updateAge(); // calcule l’âge si birthDate existe déjà
      this.middleName =
        this.client.middleName !== undefined ? this.client.middleName : '';
      this.refreshCreditEligibility();
      this.syncMoneyAvailability();
      /* <<< NEW: pre‑select fixed fees >>> */
      this.applicationFee = this.FIXED_APPLICATION_FEE;
      this.memberShipFee = this.FIXED_MEMBERSHIP_FEE;
      this.applicationFeeOtherDisplay = false;
      this.memberShipFeeOtherDisplay = false;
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
  /** Return true if another client already has *exactly* the same names */
  private nameExists(): boolean {
    const { firstName, middleName = '', lastName, uid } = this.client;

    return this.allClients.some(
      (c) =>
        this.norm(c.firstName) === this.norm(firstName) &&
        this.norm(c.middleName) === this.norm(middleName) &&
        this.norm(c.lastName) === this.norm(lastName) &&
        c.uid !== uid // ignore the client we’re editing
    );
  }

  registerClientNewDebtCycle() {
    if (this.isLoading) return;
    if (this.submission) { this.showConfirmation = true; return; }
    if (!this.photoReady()) return;
    if (!this.moneyPolicyLoaded) {
      alert(
        'La règle de disponibilité est encore en cours de chargement. Réessayez dans un instant.'
      );
      return;
    }

    this.syncProfessionFromProductService();
    this.syncMoneyAvailability();
    const normalizedLoanAmount = coerceToNumber(this.loanAmount);
    let inputValid = this.data.numbersValid(
      normalizedLoanAmount?.toString() ?? this.loanAmount,
      this.savings,
      this.applicationFee,
      this.memberShipFee
    );
    const checkDate = this.isRequestDateAllowed();
    // Just before you compute missingFields, add:
    this.tryAutoAdd();

    let missingFields: string[] = [];

    if (!this.client.firstName?.trim()) missingFields.push('Prénom');
    if (!this.middleName?.trim()) missingFields.push('Post-nom');
    if (!this.client.lastName?.trim()) missingFields.push('Nom');
    if (!this.client.phoneNumber?.trim()) missingFields.push('Téléphone');
    if (!this.client.profession?.trim())
      missingFields.push('Produit / Service');
    if (!this.client.businessCapital?.toString().trim())
      missingFields.push('Capital');
    if (this.homePictureUploading)
      missingFields.push('Photo de la maison visitée en cours de chargement');
    if (!this.client.homePicture) missingFields.push('Photo de la maison visitée');
    if (!this.client.homeAvenue?.trim())
      missingFields.push('Avenue du domicile');
    if (!this.client.homeQuartier?.trim())
      missingFields.push('Quartier du domicile');
    if (!this.client.homeCommune?.trim())
      missingFields.push('Commune du domicile');
    if (!this.client.homeNumber?.trim())
      missingFields.push('Numéro du domicile');
    if (!this.client.businessAddress?.trim())
      missingFields.push('Adresse Business');
    if (!this.applicationFee?.toString().trim())
      missingFields.push('Frais de dossier');
    if (!this.memberShipFee?.toString().trim())
      missingFields.push("Frais d'adhésion");
    if (!this.savings?.toString().trim()) missingFields.push('Épargne');
    if (!this.loanAmount?.toString().trim())
      missingFields.push('Montant demandé');
    if (!this.requestDate?.trim())
      missingFields.push("Date de don de l'argent");
    if (!this.references || this.references.length === 0)
      missingFields.push('Références');

    if (!this.client.profilePicture) missingFields.push('Photo du client');

    if (!this.client.birthDate && !this.birthDateInput?.trim()) {
      missingFields.push('Date de naissance');
    }

    if (missingFields.length > 0) {
      alert(
        '⚠️ Veuillez compléter les champs suivants :\n\n- ' +
          missingFields.join('\n- ')
      );
      return;
    }

    if (!this.isClientPhoneNumberValid()) {
      alert(
        'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
      );
      return;
    }

    const today = new Date(); // current computer date
    if (today.getDate() > Number(this.maxNumberOfDaysToLend)) {
      alert(
        `Les enregistrements de clients ne peuvent qu' être effectués du 1ᵉʳ au ${this.maxNumberOfDaysToLend} de ce mois.
          '\nVeuillez attendre le début du mois prochain.`
      );
      return; // 💥 abort immediately
    }
    // ---- Naissance / âge ----
    if (!this.client.birthDate && this.birthDateInput === '') {
      alert('Veuillez renseigner la date de naissance.');
      return;
    }
    if (this.age !== null && this.age < 21) {
      alert('Le client doit avoir au moins 21 ans.');
      return;
    } else if (!inputValid) {
      alert(
        'Assurez-vous que tous les nombres sont valides et supérieurs ou égaux à 0'
      );
      return;
    } else if (normalizedLoanAmount === null) {
      alert('Le montant à prêter doit être un nombre valide.');
      return;
    } else if (normalizedLoanAmount < this.MIN_LOAN_AMOUNT) {
      alert(
        `Le montant à prêter doit être supérieur ou égal à ${this.MIN_LOAN_AMOUNT.toLocaleString(
          'fr-FR'
        )} FC.`
      );
      return;
    } else if (!checkDate) {
      alert(
        `La date de remise ne peut pas être antérieure au ${this.earliestMoneyDateLabel}.`
      );
      return;
    } else if (
      Number(this.applicationFee) < 5000 &&
      Number(this.memberShipFee) < 5000
    ) {
      alert(
        "Les frais d'inscription ou d'adhesion doit etre minimum 5000 FC pour le nouveau cycle."
      );
      return;
    } else if (this.nameExists()) {
      alert(
        'Un client possédant exactement le même prénom, nom et post‑nom existe déjà.'
      );
      return;
    } else if (!this.validateLoanBudget(normalizedLoanAmount)) {
      return;
    } else if (this.maxLoanAmount < normalizedLoanAmount) {
      if (this.shouldShowCreditEligibilityDate) {
        alert(
          `Ce client ne peut pas encore demander un nouveau crédit. Il pourra faire une demande à partir du ${this.nextEligibleCreditDateLabel}. Dernier paiement enregistré : ${this.lastPaymentDateLabel}.`
        );
        return;
      }
      alert(
        `Le montant maximum que vous pouvez emprunter est de ${this.maxLoanAmount} FC par rapport avec votre score credit. Reduisez votre montant de prêt`
      );
      return;
    } else if (
      this.client.profilePicture === undefined ||
      this.client.profilePicture === null
    ) {
      alert('Veuillez ajouter une photo de profil du client pour continuer');
      return;
    }
    // if the client has reached the maximum number of clients allowed and the credit score is less than 70 for the given client. don't register them.
    // but if the credit score of the given client is greater than 70, then register them regardless of the  number of clients the team has.
    else if (
      this.numberOfCurrentClients >= this.maxNumberOfClients &&
      Number(this.client.creditScore) < 70
    ) {
      alert(
        `Vous avez depassez la limite de clients autorisez. La limite est de ${
          this.maxNumberOfClients
        } clients. Vous devez enlever ${
          this.numberOfCurrentClients - this.maxNumberOfClients + 1
        } clients avant d'ajouter.`
      );
      return;
    } else if (this.savingsPaidAtleast30PercentOfLoanAmount() === false) {
      return;
    } else if (this.codeVerificationStatus !== 'correct') {
      alert('Veuillez vérifier votre code de vérification');
      return;
    } else {
      this.loanAmount = normalizedLoanAmount.toString();
      // let conf = confirm(
      //   `Vous allez enregistré ${this.client.firstName} ${this.client.lastName} pour un nouveau cycle. Voulez-vous quand même continuer?`
      // );
      // if (!conf) {
      //   return;
      // }
      this.proceed();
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

  savingsPaidAtleast30PercentOfLoanAmount() {
    const savings =
      (coerceToNumber(this.savings) ?? 0) +
      (coerceToNumber(this.client.savings) ?? 0);
    const loanAmount = coerceToNumber(this.loanAmount) ?? 0;
    const percent = this.getRequiredSavingsPercent();
    const requiredSavings = loanAmount * (percent / 100);
    const savingsToAdd =
      requiredSavings - (coerceToNumber(this.client.savings) ?? 0);
    if (savings < requiredSavings) {
      alert(
        `Le montant d'épargne doit être au moins ${percent}% du montant du prêt. Le montant minimum d'épargne pour ce nouveau cycle est de ${Math.round(
          requiredSavings
        )} FC. Vous devez ajouter au moins ${Math.round(
          savingsToAdd
        )} FC d'épargne pour continuer.`
      );
      return false;
    }
    return true;
  }

  get minimumSavingsRequiredForRequestedLoan(): number {
    const loanAmount = coerceToNumber(this.loanAmount) ?? 0;
    return Math.round(loanAmount * (this.getRequiredSavingsPercent() / 100));
  }

  getRequiredSavingsPercent(): number {
    const raw = Number(this.auth.currentUser?.savingsRequiredPercent);
    return Number.isFinite(raw) && raw > 0 ? raw : 30;
  }

  get earliestMoneyDateLabel(): string {
    return formatMoneyAvailabilityDate(this.moneyAvailability.earliestDate);
  }

  get moneyAvailabilityTitle(): string {
    return formatOpenDaysLabel(this.moneyAvailability.openDays);
  }

  get moneyAvailabilityMessage(): string {
    if (
      this.moneyAvailability.tier === 'best' &&
      this.moneyAvailability.openDays === 1
    ) {
      return "Meilleur client. L'argent est disponible dès le prochain jour ouvrable selon la règle active de votre localisation.";
    }

    if (this.moneyAvailability.tier === 'best') {
      return `Meilleur client. Cette date suit la règle active de votre localisation.`;
    }

    return 'Ce délai correspond au score de crédit actuel et à la règle active de votre localisation.';
  }

  get moneyAvailabilityPolicyLabel(): string {
    return this.resolvedMoneyPolicy.source === 'location'
      ? 'Exception de cette localisation'
      : 'Règle générale';
  }

  onRequestDateChange(_value: string): void {
    this.requestDate = this.moneyAvailability.earliestDateIso;
  }

  onRequestDateInput(input: HTMLInputElement): void {
    this.onRequestDateChange(input.value);
    input.value = this.requestDate;
  }

  isRequestDateAllowed(): boolean {
    return this.requestDate === this.moneyAvailability.earliestDateIso;
  }

  private syncMoneyAvailability(): void {
    const score = Number(this.client?.creditScore);
    this.moneyAvailability = getMoneyAvailability(
      Number.isFinite(score) ? score : 50,
      new Date(),
      this.resolvedMoneyPolicy.policy
    );

    this.requestDate = this.moneyAvailability.earliestDateIso;
  }

  resetFields() {
    this.applicationFee = '';
    this.memberShipFee = '';
    this.savings = '';
    this.loanAmount = '';
    this.middleName = '';
    this.birthDateInput = '';
    this.age = null;
    this.homePictureUrl = this.client?.homePicture?.downloadURL || '';
    this.homePictureUploading = false;
  }

  private setClientNewDebtCycleValues(client: Client): void {
    this.syncProfessionFromProductService();
    /* ----- DATE FIELDS (use new helper) ----- */
    const today = toAppDateFull(new Date());

    client.requestDate = toAppDate(this.requestDate);
    client.moneyAvailabilityMinimumDate =
      this.moneyAvailability.earliestDateIso;
    client.moneyAvailabilityPolicySnapshot =
      createMoneyAvailabilityPolicySnapshot(
        this.moneyAvailability,
        this.resolvedMoneyPolicy
      );
    client.dateOfRequest = today;
    client.auditConversationCycleStartedAt = today;
    Object.assign(client, emptyAuditConversationAudioFields());
    client.homeAvenue = client.homeAvenue?.trim();
    client.homeQuartier = client.homeQuartier?.trim();
    client.homeCommune = client.homeCommune?.trim();
    client.homeNumber = client.homeNumber?.trim();
    client.homeAddress = this.buildPreciseHomeAddress();
    /* --- BirthDate : uniquement si elle n’existe pas déjà et a été saisie --- */
    if (!client.birthDate && this.birthDateInput) {
      client.birthDate = toAppDate(this.birthDateInput); // jj-mm-aaaa
    }

    /* ----- UNCHANGED FIELDS ↓ ---------------- */
    client.previousSavingsPayments = { ...client.savingsPayments };
    client.previousPayments = {
      ...client.previousPayments,
      ...client.payments,
    };
    client.previousPaymentSources = {
      ...client.previousPaymentSources,
      ...client.paymentSources,
    };
    client.savingsPayments = {};
    client.paymentSources = {};

    client.savings = (
      Number(client.savings) + Number(this.savings)
    ).toString();

    client.savingsPayments = { [today]: this.savings };
    client.applicationFee = this.applicationFee;
    client.membershipFee = this.memberShipFee;
    client.loanAmount = this.loanAmount;
    client.requestAmount = this.loanAmount;
    client.references = [...this.references];

    client.applicationFeePayments = { [today]: this.applicationFee };
    client.membershipFeePayments = { [today]: this.memberShipFee };
    client.comments = [];
  }

  get showOtherProductServiceInput(): boolean {
    return this.productServiceSelection === this.otherProductServiceOption;
  }

  onProductServiceSelectionChange(): void {
    if (!this.showOtherProductServiceInput) {
      this.otherProductService = '';
    }
    this.syncProfessionFromProductService();
  }

  onOtherProductServiceChange(): void {
    this.syncProfessionFromProductService();
  }

  private initializeProductServiceSelection(
    storedValue: string | null | undefined
  ): void {
    const state = productServiceSelectionFromStoredValue(storedValue);
    this.productServiceSelection = state.selection;
    this.otherProductService = state.customValue;
    this.syncProfessionFromProductService();
  }

  private syncProfessionFromProductService(): void {
    if (!this.productServiceSelection) {
      this.client.profession = (this.client.profession ?? '').trim();
      return;
    }

    this.client.profession = productServiceStoredValue(
      this.productServiceSelection,
      this.otherProductService
    );
  }
  proceed() {
    this.toggle('showConfirmation');
  }

  // -------------------------------------------------------
  async submitNewCycleRegistration() {
    if (this.isLoading) return;
    if (!this.isConfirmed) {
      alert('Veuillez confirmer que vous avez respecté toutes les règles.');
      return;
    }
    if (!this.moneyPolicyLoaded) {
      alert('La règle de disponibilité est encore en cours de chargement. Réessayez dans un instant.');
      return;
    }
    if (!this.submission) {
      if (!this.photoReady()) return;
      const amount = coerceToNumber(this.loanAmount);
      if (amount === null || !this.validateLoanBudget(amount)) return;
    }
    this.isLoading = true;
    try {
      if (!this.submission) {
        this.syncMoneyAvailability();
        this.syncProfessionFromProductService();
        const original: Client = JSON.parse(JSON.stringify(this.client));
        const payload: Client = JSON.parse(JSON.stringify(this.client));
        this.ensurePhoneHistoryIfChanged(payload);
        this.ensureHomePictureHistoryIfChanged(payload);
        this.setClientNewDebtCycleValues(payload);
        const savings = Number(this.savings), date = toAppDate(new Date());
        this.submission = new RegistrationSubmission([
          { stage: 'archive-cycle', save: () => this.data.saveCurrentCycle(original) },
          { stage: 'save-client', save: () => this.data.registerNewDebtCycle(payload) },
          { stage: 'save-totals', save: () => this.data.updateUserInfoForRegisterClientNewDebtCycleOfflineSafe(payload, savings, date) },
        ]);
      }
      await this.submission.run();
      this.submission = undefined;
      this.showConfirmation = false;
      this.isConfirmed = false;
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

  private validateLoanBudget(requestedAmount: number): boolean {
    // Best clients deliberately remain outside the team budget calculation.
    if (isLoanBudgetExempt(this.client)) {
      return true;
    }

    if (!this.clientsLoaded) {
      alert(
        'Le budget des emprunts est encore en cours de chargement. Réessayez dans un instant.'
      );
      return false;
    }

    const budget = calculateLoanBudgetAvailability(
      this.auth.currentUser?.monthBudget,
      this.allClients
    );
    if (budget.monthlyBudget === null || budget.available === null) {
      alert(
        "Le budget mensuel des emprunts est invalide. L'enregistrement est bloqué pour éviter un dépassement. Veuillez corriger le budget dans Trésorerie."
      );
      return false;
    }

    if (budget.invalidRequests.length > 0) {
      const firstClient = budget.invalidRequests[0].clientName;
      alert(
        `Impossible de vérifier le budget : le montant demandé de ${firstClient} est invalide. Corrigez cette demande avant de continuer.`
      );
      return false;
    }

    if (requestedAmount > budget.available) {
      alert(
        `Vous n'avez pas assez d'argent dans votre budget mensuel de prêt pour effectuer cette transaction. Votre budget restant est de ${Math.max(
          budget.available,
          0
        ).toLocaleString('fr-FR')} FC.`
      );
      return false;
    }

    return true;
  }
  toggle(property: 'isLoading' | 'showConfirmation') {
    this[property] = !this[property];
  }
  onImageClick(id: string): void {
    if (this.homePictureUploading || this.isLoading || this.submission) return;
    const fileInput = document.getElementById(id) as HTMLInputElement | null;
    fileInput?.click();
  }

  private buildPreciseHomeAddress(): string {
    return `N° ${this.client.homeNumber?.trim()}, Av. ${this.client.homeAvenue?.trim()}, Q/${this.client.homeQuartier?.trim()}, C/${this.client.homeCommune?.trim()}, Kinshasa`;
  }

  async startHomePictureUpload(event: FileList) {
    if (this.homePictureUploading || this.isLoading || this.submission) return;
    const file = event?.item(0);

    if (file?.type.split('/')[0] !== 'image') {
      console.log('unsupported file type');
      return;
    }
    if (file?.size >= 20000000) {
      alert(
        "L'image est trop grande. La Taille maximale du fichier est de 10MB"
      );
      return;
    }

    const localPreviewUrl = URL.createObjectURL(file);
    this.homePictureUrl = localPreviewUrl;
    this.homePictureUploading = true;
    this.homeUploadProgress = null;
    this.homePictureUploadFailed = false;
    const uniqueSuffix = Date.now();
    const path = `clients-home/${this.client.firstName}-${this.client.middleName}-${this.client.lastName}-${uniqueSuffix}`;
    const previousPictureUrl = this.client?.homePicture?.downloadURL || '';

    try {
      const task: AngularFireUploadTask = this.storage.upload(path, file);
      this.photoProgressSubscription = task.percentageChanges?.().subscribe({
        next: value => this.homeUploadProgress = typeof value === 'number' && Number.isFinite(value)
          ? Math.max(0, Math.min(100, Math.round(value))) : null,
        error: () => {},
      });
      const uploadTask = await task;
      const downloadURL = await uploadTask.ref.getDownloadURL();
      this.homePictureUrl = downloadURL;
      this.client.homePicture = {
        path: path,
        downloadURL,
        size: uploadTask.totalBytes.toString(),
      };
    } catch (error) {
      this.homeUploadProgress = null;
      console.error('Error uploading home picture:', error);
      const recovered = await recoverOrRetryClientPhotoUpload(
        this.fns,
        this.storage,
        error,
        path,
        file
      );

      if (recovered) {
        this.homePictureUrl = recovered.downloadURL;
        this.client.homePicture = {
          path,
          downloadURL: recovered.downloadURL,
          size: recovered.size || file.size.toString(),
        };
      } else {
        this.homePictureUrl = previousPictureUrl;
        this.homePictureUploadFailed = true;
        this.data.logClientRegistrationError(error, 'home-photo', this.client.uid);
        alert('L’envoi de la photo de la maison a échoué. Sélectionnez à nouveau la photo et attendez la fin de son envoi. Vos informations sont conservées.');
      }
    } finally {
      this.photoProgressSubscription?.unsubscribe();
      URL.revokeObjectURL(localPreviewUrl);
      this.homePictureUploading = false;
    }
  }
  sendMyVerificationCode() {
    const { phoneNumber, uid } = this.client;

    if (!this.isClientPhoneNumberValid()) {
      alert(
        'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
      );
      return;
    }

    if (
      this.allClients.some(
        (cl) => cl.phoneNumber === phoneNumber && cl.uid !== uid
      )
    ) {
      alert(
        'Ce numéro de téléphone est déjà utilisé par un autre client. Veuillez utiliser un autre numéro de téléphone.'
      );
      return;
    }

    this.toggle('isLoading');

    const callable = this.fns.httpsCallable('sendVerificationCode');
    callable({ phoneNumber, name }).subscribe({
      next: (result) => {
        // console.log('Verification code sent:', result.code);
        this.code = result.code;
        this.blockChangeNumber = true;
        // You can store result.code if you want local verification
        alert('Code de vérification envoyé avec succès');
        this.toggle('isLoading');
      },
      error: (err) => {
        console.error('Error sending verification code:', err);
        alert('Erreur lors de l envoi du code de vérification. Essayez encore');
        this.toggle('isLoading');
      },
    });
    // this.toggle('isLoading');
  }
  verifyMyCode() {
    const enteredCode = this.userEnteredCode?.toString() || '';

    // Wait until user enters at least 4 digits before checking
    if (enteredCode.length < 4) {
      this.codeVerificationStatus = 'waiting';
      return;
    }

    // Validate code correctness
    if (parseInt(enteredCode, 10) === parseInt(this.code, 10)) {
      this.codeVerificationStatus = 'correct';
    } else {
      this.codeVerificationStatus = 'incorrect';
    }
  }
  updateAge(): void {
    const src = this.client.birthDate || this.birthDateInput;
    if (!src) {
      this.age = null;
      return;
    }

    const today = new Date();
    const dob = new Date(src);
    let a = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      a--;
    }
    this.age = a;
  }

  addReference(): void {
    if (this.references.length >= 3) {
      alert("Vous ne pouvez ajouter que jusqu'à 3 références.");
      return;
    }

    const name = (this.newReferenceName || '').trim();
    const phone = (this.newReferencePhone || '').trim();

    if (!name) {
      alert('Veuillez entrer le nom du référent.');
      return;
    }
    if (!phone) {
      alert('Veuillez entrer un numéro de téléphone.');
      return;
    }
    if (!this.phonePattern.test(phone)) {
      alert('Le numéro de téléphone doit contenir exactement 10 chiffres.');
      return;
    }

    // Empêche les doublons exacts
    const formatted = `${name} - ${phone}`;
    if (this.references.includes(formatted)) {
      alert('Cette référence a déjà été ajoutée.');
      return;
    }

    this.references.push(formatted);
    this.newReferenceName = '';
    this.newReferencePhone = '';
  }
  tryAutoAdd(): void {
    // Ajoute automatiquement si les deux champs sont valides
    if (this.references.length < 3 && this.canAddRef()) {
      this.addReference();
    }
  }
  removeReference(index: number): void {
    this.references.splice(index, 1);
  }

  /** Parse payment key "M-D-YYYY-HH-mm-ss" (no leading zeros needed) into Date */
  private parsePaymentKey(key: string): Date | null {
    const parts = key.split('-').map((n) => Number(n));
    if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n)))
      return null;
    const [M, D, Y, h, m, s] = parts;
    const d = new Date(Y, M - 1, D, h, m, s);
    return Number.isNaN(+d) ? null : d;
  }

  /** Find the most recent payment date from client.payments keys */
  private getLastPaymentDate(
    payments: Record<string, any> | undefined
  ): Date | null {
    if (!payments || typeof payments !== 'object') return null;
    let latest: Date | null = null;
    for (const k of Object.keys(payments)) {
      const d = this.parsePaymentKey(k);
      if (d && (!latest || d > latest)) latest = d;
    }
    return latest;
  }

  /** Returns true if at least 6 calendar months have passed since `since` */
  private sixMonthsHavePassed(since: Date): boolean {
    const plus6 = this.addMonths(since, 6);
    return new Date() >= plus6;
  }

  private addMonths(baseDate: Date, months: number): Date {
    const next = new Date(baseDate);
    next.setMonth(next.getMonth() + months);
    return next;
  }

  private syncCreditEligibilityState(): void {
    this.lastPaymentDate = this.getLastPaymentDate(this.client?.payments);
    this.nextEligibleCreditDate = this.lastPaymentDate
      ? this.addMonths(this.lastPaymentDate, 6)
      : null;
  }

  private refreshCreditEligibility(): void {
    this.syncCreditEligibilityState();
    this.maybeResetCreditScoreFromDormancy();
    this.syncCreditEligibilityState();
    this.maxLoanAmount = this.client?.creditScore !== undefined
      ? this.compute.getMaxLendAmount(Number(this.client.creditScore)) : 400000;
  }

  get shouldShowCreditEligibilityDate(): boolean {
    return (
      Number(this.client?.creditScore ?? 0) <= 0 &&
      this.maxLoanAmount === 0 &&
      !!this.nextEligibleCreditDate
    );
  }

  get nextEligibleCreditDateLabel(): string {
    if (!this.nextEligibleCreditDate) {
      return 'date inconnue';
    }

    return this.nextEligibleCreditDate.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  get dormantRecoveryLoanAmount(): number {
    return this.compute.getMaxLendAmount(50);
  }

  get lastPaymentDateLabel(): string {
    if (!this.lastPaymentDate) {
      return 'Aucun paiement enregistré';
    }

    return this.lastPaymentDate.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  /**
   * If creditScore ≤ 0 and the last payment is ≥ 6 months ago, set score to 50 (once).
   * This updates `this.client.creditScore` so later validations & save calls persist it.
   */
  private maybeResetCreditScoreFromDormancy(): void {
    const score = Number(this.client?.creditScore ?? 0);
    if (score <= 0) {
      const last = this.getLastPaymentDate(this.client?.payments);
      if (last && this.sixMonthsHavePassed(last)) {
        this.client.creditScore = '50';
      }
    }
  }

  /** compare numbers without spaces/dashes/etc. */
  private normalizePhone(p?: string): string {
    return (p || '').replace(/\D+/g, '');
  }

  /** If phone changed vs when the page loaded, push old phone into history (no dups) */
  private ensurePhoneHistoryIfChanged(client: Client = this.client): void {
    const oldNorm = this.normalizePhone(this.originalPhoneNumberAtLoad);
    const newNorm = this.normalizePhone(client?.phoneNumber);

    if (!oldNorm || !newNorm || oldNorm === newNorm) return;

    const list = Array.isArray(client.previousPhoneNumbers)
      ? [...client.previousPhoneNumbers]
      : [];

    const alreadyInList = list.some((p) => this.normalizePhone(p) === oldNorm);

    if (!alreadyInList && this.originalPhoneNumberAtLoad) {
      // store the exact old formatting
      list.push(this.originalPhoneNumberAtLoad);
    }

    client.previousPhoneNumbers = list;
  }

  private ensureHomePictureHistoryIfChanged(client: Client = this.client): void {
    const oldPicture = this.originalHomePictureAtLoad;
    const newPicture = client?.homePicture;
    if (!oldPicture?.downloadURL || !newPicture?.downloadURL) return;
    if (
      oldPicture.downloadURL === newPicture.downloadURL ||
      (!!oldPicture.path && oldPicture.path === newPicture.path)
    ) {
      return;
    }

    const list = Array.isArray(client.previousHomePictures)
      ? [...client.previousHomePictures]
      : [];
    const alreadyInList = list.some(
      (picture) =>
        picture?.downloadURL === oldPicture.downloadURL ||
        (!!picture?.path && picture.path === oldPicture.path)
    );

    if (!alreadyInList) {
      list.unshift({
        ...oldPicture,
        replacedAt: new Date().toISOString(),
        replacedBy: this.auth.currentUser?.uid ?? null,
        replacedByName: [
          this.auth.currentUser?.firstName,
          this.auth.currentUser?.lastName,
        ]
          .filter(Boolean)
          .join(' ')
          .trim(),
      });
    }

    client.previousHomePictures = list;
  }
}
