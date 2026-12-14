import { Injectable } from '@angular/core';
import {
  AngularFirestore,
  AngularFirestoreCollection,
  AngularFirestoreDocument,
} from '@angular/fire/compat/firestore/';
import { LocationCoordinates, User } from '../models/user';
import { firstValueFrom, Observable, shareReplay } from 'rxjs';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { AuthService } from './auth.service';
import { Client, ClientGalleryPicture, Comment } from '../models/client';
import { EmployeeCashPayment } from '../models/employee-cash-payment';
import { TimeService } from './time.service';
import {
  AttendanceAttachment,
  Avatar,
  Certificate,
  Employee,
  EmployeePayrollLocation,
} from '../models/employee';
import { ComputationService } from '../shrink/services/computation.service';
import {
  Card,
  CardLifecycleEventType,
  CardTotalWithdrawalSnapshot,
} from '../models/card';
import { doc, increment, writeBatch } from 'firebase/firestore';
import {
  Audit,
  CANONICAL_MANAGEMENT_DOCUMENT_ID,
  Management,
  MoneyInHandsActivity,
  MonthlyPaymentSnapshot,
} from '../models/management';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { AngularFireFunctions } from '@angular/fire/compat/functions';
import { Router } from '@angular/router';
import {
  isRetryableStorageError,
  recoverClientPhotoUpload,
  uploadClientPhotoThroughServer,
} from '../utils/client-photo-recovery.util';
import { canAssignUnassignedClient, isActivelyFollowedClient } from '../utils/active-followed-client.util';
import { emptyAuditConversationAudioFields } from '../utils/audit-conversation-audio.util';
import { coerceToNumber } from '../utils/number-utils';
import {
  buildCardLifecycleEvent,
  countPositiveCardDeposits,
} from '../utils/card-lifecycle-event.util';
import { isLoanBudgetExempt } from '../utils/pending-loan-budget.util';
import { RemainingLoanMonthEndSnapshot } from '../models/remaining-loan-month-end';
import { safeMediaDiagnosticText } from '../utils/media-error-diagnostics.util';
import { defaultPayrollPeriod, parsePayrollPeriod, payrollConfigurationWrite } from '../utils/payroll-period.util';
import { resolveOriginalRotationPayrollEmployee, resolveRotationPayrollEmployee } from '../utils/rotation-payroll.util';
import { employeeWithPayrollLedger, hasPayrollLedgerFields, payrollLedgerWrite, payrollTransferSource, rotationPayrollTransferFields } from '../utils/rotation-payroll-transfer.util';
import { uploadAuditMediaBytes } from '../utils/audit-media-upload.util';
import type { UploadMetadata } from 'firebase/storage';
import firebase from 'firebase/compat/app'; // ① NEW
import { AmountPerformanceDayRecord } from '../utils/amount-performance.util';
import 'firebase/compat/firestore'; // ②

import 'firebase/compat/firestore';

export interface AttendanceAttachmentUploadOptions {
  timeoutMs?: number;
  onProgress?: (percentage: number) => void;
  onPhase?: (phase: 'uploading' | 'recovering') => void;
  onTask?: (task: { cancel?: () => Promise<boolean> } | null) => void;
}

export interface InvestigationMediaLogContext {
  ownerId: string;
  clientId: string;
  dayKey: string;
  investigatorId: string;
  verifierName: string;
}

export type InvestigationMediaErrorStage =
  | 'validation'
  | 'upload'
  | 'upload-fallback'
  | 'download-url'
  | 'save-comment'
  | 'save-feedback'
  | 'save-audit';

export type ClientRegistrationErrorStage =
  | 'profile-photo' | 'home-photo' | 'save-client' | 'save-totals'
  | 'archive-cycle' | 'assign-agent' | 'save-performance';

export type AttendancePhotoVerificationVerdict = 'clear' | 'duplicate';

export interface AttendancePhotoVerificationResult {
  verificationId: string;
  verdict: AttendancePhotoVerificationVerdict;
  reason: 'unique' | 'exact_hash' | 'near_exact_visual';
  matchedDateISO?: string | null;
  possibleReuse?: boolean;
  algorithmVersion: string;
}

export interface FinalizedAttendancePhotoResult {
  status: 'P' | 'A' | 'L' | 'N' | 'F';
  verdict: AttendancePhotoVerificationVerdict;
  reason: AttendancePhotoVerificationResult['reason'];
  attachment: AttendanceAttachment & Record<string, any>;
}

export interface EmployeeDayTeamTotal {
  ownerUid: string;
  total: number;
  count: number;
}

export interface EmployeeTeamDayTotal extends EmployeeDayTeamTotal {
  dayKey: string;
}

export interface EmployeeMonthTeamTotal extends EmployeeDayTeamTotal {
  monthKey: string;
}

export interface EmployeeCashPaymentDayTotal {
  dayKey: string;
  total: number;
  count: number;
}

export interface EmployeePaymentHistoryDay extends EmployeeCashPaymentDayTotal {
  ownerUid: string;
  employeeUid: string;
}

export interface EmployeeAmountHistoryDay extends AmountPerformanceDayRecord {
  ownerUid: string;
  employeeUid: string;
}

interface EmployeeTotalsSnapshot {
  forEach(callback: (document: { ref: { path: string }; data(): Record<string, any> }) => void): void;
}

@Injectable({
  providedIn: 'root',
})
export class DataService {
  private liveMonthDayTotals?: Map<string, { updates: Observable<void>; snapshot?: EmployeeTotalsSnapshot }>;

  /** One shared monthly listener; each payment delivers only changed documents.
   * Cards and charts read this same snapshot without another server query. */
  watchEmployeeMonthTotals(monthKey: string): Observable<void> {
    const key = `${this.auth?.currentUser?.uid || ''}|${monthKey}`;
    const streams = this.liveMonthDayTotals ||= new Map();
    const existing = streams.get(key);
    if (existing) return existing.updates;
    const entry = { updates: null! as Observable<void>, snapshot: undefined as EmployeeTotalsSnapshot | undefined };
    entry.updates = new Observable<void>((subscriber) => {
      entry.snapshot = undefined;
      streams.set(key, entry);
      const stop = this.afs.firestore.collectionGroup('dayTotals').where('monthKey', '==', monthKey)
        .onSnapshot((snapshot) => {
          entry.snapshot = snapshot;
          // A pre-listener get must never replace this newer live snapshot.
          this.monthDayTotalReads?.delete(key);
          subscriber.next();
        }, (error) => subscriber.error(error));
      return () => {
        stop();
        if (streams.get(key) === entry) streams.delete(key);
      };
    }).pipe(shareReplay({ bufferSize: 1, refCount: true }));
    return entry.updates;
  }

  private monthDayTotalReads?: Map<string, { expires: number; pending: boolean; read: Promise<EmployeeTotalsSnapshot> }>;
  private trimMonthDayTotalReads(): void {
    const cache = this.monthDayTotalReads;
    if (!cache) return;
    while (cache.size > 16) {
      const oldest = [...cache].find(([, value]) => !value.pending);
      if (!oldest) break; // Never evict an in-flight read that another view can join.
      cache.delete(oldest[0]);
    }
  }

  /** Share a bounded, short-lived server read across rankings and charts.
   * Include the account in the key so changing sessions cannot reuse its data. */
  private readMonthDayTotals(monthKey: string): Promise<EmployeeTotalsSnapshot> {
    const cache = this.monthDayTotalReads ||= new Map();
    const key = `${this.auth?.currentUser?.uid || ''}|${monthKey}`;
    const live = this.liveMonthDayTotals?.get(key);
    if (live) return live.snapshot ? Promise.resolve(live.snapshot)
      : firstValueFrom(live.updates).then(() => live.snapshot!);
    const cached = cache.get(key);
    if (cached && (cached.pending || cached.expires > Date.now())) return cached.read;
    const entry = { expires: 0, pending: true, read: null! as Promise<EmployeeTotalsSnapshot> };
    entry.read = this.afs.firestore.collectionGroup('dayTotals').where('monthKey', '==', monthKey)
      .get({ source: 'server' }).then((snapshot) => {
        entry.pending = false;
        entry.expires = Date.now() + 60000;
        this.trimMonthDayTotalReads();
        return snapshot;
      }).catch((error) => {
        if (cache.get(key) === entry) cache.delete(key);
        throw error;
      });
    cache.set(key, entry);
    this.trimMonthDayTotalReads();
    return entry.read;
  }

  invalidateEmployeeMonthTotals(monthKey: string): void {
    this.monthDayTotalReads?.delete(`${this.auth?.currentUser?.uid || ''}|${monthKey}`);
  }

  async getEmployeeAmountRecordsForMonth(monthKey: string, ownerUids: readonly string[]): Promise<EmployeeAmountHistoryDay[]> {
    const owners = new Set(ownerUids.filter(Boolean));
    if (!owners.size || !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(monthKey)) return [];
    const snapshot = await this.readMonthDayTotals(monthKey);
    const rows = new Map<string, EmployeeAmountHistoryDay>();
    snapshot.forEach((doc) => {
      const parts = doc.ref.path.split('/');
      if (parts.length !== 6 || parts[0] !== 'users' || parts[2] !== 'employees' ||
          parts[4] !== 'dayTotals' || !owners.has(parts[1])) return;
      const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(parts[5]);
      if (!match) return;
      const [m, d, y] = match.slice(1).map(Number), date = new Date(Date.UTC(y, m - 1, d));
      if (date.getUTCFullYear() !== y || date.getUTCMonth() + 1 !== m || date.getUTCDate() !== d ||
          `${y}-${String(m).padStart(2, '0')}` !== monthKey) return;
      const data = doc.data(), dayKey = `${m}-${d}-${y}`;
      const row = { ownerUid: parts[1], employeeUid: parts[3], dayKey,
        expected: Number(data['expected'] ?? 0), total: Number(data['total'] ?? data['collected'] ?? data['paid'] ?? 0),
        expectedPresent: Object.prototype.hasOwnProperty.call(data, 'expected'),
        totalPresent: ['total', 'collected', 'paid'].some((field) => Object.prototype.hasOwnProperty.call(data, field)) };
      if (!Number.isFinite(row.total) || !Number.isFinite(row.expected) || row.expected < 0) {
        this.invalidateEmployeeMonthTotals(monthKey);
        throw new Error('Invalid employee amount history totals');
      }
      const key = `${row.ownerUid}|${row.employeeUid}|${dayKey}`;
      if (!rows.has(key) || parts[5] === dayKey) rows.set(key, row);
    });
    return [...rows.values()];
  }
  constructor(
    private afs: AngularFirestore,
    private storage: AngularFireStorage,
    private auth: AuthService,
    private time: TimeService,
    private compute: ComputationService,
    private router: Router
  ) {}

  private finiteNumberOrZero(value: unknown): number {
    return coerceToNumber(value) ?? 0;
  }

  private parseEmployeeDayKey(dayKey: string): number {
    const [month, day, year] = String(dayKey || '').split('-').map(Number);
    const timestamp = new Date(year, month - 1, day).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  private budgetedRequestAmount(client: Client): number {
    if (isLoanBudgetExempt(client)) {
      return 0;
    }

    const amount = coerceToNumber(client.requestAmount);
    if (amount === null || amount < 0) {
      throw new Error('Invalid pending loan request amount');
    }
    return amount;
  }

  private removeUndefinedFields<T extends Record<string, any>>(
    data: T
  ): Partial<T> {
    return Object.entries(data).reduce((clean, [key, value]) => {
      if (value !== undefined) {
        clean[key as keyof T] = value;
      }
      return clean;
    }, {} as Partial<T>);
  }

  private buildMoneyInHandsActivity(
    previousAmount: number,
    newAmount: number,
    source: string,
    action: string,
    relatedEntryKey?: string,
    note?: string
  ): { key: string; entry: MoneyInHandsActivity } {
    const changeAmount = newAmount - previousAmount;
    const baseKey = this.time.todaysDate();
    const key = `${baseKey}-${Math.floor(Math.random() * 100000)}`;
    const entry: MoneyInHandsActivity = {
      previousAmount: previousAmount.toString(),
      changeAmount: changeAmount.toString(),
      newAmount: newAmount.toString(),
      source,
      action,
      direction:
        changeAmount > 0
          ? 'increase'
          : changeAmount < 0
          ? 'decrease'
          : 'adjustment',
      createdBy: this.auth.currentUser?.firstName || 'Systeme',
      createdAt: new Date().toISOString(),
    };

    if (relatedEntryKey) {
      entry.relatedEntryKey = relatedEntryKey;
    }

    if (note) {
      entry.note = note;
    }

    return { key, entry };
  }

  private moneyInHandsActivityPatch(
    previousAmount: number,
    newAmount: number,
    source: string,
    action: string,
    relatedEntryKey?: string,
    note?: string
  ): Pick<Management, 'moneyInHandsActivities'> {
    const activity = this.buildMoneyInHandsActivity(
      previousAmount,
      newAmount,
      source,
      action,
      relatedEntryKey,
      note
    );

    return {
      moneyInHandsActivities: {
        [activity.key]: activity.entry,
      },
    };
  }

  private moneyInHandsActivityFieldPatch(
    previousAmount: number,
    newAmount: number,
    source: string,
    action: string,
    relatedEntryKey?: string,
    note?: string
  ): Record<string, MoneyInHandsActivity> {
    const activity = this.buildMoneyInHandsActivity(
      previousAmount,
      newAmount,
      source,
      action,
      relatedEntryKey,
      note
    );

    return {
      [`moneyInHandsActivities.${activity.key}`]: activity.entry,
    };
  }

  private async canonicalManagementInfoForWrite(): Promise<Management> {
    const cached = this.auth.managementInfo as Management | undefined;
    if (cached?.id === CANONICAL_MANAGEMENT_DOCUMENT_ID) {
      return cached;
    }

    const managementDocuments = await firstValueFrom(
      this.auth.getManagementInfo()
    );
    const management = managementDocuments.find(
      (document) => document?.id === CANONICAL_MANAGEMENT_DOCUMENT_ID
    );

    if (!management) {
      throw new Error(
        'The canonical management document is unavailable. No data was written.'
      );
    }

    this.auth.managementInfo = management;
    return management;
  }

  private canonicalManagementDocument(): AngularFirestoreDocument<Management> {
    return this.afs.doc<Management>(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
  }
  tomorrow = this.time.getTomorrowsDateMonthDayYear();
  todayFull = this.time.todaysDate();
  url: string = '';
  generalMaxNumberOfClients: number = 70;
  generalMaxNumberOfDaysToLend: Number = 20;
  allowedMimeTypes: string[] = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/webb',
    'image/heic',
    'application/pdf', // Correct MIME type for PDF files
  ];
  clientWithdrawFromSavings(client: Client, amount: string) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      savings: client.savings,
      savingsPayments: client.savingsPayments,
      requestAmount: '',
      requestStatus: '',
      requestType: '',
      requestDate: '',
    };

