import { Injectable, inject } from '@angular/core';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { Route, Router } from '@angular/router';
import { Firestore, collectionData, collection } from '@angular/fire/firestore';
import { Auth, idToken } from '@angular/fire/auth';
import {
  AngularFirestore,
  AngularFirestoreCollection,
  AngularFirestoreDocument,
} from '@angular/fire/compat/firestore';
import {
  BehaviorSubject,
  combineLatest,
  firstValueFrom,
  Observable,
  of,
} from 'rxjs';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { distinctUntilChanged, filter, map, shareReplay, switchMap, take, tap } from 'rxjs/operators';
import { User } from '../models/user';
import { Client, Comment } from '../models/client';
import { IdeaSubmission } from '../models/idea';
import { Timestamp } from 'firebase/firestore';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import { TimeService } from './time.service';
import { ComputationService } from '../shrink/services/computation.service';
import { Employee } from '../models/employee';
import { Card } from '../models/card';
import {
  Audit,
  CANONICAL_MANAGEMENT_DOCUMENT_ID,
  Management,
} from '../models/management';
import { WeeklyDeductionTargetVersion } from '../models/weekly-deduction-target';
import { WeeklyPaymentTargetPeriod } from '../models/weekly-payment-target';
import {
  normalizeWeeklyDeductionTargetVersions,
  resolveWeeklyDeductionTargetForDate as resolveWeeklyDeductionTargetForDateUtil,
} from '../utils/weekly-deduction-target.util';
import {
  normalizeWeeklyPaymentTargetPeriods,
  resolveWeeklyPaymentTargetForDate as resolveWeeklyPaymentTargetForDateUtil,
} from '../utils/weekly-payment-target.util';
import {
  DEFAULT_WEEKLY_OBJECTIVE_ADJUSTMENT_CONFIG,
  WeeklyObjectiveAdjustmentConfig,
} from '../utils/weekly-objective-adjustment.util';
import { FirestoreV2CompatService } from './firestore-v2-compat.service';
import { buildCardLifecycleEvent } from '../utils/card-lifecycle-event.util';
import { CardPhoneValidationService } from './card-phone-validation.service';
import {
  DEFAULT_PERFORMANCE_BUDGET_PROPORTION,
  normalizePerformanceBudgetProportion,
} from '../utils/performance-budget.util';

const ADMIN_FLAG_KEY = 'kank-admin-flag';
const DISTRIBUTOR_FLAG_KEY = 'kank-distributor-flag';
const INVESTIGATOR_FLAG_KEY = 'kank-investigator-flag';
const AUDIT_TEAM_FLAG_KEY = 'kank-audit-team-flag';
const ROLE_PASSWORDS_SIGNATURE_KEY = 'kank-role-passwords-signature';

type RolePasswords = {
  admin: string;
  gestion: string;
  investigator: string;
};

export type WeeklyPaymentProjection = {
  projectedTargetFc: number | null;
  effectiveDateIso: string;
  isVisible: boolean;
};

export type TeamWeeklyBonusConfig = {
  thresholdFc: number;
};

export type ProfitabilityConfig = {
  thresholdUsd: number;
};

export type WeeklyObjectiveDeductionConfig = WeeklyObjectiveAdjustmentConfig;
@Injectable({
  providedIn: 'root',
})
export class AuthService {
  user$: Observable<User | null>;
  clientsRef$: Observable<any>;
  cardsRefs: Observable<any>;
  employeesRef$: Observable<any>;
  email?: Observable<any>;
  currentUser: any = {};
  managementInfo: any = {};
  private readonly adminWord = 'synergie';
  private readonly distributorWord = 'geste';
  private readonly auditWord = 'audit';
  private readonly investigatorWord = 'invest';
  public isAdmninistrator: boolean = false;
  public isDistributoring: boolean = false;
  public isInvestigating: boolean = false;
  public isAuditTeam: boolean = false;
  clientId: string = '';
  currentClient: Client = new Client();
  private readonly defaultRolePasswords: RolePasswords = {
    admin: this.adminWord,
    gestion: this.distributorWord,
    investigator: this.investigatorWord,
  };
  private rolePasswordsState: RolePasswords = { ...this.defaultRolePasswords };
  private rolePasswordsSubject = new BehaviorSubject<RolePasswords>(
    this.rolePasswordsState
  );
  rolePasswords$ = this.rolePasswordsSubject.asObservable();
  private performanceBudgetProportionSubject = new BehaviorSubject<number>(
    DEFAULT_PERFORMANCE_BUDGET_PROPORTION
  );
  readonly performanceBudgetProportion$ = this.performanceBudgetProportionSubject.asObservable()
    .pipe(distinctUntilChanged());

  get performanceBudgetProportionPercent(): number {
    return this.performanceBudgetProportionSubject.value;
  }
  private readonly defaultWeeklyPaymentTargetFc = 600000;
  private weeklyPaymentTargetBaseState = this.defaultWeeklyPaymentTargetFc;
  private readonly defaultWeeklyPaymentProjection: WeeklyPaymentProjection = {
    projectedTargetFc: null,
    effectiveDateIso: '',
    isVisible: false,
  };
  private readonly defaultTeamWeeklyBonusConfig: TeamWeeklyBonusConfig = {
    thresholdFc: 1500000,
  };
  private readonly defaultProfitabilityConfig: ProfitabilityConfig = {
    thresholdUsd: 3000,
  };
  private readonly defaultWeeklyObjectiveDeductionConfig: WeeklyObjectiveDeductionConfig =
    {
      ...DEFAULT_WEEKLY_OBJECTIVE_ADJUSTMENT_CONFIG,
    };
  private weeklyPaymentTargetState = this.defaultWeeklyPaymentTargetFc;
  private weeklyPaymentTargetSubject = new BehaviorSubject<number>(
    this.weeklyPaymentTargetState
  );
  weeklyPaymentTarget$ = this.weeklyPaymentTargetSubject.asObservable();
  private weeklyPaymentTargetPeriodsState: WeeklyPaymentTargetPeriod[] = [];
  private weeklyPaymentTargetPeriodsSubject = new BehaviorSubject<
    WeeklyPaymentTargetPeriod[]
  >(this.weeklyPaymentTargetPeriodsState);
  weeklyPaymentTargetPeriods$ =
    this.weeklyPaymentTargetPeriodsSubject.asObservable();
  private weeklyDeductionTargetVersionsState: WeeklyDeductionTargetVersion[] =
    [];
  private weeklyDeductionTargetVersionsSubject = new BehaviorSubject<
    WeeklyDeductionTargetVersion[]
  >(this.weeklyDeductionTargetVersionsState);
  weeklyDeductionTargetVersions$ =
    this.weeklyDeductionTargetVersionsSubject.asObservable();
  private weeklyDeductionTargetState = this.defaultWeeklyPaymentTargetFc;
  private weeklyDeductionTargetSubject = new BehaviorSubject<number>(
    this.weeklyDeductionTargetState
  );
  weeklyDeductionTarget$ =
    this.weeklyDeductionTargetSubject.asObservable();
  private weeklyPaymentProjectionState: WeeklyPaymentProjection = {
    ...this.defaultWeeklyPaymentProjection,
  };
  private weeklyPaymentProjectionSubject =
    new BehaviorSubject<WeeklyPaymentProjection>(
      this.weeklyPaymentProjectionState
    );
  weeklyPaymentProjection$ =
    this.weeklyPaymentProjectionSubject.asObservable();
  private teamWeeklyBonusConfigState: TeamWeeklyBonusConfig = {
    ...this.defaultTeamWeeklyBonusConfig,
  };
  private teamWeeklyBonusConfigSubject =
    new BehaviorSubject<TeamWeeklyBonusConfig>(
      this.teamWeeklyBonusConfigState
    );
  teamWeeklyBonusConfig$ = this.teamWeeklyBonusConfigSubject.asObservable();
  private profitabilityConfigState: ProfitabilityConfig = {
    ...this.defaultProfitabilityConfig,
  };
  private profitabilityConfigSubject =
    new BehaviorSubject<ProfitabilityConfig>(this.profitabilityConfigState);
  profitabilityConfig$ = this.profitabilityConfigSubject.asObservable();
  private weeklyObjectiveDeductionConfigState: WeeklyObjectiveDeductionConfig =
    {
      ...this.defaultWeeklyObjectiveDeductionConfig,
    };
  private weeklyObjectiveDeductionConfigSubject =
    new BehaviorSubject<WeeklyObjectiveDeductionConfig>(
      this.weeklyObjectiveDeductionConfigState
    );
  weeklyObjectiveDeductionConfig$ =
    this.weeklyObjectiveDeductionConfigSubject.asObservable();
  private managementDocId: string = '';
  private managementInfo$?: Observable<Management[]>;
  private lastRoleWord = '';

