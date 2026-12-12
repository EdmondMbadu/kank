import { Component, OnDestroy, OnInit } from '@angular/core';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFireStorage, AngularFireUploadTask } from '@angular/fire/compat/storage';
import { Router } from '@angular/router';
import { Client } from 'src/app/models/client';
import { Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { MoneyAvailabilityPolicyService } from 'src/app/services/money-availability-policy.service';
import { TimeService } from 'src/app/services/time.service';
import { of, Subscription } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { recoverOrRetryClientPhotoUpload } from 'src/app/utils/client-photo-recovery.util';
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
  productServiceStoredValue,
} from 'src/app/utils/product-service.util';

@Component({
  selector: 'app-register-client',
  templateUrl: './register-client.component.html',
  styleUrls: ['./register-client.component.css'],
})
export class RegisterClientComponent implements OnInit, OnDestroy {
  private readonly MIN_LOAN_AMOUNT = 50000;
  readonly registrationCreditScore = 50;

  constructor(
    private router: Router,
    public auth: AuthService,
    public data: DataService,
    private time: TimeService,
    private performance: PerformanceService,
    private fns: AngularFireFunctions,
    private storage: AngularFireStorage,
    private moneyPolicy: MoneyAvailabilityPolicyService
  ) {}
  currentClients: Client[] = [];
  allClients: Client[] = [];
  private clientsLoaded = false;
  private readonly FIXED_APPLICATION_FEE = '5000'; // 5 000 FC
  private readonly FIXED_MEMBERSHIP_FEE = '10000'; // 0 FC

  phonePattern = /^[0-9]{10}$/;

  isClientPhoneNumberValid(): boolean {
    return this.phonePattern.test((this.phoneNumber || '').trim());
  }

  get clientPhoneValidationMessage(): string {
    const phoneNumber = (this.phoneNumber || '').trim();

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

  ngOnInit() {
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
        this.refreshMoneyAvailability();
      });

    this.auth.getAllClients().subscribe((data: any) => {
      // get current clients directly
      this.allClients = Array.isArray(data) ? data.filter(Boolean) : [];
      this.clientsLoaded = Array.isArray(data);
      this.currentClients = this.data.findClientsWithDebts(this.allClients);
      this.numberOfCurrentClients = this.currentClients.length;
    });

    this.maxNumberOfClients = Number(this.auth.currentUser.maxNumberOfClients)
      ? Number(this.auth.currentUser.maxNumberOfClients)
      : this.data.generalMaxNumberOfClients;

    this.maxNumberOfDaysToLend = Number(
      this.auth.currentUser.maxNumberOfDaysToLend
    )
      ? Number(this.auth.currentUser.maxNumberOfDaysToLend)
      : this.data.generalMaxNumberOfDaysToLend;