    this.updateUserInfoForClientSavingsWithdrawal(client, amount);
    return clientRef.set(data, { merge: true });
  }
  clientRequestSavingsWithdrawal(client: Client, amount: string) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      requestAmount: amount,
      requestStatus: 'pending',
      requestDate: client.requestDate,
      requestType: 'savings',
      dateOfRequest: client.dateOfRequest,
    };

    this.updateUserInfoForClientRequestSavingsWithdrawal(client, amount);
    return clientRef.set(data, { merge: true });
  }
  /**
   * Returns true if the employee should receive payment stats.
   * Rotation / transferred employees stay eligible for payment totals.
   */
  private isWorkingEmployee(employee: any): boolean {
    if (!employee) return false;
    const raw =
      employee.status ?? employee.workStatus ?? employee.employmentStatus ?? '';
    const val = String(raw).trim().toLowerCase();
    if (
      ['travaille', 'tavaille', 'en travail', 'working', 'work'].includes(val)
    ) {
      return true;
    }

    if (['transféré', 'transfere', 'transfered', 'transferred'].includes(val)) {
      return true;
    }

    return employee.isRotation === true;
  }

  clientPayment(
    client: Client,
    savings: string,
    date: string,
    payment: string
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      amountPaid: client.amountPaid,
      creditScore: client.creditScore,
      numberOfPaymentsMade: client.numberOfPaymentsMade,
      numberOfPaymentsMissed: client.numberOfPaymentsMissed,
      payments: client.payments,
      savings: client.savings,
      savingsPayments: client.savingsPayments,
      debtLeft: client.debtLeft,
    };
    this.updateUserInfoForClientPayment(client, savings, date, payment);
    return clientRef.set(data, { merge: true });
  }
  // data.service.ts
  async clientPaymentAndStats(
    client: Client,
    savings: string,
    dayKey: string, // e.g. "2025-09-09" (you can pass the same value as `date`)
    payment: string
  ) {
    const ownerUid = this.auth.currentUser.uid;
    const amount = Number(payment || 0);
    const savingsNum = Number(savings || 0);
    const assignedAgentUid: string | null =
      (client as any)?.employee?.uid || (client as any)?.agent || null;

    const db = this.afs.firestore;

    // Get all employee IDs before transaction (lightweight - just IDs)
    const employeesCollectionRef = this.afs.collection(
      `users/${ownerUid}/employees`
    );
    const allEmployeesSnapshot = await employeesCollectionRef.ref.get();
    const allEmployeeIds: string[] = allEmployeesSnapshot.docs.map(
      (doc) => doc.id
    );

    // Refs (these don't depend on agentUid, so we can create them upfront)
    const clientRef = this.afs.doc(
      `users/${ownerUid}/clients/${client.uid}`
    ).ref;
    const ownerDailyRef = this.afs.doc(
      `users/${ownerUid}/stats/dailyReimbursement`
    ).ref;

    // 1) Run the transaction (reads first, then writes — only numbers/strings)
    const txPromise = db.runTransaction(async (tx) => {
      // ===== DETERMINE THE CORRECT AGENT UID =====
      let finalAgentUid: string | null = assignedAgentUid;

      // If there's an assigned agent, check if they're working
      if (assignedAgentUid) {
        const assignedEmpRef = this.afs.doc(
          `users/${ownerUid}/employees/${assignedAgentUid}`
        ).ref;
        const assignedEmpSnap = await tx.get(assignedEmpRef);

        if (assignedEmpSnap.exists) {
          const assignedEmp = assignedEmpSnap.data();
          if (this.isWorkingEmployee(assignedEmp)) {
            // Assigned employee is working, use them
            finalAgentUid = assignedAgentUid;
          } else {
            // Assigned employee is NOT working, find another working employee
            let foundWorkingEmployee: string | null = null;

            // Read other employee documents one by one until we find a working one
            for (const empId of allEmployeeIds) {
              // Skip the assigned agent (we already know they're not working)
              if (empId === assignedAgentUid) continue;

              const empRef = this.afs.doc(
                `users/${ownerUid}/employees/${empId}`
              ).ref;
              const empSnap = await tx.get(empRef);

              if (empSnap.exists) {
                const empData = empSnap.data();
                if (this.isWorkingEmployee(empData)) {
                  foundWorkingEmployee = empId;
                  break; // Found first working employee that's not the assigned one
                }
              }
            }

            // Use the found working employee, or fall back to assigned agent if none found
            finalAgentUid = foundWorkingEmployee || assignedAgentUid;
          }
        }
      } else {
        // No assigned agent, find the first working employee
        for (const empId of allEmployeeIds) {
          const empRef = this.afs.doc(
            `users/${ownerUid}/employees/${empId}`
          ).ref;
          const empSnap = await tx.get(empRef);

          if (empSnap.exists) {
            const empData = empSnap.data();
            if (this.isWorkingEmployee(empData)) {
              finalAgentUid = empId;
              break; // Found first working employee
            }
          }
        }
        // If no working employee found, finalAgentUid remains null
      }

      // ===== READS =====
      const ownerSnap = await tx.get(ownerDailyRef);
      const prevOwnerVal = ownerSnap.exists ? ownerSnap.get(dayKey) : 0;
      const prevOwner =
        typeof prevOwnerVal === 'number'
          ? prevOwnerVal
          : Number(prevOwnerVal || 0);

      let prevTotal = 0;
      let prevCount = 0;
      let empDayTotalsRef = null;
      let empLedgerRef = null;

      // Create employee refs based on the determined finalAgentUid
      if (finalAgentUid) {
        empDayTotalsRef = this.afs.doc(
          `users/${ownerUid}/employees/${finalAgentUid}/dayTotals/${dayKey}`
        ).ref;
        empLedgerRef = this.afs
          .collection(`users/${ownerUid}/employees/${finalAgentUid}/payments`)
          .doc().ref;

        const daySnap = await tx.get(empDayTotalsRef);
        if (daySnap.exists) {
          const d: any = daySnap.data();
          prevTotal = Number(d?.total || 0);
          prevCount = Number(d?.count || 0);
        }
      }

      // Precompute primitive time fields (avoid Timestamp/serverTimestamp)
      const now = new Date();
      const startOfDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate()
      );
      const dayStartMs = startOfDay.getTime();
      const nowMs = Date.now();
      const monthKey = `${now.getFullYear()}-${String(
        now.getMonth() + 1
      ).padStart(2, '0')}`;

      // ===== WRITES =====
      tx.set(
        clientRef,
        {
          amountPaid: client.amountPaid,
          creditScore: client.creditScore,
          numberOfPaymentsMade: client.numberOfPaymentsMade,
          numberOfPaymentsMissed: client.numberOfPaymentsMissed,
          payments: client.payments,
          savings: client.savings,
          savingsPayments: client.savingsPayments,
          debtLeft: client.debtLeft,
        },
        { merge: true }
      );

      tx.set(ownerDailyRef, { [dayKey]: prevOwner + amount }, { merge: true });

      if (empDayTotalsRef && empLedgerRef) {
        tx.set(
          empDayTotalsRef,
          {
            total: prevTotal + amount,
            count: prevCount + 1,
            dayKey,
            dayStartMs,
            monthKey,
            updatedAtMs: nowMs,
          },
          { merge: true }
        );

        tx.set(empLedgerRef, {
          amount: amount,
          dayKey,
          clientUid: client.uid,
          trackingId: client.trackingId || null,
          createdAtMs: nowMs,
          savings: savingsNum || 0,
        });
      }
    });

    // 2) After the transaction succeeds, call your existing helper
    //    (we pass `dayKey` as the `date` argument).
    return txPromise.then(() => {
      const [month, , year] = dayKey.split('-').map(Number);
      this.invalidateEmployeeMonthTotals(`${year}-${String(month).padStart(2, '0')}`);
      return this.updateUserInfoForClientPayment(client, savings, dayKey, payment);
    });
  }

  clientDeposit(client: Client, savings: string, date: string) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      savings: client.savings,
      savingsPayments: client.savingsPayments,
    };
    this.updateUserInfoForClientDeposit(client, savings, date);
    return clientRef.set(data, { merge: true });
  }
  setClientField(field: string, value: any, clientId: string) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${clientId}`
    );
    const data = {
      [field]: value, // Dynamic key assignment
    };
    return userRef.set(data, { merge: true });
  }
  setClientFields(clientId: string, data: Partial<Client>) {
    const userRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${clientId}`
    );
    return userRef.set(data, { merge: true });
  }

  replaceClientGalleryPictures(
    clientId: string,
    galleryPictures: Client['galleryPictures']
  ) {
    const userRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${clientId}`
    );

    return userRef.update({ galleryPictures: galleryPictures ?? {} });
  }

  addClientGalleryPictureForUser(
    userId: string,
    clientId: string,
    picture: ClientGalleryPicture
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${userId}/clients/${clientId}`
    );
    return clientRef.update({
      [`galleryPictures.${picture.id}`]: picture,
    });
  }

  setCardField(field: string, value: any, cardId: string) {
    const cardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/cards/${cardId}`
    );
    const data = {
      [field]: value,
    };
    return cardRef.set(data, { merge: true });
  }

  updateCardWithOptionalCorrectionEvent(
    cardId: string,
    previousCard: Card,
    updatePayload: Partial<Card>,
    sendCorrectionSms: boolean
  ): Promise<void> {
    const ownerUid = this.auth.currentUser?.uid;
    if (!ownerUid) {
      return Promise.reject(
        new Error("Impossible d'identifier le propriétaire de la carte.")
      );
    }

    const cardRef = this.afs.doc<Card>(
      `users/${ownerUid}/cards/${cardId}`
    ).ref;
    const batch = this.afs.firestore.batch();
    batch.set(cardRef, updatePayload, { merge: true });

    if (sendCorrectionSms) {
      const nextCard: Card = { ...previousCard, ...updatePayload };
      const beforeTotal = Number(previousCard.amountPaid) || 0;
      const afterTotal = Number(nextCard.amountPaid) || 0;
      const eventRef = this.afs
        .collection(`users/${ownerUid}/cards/${cardId}/events`)
        .doc().ref;
      batch.set(
        eventRef,
        buildCardLifecycleEvent(nextCard, 'manual_correction', {
          amount: Math.abs(afterTotal - beforeTotal),
          cardTotalBefore: beforeTotal,
          cardTotalAfter: afterTotal,
          depositCount:
            nextCard.depositCount !== undefined
              ? Number(nextCard.depositCount) || 0
              : countPositiveCardDeposits(nextCard.payments),
          occurredDateKey: this.time.todaysDate(),
          createdByUid: ownerUid,
          source: 'client-portal-card-admin-edit',
        })
      );
    }

    return batch.commit();
  }

  replaceCardGalleryPictures(
    cardId: string,
    galleryPictures: Card['galleryPictures']
  ) {
    const cardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/cards/${cardId}`
    );

    return cardRef.update({ galleryPictures: galleryPictures ?? {} });
  }

  getTrophyGallery() {
    return this.afs
      .doc<{ galleryPictures?: { [key: string]: ClientGalleryPicture } }>(
        'gallery/trophy'
      )
      .valueChanges();
  }

  replaceTrophyGalleryPictures(
    galleryPictures: { [key: string]: ClientGalleryPicture }
  ) {
    const galleryRef = this.afs.doc('gallery/trophy');

    return galleryRef.set(
      {
        uid: 'trophy-gallery',
        firstName: 'Trophées',
        lastName: '',
        homeAddress: 'Photos et vidéos des certificats',
        galleryPictures: galleryPictures ?? {},
      },
      { merge: true }
    );
  }

  clientCardPayment(clientCard: Card) {
    const clientCardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}`
    );
    const data = {
      amountPaid: clientCard.amountPaid,
      numberOfPaymentsMade: clientCard.numberOfPaymentsMade,
      payments: clientCard.payments,
    };
    return clientCardRef.set(data, { merge: true });
  }

  clientCardReturnMoney(clientCard: Card) {
    const clientCardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}`
    );
    const data: any = {
      amountPaid: clientCard.amountPaid,
      withdrawal: clientCard.withdrawal,
      clientCardStatus: 'ended',
      requestAmount: '',
      requestStatus: '',
      requestType: '',
      requestDate: '',
      // Keep the completed cycle visible in Détails Dépôts. A new cycle will
      // replace this map with its first deposit when it is explicitly started.
      payments: clientCard.payments || {},
    };
    if (clientCard.totalWithdrawalSnapshot) {
      data.totalWithdrawalSnapshot = clientCard.totalWithdrawalSnapshot;
    }
    const eventRef = this.afs
      .collection(
        `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}/events`
      )
      .doc().ref;
    const snapshot = clientCard.totalWithdrawalSnapshot;
    const cardTotalBefore = Number(snapshot?.amountPaid) || 0;
    const returnedAmount = Number(snapshot?.returnedAmount) || 0;
    const event = buildCardLifecycleEvent(clientCard, 'total_withdrawal', {
      amount: returnedAmount,
      returnedAmount,
      cardTotalBefore,
      cardTotalAfter: 0,
      depositCount:
        clientCard.depositCount !== undefined
          ? Number(clientCard.depositCount) || 0
          : snapshot?.depositCount !== undefined
          ? Number(snapshot.depositCount) || 0
          : countPositiveCardDeposits(snapshot?.payments),
      occurredDateKey: this.time.todaysDate(),
      createdByUid: this.auth.currentUser.uid || '',
      source: 'return-client-card',
    });
    const batch = this.afs.firestore.batch();
    batch.set(clientCardRef.ref, data, { merge: true });
    batch.set(eventRef, event);
    return batch.commit();
  }

  async undoClientCardReturnMoney(clientCard: Card) {
    const ownerUid = this.auth.currentUser?.uid;
    const snapshot = clientCard.totalWithdrawalSnapshot;

    if (!ownerUid) {
      throw new Error("Impossible d'identifier le propriétaire de la carte.");
    }
    if (!clientCard.uid) {
      throw new Error('Carte introuvable.');
    }
    if (!snapshot) {
      throw new Error('Aucun état précédent à restaurer.');
    }

    const returnedAmount = Number(snapshot.returnedAmount ?? 0);
    if (!Number.isFinite(returnedAmount) || returnedAmount <= 0) {
      throw new Error('Montant du retrait total invalide.');
    }

    const returnDayKey =
      snapshot.returnDayKey ?? this.time.todaysDateMonthDayYear();
    const cardRef = this.afs.doc<Card>(`users/${ownerUid}/cards/${clientCard.uid}`)
      .ref;
    const userRef = this.afs.doc<User>(`users/${ownerUid}`).ref;
    const eventRef = this.afs
      .collection(`users/${ownerUid}/cards/${clientCard.uid}/events`)
      .doc().ref;

    let nextCardsMoney = '0';
    let nextDayReturns = '0';

    await this.afs.firestore.runTransaction(async (tx) => {
      const userSnap = await tx.get(userRef);
      const userData = (userSnap.data() || {}) as User;
      const currentCardsMoney = Number(userData.cardsMoney || 0);
      const currentDayReturns = Number(
        userData.dailyCardReturns?.[returnDayKey] || 0
      );
      const restoredDayReturns = Math.max(0, currentDayReturns - returnedAmount);

      nextCardsMoney = (currentCardsMoney + returnedAmount).toString();
      nextDayReturns = restoredDayReturns.toString();

      tx.set(
        cardRef,
        this.buildCardReturnUndoPayload(snapshot),
        { merge: true }
      );
      tx.set(
        userRef,
        {
          cardsMoney: nextCardsMoney,
          dailyCardReturns: {
            [returnDayKey]: nextDayReturns,
          },
        },
        { merge: true }
      );
      tx.set(
        eventRef,
        buildCardLifecycleEvent(
          {
            ...clientCard,
            amountPaid: snapshot.amountPaid ?? '0',
            clientCardStatus: snapshot.clientCardStatus ?? '',
          },
          'total_withdrawal_reversed',
          {
            amount: returnedAmount,
            cardTotalBefore: 0,
            cardTotalAfter: Number(snapshot.amountPaid) || 0,
            depositCount:
              snapshot.depositCount !== undefined
                ? Number(snapshot.depositCount) || 0
                : countPositiveCardDeposits(snapshot.payments),
            occurredDateKey: this.time.todaysDate(),
            createdByUid: ownerUid,
            source: 'undo-total-withdrawal',
          }
        )
      );
    });

    this.auth.currentUser = {
      ...(this.auth.currentUser || {}),
      cardsMoney: nextCardsMoney,
      dailyCardReturns: {
        ...(this.auth.currentUser?.dailyCardReturns || {}),
        [returnDayKey]: nextDayReturns,
      },
    };
  }

  private buildCardReturnUndoPayload(snapshot: CardTotalWithdrawalSnapshot): any {
    return {
      amountPaid: snapshot.amountPaid ?? '0',
      numberOfPaymentsMade: snapshot.numberOfPaymentsMade ?? '0',
      depositCount: snapshot.depositCount ?? '0',
      payments: snapshot.payments ?? {},
      withdrawal: snapshot.withdrawal ?? {},
      clientCardStatus: snapshot.clientCardStatus ?? '',
      requestAmount: snapshot.requestAmount ?? '',
      requestStatus: snapshot.requestStatus ?? '',
      requestType: snapshot.requestType ?? '',
      requestDate: snapshot.requestDate ?? '',
      dateOfRequest: snapshot.dateOfRequest ?? '',
      totalWithdrawalSnapshot: null,
    };
  }
  clientCardRequestReturnMoney(clientCard: Card) {
    const clientCardRef: AngularFirestoreDocument<Card> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}`
    );
    const data = {
      requestAmount: clientCard.requestAmount,
      requestStatus: 'pending',
      requestDate: clientCard.requestDate,
      requestType: 'card',
      dateOfRequest: clientCard.dateOfRequest,
    };
    const eventRef = this.afs
      .collection(
        `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}/events`
      )
      .doc().ref;
    // The request screen temporarily sets its local amountPaid to zero, while
    // Firestore intentionally keeps the card balance until the actual payout.
    // Reconstruct that live total so the request SMS remains accurate.
    const requestedAmount = Number(clientCard.requestAmount) || 0;
    const total =
      Number(clientCard.amountPaid) ||
      requestedAmount + (Number(clientCard.amountToPay) || 0);
    const event = buildCardLifecycleEvent(
      clientCard,
      'withdrawal_requested',
      {
        amount: requestedAmount,
        cardTotalBefore: total,
        cardTotalAfter: total,
        depositCount:
          clientCard.depositCount !== undefined
            ? Number(clientCard.depositCount) || 0
            : countPositiveCardDeposits(clientCard.payments),
        returnDate: this.time.formatDateForDRC(clientCard.requestDate),
        occurredDateKey: this.time.todaysDate(),
        createdByUid: this.auth.currentUser.uid || '',
        source: 'request-client-card',
      }
    );
    const batch = this.afs.firestore.batch();
    batch.set(clientCardRef.ref, data, { merge: true });
    batch.set(eventRef, event);
    return batch.commit();
  }

  updateClientInfo(client: Client) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );

    const data = {
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      previousPhoneNumbers: client.previousPhoneNumbers || [], // 👈 history
      businessAddress: client.businessAddress,
      homeAddress: client.homeAddress,
      profession: client.profession,
      paymentDay: client.paymentDay,
      agent: client.agent,
      ...(client.vitalStatus !== undefined && {
        vitalStatus: client.vitalStatus,
      }),
    };

    return clientRef.set(data, { merge: true });
  }

  updateClientInvestigationFields(
    clientId: string,
    payload: Partial<Client>
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${clientId}`
    );
    return clientRef.set(payload, { merge: true });
  }

  updateClientInvestigationFieldsForUser(
    userId: string,
    clientId: string,
    payload: Partial<Client>
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${userId}/clients/${clientId}`
    );
    return clientRef.set(payload, { merge: true });
  }

  updateEmployeeInfoForClientAgentAssignment(agent: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${agent.uid}`
    );

    const data = {
      clients: agent.clients,
    };

    return employeeRef.set(data, { merge: true });
  }
  updateEmployeeInfoBulk(agentClientMap: { [agentId: string]: string[] }) {
    const batch: any = this.afs.firestore.batch();

    Object.keys(agentClientMap).forEach((agentId) => {
      const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
        `users/${this.auth.currentUser.uid}/employees/${agentId}`
      );

      const data = {
        clients: agentClientMap[agentId],
      };

      // Use .set with { mergeFields: ['clients'] } to update only the clients array
      batch.set(employeeRef.ref, data, { mergeFields: ['clients'] });
    });

    // Commit the batch
    return batch.commit();
  }

  // data.service.ts
  /** One month query for ranking history, rather than one lookup per person/day.
   * A server snapshot is required: an offline query cache may be incomplete. */
  async getEmployeePaymentHistoryForMonth(
    monthKey: string, allowedOwnerUids: readonly string[]
  ): Promise<EmployeePaymentHistoryDay[]> {
    const owners = new Set(allowedOwnerUids.filter(Boolean));
    if (!owners.size || !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(monthKey)) return [];
    const snapshot = await this.readMonthDayTotals(monthKey);
    const rows = new Map<string, EmployeePaymentHistoryDay>();
    snapshot.forEach((doc) => {
      const parts = doc.ref.path.split('/');
      if (parts.length !== 6 || parts[0] !== 'users' || parts[2] !== 'employees' ||
          parts[4] !== 'dayTotals' || !owners.has(parts[1])) return;
      const data = doc.data() || {};
      const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(parts[5]);
      if (!match) return;
      const [month, day, year] = match.slice(1).map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month ||
          date.getUTCDate() !== day || `${year}-${String(month).padStart(2, '0')}` !== monthKey) return;
      const dayKey = `${month}-${day}-${year}`;
      const total = Number(data['total'] ?? data['collected'] ?? data['paid'] ?? 0);
      const count = Number(data['count'] ?? 0);
      if (!Number.isFinite(total) || !Number.isFinite(count) || count < 0) {
        this.invalidateEmployeeMonthTotals(monthKey);
        throw new Error('Invalid employee payment history totals');
      }
      const key = `${parts[1]}|${parts[3]}|${dayKey}`;
      // Match the daily loader's preference for an unpadded document ID.
      if (!rows.has(key) || parts[5] === dayKey) {
        rows.set(key, { ownerUid: parts[1], employeeUid: parts[3], dayKey, total, count });
      }
    });
    return [...rows.values()];
  }

  getEmployeeDayTotalsForDay(
    ownerUid: string,
    empUid: string,
    dayKey: string
  ): Promise<{ total: number; count: number }> {
    const basePath = `users/${ownerUid}/employees/${empUid}/dayTotals`;
    const tryGet = (key: string) =>
      this.afs
        .doc(`${basePath}/${key}`)
        .ref.get()
        .then((snap) => {
          if (!snap.exists) return null;
          const d: any = snap.data() || {};
          return { total: Number(d?.total || 0), count: Number(d?.count || 0) };
        });

    // first try exact key
    return tryGet(dayKey).then(async (res) => {
      if (res) return res;
      // fallback: remove leading zeros from M/D if your stored docs use "9-5-2025"
      const altKey = dayKey.replace(/\b0(\d)/g, '$1'); // "09-05-2025" -> "9-5-2025"
      if (altKey !== dayKey) {
        const alt = await tryGet(altKey);
        if (alt) return alt;
      }
      return { total: 0, count: 0 };
    });
  }

  /**
   * Loads every employee cash-payment total for one day in a single Firestore
   * request, then groups the results by location owner. Employee dayTotals are
   * written by real client payments (including confirmed Mobile Money), while
   * savings-to-payment transfers only update the location aggregate and are
   * therefore intentionally absent here.
   */
  async getEmployeeDayTotalsGroupedByTeam(
    dayKey: string,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeDayTeamTotal[]> {
    return this.getEmployeeTotalsGroupedByTeam(
      'dayKey',
      dayKey,
      allowedOwnerUids
    );
  }

  /** Loads several employee cash-payment days in one request, by team/day. */
  async getEmployeeDayTotalsGroupedByTeamForDays(
    dayKeys: readonly string[],
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeTeamDayTotal[]> {
    const allowedOwners = new Set(allowedOwnerUids.filter(Boolean));
    const uniqueDayKeys = Array.from(
      new Set(dayKeys.map((key) => String(key || '').trim()).filter(Boolean))
    ).slice(0, 10);
    if (!allowedOwners.size || !uniqueDayKeys.length) {
      return [];
    }

    const snapshot = await this.afs.firestore
      .collectionGroup('dayTotals')
      .where('dayKey', 'in', uniqueDayKeys)
      .get();
    const requestedDays = new Set(uniqueDayKeys);
    const totalsByDayAndOwner = new Map<
      string,
      { dayKey: string; ownerUid: string; total: number; count: number }
    >();

    snapshot.forEach((doc) => {
      const pathParts = doc.ref.path.split('/');
      const isEmployeeDayTotal =
        pathParts.length === 6 &&
        pathParts[0] === 'users' &&
        pathParts[2] === 'employees' &&
        pathParts[4] === 'dayTotals';
      const ownerUid = pathParts[1];
      if (!isEmployeeDayTotal || !allowedOwners.has(ownerUid)) return;

      const data: any = doc.data() || {};
      const dayKey = String(data.dayKey || pathParts[5] || '').trim();
      if (!requestedDays.has(dayKey)) return;

      const mapKey = `${dayKey}|${ownerUid}`;
      const current = totalsByDayAndOwner.get(mapKey) || {
        dayKey,
        ownerUid,
        total: 0,
        count: 0,
      };
      current.total += this.finiteNumberOrZero(
        data.total ?? data.collected ?? data.paid
      );
      current.count += this.finiteNumberOrZero(data.count);
      totalsByDayAndOwner.set(mapKey, current);
    });

    return Array.from(totalsByDayAndOwner.values()).sort(
      (a, b) =>
        this.parseEmployeeDayKey(a.dayKey) -
          this.parseEmployeeDayKey(b.dayKey) ||
        a.ownerUid.localeCompare(b.ownerUid)
    );
  }

  /**
   * On-demand details from the SAME ledger as the cash-flow totals. Query only
   * employees active on this day, then only their payments for this day. Do not
   * enumerate clients or hydrate their history projections: those include
   * savings transfers. Read related client documents only to obtain names.
   */
  async getEmployeeCashPaymentsForDay(
    dayKey: string,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeCashPayment[]> {
    const owners = new Set(allowedOwnerUids.filter(Boolean));
    const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(dayKey);
    if (!owners.size || !match) return [];
    const [month, day, year] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 1900 || date.getUTCFullYear() !== year ||
        date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return [];
    const selectedDay = `${month}-${day}-${year}`;
    const deadline = Date.now() + 30000;
    // An uncached financial list must be complete, not a potentially partial
    // offline SDK query cache. Reopening uses the component's validated cache.
    const totals = await this.afs.firestore.collectionGroup('dayTotals')
      .where('dayKey', '==', selectedDay).get({ source: 'server' });
    const employeePaths = new Set<string>();
    totals.forEach((doc) => {
      const parts = doc.ref.path.split('/');
      if (parts.length !== 6 || parts[0] !== 'users' || parts[2] !== 'employees' ||
          parts[4] !== 'dayTotals' || !owners.has(parts[1]) ||
          (doc.data()?.['dayKey'] || parts[5]) !== selectedDay) return;
      employeePaths.add(parts.slice(0, 4).join('/'));
    });
    const rows = new Map<string, EmployeeCashPayment>();
    const clientPaths = new Map<string, string>();
    // Bound simultaneous requests on weak connections, without serializing
    // every employee/client. One-shot reads; no new realtime listeners.
    const parallel = async <T>(items: T[], load: (item: T) => Promise<void>) => {
      let next = 0;
      let failed = false;
      await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
        while (!failed && next < items.length) {
          try {
            // SDK get() cannot cancel an in-flight read, but do not launch
            // queued reads after the UI's timeout on a stalled connection.
            if (Date.now() >= deadline) throw new Error('Employee payment details timed out');
            await load(items[next++]);
          }
          catch (error) { failed = true; throw error; }
        }
      }));
    };
    await parallel([...employeePaths], async (employeePath) => {
      const payments = await this.afs.firestore.collection(`${employeePath}/payments`)
        .where('dayKey', '==', selectedDay).get({ source: 'server' });
      payments.forEach((doc) => {
        const data = doc.data() || {};
        if (data['dayKey'] !== selectedDay ||
            doc.ref.path.slice(0, doc.ref.path.lastIndexOf('/')) !== `${employeePath}/payments`) return;
        const amount = typeof data['amount'] === 'number' ||
          (typeof data['amount'] === 'string' && data['amount'].trim() !== '')
          ? Number(data['amount']) : NaN;
        if (!Number.isFinite(amount)) throw new Error('Invalid employee payment amount');
        if (amount === 0) return; // A savings-only deposit is not a repayment.
        const ownerUid = employeePath.split('/')[1];
        const clientUid = typeof data['clientUid'] === 'string' ? data['clientUid'] : '';
        const clientPath = clientUid && !clientUid.includes('/')
          ? `users/${ownerUid}/clients/${clientUid}` : '';
        if (clientPath) clientPaths.set(doc.ref.path, clientPath);
        rows.set(doc.ref.path, {
          id: doc.ref.path, ownerUid, clientUid,
          fullName: `Client ${data['trackingId'] || clientUid || 'non identifié'}`,
          dayKey: selectedDay, amount,
          createdAtMs: Number.isFinite(Number(data['createdAtMs'])) ? Number(data['createdAtMs']) : 0,
          source: typeof data['source'] === 'string' ? data['source'] : 'manual',
        });
        // amount is the repayment ONLY. Do not add or subtract data.savings:
        // mixed repayment + savings deposits already store them separately.
      });
    });
    const names = new Map<string, string>();
    await parallel([...new Set(clientPaths.values())], async (path) => {
      const client = (await this.afs.firestore.doc(path).get({ source: 'server' })).data() as Client | undefined;
      if (!client) return; // Retain a payment even after transfer/deletion.
      const name = [client.firstName, client.lastName, client.middleName]
        .filter(Boolean).join(' ').trim() || client.name;
      if (name) names.set(path, name);
    });
    rows.forEach((row, id) => {
      const name = names.get(clientPaths.get(id) || '');
      if (name) row.fullName = name;
    });
    return [...rows.values()];
  }

  /**
   * Loads one month of employee cash-payment totals with one collection-group
   * query. See getEmployeeDayTotalsGroupedByTeam for why this source excludes
   * savings-to-payment transfers.
   */
  async getEmployeeMonthTotalsGroupedByTeam(
    monthKey: string,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeDayTeamTotal[]> {
    return this.getEmployeeTotalsGroupedByTeam(
      'monthKey',
      monthKey,
      allowedOwnerUids
    );
  }

  /**
   * Loads several employee cash-payment months with one collection-group
   * request, then groups each month by location owner.
   */
  async getEmployeeMonthTotalsGroupedByTeamForMonths(
    monthKeys: readonly string[],
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeMonthTeamTotal[]> {
    const allowedOwners = new Set(allowedOwnerUids.filter(Boolean));
    const uniqueMonthKeys = Array.from(
      new Set(monthKeys.map((key) => String(key || '').trim()).filter(Boolean))
    ).slice(0, 10);
    if (!allowedOwners.size || !uniqueMonthKeys.length) {
      return [];
    }

    const snapshot = await this.afs.firestore
      .collectionGroup('dayTotals')
      .where('monthKey', 'in', uniqueMonthKeys)
      .get();
    const requestedMonths = new Set(uniqueMonthKeys);
    const totalsByMonthAndOwner = new Map<
      string,
      { monthKey: string; ownerUid: string; total: number; count: number }
    >();

    snapshot.forEach((doc) => {
      const pathParts = doc.ref.path.split('/');
      const isEmployeeDayTotal =
        pathParts.length === 6 &&
        pathParts[0] === 'users' &&
        pathParts[2] === 'employees' &&
        pathParts[4] === 'dayTotals';
      const ownerUid = pathParts[1];
      if (!isEmployeeDayTotal || !allowedOwners.has(ownerUid)) return;

      const data: any = doc.data() || {};
      const monthKey = String(data.monthKey || '').trim();
      if (!requestedMonths.has(monthKey)) return;

      const mapKey = `${monthKey}|${ownerUid}`;
      const current = totalsByMonthAndOwner.get(mapKey) || {
        monthKey,
        ownerUid,
        total: 0,
        count: 0,
      };
      current.total += this.finiteNumberOrZero(
        data.total ?? data.collected ?? data.paid
      );
      current.count += this.finiteNumberOrZero(data.count);
      totalsByMonthAndOwner.set(mapKey, current);
    });

    return Array.from(totalsByMonthAndOwner.values()).sort(
      (a, b) =>
        a.monthKey.localeCompare(b.monthKey) ||
        a.ownerUid.localeCompare(b.ownerUid)
    );
  }

  /**
   * Loads a Monday-to-Sunday range of employee cash-payment totals with one
   * collection-group query. This is the weekly equivalent of the monthly cash
   * flow source and excludes savings-to-payment transfers by construction.
   */
  async getEmployeeWeekTotalsGroupedByTeam(
    startDayMs: number,
    endDayMs: number,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeDayTeamTotal[]> {
    const allowedOwners = new Set(allowedOwnerUids.filter(Boolean));
    if (
      !Number.isFinite(startDayMs) ||
      !Number.isFinite(endDayMs) ||
      startDayMs > endDayMs ||
      !allowedOwners.size
    ) {
      return [];
    }

    const snapshot = await this.afs.firestore
      .collectionGroup('dayTotals')
      .where('dayStartMs', '>=', startDayMs)
      .where('dayStartMs', '<=', endDayMs)
      .get();

    return this.groupEmployeeTotalsByOwner(snapshot, allowedOwners);
  }

  /**
   * Loads the employee cash-payment totals for an arbitrary history range in
   * one request. Results are grouped by day so callers can build weekly chart
   * buckets without issuing one request per week or per team.
   */
  async getEmployeeCashPaymentDayTotals(
    startDayMs: number,
    endDayMs: number,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeCashPaymentDayTotal[]> {
    const allowedOwners = new Set(allowedOwnerUids.filter(Boolean));
    if (
      !Number.isFinite(startDayMs) ||
      !Number.isFinite(endDayMs) ||
      startDayMs > endDayMs ||
      !allowedOwners.size
    ) {
      return [];
    }

    const snapshot = await this.afs.firestore
      .collectionGroup('dayTotals')
      .where('dayStartMs', '>=', startDayMs)
      .where('dayStartMs', '<=', endDayMs)
      .get();
    const totalsByDay = new Map<string, { total: number; count: number }>();

    snapshot.forEach((doc) => {
      const pathParts = doc.ref.path.split('/');
      const isEmployeeDayTotal =
        pathParts.length === 6 &&
        pathParts[0] === 'users' &&
        pathParts[2] === 'employees' &&
        pathParts[4] === 'dayTotals';
      if (!isEmployeeDayTotal || !allowedOwners.has(pathParts[1])) return;

      const data: any = doc.data() || {};
      const dayKey = String(data.dayKey || pathParts[5] || '').trim();
      if (!dayKey) return;

      const current = totalsByDay.get(dayKey) || { total: 0, count: 0 };
      current.total += this.finiteNumberOrZero(
        data.total ?? data.collected ?? data.paid
      );
      current.count += this.finiteNumberOrZero(data.count);
      totalsByDay.set(dayKey, current);
    });

    return Array.from(totalsByDay, ([dayKey, totals]) => ({
      dayKey,
      ...totals,
    })).sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  }

  private async getEmployeeTotalsGroupedByTeam(
    field: 'dayKey' | 'monthKey',
    value: string,
    allowedOwnerUids: readonly string[]
  ): Promise<EmployeeDayTeamTotal[]> {
    const allowedOwners = new Set(allowedOwnerUids.filter(Boolean));
    if (!value || !allowedOwners.size) return [];

    const snapshot = await this.afs.firestore
      .collectionGroup('dayTotals')
      .where(field, '==', value)
      .get();
    return this.groupEmployeeTotalsByOwner(snapshot, allowedOwners);
  }

  private groupEmployeeTotalsByOwner(
    snapshot: { forEach: (callback: (doc: any) => void) => void },
    allowedOwners: ReadonlySet<string>
  ): EmployeeDayTeamTotal[] {
    const totalsByOwner = new Map<
      string,
      { total: number; count: number }
    >();

    snapshot.forEach((doc) => {
      const pathParts = doc.ref.path.split('/');
      const isEmployeeDayTotal =
        pathParts.length === 6 &&
        pathParts[0] === 'users' &&
        pathParts[2] === 'employees' &&
        pathParts[4] === 'dayTotals';
      if (!isEmployeeDayTotal) return;

      const ownerUid = pathParts[1];
      if (!allowedOwners.has(ownerUid)) return;

      const data: any = doc.data() || {};
      const total = this.finiteNumberOrZero(
        data.total ?? data.collected ?? data.paid
      );
      const count = this.finiteNumberOrZero(data.count);
      const current = totalsByOwner.get(ownerUid) || { total: 0, count: 0 };
      current.total += total;
      current.count += count;
      totalsByOwner.set(ownerUid, current);
    });

    return Array.from(totalsByOwner.entries()).map(
      ([ownerUid, totals]) => ({ ownerUid, ...totals })
    );
  }

  // Utility to chunk large arrays for batch writes
  private chunk<T>(arr: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  }

  private pickClientIds(
    sourceIds: string[],
    count?: number,
    randomize: boolean = true
  ): string[] {
    const unique = Array.from(new Set(sourceIds));
    if (!count || count >= unique.length) {
      return unique;
    }

    if (!randomize) {
      return unique.slice(0, count);
    }

    const shuffled = [...unique];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return shuffled.slice(0, count);
  }

  async assignUnassignedClients(
    targetId: string,
    clientIds: string[],
    scope: 'current' | 'all'
  ): Promise<number> {
    const owner = this.auth.currentUser?.uid;
    const ids = [...new Set(clientIds)];
    if (!this.auth.isAdmin || !owner || !targetId || targetId.includes('/') ||
        ids.some(id => !id || id.includes('/'))) {
      throw new Error('Affectation non autorisée.');
    }
    if (!ids.length) return 0;

    const target = this.afs.doc<Employee>(`users/${owner}/employees/${targetId}`).ref;
    const refs = ids.map(id => this.afs.doc<Client>(`users/${owner}/clients/${id}`).ref);
    // Read both sides on every retry. A concurrent assignment must win over
    // a stale selection, and the employee list and agent must commit together.
    return this.afs.firestore.runTransaction(async tx => {
      const employee = (await tx.get(target)).data();
      if (!employee) throw new Error('Employé introuvable.');
      const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
      const eligible = snapshots.filter(snapshot =>
        canAssignUnassignedClient(snapshot.data(), scope)
      );
      if (!eligible.length) return 0;
      const clients = new Set(employee.clients ?? employee.currentClients ?? []);
      for (const snapshot of eligible) {
        clients.add(snapshot.id);
        tx.update(snapshot.ref, { agent: targetId });
      }
      tx.update(target, { clients: [...clients] });
      return eligible.length;
    });
  }

  /**
   * Transfer clients from employee A -> employee B.
   * - Removes the selected clients from A
   * - Adds them (deduped) to B
   * - Updates each client { agent: B }
   * Returns the count of selected clients.
   */
  async transferCurrentClients(
    sourceEmployeeId: string,
    targetEmployeeId: string,
    opts?: { count?: number; randomize?: boolean; clientIds?: string[] }
  ): Promise<number> {
    const tenantUid = this.auth.currentUser.uid;

    const srcRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${sourceEmployeeId}`
    ).ref;
    const dstRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${targetEmployeeId}`
    ).ref;

    const [srcSnap, dstSnap] = await Promise.all([srcRef.get(), dstRef.get()]);
    const srcExists = srcSnap.exists;
    if (!dstSnap.exists) throw new Error('Target employee not found');

    const srcData = srcExists ? srcSnap.data() || {} : {};
    const dstData = dstSnap.data() || {};

    // Prefer stored 'clients'; fall back to 'currentClients' if necessary
    const rawSrc: string[] = srcExists
      ? ((srcData.clients ?? srcData.currentClients ?? []) as string[])
      : await this.getClientIdsForAgent(tenantUid, sourceEmployeeId);
    const rawDst: string[] = (dstData.clients ??
      dstData.currentClients ??
      []) as string[];

    // De-duplicate both sides first
    const srcUnique = Array.from(new Set(opts?.clientIds ?? rawSrc));
    if (!srcUnique.length) {
      return 0;
    }

    const selectedIds = this.pickClientIds(
      srcUnique,
      opts?.count,
      opts?.randomize ?? true
    );
    const selectedSet = new Set(selectedIds);
    const dstSet = new Set(rawDst);

    // What will actually be ADDED to B (not already there)
    const toAdd = selectedIds.filter((id) => !dstSet.has(id));

    // New target array = union (still deduped)
    const newDst = Array.from(new Set([...rawDst, ...selectedIds]));
    const remainingSrc = rawSrc.filter((id) => !selectedSet.has(id));

    // 1) Update A (clear) and B (union) atomically
    await this.afs.firestore.runTransaction(async (tx) => {
      if (srcExists) {
        tx.update(srcRef, { clients: remainingSrc });
      }
      tx.update(dstRef, { clients: newDst });
    });

    // 2) Reassign each client’s agent to B (use ALL unique from A)
    const toReassign = selectedIds;
    const chunk = <T>(arr: T[], size: number) =>
      arr.reduce<T[][]>(
        (acc, _, i) => (i % size ? acc : [...acc, arr.slice(i, i + size)]),
        []
      );

    for (const ids of chunk(toReassign, 450)) {
      const batch = this.afs.firestore.batch();
      ids.forEach((clientId) => {
        const cRef = this.afs.doc(`users/${tenantUid}/clients/${clientId}`).ref;
        batch.update(cRef, { agent: targetEmployeeId });
      });
      await batch.commit();
    }

    // Return the number of clients we attempted to move (selected)
    return selectedIds.length;
  }

  private async getClientIdsForAgent(
    tenantUid: string,
    agentId: string
  ): Promise<string[]> {
    if (!agentId) {
      return [];
    }
    const snapshot = await this.afs.firestore
      .collection(`users/${tenantUid}/clients`)
      .where('agent', '==', agentId)
      .get();
    return snapshot.docs.map((doc) => doc.id);
  }

  /**
   * Swap the entire client lists between two employees.
   * - Employee A receives B's clients and vice-versa
   * - Each client's `agent` field is updated to the new owner
   * - Clients that both employees already shared keep their current agent assignment
   * Returns the number of clients reassigned to each employee.
   */
  async swapClientsBetweenEmployees(
    firstEmployeeId: string,
    secondEmployeeId: string,
    opts?: { firstClientIds?: string[]; secondClientIds?: string[] }
  ): Promise<{ toFirst: number; toSecond: number }> {
    if (firstEmployeeId === secondEmployeeId) {
      throw new Error('Les deux employés doivent être différents.');
    }

    const tenantUid = this.auth.currentUser.uid;

    const firstRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${firstEmployeeId}`
    ).ref;
    const secondRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${secondEmployeeId}`
    ).ref;

    const [firstSnap, secondSnap] = await Promise.all([
      firstRef.get(),
      secondRef.get(),
    ]);
    if (!firstSnap.exists) {
      throw new Error('Premier employé introuvable');
    }
    if (!secondSnap.exists) {
      throw new Error('Deuxième employé introuvable');
    }

    const firstData = firstSnap.data() || {};
    const secondData = secondSnap.data() || {};

    const rawFirst: string[] = (firstData.clients ??
      firstData.currentClients ??
      []) as string[];
    const rawSecond: string[] = (secondData.clients ??
      secondData.currentClients ??
      []) as string[];

    const firstUnique = Array.from(new Set(opts?.firstClientIds ?? rawFirst));
    const secondUnique = Array.from(new Set(opts?.secondClientIds ?? rawSecond));

    if (!firstUnique.length && !secondUnique.length) {
      return { toFirst: 0, toSecond: 0 };
    }

    const secondSet = new Set(secondUnique);
    const shared = new Set(firstUnique.filter((id) => secondSet.has(id)));

    const selectedFirstSet = new Set(firstUnique);
    const selectedSecondSet = new Set(secondUnique);
    const remainingFirst = rawFirst.filter((id) => !selectedFirstSet.has(id));
    const remainingSecond = rawSecond.filter((id) => !selectedSecondSet.has(id));
    const newFirst = Array.from(new Set([...remainingFirst, ...secondUnique]));
    const newSecond = Array.from(new Set([...remainingSecond, ...firstUnique]));

    // Swap only the selected arrays; preserve unselected clients on each employee.
    await this.afs.firestore.runTransaction(async (tx) => {
      tx.update(firstRef, { clients: newFirst });
      tx.update(secondRef, { clients: newSecond });
    });

    const assignToFirst = secondUnique.filter((id) => !shared.has(id));
    const assignToSecond = firstUnique.filter((id) => !shared.has(id));

    for (const ids of this.chunk(assignToFirst, 450)) {
      const batch = this.afs.firestore.batch();
      ids.forEach((clientId) => {
        const cRef = this.afs.doc(`users/${tenantUid}/clients/${clientId}`).ref;
        batch.update(cRef, { agent: firstEmployeeId });
      });
      await batch.commit();
    }

    for (const ids of this.chunk(assignToSecond, 450)) {
      const batch = this.afs.firestore.batch();
      ids.forEach((clientId) => {
        const cRef = this.afs.doc(`users/${tenantUid}/clients/${clientId}`).ref;
        batch.update(cRef, { agent: secondEmployeeId });
      });
      await batch.commit();
    }

    return {
      toFirst: assignToFirst.length,
      toSecond: assignToSecond.length,
    };
  }

  /**
   * Copy clients from employee A -> employee B.
   * - Adds selected clients to B (deduped); A keeps them.
   * - Does NOT touch the client.agent (original owner keeps it).
   * Returns the number of clients newly added to B.
   */
  async copyClientsToEmployee(
    sourceEmployeeId: string,
    targetEmployeeId: string,
    opts?: { count?: number; randomize?: boolean; clientIds?: string[] }
  ): Promise<number> {
    const tenantUid = this.auth.currentUser.uid;

    const srcRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${sourceEmployeeId}`
    ).ref;
    const dstRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${targetEmployeeId}`
    ).ref;

    const [srcSnap, dstSnap] = await Promise.all([srcRef.get(), dstRef.get()]);
    if (!srcSnap.exists) throw new Error('Source employee not found');
    if (!dstSnap.exists) throw new Error('Target employee not found');

    const srcData = srcSnap.data() || {};
    const dstData = dstSnap.data() || {};

    const rawSrc: string[] = (srcData.clients ??
      srcData.currentClients ??
      []) as string[];
    const rawDst: string[] = (dstData.clients ??
      dstData.currentClients ??
      []) as string[];

    const srcUnique = Array.from(new Set(opts?.clientIds ?? rawSrc));
    const selectedIds = this.pickClientIds(
      srcUnique,
      opts?.count,
      opts?.randomize ?? true
    );

    const dstSet = new Set(rawDst);
    const toAdd = selectedIds.filter((id) => !dstSet.has(id));
    if (!toAdd.length) {
      return 0;
    }

    const newDst = Array.from(new Set([...rawDst, ...selectedIds]));
    await dstRef.update({ clients: newDst });

    return toAdd.length;
  }

  /**
   * Remove duplicate client IDs that exist on both employees.
   * removeFrom: 'source' removes from employee A, 'target' removes from B.
   * Returns the number of duplicates removed.
   */
  async removeDuplicateClientsBetweenEmployees(
    sourceEmployeeId: string,
    targetEmployeeId: string,
    removeFrom: 'source' | 'target',
    opts?: { duplicateIds?: string[] }
  ): Promise<number> {
    const tenantUid = this.auth.currentUser.uid;

    const srcRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${sourceEmployeeId}`
    ).ref;
    const dstRef = this.afs.doc<any>(
      `users/${tenantUid}/employees/${targetEmployeeId}`
    ).ref;

    const [srcSnap, dstSnap] = await Promise.all([srcRef.get(), dstRef.get()]);
    if (!srcSnap.exists) throw new Error('Source employee not found');
    if (!dstSnap.exists) throw new Error('Target employee not found');

    const srcData = srcSnap.data() || {};
    const dstData = dstSnap.data() || {};

    const rawSrc: string[] = (srcData.clients ??
      srcData.currentClients ??
      []) as string[];
    const rawDst: string[] = (dstData.clients ??
      dstData.currentClients ??
      []) as string[];

    const srcSet = new Set(rawSrc);
    const dstSet = new Set(rawDst);
    const duplicates = opts?.duplicateIds?.length
      ? Array.from(new Set(opts.duplicateIds)).filter(
          (id) => srcSet.has(id) && dstSet.has(id)
        )
      : [...srcSet].filter((id) => dstSet.has(id));

    if (!duplicates.length) {
      return 0;
    }

    const dupSet = new Set(duplicates);
    if (removeFrom === 'source') {
      const updated = rawSrc.filter((id) => !dupSet.has(id));
      await srcRef.update({ clients: updated });
    } else {
      const updated = rawDst.filter((id) => !dupSet.has(id));
      await dstRef.update({ clients: updated });
    }

    return duplicates.length;
  }

  updateEmployeeInfo(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const data: any = {
      firstName: employee.firstName,
      lastName: employee.lastName,
      middleName: employee.middleName,
      phoneNumber: employee.phoneNumber,
      dateJoined: employee.dateJoined,
      sex: employee.sex,
      dateOfBirth: employee.dateOfBirth,
      status: employee.status,
      role: employee.role,
      vacationAcceptedNumberOfDays: employee.vacationAcceptedNumberOfDays,
      vacationTotalDays: employee.vacationTotalDays,
      arrivalHour: employee.arrivalHour,
      arrivalMinute: employee.arrivalMinute,
      originLocation: employee.originLocation || '',
    };

    // Handle trophy arrays - filter out empty trophies and include only valid ones
    if (employee.bestTeamTrophies && Array.isArray(employee.bestTeamTrophies)) {
      data.bestTeamTrophies = employee.bestTeamTrophies.filter(
        (trophy) =>
          trophy.month &&
          trophy.month.trim() !== '' &&
          trophy.year &&
          trophy.year.toString().trim() !== ''
      );
    } else {
      data.bestTeamTrophies = [];
    }

    if (
      employee.bestEmployeeTrophies &&
      Array.isArray(employee.bestEmployeeTrophies)
    ) {
      data.bestEmployeeTrophies = employee.bestEmployeeTrophies.filter(
        (trophy) =>
          trophy.month &&
          trophy.month.trim() !== '' &&
          trophy.year &&
          trophy.year.toString().trim() !== ''
      );
    } else {
      data.bestEmployeeTrophies = [];
    }

    return employeeRef.set(data, { merge: true });
  }
  updateAuditInfo(audit: Audit) {
    const auditRef: AngularFirestoreDocument<Audit> = this.afs.doc(
      `audit/${audit.id}`
    );

    const data = {
      name: audit.name,
      phoneNumber: audit.phoneNumber,
    };

    return auditRef.set(data, { merge: true });
  }
  createAudit(audit: Partial<Audit>) {
    const docRef = this.afs.collection('audit').doc();

    const newAudit: Audit = {
      id: docRef.ref.id,
      name: audit.name || '',
      phoneNumber: audit.phoneNumber || '',
      profilePicture: audit.profilePicture || '',
      pendingClients: audit.pendingClients || [],
    };

    return docRef.set(newAudit, { merge: true });
  }
  deleteAudit(auditId: string) {
    return this.afs.collection('audit').doc(auditId).delete();
  }
  updateEmployeeBonusInfo(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const data = {
      bonusAmount: employee.bonusAmount,
      bonusSignNote: employee.bonusSignNote,
      bonusPercentage: employee.bonusPercentage,
      bestTeamBonusAmount: employee.bestTeamBonusAmount,
      bestEmployeeBonusAmount: employee.bestEmployeeBonusAmount,
      bestManagerBonusAmount: employee.bestManagerBonusAmount,
      totalBonusThisMonth: employee.totalBonusThisMonth,
    };

    return employeeRef.set(data, { merge: true });
  }
  removePendingClientFromAudit(
    auditId: string,
    clientIdToRemove: string
  ): Promise<void> {
    if (!auditId || !clientIdToRemove) {
      return Promise.reject(new Error('Audit and client IDs are required.'));
    }

    const auditRef = this.afs.doc<Audit>(`audit/${auditId}`).ref;

    return this.afs.firestore.runTransaction(async (transaction) => {
      // Always filter the latest server value. Firestore retries this callback
      // if another assignment changes the audit document concurrently.
      const snapshot = await transaction.get(auditRef);
      if (!snapshot.exists) return;

      const latestAudit = snapshot.data() as Audit | undefined;
      const pendingClients = Array.isArray(latestAudit?.pendingClients)
        ? latestAudit!.pendingClients!
        : [];
      const updatedPendingClients = pendingClients.filter(
        (client) => client?.clientId !== clientIdToRemove
      );

      if (updatedPendingClients.length === pendingClients.length) return;

      transaction.update(auditRef, {
        pendingClients: updatedPendingClients,
      });
    });
  }
  updateEmployeePaymentInfo(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const data = {
      paymentAmount: employee.paymentAmount,
      paymentSignNote: employee.paymentSignNote,
      paymentAbsent: employee.paymentAbsent,
      paymentNothing: employee.paymentNothing,
      paymentIncreaseYears: employee.paymentIncreaseYears,
      paymentLate: employee.paymentLate,
      paymentBankFee: employee.paymentBankFee,
      paymentManualWithdrawal: employee.paymentManualWithdrawal,
      paymentManualWithdrawalReason: employee.paymentManualWithdrawalReason,
      paymentManualAddition: employee.paymentManualAddition,
      paymentManualAdditionReason: employee.paymentManualAdditionReason,
      paymentConfiguredMonthKey: employee.paymentConfiguredMonthKey,
      paymentObjectiveWeekDeductionTotal:
        employee.paymentObjectiveWeekDeductionTotal,
      paymentObjectiveWeekDeductions: employee.paymentObjectiveWeekDeductions,
      paymentObjectiveWeekBonusTotal: employee.paymentObjectiveWeekBonusTotal,
      paymentObjectiveWeekBonuses: employee.paymentObjectiveWeekBonuses,
      paymentObjectiveWeekBonusesManuallyAdjusted:
        employee.paymentObjectiveWeekBonusesManuallyAdjusted,
      totalPayments: employee.totalPayments,
    };

    return this.savePayrollConfiguration(employeeRef, data, true).then((saved) => {
      Object.assign(employee, saved);
    });
  }

  private async savePayrollConfiguration(
    employeeRef: AngularFirestoreDocument<Employee>, fields: Partial<Employee>, requireSigningLocation = false
  ): Promise<Partial<Employee>> {
    return this.afs.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(employeeRef.ref);
      if (!snapshot.exists) throw new Error('Employé introuvable.');
      const current = snapshot.data() as Employee;
      if (requireSigningLocation) this.assertPayrollSigningEnabled(current);
      const write = payrollConfigurationWrite(current, fields);
      transaction.set(employeeRef.ref, write, { merge: true });
      return employeeWithPayrollLedger({ ...current, ...write });
    });
  }

  private assertPayrollSigningEnabled(employee: Employee): void {
    if (employee.payrollSigningDisabled === true) {
      throw new Error(`Les paiements sont à signer à ${employee.payrollSigningLocation?.locationLabel || 'la localisation de paiement sélectionnée'}.`);
    }
  }

  private writePayrollAtSigningLocation(
    employeeRef: AngularFirestoreDocument<Employee>, fields: Partial<Employee>
  ): Promise<void> {
    return this.afs.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(employeeRef.ref);
      if (!snapshot.exists) throw new Error('Employé introuvable.');
      this.assertPayrollSigningEnabled(snapshot.data() as Employee);
      transaction.set(employeeRef.ref, payrollLedgerWrite(snapshot.data() as Employee, fields), { merge: true });
    });
  }

  private writeEmployeeLedgerFields(
    employeeRef: AngularFirestoreDocument<Employee>, fields: Partial<Employee>
  ): Promise<void> {
    return this.afs.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(employeeRef.ref);
      if (!snapshot.exists) throw new Error('Employé introuvable.');
      transaction.update(employeeRef.ref, payrollLedgerWrite(snapshot.data() as Employee, fields, true));
    });
  }

  /** Switch the authoritative payee, preserving the complete outgoing payroll.
   * Read fresh documents inside one transaction so a failed/concurrent switch
   * cannot leave both sites enabled or discard a signature recorded meanwhile.
   */
  async switchRotationPayrollLocation(
    rotation: Employee, records: readonly Employee[], useCurrentLocation: boolean
  ): Promise<Array<{ ownerUid: string; employeeUid: string; fields: Partial<Employee> }>> {
    if (!this.auth.isAdmninistrator) throw new Error('Action réservée à l’administrateur.');
    const owner = (employee: Employee) => employee.tempUser?.uid || this.auth.currentUser?.uid || '';
    const key = (employee: Employee) => `${owner(employee)}|${employee.uid}`;
    const validId = (id?: string) => !!id && !id.includes('/');
    const unique = [...new Map(records.map((employee) => [key(employee), employee])).values()];
    if (!rotation.isRotation || !validId(rotation.uid) || !validId(owner(rotation)) ||
        unique.some((employee) => !validId(employee.uid) || !validId(owner(employee)))) {
      throw new Error('Rotation ou localisation invalide.');
    }
    const backupId = this.afs.createId();
    return this.afs.firestore.runTransaction(async (transaction) => {
      const refs = unique.map((employee) => this.afs.doc<Employee>(
        `users/${owner(employee)}/employees/${employee.uid}`
      ).ref);
      const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
      if (snapshots.some((snapshot) => !snapshot.exists)) throw new Error('Un employé de la rotation est introuvable.');
      const fresh = snapshots.map((snapshot, index): Employee => ({
        ...snapshot.data() as Employee, uid: unique[index].uid, tempUser: unique[index].tempUser,
        tempLocationHolder: unique[index].tempLocationHolder,
      }));
      const current = fresh.find((employee) => key(employee) === key(rotation));
      if (!current?.isRotation) throw new Error('Cet employé n’est plus en rotation.');
      const original = resolveOriginalRotationPayrollEmployee(current, fresh, this.auth.currentUser?.uid).employee;
      const source = resolveRotationPayrollEmployee(current, fresh, this.auth.currentUser?.uid).employee;
      if (!original || !source) throw new Error('Origine du paiement introuvable ou ambiguë.');
      const target = useCurrentLocation ? current : original;
      if (key(source) === key(target)) return [];
      this.assertPayrollSigningEnabled(source);
      const targetUserRef = this.afs.doc<User>(`users/${owner(target)}`).ref;
      const targetUser = await transaction.get(targetUserRef);
      if (!targetUser.exists) throw new Error('Localisation de paiement introuvable.');
      const site = targetUser.data() as User;
      const location: EmployeePayrollLocation = {
        ownerUid: owner(target), employeeUid: target.uid!,
        locationLabel: target.tempLocationHolder || site.firstName || 'Site',
      };
      const updates = new Map<string, { ownerUid: string; employeeUid: string; fields: Partial<Employee> }>();
      const add = (employee: Employee, fields: Partial<Employee>) => {
        const previous = updates.get(key(employee));
        updates.set(key(employee), { ownerUid: owner(employee), employeeUid: employee.uid!,
          fields: { ...previous?.fields, ...fields } });
      };
      add(source, { payrollSigningDisabled: true, payrollSigningLocation: location,
        paymentCheckVisible: 'false', checkVisible: 'false' });
      const hydratedSource = unique[fresh.indexOf(source)];
      const hydratedTarget = unique[fresh.indexOf(target)];
      add(target, { ...rotationPayrollTransferFields(payrollTransferSource(source, hydratedSource)), payrollSigningDisabled: false,
        payrollSigningLocation: null });
      add(original, { rotationPayrollLocation: useCurrentLocation ? location : null });

      transaction.set(this.afs.doc(`payrollLocationBackups/${backupId}`).ref, {
        createdAtMs: Date.now(), createdByUid: this.auth.currentUser?.uid || '',
        from: { ownerUid: owner(source), employeeUid: source.uid }, to: location,
        previousPayroll: rotationPayrollTransferFields(payrollTransferSource(target, hydratedTarget)),
      });
      // update() replaces the complete parallel ledger maps and arrays together.
      // merge:true would retain stale keys from the destination's earlier copy.
      for (const update of updates.values()) {
        transaction.update(this.afs.doc(`users/${update.ownerUid}/employees/${update.employeeUid}`).ref, update.fields);
      }
      const code = String(source.paymentCode || '').trim();
      const codes = String(site.teamCode || '').split('-').map((value) => value.trim()).filter(Boolean);
      if (code && !codes.includes(code)) {
        transaction.update(targetUserRef, { teamCode: [...codes, code].join('-') });
      }
      return [...updates.values()];
    });
  }

  toggleEmployeeCheckVisibility(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    // Toggle the checkVisible value, handling undefined case
    let newVisibility: string;
    if (employee.checkVisible === undefined) {
      newVisibility = 'true';
    } else {
      newVisibility = employee.checkVisible === 'true' ? 'false' : 'true';
    }

    const data = {
      checkVisible: newVisibility,
    };

    return employeeRef.set(data, { merge: true });
  }
  toggleEmployeePaymentCheckVisibility(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );
    let newVisibility: string;
    if (employee.paymentCheckVisible === undefined) {
      newVisibility = 'true';
    } else {
      newVisibility =
        employee.paymentCheckVisible === 'true' ? 'false' : 'true';
    }

    const data = {
      paymentCheckVisible: newVisibility,
    };

    return employeeRef.set(data, { merge: true });
  }
  toggleEmployeeContractSignVisibility(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const newVisibility =
      employee.contractSignVisible === 'true' ? 'false' : 'true';

    return employeeRef.set(
      {
        contractSignVisible: newVisibility,
      },
      { merge: true }
    );
  }

  updateEmployeeContractDocument(
    employee: Employee,
    payload: {
      contract: string;
      signedAt: string;
      signedBy: string;
      contractYear: string;
      contractRole?: string;
      contractSignVisible?: string;
      contractSignatureImage?: string | null;
    }
  ) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const data = {
      contract: payload.contract,
      contractSignedAt: payload.signedAt,
      contractSignedBy: payload.signedBy,
      contractYear: payload.contractYear,
      contractRole: payload.contractRole ?? employee.role,
      contractSignVisible:
        payload.contractSignVisible ?? employee.contractSignVisible ?? 'false',
      contractSignatureImage:
        payload.contractSignatureImage ?? employee.contractSignatureImage ?? null,
    };

    return employeeRef.set(data, { merge: true });
  }
  async updateEmployeeBonusCheckUrl(employee: Employee, url: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const data = {
      bonusCheckUrl: url,
    };

    return employeeRef.set(data, { merge: true });
  }

  // These two writes must succeed together. Otherwise a failed response can
  // leave the next cycle saved with the previous cycle's savings payments.
  private commitCycleWrite(
    ref: AngularFirestoreDocument<Client>, data: Record<string, unknown>,
    savingsPayments: Client['savingsPayments']
  ): Promise<void> {
    const batch = this.afs.firestore.batch();
    batch.set(ref.ref, data, { merge: true });
    if (savingsPayments !== undefined) batch.update(ref.ref, { savingsPayments });
    return batch.commit();
  }

  initiateNewDebtCycle(client: Client) {
    const data = {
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
      debtCycle: (Number(client.debtCycle) + 1).toString(),
      membershipFee: client.membershipFee,
      applicationFee: client.applicationFee,
      savings: client.savings,
      loanAmount: client.loanAmount,
      creditScore: client.creditScore,
      amountToPay: client.amountToPay,
      interestRate: client.interestRate,
      debtCycleStartDate: client.debtCycleStartDate,
      debtCycleEndDate: client.debtCycleEndDate,
      paymentPeriodRange: client.paymentPeriodRange,
      profession: client.profession,
      agent: client.agent,
      amountPaid: '0',
      numberOfPaymentsMissed: '0',
      numberOfPaymentsMade: '0',
      payments: {},

      debtLeft: client.amountToPay,
    };
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    return this.commitCycleWrite(clientRef, data, client.savingsPayments);
  }

  registerNewDebtCycle(client: Client) {
    const data = {
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      previousPhoneNumbers: client.previousPhoneNumbers || [], // 👈 persist history
      birthDate: client.birthDate, // ex. 05-21-1985
      businessCapital: client.businessCapital,
      homeAddress: client.homeAddress,
      homeAvenue: client.homeAvenue,
      homeQuartier: client.homeQuartier,
      homeCommune: client.homeCommune,
      homeNumber: client.homeNumber,
      homePicture: client.homePicture,
      previousHomePictures: client.previousHomePictures || [],
      businessAddress: client.businessAddress,
      creditScore: client.creditScore, // in case they went to 0 and 6 months has passed since they finished. in other case, it does nothing
      debtCycle: (Number(client.debtCycle) + 1).toString(),
      membershipFee: client.membershipFee,
      applicationFee: client.applicationFee,
      savings: client.savings,
      loanAmount: client.loanAmount,
      profession: client.profession,
      amountPaid: '0',
      type: 'register',
      numberOfPaymentsMissed: '0',
      numberOfPaymentsMade: '0',
      previousPayments: client.previousPayments,
      previousPaymentSources: client.previousPaymentSources,
      previousSavingsPayments: client.previousSavingsPayments,
      payments: {},
      paymentSources: {},
      amountToPay: '0',
      debtLeft: '0',
      requestAmount: client.requestAmount,
      requestStatus: 'pending',
      requestType: 'lending',
      references: client.references,
      isPhoneCorrect: 'true',
      vitalStatus: '',
      agentVerifyingName: '',
      agentSubmittedVerification: '',
      agentVerifiedAt: '',
      ...emptyAuditConversationAudioFields(),
      auditConversationCycleStartedAt: client.dateOfRequest,
      requestDate: client.requestDate,
      moneyAvailabilityMinimumDate: client.moneyAvailabilityMinimumDate,
      moneyAvailabilityPolicySnapshot:
        client.moneyAvailabilityPolicySnapshot,
      dateOfRequest: client.dateOfRequest,
      applicationFeePayments: client.applicationFeePayments,
      membershipFeePayments: client.membershipFeePayments,

      comments: [],
    };
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    return this.commitCycleWrite(clientRef, data, client.savingsPayments);
  }

  public async saveCurrentCycle(client: Client): Promise<void> {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const cycleId = this.afs.createId();

    // Fetch the current client data
    const clientData = await clientRef.ref
      .get()
      .then((doc) => doc.data() as Client);

    if (clientData) {
      const cyclesCollection: AngularFirestoreCollection<any> =
        clientRef.collection('cycles');

      const cycleData = {
        ...clientData,
        comments: Array.isArray(clientData.comments) ? clientData.comments : [], // ← ensure included
        debtCycle: clientData.debtCycle,
        cycleId: cycleId,
        // Optionally, remove fields that shouldn't be duplicated
      }; // Or use a timestamp: Date.now().toString()

      // Add a timestamp or cycle number as document ID
      return cyclesCollection.doc(cycleId).set(cycleData);
    } else {
      throw new Error('Client data not found.');
    }
  }
  getClientCycles(clientId: string): Observable<any[]> {
    const cyclesCollection: AngularFirestoreCollection<any> =
      this.afs.collection(
        `users/${this.auth.currentUser.uid}/clients/${clientId}/cycles`,
        (ref) => ref.orderBy('debtCycle', 'desc') // Adjust ordering as needed
      );
    return cyclesCollection.valueChanges({ idField: 'cycleId' });
  }
  getClientCycle(clientId: string, cycleId: string): Observable<any> {
    const cycleDoc: AngularFirestoreDocument<any> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${clientId}/cycles/${cycleId}`
    );
    return cycleDoc.valueChanges();
  }

  registerClientRequestUpdate(client: Client) {
    const data = this.removeUndefinedFields({
      auditConversationCycleStartedAt: client.auditConversationCycleStartedAt,
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      previousPhoneNumbers: client.previousPhoneNumbers || [],
      businessCapital: client.businessCapital,
      homeAddress: client.homeAddress,
      homeAvenue: client.homeAvenue,
      homeQuartier: client.homeQuartier,
      homeCommune: client.homeCommune,
      homeNumber: client.homeNumber,
      homePicture: client.homePicture,
      previousHomePictures: client.previousHomePictures || [],
      businessAddress: client.businessAddress,
      loanAmount: client.loanAmount,
      profession: client.profession,
      amountPaid: '0',
      type: 'register',
      numberOfPaymentsMissed: '0',
      numberOfPaymentsMade: '0',
      payments: {},
      paymentSources: {},
      amountToPay: '0',
      debtLeft: '0',
      requestAmount: client.requestAmount,
      requestStatus: 'pending',
      requestType: 'lending',
      requestDate: client.requestDate,
      dateOfRequest: client.dateOfRequest,
    });
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    return this.commitCycleWrite(clientRef, data, client.savingsPayments);
  }

  transformRegisterClientToFullClient(client: Client) {
    const data = {
      firstName: client.firstName,
      lastName: client.lastName,
      middleName: client.middleName,
      phoneNumber: client.phoneNumber,
      businessCapital: client.businessCapital,
      homeAddress: client.homeAddress,
      businessAddress: client.businessAddress,
      debtCycle: client.debtCycle,
      loanAmount: client.loanAmount,
      creditScore: client.creditScore,
      amountToPay: client.amountToPay,
      interestRate: client.interestRate,
      paymentDay: client.paymentDay,
      debtCycleStartDate: client.debtCycleStartDate,
      debtCycleEndDate: client.debtCycleEndDate,
      paymentPeriodRange: client.paymentPeriodRange,
      profession: client.profession,
      agent: client.agent,
      amountPaid: '0',
      numberOfPaymentsMissed: '0',
      numberOfPaymentsMade: '0',
      requestAmount: '',
      requestStatus: '',
      requestType: '',
      requestDate: '',
      payments: {},
      paymentSources: {},
      type: '',
      debtLeft: client.amountToPay,
    };

    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    return clientRef.set(data, { merge: true });
  }

  updateUserInfoForAddInvestment(amount: string) {
    let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      amountInvestedDollars: (
        Number(this.auth.currentUser.amountInvestedDollars) + Number(dollar)
      ).toString(),
      amountInvested: (
        Number(this.auth.currentUser.amountInvested) + Number(amount)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) + Number(amount)
      ).toString(),
      investments: { [this.time.todaysDate()]: amount },
      investmentsDollar: { [this.time.todaysDate()]: dollar.toString() },
    };

    return userRef.set(data, { merge: true });
  }

  async rewriteUserInvestmentDayTotal(
    dateKey: string,
    amount: string,
    affectMoneyInHands: boolean = true
  ): Promise<void> {
    const userId = this.auth.currentUser?.uid;
    if (!userId) {
      throw new Error('Utilisateur introuvable.');
    }

    const userRef = this.afs.doc<User>(`users/${userId}`).ref;
    let nextCurrentUser: User | null = null;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(userRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as User;
      const nextInvestments = { ...(current.investments || {}) } as {
        [key: string]: string;
      };
      const nextInvestmentsDollar = { ...(current.investmentsDollar || {}) } as {
        [key: string]: string;
      };
      const removedKeys = new Set<string>();
      const matchingKeys = Object.keys(nextInvestments).filter(
        (entryKey) => entryKey.split('-').slice(0, 3).join('-') === dateKey
      );
      const fallbackDollarKeys = Object.keys(nextInvestmentsDollar).filter(
        (entryKey) => entryKey.split('-').slice(0, 3).join('-') === dateKey
      );
      const targetEntryKey =
        matchingKeys.find((entryKey) => entryKey.split('-').length >= 6) ||
        fallbackDollarKeys.find((entryKey) => entryKey.split('-').length >= 6) ||
        this.buildInvestmentEntryKeyForDate(dateKey);

      let previousAmountTotal = 0;
      let previousDollarTotal = 0;

      matchingKeys.forEach((entryKey) => {
        const rawAmount = nextInvestments[entryKey];
        previousAmountTotal += Number(rawAmount) || 0;

        const rawDollar =
          nextInvestmentsDollar[entryKey] ??
          this.compute.convertCongoleseFrancToUsDollars(String(rawAmount || 0));
        previousDollarTotal += Number(rawDollar) || 0;

        removedKeys.add(entryKey);
        delete nextInvestments[entryKey];
        delete nextInvestmentsDollar[entryKey];
      });

      fallbackDollarKeys.forEach((entryKey) => {
        if (removedKeys.has(entryKey)) return;

        previousDollarTotal += Number(nextInvestmentsDollar[entryKey]) || 0;
        delete nextInvestmentsDollar[entryKey];
      });

      const nextAmount = Number(amount) || 0;
      const nextDollar = Number(
        this.compute.convertCongoleseFrancToUsDollars(nextAmount.toString())
      );

      if (nextAmount !== 0) {
        nextInvestments[targetEntryKey] = nextAmount.toString();
        nextInvestmentsDollar[targetEntryKey] = nextDollar.toString();
      }

      const nextAmountInvested = (
        Number(current.amountInvested || 0) -
        previousAmountTotal +
        nextAmount
      ).toString();
      const nextAmountInvestedDollars = (
        Number(current.amountInvestedDollars || 0) -
        previousDollarTotal +
        nextDollar
      ).toString();
      const nextMoneyInHands = (
        Number(current.moneyInHands || 0) -
        previousAmountTotal +
        nextAmount
      ).toString();

      const payload: Partial<User> = {
        investments: nextInvestments,
        investmentsDollar: nextInvestmentsDollar,
        amountInvested: nextAmountInvested,
        amountInvestedDollars: nextAmountInvestedDollars,
      };

      if (affectMoneyInHands) {
        payload.moneyInHands = nextMoneyInHands;
      }

      tx.update(userRef, payload);

      nextCurrentUser = {
        ...(current || {}),
        investments: nextInvestments,
        investmentsDollar: nextInvestmentsDollar,
        amountInvested: nextAmountInvested,
        amountInvestedDollars: nextAmountInvestedDollars,
      };

      if (affectMoneyInHands) {
        nextCurrentUser.moneyInHands = nextMoneyInHands;
      }
    });

    if (nextCurrentUser) {
      this.auth.currentUser = nextCurrentUser;
    }
  }

  async deleteUserInvestmentEntry(
    entryKey: string,
    affectMoneyInHands: boolean
  ): Promise<void> {
    const userId = this.auth.currentUser?.uid;
    if (!userId) {
      throw new Error('Utilisateur introuvable.');
    }

    const userRef = this.afs.doc<User>(`users/${userId}`).ref;
    let nextCurrentUser: User | null = null;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(userRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as User;
      const nextInvestments = { ...(current.investments || {}) } as {
        [key: string]: string;
      };
      const nextInvestmentsDollar = { ...(current.investmentsDollar || {}) } as {
        [key: string]: string;
      };

      const rawAmount = nextInvestments[entryKey];
      if (rawAmount === undefined) return;

      const amountNum = Number(rawAmount) || 0;
      const dollarNum = Number(
        nextInvestmentsDollar[entryKey] ??
          this.compute.convertCongoleseFrancToUsDollars(amountNum.toString())
      );

      delete nextInvestments[entryKey];
      delete nextInvestmentsDollar[entryKey];

      const payload: Partial<User> = {
        investments: nextInvestments,
        investmentsDollar: nextInvestmentsDollar,
        amountInvested: (
          Number(current.amountInvested || 0) - amountNum
        ).toString(),
        amountInvestedDollars: (
          Number(current.amountInvestedDollars || 0) - dollarNum
        ).toString(),
      };

      if (affectMoneyInHands) {
        payload.moneyInHands = (
          Number(current.moneyInHands || 0) - amountNum
        ).toString();
      }

      tx.update(userRef, payload);

      nextCurrentUser = {
        ...(current || {}),
        ...payload,
      };
    });

    if (nextCurrentUser) {
      this.auth.currentUser = nextCurrentUser;
    }
  }

  private buildInvestmentEntryKeyForDate(dateKey: string): string {
    const now = new Date();
    return `${dateKey}-${now.getHours()}-${now.getMinutes()}-${now.getSeconds()}`;
  }

  updateUserInfoForAddToReserve(amount: string) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const data = {
      reserveAmount: (
        Number(this.auth.currentUser.reserveAmount) + Number(amount)
      ).toString(),
      reserveAmountDollar: (
        Number(this.auth.currentUser.reserveAmountDollar) + Number(dollar)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - Number(amount)
      ).toString(),

      reserve: { [this.time.todaysDate()]: amount },
      reserveinDollar: { [this.time.todaysDate()]: dollar.toString() },
    };

    return userRef.set(data, { merge: true });
  }

  async updateManagementInfoForAddToReserve(amount: string) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef: AngularFirestoreDocument<Management> = this.afs.doc(
      `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
    );
    // let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands + Number(amount);
    const dateKey = this.time.todaysDate();
    const data = {
      moneyInHands: newMoneyInHands.toString(),

      reserve: { [dateKey]: amount },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Réserve du jour',
        'Réserve ajoutée',
        dateKey,
        `Réserve de ${amount} FC ajoutée.`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  /**
   * Atomically updates both the user's reserve and management reserve in a single transaction.
   * Ensures that either both updates succeed or neither does - preventing partial updates
   * due to network issues.
   *
   * @param amount - The amount in Congolese Francs to add to reserve
   * @param includeManagement - Whether to also update the management document (false for testing mode)
   */
  async atomicAddToReserve(
    amount: string,
    includeManagement: boolean
  ): Promise<void> {
    const db = this.afs.firestore;
    const amountNum = Number(amount);
    const dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const dateKey = this.time.todaysDate();

    if (includeManagement) {
      await this.canonicalManagementInfoForWrite();
    }

    // Document references
    const userRef = this.afs.doc(`users/${this.auth.currentUser.uid}`).ref;
    const managementRef = includeManagement
      ? this.afs.doc(
          `management/${CANONICAL_MANAGEMENT_DOCUMENT_ID}`
        ).ref
      : null;

    return db.runTransaction(async (tx) => {
      // ===== READS =====
      const userSnap = await tx.get(userRef);
      const userData = userSnap.data() as User;

      let managementData: Management | null = null;
      if (managementRef) {
        const managementSnap = await tx.get(managementRef);
        if (!managementSnap.exists) {
          throw new Error(
            'The canonical management document does not exist. No data was written.'
          );
        }
        managementData = managementSnap.data() as Management;
      }

      // ===== COMPUTE NEW VALUES =====
      // User values
      const newReserveAmount = (
        Number(userData.reserveAmount || 0) + amountNum
      ).toString();
      const newReserveAmountDollar = (
        Number(userData.reserveAmountDollar || 0) + Number(dollar)
      ).toString();
      const newUserMoneyInHands = (
        Number(userData.moneyInHands || 0) - amountNum
      ).toString();

      // Merge reserve map entries
      const existingReserve = userData.reserve || {};
      const existingReserveKey = existingReserve[dateKey];
      const newReserveValue = existingReserveKey
        ? (Number(existingReserveKey) + amountNum).toString()
        : amount;

      const existingReserveDollar = userData.reserveinDollar || {};
      const existingDollarKey = existingReserveDollar[dateKey];
      const newDollarValue = existingDollarKey
        ? (Number(existingDollarKey) + Number(dollar)).toString()
        : dollar.toString();

      // ===== WRITES =====
      // Update user document
      tx.set(
        userRef,
        {
          reserveAmount: newReserveAmount,
          reserveAmountDollar: newReserveAmountDollar,
          moneyInHands: newUserMoneyInHands,
          reserve: { [dateKey]: newReserveValue },
          reserveinDollar: { [dateKey]: newDollarValue },
        },
        { merge: true }
      );

      // Update management document (if applicable)
      if (managementRef) {
        const previousManagementMoneyInHands = Number(
          managementData?.moneyInHands || 0
        );
        const newManagementMoneyInHands =
          previousManagementMoneyInHands + amountNum;

        // Merge management reserve map entries
        const existingMgmtReserve = managementData?.reserve || {};
        const existingMgmtReserveKey = existingMgmtReserve[dateKey];
        const newMgmtReserveValue = existingMgmtReserveKey
          ? (Number(existingMgmtReserveKey) + amountNum).toString()
          : amount;

        tx.set(
          managementRef,
          {
            moneyInHands: newManagementMoneyInHands.toString(),
            reserve: { [dateKey]: newMgmtReserveValue },
            ...this.moneyInHandsActivityPatch(
              previousManagementMoneyInHands,
              newManagementMoneyInHands,
              'Réserve équipe',
              'Réserve ajoutée par une équipe',
              dateKey,
              `Réserve de ${amountNum} FC ajoutée par ${
                this.auth.currentUser?.firstName || 'une équipe'
              }.`
            ),
          },
          { merge: true }
        );
      }
    });
  }

  async updateManagementInfoForAddToInvestment(amount: string) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    // let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands + Number(amount);
    const dateKey = this.time.todaysDate();
    const data = {
      moneyInHands: newMoneyInHands.toString(),

      investment: { [dateKey]: amount },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Investissement',
        'Investissement ajouté',
        dateKey,
        `Investissement de ${amount} FC ajouté.`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  async deleteManagementInvestmentEntry(
    entryKey: string,
    deductFromMoneyInHands: boolean
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextInvestments = { ...(current.investment || {}) } as {
        [key: string]: string;
      };
      const rawAmount = nextInvestments[entryKey];
      if (rawAmount === undefined) return;

      delete nextInvestments[entryKey];

      const payload: Partial<Management> = {
        investment: nextInvestments,
      };

      if (deductFromMoneyInHands) {
        const amountNum = Number(rawAmount) || 0;
        const currentMoneyInHands = Number(current.moneyInHands || 0);
        const nextMoneyInHands = currentMoneyInHands - amountNum;
        payload.moneyInHands = nextMoneyInHands.toString();
        Object.assign(
          payload,
          this.moneyInHandsActivityFieldPatch(
            currentMoneyInHands,
            nextMoneyInHands,
            'Investissement',
            'Investissement supprimé avec déduction',
            entryKey,
            `Suppression d'un investissement de ${amountNum} FC avec impact argent en main.`
          )
        );
      }

      tx.update(managementRef, payload);
    });
  }

  async updateManagementInfoForMoneyGiven(amount: string) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    // let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const dateKey = this.time.reserveTargetDateKey();
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands - Number(amount);
    const data = {
      moneyInHands: newMoneyInHands.toString(),
      moneyGiven: { [dateKey]: amount },
      moneyInHandsTracking: { [dateKey]: newMoneyInHands.toString() },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Argent à servir',
        'Argent servi',
        dateKey,
        `Argent à servir de ${amount} FC enregistré.`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  async updateManagementReserveRevealTimeKinshasa(timeValue: string) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    return managementRef.set(
      { reserveRevealTimeKinshasa: timeValue },
      { merge: true }
    );
  }

  async updateManagementMonthlyPaymentSnapshot(
    snapshotKey: string,
    snapshot: MonthlyPaymentSnapshot
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    return managementRef.set(
      { monthlyPaymentSnapshots: { [snapshotKey]: snapshot } },
      { merge: true }
    );
  }

  async getRemainingLoanMonthEnd(
    periodKey: string
  ): Promise<RemainingLoanMonthEndSnapshot | null> {
    const snapshot = await this.afs.firestore
      .collection('remainingLoanMonthEnds')
      .doc(periodKey)
      .get();

    return snapshot.exists
      ? (snapshot.data() as RemainingLoanMonthEndSnapshot)
      : null;
  }

  async updateManagementNotPaidThresholds(
    thresholds: {
      notPaidCycleMonthsThreshold?: number;
      notPaidNoPaymentMonthsThreshold?: number;
    }
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    return managementRef.set(thresholds, { merge: true });
  }

  async setManagementMoneyInHands(amount: string) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    return this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      const current = (snapshot.data() || {}) as Management;
      const previousMoneyInHands = Number(current.moneyInHands || 0);
      const newMoneyInHands = Number(amount) || 0;

      tx.set(
        managementRef,
        {
          moneyInHands: amount,
          ...this.moneyInHandsActivityPatch(
            previousMoneyInHands,
            newMoneyInHands,
            'Correction manuelle',
            'Argent en main modifié directement',
            undefined,
            'Modification directe depuis Gestion du Jour.'
          ),
        },
        { merge: true }
      );
    });
  }
  async updateManagementInfoToAddMoneyInTheBank(
    amountFrancs: string,
    amountDollars: string,
    loss: string
  ) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    // let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands - Number(amountFrancs);
    const dateKey = this.time.todaysDate();
    const data = {
      moneyInHands: newMoneyInHands.toString(),

      bankDepositDollars: { [dateKey]: amountDollars },
      bankDepositFrancs: { [dateKey]: amountFrancs },
      dollarTransferLoss: { [dateKey]: loss },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Banque',
        'Argent envoyé en banque',
        dateKey,
        `${amountFrancs} FC déposés en banque (${amountDollars} $).`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  async updateBankDepositDollarEntry(dateKey: string, amountDollars: string) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    const data = {
      bankDepositDollars: { [dateKey]: amountDollars },
    };

    return managementRef.set(data, { merge: true });
  }

  async updateBankDepositEntry(
    dateKey: string,
    amountDollars: string,
    amountFrancs: string
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    const data = {
      bankDepositDollars: { [dateKey]: amountDollars },
      bankDepositFrancs: { [dateKey]: amountFrancs },
    };

    return managementRef.set(data, { merge: true });
  }

  async deleteBankDepositEntry(
    dateKey: string,
    restoreMoneyInHands: boolean
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextBankDepositDollars = {
        ...(current.bankDepositDollars || {}),
      } as {
        [key: string]: string;
      };
      const nextBankDepositFrancs = {
        ...(current.bankDepositFrancs || {}),
      } as {
        [key: string]: string;
      };

      const rawFrancAmount = nextBankDepositFrancs[dateKey];
      const rawDollarAmount = nextBankDepositDollars[dateKey];
      if (rawFrancAmount === undefined && rawDollarAmount === undefined) return;

      delete nextBankDepositDollars[dateKey];
      delete nextBankDepositFrancs[dateKey];

      const payload: Partial<Management> = {
        bankDepositDollars: nextBankDepositDollars,
        bankDepositFrancs: nextBankDepositFrancs,
      };

      if (restoreMoneyInHands) {
        const amountNum = Number(rawFrancAmount || 0) || 0;
        const currentMoneyInHands = Number(current.moneyInHands || 0);
        const nextMoneyInHands = currentMoneyInHands + amountNum;
        payload.moneyInHands = nextMoneyInHands.toString();
        Object.assign(
          payload,
          this.moneyInHandsActivityFieldPatch(
            currentMoneyInHands,
            nextMoneyInHands,
            'Banque',
            'Dépôt bancaire supprimé avec restauration',
            dateKey,
            `Suppression d'un dépôt bancaire: ${amountNum} FC remis dans argent en main.`
          )
        );
      }

      tx.update(managementRef, payload);
    });
  }
  async updateManagementInfoForMoneyLoss(amount: string) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    // let dollar = this.compute.convertCongoleseFrancToUsDollars(amount);
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands - Number(amount);
    const dateKey = this.time.todaysDate();
    const data = {
      moneyInHands: newMoneyInHands.toString(),

      exchangeLoss: { [dateKey]: amount },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Perte du jour',
        'Perte enregistrée',
        dateKey,
        `Perte de ${amount} FC enregistrée.`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  async updateManagementExchangeLossEntry(
    entryKey: string,
    amount: string,
    adjustMoneyInHands: boolean
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextExchangeLoss = { ...(current.exchangeLoss || {}) } as {
        [key: string]: string;
      };
      const previousRawAmount = nextExchangeLoss[entryKey];
      if (previousRawAmount === undefined) return;

      nextExchangeLoss[entryKey] = amount;

      const payload: Partial<Management> = {
        exchangeLoss: nextExchangeLoss,
      };

      if (adjustMoneyInHands) {
        const previousAmount = Number(previousRawAmount) || 0;
        const nextAmount = Number(amount) || 0;
        const delta = nextAmount - previousAmount;
        const currentMoneyInHands = Number(current.moneyInHands || 0);
        const nextMoneyInHands = currentMoneyInHands - delta;
        payload.moneyInHands = nextMoneyInHands.toString();
        Object.assign(
          payload,
          this.moneyInHandsActivityFieldPatch(
            currentMoneyInHands,
            nextMoneyInHands,
            'Perte du jour',
            'Perte modifiée avec ajustement',
            entryKey,
            `Perte modifiée de ${previousAmount} FC à ${nextAmount} FC.`
          )
        );
      }

      tx.update(managementRef, payload);
    });
  }

  async deleteManagementExchangeLossEntry(
    entryKey: string,
    restoreMoneyInHands: boolean
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextExchangeLoss = { ...(current.exchangeLoss || {}) } as {
        [key: string]: string;
      };
      const rawAmount = nextExchangeLoss[entryKey];
      if (rawAmount === undefined) return;

      delete nextExchangeLoss[entryKey];

      const payload: Partial<Management> = {
        exchangeLoss: nextExchangeLoss,
      };

      if (restoreMoneyInHands) {
        const amountNum = Number(rawAmount) || 0;
        const currentMoneyInHands = Number(current.moneyInHands || 0);
        const nextMoneyInHands = currentMoneyInHands + amountNum;
        payload.moneyInHands = nextMoneyInHands.toString();
        Object.assign(
          payload,
          this.moneyInHandsActivityFieldPatch(
            currentMoneyInHands,
            nextMoneyInHands,
            'Perte du jour',
            'Perte supprimée avec restauration',
            entryKey,
            `Suppression d'une perte de ${amountNum} FC avec restauration argent en main.`
          )
        );
      }

      tx.update(managementRef, payload);
    });
  }

  async updateManagementDollarTransferLossEntry(
    entryKey: string,
    amount: string
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    return managementRef.set(
      {
        dollarTransferLoss: { [entryKey]: amount },
      },
      { merge: true }
    );
  }

  async deleteManagementDollarTransferLossEntry(
    entryKey: string
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextDollarTransferLoss = {
        ...(current.dollarTransferLoss || {}),
      } as {
        [key: string]: string;
      };
      if (nextDollarTransferLoss[entryKey] === undefined) return;

      delete nextDollarTransferLoss[entryKey];

      tx.update(managementRef, {
        dollarTransferLoss: nextDollarTransferLoss,
      });
    });
  }

  updateUserInfoForAddExpense(amount: string, reason: string) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      expensesAmount: (
        Number(this.auth.currentUser.expensesAmount) + Number(amount)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - Number(amount)
      ).toString(),

      expenses: { [this.time.todaysDate()]: `${amount}:${reason}` },
    };

    return userRef.set(data, { merge: true });
  }

  updateUserInfoForAddLoss(amount: string, reason: string) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - Number(amount)
      ).toString(),

      losses: { [this.time.todaysDate()]: `${amount}:${reason}` },
    };

    return userRef.set(data, { merge: true });
  }
  async updateManagementInfoForAddExpense(amount: string, reason: string) {
    const managementInfo = await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    const previousMoneyInHands = Number(managementInfo.moneyInHands || 0);
    const newMoneyInHands = previousMoneyInHands - Number(amount);
    const dateKey = this.time.todaysDate();
    const data = {
      moneyInHands: newMoneyInHands.toString(),

      expenses: { [dateKey]: `${amount}:${reason}` },
      ...this.moneyInHandsActivityPatch(
        previousMoneyInHands,
        newMoneyInHands,
        'Dépense du jour',
        'Dépense enregistrée',
        dateKey,
        `${amount} FC pour ${reason}.`
      ),
    };

    return managementRef.set(data, { merge: true });
  }

  async addManagementOtherExpense(
    amount: string,
    reason: string,
    dateKey = this.time.todaysDate()
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();

    const data: Partial<Management> = {
      otherExpenses: { [dateKey]: `${amount}:${reason.trim()}` },
    };

    return managementRef.set(data, { merge: true });
  }

  async deleteManagementExpenseEntry(
    entryKey: string,
    deductFromMoneyInHands: boolean
  ): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextExpenses = { ...(current.expenses || {}) } as {
        [key: string]: string;
      };
      const rawExpense = nextExpenses[entryKey];
      if (rawExpense === undefined) return;

      delete nextExpenses[entryKey];

      const payload: Partial<Management> = {
        expenses: nextExpenses,
      };

      if (deductFromMoneyInHands) {
        const amountPart = String(rawExpense).split(':')[0];
        const amountNum = Number(amountPart) || 0;
        const currentMoneyInHands = Number(current.moneyInHands || 0);
        const nextMoneyInHands = currentMoneyInHands - amountNum;
        payload.moneyInHands = nextMoneyInHands.toString();
        Object.assign(
          payload,
          this.moneyInHandsActivityFieldPatch(
            currentMoneyInHands,
            nextMoneyInHands,
            'Dépense du jour',
            'Dépense supprimée avec déduction',
            entryKey,
            `Suppression d'une dépense de ${amountNum} FC avec déduction argent en main.`
          )
        );
      }

      tx.update(managementRef, payload);
    });
  }

  async deleteManagementBudgetedExpenseEntry(entryKey: string): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextBudgetedExpenses = { ...(current.budgetedExpenses || {}) } as {
        [key: string]: string;
      };
      if (nextBudgetedExpenses[entryKey] === undefined) return;

      delete nextBudgetedExpenses[entryKey];

      tx.update(managementRef, {
        budgetedExpenses: nextBudgetedExpenses,
      });
    });
  }

  async deleteManagementOtherExpenseEntry(entryKey: string): Promise<void> {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument().ref;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(managementRef);
      if (!snapshot.exists) return;

      const current = (snapshot.data() || {}) as Management;
      const nextOtherExpenses = { ...(current.otherExpenses || {}) } as {
        [key: string]: string;
      };
      if (nextOtherExpenses[entryKey] === undefined) return;

      delete nextOtherExpenses[entryKey];

      tx.update(managementRef, {
        otherExpenses: nextOtherExpenses,
      });
    });
  }

  /**
   * Add a fraud tracking entry without changing moneyInHands or any other totals.
   * Stored as "amount:reason:location" so runtime totals can keep using numeric prefix parsing.
   */
  async updateManagementInfoForAddFraud(
    amount: string,
    reason: string,
    location: string = 'Total'
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    const data = {
      fraudes: { [this.time.todaysDate()]: `${amount}:${reason}:${location}` },
    };

    return managementRef.set(data, { merge: true });
  }

  async updateManagementFraudEntry(
    entryKey: string,
    amount: string,
    reason: string,
    location: string = 'Total'
  ) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    const data = {
      fraudes: { [entryKey]: `${amount}:${reason}:${location}` },
    };
    return managementRef.set(data, { merge: true });
  }

  async deleteManagementFraudEntry(entryKey: string) {
    await this.canonicalManagementInfoForWrite();
    const managementRef = this.canonicalManagementDocument();
    return managementRef.ref.get().then((snapshot) => {
      const current = (snapshot.data() || {}) as Management;
      const nextFraudes = { ...(current.fraudes || {}) } as {
        [key: string]: string;
      };
      delete nextFraudes[entryKey];
      return managementRef.set({ fraudes: nextFraudes }, { merge: true });
    });
  }

  updateEmployeePictureData(employee: Employee, avatar: Avatar) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );
    const data = {
      profilePicture: avatar,
    };
    return employeeRef.set(data, { merge: true });
  }
  updateAuditPictureData(audit: Audit, url: string) {
    const auditRef: AngularFirestoreDocument<Audit> = this.afs.doc(
      `audit/${audit.id}`
    );
    const data = {
      profilePicture: url,
    };
    return auditRef.set(data, { merge: true });
  }
  updateClientPictureData(client: Client, avatar: Avatar) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      profilePicture: avatar,
    };
    return employeeRef.set(data, { merge: true });
  }
  updateClientHomePictureData(client: Client, avatar: Avatar) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const previousHomePictures = this.appendPreviousHomePicture(
      client.previousHomePictures,
      client.homePicture
    );
    client.previousHomePictures = previousHomePictures;
    const data = {
      homePicture: avatar,
      previousHomePictures,
    };
    return clientRef.set(data, { merge: true });
  }

  private appendPreviousHomePicture(
    previous: Avatar[] | undefined,
    current: Avatar | undefined
  ): Avatar[] {
    if (!current?.downloadURL) return previous || [];

    const alreadySaved = (previous || []).some(
      (picture) =>
        picture?.downloadURL === current.downloadURL ||
        (!!picture?.path && picture.path === current.path)
    );
    if (alreadySaved) return previous || [];

    const archivedPicture = this.removeUndefinedFields({
      ...current,
      replacedAt: new Date().toISOString(),
      replacedBy: this.auth.currentUser?.uid ?? null,
      replacedByName: [this.auth.currentUser?.firstName, this.auth.currentUser?.lastName]
        .filter(Boolean)
        .join(' ')
        .trim(),
    }) as Avatar;

    return [archivedPicture, ...(previous || [])];
  }
  addCommentToClientProfile(client: Client, comments: Comment[]) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const data = {
      comments: comments,
    };
    return clientRef.set(data, { merge: true });
  }

  addCommentToClientProfileWithGalleryPictures(
    client: Client,
    comments: Comment[],
    galleryPictures: ClientGalleryPicture[]
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );
    const update: Record<string, unknown> = { comments };

    galleryPictures.forEach((picture) => {
      update[`galleryPictures.${picture.id}`] = picture;
    });

    return clientRef.update(update);
  }

  addCommentToClientProfileForUser(
    userId: string,
    client: Client,
    comments: Comment[]
  ) {
    const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
      `users/${userId}/clients/${client.uid}`
    );
    const data = {
      comments: comments,
    };
    return clientRef.set(data, { merge: true });
  }

  uploadCommentFile(
    file: File,
    path: string,
    diagnostics?: InvestigationMediaLogContext
  ): Promise<string> {
    const startedAt = Date.now();
    let stage: InvestigationMediaErrorStage = 'upload';
    const reportFailure = (error: unknown) => {
      console.error('File upload failed:', error);
      if (diagnostics) {
        this.logInvestigationMediaError(
          error, diagnostics, stage, file, Date.now() - startedAt
        );
      }
    };
    try {
      const ref = this.storage.ref(path);
      return this.storage
        .upload(path, file)
        .then(async () => {
          stage = 'download-url';
          return await ref.getDownloadURL().toPromise();
        })
        .catch((error) => {
          reportFailure(error);
          throw error;
        });
    } catch (error) {
      reportFailure(error);
      throw error;
    }
  }

  uploadAuditMediaBytes(path: string, file: File, metadata: UploadMetadata) {
    return uploadAuditMediaBytes(this.storage, path, file, metadata);
  }

  // Best effort and deliberately not awaited: diagnostics must never block a
  // submission or replace its original error. Firestore can queue an offline
  // write until this browser reconnects.
  logInvestigationMediaError(
    error: unknown,
    context: InvestigationMediaLogContext,
    stage: InvestigationMediaErrorStage,
    file?: File,
    elapsedMs = 0
  ): void {
    this.logClientMediaError(
      'investigation-client-feedback', error, context, stage, file, elapsedMs
    );
  }

  logAuditVerificationError(
    error: unknown,
    clientId: string,
    stage: InvestigationMediaErrorStage,
    file?: File
  ): void {
    this.logClientMediaError('audit-client-verification', error, {
      ownerId: this.auth.currentUser?.uid || '',
      clientId,
      dayKey: '',
      investigatorId: '',
      verifierName: '',
    }, stage, file);
  }

  logAuditClientCommentError(
    error: unknown,
    clientId: string,
    stage: InvestigationMediaErrorStage,
    file?: File
  ): void {
    this.logClientMediaError('audit-client-comment', error, {
      ownerId: this.auth.currentUser?.uid || '',
      clientId,
      dayKey: '',
      investigatorId: '',
      verifierName: '',
    }, stage, file);
  }

  logClientRegistrationError(
    error: unknown,
    stage: ClientRegistrationErrorStage,
    clientId = ''
  ): void {
    this.logClientMediaError('client-registration', error, {
      ownerId: this.auth.currentUser?.uid || '',
      clientId,
      dayKey: '',
      investigatorId: '',
      verifierName: '',
    }, stage);
  }

  private logClientMediaError(
    source: string,
    error: unknown,
    context: InvestigationMediaLogContext,
    stage: InvestigationMediaErrorStage | ClientRegistrationErrorStage,
    file?: File,
    elapsedMs = 0
  ): void {
    try {
      const value = (error || {}) as {
        code?: unknown;
        message?: unknown;
        status?: unknown;
        status_?: unknown;
        customData?: { serverResponse?: unknown };
        serverResponse?: unknown;
      };
      const safeText = safeMediaDiagnosticText;
      const browser = typeof navigator === 'undefined' ? null : navigator;
      const record = {
        source,
        diagnosticsVersion: '2026-10-17-v1',
        // AngularFire uses Firebase 9 while direct app imports use Firebase
        // 10. A native Date serializes in both; a v10 FieldValue is rejected
        // by the v9 writer before the diagnostic reaches Firestore.
        createdAt: new Date(),
        occurredAt: new Date().toISOString(),
        stage,
        actorUid: this.auth.currentUser?.uid || '',
        ownerId: safeText(context.ownerId, 128),
        clientId: safeText(context.clientId, 128),
        dayKey: safeText(context.dayKey, 32),
        investigatorId: safeText(context.investigatorId, 128),
        verifierName: safeText(context.verifierName, 200),
        errorCode: safeText(value.code, 128),
        errorMessage: safeText(value.message, 1000),
        httpStatus: safeText(value.status ?? value.status_, 20),
        serverResponse: safeText(
          value.customData?.serverResponse ?? value.serverResponse, 1500
        ),
        fileType: safeText(file?.type, 128),
        fileExtension: safeText(file?.name.split('.').pop()?.toLowerCase(), 20),
        fileSize: file?.size ?? 0,
        elapsedMs,
        online: browser?.onLine ?? null,
        userAgent: safeText(browser?.userAgent, 512),
      };
      void this.afs.collection('investigationMediaErrors').add(record)
        .catch((loggingError) => {
          console.error('Feedback media error log could not be saved:', loggingError);
        });
    } catch (loggingError) {
      console.error('Feedback media error log could not be prepared:', loggingError);
    }
  }

  deleteUploadedFile(path: string): Promise<void> {
    return firstValueFrom(this.storage.ref(path).delete()).then(() => undefined);
  }
  updateEmployeeAttendance(attendance: any, employeeId: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employeeId}`
    );
    const data = {
      attendance: attendance,
    };
    return employeeRef.set(data, { merge: true });
  }
  // In your data service (e.g., data.service.ts)
  updateEmployeeAttendanceForUser(
    attendance: any,
    employeeId: string,
    userId: string
  ) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${userId}/employees/${employeeId}`
    );
    const data = { attendance: attendance };
    return employeeRef.set(data, { merge: true });
  }

  /** ===== Scalable structure ===== */

  private attendanceDoc(userId: string, employeeId: string, dateISO: string) {
    return this.afs.doc(
      `users/${userId}/employees/${employeeId}/attendance/${dateISO}`
    );
  }

  setAttendanceEntry(
    userId: string,
    employeeId: string,
    dateISO: string,
    status: 'P' | 'A' | 'L' | 'N',
    dateLabel: string,
    createdBy: string
  ) {
    const ref = this.attendanceDoc(userId, employeeId, dateISO);
    const payload = {
      status,
      dateISO,
      dateLabel,
      createdAt: new Date(),
      createdBy,
    };
    return ref.set(payload, { merge: true });
  }

  async uploadAttendanceAttachment(
    file: File,
    employeeId: string,
    userId: string,
    dateISO: string,
    uploaderId: string,
    dateLabel: string,
    functions?: AngularFireFunctions,
    options: AttendanceAttachmentUploadOptions = {}
  ): Promise<AttendanceAttachment> {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
    const path = `attendance_proofs/${userId}/${employeeId}/${dateISO}/${Date.now()}.${ext}`;
    let url = '';

    let uploadError: unknown = null;
    const timeoutMs = Math.max(15_000, options.timeoutMs ?? 90_000);

    try {
      options.onPhase?.('uploading');
      const uploadTask: any = this.storage.upload(path, file, {
        contentType: file.type || undefined,
        customMetadata: { userId, employeeId, dateISO, dateLabel, uploaderId },
      });
      options.onTask?.(uploadTask);
      const progressSubscription = uploadTask.percentageChanges
        ? uploadTask.percentageChanges().subscribe((percentage: number) => {
            if (Number.isFinite(percentage)) {
              options.onProgress?.(Math.max(0, Math.min(100, percentage)));
            }
          })
        : null;
      let timedOut = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          Promise.resolve(uploadTask.cancel?.()).catch(() => undefined);
          reject({
            code: 'storage/retry-limit-exceeded',
            message: "Le téléversement de la photo a dépassé le délai prévu.",
          });
        }, timeoutMs);
      });

      try {
        const snapshot: any = await Promise.race([
          Promise.resolve(uploadTask),
          timeout,
        ]);
        url = await snapshot.ref.getDownloadURL();
        options.onProgress?.(100);
      } catch (error) {
        if (timedOut) {
          throw {
            code: 'storage/retry-limit-exceeded',
            message: "Le téléversement de la photo a dépassé le délai prévu.",
          };
        }
        throw error;
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        progressSubscription?.unsubscribe();
        options.onTask?.(null);
      }
    } catch (error) {
      uploadError = error;
      if (!functions) {
        throw error;
      }
      if (!isRetryableStorageError(error)) {
        throw error;
      }

      options.onPhase?.('recovering');
      let recovered = await recoverClientPhotoUpload(functions, error, path);
      if (!recovered) {
        try {
          // Attendance images are prepared below 500 KB. Sending that small
          // payload through the already-authenticated callable channel avoids
          // another ten-minute Firebase Storage retry window on unstable iOS
          // and Congo mobile connections.
          recovered = await uploadClientPhotoThroughServer(
            functions,
            path,
            file,
            Math.min(3_000_000, Math.max(600_000, Math.ceil(file.size / 10)))
          );
        } catch (serverError) {
          console.error('Attendance photo server fallback failed:', serverError);
          recovered = await recoverClientPhotoUpload(functions, error, path);
        }
      }
      if (!recovered) {
        throw uploadError;
      }
      url = recovered.downloadURL;
      options.onProgress?.(100);
    }

    return {
      url,
      path,
      size: file.size,
      contentType: file.type || 'application/octet-stream',
      uploadedAt: Date.now(), // ⟵ change from ISO string to number
      uploaderId,
    };
  }

  async verifyAttendancePhoto(
    functions: AngularFireFunctions,
    employeeId: string,
    dateISO: string,
    storagePath: string
  ): Promise<AttendancePhotoVerificationResult> {
    const callable = functions.httpsCallable('verifyAttendancePhoto');
    const result = await firstValueFrom(
      callable({ employeeId, dateISO, storagePath })
    );
    const value = result as AttendancePhotoVerificationResult;
    if (
      !value?.verificationId ||
      (value.verdict !== 'clear' && value.verdict !== 'duplicate')
    ) {
      throw new Error("La réponse de vérification de la photo est invalide.");
    }
    return value;
  }

  async finalizeVerifiedAttendance(
    functions: AngularFireFunctions,
    input: {
      employeeId: string;
      dateISO: string;
      dateLabel: string;
      requestedStatus: 'P' | 'A' | 'L' | 'N' | 'F';
      verificationId: string;
      auditMetadata?: Record<string, any>;
    }
  ): Promise<FinalizedAttendancePhotoResult> {
    const callable = functions.httpsCallable('finalizeVerifiedAttendance');
    const result = await firstValueFrom(callable(input));
    const value = result as FinalizedAttendancePhotoResult;
    if (!value?.attachment || !['P', 'A', 'L', 'N', 'F'].includes(value.status)) {
      throw new Error("La réponse d'enregistrement de présence est invalide.");
    }
    return value;
  }

  addAttendanceAttachmentDoc(
    userId: string,
    employeeId: string,
    dateISO: string,
    attachment: AttendanceAttachment
  ) {
    const ref = this.attendanceDoc(userId, employeeId, dateISO)
      .collection('attachments')
      .doc(); // autoId
    return ref.set(attachment);
  }

  /**
   * Finalize every Firestore representation of photo attendance in one atomic
   * commit. The Storage upload must already have completed before this method
   * is called. A failed commit therefore cannot leave a visible attendance
   * status without its attachment document.
   */
  async finalizeAttendanceWithAttachment(
    userId: string,
    employeeId: string,
    dateISO: string,
    status: 'P' | 'A' | 'L' | 'N' | 'F',
    dateLabel: string,
    createdBy: string,
    attachment: AttendanceAttachment & Record<string, any>,
    retryDelaysMs: number[] = [350, 1000]
  ): Promise<void> {
    const storageName =
      attachment.path.split('/').pop() || `${dateISO}-attendance-proof`;
    const attachmentId = storageName
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 500);

    const commit = async () => {
      const employeeRef = this.afs.firestore.doc(
        `users/${userId}/employees/${employeeId}`
      );
      const dayRef = this.afs.firestore.doc(
        `users/${userId}/employees/${employeeId}/attendance/${dateISO}`
      );
      const attachmentRef = this.afs.firestore.doc(
        `users/${userId}/employees/${employeeId}/attendance/${dateISO}/attachments/${attachmentId}`
      );
      const batch = this.afs.firestore.batch();

      batch.set(
        employeeRef,
        {
          attendance: { [dateLabel]: status },
          attendanceAttachments: { [dateLabel]: attachment },
        },
        { merge: true }
      );
      batch.set(
        dayRef,
        {
          status,
          dateISO,
          dateLabel,
          createdAt: new Date(),
          createdBy,
          proofState: 'ready',
          attachmentId,
          proof: attachment,
        },
        { merge: true }
      );
      batch.set(attachmentRef, attachment, { merge: true });

      await batch.commit();
    };

    for (let attempt = 0; ; attempt += 1) {
      try {
        await commit();
        return;
      } catch (error) {
        if (
          attempt >= retryDelaysMs.length ||
          !this.isRetryableAttendanceCommitError(error)
        ) {
          throw error;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, retryDelaysMs[attempt])
        );
      }
    }
  }

  private isRetryableAttendanceCommitError(error: unknown): boolean {
    const rawCode = String((error as { code?: unknown } | null)?.code || '');
    const code = rawCode.replace(/^firestore\//, '');
    return new Set([
      'aborted',
      'cancelled',
      'deadline-exceeded',
      'internal',
      'resource-exhausted',
      'unavailable',
      'unknown',
    ]).has(code);
  }
  // DataService
  updateAttendanceKey(
    userId: string,
    employeeId: string,
    label: string,
    status: 'P' | 'A' | 'L' | 'N' | 'V' | 'VP'
  ) {
    const ref = this.afs.doc(`users/${userId}/employees/${employeeId}`);
    return ref.update({ [`attendance.${label}`]: status });
  }

  clearAttendanceKey(userId: string, employeeId: string, label: string) {
    const ref = this.afs.doc(`users/${userId}/employees/${employeeId}`);
    return ref.update({
      [`attendance.${label}`]: firebase.firestore.FieldValue.delete(),
    });
  }

  // NEW: write parallel map attendanceAttachments[date] = attachment
  updateEmployeeAttendanceAttachment(
    employeeId: string,
    userId: string,
    date: string,
    attachment: any
  ) {
    const employeeRef: AngularFirestoreDocument = this.afs.doc(
      `users/${userId}/employees/${employeeId}`
    );
    // Merge nested map (Firestore merges nested objects on set with merge:true)
    const payload = {
      attendanceAttachments: {
        [date]: attachment,
      },
    };
    return employeeRef.set(payload, { merge: true });
  }

  updateEmployeeAttendanceRejection(attendance: any, employeeId: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employeeId}`
    );

    // Use update instead of set
    return employeeRef
      .update({ attendance })
      .then(() => {
        console.log('Attendance successfully updated in the database.');
      })
      .catch((error) => {
        console.error('Error updating attendance in the database:', error);
      });
  }
  updateEmployeeNumberOfVacationRequest(vR: string, employeeId: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employeeId}`
    );
    const data = {
      vacationRequestNumberOfDays: vR,
    };
    return employeeRef.set(data, { merge: true });
  }
  updateEmployeeNumberOfAcceptedVacation(vA: string, employeeId: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employeeId}`
    );
    const data = {
      vacationAcceptedNumberOfDays: vA,
    };
    return employeeRef.set(data, { merge: true });
  }

  addCertificateData(certificate: Certificate[], certificateId: string) {
    const certificateref: AngularFirestoreDocument<any> = this.afs.doc(
      `certificate/${certificateId}`
    );
    const data = {
      certificate: certificate,
    };
    return certificateref.set(data, { merge: true });
  }

  updateEmployeePaymentPictureData(employee: Employee) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );
    console.log(
      'current picture path being added to database',
      employee.paymentsPicturePath
    );
    const data = {
      paymentsPicturePath: employee.paymentsPicturePath,
    };
    return this.writePayrollAtSigningLocation(employeeRef, data);
  }
  addPaymentToEmployee(employee: Employee, context: string = '', earnedMonthKey?: string) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );

    const baseKey = this.time.todaysDate();
    const uniqueStamp = Date.now().toString();
    const safeContext = (context || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '-');
    const keyParts = [baseKey, uniqueStamp];
    if (safeContext) {
      keyParts.push(safeContext);
    }
    const paymentKey = keyParts.join('-');

    const data: Partial<Employee> = {
      payments: {
        [paymentKey]: `${employee.salaryPaid}`,
      },
    };
    if (safeContext === 'paiement' || safeContext === 'payment') {
      data.paymentPeriods = {
        [paymentKey]: parsePayrollPeriod(earnedMonthKey)?.key ||
          parsePayrollPeriod(employee.paymentConfiguredMonthKey)?.key || defaultPayrollPeriod().key,
      };
    }
    return this.writePayrollAtSigningLocation(employeeRef, data);
  }
  updateEmployeePaymentCode(employee: Employee) {
    // Implement the logic to update the employee's payment code
    // For example, you might send a request to a server
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );
    const data = {
      paymentCode: employee.paymentCode,
    };
    return employeeRef.set(data, { merge: true });
  }
  // In data.service.ts (or wherever):
  updateEmployeeReceiptsField(employee: Employee) {
    const docRef = this.afs.doc<Employee>(
      `users/${this.auth.currentUser.uid}/employees/${employee.uid}`
    );
    // or `users/${this.auth.currentUser.uid}/employees/${employee.uid}`, depending on your structure
    return this.writeEmployeeLedgerFields(docRef, { receipts: employee.receipts });
  }

  async atomicClientCardAndUserUpdate(
    clientCard: Card,
    deposit: string,
    eventType: Extract<
      CardLifecycleEventType,
      'deposit' | 'partial_withdrawal'
    > = 'deposit'
  ) {
    // Document references
    const clientCardRef = this.afs.doc<Card>(
      `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}`
    ).ref;

    const userRef = this.afs.doc<User>(
      `users/${this.auth.currentUser.uid}`
    ).ref;

    // Exactly the same data you normally set in each separate call:
    const cardData = {
      amountPaid: clientCard.amountPaid,
      numberOfPaymentsMade: clientCard.numberOfPaymentsMade,
      payments: clientCard.payments,
      ...(clientCard.depositCount !== undefined
        ? { depositCount: clientCard.depositCount }
        : {}),
    };

    const date = this.time.todaysDateMonthDayYear();
    const depot = this.computeDailyCardPayments(date, deposit);
    const userData = {
      cardsMoney: (
        Number(this.auth.currentUser.cardsMoney) + Number(deposit)
      ).toString(),
      dailyCardPayments: {
        [date]: `${depot}`,
      },
    };

    // 2. Build a single Firestore WriteBatch
    const batch = this.afs.firestore.batch();
    const eventRef = this.afs
      .collection(
        `users/${this.auth.currentUser.uid}/cards/${clientCard.uid}/events`
      )
      .doc().ref;
    const cardTotalAfter = Number(clientCard.amountPaid) || 0;
    const cardTotalBefore = cardTotalAfter - Number(deposit || 0);
    const event = buildCardLifecycleEvent(clientCard, eventType, {
      amount: Math.abs(Number(deposit) || 0),
      cardTotalBefore,
      cardTotalAfter,
      depositCount:
        clientCard.depositCount !== undefined
          ? Number(clientCard.depositCount) || 0
          : countPositiveCardDeposits(clientCard.payments),
      occurredDateKey: this.time.todaysDate(),
      createdByUid: this.auth.currentUser.uid || '',
      source:
        eventType === 'deposit' ? 'payment-card' : 'remove-card',
    });

    // 3. Enqueue our two .set() operations
    batch.set(clientCardRef, cardData, { merge: true });
    batch.set(userRef, userData, { merge: true });
    batch.set(eventRef, event);

    // 4. Commit the batch atomically
    return batch.commit();
  }

  updateUserInfoForClientCardPayment(deposit: string) {
    let date = this.time.todaysDateMonthDayYear();
    let depot: any = this.computeDailyCardPayments(date, deposit);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );

    const data = {
      cardsMoney: (
        Number(this.auth.currentUser.cardsMoney) + Number(deposit)
      ).toString(),
      dailyCardPayments: {
        [date]: `${depot}`,
      },
    };
    return userRef.set(data, { merge: true });
  }

  updateUserInfoForClientCardReturnMoney(amountToGiveBack: string) {
    let date = this.time.todaysDateMonthDayYear();
    let depot: any = this.computeDailyCardReturns(date, amountToGiveBack);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );

    const data = {
      cardsMoney: (
        Number(this.auth.currentUser.cardsMoney) - Number(amountToGiveBack)
      ).toString(),
      dailyCardReturns: {
        [date]: `${depot}`,
      },
    };
    return userRef.set(data, { merge: true });
  }

  updateUserInfoForClientCardRequestReturnMoney(
    amountToGiveBack: string,
    client: Card
  ) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    let request: any = this.computeDailyMoneyRequests(
      client.requestDate!,
      amountToGiveBack
    );

    const data = {
      dailyMoneyRequests: {
        [client.requestDate!]: `${request}`,
      },
    };
    return userRef.set(data, { merge: true });
  }
  updateUserInfoForClientPayment(
    client: Client,
    savings: string,
    date: string,
    payment: string
  ) {
    let reimburse: any = this.computeDailyReimbursement(date, payment);
    let save: any = this.computeDailySaving(date, savings);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );

    const data = {
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(savings)
      ).toString(),
      dailyReimbursement: {
        [date]: `${reimburse}`,
      },
      // Keep source tracking on the same write. A zero value marks this day as
      // direct-only, so the dashboard never needs a legacy client-history scan.
      dailySavingsToPayment: {
        [date]: `${
          this.auth.currentUser.dailySavingsToPayment?.[date] ?? 0
        }`,
      },
      dailySaving: {
        [date]: `${save}`,
      },
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(savings) +
        Number(payment)
      ).toString(),
      totalDebtLeft: (
        Number(this.auth.currentUser.totalDebtLeft) - Number(payment)
      ).toString(),
    };
    return userRef.set(data, { merge: true });
  }
  updateUserInfoForClientDeposit(
    client: Client,
    savings: string,
    date: string
  ) {
    let save: any = this.computeDailySaving(date, savings);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );

    const data = {
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(savings)
      ).toString(),

      dailySaving: {
        [date]: `${save}`,
      },
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) + Number(savings)
      ).toString(),
    };
    return userRef.set(data, { merge: true });
  }

  updateUserInfoForClientRequestSavingsWithdrawal(
    client: Client,
    withdrawal: string
  ) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    let request: any = this.computeDailyMoneyRequests(
      client.requestDate!,
      withdrawal
    );

    const data = {
      dailyMoneyRequests: {
        [client.requestDate!]: `${request}`,
      },
    };
    return userRef.set(data, { merge: true });
  }

  updateClientCreditScoreBulk(clients: Client[]) {
    const batch: any = this.afs.firestore.batch();

    clients.forEach((client) => {
      const clientRef: AngularFirestoreDocument<Client> = this.afs.doc(
        `users/${this.auth.currentUser.uid}/clients/${client.uid}`
      );
      const data = {
        creditScore: '50',
      };
      batch.set(clientRef.ref, data, { merge: true });
    });

    return batch
      .commit()
      .then(() => {
        console.log('Batch update successful');
      })
      .catch((error: any) => {
        console.error('Batch update failed: ', error);
      });
  }
  updateUserInfoForClientSavingsWithdrawal(client: Client, withdrawal: string) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    let date = this.time.todaysDateMonthDayYear();
    // sdd tje minus to mark withdrawal
    let save: any = this.computeDailySavingReturn(date, `${withdrawal}`);
    const data = {
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) - Number(withdrawal)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - Number(withdrawal)
      ).toString(),
      dailySavingReturns: {
        [date]: `${save}`,
      },
    };
    return userRef.set(data, { merge: true });
  }

  UpdateUserInfoForCancelingdRegisteredClient(client: Client) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    let date = this.time.todaysDateMonthDayYear();
    let save: any = this.computeDailySavingReturn(date, `${client.savings}`);
    let total: number =
      Number(client.applicationFee) +
      Number(client.membershipFee) +
      Number(client.savings);
    let totalFees: number =
      Number(client.applicationFee) + Number(client.membershipFee);
    let Total = this.computeDailyFeesReturn(date, totalFees.toString());
    const requestType = client.requestType?.toLowerCase();
    const amountToRelease = isLoanBudgetExempt(client)
      ? 0
      : this.finiteNumberOrZero(
          requestType === 'lending'
            ? client.requestAmount
            : client.previouslyRequestedAmount
        );
    const data = {
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - total
      ).toString(),
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) - Number(client.savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) -
        (Number(client.applicationFee) + Number(client.membershipFee))
      ).toString(),
      dailySavingReturns: {
        [date]: `${save}`,
      },
      monthBudgetPending: (
        Math.max(
          0,
          this.finiteNumberOrZero(
            this.auth.currentUser.monthBudgetPending
          ) - amountToRelease
        )
      ).toString(),
      dailyFeesReturns: {
        [date]: `${Total}`,
      },
    };

    return userRef.set(data, { merge: true });
  }

  updateUserInfoForClientNewDebtCycle(
    client: Client,
    savings: string,
    date: string
  ) {
    let dailyLending: any = this.computeDailyLending(client, date);
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, savings);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      amountLended: (
        Number(this.auth.currentUser.amountLended) + Number(client.loanAmount!)
      ).toString(),
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) +
        Number(client.membershipFee) +
        Number(client.applicationFee)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(client.membershipFee) +
        Number(savings) +
        Number(client.applicationFee) -
        Number(client.loanAmount)
      ).toString(),
      projectedRevenue: (
        Number(this.auth.currentUser.projectedRevenue) +
        Number(client.amountToPay)
      ).toString(),
      dailyLending: { [date]: `${dailyLending}` },
      dailySaving: {
        [date]: `${save}`,
      },
      feesData: { [date]: `${dailyFees}` },
      totalDebtLeft: (
        Number(this.auth.currentUser.totalDebtLeft) + Number(client.amountToPay)
      ).toString(),
    };
    return userRef.set(data, { merge: true });
  }

  updateUserInfoForRegisterClientNewDebtCycle(
    client: Client,
    savings: string,
    date: string
  ) {
    console.log(' the savings being added', savings);
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, savings);
    let request: any = this.computeDailyMoneyRequests(
      client.requestDate!,
      client.requestAmount!
    );
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) +
        Number(client.membershipFee) +
        Number(client.applicationFee)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(client.membershipFee) +
        Number(savings) +
        Number(client.applicationFee)
      ).toString(),
      dailySaving: {
        [date]: `${save}`,
      },
      dailyMoneyRequests: {
        [client.requestDate!]: `${request}`,
      },
      // ADDED CHECK FOR CREDIT SCORE >= 70
      monthBudgetPending:
        isLoanBudgetExempt(client)
          ? this.finiteNumberOrZero(
              this.auth.currentUser.monthBudgetPending
            ).toString() // best clients do not change the budget
          : (
              this.finiteNumberOrZero(
                this.auth.currentUser.monthBudgetPending
              ) + this.budgetedRequestAmount(client)
            ).toString(),

      feesData: { [date]: `${dailyFees}` },
    };
    return userRef.set(data, { merge: true });
  }
  public async updateUserInfoForRegisterClientNewDebtCycleOfflineSafe(
    client: Client,
    addedSavings: number,
    todayApp: string
  ): Promise<void> {
    const uid = this.auth.currentUser.uid;
    const doc = this.afs.doc(`users/${uid}`); // AngularFirestoreDocument
    const inc = firebase.firestore.FieldValue.increment;

    await this.afs.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(doc.ref); // native DocumentReference
      const d = snap.data() as User;

      const toNum = (value: unknown) => this.finiteNumberOrZero(value);

      const feesInc =
        Number(client.membershipFee) + Number(client.applicationFee);

      const newClientsSavings = toNum(d.clientsSavings) + addedSavings;
      const newFees = toNum(d.fees) + feesInc;
      const newMoneyInHands = toNum(d.moneyInHands) + feesInc + addedSavings;
      const newMonthBudgetPending =
        toNum(d.monthBudgetPending) +
        this.budgetedRequestAmount(client);

      /* helper to bump nested‑map strings */
      const bump = (
        map: { [k: string]: string } | undefined,
        key: string,
        inc: number
      ) =>
        Object.assign({}, map, {
          [key]: (toNum(map?.[key]) + inc).toString(),
        });

      tx.update(doc.ref, {
        clientsSavings: newClientsSavings.toString(),
        fees: newFees.toString(),
        moneyInHands: newMoneyInHands.toString(),
        monthBudgetPending: newMonthBudgetPending.toString(),

        dailySaving: bump(d.dailySaving, todayApp, addedSavings),
        dailyMoneyRequests: bump(
          d.dailyMoneyRequests,
          client.requestDate!,
          Number(client.requestAmount)
        ),
        feesData: bump(d.feesData, todayApp, feesInc),
      });
    });
  }
  updateUserInfoForRegisterClientRequestUpdate(
    client: Client,
    savings: string,
    date: string,
    previousRequestAmount?: unknown
  ) {
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, savings);
    let request: any = this.computeDailyMoneyRequests(
      client.requestDate!,
      client.requestAmount!
    );
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      dailyMoneyRequests: {
        [client.requestDate!]: `${request}`,
      },
      monthBudgetPending: isLoanBudgetExempt(client)
        ? this.finiteNumberOrZero(
            this.auth.currentUser.monthBudgetPending
          ).toString()
        : Math.max(
            0,
            this.finiteNumberOrZero(
              this.auth.currentUser.monthBudgetPending
            ) -
              this.finiteNumberOrZero(previousRequestAmount) +
              this.budgetedRequestAmount(client)
          ).toString(),
    };
    return userRef.set(data, { merge: true });
  }
  updateUserInforForRegisterClientToFullClient(client: Client, date: string) {
    let dailyLending: any = this.computeDailyLending(client, date);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      amountLended: (
        Number(this.auth.currentUser.amountLended) + Number(client.loanAmount!)
      ).toString(),

      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) - Number(client.loanAmount)
      ).toString(),
      projectedRevenue: (
        Number(this.auth.currentUser.projectedRevenue) +
        Number(client.amountToPay)
      ).toString(),
      dailyLending: { [date]: `${dailyLending}` },
      totalDebtLeft: (
        Number(this.auth.currentUser.totalDebtLeft) + Number(client.amountToPay)
      ).toString(),
      // ADDED CHECK FOR CREDIT SCORE >= 70
      monthBudget:
        Number(client.creditScore) >= 70
          ? this.auth.currentUser.monthBudget // skip updating
          : (
              Number(this.auth.currentUser.monthBudget) -
              Number(client.loanAmount)
            ).toString(),
      // ADDED CHECK FOR CREDIT SCORE >= 70
      monthBudgetPending:
        isLoanBudgetExempt(client)
          ? this.finiteNumberOrZero(
              this.auth.currentUser.monthBudgetPending
            ).toString() // best clients do not change the budget
          : (
              Math.max(
                0,
                this.finiteNumberOrZero(
                  this.auth.currentUser.monthBudgetPending
                ) - this.budgetedRequestAmount(client)
              )
            ).toString(),
    };
    return userRef.set(data, { merge: true });
  }

  updateUserInfoForNewClient(client: Client, date: string) {
    let dailyLending: any = this.computeDailyLending(client, date);
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, client.savings!);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      numberOfClients: (
        Number(this.auth.currentUser.numberOfClients) + 1
      ).toString(),
      amountLended: (
        Number(this.auth.currentUser.amountLended) + Number(client.loanAmount!)
      ).toString(),
      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(client.savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) +
        Number(client.membershipFee) +
        Number(client.applicationFee)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(client.membershipFee) +
        Number(client.savings) +
        Number(client.applicationFee) -
        Number(client.loanAmount)
      ).toString(),
      projectedRevenue: (
        Number(this.auth.currentUser.projectedRevenue) +
        Number(client.amountToPay)
      ).toString(),
      dailyLending: { [date]: `${dailyLending}` },
      dailySaving: {
        [date]: `${save}`,
      },
      feesData: { [date]: `${dailyFees}` },
      totalDebtLeft: (
        Number(this.auth.currentUser.totalDebtLeft) + Number(client.amountToPay)
      ).toString(),
    };

    return userRef.set(data, { merge: true });
  }

  updateUserInfoForNewClientSavings(client: Client, date: string) {
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, client.savings!);
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      numberOfClients: (
        Number(this.auth.currentUser.numberOfClients) + 1
      ).toString(),

      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(client.savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) +
        Number(client.membershipFee) +
        Number(client.applicationFee)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(client.membershipFee) +
        Number(client.savings) +
        Number(client.applicationFee)
      ).toString(),
      projectedRevenue: (
        Number(this.auth.currentUser.projectedRevenue) +
        Number(client.amountToPay)
      ).toString(),
      dailySaving: {
        [date]: `${save}`,
      },
      feesData: { [date]: `${dailyFees}` },
    };

    return userRef.set(data, { merge: true });
  }
  async batchUpdateVitalStatus(
    clients: Client[],
    status: string
  ): Promise<void> {
    const batch = this.afs.firestore.batch();

    for (const client of clients) {
      const docRef = this.afs.doc(
        `users/${this.auth.currentUser.uid}/clients/${client.uid}`
      ).ref;
      batch.set(docRef, { vitalStatus: status }, { merge: true });
    }
    // Commit once
    await batch.commit();
  }

  updateUserInfoForRegisterClient(client: Client, date: string) {
    // let dailyLending: any = this.computeDailyLending(client, date);
    let dailyFees: any = this.computeDailyFees(client, date);
    let save: any = this.computeDailySaving(date, client.savings!);
    let request: any = this.computeDailyMoneyRequests(
      client.requestDate!,
      client.requestAmount!
    );
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      numberOfClients: (
        Number(this.auth.currentUser.numberOfClients) + 1
      ).toString(),

      clientsSavings: (
        Number(this.auth.currentUser.clientsSavings) + Number(client.savings)
      ).toString(),
      fees: (
        Number(this.auth.currentUser.fees) +
        Number(client.membershipFee) +
        Number(client.applicationFee)
      ).toString(),
      moneyInHands: (
        Number(this.auth.currentUser.moneyInHands) +
        Number(client.membershipFee) +
        Number(client.savings) +
        Number(client.applicationFee)
      ).toString(),
      dailySaving: {
        [date]: `${save}`,
      },
      dailyMoneyRequests: {
        [client.requestDate!]: `${request}`,
      },
      monthBudgetPending: (
        this.finiteNumberOrZero(this.auth.currentUser.monthBudgetPending) +
        this.budgetedRequestAmount(client)
      ).toString(),

      // dailyLending: { [date]: `${dailyLending}` },
      feesData: { [date]: `${dailyFees}` },
    };

    return userRef.set(data, { merge: true });
  }

  updateUserInfoForNewCardClient(card: Card) {
    let date = this.time.todaysDateMonthDayYear();
    let depot: any = this.computeDailyCardPayments(date, card.amountToPay!);
    let benefit: any = this.computeDailyCardBenefits(date, card.amountToPay!);
    let cMoney =
      this.auth.currentUser.cardsMoney === undefined
        ? '0'
        : this.auth.currentUser.cardsMoney;
    let cClients =
      this.auth.currentUser.numberOfCardClients === undefined
        ? '0'
        : this.auth.currentUser.numberOfCardClients;
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );

    const data = {
      numberOfCardClients: (Number(cClients) + 1).toString(),
      dailyCardPayments: { [date]: `${depot}` },
      dailyCardBenefits: { [date]: `${benefit}` },
      cardsMoney: (Number(cMoney) + Number(card.amountPaidToday)).toString(),
    };

    return userRef.set(data, { merge: true });
  }

  updateUserInfoForNewCardCycleClient(card: Card) {
    let date = this.time.todaysDateMonthDayYear();
    let depot: any = this.computeDailyCardPayments(date, card.amountToPay!);
    let benefit: any = this.computeDailyCardBenefits(date, card.amountToPay!);
    let cMoney =
      this.auth.currentUser.cardsMoney === undefined
        ? '0'
        : this.auth.currentUser.cardsMoney;

    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    console.log('cmoney, ', cMoney);
    console.log('amount paid today', card.amountToPay);
    const data = {
      dailyCardPayments: { [date]: `${depot}` },
      cardsMoney: (Number(cMoney) + Number(card.amountToPay)).toString(),
      dailyCardBenefits: { [date]: `${benefit}` },
    };

    return userRef.set(data, { merge: true });
  }

  computeAmountToPay(interestRate: string, loanAmount: string) {
    const amount = (1 + Number(interestRate) * 0.01) * Number(loanAmount);
    // Round to the nearest whole number
    const roundedAmount = Math.round(amount);

    return roundedAmount.toString();
  }

  computeDailyReimbursement(date: string, payment: string) {
    let reimburse: any = '';
    if (this.auth.currentUser.dailyReimbursement[`${date}`] === undefined) {
      reimburse = payment;
    } else {
      reimburse =
        Number(this.auth.currentUser.dailyReimbursement[`${date}`]) +
        Number(payment);
    }
    return reimburse;
  }
  computeDailySavingsToPayment(date: string, payment: string) {
    const existing = this.auth.currentUser.dailySavingsToPayment?.[date];
    if (existing === undefined) {
      return payment;
    }
    return Number(existing) + Number(payment);
  }
  computeDailySaving(date: string, saving: string) {
    let save: any = '';
    if (this.auth.currentUser.dailySaving[`${date}`] === undefined) {
      save = saving;
    } else {
      save =
        Number(this.auth.currentUser.dailySaving[`${date}`]) + Number(saving);
    }
    return save;
  }
  computeDailySavingReturn(date: string, saving: string) {
    let save: any = '';
    if (this.auth.currentUser.dailySavingReturns[`${date}`] === undefined) {
      save = saving;
    } else {
      save =
        Number(this.auth.currentUser.dailySavingReturns[`${date}`]) +
        Number(saving);
    }
    return save;
  }
  computeDailyFeesReturn(date: string, total: string) {
    let Total: any = '';
    if (this.auth.currentUser.dailyFeesReturns[`${date}`] === undefined) {
      Total = total;
    } else {
      Total =
        Number(this.auth.currentUser.dailyFeesReturns[`${date}`]) +
        Number(total);
    }
    return Total;
  }
  computeDailyMoneyRequests(date: string, request: string) {
    let mRequest: any = '';
    if (this.auth.currentUser.dailyMoneyRequests[`${date}`] === undefined) {
      mRequest = request;
    } else {
      mRequest =
        Number(this.auth.currentUser.dailyMoneyRequests[`${date}`]) +
        Number(request);
    }
    return mRequest;
  }
  computeDailyCardPayments(date: string, payment: string) {
    let deposit: any = '';
    if (
      this.auth.currentUser.dailyCardPayments === undefined ||
      this.auth.currentUser.dailyCardPayments[`${date}`] === undefined
    ) {
      deposit = payment;
    } else {
      deposit =
        Number(this.auth.currentUser.dailyCardPayments[`${date}`]) +
        Number(payment);
    }
    return deposit;
  }
  computeDailyCardBenefits(date: string, payment: string) {
    let benefit: any = '';
    if (
      this.auth.currentUser.dailyCardBenefits === undefined ||
      this.auth.currentUser.dailyCardBenefits[`${date}`] === undefined
    ) {
      benefit = payment;
    } else {
      benefit =
        Number(this.auth.currentUser.dailyCardBenefits[`${date}`]) +
        Number(payment);
    }
    return benefit;
  }
  computeDailyCardReturns(date: string, payment: string) {
    let pReturn: any = '';
    if (
      this.auth.currentUser.dailyCardReturns === undefined ||
      this.auth.currentUser.dailyCardReturns[`${date}`] === undefined
    ) {
      pReturn = payment;
    } else {
      pReturn =
        Number(this.auth.currentUser.dailyCardReturns[`${date}`]) +
        Number(payment);
    }
    return pReturn;
  }

  computeDailyLending(client: Client, date: string) {
    let lending: any = '';
    if (this.auth.currentUser.dailyLending[`${date}`] === undefined) {
      lending = client.loanAmount;
    } else {
      lending =
        Number(this.auth.currentUser.dailyLending[`${date}`]) +
        Number(client.loanAmount);
    }
    return lending;
  }
  computeDailyFees(client: Client, date: string) {
    let fees: any = '';
    if (this.auth.currentUser.feesData[`${date}`] === undefined) {
      fees = Number(client.membershipFee) + Number(client.applicationFee);
    } else {
      fees =
        Number(this.auth.currentUser.feesData[`${date}`]) +
        Number(client.membershipFee) +
        Number(client.applicationFee);
    }
    return fees;
  }

  numbersValid(...args: string[]): boolean {
    // Check if any of the arguments is not a number or is a negative number
    for (const arg of args) {
      const num = Number(arg);
      if (isNaN(num) || num < 0) {
        return false;
      }
    }

    // If none of the arguments is invalid, return true
    return true;
  }
  removeDuplicates(payments: any[]): any[] {
    const uniquePayments = payments.filter(
      (value, index, self) =>
        index ===
        self.findIndex(
          (t) =>
            t.trackingId === value.trackingId &&
            t.amount === value.amount &&
            t.time === value.time
        )
    );
    return uniquePayments;
  }
  setLocation(location: LocationCoordinates) {
    const userRef: AngularFirestoreDocument<User> = this.afs.doc(
      `users/${this.auth.currentUser.uid}`
    );
    const data = {
      locationCoordinates: location,
    };
    return userRef.set(data, { merge: true });
  }
  didClientStartThisWeek(client: Client) {
    const convertToDateCompatibleFormat = (dateStr: string) => {
      const [month, day, year] = dateStr.split('-');
      return `${year}/${month}/${day}`;
    };

    const oneWeekAgo = new Date();
    // watch out for this one. I am not sure. whether it is 7 so I put 6 just in case.
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 6);

    const formattedDebtCycleStartDate = convertToDateCompatibleFormat(
      client.debtCycleStartDate!
    );
    const debtCycleStartDate = new Date(formattedDebtCycleStartDate);

    if (debtCycleStartDate > oneWeekAgo) {
      return false;
    }

    return true;
  }

  async startUpload(
    event: FileList,
    currentPath: string,
    employeeId: string,
    field: string
  ) {
    const file = event?.item(0);
    console.log(' current file data', file);

    if (file) {
      if (!this.allowedMimeTypes.includes(file.type)) {
        console.log('unsupported file type');
        return;
      }

      // Proceed with file processing
      console.log('File is supported:', file);
      // Your file handling logic here
      if (file?.size >= 10000000) {
        console.log('the file is too big');
        alert('The picture is too big. It should be less than 5MB');
        return;
      }
    }
    // the file should not be larger than 10MB

    const path = currentPath;

    // the main task
    console.log('the path', path);

    // this.task = await this.storage.upload(path, file);
    const uploadTask = await this.storage.upload(path, file);
    this.url = await uploadTask.ref.getDownloadURL();
    uploadTask.totalBytes;
    // console.log('the download url', this.url);
    const avatar = {
      path: path,
      downloadURL: this.url,
      size: uploadTask.totalBytes.toString(),
    };

    await this.updateEmployeeField(employeeId, field, this.url);
    this.router.navigate(['/home']);
    return this.url;
  }

  updateEmployeeField(employeeId: string, field: string, value: any) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${this.auth.currentUser.uid}/employees/${employeeId}`
    );

    const data = {
      [field]: value, // Dynamically set the field and value
    };

    if (hasPayrollLedgerFields(data)) return this.writeEmployeeLedgerFields(employeeRef, data);
    return employeeRef.set(data, { merge: true });
  }

  updateEmployeeFieldsForUser(
    userId: string,
    employeeId: string,
    fields: Partial<Employee>
  ) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${userId}/employees/${employeeId}`
    );

    if (fields.paymentConfiguredMonthKey !== undefined) {
      return this.savePayrollConfiguration(employeeRef, fields).then(() => undefined);
    }
    if (hasPayrollLedgerFields(fields)) return this.writeEmployeeLedgerFields(employeeRef, fields);
    return employeeRef.set(fields, { merge: true });
  }

  updateEmployeeTopLevelFieldsForUser(
    userId: string,
    employeeId: string,
    fields: Partial<Employee>
  ) {
    const employeeRef: AngularFirestoreDocument<Employee> = this.afs.doc(
      `users/${userId}/employees/${employeeId}`
    );

    if (hasPayrollLedgerFields(fields)) return this.writeEmployeeLedgerFields(employeeRef, fields);
    return employeeRef.update(fields);
  }
  findClientsWithDebts(clients: Client[] | null | undefined): Client[] {
    if (!Array.isArray(clients)) {
      return [];
    }

    return clients.filter(isActivelyFollowedClient);
  }

  findClientsWithDebtsIncludingThoseWhoLeft(clients: Client[]) {
    if (!Array.isArray(clients)) {
      return [];
    }
    clients = clients!.filter((data) => {
      return Number(data.debtLeft) > 0;
    });
    // return clients
    return clients;
  }
  minimumPayment(client: Client) {
    const pay = Number(client.amountToPay) / Number(client.paymentPeriodRange);

    // make sure that if the client has a debt less than the minimum payment, we only ask for the debt
    if (client.debtLeft && Number(client.debtLeft) < pay) {
      return client.debtLeft;
    }
    return pay.toString();
  }

  findTotalDebtLeft(clients: Client[]) {
    if (!Array.isArray(clients)) {
      return '0';
    }
    // just to make sure we will filter again
    clients = clients.filter((data) => {
      const isAlive =
        data.vitalStatus === undefined ||
        data.vitalStatus.toLowerCase() === '' ||
        data.vitalStatus.toLowerCase() === 'vivant';
      return isAlive && Number(data.debtLeft) > 0;
    });
    const totalDebtLeft = clients.reduce(
      (sum, client) => sum + Number(client.debtLeft || 0),
      0
    );

    return totalDebtLeft.toString();
  }

  findTotalClientSavings(clients: Client[]) {
    if (!Array.isArray(clients)) {
      return '0';
    }
    // just to make sure we will filter again
    clients = clients.filter((data) => {
      const isAlive =
        data.vitalStatus === undefined ||
        data.vitalStatus.toLowerCase() === '' ||
        data.vitalStatus.toLowerCase() === 'vivant';
      return isAlive && Number(data.debtLeft) > 0;
    });
    const totalSavings = clients.reduce(
      (sum, client) => sum + Number(client.savings || 0),
      0
    );

    return totalSavings.toString();
  }

  clientRequestRejectionRefund(client: Client) {
    const ref = this.afs.doc(
      `users/${this.auth.currentUser.uid}/clients/${client.uid}`
    );

    const data = {
      requestAmount: client.rejectionReturnAmount,
      previouslyRequestedAmount: client.previouslyRequestedAmount,
      rejectionReturnAmount: client.rejectionReturnAmount,
      requestStatus: 'pending',
      requestType: 'rejection',
      requestDate: client.requestDate,
      dateOfRequest: client.dateOfRequest,
    };

    return ref.set(data, { merge: true });
  }

  /** Generic writer used by the budget-expense modal */
  async upsertManagementMapField(
    field: 'expenses' | 'budgetedExpenses' | 'reserve' | 'moneyGiven',
    amountFC: number,
    dateKey: string,
    reason: string,
    mode: 'set' | 'add' = 'set'
  ) {
    await this.canonicalManagementInfoForWrite();
    const docRef = this.canonicalManagementDocument();

    if (mode === 'set') {
      return docRef.set(
        { [field]: { [dateKey]: `${amountFC}:${reason.trim()}` } },
        { merge: true }
      );
    }

    // mode === 'add' → increment and append reason
    return this.afs.firestore.runTransaction(async (trx) => {
      const snap = await trx.get(docRef.ref);
      const prevRaw = snap.get(field)?.[dateKey] ?? '0';
      const [prevAmountStr, prevReasonsRaw = ''] = String(prevRaw).split(':');
      const prevAmount = Number(prevAmountStr);
      const mergedReasons = [prevReasonsRaw, reason.trim()]
        .filter(Boolean)
        .join('|');

      trx.set(
        docRef.ref,
        {
          [field]: {
            [dateKey]: `${prevAmount + amountFC}:${mergedReasons}`,
          },
        },
        { merge: true }
      );
    });
  }
  async addBudgetPlannedExpense(amountFC: number, reason: string) {
    await this.canonicalManagementInfoForWrite();
    const key = this.time.todaysDate(); // timestamp (seconds)
    const docRef = this.canonicalManagementDocument();

    return docRef.set(
      {
        budgetedExpenses: { [key]: `${amountFC}:${reason.trim()}` },
      },
      { merge: true }
    );
  }

  computeCreditScore(client: Client) {
    let dateX = '';
    let creditScore = '';
    if (client.debtLeft !== '0') {
      return client.creditScore;
    }
    if (Number(client.paymentPeriodRange) === 4) {
      dateX = this.time.getDateInFiveWeeks(client.debtCycleStartDate!);
    } else if (Number(client.paymentPeriodRange) === 8) {
      dateX = this.time.getDateInNineWeeks(client.debtCycleStartDate!);
    }
    let today = this.time.todaysDateMonthDayYear();
    // +5 for finishing the payment anytime early or on the date
    if (this.time.isGivenDateLessOrEqual(dateX, today)) {
      creditScore = (Number(client.creditScore) + 5).toString();
      // -2 every week you are late
    } else if (!this.time.isGivenDateLessOrEqual(dateX, today)) {
      let elapsed = this.time.weeksElapsed(dateX, today);

      creditScore = (Number(client.creditScore) - 2 * elapsed).toString();
    }
    creditScore = Math.min(Number(creditScore), 100).toString();

    return creditScore;
  }
  async transferCardToCredit(card: Card, credit: Client, amount: number) {
    const uid = this.auth.currentUser.uid;
    const cardPath = `users/${uid}/cards/${card.uid}`;
    const creditPath = `users/${uid}/clients/${credit.uid}`;
    const userPath = `users/${uid}`;
    const eventRef = this.afs
      .collection(`users/${uid}/cards/${card.uid}/events`)
      .doc().ref;

    const today = this.time.todaysDate(); // 26-07-2025
    const todayMDY = this.time.todaysDateMonthDayYear(); // 7-26-2025

    return this.afs.firestore.runTransaction(async (t) => {
      /* ───── 1️⃣  CARD ──── */
      const newCardAmount = +card.amountPaid! - amount;
      const newCardPayments = {
        ...(card.payments || {}),
        [today]: `-${amount}`,
      };

      t.set(
        this.afs.doc(cardPath).ref,
        {
          amountPaid: newCardAmount.toString(),
          numberOfPaymentsMade: (+card.numberOfPaymentsMade! + 1).toString(),
          payments: newCardPayments,
        },
        { merge: true }
      );

      /* ───── 2️⃣  CREDIT ─── */
      const newPaid = +credit.amountPaid! + amount;
      const newDebtLeft = +credit.amountToPay! - newPaid;
      const newPayMade = +credit.numberOfPaymentsMade! + 1;
      const newPayMissed = Math.max(
        0,
        this.time.weeksSince(credit.dateJoined!) - newPayMade
      );

      let newScore = credit.creditScore;
      if (newDebtLeft <= 0) {
        newScore = this.computeCreditScoreForClient(credit);
      }

      t.set(
        this.afs.doc(creditPath).ref,
        {
          amountPaid: newPaid.toString(),
          payments: { [today]: amount.toString() },
          debtLeft: newDebtLeft.toString(),
          numberOfPaymentsMade: newPayMade.toString(),
          numberOfPaymentsMissed: newPayMissed.toString(),
          creditScore: newScore,
        },
        { merge: true }
      );

      /* ───── 3️⃣  USER AGGREGATE ───
       · cardsMoney ↓
       · totalDebtLeft ↓
       · dailyCardPayments (negative)
       · dailyReimbursement (positive)
       · moneyInHands -- untouched
    */
      const u = this.auth.currentUser;

      const dailyCard = this.computeDailyCardPayments(
        todayMDY,
        (-amount).toString() // record as negative
      );
      const dailyReimb = this.computeDailyReimbursement(
        todayMDY,
        amount.toString()
      );

      t.set(
        this.afs.doc(userPath).ref,
        {
          // cardsMoney: (+u.cardsMoney - amount).toString(), // this should not be updated either
          totalDebtLeft: (+u.totalDebtLeft - amount).toString(),
          dailyCardPayments: { [todayMDY]: dailyCard },
          dailyReimbursement: { [todayMDY]: dailyReimb },
          // moneyInHands   : <unchanged>
        },
        { merge: true }
      );
      t.set(
        eventRef,
        buildCardLifecycleEvent(card, 'credit_transfer', {
          amount,
          cardTotalBefore: Number(card.amountPaid) || 0,
          cardTotalAfter: newCardAmount,
          depositCount:
            card.depositCount !== undefined
              ? Number(card.depositCount) || 0
              : countPositiveCardDeposits(card.payments),
          debtLeftAfter: newDebtLeft,
          occurredDateKey: today,
          createdByUid: uid || '',
          source: 'client-portal-card-transfer',
        })
      );
    });
  }

  /* helper: identical logic you already have in WithdrawSavingsComponent */
  private computeCreditScoreForClient(client: Client): string {
    let dateX = '';
    if (Number(client.paymentPeriodRange) === 4) {
      dateX = this.time.getDateInFiveWeeks(client.debtCycleStartDate!);
    } else if (Number(client.paymentPeriodRange) === 8) {
      dateX = this.time.getDateInNineWeeks(client.debtCycleStartDate!);
    }
    const today = this.time.todaysDateMonthDayYear();
    let score = +client.creditScore!;
    if (this.time.isGivenDateLessOrEqual(dateX, today)) {
      score += 5;
    } else {
      const elapsed = this.time.weeksElapsed(dateX, today);
      score -= 2 * elapsed;
    }
    return Math.min(score, 100).toString();
  }
}