  constructor(
    private fireauth: AngularFireAuth,
    private afs: AngularFirestore,
    private router: Router,
    private time: TimeService,
    private compute: ComputationService,
    private storage: AngularFireStorage,
    private firestoreV2: FirestoreV2CompatService,
    private cardPhoneValidation: CardPhoneValidationService
  ) {
    this.clientsRef$ = of(null);
    this.user$ = this.fireauth.authState.pipe(
      switchMap((user) => {
        if (!user) {
          this.email = of(null);
          this.clearRoleFlags();
          return of(null);
        }

        this.email = of(user.email);

        return this.afs
          .doc<User>(`users/${user.uid}`)
          .valueChanges()
          .pipe(
            switchMap((doc) => doc ?
              this.firestoreV2.hydrateDocument(`users/${user.uid}`, doc) :
              of(null)
            )
          );
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.clientsRef$ = this.fireauth.authState.pipe(
      switchMap((user) => {
        if (user) {
          return this.hydrateCollection(
            `users/${user.uid}/clients`,
            false
          );
        } else {
          return of(null);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    this.cardsRefs = this.fireauth.authState.pipe(
      switchMap((user) => {
        if (user) {
          return this.hydrateCollection(
            `users/${user.uid}/cards`,
            true
          );
        } else {
          return of(null);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.employeesRef$ = this.fireauth.authState.pipe(
      switchMap((user) => {
        if (user) {
          return this.hydrateCollection(
            `users/${user.uid}/employees`,
            true
          );
        } else {
          return of(null);
        }
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

    // this.managementRef$ = this.fireauth.authState.pipe(
    //   switchMap((user) => {
    //     if (user) {
    //       return this.afs.collection(`users/${user.uid}/cards/`).valueChanges();
    //     } else {
    //       return of(null);
    //     }
    //   })
    // );
    this.getCurrentUser();
    this.getManagementInfoData();
    this.restoreRoleFlags();
    this.loadRolePasswords();
  }
  ngOnInit() {}
  private hydrateCollection(
    collectionPath: string,
    addUid: boolean
  ): Observable<any[]> {
    return this.afs.collection(collectionPath).snapshotChanges().pipe(
      switchMap((actions) => {
        if (!actions.length) return of([]);
        return combineLatest(actions.map((action) => {
          const id = action.payload.doc.id;
          const source = action.payload.doc.data() as Record<string, any>;
          const base = addUid ? { ...source, uid: source?.['uid'] || id } : source;
          return this.firestoreV2.hydrateDocument(
            `${collectionPath}/${id}`,
            base
          );
        }));
      })
    );
  }

  getAllClients(): Observable<Client> {
    return this.clientsRef$;
  }
  getClient(clientId: string) {
    const clieintref: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.currentUser.uid}/clients/${clientId}`
    );
    return clieintref.valueChanges().pipe(
      switchMap((client) => client ? this.firestoreV2.hydrateDocument(
        `users/${this.currentUser.uid}/clients/${clientId}`,
        client
      ) : of(undefined))
    );
  }
  getClientsOfAUser(userId: string) {
    return this.afs
      .collection<Client>(`users/${userId}/clients/`)
      .snapshotChanges()
      .pipe(
        switchMap((actions) => {
          if (!actions.length) return of([]);
          return combineLatest(actions.map((a) => {
            const data = a.payload.doc.data() as Client;
            const id = a.payload.doc.id;
            const base = {
              ...data,
              uid: data.uid || id,
            };
            return this.firestoreV2.hydrateDocument(
              `users/${userId}/clients/${id}`,
              base
            );
          }));
        })
      );
  }

  /** Read-only snapshot for the daily central modal, not full client histories. */
  getClientsOfAUserForMonth(userId: string, monthKey: string) {
    return this.afs.collection<Client>(`users/${userId}/clients`).get().pipe(
      switchMap((snapshot) => {
        if (snapshot.empty) return of([] as Client[]);
        return combineLatest(snapshot.docs.map((doc) =>
          this.firestoreV2.hydrateDocument(
            `users/${userId}/clients/${doc.id}`,
            { ...doc.data(), uid: doc.data().uid || doc.id },
            monthKey
          )
        ));
      })
    );
  }

  /** One-shot card details for a daily modal; hydrate only the selected month. */
  getCardsOfAUserForMonth(userId: string, monthKey: string) {
    return this.afs.collection<Card>(`users/${userId}/cards`).get().pipe(
      switchMap((snapshot) => {
        if (snapshot.empty) return of([] as Card[]);
        return combineLatest(snapshot.docs.map((doc) =>
          this.firestoreV2.hydrateDocument(
            `users/${userId}/cards/${doc.id}`,
            { ...doc.data(), uid: doc.id },
            monthKey
          )
        ));
      })
    );
  }
  getReviews(): Observable<any[]> {
    return this.user$.pipe(
      switchMap((user) => {
        if (user && user.uid) {
          return this.hydrateCollection(`users/${user.uid}/reviews`, false);
        } else {
          return of([]); // Return an empty array if no user is authenticated
        }
      })
    );
  }
  getReviewsForTarget(
    targetUid: string | null | undefined
  ): Observable<{ reviewDocId: string | null; reviews: Comment[] }> {
    if (!targetUid) {
      return of({ reviewDocId: null, reviews: [] });
    }
    return this.afs
      .collection<{ reviews: Comment[] }>(`users/${targetUid}/reviews/`)
      .snapshotChanges()
      .pipe(
        switchMap((actions) => {
          if (!actions || !actions.length) {
            return of({ reviewDocId: null, reviews: [] });
          }
          const action = actions[0];
          const data = action.payload.doc.data() || {};
          const id = action.payload.doc.id;
          return this.firestoreV2.hydrateDocument(
            `users/${targetUid}/reviews/${id}`,
            data
          ).pipe(map((hydrated) => {
            const aggregate = (hydrated.reviews ?? []) as Comment[];
            return {
              reviewDocId: id,
              reviews: Array.isArray(aggregate) ? aggregate : [],
            };
          }));
        })
      );
  }

  getCertificateInfo() {
    return this.hydrateCollection('certificate', false);
  }
  getManagementInfo() {
    if (!this.managementInfo$) {
      const documentPath = `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`;
      this.managementInfo$ = this.afs
        .doc<Management>(documentPath)
        .valueChanges()
        .pipe(
          switchMap((management) =>
            management
              ? this.firestoreV2
                  .hydrateDocument(documentPath, {
                    ...management,
                    id: CANONICAL_MANAGEMENT_DOCUMENT_ID,
                  })
                  .pipe(map((hydrated) => [hydrated]))
              : of([])
          ),
          shareReplay({ bufferSize: 1, refCount: true })
        );
    }
    return this.managementInfo$;
  }
  getAuditInfo() {
    return this.hydrateCollection('audit', false) as Observable<Audit[]>;
  }
  getClientsCardOfAUser(userId: string) {
    return this.hydrateCollection(`users/${userId}/cards`, false);
  }
  getManagementInfoData() {
    this.fireauth.authState
      .pipe(
        switchMap((user) =>
          user ? this.getManagementInfo() : of([])
        )
      )
      .subscribe((data: any) => {
        this.managementInfo = data?.[0] ?? {};
      });
  }
  getAllEmployees(): Observable<Employee> {
    return this.employeesRef$;
  }
  getAllEmployeesGivenUser(myuser: User): Observable<Employee> {
    let employeesRef$: Observable<any> = this.fireauth.authState.pipe(
      switchMap((user) => {
        if (myuser) {
          return this.hydrateCollection(
            `users/${myuser.uid}/employees`,
            true
          );
        } else {
          return of(null);
        }
      })
    );
    return employeesRef$;
  }
  getAllClientsCard(): Observable<Card> {
    return this.cardsRefs;
  }

  getCurrentUser() {
    this.user$.subscribe((user) => {
      this.currentUser = this.withAuthoritativeClientsSavings(user);
    });
  }

  private withAuthoritativeClientsSavings(user: User | null): User | null {
    if (!user) return null;
    const computed = Number(user.clientsSavingsComputed);
    if (!Number.isFinite(computed) || computed < 0) return user;
    return {
      ...user,
      clientsSavings: computed.toString(),
    };
  }
  // auth.service.ts
  SignOn(email: string, password: string, word: string): Promise<void> {
    return this.fireauth // ← on retourne la promesse
      .signInWithEmailAndPassword(email, password)
      .then((res) => {
        this.applyRoleWord(word);

        if (res.user?.emailVerified) {
          this.router.navigate(['/home']);
        } else {
          this.router.navigate(['/verify-email']);
        }
      })
      .catch((err) => {
        // alert('Something went wrong'); // message inchangé
        // Pas de navigation vers « / » : on reste sur la page
        this.clearRoleFlags();
        return Promise.reject(err); // ← on relaie l’erreur
      });
  }

  getAllUsersInfo() {
    return this.afs
      .collection<User>('users', (ref) => ref.where('mode', '!=', 'testing'))
      .valueChanges();
  }
  register(
    firstName: string,
    lastName: string,
    email: string,
    password: string
  ) {
    this.fireauth
      .createUserWithEmailAndPassword(email, password)
      .then(
        (res) => {
          alert('Registration was Successful');
          this.sendEmailForVerification(res.user);

          this.addNewUser(firstName, lastName, res.user);
          this.router.navigate(['/verify-email']);
        },
        (err) => {
          alert(err.message);
        }
      )
      .catch((error) => {
        alert('Something went wrong');
        this.router.navigate(['/']);
        // ...
      });
  }

  addNewUser(firstName: string, lastName: string, user: any) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${user.uid}`
    );
    const data = {
      uid: user.uid,
      email: user.email,
      firstName: firstName,
      lastName: lastName,
      numberOfClients: '0',
      amountInvested: '0',
      amountInvestedDollars: '0',
      investements: {},
      investmentsDollar: {},
      amountLended: '0',
      clientsSavings: '0',
      clientsSavingsComputed: 0,
      expensesAmount: '0',
      expenses: {},
      performances: {},
      projectedRevenue: '0',
      reserveAmount: '0',
      reserveAmountDollar: '0',
      reserve: {},
      reserveinDollar: {},
      fees: '0',
      moneyInHands: '0',
      totalDebtLeft: '0',
      cardsMoney: '0',
      dailyLending: {},
      roles: ['user'],
      mode: 'production',
      feesData: {},
      dailyReimbursement: {},
      dailySavingsToPayment: {},
      dailyMobileMoneyPayment: {},
      dailySaving: {},
      dailySavingReturns: {},
      dailyCardReturns: {},
      dailyCardPayments: {},
      dailyMoneyRequests: {},
      dailyFeesReturns: {},
      monthBudget: '',
      monthBudgetPending: '0',
    };
    return userRef.set(data, { merge: true });
  }

  addNewClient(client: Client) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const data = {
      uid: this.afs.createId().toString(),
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      businessCapital: client.businessCapital,
      homeAddress: client.homeAddress,
      homeAvenue: client.homeAvenue,
      homeQuartier: client.homeQuartier,
      homeCommune: client.homeCommune,
      homeNumber: client.homeNumber,
      homePicture: client.homePicture,
      previousHomePictures: client.previousHomePictures || [],
      businessAddress: client.businessAddress,
      debtCycle: '0',
      membershipFee: client.membershipFee,
      applicationFee: client.applicationFee,
      savings: client.savings,
      savingsPayments: client.savingsPayments,
      loanAmount: client.loanAmount,
      creditScore: '50',
      agent: client.agent,
      debtLeft: client.debtLeft,
      amountToPay: client.amountToPay,
      interestRate: client.interestRate,
      debtCycleStartDate: client.debtCycleStartDate,
      debtCycleEndDate: client.debtCycleEndDate,
      paymentPeriodRange: client.paymentPeriodRange,
      profession: client.profession,
      amountPaid: '0',
      dateJoined: `${month}-${day}-${year}`,
      numberOfPaymentsMissed: '0',
      numberOfPaymentsMade: '0',
      paymentDay: client.paymentDay,
      payments: {},
      paymentSources: {},
      previousPaymentSources: {},
      clients: [],
    };
    this.clientId = data.uid;
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.currentUser.uid}/clients/${data.uid}`
    );
    return clientRef.set(data, { merge: true });
  }

  addReview(review: Comment, targetUserId?: string): Promise<void> {
    const uid = targetUserId ?? this.currentUser?.uid;
    if (!uid) {
      return Promise.reject(new Error("Aucun utilisateur cible pour l'avis."));
    }

    const reviewsCollection = this.afs.collection<any>(`users/${uid}/reviews/`);

    return reviewsCollection
      .snapshotChanges()
      .pipe(take(1))
      .toPromise()
      .then((actions: any) => {
        if (actions.length > 0) {
          // Get the existing document
          const doc = actions[0];
          const reviewId = doc.payload.doc.id; // Extract reviewId
          const data = doc.payload.doc.data();
          const updatedReviews = data.reviews || [];
          updatedReviews.push(review); // Add a single review object

          return this.afs
            .doc(`users/${uid}/reviews/${reviewId}`)
            .set({ reviews: updatedReviews }, { merge: true });
        } else {
          // Create a new document with a generated reviewId
          const reviewId = this.afs.createId();
          const data = {
            reviews: [review], // Wrap the single review in an array
            reviewId: reviewId,
          };

          return this.afs.doc(`users/${uid}/reviews/${reviewId}`).set(data);
        }
      });
  }

  addIdeaSubmission(idea: IdeaSubmission): Promise<void> {
    const id = this.afs.createId();
    const payload: IdeaSubmission = {
      ...idea,
      id,
      userId: idea.userId ?? this.currentUser?.uid ?? null,
    };

    return this.afs.doc(`ideaBox/${id}`).set(payload);
  }

  getIdeaSubmissions(limitCount?: number) {
    return this.afs
      .collection<IdeaSubmission>('ideaBox', (ref) => {
        let query = ref.orderBy('createdAtISO', 'desc');
        if (limitCount && limitCount > 0) {
          query = query.limit(limitCount);
        }
        return query;
      })
      .valueChanges({ idField: 'id' });
  }

  deleteIdeaSubmission(ideaId: string): Promise<void> {
    if (!ideaId) {
      return Promise.reject(new Error('Identifiant de la Boîte à idées manquant.'));
    }
    return this.afs.doc(`ideaBox/${ideaId}`).delete();
  }

  registerNewClient(client: Client) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();

    const data = {
      uid: this.afs.createId().toString(),
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      birthDate: client.birthDate, // ex. 05-21-1985
      businessCapital: client.businessCapital,
      homeAddress: client.homeAddress,
      homeAvenue: client.homeAvenue,
      homeQuartier: client.homeQuartier,
      homeCommune: client.homeCommune,
      homeNumber: client.homeNumber,
      businessAddress: client.businessAddress,
      membershipFee: client.membershipFee,
      applicationFee: client.applicationFee,
      savings: client.savings,
      savingsPayments: client.savingsPayments,
      applicationFeePayments: client.applicationFeePayments,
      membershipFeePayments: client.membershipFeePayments,
      creditScore: '50', // Default to '50' if not calculated
      type: 'register',
      loanAmount: client.loanAmount,
      requestAmount: client.requestAmount,
      requestStatus: 'pending',
      requestType: 'lending',
      requestDate: client.requestDate,
      moneyAvailabilityMinimumDate: client.moneyAvailabilityMinimumDate,
      moneyAvailabilityPolicySnapshot:
        client.moneyAvailabilityPolicySnapshot,
      profession: client.profession,
      dateOfRequest: client.dateOfRequest,
      auditConversationCycleStartedAt: client.auditConversationCycleStartedAt || client.dateOfRequest || '',
      dateJoined: `${month}-${day}-${year}`,
      payments: {},
      paymentSources: {},
      previousPaymentSources: {},
      clients: [],
      profilePicture: client.profilePicture,
      homePicture: client.homePicture,
      previousHomePictures: client.previousHomePictures || [],

      // New fields
      timeInBusiness: client.timeInBusiness,
      monthlyIncome: client.monthlyIncome,
      debtInProcess: client.debtInProcess,
      planToPayDebt: client.planToPayDebt,
      references: client.references,
      collateral: client.collateral,
      creditworthinessScore: client.creditworthinessScore,
    };

    this.clientId = data.uid;
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.currentUser.uid}/clients/${data.uid}`
    );
    return clientRef.set(data, { merge: true });
  }

  cancelClientRegistration(client: Client) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.currentUser.uid}/clients/${client.uid}`
    );
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const data = {
      membershipFee: '0',
      applicationFee: '0',
      savings: '0',
      savingsPayments: client.savingsPayments,
      applicationFeePayments: client.applicationFeePayments,
      membershipFeePayments: client.membershipFeePayments,
      type: '',
      debtCycle: (Number(client.debtCycle) - 1).toString(),
      loanAmount: '0',
      requestAmount: '',
      requestStatus: '',
      requestType: '',
      requestDate: '',
    };
    return clientRef.set(data, { merge: true });
  }

  validateClientCardPhone(card: Card, excludeCardUid?: string): Promise<void> {
    return this.cardPhoneValidation.validate({ ...card }, this.currentUser?.uid || '', excludeCardUid);
  }

  async addNewClientCard(card: Card) {
    card = { ...card };
    const ownerUid = this.currentUser?.uid || '';
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();

    const data = {
      uid: this.afs.createId().toString(),
      firstName: card.firstName,
      lastName: card.lastName,
      middleName: card.middleName,
      phoneNumber: card.phoneNumber,
      homeAddress: card.homeAddress,
      businessAddress: card.businessAddress,
      cardCycle: '1',
      profession: card.profession,
      amountPaid: card.amountPaidToday,
      amountToPay: card.amountToPay,
      dateJoined: `${month}-${day}-${year}`,
      numberOfPaymentsMade: '1',
      depositCount: '1',
      payments: card.payments,
    };
    const cardtRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${ownerUid}/cards/${data.uid}`
    );
    const eventRef = this.afs
      .collection(`users/${ownerUid}/cards/${data.uid}/events`)
      .doc().ref;
    const event = buildCardLifecycleEvent(
      { ...card, ...data },
      'card_created',
      {
        amount: Number(card.amountPaidToday) || 0,
        cardTotalBefore: 0,
        cardTotalAfter: Number(card.amountPaidToday) || 0,
        depositCount: 1,
        occurredDateKey: this.time.todaysDate(),
        createdByUid: ownerUid,
        source: 'new-card',
      }
    );

    await this.cardPhoneValidation.commit(card, ownerUid, data.uid, (transaction) => {
      transaction.set(cardtRef.ref, data, { merge: true });
      transaction.set(eventRef, event);
    });
    this.clientId = data.uid;
  }

  async startNewCardCycle(card: Card) {
    card = { ...card };
    const ownerUid = this.currentUser?.uid || '';
    if (!card.uid) throw new Error('Missing card ID');
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const data = {
      firstName: card.firstName,
      lastName: card.lastName,
      middleName: card.middleName,
      phoneNumber: card.phoneNumber,
      homeAddress: card.homeAddress,
      businessAddress: card.businessAddress,
      cardCycle: card.cardCycle,
      profession: card.profession,
      amountPaid: card.amountPaidToday,
      amountToPay: card.amountToPay,
      clientCardStatus: '',
      cardCycleStartDate: `${month}-${day}-${year}`,
      numberOfPaymentsMade: '1',
      depositCount: '1',
      payments: card.payments,
    };
    const cardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${ownerUid}/cards/${card.uid}`
    );
    const eventRef = this.afs
      .collection(`users/${ownerUid}/cards/${card.uid}/events`)
      .doc().ref;
    const event = buildCardLifecycleEvent(
      { ...card, ...data },
      'cycle_started',
      {
        amount: Number(card.amountPaidToday) || 0,
        cardTotalBefore: 0,
        cardTotalAfter: Number(card.amountPaidToday) || 0,
        depositCount: 1,
        occurredDateKey: this.time.todaysDate(),
        createdByUid: ownerUid,
        source: 'card-cycle',
      }
    );

    return this.cardPhoneValidation.commit(card, ownerUid, card.uid, (transaction) => {
      transaction.set(cardRef.ref, data, { merge: true });
      transaction.set(eventRef, event);
    }, card.uid);
  }

  addNewEmployee(employee: Employee) {
    const data = {
      uid: this.afs.createId().toString(),
      firstName: employee.firstName,
      lastName: employee.lastName,
      middleName: employee.middleName,
      phoneNumber: employee.phoneNumber,
      dateJoined: employee.dateJoined,
      dailyPoints: {},
      totalDailyPoints: {},
      averagePoints: '0',
      totalPoints: '0',
      sex: employee.sex,
      dateOfBirth: employee.dateOfBirth,
      status: employee.status,
      paymentsPicturePath: [],
      role: employee.role,
      clients: [],
      dailyStatus: {},
      dateLeft: '',
      vacationTotalDays: employee.vacationTotalDays ?? '7',
    };
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.currentUser.uid}/employees/${data.uid}`
    );
    return employeeRef.set(data, { merge: true });
  }

  /**
   * Helper method to add a payment code to a user's teamCode.
   * Only adds if the code doesn't already exist (avoids duplicates).
   * @param userId - The user ID whose teamCode to update
   * @param code - The payment code to add
   */
  private async addCodeToTeamCode(
    userId: string,
    code: string
  ): Promise<void> {
    if (!code || !code.trim()) {
      return; // No code to add
    }

    const trimmedCode = code.trim();
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${userId}`
    );
    const userDoc = await firstValueFrom(userRef.valueChanges());

    if (!userDoc) {
      console.warn(`User ${userId} not found, cannot update teamCode`);
      return;
    }

    const currentTeamCode = userDoc.teamCode || '';
    const codes = currentTeamCode
      .split('-')
      .map((c) => c.trim())
      .filter((c) => !!c);

    // Check if code already exists (case-sensitive)
    if (codes.includes(trimmedCode)) {
      return; // Already exists, no need to add
    }

    // Add the new code
    codes.push(trimmedCode);
    const newTeamCode = codes.join('-');

    await userRef.set({ teamCode: newTeamCode }, { merge: true });
  }

  /**
   * Helper method to remove a payment code from a user's teamCode.
   * @param userId - The user ID whose teamCode to update
   * @param code - The payment code to remove
   */
  private async removeCodeFromTeamCode(
    userId: string,
    code: string
  ): Promise<void> {
    if (!code || !code.trim()) {
      return; // No code to remove
    }

    const trimmedCode = code.trim();
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${userId}`
    );
    const userDoc = await firstValueFrom(userRef.valueChanges());

    if (!userDoc) {
      console.warn(`User ${userId} not found, cannot update teamCode`);
      return;
    }

    const currentTeamCode = userDoc.teamCode || '';
    const codes = currentTeamCode
      .split('-')
      .map((c) => c.trim())
      .filter((c) => !!c);

    // Remove the code (case-sensitive)
    const filteredCodes = codes.filter((c) => c !== trimmedCode);

    // Only update if something changed
    if (filteredCodes.length !== codes.length) {
      const newTeamCode = filteredCodes.join('-');
      await userRef.set({ teamCode: newTeamCode }, { merge: true });
    }
  }

  /**
   * Replace an employee's old payment code in teamCode with the new one.
   * If the old code is missing, append the new code. Keeps '-' separators.
   */
  async updateTeamCodeForPaymentCodeChange(
    oldCode: string,
    newCode: string
  ): Promise<void> {
    const userId = this.currentUser?.uid;
    if (!userId) {
      console.warn('No current user, cannot update teamCode');
      return;
    }

    const trimmedOld = (oldCode || '').trim();
    const trimmedNew = (newCode || '').trim();

    if (!trimmedOld && !trimmedNew) {
      return;
    }

    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${userId}`
    );
    const userDoc = await firstValueFrom(userRef.valueChanges());

    if (!userDoc) {
      console.warn(`User ${userId} not found, cannot update teamCode`);
      return;
    }

    const currentTeamCode = userDoc.teamCode || '';
    const codes = currentTeamCode
      .split('-')
      .map((c) => c.trim())
      .filter((c) => !!c);

    const updatedCodes = [...codes];
    let replaced = false;

    if (trimmedOld) {
      const index = updatedCodes.indexOf(trimmedOld);
      if (index !== -1) {
        if (trimmedNew) {
          updatedCodes[index] = trimmedNew;
        } else {
          updatedCodes.splice(index, 1);
        }
        replaced = true;
      }
    }

    if (!replaced && trimmedNew && !updatedCodes.includes(trimmedNew)) {
      updatedCodes.push(trimmedNew);
    }

    const dedupedCodes: string[] = [];
    for (const code of updatedCodes) {
      if (!dedupedCodes.includes(code)) {
        dedupedCodes.push(code);
      }
    }

    const newTeamCode = dedupedCodes.join('-');
    if (newTeamCode !== currentTeamCode) {
      await userRef.set({ teamCode: newTeamCode }, { merge: true });
    }
  }

  /**
   * Delete an employee completely from Firestore.
   * Also removes their paymentCode from the location's teamCode if it exists.
   * @param userId - The user ID (location) that owns the employee
   * @param employeeId - The employee ID to delete
   */
  async deleteEmployee(userId: string, employeeId: string): Promise<void> {
    // Get the employee's paymentCode before deleting
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${userId}/employees/${employeeId}`
    );
    const employeeDoc = await firstValueFrom(employeeRef.valueChanges());

    // Remove paymentCode from teamCode if it exists
    if (employeeDoc?.paymentCode) {
      await this.removeCodeFromTeamCode(userId, employeeDoc.paymentCode);
    }

    // Delete the employee
    return employeeRef.delete();
  }

  /**
   * Copy an employee from one location (user) to another location.
   * Excludes the clients array as clients are location-specific.
   * @param sourceUserId - The user ID of the source location
   * @param sourceEmployeeId - The employee ID to copy
   * @param targetUserId - The user ID of the target location
   * @param isRotation - Whether this is a rotation (temporary) or affectation (permanent)
   */
  async copyEmployeeToLocation(
    sourceUserId: string,
    sourceEmployeeId: string,
    targetUserId: string,
    isRotation: boolean = false
  ): Promise<void> {
    // Get the source employee
    const sourceEmployeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${sourceUserId}/employees/${sourceEmployeeId}`
    );
    const sourceEmployeeDoc = await firstValueFrom(
      sourceEmployeeRef.valueChanges()
    );

    if (!sourceEmployeeDoc) {
      throw new Error('Employee not found');
    }

    // Create a copy excluding clients and UI-only fields
    const {
      clients,
      currentClients,
      clientsFinishedPaying,
      expectedPoints,
      expectedPointsSince,
      _attachmentFile,
      _attachmentPreview,
      _attachmentType,
      _attachmentSize,
      _attachmentError,
      _uploading,
      _attachmentTakenAt,
      _attachmentDeviceInfo,
      _attachmentUA,
      _attachmentSoftId,
      _attachmentHash,
      _dailyTotal,
      tempUser,
      tempLocationHolder,
      rotationPayrollLocation,
      payrollSigningDisabled,
      payrollSigningLocation,
      ...employeeData
    } = sourceEmployeeDoc as any;

    // Generate new UID for the copied employee
    const newUid = this.afs.createId().toString();

    // Create the new employee at the target location
    const targetEmployeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${targetUserId}/employees/${newUid}`
    );

    // Set the employee data with a new UID and reset location-specific fields
    const copiedData: any = {
      ...employeeData,
      uid: newUid,
      clients: [], // Always start with empty clients array
      currentClients: [],
      clientsFinishedPaying: 0,
      dailyPoints: employeeData.dailyPoints || {},
      totalDailyPoints: employeeData.totalDailyPoints || {},
      dailyStatus: employeeData.dailyStatus || {},
      attendance: employeeData.attendance || {},
      paymentsPicturePath: employeeData.paymentsPicturePath || [],
      // Reset performance-related fields to start fresh
      averagePoints: employeeData.averagePoints || '0',
      totalPoints: employeeData.totalPoints || '0',
      currentTotalPoints: 0,
      // Set rotation fields
      isRotation: isRotation,
      payrollSigningDisabled: isRotation,
      payrollSigningLocation: isRotation
        ? sourceEmployeeDoc.payrollSigningLocation || sourceEmployeeDoc.rotationPayrollLocation ||
          { ownerUid: sourceUserId, employeeUid: sourceEmployeeId }
        : null,
      // Preserve one logical identity even though each location has its own
      // employee document UID.
      canonicalEmployeeId:
        sourceEmployeeDoc.canonicalEmployeeId || sourceEmployeeId,
      // Only include rotationSourceLocationId for rotations (not for affectations)
      ...(isRotation && {
        rotationSourceLocationId: sourceUserId,
        rotationSourceEmployeeId: sourceEmployeeId,
      }),
    };

    // Save the copied employee
    await targetEmployeeRef.set(copiedData, { merge: true });

    // Add paymentCode to target location's teamCode if it exists
    // Note: We don't remove it from source location's teamCode
    if (sourceEmployeeDoc.paymentCode) {
      await this.addCodeToTeamCode(targetUserId, sourceEmployeeDoc.paymentCode);
    }
  }

  /**
   * Merge employee B's data into employee A.
   * All information from B will be merged into A, except clients.
   * Employee B is kept in the system (not deleted).
   * @param employeeAUserId - The user ID (location) that owns employee A
   * @param employeeAId - The employee A ID (target - will receive merged data)
   * @param employeeBUserId - The user ID (location) that owns employee B
   * @param employeeBId - The employee B ID (source - data to merge)
   */
  async mergeEmployeeData(
    employeeAUserId: string,
    employeeAId: string,
    employeeBUserId: string,
    employeeBId: string
  ): Promise<void> {
    // Get both employees
    const employeeARef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${employeeAUserId}/employees/${employeeAId}`
    );
    const employeeBRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${employeeBUserId}/employees/${employeeBId}`
    );

    const [employeeASnap, employeeBSnap] = await Promise.all([
      firstValueFrom(employeeARef.get()),
      firstValueFrom(employeeBRef.get()),
    ]);

    if (!employeeASnap?.exists) {
      throw new Error('Employee A not found');
    }
    if (!employeeBSnap?.exists) {
      throw new Error('Employee B not found');
    }

    const employeeAData: any = employeeASnap.data() || {};
    const employeeBData: any = employeeBSnap.data() || {};

    // Fields to exclude from merge (clients and UI-only fields)
    const excludeFields = [
      'uid', // Keep Employee A's UID
      'expectedPoints',
      'expectedPointsSince',
      'clients',
      'currentClients',
      'clientsFinishedPaying',
      '_attachmentFile',
      '_attachmentPreview',
      '_attachmentType',
      '_attachmentSize',
      '_attachmentError',
      '_uploading',
      '_attachmentTakenAt',
      '_attachmentDeviceInfo',
      '_attachmentUA',
      '_attachmentSoftId',
      '_attachmentHash',
      '_dailyTotal',
      '_dailyCount',
      'tempUser',
      'tempLocationHolder',
    ];

    // Helper to merge objects (like dailyPoints, attendance, etc.)
    const mergeObjects = (objA: any, objB: any): any => {
      if (!objA && !objB) {
        return {};
      }
      if (!objB) {
        return objA || {};
      }

      const merged = { ...(objA || {}) };
      Object.keys(objB).forEach((key) => {
        const valueB = objB[key];
        const hasValue =
          valueB !== undefined &&
          valueB !== null &&
          (typeof valueB !== 'string' || valueB.trim() !== '');

        if (hasValue) {
          // Always prefer B's data for overlapping keys (day/month level)
          merged[key] = valueB;
        } else if (!(key in merged)) {
          // Preserve explicit empty markers from B only if A lacked the key
          merged[key] = valueB;
        }
      });
      return merged;
    };

    // Helper to merge arrays (like paymentsPicturePath, receipts, etc.)
    const mergeArrays = (arrA: any[], arrB: any[]): any[] => {
      if (!arrA && !arrB) return [];
      if (!arrA) return arrB || [];
      if (!arrB) return arrA || [];
      
      const combined = [...(arrA || [])];
      const setA = new Set(arrA || []);
      (arrB || []).forEach((item) => {
        if (!setA.has(item)) {
          combined.push(item);
        }
      });
      return combined;
    };

    // Helper to merge trophy arrays
    const mergeTrophyArrays = (arrA: any[], arrB: any[]): any[] => {
      if (!arrA && !arrB) return [];
      if (!arrA) return arrB || [];
      if (!arrB) return arrA || [];
      
      const combined = [...(arrA || [])];
      const seen = new Set(
        (arrA || []).map((t: any) => `${t.month}-${t.year}`)
      );
      (arrB || []).forEach((trophy: any) => {
        const key = `${trophy.month}-${trophy.year}`;
        if (!seen.has(key)) {
          combined.push(trophy);
          seen.add(key);
        }
      });
      return combined;
    };

    // Start with Employee A's data
    const mergedData: any = { ...employeeAData };

    // Merge each field from Employee B
    Object.keys(employeeBData).forEach((key) => {
      if (excludeFields.includes(key)) {
        return; // Skip excluded fields
      }

      const valueB = employeeBData[key];
      const valueA = employeeAData[key];

      // Skip if B's value is null/undefined/empty
      if (valueB === null || valueB === undefined || valueB === '') {
        return;
      }

      // Handle object merges (dailyPoints, totalDailyPoints, dailyStatus, attendance, attendanceAttachments, payments)
      if (
        key === 'dailyPoints' ||
        key === 'totalDailyPoints' ||
        key === 'dailyStatus' ||
        key === 'attendance' ||
        key === 'attendanceAttachments' ||
        key === 'payments'
      ) {
        mergedData[key] = mergeObjects(valueA, valueB);
        return;
      }

      // Handle array merges
      if (key === 'paymentsPicturePath' || key === 'receipts') {
        mergedData[key] = mergeArrays(valueA, valueB);
        return;
      }

      // Handle trophy arrays
      if (key === 'bestTeamTrophies' || key === 'bestEmployeeTrophies') {
        mergedData[key] = mergeTrophyArrays(valueA, valueB);
        return;
      }

      // For simple fields, prefer Employee A's value if it exists, otherwise use B's
      if (valueA === null || valueA === undefined || valueA === '') {
        mergedData[key] = valueB;
      }
      // Otherwise keep Employee A's value (already in mergedData)
    });

    // Handle paymentCode: if A doesn't have one but B does, add B's to A's location teamCode
    if (!employeeAData.paymentCode && employeeBData.paymentCode) {
      await this.addCodeToTeamCode(
        employeeAUserId,
        employeeBData.paymentCode
      );
      mergedData.paymentCode = employeeBData.paymentCode;
    }

    // Update Employee A with merged data
    // These maps can be hydrated from archived months; never reinsert or
    // change the server's independent workload during a browser merge.
    delete mergedData.expectedPoints;
    delete mergedData.expectedPointsSince;
    await employeeARef.set(mergedData, { merge: true });

    // Also merge granular payment day totals (subcollection) so B's days override A's
    await this.mergeEmployeeDayTotals(
      employeeAUserId,
      employeeAId,
      employeeBUserId,
      employeeBId
    );
  }

  /**
   * Copy dayTotals subcollection documents from Employee B into Employee A.
   * Payment fields in B replace matching fields in A; server-owned point
   * expectations stay at their original site. Days missing in B are untouched.
   */
  private async mergeEmployeeDayTotals(
    targetUserId: string,
    targetEmployeeId: string,
    sourceUserId: string,
    sourceEmployeeId: string
  ): Promise<void> {
    const sourceRef = this.afs
      .collection(
        `users/${sourceUserId}/employees/${sourceEmployeeId}/dayTotals`
      )
      .ref;
    const snapshot = await sourceRef.get();

    if (snapshot.empty) {
      return;
    }

    const docs = snapshot.docs;
    const chunkSize = 400; // leave headroom under Firestore's 500 ops per batch

    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = this.afs.firestore.batch();
      const slice = docs.slice(i, i + chunkSize);

      slice.forEach((doc) => {
        const targetDocRef = this.afs
          .doc(
            `users/${targetUserId}/employees/${targetEmployeeId}/dayTotals/${doc.id}`
          )
          .ref;
        const data: Record<string, any> = {...(doc.data() as Record<string, any>)};
        delete data['expectedPoints'];
        Object.keys(data).filter((key) => key.startsWith('pointExpectation'))
          .forEach((key) => delete data[key]);
        batch.set(targetDocRef, data, {merge: true});
      });

      await batch.commit();
    }
  }

