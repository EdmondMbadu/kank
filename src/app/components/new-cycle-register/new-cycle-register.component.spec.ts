import { NO_ERRORS_SCHEMA } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { Client } from 'src/app/models/client';
import { Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { MoneyAvailabilityPolicyService } from 'src/app/services/money-availability-policy.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { NewCycleRegisterComponent } from './new-cycle-register.component';
import { toAppDate } from 'src/app/utils/date-util';
import {
  DEFAULT_MONEY_AVAILABILITY_POLICY,
  ResolvedMoneyAvailabilityPolicy,
} from 'src/app/utils/money-availability.util';

describe('NewCycleRegisterComponent', () => {
  let component: NewCycleRegisterComponent;
  let fixture: ComponentFixture<NewCycleRegisterComponent>;
  let resolvedPolicySubject: BehaviorSubject<ResolvedMoneyAvailabilityPolicy>;

  const cycleClient = Object.assign(new Client(), {
    uid: 'client-28',
    firstName: 'Rebecca',
    lastName: 'Kanku',
    middleName: 'Mbuyi',
    phoneNumber: '0893258653',
    profession: 'Vendeuse',
    businessCapital: '50000',
    homeAddress: 'Kimayala',
    businessAddress: 'Marché',
    creditScore: '72',
    savings: '20000',
    profilePicture: { downloadURL: 'https://example.com/photo.jpg' },
    payments: {},
  });

  const employee = Object.assign(new Employee(), {
    uid: 'employee-1',
    firstName: 'Jean',
    middleName: 'Paul',
    lastName: 'Mbuyi',
  });

  function normalizedText(): string {
    return fixture.nativeElement.textContent.replace(/\s+/g, ' ').trim();
  }

  function query<T extends Element>(selector: string): T {
    const element = fixture.nativeElement.querySelector(selector) as T | null;
    expect(element).withContext(`Missing element for selector: ${selector}`).not.toBeNull();
    return element as T;
  }

  function setInput(selector: string, value: string): void {
    const input = query<HTMLInputElement>(selector);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function selectOption(selector: string, optionLabel: string): void {
    const select = query<HTMLSelectElement>(selector);
    const option = Array.from(select.options).find((item) =>
      item.textContent?.toLowerCase().includes(optionLabel.toLowerCase())
    );

    expect(option)
      .withContext(`Missing option "${optionLabel}" in ${selector}`)
      .toBeDefined();

    select.value = option!.value;
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function populateValidSubmissionFields(loanAmount: string): void {
    component.maxNumberOfDaysToLend = 31;
    component.client.firstName = 'Rebecca';
    component.middleName = 'Mbuyi';
    component.client.lastName = 'Kanku';
    component.client.phoneNumber = '0893258653';
    component.client.profession = 'Vendeuse';
    component.client.businessCapital = '50000';
    component.client.homeAddress = 'Kimayala';
    component.client.homeAvenue = 'Kasa-Vubu';
    component.client.homeQuartier = 'Salongo';
    component.client.homeCommune = 'Kimbanseke';
    component.client.homeNumber = '8';
    component.client.homePicture = {
      downloadURL: 'https://example.com/home.jpg',
    };
    component.client.businessAddress = 'Marche';
    component.client.birthDate = '1990-05-10';
    component.age = 35;
    component.client.profilePicture = { downloadURL: 'https://example.com/photo.jpg' };
    component.applicationFee = '5000';
    component.memberShipFee = '0';
    component.client.creditScore = '72';
    component.client.savings = '20000';
    component.savings = '15000';
    component.loanAmount = loanAmount;
    component.requestDate = component.moneyAvailability.earliestDateIso;
    component.references = ['Maman Jeanne - 0812345678'];
    component.codeVerificationStatus = 'correct';
    component.maxLoanAmount = 350000;
  }

  beforeEach(async () => {
    resolvedPolicySubject =
      new BehaviorSubject<ResolvedMoneyAvailabilityPolicy>({
        policy: DEFAULT_MONEY_AVAILABILITY_POLICY,
        source: 'fallback',
        locationId: 'location-1',
      });
    const clients = Array.from({ length: 29 }, () => new Client());
    clients[28] = Object.assign(new Client(), cycleClient);

    await TestBed.configureTestingModule({
      declarations: [NewCycleRegisterComponent],
      imports: [FormsModule],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ id: '28' }),
            },
          },
        },
        {
          provide: AuthService,
          useValue: {
            currentUser: {
              email: 'agent@kank.test',
              firstName: 'Agent',
              maxNumberOfClients: '80',
              maxNumberOfDaysToLend: '20',
              monthBudget: '1000000',
              monthBudgetPending: '0',
              savingsRequiredPercent: '30',
            },
            getAllClients: jasmine.createSpy('getAllClients').and.returnValue(of(clients)),
            getAllEmployees: jasmine
              .createSpy('getAllEmployees')
              .and.returnValue(of([employee])),
          },
        },
        {
          provide: DataService,
          useValue: {
            logClientRegistrationError: jasmine.createSpy('logClientRegistrationError'),
            generalMaxNumberOfClients: 70,
            generalMaxNumberOfDaysToLend: 20,
            numbersValid: jasmine
              .createSpy('numbersValid')
              .and.callFake((...values: string[]) =>
                values.every((value) => !isNaN(Number(value)) && Number(value) >= 0)
              ),
            findClientsWithDebts: jasmine
              .createSpy('findClientsWithDebts')
              .and.returnValue([cycleClient]),
            saveCurrentCycle: jasmine
              .createSpy('saveCurrentCycle')
              .and.resolveTo(),
            registerNewDebtCycle: jasmine
              .createSpy('registerNewDebtCycle')
              .and.resolveTo(),
            updateUserInfoForRegisterClientNewDebtCycleOfflineSafe: jasmine
              .createSpy('updateUserInfoForRegisterClientNewDebtCycleOfflineSafe')
              .and.resolveTo(),
          },
        },
        {
          provide: TimeService,
          useValue: {
            validateDateWithInOneWeekNotPastOrToday: () => true,
          },
        },
        {
          provide: PerformanceService,
          useValue: {},
        },
        {
          provide: MoneyAvailabilityPolicyService,
          useValue: {
            resolvedPolicy$: () => resolvedPolicySubject.asObservable(),
          },
        },
        {
          provide: ComputationService,
          useValue: {
            getMaxLendAmount: (score: number) => (score <= 0 ? 0 : 350000),
          },
        },
        {
          provide: AngularFireFunctions,
          useValue: {
            httpsCallable: jasmine.createSpy('httpsCallable'),
          },
        },
        {
          provide: AngularFireStorage,
          useValue: {},
        },
        {
          provide: Router,
          useValue: {
            navigate: jasmine.createSpy('navigate'),
          },
        },
      ],
      schemas: [NO_ERRORS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(NewCycleRegisterComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders the route client, fixed fees, verification block, and loan limit', () => {
    expect(normalizedText()).toContain('Nouveau cycle pour Rebecca Kanku');
    expect(normalizedText()).toContain('Informations du client');
    expect(normalizedText()).toContain('Références');
    expect(normalizedText()).toContain('Paramètres du cycle');
    expect(normalizedText()).toContain('Vérification');
    expect(normalizedText()).toContain('350,000 FC');

    const disabledFeeInputs = (
      Array.from(
        fixture.nativeElement.querySelectorAll('input.cycle-input-disabled')
      ) as HTMLInputElement[]
    ).filter((input) => input.value.startsWith('FC'));

    expect(disabledFeeInputs.length).toBe(2);
    expect(disabledFeeInputs[0].value.replace(/\s+/g, '')).toBe('FC5000');
    expect(disabledFeeInputs[1].value.replace(/\s+/g, '')).toBe('FC0');
  });

  it('preserves a legacy custom profession in the other product input', () => {
    const select = query<HTMLSelectElement>('#profession');
    const otherInput = query<HTMLInputElement>('#otherProductService');

    expect(normalizedText()).toContain('Produit / Service');
    expect(select.options.length).toBe(14);
    expect(select.options[select.options.length - 1].textContent).toContain(
      'Autres produits ou services'
    );
    expect(component.productServiceSelection).toBe(
      component.otherProductServiceOption
    );
    expect(otherInput.value).toBe('Vendeuse');
    expect(component.client.profession).toBe('Vendeuse');
  });

  it('stores a standard product selection in the existing profession field', () => {
    selectOption('#profession', 'Alimentation et boissons');

    expect(component.client.profession).toBe('Alimentation et boissons');
    expect(
      fixture.nativeElement.querySelector('#otherProductService')
    ).toBeNull();
  });

  it('requires and stores a precise custom product for a new cycle', () => {
    selectOption('#profession', 'Autres produits ou services');
    setInput('#otherProductService', 'Vente de charbon');

    expect(component.client.profession).toBe('Vente de charbon');
  });

  it('blocks a new cycle when another product or service is not described', () => {
    populateValidSubmissionFields('50 000');
    selectOption('#profession', 'Autres produits ou services');
    setInput('#otherProductService', '');
    const alertSpy = spyOn(window, 'alert');

    component.registerClientNewDebtCycle();

    expect(alertSpy).toHaveBeenCalled();
    expect(alertSpy.calls.mostRecent().args[0]).toContain('Produit / Service');
    expect(component.showConfirmation).toBeFalse();
  });

  it('shows best-client next-open-day service and selects the date automatically', () => {
    const dateInput = query<HTMLInputElement>('#requestDate');

    expect(component.moneyAvailability.score).toBe(72);
    expect(component.moneyAvailability.tier).toBe('best');
    expect(component.moneyAvailability.bestClientLevel).toBe('Silver');
    expect(component.requestDate).toBe(component.moneyAvailability.earliestDateIso);
    expect(dateInput.readOnly).toBeTrue();
    expect(normalizedText()).toContain(
      "Date de remise de l'argent au client"
    );
    expect(normalizedText()).toContain('Meilleur client');
    expect(normalizedText()).toContain('prochain jour ouvrable');
    expect(normalizedText()).toContain('🏆');
  });

  it('keeps the exact policy date when an earlier or later date is attempted', () => {
    const earliest = component.moneyAvailability.earliestDateIso;
    const laterDate = new Date(component.moneyAvailability.earliestDate);
    laterDate.setDate(laterDate.getDate() + 4);
    const laterIso = [
      laterDate.getFullYear(),
      `${laterDate.getMonth() + 1}`.padStart(2, '0'),
      `${laterDate.getDate()}`.padStart(2, '0'),
    ].join('-');

    component.onRequestDateChange('2000-01-01');
    expect(component.requestDate).toBe(earliest);

    component.onRequestDateChange(laterIso);
    expect(component.requestDate).toBe(earliest);
  });

  it('uses a live location override for the current client score', () => {
    resolvedPolicySubject.next({
      source: 'location',
      locationId: 'location-1',
      policy: {
        version: 8,
        rules: [
          { id: 'low', minScore: null, maxScore: 49, openDays: 6 },
          { id: 'standard', minScore: 50, maxScore: 69, openDays: 3 },
          { id: 'best', minScore: 70, maxScore: null, openDays: 2 },
        ],
      },
    });
    fixture.detectChanges();

    expect(component.moneyAvailability.score).toBe(72);
    expect(component.moneyAvailability.openDays).toBe(2);
    expect(component.moneyAvailability.policyVersion).toBe(8);
    expect(component.requestDate).toBe(
      component.moneyAvailability.earliestDateIso
    );
    expect(normalizedText()).toContain('2 jours ouvrables');
    expect(normalizedText()).toContain('Exception de cette localisation');
  });

  it('switches the birth date area to the saved static value when a birth date exists', () => {
    component.client.birthDate = '1990-05-10';
    component.updateAge();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#birthDate')).toBeNull();
    expect(normalizedText()).toContain('1990-05-10');
    expect(normalizedText()).toContain('Âge :');
  });

  it('shows and hides the custom savings field from the UI selection', () => {
    expect(fixture.nativeElement.querySelector('#savingsOther')).toBeNull();

    selectOption('#savings', 'Autre montant');

    expect(component.savingsOtherDisplay).toBeTrue();
    expect(query<HTMLInputElement>('#savingsOther').placeholder).toContain('20,000');

    selectOption('#savings', 'FC 0');

    expect(component.savingsOtherDisplay).toBeFalse();
    expect(fixture.nativeElement.querySelector('#savingsOther')).toBeNull();
  });

  it('shows and hides the custom loan amount field from the UI selection', () => {
    expect(fixture.nativeElement.querySelector('#loanAmount')).toBeNull();

    selectOption('#countries', 'Autre montant');

    expect(component.loanAmountOtherDisplay).toBeTrue();
    expect(query<HTMLInputElement>('#loanAmount').placeholder).toContain('20,000');
    expect(normalizedText()).toContain('Le montant à prêter doit être de 50 000 FC ou plus.');

    selectOption('#countries', 'FC 100,000');

    expect(component.loanAmountOtherDisplay).toBeFalse();
    expect(fixture.nativeElement.querySelector('#loanAmount')).toBeNull();
  });

  it('shows the next eligible credit date when score is zero and the six-month wait is still active', () => {
    const lastPayment = new Date();
    lastPayment.setMonth(lastPayment.getMonth() - 2);

    component.client.creditScore = '0';
    component.client.payments = {
      [`${lastPayment.getMonth() + 1}-${lastPayment.getDate()}-${lastPayment.getFullYear()}-10-00-00`]:
        '10000',
    };

    component.retrieveClient();
    fixture.detectChanges();

    expect(component.shouldShowCreditEligibilityDate).toBeTrue();
    expect(normalizedText()).toContain('Ce client peut demander un nouveau crédit à partir du');
    expect(normalizedText()).toContain(component.nextEligibleCreditDateLabel);
    expect(normalizedText()).toContain(component.lastPaymentDateLabel);
    expect(normalizedText()).toContain('accessible à partir du');
  });

  it('keeps only the minimum savings rule on a new cycle and allows higher savings', () => {
    component.loanAmount = '100000';
    component.savings = '40000';
    fixture.detectChanges();

    expect(component.minimumSavingsRequiredForRequestedLoan).toBe(30000);
    expect(component.savingsPaidAtleast30PercentOfLoanAmount()).toBeTrue();
    expect(normalizedText()).toContain(
      "Au-delà de ce minimum, un montant plus élevé est autorisé."
    );
  });

  it('keeps the references action disabled until the inputs are valid, then renders the added reference', () => {
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button')
    ) as HTMLButtonElement[];
    const addButton = buttons.find((button) =>
      button.textContent?.includes('Ajouter la référence')
    );

    expect(addButton).toBeDefined();
    expect(addButton!.disabled).toBeTrue();

    setInput('#newReferenceName', 'Maman Jeanne');
    setInput('#newReferencePhone', '123');

    expect(normalizedText()).toContain('Entrez exactement 10 chiffres.');
    expect(addButton!.disabled).toBeTrue();

    setInput('#newReferencePhone', '0812345678');

    expect(addButton!.disabled).toBeFalse();

    component.addReference();
    fixture.detectChanges();

    expect(component.references).toEqual(['Maman Jeanne - 0812345678']);
    expect(normalizedText()).toContain('Maman Jeanne - 0812345678');
    expect(normalizedText()).toContain('1/3');
  });

  it('shows the missing digit count and blocks verification SMS until the client phone has 10 digits', () => {
    const functions = TestBed.inject(AngularFireFunctions);
    const callableSpy = functions.httpsCallable as jasmine.Spy;
    const alertSpy = spyOn(window, 'alert');

    setInput('#phone', '090745188');

    expect(component.isClientPhoneNumberValid()).toBeFalse();
    expect(normalizedText()).toContain(
      'Il manque 1 chiffre. Entrez exactement 10 chiffres.'
    );

    component.sendMyVerificationCode();

    expect(callableSpy).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
    );

    setInput('#phone', '0907451880');

    expect(component.isClientPhoneNumberValid()).toBeTrue();
    expect(normalizedText()).not.toContain('Il manque');
  });

  it('blocks final new-cycle registration when the client phone does not have 10 digits', () => {
    populateValidSubmissionFields('50 000');
    component.client.phoneNumber = '090745188';
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
    );
  });

  it('keeps the existing duplicate phone check for a valid 10-digit number', () => {
    const functions = TestBed.inject(AngularFireFunctions);
    const callableSpy = functions.httpsCallable as jasmine.Spy;
    const alertSpy = spyOn(window, 'alert');
    component.client.phoneNumber = '0812345678';
    component.allClients = [
      component.client,
      Object.assign(new Client(), {
        uid: 'different-client',
        phoneNumber: '0812345678',
      }),
    ];

    component.sendMyVerificationCode();

    expect(callableSpy).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Ce numéro de téléphone est déjà utilisé par un autre client. Veuillez utiliser un autre numéro de téléphone.'
    );
  });

  it('blocks submission when the requested loan amount is less than 50 000 FC', () => {
    populateValidSubmissionFields('40 000');
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalled();
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain(
      'Le montant à prêter doit être supérieur ou égal à'
    );
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain('50');
  });

  it('allows submission when the requested loan amount is exactly 50 000 FC', () => {
    populateValidSubmissionFields('50 000');
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(alertSpy).not.toHaveBeenCalled();
    expect(proceedSpy).toHaveBeenCalled();
    expect(component.loanAmount).toBe('50000');
  });

  it('keeps score 70 and higher outside the budget guard', () => {
    populateValidSubmissionFields('50 000');
    component.client.creditScore = '70';
    const auth = TestBed.inject(AuthService) as any;
    auth.currentUser.monthBudget = 'NaN';
    auth.currentUser.monthBudgetPending = 'NaN';
    (component as any).clientsLoaded = false;
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(alertSpy).not.toHaveBeenCalled();
    expect(proceedSpy).toHaveBeenCalled();
  });

  it('uses active client requests for a score below 70 even when the legacy total is NaN', () => {
    populateValidSubmissionFields('50 000');
    component.client.creditScore = '60';
    const auth = TestBed.inject(AuthService) as any;
    auth.currentUser.monthBudget = '100000';
    auth.currentUser.monthBudgetPending = 'NaN';
    component.allClients = [
      component.client,
      Object.assign(new Client(), {
        firstName: 'Marie',
        lastName: 'Kanku',
        requestStatus: 'pending',
        requestType: 'lending',
        requestAmount: '75000',
        creditScore: '65',
      }),
    ];
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain(
      'budget restant'
    );
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain('25');
  });

  it('defensively replaces a changed date with the exact policy date during submission', () => {
    populateValidSubmissionFields('50 000');
    component.requestDate = '2000-01-01';
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(component.requestDate).toBe(
      component.moneyAvailability.earliestDateIso
    );
    expect(proceedSpy).toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('replaces the six-day fallback for score 45 when the live policy loads or changes', () => {
    jasmine.clock().install();
    try {
      jasmine.clock().mockDate(new Date(2026, 7, 10, 9));
      component.client.creditScore = '45';
      component.resolvedMoneyPolicy = {
        policy: DEFAULT_MONEY_AVAILABILITY_POLICY,
        source: 'fallback',
        locationId: 'location-1',
      };
      (component as any).syncMoneyAvailability();

      expect(component.moneyAvailability.openDays).toBe(6);
      expect(component.requestDate).toBe('2026-08-17');

      resolvedPolicySubject.next({
        source: 'global',
        locationId: 'location-1',
        policy: {
          version: 2,
          rules: [
            { id: 'low', minScore: null, maxScore: 49, openDays: 4 },
            { id: '50s', minScore: 50, maxScore: 59, openDays: 3 },
            { id: '60s', minScore: 60, maxScore: 69, openDays: 3 },
            { id: 'best', minScore: 70, maxScore: null, openDays: 1 },
          ],
        },
      });

      expect(component.moneyAvailability.openDays).toBe(4);
      expect(component.requestDate).toBe('2026-08-14');

      resolvedPolicySubject.next({
        source: 'global',
        locationId: 'location-1',
        policy: {
          version: 3,
          rules: [
            { id: 'low', minScore: null, maxScore: 49, openDays: 5 },
            { id: '50s', minScore: 50, maxScore: 59, openDays: 3 },
            { id: '60s', minScore: 60, maxScore: 69, openDays: 3 },
            { id: 'best', minScore: 70, maxScore: null, openDays: 1 },
          ],
        },
      });

      expect(component.moneyAvailability.openDays).toBe(5);
      expect(component.requestDate).toBe('2026-08-15');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('does not allow a new cycle before the active policy has loaded', () => {
    populateValidSubmissionFields('50 000');
    component.moneyPolicyLoaded = false;
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.registerClientNewDebtCycle();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain(
      'règle de disponibilité'
    );
  });

  it('reapplies the exact policy date at final confirmation before saving', async () => {
    populateValidSubmissionFields('50 000');
    const expectedDate = component.moneyAvailability.earliestDateIso;
    component.requestDate = '2099-12-31';
    component.isConfirmed = true;

    await component.submitNewCycleRegistration();

    const data = TestBed.inject(DataService) as any;
    expect(data.registerNewDebtCycle).toHaveBeenCalled();
    expect(
      data.registerNewDebtCycle.calls.mostRecent().args[0].requestDate
    ).toBe(toAppDate(expectedDate));
    expect(
      data.registerNewDebtCycle.calls.mostRecent().args[0]
        .moneyAvailabilityPolicySnapshot.openDays
    ).toBe(component.moneyAvailability.openDays);
  });
  function deferred<T>() {
    let resolve!: (value: T) => void, reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }

  it('blocks both save buttons through a slow house-photo upload and URL finalization', async () => {
    populateValidSubmissionFields('50000');
    component.isConfirmed = true;
    component.showConfirmation = true;
    const upload = deferred<any>(), download = deferred<string>();
    const progress = new Subject<number>();
    const storage = TestBed.inject(AngularFireStorage) as any;
    storage.upload = () => ({ then: upload.promise.then.bind(upload.promise), percentageChanges: () => progress.asObservable() });
    spyOn(URL, 'createObjectURL').and.returnValue('blob:preview'); spyOn(URL, 'revokeObjectURL');
    spyOn(window, 'alert');
    const work = component.startHomePictureUpload({ item: () => new File(['photo'], 'home.jpg', { type: 'image/jpeg' }) } as any);
    progress.next(50);
    fixture.detectChanges();
    expect(query<HTMLProgressElement>('progress').value).toBe(50);
    expect(query<HTMLButtonElement>('.cycle-primary-button').disabled).toBeTrue();
    expect(query<HTMLButtonElement>('.cycle-danger-button:not(.w-full)').disabled).toBeTrue();
    component.registerClientNewDebtCycle();
    await component.submitNewCycleRegistration();
    expect(TestBed.inject(DataService).saveCurrentCycle).not.toHaveBeenCalled();
    progress.next(100);
    upload.resolve({ totalBytes: 5, ref: { getDownloadURL: () => download.promise } });
    await Promise.resolve(); await Promise.resolve();
    expect(component.homePictureUploading).toBeTrue();
    download.resolve('https://example.test/home.jpg');
    await work;
    expect(component.homePictureUploading).toBeFalse();
    expect(progress.observed).toBeFalse();
    await component.submitNewCycleRegistration();
    expect(TestBed.inject(DataService).registerNewDebtCycle).toHaveBeenCalledWith(jasmine.objectContaining({
      homePicture: jasmine.objectContaining({ downloadURL: 'https://example.test/home.jpg' }), savings: '35000',
    }));
  });

  for (const failing of ['saveCurrentCycle', 'registerNewDebtCycle', 'updateUserInfoForRegisterClientNewDebtCycleOfflineSafe']) {
    it(`preserves fields and safely resumes after ${failing} fails`, async () => {
      populateValidSubmissionFields('50000');
      component.isConfirmed = true;
      component.showConfirmation = true;
      spyOn(window, 'alert'); spyOn(console, 'error');
      const data = TestBed.inject(DataService) as any;
      data[failing].and.rejectWith(new Error('offline'));
      const date = component.requestDate;
      await component.submitNewCycleRegistration();
      expect(component.savings).toBe('15000');
      expect(component.client.savings).toBe('20000');
      expect(component.loanAmount).toBe('50000');
      expect(component.requestDate).toBe(date);
      expect(component.isLoading).toBeFalse();
      expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
      data[failing].and.resolveTo();
      await component.submitNewCycleRegistration();
      expect(data.saveCurrentCycle).toHaveBeenCalledTimes(failing === 'saveCurrentCycle' ? 2 : 1);
      expect(data.registerNewDebtCycle).toHaveBeenCalledTimes(failing === 'registerNewDebtCycle' ? 2 : 1);
      const saved = data.registerNewDebtCycle.calls.mostRecent().args[0];
      expect(saved.savings).toBe('35000');
      expect(component.showConfirmation).toBeFalse();
      expect(component.isConfirmed).toBeFalse();
      expect(TestBed.inject(Router).navigate).toHaveBeenCalledTimes(1);
    });
  }

  it('does not archive or save a second cycle on a double confirmation', async () => {
    populateValidSubmissionFields('50000'); component.isConfirmed = true;
    const pending = deferred<void>();
    const data = TestBed.inject(DataService) as any;
    data.saveCurrentCycle.and.returnValue(pending.promise);
    const work = component.submitNewCycleRegistration();
    await component.submitNewCycleRegistration();
    expect(data.saveCurrentCycle).toHaveBeenCalledTimes(1);
    pending.resolve(); await work;
    expect(data.registerNewDebtCycle).toHaveBeenCalledTimes(1);
  });

  it('keeps the old house photo after a failed replacement but requires retrying the selected replacement', async () => {
    populateValidSubmissionFields('50000'); component.isConfirmed = true;
    spyOn(window, 'alert'); spyOn(console, 'error');
    spyOn(URL, 'createObjectURL').and.returnValue('blob:preview'); spyOn(URL, 'revokeObjectURL');
    const storage = TestBed.inject(AngularFireStorage) as any;
    storage.upload = jasmine.createSpy().and.rejectWith({ code: 'storage/unauthorized' });
    const files = { item: () => new File(['home'], 'home.jpg', { type: 'image/jpeg' }) } as any;
    await component.startHomePictureUpload(files);
    expect(component.homePictureUploading).toBeFalse();
    expect(component.client.homePicture?.downloadURL).toBe('https://example.com/home.jpg');
    await component.submitNewCycleRegistration();
    expect(TestBed.inject(DataService).saveCurrentCycle).not.toHaveBeenCalled();
    storage.upload.and.resolveTo({ totalBytes: 4, ref: { getDownloadURL: async () => 'https://example.test/new-home.jpg' } });
    await component.startHomePictureUpload(files);
    await component.submitNewCycleRegistration();
    expect(TestBed.inject(DataService).registerNewDebtCycle).toHaveBeenCalledTimes(1);
  });

  it('preserves edits, added savings and the photo preview when the client stream refreshes', () => {
    const stream = new BehaviorSubject<any[]>([component.client]);
    (TestBed.inject(AuthService).getAllClients as jasmine.Spy).and.returnValue(stream.asObservable());
    component.homePictureUrl = 'blob:pending';
    component.homePictureUploading = true;
    component.savings = '15000';
    component.client.firstName = 'Edited name';
    component.retrieveClient();
    (TestBed.inject(DataService).findClientsWithDebts as jasmine.Spy).and.returnValue([{}, {}]);
    stream.next([{ uid: component.client.uid, firstName: 'Old server name' }]);
    expect(component.numberOfCurrentClients).toBe(2);
    expect(component.client.firstName).toBe('Edited name');
    expect(component.savings).toBe('15000');
    expect(component.homePictureUrl).toBe('blob:pending');
    expect(component.homePictureUploading).toBeTrue();
    stream.complete();
  });

});
