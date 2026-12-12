import { NO_ERRORS_SCHEMA } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { Router } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { Client } from 'src/app/models/client';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { MoneyAvailabilityPolicyService } from 'src/app/services/money-availability-policy.service';
import { TimeService } from 'src/app/services/time.service';
import {
  DEFAULT_MONEY_AVAILABILITY_POLICY,
  ResolvedMoneyAvailabilityPolicy,
} from 'src/app/utils/money-availability.util';
import { RegisterClientComponent } from './register-client.component';

describe('RegisterClientComponent', () => {
  let component: RegisterClientComponent;
  let fixture: ComponentFixture<RegisterClientComponent>;
  let resolvedPolicySubject: BehaviorSubject<ResolvedMoneyAvailabilityPolicy>;

  const existingClient = Object.assign(new Client(), {
    uid: 'client-existing',
    firstName: 'Aline',
    lastName: 'Mbuyi',
    middleName: 'Kanku',
    debtLeft: '10000',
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
    component.firstName = 'Sarah';
    component.middleName = 'Mule';
    component.lastName = 'Kasongo';
    component.phoneNumber = '0812345678';
    component.birthDate = '1990-01-01';
    component.age = 35;
    component.profession = 'Commercante';
    component.bussinessCapital = '100000';
    component.homeAddress = 'Kimbanseke';
    component.homeAvenue = 'Lumumba';
    component.homeQuartier = 'Salongo';
    component.homeCommune = 'Kimbanseke';
    component.homeNumber = '12';
    component.homePictureAvatar = {
      downloadURL: 'https://example.com/home.jpg',
    };
    component.businessAddress = 'Matete';
    component.timeInBusiness = '4';
    component.dailyIncome = '20000';
    component.debtInProcess = '0';
    component.planToPayDebt = '4';
    component.collateral = '2';
    component.references = ['Marie Kanku - 0893258653'];
    component.applicationFee = '5000';
    component.memberShipFee = '10000';
    component.savings = '20000';
    component.loanAmount = loanAmount;
    component.requestDate = component.moneyAvailability.earliestDateIso;
    component.codeVerificationStatus = 'correct';
    component.url = 'https://example.com/avatar.jpg';
    component.avatar = { downloadURL: component.url, path: 'clients-avatar/test' };
  }

  beforeEach(async () => {
    resolvedPolicySubject =
      new BehaviorSubject<ResolvedMoneyAvailabilityPolicy>({
        policy: DEFAULT_MONEY_AVAILABILITY_POLICY,
        source: 'fallback',
        locationId: 'location-1',
      });

    await TestBed.configureTestingModule({
      declarations: [RegisterClientComponent],
      imports: [FormsModule],
      providers: [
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
            },
            getAllClients: jasmine
              .createSpy('getAllClients')
              .and.returnValue(of([existingClient])),
            registerNewClient: jasmine
              .createSpy('registerNewClient')
              .and.resolveTo(),
          },
        },
        {
          provide: DataService,
          useValue: {
            generalMaxNumberOfClients: 70,
            generalMaxNumberOfDaysToLend: 20,
            numbersValid: jasmine
              .createSpy('numbersValid')
              .and.callFake((...values: string[]) =>
                values.every((value) => !isNaN(Number(value)) && Number(value) >= 0)
              ),
            findClientsWithDebts: jasmine
              .createSpy('findClientsWithDebts')
              .and.returnValue([existingClient]),
            updateUserInfoForRegisterClient: jasmine
              .createSpy('updateUserInfoForRegisterClient')
              .and.resolveTo(),
            logClientRegistrationError: jasmine.createSpy('logClientRegistrationError'),
          },
        },
        {
          provide: TimeService,
          useValue: {
            todaysDateMonthDayYear: () => '3-20-2026',
            todaysDate: () => '3-20-2026-10-00-00',
            validateDateWithInOneWeekNotPastOrToday: () => true,
            convertDateToMonthDayYear: (value: string) => value,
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

    fixture = TestBed.createComponent(RegisterClientComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders the registration page with its critical sections and fixed fee fields', () => {
    expect(normalizedText()).toContain('Enregistrer client');
    expect(normalizedText()).toContain('Profil du client');
    expect(normalizedText()).toContain('Activité et situation');
    expect(normalizedText()).toContain('Références');
    expect(normalizedText()).toContain('Conditions financières');
    expect(normalizedText()).toContain('Vérification');
    expect(normalizedText()).toContain('Soumettre');

    const disabledFeeInputs = (
      Array.from(
        fixture.nativeElement.querySelectorAll('input.register-input-disabled')
      ) as HTMLInputElement[]
    ).filter((input) => input.value.startsWith('FC'));

    expect(disabledFeeInputs.length).toBe(2);
    expect(disabledFeeInputs[0].disabled).toBeTrue();
    expect(disabledFeeInputs[0].value.replace(/\s+/g, '')).toBe('FC5000');
    expect(disabledFeeInputs[1].disabled).toBeTrue();
    expect(disabledFeeInputs[1].value.replace(/\s+/g, '')).toBe('FC10000');
  });

  it('uses the standardized product and service list without changing the stored field', () => {
    const select = query<HTMLSelectElement>('#profession');

    expect(normalizedText()).toContain('Produit / Service');
    expect(select.options.length).toBe(14);
    expect(select.options[0].disabled).toBeTrue();
    expect(select.options[select.options.length - 1].textContent).toContain(
      'Autres produits ou services'
    );

    selectOption('#profession', 'Vêtements et chaussures');

    expect(component.profession).toBe('Vêtements et chaussures');
    expect(
      fixture.nativeElement.querySelector('#otherProductService')
    ).toBeNull();
  });

  it('requires and stores a precise description for another product or service', () => {
    selectOption('#profession', 'Autres produits ou services');

    expect(component.profession).toBe('');
    expect(query<HTMLInputElement>('#otherProductService')).toBeTruthy();

    setInput('#otherProductService', 'Vente de charbon');

    expect(component.profession).toBe('Vente de charbon');
  });

  it('blocks registration when another product or service is not described', () => {
    populateValidSubmissionFields('50 000');
    selectOption('#profession', 'Autres produits ou services');
    const alertSpy = spyOn(window, 'alert');

    component.addNewClient();

    expect(alertSpy).toHaveBeenCalled();
    expect(alertSpy.calls.mostRecent().args[0]).toContain('Produit / Service');
    expect(component.showConfirmation).toBeFalse();
  });

  it('starts every new client at score 50 with an automatic three-open-day date', () => {
    const dateInput = query<HTMLInputElement>('#requestDate');

    expect(component.registrationCreditScore).toBe(50);
    expect(component.moneyAvailability.score).toBe(50);
    expect(component.moneyAvailability.tier).toBe('standard');
    expect(component.requestDate).toBe(component.moneyAvailability.earliestDateIso);
    expect(dateInput.readOnly).toBeTrue();
    expect(normalizedText()).toContain(
      "Date de remise de l'argent au client"
    );
    expect(normalizedText()).toContain('Score de crédit 50');
    expect(normalizedText()).toContain('3 jours ouvrables');
    expect(normalizedText()).toContain('Date appliquée automatiquement');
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

  it('recalculates a new-client date when the active location policy changes', () => {
    resolvedPolicySubject.next({
      source: 'location',
      locationId: 'location-1',
      policy: {
        version: 4,
        rules: [
          { id: 'low', minScore: null, maxScore: 49, openDays: 6 },
          { id: 'new-client', minScore: 50, maxScore: 59, openDays: 2 },
          { id: 'upper-standard', minScore: 60, maxScore: 69, openDays: 3 },
          { id: 'best', minScore: 70, maxScore: null, openDays: 1 },
        ],
      },
    });
    fixture.detectChanges();

    expect(component.moneyAvailability.openDays).toBe(2);
    expect(component.moneyAvailability.policyVersion).toBe(4);
    expect(component.requestDate).toBe(
      component.moneyAvailability.earliestDateIso
    );
    expect(component.moneyAvailabilityPolicyLabel).toContain('Exception');
    expect(normalizedText()).toContain('2 jours ouvrables');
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
    expect(fixture.nativeElement.querySelector('#loanAmountOther')).toBeNull();

    selectOption('#loanAmount', 'Autre montant');

    expect(component.loanAmountOtherDisplay).toBeTrue();
    expect(query<HTMLInputElement>('#loanAmountOther').placeholder).toContain('20,000');
    expect(normalizedText()).toContain('Le montant à prêter doit être de 50 000 FC ou plus.');

    selectOption('#loanAmount', 'FC 100,000');

    expect(component.loanAmountOtherDisplay).toBeFalse();
    expect(fixture.nativeElement.querySelector('#loanAmountOther')).toBeNull();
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

    setInput('#newReferenceName', 'Marie Kanku');
    setInput('#newReferencePhone', '123');

    expect(normalizedText()).toContain('Entrez exactement 10 chiffres.');
    expect(addButton!.disabled).toBeTrue();

    setInput('#newReferencePhone', '0893258653');

    expect(addButton!.disabled).toBeFalse();

    component.addReference();
    fixture.detectChanges();

    expect(component.references).toEqual(['Marie Kanku - 0893258653']);
    expect(normalizedText()).toContain('Marie Kanku - 0893258653');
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

  it('blocks final registration when the client phone does not have 10 digits', () => {
    populateValidSubmissionFields('50 000');
    component.phoneNumber = '090745188';
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.addNewClient();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Le numéro de téléphone du client doit contenir exactement 10 chiffres.'
    );
  });

  it('keeps the existing duplicate phone check for a valid 10-digit number', () => {
    const functions = TestBed.inject(AngularFireFunctions);
    const callableSpy = functions.httpsCallable as jasmine.Spy;
    const alertSpy = spyOn(window, 'alert');
    component.phoneNumber = '0812345678';
    component.allClients = [
      Object.assign(new Client(), existingClient, {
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

    component.addNewClient();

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

    component.addNewClient();

    expect(alertSpy).not.toHaveBeenCalled();
    expect(proceedSpy).toHaveBeenCalled();
    expect(component.loanAmount).toBe('50000');
  });

  it('uses active client requests when the legacy pending budget is NaN', () => {
    populateValidSubmissionFields('150 000');
    const auth = TestBed.inject(AuthService) as any;
    auth.currentUser.monthBudget = '250000';
    auth.currentUser.monthBudgetPending = 'NaN';
    component.allClients = [
      Object.assign(new Client(), {
        uid: 'pending-client',
        firstName: 'Paul',
        lastName: 'Mbuyi',
        requestStatus: 'pending',
        requestType: 'lending',
        requestAmount: '125000',
        creditScore: '60',
      }),
    ];
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.addNewClient();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain(
      'budget restant'
    );
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain('125');
  });

  it('does not let a malformed active request silently become zero', () => {
    populateValidSubmissionFields('50 000');
    component.allClients = [
      Object.assign(new Client(), {
        firstName: 'Client',
        lastName: 'Invalide',
        requestStatus: 'pending',
        requestType: 'lending',
        requestAmount: 'NaN',
        creditScore: '55',
      }),
    ];
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.addNewClient();

    expect(proceedSpy).not.toHaveBeenCalled();
    expect(String(alertSpy.calls.mostRecent().args[0])).toContain(
      'Client Invalide'
    );
  });

  it('defensively replaces a changed date with the exact policy date during submission', () => {
    populateValidSubmissionFields('50 000');
    component.requestDate = '2000-01-01';
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.addNewClient();

    expect(component.requestDate).toBe(
      component.moneyAvailability.earliestDateIso
    );
    expect(proceedSpy).toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('does not allow registration before the active policy has loaded', () => {
    populateValidSubmissionFields('50 000');
    component.moneyPolicyLoaded = false;
    const alertSpy = spyOn(window, 'alert');
    const proceedSpy = spyOn(component, 'proceed');

    component.addNewClient();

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

    await component.submitRegistration();

    const auth = TestBed.inject(AuthService) as any;
    expect(auth.registerNewClient).toHaveBeenCalled();
    expect(auth.registerNewClient.calls.mostRecent().args[0].requestDate).toBe(
      expectedDate
    );
    expect(
      auth.registerNewClient.calls.mostRecent().args[0]
        .moneyAvailabilityPolicySnapshot.openDays
    ).toBe(component.moneyAvailability.openDays);
  });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  }

  function pendingUpload() {
    const progress = new Subject<number | undefined>();
    const upload = deferred<any>();
    const download = deferred<string>();
    const task = {
      percentageChanges: () => progress.asObservable(),
      then: upload.promise.then.bind(upload.promise),
    };
    const storage = TestBed.inject(AngularFireStorage) as any;
    storage.upload = jasmine.createSpy('upload').and.returnValue(task);
    const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
    spyOn(URL, 'createObjectURL').and.returnValue('blob:pending-photo');
    spyOn(URL, 'revokeObjectURL');
    return {
      progress, upload, download, storage,
      files: { item: () => file } as unknown as FileList,
      finishBytes: () => upload.resolve({
        totalBytes: file.size,
        ref: { getDownloadURL: () => download.promise },
      }),
    };
  }

  for (const profile of [true, false]) {
    const kind = profile ? 'profile' : 'house';
    it(`blocks both submission steps until the slow ${kind} upload and URL lookup finish`, async () => {
      populateValidSubmissionFields('50 000');
      const auth = TestBed.inject(AuthService) as any;
      const alertSpy = spyOn(window, 'alert');
      const pending = pendingUpload();
      const work = profile
        ? component.startUpload(pending.files)
        : component.startHomePictureUpload(pending.files);

      expect(profile ? component.avatar : component.homePictureAvatar).toBeNull();
      expect(component.photosUploading).toBeTrue();
      pending.progress.next(42);
      component.showConfirmation = true;
      component.isConfirmed = true;
      fixture.detectChanges();
      const progressBar = query<HTMLProgressElement>(`progress[aria-label="Envoi de la photo ${profile ? 'du client' : 'de la maison'}"]`);
      expect(progressBar.value).toBe(42);
      const submit = query<HTMLButtonElement>('.register-danger-button:not(.w-full)');
      const confirm = query<HTMLButtonElement>('.register-primary-button');
      expect(submit.disabled).toBeTrue();
      expect(confirm.disabled).toBeTrue();
      expect(normalizedText()).toContain('Veuillez patienter avant d’enregistrer');

      component.showConfirmation = false;
      component.addNewClient();
      expect(component.showConfirmation).toBeFalse();
      await component.submitRegistration();
      expect(auth.registerNewClient).not.toHaveBeenCalled();
      expect(alertSpy.calls.mostRecent().args[0]).toContain('encore en cours d’envoi');
      expect(component.firstName).toBe('Sarah');

      pending.progress.next(100);
      pending.finishBytes();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();
      expect(component.photosUploading).toBeTrue();
      expect(normalizedText()).toContain('Finalisation de la photo');
      await component.submitRegistration();
      expect(auth.registerNewClient).not.toHaveBeenCalled();

      pending.download.resolve('https://example.test/uploaded.jpg');
      await work;
      fixture.detectChanges();
      expect(component.photosUploading).toBeFalse();
      expect(pending.progress.observed).toBeFalse();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pending-photo');
      expect(submit.disabled).toBeFalse();
      expect(normalizedText()).toContain(profile ? 'Photo du client prête.' : 'Photo de la maison prête.');
      await component.submitRegistration();
      expect(auth.registerNewClient).toHaveBeenCalledTimes(1);
      expect(auth.registerNewClient.calls.mostRecent().args[0][profile ? 'profilePicture' : 'homePicture'].downloadURL)
        .toBe('https://example.test/uploaded.jpg');
      expect(component.showConfirmation).toBeFalse();
      expect(component.isConfirmed).toBeFalse();
      expect(component.avatar).toBeNull();
      expect(component.homePictureAvatar).toBeNull();
    });

    it(`preserves the form after a failed ${kind} upload and requires a new successful photo`, async () => {
      populateValidSubmissionFields('50 000');
      spyOn(window, 'alert');
      spyOn(console, 'error');
      const pending = pendingUpload();
      const work = profile ? component.startUpload(pending.files) : component.startHomePictureUpload(pending.files);
      const error = { code: 'storage/unauthorized' };
      pending.progress.error(error);
      pending.upload.reject(error);
      await work;
      expect(component.photosUploading).toBeFalse();
      expect(profile ? component.avatar : component.homePictureAvatar).toBeNull();
      expect(component.firstName).toBe('Sarah');
      expect(component.savings).toBe('20000');
      expect(window.alert).toHaveBeenCalledWith(jasmine.stringMatching('Vos informations sont conservées'));
      expect(TestBed.inject(DataService).logClientRegistrationError).toHaveBeenCalledWith(error, profile ? 'profile-photo' : 'home-photo');
      component.isConfirmed = true;
      await component.submitRegistration();
      expect(TestBed.inject(AuthService).registerNewClient).not.toHaveBeenCalled();
    });

    it(`keeps registration blocked while the existing ${kind} photo recovery is pending`, async () => {
      populateValidSubmissionFields('50 000');
      spyOn(window, 'alert');
      spyOn(console, 'error');
      const pending = pendingUpload();
      const recovery = new Subject<any>();
      const functions = TestBed.inject(AngularFireFunctions) as any;
      functions.httpsCallable.and.returnValue(() => recovery.asObservable());
      const work = profile ? component.startUpload(pending.files) : component.startHomePictureUpload(pending.files);
      const error = { code: 'storage/unknown' };
      pending.progress.error(error);
      pending.upload.reject(error);
      // The thenable upload rejects before its recovery callable starts.
      for (let tick = 0; tick < 5; tick++) await Promise.resolve();
      expect(functions.httpsCallable).toHaveBeenCalledWith('recoverClientPhotoUpload');
      expect(component.photosUploading).toBeTrue();
      component.isConfirmed = true;
      await component.submitRegistration();
      expect(TestBed.inject(AuthService).registerNewClient).not.toHaveBeenCalled();
      recovery.next({ exists: true, downloadURL: 'https://example.test/recovered.jpg', size: '5' });
      recovery.complete();
      await work;
      expect(component.photosUploading).toBeFalse();
      expect((profile ? component.avatar : component.homePictureAvatar).downloadURL)
        .toBe('https://example.test/recovered.jpg');
      expect(TestBed.inject(DataService).logClientRegistrationError).not.toHaveBeenCalled();
    });
  }

  it('ignores repeated photo selection while the same upload is pending', async () => {
    populateValidSubmissionFields('50 000');
    const pending = pendingUpload();
    const work = component.startUpload(pending.files);
    await component.startUpload(pending.files);
    const click = spyOn(query<HTMLInputElement>('#changePicture'), 'click');
    component.onImageClick('changePicture');
    expect(click).not.toHaveBeenCalled();
    expect(pending.storage.upload).toHaveBeenCalledTimes(1);
    pending.finishBytes();
    pending.download.resolve('https://example.test/photo.jpg');
    await work;
  });

  it('keeps saving visible, ignores double submissions and writes the normal payload once', async () => {
    populateValidSubmissionFields('50 000');
    component.isConfirmed = true;
    component.showConfirmation = true;
    const auth = TestBed.inject(AuthService) as any;
    const saving = deferred<void>();
    auth.registerNewClient.and.returnValue(saving.promise);
    const work = component.submitRegistration();
    fixture.detectChanges();
    const overlay = query<HTMLElement>('.fixed.flex.items-center');
    expect(overlay.className).toContain('z-[60]');
    expect(normalizedText()).toContain('Enregistrement…');
    expect(query<HTMLButtonElement>('.register-primary-button').disabled).toBeTrue();
    await component.submitRegistration();
    expect(auth.registerNewClient).toHaveBeenCalledTimes(1);
    saving.resolve();
    await work;
    expect(TestBed.inject(DataService).updateUserInfoForRegisterClient).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ firstName: 'Sarah', savings: '20000', applicationFee: '5000', membershipFee: '10000', loanAmount: '50 000' }),
      '3-20-2026'
    );
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledOnceWith(['info-register']);
    expect(component.isLoading).toBeFalse();
  });

  it('preserves identity, photos and the ISO date after a save failure, then retries successfully', async () => {
    populateValidSubmissionFields('50 000');
    const auth = TestBed.inject(AuthService) as any;
    const data = TestBed.inject(DataService) as any;
    const originalDate = component.requestDate;
    spyOn(TestBed.inject(TimeService), 'convertDateToMonthDayYear').and.callFake((value: string) => {
      const [year, month, day] = value.split('-');
      return `${Number(month)}-${Number(day)}-${year}`;
    });
    const error = { code: 'unavailable', message: 'Connection interrupted' };
    auth.registerNewClient.and.rejectWith(error);
    spyOn(window, 'alert');
    spyOn(console, 'error');
    component.isConfirmed = true;
    component.showConfirmation = true;
    await component.submitRegistration();
    expect(component.firstName).toBe('Sarah');
    expect(component.savings).toBe('20000');
    expect(component.avatar.downloadURL).toBe('https://example.com/avatar.jpg');
    expect(component.homePictureAvatar.downloadURL).toBe('https://example.com/home.jpg');
    expect(component.requestDate).toBe(originalDate);
    expect(component.isLoading).toBeFalse();
    expect(component.showConfirmation).toBeTrue();
    expect(data.updateUserInfoForRegisterClient).not.toHaveBeenCalled();
    expect(data.logClientRegistrationError).toHaveBeenCalledWith(error, 'save-client', undefined);
    expect(window.alert).toHaveBeenCalledWith(jasmine.stringMatching('Vos informations et vos photos sont conservées'));
    auth.registerNewClient.and.resolveTo();
    await component.submitRegistration();
    expect(auth.registerNewClient.calls.mostRecent().args[0].firstName).toBe('Sarah');
    expect(data.updateUserInfoForRegisterClient).toHaveBeenCalledTimes(1);
  });

  it('retries only the original totals after a partial save even if the saved request has consumed the budget', async () => {
    populateValidSubmissionFields('50 000');
    const auth = TestBed.inject(AuthService) as any;
    const data = TestBed.inject(DataService) as any;
    const error = { code: 'unavailable' };
    data.updateUserInfoForRegisterClient.and.rejectWith(error);
    spyOn(window, 'alert');
    spyOn(console, 'error');
    component.isConfirmed = true;
    await component.submitRegistration();
    expect(data.logClientRegistrationError).toHaveBeenCalledWith(error, 'save-totals', undefined);
    expect(window.alert).toHaveBeenCalledWith(jasmine.stringMatching('sans créer un deuxième client'));
    const savedPayload = data.updateUserInfoForRegisterClient.calls.mostRecent().args[0];
    auth.currentUser.monthBudget = '0';
    component.firstName = 'Changed after save';
    component.addNewClient();
    expect(component.showConfirmation).toBeTrue();
    data.updateUserInfoForRegisterClient.and.resolveTo();
    await component.submitRegistration();
    expect(auth.registerNewClient).toHaveBeenCalledTimes(1);
    expect(data.updateUserInfoForRegisterClient).toHaveBeenCalledTimes(2);
    expect(data.updateUserInfoForRegisterClient.calls.mostRecent().args).toEqual([savedPayload, '3-20-2026']);
    expect(savedPayload.firstName).toBe('Sarah');
  });
});