    /* <<< NEW: pre‑select fixed fees >>> */
    this.applicationFee = this.FIXED_APPLICATION_FEE;
    this.memberShipFee = this.FIXED_MEMBERSHIP_FEE;
    this.applicationFeeOtherDisplay = false;
    this.memberShipFeeOtherDisplay = false;
  }

  ngOnDestroy(): void {
    this.moneyPolicySubscription?.unsubscribe();
    this.photoProgressSubscriptions.unsubscribe();
  }
  employees: Employee[] = [];
  maxNumberOfClients: number = 0;
  maxNumberOfDaysToLend: Number = 0;
  numberOfCurrentClients = 0;
  rateDisplay: boolean = false;
  amountToPayDisplay: boolean = false;
  debtCycleDisplay: boolean = false;
  client = new Client();
  firstName: string = '';
  lastName: string = '';
  middleName: string = '';
  profession: string = '';
  readonly productServiceOptions = PRODUCT_SERVICE_OPTIONS;
  readonly otherProductServiceOption = OTHER_PRODUCT_SERVICE_OPTION;
  productServiceSelection: string = '';
  otherProductService: string = '';
  bussinessCapital: string = '';
  homeAddress: string = '';
  homeAvenue: string = '';
  homeQuartier: string = '';
  homeCommune: string = '';
  homeNumber: string = '';
  businessAddress: string = '';
  phoneNumber: string = '';
  applicationFee: string = '';
  memberShipFee: string = '';
  loanAmount: string = '';
  savings: string = '';
  moneyAvailability: MoneyAvailability = getMoneyAvailability(
    this.registrationCreditScore
  );
  resolvedMoneyPolicy: ResolvedMoneyAvailabilityPolicy = {
    policy: DEFAULT_MONEY_AVAILABILITY_POLICY,
    source: 'fallback',
    locationId: '',
  };
  private moneyPolicySubscription?: Subscription;
  moneyPolicyLoaded = false;
  requestDate: string = this.moneyAvailability.earliestDateIso;
  timeInBusiness: string = '';
  dailyIncome: string = '';
  monthlyIncome: string = '';
  debtInProcess: string = '';
  planToPayDebt: string = '';
  references: string[] = [];
  newReference: string = '';
  collateral: string = '';
  creditworthinessScore: number | null = null;
  showConfirmation: boolean = false;
  isConfirmed: boolean = false;
  birthDate: string = ''; // yyyy-mm-dd, sera sauvegardé
  age: number | null = null; // affichage uniquement, PAS sauvegardé

  applicationFeeOtherDisplay: boolean = false;
  loanAmountOtherDisplay: boolean = false;
  memberShipFeeOtherDisplay: boolean = false;
  savingsOtherDisplay: boolean = false;
  newReferenceName: string = '';
  newReferencePhone: string = '';
  maxLendAmount: number = 400000;

  code: string = '';
  blockChangeNumber: boolean = false;
  userEnteredCode: string = '';
  codeVerificationStatus: 'waiting' | 'correct' | 'incorrect' = 'waiting';
  isLoading: boolean = false;
  url: string = '';
  avatar: any;
  profilePictureUploading = false;
  profileUploadProgress: number | null = null;
  homePictureUrl: string = '';
  homePictureAvatar: any;
  homePictureUploading: boolean = false;
  homeUploadProgress: number | null = null;
  private readonly photoProgressSubscriptions = new Subscription();
  // Once the client write succeeds, retries must only finish the totals write.
  private pendingRegistration?: { client: Client; date: string };

  get photosUploading(): boolean {
    return this.profilePictureUploading || this.homePictureUploading;
  }

  get photoUploadMessage(): string {
    return this.profilePictureUploading
      ? 'La photo du client est encore en cours d’envoi. Veuillez patienter avant d’enregistrer.'
      : 'La photo de la maison est encore en cours d’envoi. Veuillez patienter avant d’enregistrer.';
  }

  private registrationPhotosReady(): boolean {
    if (this.photosUploading) {
      alert(this.photoUploadMessage);
      return false;
    }
    if (!this.avatar?.downloadURL) {
      alert('Veuillez ajouter une photo de profil du client et attendre la fin de son envoi.');
      return false;
    }
    if (!this.homePictureAvatar?.downloadURL) {
      alert('Veuillez ajouter une photo de la maison et attendre la fin de son envoi.');
      return false;
    }
    return true;
  }
  /** ---------- 1.  DUPLICATE‑NAME HELPERS  ---------- */
  private norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

  /** true if *any* saved client already has exactly the same three names */
  private nameExists(): boolean {
    return this.allClients.some(
      (c) =>
        this.norm(c.firstName) === this.norm(this.firstName) &&
        this.norm(c.middleName) === this.norm(this.middleName) &&
        this.norm(c.lastName) === this.norm(this.lastName)
    );
  }

  addNewClient() {
    if (this.isLoading) return;
    if (this.pendingRegistration) {
      this.showConfirmation = true;
      return;
    }
    if (!this.registrationPhotosReady()) return;
    if (!this.moneyPolicyLoaded) {
      alert(
        'La règle de disponibilité est encore en cours de chargement. Réessayez dans un instant.'
      );
      return;
    }

    this.syncProfessionFromProductService();
    let date = this.time.todaysDateMonthDayYear();
    const today = new Date(); // current computer date
    // only for testing.
    this.creditworthinessScore = this.calculateCreditworthiness();
    this.refreshMoneyAvailability();
    const normalizedLoanAmount = coerceToNumber(this.loanAmount);
    const checkDate = this.isRequestDateAllowed();
    let inputValid = this.data.numbersValid(
      this.savings,
      this.applicationFee,
      this.memberShipFee
    );
    let missingFields: string[] = [];
    // Just before you compute missingFields, add:
    this.tryAutoAdd();

    if (!this.lastName?.trim()) missingFields.push('Nom');
    if (!this.middleName?.trim()) missingFields.push('Post-nom');
    if (!this.firstName?.trim()) missingFields.push('Prénom');
    if (!this.phoneNumber?.trim()) missingFields.push('Téléphone');
    if (!this.birthDate?.trim()) missingFields.push('Date de naissance');
    if (!this.profession?.trim()) missingFields.push('Produit / Service');
    if (!this.bussinessCapital?.toString().trim())
      missingFields.push('Capital');
    if (this.homePictureUploading)
      missingFields.push('Photo de la maison visitée en cours de chargement');
    if (!this.homePictureAvatar) missingFields.push('Photo de la maison visitée');
    if (!this.homeAvenue?.trim()) missingFields.push('Avenue du domicile');
    if (!this.homeQuartier?.trim()) missingFields.push('Quartier du domicile');
    if (!this.homeCommune?.trim()) missingFields.push('Commune du domicile');
    if (!this.homeNumber?.trim()) missingFields.push('Numéro du domicile');
    if (!this.businessAddress?.trim()) missingFields.push('Adresse Business');
    if (
      this.timeInBusiness === '' ||
      this.timeInBusiness === null ||
      this.timeInBusiness === undefined
    )
      missingFields.push('Ancienneté dans le business');
    if (!this.dailyIncome?.toString().trim())
      missingFields.push('Revenu journalier');
    if (
      this.debtInProcess === '' ||
      this.debtInProcess === null ||
      this.debtInProcess === undefined
    )
      missingFields.push('Dette en cours');
    if (
      this.planToPayDebt === '' ||
      this.planToPayDebt === null ||
      this.planToPayDebt === undefined
    )
      missingFields.push('Plan de remboursement');
    if (
      this.collateral === '' ||
      this.collateral === null ||
      this.collateral === undefined
    )
      missingFields.push('Garantie');
    if (!this.references || this.references.length === 0)
      missingFields.push('Références');
    if (!this.applicationFee?.toString().trim())
      missingFields.push('Frais de dossier');
    if (!this.memberShipFee?.toString().trim())
      missingFields.push("Frais d'adhésion");
    if (!this.savings?.toString().trim()) missingFields.push('Épargne');
    if (!this.loanAmount?.toString().trim())
      missingFields.push('Montant demandé');
    if (!this.requestDate?.trim())
      missingFields.push("Date de don de l'argent");

    if (missingFields.length > 0) {
      alert(
        `⚠️ Veuillez compléter les champs suivants :\n\n- ${missingFields.join(
          '\n- '
        )}`
      );
      return;
    }

    if (!this.isClientPhoneNumberValid()) {
      alert(
        'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
      );
      return;
    }

    if (today.getDate() > Number(this.maxNumberOfDaysToLend)) {
      alert(
        `Les enregistrements de clients ne peuvent qu' être effectués du 1ᵉʳ au ${this.maxNumberOfDaysToLend} de ce mois.
          '\nVeuillez attendre le début du mois prochain.`
      );
      return; // 💥 abort immediately
    }
    if (this.birthDate === '') {
      alert('Veuillez renseigner la date de naissance.');
      return;
    } else if (this.age !== null && this.age < 21) {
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
    } else if (this.nameExists()) {
      alert(
        'Un client portant exactement le même prénom, post‑nom et nom existe déjà.'
      );
      return;
    } else if (!this.validateLoanBudget(normalizedLoanAmount)) {
      return;
    } else if (
      Number(this.applicationFee) < 5000 &&
      Number(this.memberShipFee) < 5000
    ) {
      alert("Les frais d'inscription ou d'adhesion doit etre minimum 5000 FC.");
      return;
    } else if (this.maxLendAmount < normalizedLoanAmount) {
      alert(
        `Le montant maximum que vous pouvez emprunter est de ${this.maxLendAmount} FC par rapport avec votre score credit. Reduisez votre montant de prêt`
      );
      return;
    } else if (this.numberOfCurrentClients >= this.maxNumberOfClients) {
      alert(
        `Vous avez depassez la limite de clients autorisez. La limite est de ${
          this.maxNumberOfClients
        } clients. Vous devez enlever ${
          this.numberOfCurrentClients - this.maxNumberOfClients + 1
        } clients avant d'ajouter.`
      );
      return;
    } else if (this.url === '' || this.url === undefined) {
      alert('Veuillez ajouter une photo de profil du client pour continuer');
      return;
    } else if (this.savingsPaidAtleast30PercentOfLoanAmount() === false) {
      return;
    } else if (!checkDate) {
      alert(
        `La date de remise ne peut pas être antérieure au ${this.earliestMoneyDateLabel}.`
      );
      return;
    } else if (this.codeVerificationStatus !== 'correct') {
      alert('Veuillez vérifier votre code de vérification');
      return;
    } else {
      this.loanAmount = normalizedLoanAmount.toString();
      this.proceed();
    }
  }
  proceed() {
    this.toggle('showConfirmation');
  }
  async submitRegistration() {
    if (this.isLoading) return;
    if (!this.isConfirmed) {
      alert('Veuillez confirmer que vous avez respecté toutes les règles.');
      return;
    }
    if (!this.moneyPolicyLoaded) {
      alert(
        'La règle de disponibilité est encore en cours de chargement. Réessayez dans un instant.'
      );
      return;
    }

    if (!this.pendingRegistration) {
      if (!this.registrationPhotosReady()) return;
      const normalizedLoanAmount = coerceToNumber(this.loanAmount);
      if (
        normalizedLoanAmount === null ||
        !this.validateLoanBudget(normalizedLoanAmount)
      ) return;
    }

    this.isLoading = true;
    try {
      if (!this.pendingRegistration) {
        this.refreshMoneyAvailability();
        this.setNewClientValues();
        const payload: Client = JSON.parse(JSON.stringify(this.client));
        const date = this.time.todaysDateMonthDayYear();
        await this.auth.registerNewClient(payload);
        this.pendingRegistration = { client: payload, date };
      }
      await this.data.updateUserInfoForRegisterClient(
        this.pendingRegistration.client,
        this.pendingRegistration.date
      );
      this.pendingRegistration = undefined;
      this.showConfirmation = false;
      this.isConfirmed = false;
      this.resetFields();
      this.router.navigate(['info-register']);
    } catch (err) {
      const stage = this.pendingRegistration ? 'save-totals' : 'save-client';
      this.data.logClientRegistrationError(err, stage, this.auth.clientId);
      if (this.pendingRegistration) {
        alert('Le client est enregistré, mais la mise à jour des totaux a échoué. Appuyez à nouveau sur Enregistrer pour terminer sans créer un deuxième client.');
      } else {
        const code = String((err as { code?: string })?.code || '');
        alert(code.includes('permission-denied') || code.includes('unauthenticated')
          ? 'L’enregistrement a été refusé. Vérifiez votre accès avec le responsable. Vos informations sont conservées.'
          : 'L’enregistrement du client a échoué. Vérifiez votre connexion et réessayez. Vos informations et vos photos sont conservées.');
      }
      console.error(err);
    } finally {
      this.isLoading = false;
    }
  }

  private validateLoanBudget(requestedAmount: number): boolean {
    const registrationClient = Object.assign(new Client(), {
      creditScore: this.registrationCreditScore.toString(),
    });
    if (isLoanBudgetExempt(registrationClient)) {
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
    this.calculateCreditworthiness();
  }

  get earliestMoneyDateLabel(): string {
    return formatMoneyAvailabilityDate(this.moneyAvailability.earliestDate);
  }

  get moneyAvailabilityTitle(): string {
    return formatOpenDaysLabel(this.moneyAvailability.openDays);
  }

  get moneyAvailabilityMessage(): string {
    return `Nouveau client — score initial ${this.registrationCreditScore}. Cette date suit la règle active de votre localisation.`;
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

  private refreshMoneyAvailability(): void {
    this.moneyAvailability = getMoneyAvailability(
      this.registrationCreditScore,
      new Date(),
      this.resolvedMoneyPolicy.policy
    );
    this.requestDate = this.moneyAvailability.earliestDateIso;
  }

  resetFields() {
    this.client = new Client();
    this.firstName = '';
    this.lastName = '';
    this.middleName = '';
    this.profession = '';
    this.productServiceSelection = '';
    this.otherProductService = '';
    this.bussinessCapital = '';
    this.homeAddress = '';
    this.homeAvenue = '';
    this.homeQuartier = '';
    this.homeCommune = '';
    this.homeNumber = '';
    this.businessAddress = '';
    this.phoneNumber = '';
    this.applicationFee = '';
    this.memberShipFee = '';
    this.savings = '';
    this.requestDate = this.moneyAvailability.earliestDateIso;
    this.birthDate = '';
    this.age = null;
    this.url = '';
    this.avatar = null;
    this.profilePictureUploading = false;
    this.profileUploadProgress = null;
    this.homePictureUrl = '';
    this.homePictureAvatar = null;
    this.homePictureUploading = false;
    this.homeUploadProgress = null;
  }
  setNewClientValues() {
    this.syncProfessionFromProductService();

    this.client.firstName = this.firstName;
    this.client.lastName = this.lastName;
    this.client.birthDate = this.time.convertDateToMonthDayYear(this.birthDate);
    this.client.middleName = this.middleName;
    this.client.profession = this.profession;
    this.client.businessCapital = this.bussinessCapital;
    this.client.businessAddress = this.businessAddress;
    this.client.phoneNumber = this.phoneNumber;
    this.client.homeAvenue = this.homeAvenue.trim();
    this.client.homeQuartier = this.homeQuartier.trim();
    this.client.homeCommune = this.homeCommune.trim();
    this.client.homeNumber = this.homeNumber.trim();
    this.client.homeAddress = this.buildPreciseHomeAddress();
    this.client.applicationFee = this.applicationFee;
    this.client.membershipFee = this.memberShipFee;
    this.client.savings = this.savings;
    this.client.loanAmount = this.loanAmount;
    this.client.requestAmount = this.loanAmount;
    this.client.requestDate = this.time.convertDateToMonthDayYear(this.requestDate);
    this.client.moneyAvailabilityMinimumDate =
      this.moneyAvailability.earliestDateIso;
    this.client.moneyAvailabilityPolicySnapshot =
      createMoneyAvailabilityPolicySnapshot(
        this.moneyAvailability,
        this.resolvedMoneyPolicy
      );
    this.client.dateOfRequest = this.time.todaysDate();
    this.client.auditConversationCycleStartedAt = this.client.dateOfRequest;
    this.client.profilePicture = this.avatar;
    this.client.homePicture = this.homePictureAvatar;
    this.client.previousHomePictures = [];

    // Additional fields
    this.client.timeInBusiness = this.timeInBusiness;
    this.client.monthlyIncome = (Number(this.dailyIncome) * 25).toFixed(0);
    this.client.debtInProcess = this.debtInProcess;
    this.client.planToPayDebt = this.planToPayDebt;
    this.client.references = [...this.references];
    this.client.collateral = this.collateral;

    // Payments
    this.client.savingsPayments = {
      [this.time.todaysDate()]: this.savings,
    };
    this.client.applicationFeePayments = {
      [this.time.todaysDate()]: this.applicationFee,
    };
    this.client.membershipFeePayments = {
      [this.time.todaysDate()]: this.memberShipFee,
    };

    // New: Calculate and include creditworthiness score
    this.client.creditworthinessScore =
      this.calculateCreditworthiness().toFixed(0);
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

  private syncProfessionFromProductService(): void {
    if (!this.productServiceSelection) {
      this.profession = (this.profession ?? '').trim();
      return;
    }

    this.profession = productServiceStoredValue(
      this.productServiceSelection,
      this.otherProductService
    );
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

  // Handle the selection of a reference from the dropdown
  onReferenceSelect(event: Event): void {
    const selectedValue = (event.target as HTMLSelectElement).value;
    console.log('Selected Reference:', selectedValue);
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

  calculateCreditworthiness(): number {
    const normalizedLoanAmount = coerceToNumber(this.loanAmount) ?? 0;
    let stabilityScore = 0;
    let financialStabilityScore = 0;
    let riskResilienceScore = 0;
    let reputationScore = 0;
    let collateralScore = 0;

    // Stabilité et Performance de l'Entreprise (30%)
    stabilityScore +=
      Number(this.timeInBusiness) >= 2
        ? 10
        : Number(this.timeInBusiness) === 1
        ? 5
        : 0;
    stabilityScore +=
      Number(this.dailyIncome) * 25 > normalizedLoanAmount
        ? 10
        : Number(this.dailyIncome) * 25 === normalizedLoanAmount
        ? 5
        : 0;
    console.log('stability score ', stabilityScore);

    stabilityScore = Math.min(stabilityScore, 10);

    // Stabilité Financière (30%)
    financialStabilityScore +=
      Number(this.debtInProcess) === 0
        ? 10
        : Number(this.debtInProcess) <= 2
        ? 5
        : 0;

    financialStabilityScore = Math.min(financialStabilityScore, 10);

    // Risque et Résilience (20%)
    riskResilienceScore +=
      Number(this.planToPayDebt) >= 2
        ? 10
        : Number(this.planToPayDebt) === 1
        ? 5
        : 0;

    riskResilienceScore = Math.min(riskResilienceScore, 10);

    // Réputation et Références (10%)
    reputationScore +=
      this.references.length >= 3 ? 10 : this.references.length >= 1 ? 5 : 0;

    reputationScore = Math.min(reputationScore, 10);

    // Garanties et Collatéral (10%)
    collateralScore +=
      Number(this.collateral) >= 2 ? 10 : Number(this.collateral) === 1 ? 5 : 0;

    collateralScore = Math.min(collateralScore, 10);

    console.log(
      'stability, financial, risk, reputation, collateral',
      stabilityScore,
      financialStabilityScore,
      riskResilienceScore,
      reputationScore,
      collateralScore
    );

    // Correct total score calculation
    const totalScore =
      (stabilityScore * 30 +
        financialStabilityScore * 30 +
        riskResilienceScore * 20 +
        reputationScore * 10 +
        collateralScore * 10) /
      10;

    this.creditworthinessScore = Math.round(totalScore);
    return Math.round(totalScore);
  }
  toggle(property: 'isLoading' | 'showConfirmation') {
    this[property] = !this[property];
  }
  onImageClick(id: string): void {
    if (this.isLoading || this.pendingRegistration ||
        (id.includes('HomePicture') ? this.homePictureUploading : this.profilePictureUploading)) return;
    const fileInput = document.getElementById(id) as HTMLInputElement;
    fileInput.click();
  }

  private trackPhotoProgress(task: AngularFireUploadTask, profile: boolean): Subscription | undefined {
    const subscription = task.percentageChanges?.().subscribe({
      next: (percentage) => {
        const progress = typeof percentage === 'number' && Number.isFinite(percentage)
          ? Math.min(100, Math.max(0, Math.round(percentage))) : null;
        if (profile) this.profileUploadProgress = progress;
        else this.homeUploadProgress = progress;
      },
      // The awaited upload handles failures and the existing recovery flow.
      error: () => {},
    });
    if (subscription) this.photoProgressSubscriptions.add(subscription);
    return subscription;
  }
  private buildPreciseHomeAddress(): string {
    const number = this.homeNumber.trim();
    const avenue = this.homeAvenue.trim();
    const quartier = this.homeQuartier.trim();
    const commune = this.homeCommune.trim();
    return `N° ${number}, Av. ${avenue}, Q/${quartier}, C/${commune}, Kinshasa`;
  }

  async startHomePictureUpload(event: FileList) {
    if (this.homePictureUploading || this.isLoading || this.pendingRegistration) return;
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
    this.homePictureAvatar = null;
    this.homePictureUploading = true;
    this.homeUploadProgress = null;
    const uniqueSuffix = Date.now();
    const path = `clients-home/${this.firstName}-${this.middleName}-${this.lastName}-${uniqueSuffix}`;

    let progressSubscription: Subscription | undefined;
    try {
      const task = this.storage.upload(path, file);
      progressSubscription = this.trackPhotoProgress(task, false);
      const uploadTask = await task;
      const downloadURL = await uploadTask.ref.getDownloadURL();
      this.homePictureUrl = downloadURL;
      this.homePictureAvatar = {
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
        this.homePictureAvatar = {
          path,
          downloadURL: recovered.downloadURL,
          size: recovered.size || file.size.toString(),
        };
      } else {
        this.homePictureUrl = '';
        this.homePictureAvatar = null;
        this.data.logClientRegistrationError(error, 'home-photo');
        alert('L’envoi de la photo de la maison a échoué. Vérifiez votre connexion et sélectionnez à nouveau la photo. Vos informations sont conservées.');
      }
    } finally {
      progressSubscription?.unsubscribe();
      URL.revokeObjectURL(localPreviewUrl);
      this.homePictureUploading = false;
    }
  }

  async startUpload(event: FileList) {
    if (this.profilePictureUploading || this.isLoading || this.pendingRegistration) return;
    const file = event?.item(0);

    if (file?.type.split('/')[0] !== 'image') {
      console.log('unsupported file type');
      return;
    }
    // the size cannot be greater than 10mb
    if (file?.size >= 20000000) {
      alert(
        "L'image est trop grande. La Taille maximale du fichier est de 10MB"
      );
      return;
    }
    // 👇 Add a unique suffix
    const uniqueSuffix = Date.now(); // or you can use uuidv4() if you import uuid
    const path = `clients-avatar/${this.firstName}-${this.middleName}-${this.lastName}-${uniqueSuffix}`;
    const localPreviewUrl = URL.createObjectURL(file);
    this.url = localPreviewUrl;
    this.avatar = null;
    this.profilePictureUploading = true;
    this.profileUploadProgress = null;

    // the main task
    let progressSubscription: Subscription | undefined;
    try {
      const task = this.storage.upload(path, file);
      progressSubscription = this.trackPhotoProgress(task, true);
      const uploadTask = await task;
      this.url = await uploadTask.ref.getDownloadURL();
      const avatar = {
        path: path,
        downloadURL: this.url,
        size: uploadTask.totalBytes.toString(),
      };

      this.avatar = avatar;
    } catch (error) {
      this.profileUploadProgress = null;
      console.error('Error uploading client profile picture:', error);
      const recovered = await recoverOrRetryClientPhotoUpload(
        this.fns,
        this.storage,
        error,
        path,
        file
      );

      if (recovered) {
        this.url = recovered.downloadURL;
        this.avatar = {
          path,
          downloadURL: recovered.downloadURL,
          size: recovered.size || file.size.toString(),
        };
      } else {
        this.url = '';
        this.avatar = null;
        this.data.logClientRegistrationError(error, 'profile-photo');
        alert('L’envoi de la photo du client a échoué. Vérifiez votre connexion et sélectionnez à nouveau la photo. Vos informations sont conservées.');
      }
    } finally {
      progressSubscription?.unsubscribe();
      URL.revokeObjectURL(localPreviewUrl);
      this.profilePictureUploading = false;
    }
  }
  sendMyVerificationCode() {
    const phoneNumber = this.phoneNumber;
    const name = `${this.firstName} ${this.middleName} ${this.lastName}`;

    if (!this.isClientPhoneNumberValid()) {
      alert(
        'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
      );
      return;
    }

    if (this.allClients.some((cl) => cl.phoneNumber === phoneNumber)) {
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
  private getRequiredSavingsPercent(): number {
    const raw = Number(this.auth.currentUser?.savingsRequiredPercent);
    return Number.isFinite(raw) && raw > 0 ? raw : 30;
  }

  savingsPaidAtleast30PercentOfLoanAmount() {
    const savings = coerceToNumber(this.savings) ?? 0;
    const loanAmount = coerceToNumber(this.loanAmount) ?? 0;
    const percent = this.getRequiredSavingsPercent();
    const requiredSavings = loanAmount * (percent / 100);
    const savingsToAdd = Math.round(requiredSavings);
    if (savings < requiredSavings) {
      alert(
        `Le montant d'épargne doit être au moins ${percent}% du montant du prêt. Le montant minimum d'épargne pour ce nouveau cycle est de ${Math.round(
          requiredSavings
        )} FC. Vous devez ajouter au moins ${savingsToAdd} FC d'épargne pour continuer.`
      );
      return false;
    }
    return true;
  }
  updateAge(): void {
    if (!this.birthDate) {
      this.age = null;
      return;
    }
    const today = new Date();
    const dob = new Date(this.birthDate);
    let a = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      a--;
    }
    this.age = a;
  }
}