  /**
   * Convert a rotation employee to definitive (affectation).
   * Removes the rotation flag and source location reference.
   * @param userId - The user ID (location) that owns the employee
   * @param employeeId - The employee ID to convert
   */
  async convertRotationToDefinitive(
    userId: string,
    employeeId: string
  ): Promise<void> {
    try {
      console.log('AuthService: Converting rotation to definitive', {
        userId,
        employeeId,
        path: `users/${userId}/employees/${employeeId}`
      });

      const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
        `users/${userId}/employees/${employeeId}`
      );

      // Check if document exists first
      const docSnapshot = await firstValueFrom(employeeRef.get());
      if (!docSnapshot?.exists) {
        throw new Error(`Employee document does not exist at users/${userId}/employees/${employeeId}`);
      }

      const currentData = docSnapshot.data();
      console.log('AuthService: Document exists, current data:', currentData);
      console.log('AuthService: Current isRotation value:', currentData?.isRotation);
      console.log('AuthService: Current rotationSourceLocationId:', currentData?.rotationSourceLocationId);

      // Use set() with merge: true (consistent with other methods in this service)
      // This is the standard pattern used throughout this codebase
      await employeeRef.set(
        {
          isRotation: false,
          payrollSigningDisabled: false,
          payrollSigningLocation: null,
          rotationPayrollLocation: null,
        },
        { merge: true }
      );

      console.log('AuthService: Successfully updated using set() with merge');

      console.log('AuthService: Successfully converted rotation to definitive');
    } catch (error: any) {
      console.error('AuthService: Error in convertRotationToDefinitive', {
        error,
        message: error?.message,
        code: error?.code,
        stack: error?.stack,
        userId,
        employeeId,
        errorName: error?.name,
        errorString: String(error)
      });
      throw error; // Re-throw to let the component handle it
    }
  }

  /**
   * Copy a client from one location (user) to another location.
   * Excludes the agent field as it should be reassigned at the new location.
   * @param sourceUserId - The user ID of the source location
   * @param sourceClientId - The client ID to copy
   * @param targetUserId - The user ID of the target location
   */
  async copyClientToLocation(
    sourceUserId: string,
    sourceClientId: string,
    targetUserId: string
  ): Promise<void> {
    // Get the source client
    const sourceClientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${sourceUserId}/clients/${sourceClientId}`
    );
    const sourceClientDoc = await firstValueFrom(
      sourceClientRef.valueChanges()
    );

    if (!sourceClientDoc) {
      throw new Error('Client not found');
    }

    // Create a copy excluding agent and UI-only fields
    const {
      agent,
      employee,
      locationName,
      ...clientData
    } = sourceClientDoc as any;

    // Generate new UID for the copied client
    const newUid = this.afs.createId().toString();

    // Create the new client at the target location
    const targetClientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${targetUserId}/clients/${newUid}`
    );

    // Set the client data with a new UID, excluding agent
    // Mark as pending transfer so the destination location can accept/reject
    const copiedData: any = {
      ...clientData,
      uid: newUid,
      globalClientId: clientData.globalClientId || sourceClientId,
      transferStatus: 'pending',
      transferSourceUserId: sourceUserId,
      transferSourceClientId: sourceClientId,
      // agent is excluded - will need to be assigned at the new location
    };

    return targetClientRef.set(copiedData, { merge: true });
  }

  async acceptClientTransfer(client: Client): Promise<void> {
    const targetUserId = this.currentUser?.uid;
    const targetClientId = client.uid;
    const sourceUserId = client.transferSourceUserId;
    const sourceClientId = client.transferSourceClientId;
    if (
      !targetUserId ||
      !targetClientId ||
      !sourceUserId ||
      !sourceClientId ||
      sourceUserId === targetUserId
    ) {
      throw new Error('Informations de transfert incomplètes.');
    }

    const targetRef = this.afs.doc<Client>(
      `users/${targetUserId}/clients/${targetClientId}`
    ).ref;
    const sourceRef = this.afs.doc<Client>(
      `users/${sourceUserId}/clients/${sourceClientId}`
    ).ref;

    await this.afs.firestore.runTransaction(async (transaction) => {
      const [targetSnapshot, sourceSnapshot] = await Promise.all([
        transaction.get(targetRef),
        transaction.get(sourceRef),
      ]);
      if (!targetSnapshot.exists || !sourceSnapshot.exists) {
        throw new Error('Le client source ou le transfert est introuvable.');
      }
      const targetData = targetSnapshot.data() as Client;
      if (targetData.transferStatus !== 'pending') {
        throw new Error("Ce transfert n'est plus en attente.");
      }

      const sourceData = sourceSnapshot.data() as Client;
      const {
        agent,
        employee,
        locationName,
        ...transferableData
      } = sourceData as any;
      transaction.set(targetRef, {
        ...transferableData,
        uid: targetClientId,
        globalClientId:
          sourceData.globalClientId || sourceClientId,
        transferStatus: 'accepted',
        transferSourceUserId: sourceUserId,
        transferSourceClientId: sourceClientId,
      });
      transaction.delete(sourceRef);
    });
  }

  deleteClient(client: Client) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.currentUser.uid}/clients/${client.uid}`
    );
    return clientRef.delete();
  }

  UpdateUserInfoForDeletedClient(client: Client) {
    // A pending transfer is only a copied proposal at the destination. Its
    // balances were never credited to that location, so deleting/rejecting it
    // must not debit the destination aggregates.
    if (client.transferStatus === 'pending') {
      return Promise.resolve();
    }

    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      numberOfClients: (
        Number(this.currentUser.numberOfClients) - 1
      ).toString(),

      amountLended: (
        Number(this.currentUser.amountLended) - Number(client.loanAmount)
      ).toString(),
      clientsSavings: (
        Number(this.currentUser.clientsSavings) - Number(client.savings)
      ).toString(),
      fees: (
        Number(this.currentUser.fees) -
        (Number(client.applicationFee) + Number(client.membershipFee))
      ).toString(),
      projectedRevenue: (
        Number(this.currentUser.projectedRevenue) - Number(client.amountToPay)
      ).toString(),
      totalDebtLeft: (
        Number(this.currentUser.totalDebtLeft) - Number(client.debtLeft)
      ).toString(),
    };
    return userRef.set(data, { merge: true });
  }

  setUserField(field: string, value: any) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      [field]: value, // Dynamic key assignment
    };
    return userRef.set(data, { merge: true });
  }
  // auth.service.ts
  updateNestedUserField(mapField: string, dateKey: string, amount: any) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );

    // Dot-notation comprise par update()
    return userRef.update({ [`${mapField}.${dateKey}`]: amount });
  }

  UpdateUserInfoForDeletedRegisterClient(client: Client) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    let total: number =
      Number(client.savings) +
      Number(client.applicationFee) +
      Number(client.membershipFee);
    const data = {
      numberOfClients: (
        Number(this.currentUser.numberOfClients) - 1
      ).toString(),
      moneyInHands: (Number(this.currentUser.moneyInHands) - total).toString(),
      clientsSavings: (
        Number(this.currentUser.clientsSavings) - Number(client.savings)
      ).toString(),
      fees: (
        Number(this.currentUser.fees) -
        (Number(client.applicationFee) + Number(client.membershipFee))
      ).toString(),
    };
    return userRef.set(data, { merge: true });
  }

  sendEmailForVerification(user: any) {
    user
      .sendEmailVerification()
      .then(
        (res: any) => {
          this.router.navigate(['verify-email']);
        },
        (err: any) => {
          alert('Something went wrong. Unable to send you an email');
        }
      )
      .catch((error: any) => {
        alert('Something went wrong');
        this.router.navigate(['/']);
        // ...
      });
  }

  logout() {
    this.email = of('');
    this.fireauth
      .signOut()
      .then(
        () => {
          this.clearRoleFlags();

          this.router.navigate(['/']);
        },
        (err) => {
          alert(err.message);
        }
      )
      .catch((error) => {
        alert('Something went wrong');
        this.router.navigate(['/']);
        // ...
      });
  }

  forgotPassword(email: string) {
    this.fireauth
      .sendPasswordResetEmail(email)
      .then(
        () => {
          this.router.navigate(['verify-email']);
        },
        (err) => {
          alert('Something went wrong');
        }
      )
      .catch((error) => {
        alert('Something went wrong');
        this.router.navigate(['/']);
        // ...
      });
  }

  get isAdmin() {
    return this.isAdmninistrator;
  }
  get isDistributor() {
    return this.isDistributoring;
  }
  get isInvestigator() {
    return this.isInvestigating;
  }
  get isAuditTeamViewer() {
    return this.isAuditTeam;
  }

  private matchingRole(alloweedRoles: string[]): boolean {
    if (this.isAdmninistrator) return true;
    const roles = Array.isArray(this.currentUser?.roles)
      ? this.currentUser.roles
      : [];
    return alloweedRoles.some(
      (element) =>
        roles.includes(element) ||
        this.currentUser?.admin === 'true'
    );
  }
  private matchingRoleDistributor(alloweedRoles: string[]): boolean {
    if (this.isDistributoring) return true;
    const roles = Array.isArray(this.currentUser?.roles)
      ? this.currentUser.roles
      : [];
    return alloweedRoles.some(
      (element) =>
        roles.includes(element) ||
        this.currentUser?.distributor === 'true'
    );
  }
  makeAdmin() {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      admin: 'true',
    };
    return userRef.set(data, { merge: true });
  }
  makeDistributor() {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      distributor: 'true',
    };
    return userRef.set(data, { merge: true });
  }

  removeAdmin() {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      admin: 'false',
    };
    return userRef.set(data, { merge: true });
  }

  removeDistributor() {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.currentUser.uid}`
    );
    const data = {
      distributor: 'false',
    };
    return userRef.set(data, { merge: true });
  }

  private persistRoleFlags(): void {
    const storage = this.roleFlagStorage();
    if (!storage) {
      return;
    }

    storage.setItem(ADMIN_FLAG_KEY, String(this.isAdmninistrator));
    storage.setItem(DISTRIBUTOR_FLAG_KEY, String(this.isDistributoring));
    storage.setItem(INVESTIGATOR_FLAG_KEY, String(this.isInvestigating));
    storage.setItem(AUDIT_TEAM_FLAG_KEY, String(this.isAuditTeam));
    storage.setItem(
      ROLE_PASSWORDS_SIGNATURE_KEY,
      this.getRolePasswordsSignature(this.rolePasswordsState)
    );
  }

  private roleFlagStorage(): Storage | null {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  }

  private normalizeSecret(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
  }

  private getRolePasswordsSignature(rolePasswords: RolePasswords): string {
    return [
      this.normalizeSecret(rolePasswords.admin),
      this.normalizeSecret(rolePasswords.gestion),
      this.normalizeSecret(rolePasswords.investigator),
    ].join('|');
  }

  public get weeklyPaymentTargetFc(): number {
    return this.weeklyPaymentTargetState;
  }

  public get weeklyPaymentTargetPeriods(): WeeklyPaymentTargetPeriod[] {
    return this.weeklyPaymentTargetPeriodsState;
  }

  public get weeklyDeductionTargetVersions(): WeeklyDeductionTargetVersion[] {
    return this.weeklyDeductionTargetVersionsState;
  }

  public get weeklyDeductionTargetFc(): number {
    return this.weeklyDeductionTargetState;
  }

  public get teamWeeklyBonusThresholdFc(): number {
    return this.teamWeeklyBonusConfigState.thresholdFc;
  }

  public get profitabilityThresholdUsd(): number {
    return this.profitabilityConfigState.thresholdUsd;
  }

  private normalizeWeeklyPaymentTarget(value: any): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : this.defaultWeeklyPaymentTargetFc;
  }

  private normalizeWeeklyPaymentTargetPeriods(
    value: any
  ): WeeklyPaymentTargetPeriod[] {
    return normalizeWeeklyPaymentTargetPeriods(value);
  }

  private normalizeWeeklyDeductionTargetVersions(
    value: any
  ): WeeklyDeductionTargetVersion[] {
    return normalizeWeeklyDeductionTargetVersions(value);
  }

  private normalizeTeamWeeklyBonusThreshold(value: any): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) &&
      parsed >= 100000 &&
      parsed % 100000 === 0
      ? parsed
      : this.defaultTeamWeeklyBonusConfig.thresholdFc;
  }

  private normalizeProfitabilityThresholdUsd(value: any): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : this.defaultProfitabilityConfig.thresholdUsd;
  }

  private normalizeWeeklyPaymentProjection(
    targetFc: any,
    effectiveDateIso: any,
    isVisible: any
  ): WeeklyPaymentProjection {
    const parsedTarget = Number(targetFc);
    const normalizedTarget =
      Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : null;
    const normalizedDate =
      typeof effectiveDateIso === 'string' ? effectiveDateIso.trim() : '';
    return {
      projectedTargetFc: normalizedTarget,
      effectiveDateIso: normalizedDate,
      isVisible:
        typeof isVisible === 'boolean'
          ? isVisible
          : !!normalizedTarget && !!normalizedDate,
    };
  }

  private normalizeWeeklyObjectiveDeductionConfig(
    value: any
  ): WeeklyObjectiveDeductionConfig {
    const bandFc = Number(value?.bandFc);
    const penaltyPerBandUsd = Number(
      value?.penaltyPerBandUsd ?? value?.basePenaltyUsd
    );
    const bonusBandFc = Number(value?.bonusBandFc);
    const bonusPerBandUsd = Number(value?.bonusPerBandUsd);
    return {
      bandFc:
        Number.isFinite(bandFc) && bandFc >= 100000 && bandFc % 100000 === 0
          ? bandFc
          : this.defaultWeeklyObjectiveDeductionConfig.bandFc,
      penaltyPerBandUsd:
        Number.isFinite(penaltyPerBandUsd) && penaltyPerBandUsd > 0
          ? penaltyPerBandUsd
          : this.defaultWeeklyObjectiveDeductionConfig.penaltyPerBandUsd,
      bonusBandFc:
        Number.isFinite(bonusBandFc) &&
        bonusBandFc >= 100000 &&
        bonusBandFc % 100000 === 0
          ? bonusBandFc
          : this.defaultWeeklyObjectiveDeductionConfig.bonusBandFc,
      bonusPerBandUsd:
        Number.isFinite(bonusPerBandUsd) && bonusPerBandUsd > 0
          ? bonusPerBandUsd
          : this.defaultWeeklyObjectiveDeductionConfig.bonusPerBandUsd,
    };
  }

  private syncCurrentGlobalWeeklyPaymentTargetState(): void {
    this.weeklyPaymentTargetState = resolveWeeklyPaymentTargetForDateUtil({
      dateInput: new Date(),
      globalPeriods: this.weeklyPaymentTargetPeriodsState,
      globalFallbackTargetFc: this.weeklyPaymentTargetBaseState,
      defaultTargetFc: this.defaultWeeklyPaymentTargetFc,
    });
    this.weeklyPaymentTargetSubject.next(this.weeklyPaymentTargetState);
    this.syncCurrentWeeklyDeductionTargetState();
  }

  private syncCurrentWeeklyDeductionTargetState(): void {
    this.weeklyDeductionTargetState =
      resolveWeeklyDeductionTargetForDateUtil({
        dateInput: new Date(),
        versions: this.weeklyDeductionTargetVersionsState,
        fallbackTargetFc: this.weeklyPaymentTargetState,
      });
    this.weeklyDeductionTargetSubject.next(this.weeklyDeductionTargetState);
  }

  public resolveWeeklyPaymentTargetForDate(
    dateInput: string | Date | null | undefined,
    user?: Partial<User> | null
  ): number {
    return resolveWeeklyPaymentTargetForDateUtil({
      dateInput,
      userPeriods: user?.weeklyPaymentTargetPeriods,
      userFallbackTargetFc: user?.weeklyPaymentTargetFc,
      globalPeriods: this.weeklyPaymentTargetPeriodsState,
      globalFallbackTargetFc: this.weeklyPaymentTargetBaseState,
      defaultTargetFc: this.defaultWeeklyPaymentTargetFc,
    });
  }

  public resolveWeeklyDeductionTargetForDate(
    dateInput: string | Date | null | undefined,
    user?: Partial<User> | null
  ): number {
    const visibleTargetFc = this.resolveWeeklyPaymentTargetForDate(
      dateInput,
      user
    );
    return resolveWeeklyDeductionTargetForDateUtil({
      dateInput,
      versions: this.weeklyDeductionTargetVersionsState,
      userPeriods: user?.weeklyDeductionTargetPeriods,
      fallbackTargetFc: visibleTargetFc,
    });
  }

  public applyRoleWord(word: string): void {
    this.lastRoleWord = word;
    const normalized = this.normalizeSecret(word);
    const rolePasswords = this.rolePasswordsState;
    this.isAdmninistrator =
      normalized === this.normalizeSecret(rolePasswords.admin);
    this.isDistributoring =
      normalized === this.normalizeSecret(rolePasswords.gestion) ||
      normalized === this.normalizeSecret(this.auditWord);
    this.isInvestigating =
      normalized === this.normalizeSecret(rolePasswords.investigator);
    this.isAuditTeam = normalized === this.normalizeSecret(this.auditWord);

    this.persistRoleFlags();
  }

  public clearPersistedRoleFlags(): void {
    this.clearRoleFlags();
  }

  private restoreRoleFlags(): void {
    const storage = this.roleFlagStorage();
    if (!storage) {
      this.isAdmninistrator = false;
      this.isDistributoring = false;
      this.isInvestigating = false;
      this.isAuditTeam = false;
      return;
    }

    this.isAdmninistrator = storage.getItem(ADMIN_FLAG_KEY) === 'true';
    this.isDistributoring =
      storage.getItem(DISTRIBUTOR_FLAG_KEY) === 'true';
    this.isInvestigating =
      storage.getItem(INVESTIGATOR_FLAG_KEY) === 'true';
    this.isAuditTeam = storage.getItem(AUDIT_TEAM_FLAG_KEY) === 'true';
  }

  private clearRoleFlags(): void {
    this.isAdmninistrator = false;
    this.isDistributoring = false;
    this.isInvestigating = false;
    this.isAuditTeam = false;
    this.lastRoleWord = '';

    if (typeof window === 'undefined') {
      return;
    }

    const clearStorage = (storage: Storage) => {
      storage.removeItem(ADMIN_FLAG_KEY);
      storage.removeItem(DISTRIBUTOR_FLAG_KEY);
      storage.removeItem(INVESTIGATOR_FLAG_KEY);
      storage.removeItem(AUDIT_TEAM_FLAG_KEY);
      storage.removeItem(ROLE_PASSWORDS_SIGNATURE_KEY);
    };

    clearStorage(window.sessionStorage);
    clearStorage(window.localStorage);
  }

  private syncRoleFlagsWithRolePasswords(): void {
    if (this.lastRoleWord) {
      this.applyRoleWord(this.lastRoleWord);
      return;
    }

    const storage = this.roleFlagStorage();
    if (!storage) {
      return;
    }

    const hasRoleFlags =
      this.isAdmninistrator ||
      this.isDistributoring ||
      this.isInvestigating ||
      this.isAuditTeam;
    if (!hasRoleFlags) {
      return;
    }

    const storedSignature = storage.getItem(ROLE_PASSWORDS_SIGNATURE_KEY);
    const currentSignature = this.getRolePasswordsSignature(
      this.rolePasswordsState
    );
    if (!storedSignature || storedSignature !== currentSignature) {
      storage.setItem(ROLE_PASSWORDS_SIGNATURE_KEY, currentSignature);
    }
  }

  private loadRolePasswords(): void {
    this.fireauth.authState
      .pipe(
        switchMap((user) =>
          user ? this.getManagementInfo() : of([])
        )
      )
      .subscribe((managementDocuments: any[]) => {
        if (!managementDocuments.length) {
          this.performanceBudgetProportionSubject.next(DEFAULT_PERFORMANCE_BUDGET_PROPORTION);
          this.managementDocId = '';
          this.rolePasswordsState = { ...this.defaultRolePasswords };
          this.rolePasswordsSubject.next(this.rolePasswordsState);
          this.weeklyPaymentTargetBaseState = this.defaultWeeklyPaymentTargetFc;
          this.weeklyPaymentTargetPeriodsState = [];
          this.weeklyPaymentTargetPeriodsSubject.next(
            this.weeklyPaymentTargetPeriodsState
          );
          this.weeklyDeductionTargetVersionsState = [];
          this.weeklyDeductionTargetVersionsSubject.next(
            this.weeklyDeductionTargetVersionsState
          );
          this.syncCurrentGlobalWeeklyPaymentTargetState();
          this.teamWeeklyBonusConfigState = {
            ...this.defaultTeamWeeklyBonusConfig,
          };
          this.teamWeeklyBonusConfigSubject.next(
            this.teamWeeklyBonusConfigState
          );
          this.profitabilityConfigState = {
            ...this.defaultProfitabilityConfig,
          };
          this.profitabilityConfigSubject.next(this.profitabilityConfigState);
          this.weeklyPaymentProjectionState = {
            ...this.defaultWeeklyPaymentProjection,
          };
          this.weeklyPaymentProjectionSubject.next(
            this.weeklyPaymentProjectionState
          );
          this.weeklyObjectiveDeductionConfigState = {
            ...this.defaultWeeklyObjectiveDeductionConfig,
          };
          this.weeklyObjectiveDeductionConfigSubject.next(
            this.weeklyObjectiveDeductionConfigState
          );
          return;
        }
        const data: any = managementDocuments[0] || {};
        this.performanceBudgetProportionSubject.next(
          normalizePerformanceBudgetProportion(data.performanceBudgetProportionPercent)
        );
        this.managementDocId = String(data.id || '');
        const stored = data.rolePasswords || {};
        this.rolePasswordsState = {
          ...this.defaultRolePasswords,
          ...stored,
        };
        this.rolePasswordsSubject.next(this.rolePasswordsState);
        this.weeklyPaymentTargetBaseState = this.normalizeWeeklyPaymentTarget(
          data.weeklyPaymentTargetFc
        );
        this.weeklyPaymentTargetPeriodsState =
          this.normalizeWeeklyPaymentTargetPeriods(
            data.weeklyPaymentTargetPeriods
          );
        this.weeklyPaymentTargetPeriodsSubject.next(
          this.weeklyPaymentTargetPeriodsState
        );
        this.weeklyDeductionTargetVersionsState =
          this.normalizeWeeklyDeductionTargetVersions(
            data.weeklyDeductionTargetVersions
          );
        this.weeklyDeductionTargetVersionsSubject.next(
          this.weeklyDeductionTargetVersionsState
        );
        this.syncCurrentGlobalWeeklyPaymentTargetState();
        this.teamWeeklyBonusConfigState = {
          thresholdFc: this.normalizeTeamWeeklyBonusThreshold(
            data.teamWeeklyBonusThresholdFc
          ),
        };
        this.teamWeeklyBonusConfigSubject.next(this.teamWeeklyBonusConfigState);
        this.profitabilityConfigState = {
          thresholdUsd: this.normalizeProfitabilityThresholdUsd(
            data.profitabilityThresholdUsd
          ),
        };
        this.profitabilityConfigSubject.next(this.profitabilityConfigState);
        this.weeklyPaymentProjectionState =
          this.normalizeWeeklyPaymentProjection(
            data.projectedWeeklyPaymentTargetFc,
            data.projectedWeeklyPaymentEffectiveDate,
            data.projectedWeeklyPaymentVisible
          );
        this.weeklyPaymentProjectionSubject.next(
          this.weeklyPaymentProjectionState
        );
        this.weeklyObjectiveDeductionConfigState =
          this.normalizeWeeklyObjectiveDeductionConfig(
            data.weeklyObjectiveDeductionConfig
          );
        this.weeklyObjectiveDeductionConfigSubject.next(
          this.weeklyObjectiveDeductionConfigState
        );
        this.syncRoleFlagsWithRolePasswords();
      });
  }

  updateRolePasswords(payload: RolePasswords): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedPayload: RolePasswords = {
      admin: payload.admin,
      gestion: payload.gestion,
      investigator: payload.investigator,
    };
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set({ rolePasswords: normalizedPayload }, { merge: true })
      .then(() => {
        this.rolePasswordsState = {
          ...this.defaultRolePasswords,
          ...normalizedPayload,
        };
        this.rolePasswordsSubject.next(this.rolePasswordsState);
        this.syncRoleFlagsWithRolePasswords();
      });
  }

  async updatePerformanceBudgetProportion(percent: number): Promise<void> {
    if (!this.isAdmin) throw new Error('Modification réservée aux administrateurs.');
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new Error('Entrez une proportion entre 0 et 100 %.');
    }
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      throw new Error('Aucun document management trouvé.');
    }
    await this.afs.doc(`management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`).set(
      { performanceBudgetProportionPercent: percent }, { merge: true }
    );
    this.performanceBudgetProportionSubject.next(percent);
  }

  updateWeeklyPaymentTargetGlobal(targetFc: number): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set(
        {
          weeklyPaymentTargetFc: targetFc,
          weeklyPaymentTargetPeriods: [],
          projectedWeeklyPaymentTargetFc:
            firebase.firestore.FieldValue.delete(),
          projectedWeeklyPaymentEffectiveDate:
            firebase.firestore.FieldValue.delete(),
          projectedWeeklyPaymentVisible: false,
        },
        { merge: true }
      )
      .then(() => {
        this.weeklyPaymentTargetBaseState = this.normalizeWeeklyPaymentTarget(
          targetFc
        );
        this.weeklyPaymentTargetPeriodsState = [];
        this.weeklyPaymentTargetPeriodsSubject.next(
          this.weeklyPaymentTargetPeriodsState
        );
        this.weeklyPaymentProjectionState = {
          ...this.defaultWeeklyPaymentProjection,
        };
        this.weeklyPaymentProjectionSubject.next(
          this.weeklyPaymentProjectionState
        );
        this.syncCurrentGlobalWeeklyPaymentTargetState();
      });
  }

  updateWeeklyPaymentTargetPeriodsGlobal(
    periods: WeeklyPaymentTargetPeriod[]
  ): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedPeriods =
      this.normalizeWeeklyPaymentTargetPeriods(periods);
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set({ weeklyPaymentTargetPeriods: normalizedPeriods }, { merge: true })
      .then(() => {
        this.weeklyPaymentTargetPeriodsState = normalizedPeriods;
        this.weeklyPaymentTargetPeriodsSubject.next(
          this.weeklyPaymentTargetPeriodsState
        );
        this.syncCurrentGlobalWeeklyPaymentTargetState();
      });
  }

  async updateWeeklyDeductionTargetPeriodsForCurrentUser(periods: WeeklyPaymentTargetPeriod[]): Promise<void> {
    if (!this.isAdmin) throw new Error('Modification réservée aux administrateurs.');
    const userUid = this.currentUser?.uid;
    if (!userUid) throw new Error('Aucun utilisateur connecté trouvé.');
    const normalizedPeriods = normalizeWeeklyPaymentTargetPeriods(periods);
    if (normalizedPeriods.length !== periods.length) throw new Error('Période de retenue invalide.');
    await this.afs.doc(`users/${userUid}`).set(
      { weeklyDeductionTargetPeriods: normalizedPeriods }, { merge: true }
    );
    this.currentUser = { ...this.currentUser, weeklyDeductionTargetPeriods: normalizedPeriods };
  }

  updateWeeklyDeductionTargetVersionsGlobal(
    versions: WeeklyDeductionTargetVersion[]
  ): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedVersions =
      this.normalizeWeeklyDeductionTargetVersions(versions);
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set(
        { weeklyDeductionTargetVersions: normalizedVersions },
        { merge: true }
      )
      .then(() => {
        this.weeklyDeductionTargetVersionsState = normalizedVersions;
        this.weeklyDeductionTargetVersionsSubject.next(
          this.weeklyDeductionTargetVersionsState
        );
        this.syncCurrentWeeklyDeductionTargetState();
      });
  }

  updateWeeklyPaymentTargetPeriodsForCurrentUser(
    periods: WeeklyPaymentTargetPeriod[]
  ): Promise<void> {
    const userUid = this.currentUser?.uid;
    if (!userUid) {
      return Promise.reject("Aucun utilisateur connecté trouvé.");
    }
    const normalizedPeriods =
      this.normalizeWeeklyPaymentTargetPeriods(periods);
    const docRef = this.afs.doc(`users/${userUid}`);
    return docRef
      .set({ weeklyPaymentTargetPeriods: normalizedPeriods }, { merge: true })
      .then(() => {
        this.currentUser = {
          ...(this.currentUser || {}),
          weeklyPaymentTargetPeriods: normalizedPeriods,
        };
      });
  }

  updateTeamWeeklyBonusThresholdGlobal(thresholdFc: number): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedThreshold =
      this.normalizeTeamWeeklyBonusThreshold(thresholdFc);
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set({ teamWeeklyBonusThresholdFc: normalizedThreshold }, { merge: true })
      .then(() => {
        this.teamWeeklyBonusConfigState = {
          thresholdFc: normalizedThreshold,
        };
        this.teamWeeklyBonusConfigSubject.next(this.teamWeeklyBonusConfigState);
      });
  }

  updateProfitabilityThresholdGlobal(thresholdUsd: number): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedThreshold =
      this.normalizeProfitabilityThresholdUsd(thresholdUsd);
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set({ profitabilityThresholdUsd: normalizedThreshold }, { merge: true })
      .then(() => {
        this.profitabilityConfigState = {
          thresholdUsd: normalizedThreshold,
        };
        this.profitabilityConfigSubject.next(this.profitabilityConfigState);
      });
  }

  updateWeeklyPaymentProjectionGlobal(
    projectedTargetFc: number,
    effectiveDateIso: string,
    isVisible = true
  ): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set(
        {
          projectedWeeklyPaymentTargetFc: projectedTargetFc,
          projectedWeeklyPaymentEffectiveDate: effectiveDateIso,
          projectedWeeklyPaymentVisible: isVisible,
        },
        { merge: true }
      )
      .then(() => {
        this.weeklyPaymentProjectionState =
          this.normalizeWeeklyPaymentProjection(
            projectedTargetFc,
            effectiveDateIso,
            isVisible
          );
        this.weeklyPaymentProjectionSubject.next(
          this.weeklyPaymentProjectionState
        );
      });
  }

  updateWeeklyPaymentProjectionVisibilityGlobal(
    isVisible: boolean
  ): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set({ projectedWeeklyPaymentVisible: isVisible }, { merge: true })
      .then(() => {
        this.weeklyPaymentProjectionState = {
          ...this.weeklyPaymentProjectionState,
          isVisible,
        };
        this.weeklyPaymentProjectionSubject.next(
          this.weeklyPaymentProjectionState
        );
      });
  }

  updateWeeklyObjectiveDeductionConfigGlobal(
    config: WeeklyObjectiveDeductionConfig
  ): Promise<void> {
    if (this.managementDocId !== CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return Promise.reject('Aucun document management trouvé.');
    }
    const normalizedConfig =
      this.normalizeWeeklyObjectiveDeductionConfig(config);
    const docRef = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    return docRef
      .set(
        { weeklyObjectiveDeductionConfig: normalizedConfig },
        { merge: true }
      )
      .then(() => {
        this.weeklyObjectiveDeductionConfigState = normalizedConfig;
        this.weeklyObjectiveDeductionConfigSubject.next(
          this.weeklyObjectiveDeductionConfigState
        );
      });
  }

  updateUserFieldForUserId(
    userId: string,
    field: string,
    value: any
  ): Promise<void> {
    if (!userId) {
      return Promise.reject('Identifiant utilisateur manquant.');
    }
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${userId}`
    );
    return userRef.set({ [field]: value }, { merge: true });
  }

  async updateUsersFieldBulk(
    userIds: string[],
    field: string,
    value: any
  ): Promise<void> {
    const ids = (userIds || []).filter((id) => !!id);
    if (!ids.length) {
      return;
    }
    const chunkSize = 400; // stay under Firestore 500 ops per batch
    for (let i = 0; i < ids.length; i += chunkSize) {
      const batch = this.afs.firestore.batch();
      const slice = ids.slice(i, i + chunkSize);
      slice.forEach((id) => {
        const ref = this.afs.doc(`users/${id}`).ref;
        batch.set(ref, { [field]: value }, { merge: true });
      });
      await batch.commit();
    }
  }

  async clearWeeklyPaymentTargetOverridesForUsers(
    userIds: string[]
  ): Promise<void> {
    const ids = (userIds || []).filter((id) => !!id);
    if (!ids.length) {
      return;
    }
    const chunkSize = 400; // stay under Firestore 500 ops per batch
    for (let i = 0; i < ids.length; i += chunkSize) {
      const batch = this.afs.firestore.batch();
      const slice = ids.slice(i, i + chunkSize);
      slice.forEach((id) => {
        const ref = this.afs.doc(`users/${id}`).ref;
        batch.set(
          ref,
          {
            weeklyPaymentTargetFc: firebase.firestore.FieldValue.delete(),
            weeklyPaymentTargetPeriods: firebase.firestore.FieldValue.delete(),
          },
          { merge: true }
        );
      });
      await batch.commit();
    }
  }

  async deleteReview(
    reviewDocId: string,
    reviewToRemove: Comment,
    targetUid?: string
  ): Promise<void> {
    const uid = targetUid ?? this.currentUser.uid;
    const docRef = this.afs.doc<{ reviews: Comment[] }>(
      `users/${uid}/reviews/${reviewDocId}`
    );

    const snap = await firstValueFrom(docRef.get());
    if (!snap.exists) return;

    const current = snap.data()!.reviews || [];

    const removed: Comment[] = [];

    // Prefer unique identifiers (time + name) when available. Fallback to
    // deep-equality stringify comparison only if necessary.
    const hasKeys = !!(
      reviewToRemove &&
      reviewToRemove.time &&
      reviewToRemove.name
    );

    const next = current.filter((r) => {
      let isMatch = false;
      if (hasKeys) {
        isMatch =
          r.time === reviewToRemove.time && r.name === reviewToRemove.name;
      } else {
        try {
          isMatch = JSON.stringify(r) === JSON.stringify(reviewToRemove);
        } catch (e) {
          isMatch = false;
        }
      }
      if (isMatch) removed.push(r);
      return !isMatch;
    });

    // Best-effort: if the removed review(s) had attachments, try to delete
    // the corresponding files from Firebase Storage. Do not fail the whole
    // operation if storage deletion fails.
    for (const rem of removed) {
      const atts = (rem as any).attachments || [];
      for (const att of atts) {
        const url = att?.url;
        if (url) {
          try {
            // refFromURL may throw if URL is not a storage URL; wrap in try/catch
            await this.storage.storage.refFromURL(url).delete();
          } catch (err) {
            console.warn(
              'Could not delete storage file for review attachment:',
              err
            );
          }
        }
      }
    }

    return docRef.update({ reviews: next });
  }

  updateReviewVisibility(
    reviewId: string,
    updatedReview: Comment,
    targetUid?: string
  ): Promise<void> {
    const uid = targetUid ?? this.currentUser.uid;
    const docRef = this.afs.doc<any>(`users/${uid}/reviews/${reviewId}`);

    return docRef
      .valueChanges()
      .pipe(take(1))
      .toPromise()
      .then((doc) => {
        const reviews: Comment[] = doc?.reviews || [];

        // remplace l’élément correspondant (critère = même horodatage & même auteur)
        const index = reviews.findIndex(
          (r) => r.time === updatedReview.time && r.name === updatedReview.name
        );

        if (index !== -1) {
          reviews[index] = { ...updatedReview }; // remplacement
        } else {
          reviews.push(updatedReview); // au cas où il n’existait pas
        }

        return docRef.set({ reviews }, { merge: true });
      });
  }
  /** Remplace entièrement le tableau reviews du document concerné */
  updateReviewPerformance(
    reviewDocId: string,
    reviews: Comment[],
    targetUid?: string
  ) {
    const uid = targetUid ?? this.currentUser.uid; // utilisateur courant
    const docRef = this.afs.doc(`users/${uid}/reviews/${reviewDocId}`);
    return docRef.update({ reviews }); // ← Firestore set-merge
  }
  /** Écrase complètement le tableau reviews du document reviews/{reviewDocId} */
  updateReview(
    reviewDocId: string,
    reviews: Comment[],
    targetUid?: string
  ): Promise<void> {
    const uid = targetUid ?? this.currentUser.uid; // UID de l’utilisateur connecté
    const docRef = this.afs.doc<{ reviews: Comment[] }>(
      `users/${uid}/reviews/${reviewDocId}`
    );

    // .update() préserve les autres champs éventuels du document
    return docRef.update({ reviews });
  }
}
