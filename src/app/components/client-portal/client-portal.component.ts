import { Observable, Subject, Subscription, takeUntil } from 'rxjs';
import { ClientPhotoUploadState } from 'src/app/utils/client-photo-upload-state.util';
import { currentAuditConversationAudios } from 'src/app/utils/audit-conversation-audio.util';
import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AuditConversationAudioAttachment,
  Client,
  Comment,
  ClientBonusEvent,
  ClientGalleryPicture,
  ClientTrophyAward,
} from 'src/app/models/client';
import { Avatar, Employee } from 'src/app/models/employee';
import { User } from 'src/app/models/user';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { DataService } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { liveCreditScore } from 'src/app/utils/live-credit-score.util';
import { commentImageToGalleryPicture } from 'src/app/utils/client-comment-gallery.util';
import {
  formatPaymentResponsibilityDate,
  hasLinkedPaymentResponsibleClient,
  latestPaymentResponsibilityDocument,
  paymentResponsibilityDocuments,
  resolveClientPortalClient,
} from 'src/app/utils/payment-responsibility-document.util';

type ImageAttachment = {
  id: string;
  type: 'image';
  url: string;
  name: string;
  path: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  uploadedBy?: string;
  galleryPictureId: string;
  width?: number;
  height?: number;
  captureTimeOriginalISO?: string;
  captureTimeSource?: 'exif' | 'fileLastModified' | 'uploadTime';
  gps?: { lat: number; lng: number; alt?: number };
};

type VideoAttachment = {
  type: 'video';
  url: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  durationSec?: number;
  captureTimeOriginalISO?: string;
  captureTimeSource?: 'mediainfo' | 'fileLastModified' | 'uploadTime';
};

type AudioMeta = {
  mimeType?: string;
  durationSec?: number;
  bitrateKbps?: number;
  captureTimeOriginalISO?: string;
  captureTimeSource?:
    | 'mediainfo'
    | 'fileLastModified'
    | 'recordTime'
    | 'uploadTime';
};

type MediaAttachment = ImageAttachment | VideoAttachment;
type ClientTrophyAwardRecord = ClientTrophyAward & { id: string };

@Component({
  selector: 'app-client-portal',
  templateUrl: './client-portal.component.html',
  styleUrls: ['./client-portal.component.css'],
})
export class ClientPortalComponent implements OnDestroy {
  private readonly destroy$ = new Subject<void>();

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  client = new Client();
  readonly profilePhotoUpload = new ClientPhotoUploadState();
  clientCycles: Client[] = [];
  selectedClientCycleIds = new Set<string>();
  clientGeneratedBenefit = 0;
  clientGeneratedBenefitUsd: number | string = 0;
  finishedClientCyclesCount = 0;
  minPay = '';
  employees: Employee[] = [];
  agent?: Employee = { firstName: '-' };
  url: string = '';
  personPostingComment?: string = '';
  comment?: string = '';
  comments: Comment[] = [];
  readonly initialCommentLimit = 2;
  readonly commentsPageSize = 5;
  commentsVisibleCount = this.initialCommentLimit;
  isRecording = false;
  mediaRecorder!: MediaRecorder;
  audioChunks: BlobPart[] = []; // Will store the recorded audio data (chunks)
  recordedBlob?: Blob; // Final audio blob
  recordedAudioURL?: string; // Local blob URL for playback in the UI
  commentAudioUrl: string = ''; // Final upload URL from Firebase
  agentVerifyingName: string = '';
  numberOfPaymentsMade: string = '';

  showPhoneHistory = false;
  isHomePictureHistoryVisible = false;
  selectedHomePictureHistoryIndex = 0;
  selectedHomePictureUrl = '';
  copied?: string;

  @ViewChild('phoneHistory', { static: false }) phoneHistoryRef?: ElementRef;
  @ViewChild('bonusHistoryCard', { static: false })
  bonusHistoryRef?: ElementRef;

  loanAmount: string = '0';
  debtLeft: string = '0';
  savings: string = '0';
  amountToPay: string = '0';
  paymentPeriodRange: string = '0';
  amountPaid: string = '0';
  creditScore: number = 0;
  stars: number = 0;
  showBonusModal = false;
  bonusToAdd: string = '';
  isBonusSubmitting = false;
  isBonusTransferSubmitting = false;
  showBonusHistory = false;
  showStarsExplanation = false;
  showPreviousCycles = false;
  showRegistrationConversation = false;
  isSilver: boolean = false;
  isGold: boolean = false;
  isPlatinum: boolean = false;
  isPhoneNumberCorrect: string = '';
  requestNotTosend: string = '';
  age: number | null = null; // ← nouveau
  birthDateDisplay = '';
  dateJoined: string = '';

  isPosting = false;
  auditAudioDeletingIndex: number | null = null;
  // === Performance Ring state ===
  avgPerf: number = 0; // Ring geometry is bounded; its label shows the actual score.
  displayedCreditScore = 0;
  creditScoreLateWeeks = 0;

  size = 260; // overall SVG width/height
  strokeWidth = 16; // ring thickness
  center = this.size / 2; // center coordinate
  radius2 = this.center - this.strokeWidth / 2; // inner radius

  gradId = `gradPerfRing-${Math.random().toString(36).slice(2)}`;
  ticks: number[] = Array.from({ length: 10 }, (_, i) => i * 36); // every 10%

  // Label (month/year)
  currentMonth = new Date().getMonth(); // 0-based
  currentYear = new Date().getFullYear();
  monthFrenchNames = [
    'janvier',
    'février',
    'mars',
    'avril',
    'mai',
    'juin',
    'juillet',
    'août',
    'septembre',
    'octobre',
    'novembre',
    'décembre',
  ];

  // Compute dasharray for progress arc
  progressDasharray(): string {
    const c = 2 * Math.PI * this.radius2;
    const pct = Math.max(0, Math.min(1, (this.avgPerf || 0) / 100));
    const filled = c * pct;
    const rest = c - filled;
    return `${filled} ${rest}`;
  }

  // Simple color ramp (works well for stroke)
  colorForPerf(v: number): string {
    const clamped = Math.max(0, Math.min(100, v ?? 0));
    return this.compute.getGradientColor(clamped);
  }

  id: any = '';
  private selectedClientUid?: string;
  paymentDateLong = '';
  paymentDateNumeric = '';
  debtStart = '';
  debtEnd = '';
  isDebtOverdue = false;
  savingsText: string = 'Transfer Epargne vers Paiement';
  trophyAwardDate = '';
  trophyAwardCycle = '';
  trophyAwardAmountUsd = '';
  isTrophyAwardSubmitting = false;
  trophyAwardDeletingId: string | null = null;

  // Image selection
  selectedImageFile?: File;
  selectedImagePreviewURL?: string;
  imageCaptureTimeISO?: string;
  imageCaptureTimeSource?: 'exif' | 'fileLastModified' | 'uploadTime';
  imageMetaWH?: { width: number; height: number } | null;
  imageGPS?: { lat: number; lng: number; alt?: number } | null;

  // Video selection
  selectedVideoFile?: File;
  selectedVideoPreviewURL?: string;
  videoCaptureTimeISO?: string;
  videoCaptureTimeSource?: 'mediainfo' | 'fileLastModified' | 'uploadTime';
  videoMeta?: { width?: number; height?: number; durationSec?: number } | null;

  showPaymentResponsibilityDetails = false;

  constructor(
    public auth: AuthService,
    public activatedRoute: ActivatedRoute,
    private router: Router,
    private time: TimeService,
    private data: DataService,
    private compute: ComputationService,
    private storage: AngularFireStorage,
    private cd: ChangeDetectorRef
  ) {
    this.id = this.activatedRoute.snapshot.paramMap.get('id');
  }
  selectedAudioFile?: File;
  selectedAudioPreviewURL?: string; // For local preview

  elapsedTime = '00:00';
  recordingProgress = 0;
  private recordingTimer: any;
  onAudioFileSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];

    // Keep your size limit (20 MB). Adjust if you want to allow bigger audio.
    if (file.size >= 20 * 1024 * 1024) {
      alert('Le fichier audio dépasse la limite de 20MB.');
      return;
    }

    // Accept files even if type is empty or non-standard (Safari/WhatsApp cases).
    // We'll validate/parse metadata later with MediaInfo.
    this.selectedAudioFile = file;

    // Local preview for immediate playback
    this.selectedAudioPreviewURL = URL.createObjectURL(file);

    // Reset input so re-selecting same file triggers change
    const input = document.getElementById(
      'audioFile'
    ) as HTMLInputElement | null;
    if (input) input.value = '';
  }

  ngOnInit(): void {
    this.retrieveClient();

    this.retrieveEmployees();
  }

  retrieveEmployees(): void {
    this.auth.getAllEmployees().pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      this.employees = data;
      this.findAgent();
    });
  }
  findAgent() {
    for (let em of this.employees) {
      if (this.client.agent !== undefined && this.client.agent === em.uid) {
        this.agent = em;
      }
    }
  }

  private cycleSubscription?: Subscription;
  private cycleKey?: string;

  retrieveClient(): void {
    const requestedOwnerId =
      this.activatedRoute.snapshot.queryParamMap?.get('owner')?.trim() || '';
    const clientSource: Observable<unknown> =
      requestedOwnerId && this.auth.isAdmin
        ? this.auth.getClientsOfAUser(requestedOwnerId)
        : this.auth.getAllClients();

    clientSource.pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      const clients = Array.isArray(data) ? (data as Client[]) : [];
      const resolvedClient = resolveClientPortalClient(
        clients,
        this.selectedClientUid || this.id
      );
      if (!resolvedClient) return;

      // Keep the selected client stable while supplying the current list index
      // to the existing payment, savings, and editing routes.
      this.selectedClientUid = resolvedClient.uid;
      this.id = String(clients.indexOf(resolvedClient));
      this.client = {
        ...resolvedClient,
        locationOwnerId:
          resolvedClient.locationOwnerId ||
          requestedOwnerId ||
          this.auth.currentUser?.uid,
      };
      this.age = this.compute.computeAge(this.client.birthDate);
      this.birthDateDisplay = this.formatBirthDate(this.client.birthDate);

      this.minimumPayment();
      this.client.frenchPaymentDay = this.time.translateDayInFrench(
        this.client.paymentDay!
      );
      this.setFields();
      this.setGraphCredit();
      this.setComments();

      const paymentDateDisplay = this.time.nextPaymentDateDisplay(
        this.client.dateJoined,
        new Date(),
        this.client.paymentDay
      );
      this.paymentDateLong = paymentDateDisplay.long;
      this.paymentDateNumeric = paymentDateDisplay.numeric;
      this.debtStart = this.time.formatDateString(
        this.client.debtCycleStartDate
      );
      this.debtEnd = this.time.formatDateString(this.endDate());
      this.isDebtOverdue = this.checkDebtOverdue();
      if (this.auth.isAdmninistrator) this.watchClientCycles();
    });
  }

  private watchClientCycles(): void {
    const clientId = this.client.uid!;
    const key = `${this.auth.currentUser?.uid}/${clientId}`;
    // Reuse the live history when only the main client document changed.
    if (this.cycleKey === key && this.cycleSubscription && !this.cycleSubscription.closed) {
      this.recalculateClientGeneratedBenefit();
      return;
    }
    this.cycleSubscription?.unsubscribe();
    this.cycleKey = key;
    this.cycleSubscription = this.data.getClientCycles(clientId)
      .pipe(takeUntil(this.destroy$))
      .subscribe(data => {
        this.clientCycles = data;
        this.syncSelectedClientCycles(data);
        this.recalculateClientGeneratedBenefit();
      });
  }

  private recalculateClientGeneratedBenefit(): void {
    let totalBenefit = 0;
    let finishedCyclesCount = 0;
    const archivedCycles = this.clientCycles.filter(
      (cycle) =>
        this.isCycleSelected(cycle) && this.hasCycleBenefitData(cycle)
    );

    archivedCycles.forEach((cycle) => {
      const cycleGeneratedBenefit = this.computeCycleGeneratedBenefit(cycle);
      if (cycleGeneratedBenefit === null) {
        return;
      }

      finishedCyclesCount += 1;
      totalBenefit += cycleGeneratedBenefit;
    });

    this.clientGeneratedBenefit = totalBenefit;
    this.clientGeneratedBenefitUsd =
      this.compute.convertCongoleseFrancToUsDollars(totalBenefit.toString()) ||
      0;
    this.finishedClientCyclesCount = finishedCyclesCount;
  }

  private syncSelectedClientCycles(cycles: Client[]): void {
    const existingSelections = new Set(this.selectedClientCycleIds);
    const hasExistingSelection = existingSelections.size > 0;
    const nextSelections = new Set<string>();

    cycles.forEach((cycle) => {
      const key = this.getCycleSelectionKey(cycle);
      if (!key) {
        return;
      }

      if (!hasExistingSelection || existingSelections.has(key)) {
        nextSelections.add(key);
      }
    });

    this.selectedClientCycleIds = nextSelections;
  }

  computeCycleGeneratedBenefit(cycle: Client): number | null {
    const loanAmount = this.toFiniteNumber(cycle.loanAmount);
    const amountPaid = this.toFiniteNumber(cycle.amountPaid);
    const amountToPay = this.toFiniteNumber(cycle.amountToPay);

    if (loanAmount === null) {
      return null;
    }

    const effectiveCollected = Math.max(amountPaid ?? 0, amountToPay ?? 0);
    if (effectiveCollected <= 0) {
      return null;
    }

    return effectiveCollected - loanAmount;
  }

  private hasCycleBenefitData(cycle: Client): boolean {
    return (
      this.toFiniteNumber(cycle.loanAmount) !== null &&
      (this.toFiniteNumber(cycle.amountPaid) !== null ||
        this.toFiniteNumber(cycle.amountToPay) !== null)
    );
  }

  toggleClientCycleSelection(cycle: Client): void {
    const key = this.getCycleSelectionKey(cycle);
    if (!key) {
      return;
    }

    if (this.selectedClientCycleIds.has(key)) {
      this.selectedClientCycleIds.delete(key);
    } else {
      this.selectedClientCycleIds.add(key);
    }

    this.selectedClientCycleIds = new Set(this.selectedClientCycleIds);
    this.recalculateClientGeneratedBenefit();
  }

  selectAllClientCycles(): void {
    this.selectedClientCycleIds = new Set(
      this.clientCycles
        .map((cycle) => this.getCycleSelectionKey(cycle))
        .filter((key): key is string => !!key)
    );
    this.recalculateClientGeneratedBenefit();
  }

  clearAllClientCycles(): void {
    this.selectedClientCycleIds = new Set<string>();
    this.recalculateClientGeneratedBenefit();
  }

  isCycleSelected(cycle: Client): boolean {
    const key = this.getCycleSelectionKey(cycle);
    return !!key && this.selectedClientCycleIds.has(key);
  }

  getCycleSelectionKey(cycle: Client): string | null {
    if (cycle.cycleId) {
      return cycle.cycleId;
    }

    if (cycle.debtCycle) {
      return `cycle-${cycle.debtCycle}`;
    }

    return null;
  }

  private toFiniteNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') {
      return null;
    }

    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private formatBirthDate(birth?: string | null): string {
    if (!birth) {
      return '';
    }
    const parts = birth.split('-');
    if (parts.length !== 3) {
      return birth;
    }
    const [dayStr, monthStr, yearStr] = parts;
    const day = Number(dayStr);
    const month = Number(monthStr);
    const year = Number(yearStr);
    if (
      !Number.isFinite(day) ||
      !Number.isFinite(month) ||
      !Number.isFinite(year)
    ) {
      return birth;
    }
    const date = new Date(year, month - 1, day);
    if (Number.isNaN(date.getTime())) {
      return birth;
    }
    return date.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  setFields() {
    if (this.client.loanAmount) {
      this.loanAmount = this.client.loanAmount;
    }
    if (this.client.debtLeft) {
      this.debtLeft = this.client.debtLeft;
    }
    if (this.client.amountToPay) {
      this.amountToPay = this.client.amountToPay;
    }
    if (this.client.paymentPeriodRange) {
      this.paymentPeriodRange = this.client.paymentPeriodRange;
    }
    if (this.client.creditScore) {
      this.creditScore = Number(this.client.creditScore);
      this.determineTrophy();
    }
    if (this.client.savings) {
      this.savings = this.client.savings;
    }
    if (this.client.amountPaid) {
      this.amountPaid = this.client.amountPaid;
    }
    if (this.client.isPhoneCorrect) {
      this.isPhoneNumberCorrect = this.client.isPhoneCorrect;
    }
    if (this.client.requestNotTosend) {
      this.requestNotTosend = this.client.requestNotTosend;
    } else {
      this.requestNotTosend = '';
    }
    this.ensureBonusState();
    if ((this, this.client.agentVerifyingName)) {
      this.agentVerifyingName = this.client.agentVerifyingName;
    }
    if (Number(this.client.debtLeft) <= 0) {
      this.savingsText = 'Retrait Epargne';
    }
    if (this.client.numberOfPaymentsMade) {
      this.numberOfPaymentsMade = this.client.numberOfPaymentsMade;
    }
    if (this.client.stars) {
      this.stars = Number(this.client.stars);
    } else {
      this.stars = 0;
    }
    if (this.client.dateJoined) {
      this.dateJoined = this.time.formatDateForDRC(this.client.dateJoined);
    }
  }

  determineTrophy() {
    const score = Number.isFinite(this.creditScore) ? this.creditScore : 0;

    this.isSilver = score >= 70 && score <= 99;
    this.isGold = score >= 100;
    this.isPlatinum = false;
  }

  private ensureBonusState(): void {
    if (this.client.bonus === undefined || this.client.bonus === null) {
      this.client.bonus = '0';
    }
    if (!this.client.bonusHistory) {
      this.client.bonusHistory = {};
    }
    if (!this.client.trophyAwards) {
      this.client.trophyAwards = {};
    }
  }

  get auditConversationAudioUploadedAtFormatted(): string {
    const raw = this.client.auditConversationAudioUploadedAt;
    if (!raw) return '';
    return this.time.convertDateToDesiredFormat(raw);
  }

  get auditConversationAudioAttachments(): AuditConversationAudioAttachment[] {
    return currentAuditConversationAudios(this.client);
  }

  auditConversationAudioUploadedAtFor(
    audio: AuditConversationAudioAttachment
  ): string {
    const raw = audio.uploadedAt;
    if (!raw) return '';
    return this.time.convertDateToDesiredFormat(raw);
  }

  auditConversationAudioRecordedAtFormatted(
    audio: AuditConversationAudioAttachment
  ): string {
    return this.time.formatISOToDesiredDateTime(
      audio.recordedAt
    );
  }

  async deleteAuditConversationAudio(index: number): Promise<void> {
    if (!this.auth.isAdmin || !this.client.uid || this.auditAudioDeletingIndex !== null) {
      return;
    }

    const attachments = this.auditConversationAudioAttachments;
    const target = attachments[index];
    if (!target) return;

    if (!confirm('Supprimer cet audio de conversation ?')) {
      return;
    }

    try {
      this.auditAudioDeletingIndex = index;
      if (target.url) {
        try {
          await this.storage.storage.refFromURL(target.url).delete();
        } catch (storageError) {
          console.warn(
            "Impossible de supprimer le fichier audio du storage, poursuite de la suppression de la référence.",
            storageError
          );
        }
      }

      const remaining = attachments.filter((_, i) => i !== index);
      const latest = remaining[remaining.length - 1];
      const payload: Partial<Client> = {
        auditConversationAudios: remaining,
        auditConversationAudioUrl: latest?.url || '',
        auditConversationAudioName: latest?.name || '',
        auditConversationAudioMimeType: latest?.mimeType || '',
        auditConversationAudioRecordedAt: latest?.recordedAt || '',
        auditConversationAudioRecordedAtSource: latest?.recordedAtSource || '',
        auditConversationAudioUploadedAt: latest?.uploadedAt || '',
        auditConversationAudioUploadedBy: latest?.uploadedBy || '',
      };

      await this.data.setClientFields(this.client.uid, payload);
      Object.assign(this.client, payload);
    } catch (err) {
      console.error('Failed to delete audit conversation audio:', err);
      alert("Une erreur s'est produite lors de la suppression de l'audio.");
    } finally {
      this.auditAudioDeletingIndex = null;
    }
  }

  get bonusAmountValue(): number {
    const value = Number(this.client?.bonus ?? 0);
    return Number.isFinite(value) ? value : 0;
  }

  async setClientField(field: string, value: any, skip: boolean = false) {
    if (!this.compute.isNumber(value) && !skip) {
      alert('Enter a valid number');
      return;
    }
    try {
      const loA = await this.data.setClientField(
        field,
        value,
        this.client.uid!
      );
      alert('Montant changer avec succès');
    } catch (err) {
      alert("Une erreur s'est produite lors du placement du budget, Réessayez");
      return;
    }
  }

  onRequestNotToSendChange(event: Event) {
    const target = event.target as HTMLInputElement;
    this.requestNotTosend = target.checked ? 'true' : '';
  }

  async adjustStars(change: number) {
    const currentStars = Number(this.client.stars || 0);
    const newStars = Math.max(0, currentStars + change); // Ensure stars can't go below 0

    try {
      await this.data.setClientField(
        'stars',
        newStars.toString(),
        this.client.uid!
      );
      this.client.stars = newStars.toString();
      this.stars = newStars;
      alert(`Étoiles mises à jour: ${newStars}`);
    } catch (err) {
      alert(
        "Une erreur s'est produite lors de la mise à jour des étoiles. Réessayez"
      );
    }
  }
  isFullPictureVisible = false;
  isHomePictureVisible = false;
  readonly homePhotoUpload = new ClientPhotoUploadState();
  get isHomePictureUploading(): boolean { return this.homePhotoUpload.busy; }

  openBonusModal(): void {
    this.ensureBonusState();
    this.bonusToAdd = '';
    this.showBonusModal = true;
  }

  closeBonusModal(): void {
    if (this.isBonusSubmitting) {
      return;
    }
    this.showBonusModal = false;
  }

  async submitBonus(): Promise<void> {
    this.ensureBonusState();
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    const raw = (this.bonusToAdd ?? '').toString().trim();
    const amount = Number(raw);
    if (raw === '' || Number.isNaN(amount)) {
      alert('Entrez un montant valide.');
      return;
    }
    if (amount === 0) {
      alert('Le montant ne peut pas être zéro.');
      return;
    }

    const current = Number(this.client.bonus ?? 0);
    if (current + amount < 0) {
      alert('Le bonus disponible est insuffisant pour cette réduction.');
      return;
    }

    this.isBonusSubmitting = true;
    try {
      const updated = current + amount;
      this.client.bonus = updated.toString();

      const type = amount >= 0 ? 'credit' : 'adjustment';
      const note =
        amount >= 0
          ? 'Ajout de bonus (administrateur)'
          : 'Réduction de bonus (administrateur)';
      this.recordBonusEvent(type, amount, note, this.client.bonus);

      await Promise.all([
        this.data.setClientField('bonus', this.client.bonus, this.client.uid!),
        this.data.setClientField(
          'bonusHistory',
          this.client.bonusHistory,
          this.client.uid!
        ),
      ]);

      alert('Bonus mis à jour avec succès.');
      this.showBonusModal = false;
      this.bonusToAdd = '';
    } catch (error) {
      console.error("Erreur lors de l'ajustement du bonus", error);
      alert('Impossible de mettre à jour le bonus. Réessayez.');
    } finally {
      this.isBonusSubmitting = false;
    }
  }

  private recordBonusEvent(
    type: 'credit' | 'transfer' | 'adjustment',
    amount: number,
    note: string | undefined,
    balanceAfter: string
  ): void {
    this.ensureBonusState();
    const createdAt = new Date().toISOString();
    const event: ClientBonusEvent = {
      amount: amount.toString(),
      type,
      createdAt,
      balanceAfter,
      ...(note ? { note } : {}),
    };
    this.client.bonusHistory![createdAt] = event;
  }

  async transferBonusToSavings(): Promise<void> {
    this.ensureBonusState();
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    const bonusValue = this.bonusAmountValue;
    if (bonusValue <= 0) {
      alert('Aucun bonus disponible à transférer.');
      return;
    }

    const confirmTransfer = confirm(
      `Transférer ${bonusValue} FC de bonus vers l'épargne ?`
    );
    if (!confirmTransfer) {
      return;
    }

    this.isBonusTransferSubmitting = true;
    const bonusString = bonusValue.toString();

    try {
      const currentSavings = Number(this.client.savings ?? 0);
      const newSavings = currentSavings + bonusValue;
      this.client.savings = newSavings.toString();

      const key = `${this.time.todaysDate()}-bonus`;
      this.client.savingsPayments = {
        ...(this.client.savingsPayments || {}),
        [key]: bonusString,
      };

      const date = this.time.todaysDateMonthDayYear();
      await this.data.clientDeposit(this.client, bonusString, date);

      this.client.bonus = '0';
      this.recordBonusEvent(
        'transfer',
        -bonusValue,
        'Transfert vers épargne',
        this.client.bonus
      );

      await Promise.all([
        this.data.setClientField('bonus', this.client.bonus, this.client.uid!),
        this.data.setClientField(
          'bonusHistory',
          this.client.bonusHistory,
          this.client.uid!
        ),
      ]);

      alert('Bonus transféré vers les épargnes.');
    } catch (error) {
      console.error('Erreur lors du transfert de bonus', error);
      alert('Impossible de transférer le bonus. Réessayez.');
    } finally {
      this.isBonusTransferSubmitting = false;
    }
  }

  get bonusHistoryList(): ClientBonusEvent[] {
    this.ensureBonusState();
    const history = this.client?.bonusHistory;
    if (!history) {
      return [];
    }
    return Object.values(history)
      .filter((event) => !!event)
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  }

  bonusEventAmount(event: ClientBonusEvent): number {
    const value = Number(event?.amount ?? 0);
    return Number.isFinite(value) ? value : 0;
  }

  bonusEventBalance(event: ClientBonusEvent): number {
    const fallback = Number(this.client?.bonus ?? 0);
    const value = Number(event?.balanceAfter ?? fallback);
    return Number.isFinite(value) ? value : fallback;
  }

  bonusEventLabel(event: ClientBonusEvent): string {
    switch (event?.type) {
      case 'credit':
        return 'Ajout de bonus';
      case 'transfer':
        return "Transfert vers l'épargne";
      case 'adjustment':
        return 'Réduction de bonus';
      default:
        return 'Bonus';
    }
  }

  get trophyAwardList(): ClientTrophyAwardRecord[] {
    this.ensureBonusState();
    const awards = this.client?.trophyAwards;
    if (!awards) {
      return [];
    }

    return Object.entries(awards)
      .map(([id, award]) => ({
        id,
        ...award,
      }))
      .filter(
        (award) =>
          !!award &&
          (!!award.awardedOn || !!award.cycle || !!award.amountUsd)
      )
      .sort((a, b) => {
        const dateCompare = (b.awardedOn ?? '').localeCompare(a.awardedOn ?? '');
        if (dateCompare !== 0) {
          return dateCompare;
        }
        return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');
      });
  }

  trophyAwardAmountValue(award: ClientTrophyAward): number {
    const value = Number(award?.amountUsd ?? 0);
    return Number.isFinite(value) ? value : 0;
  }

  formatTrophyAwardDate(date: string | undefined): string {
    if (!date) {
      return '';
    }

    const parsed = new Date(`${date}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) {
      return date;
    }

    return parsed.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  async addTrophyAward(): Promise<void> {
    this.ensureBonusState();
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    const awardedOn = String(this.trophyAwardDate ?? '').trim();
    const cycle = String(this.trophyAwardCycle ?? '').trim();
    const amountUsd = String(this.trophyAwardAmountUsd ?? '').trim();
    const parsedAmount = Number(amountUsd);

    if (!awardedOn || !cycle || !amountUsd) {
      alert('Complétez la date, le cycle et le montant en dollars.');
      return;
    }

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      alert('Entrez un montant en dollars valide.');
      return;
    }

    this.isTrophyAwardSubmitting = true;
    try {
      const createdAt = new Date().toISOString();
      this.client.trophyAwards![createdAt] = {
        awardedOn,
        cycle,
        amountUsd: parsedAmount.toString(),
        createdAt,
      };

      await this.data.setClientField(
        'trophyAwards',
        this.client.trophyAwards,
        this.client.uid
      );

      this.trophyAwardDate = '';
      this.trophyAwardCycle = '';
      this.trophyAwardAmountUsd = '';
      alert('Entrée de trophée enregistrée.');
    } catch (error) {
      console.error("Erreur lors de l'enregistrement du trophée", error);
      alert("Impossible d'enregistrer l'entrée de trophée.");
    } finally {
      this.isTrophyAwardSubmitting = false;
    }
  }

  async deleteTrophyAward(id: string): Promise<void> {
    this.ensureBonusState();
    if (!this.client?.uid || !id || this.trophyAwardDeletingId) {
      return;
    }

    const shouldDelete = confirm('Supprimer cette entrée de trophée ?');
    if (!shouldDelete) {
      return;
    }

    this.trophyAwardDeletingId = id;
    try {
      const nextAwards = { ...(this.client.trophyAwards || {}) };
      delete nextAwards[id];
      this.client.trophyAwards = nextAwards;

      await this.data.setClientField(
        'trophyAwards',
        this.client.trophyAwards,
        this.client.uid
      );

      alert('Entrée de trophée supprimée.');
    } catch (error) {
      console.error("Erreur lors de la suppression du trophée", error);
      alert("Impossible de supprimer l'entrée de trophée.");
    } finally {
      this.trophyAwardDeletingId = null;
    }
  }

  /** Open / close the full-screen photo viewer */
  toggleFullPicture(): void {
    this.isFullPictureVisible = !this.isFullPictureVisible;
  }
  toggleHomePicture(url?: string): void {
    if (url) {
      this.selectedHomePictureUrl = url;
      this.isHomePictureVisible = true;
      return;
    }
    this.isHomePictureVisible = !this.isHomePictureVisible;
    if (this.isHomePictureVisible) {
      this.selectedHomePictureUrl = this.client?.homePicture?.downloadURL || '';
    }
  }
  async startHomePictureUpload(event: FileList | null) {
    if (this.isHomePictureUploading) return;
    const file = event?.item(0);
    if (!file) {
      return;
    }

    if (file.type.split('/')[0] !== 'image') {
      alert('Veuillez choisir une image pour la photo maison.');
      this.resetHomePictureInput();
      return;
    }

    if (file.size >= 20000000) {
      alert(
        "L'image est trop grande. La Taille maximale du fichier est de 10MB"
      );
      this.resetHomePictureInput();
      return;
    }

    if (!this.client?.uid) {
      alert('Client introuvable. Impossible de changer la photo maison.');
      this.resetHomePictureInput();
      return;
    }

    const client = this.client;
    const safeName = [this.client.firstName, this.client.middleName, this.client.lastName]
      .filter((part) => !!part?.trim())
      .join('-')
      .replace(/[^\w.-]+/g, '-');
    const path = `clients-home/${this.client.uid}/${Date.now()}-${safeName || 'client'}`;

    try {
      const photo = await this.homePhotoUpload.save(this.storage, path, file,
        avatar => this.data.updateClientHomePictureData(client, avatar));
      if (photo && this.client?.uid === client.uid) this.client.homePicture = photo;
    } catch (error) {
      console.error('Error updating client home picture:', error);
      this.data.logClientRegistrationError(error, 'home-photo', client.uid);
      alert('La photo de la maison n’a pas pu être enregistrée. Vérifiez votre connexion et réessayez. La photo précédente est conservée.');
    } finally {

      this.resetHomePictureInput();
    }
  }

  private resetHomePictureInput(): void {
    const input = document.getElementById(
      'changeHomePicture'
    ) as HTMLInputElement | null;
    if (input) {
      input.value = '';
    }
  }

  get paymentResponsibilityDocumentList(): ClientGalleryPicture[] {
    return paymentResponsibilityDocuments(this.client);
  }

  get latestPaymentResponsibilityDocument(): ClientGalleryPicture | undefined {
    return latestPaymentResponsibilityDocument(this.client);
  }

  formatPaymentResponsibilityDate(iso?: string): string {
    return formatPaymentResponsibilityDate(iso);
  }

  openPaymentResponsibilityDocument(picture: ClientGalleryPicture): void {
    this.showPaymentResponsibilityDetails = false;
    this.toggleHomePicture(picture.url);
  }

  hasLinkedPaymentResponsibleClient(
    picture?: ClientGalleryPicture | null
  ): boolean {
    return hasLinkedPaymentResponsibleClient(picture);
  }

  canOpenPaymentResponsibleClient(
    picture?: ClientGalleryPicture | null
  ): boolean {
    if (!hasLinkedPaymentResponsibleClient(picture)) return false;
    const linkedOwnerId = picture?.paymentResponsibleLocationOwnerId?.trim();
    const currentOwnerId =
      this.client.locationOwnerId?.trim() || this.auth.currentUser?.uid?.trim();
    return !linkedOwnerId || !currentOwnerId || linkedOwnerId === currentOwnerId;
  }

  openPaymentResponsibleClient(picture: ClientGalleryPicture): void {
    const clientId = picture.paymentResponsibleClientId?.trim();
    if (!clientId) return;

    if (!this.canOpenPaymentResponsibleClient(picture)) return;

    this.showPaymentResponsibilityDetails = false;
    const linkedOwnerId = picture.paymentResponsibleLocationOwnerId?.trim();
    this.router.navigate(['/client-portal', clientId], {
      ...(linkedOwnerId ? { queryParams: { owner: linkedOwnerId } } : {}),
    });
  }
  setComments() {
    this.comments = [];
    this.commentsVisibleCount = this.initialCommentLimit;

    if (this.client.comments) {
      this.comments = this.client.comments;
      // add the formatted time
      this.comments.forEach((comment) => {
        comment.timeFormatted = this.time.convertDateToDesiredFormat(
          comment.time!
        );
      });
    }
    this.comments.sort((a: any, b: any) => {
      const parseTime = (time: string) => {
        const [month, day, year, hour, minute, second] = time
          .split('-')
          .map(Number);
        return new Date(year, month - 1, day, hour, minute, second).getTime();
      };

      const dateA = parseTime(a.time);
      const dateB = parseTime(b.time);
      return dateB - dateA; // Descending order
    });
  }

  get commentsDisplayLimit(): number {
    return Math.min(this.commentsVisibleCount, this.comments.length);
  }

  get remainingCommentsCount(): number {
    return Math.max(this.comments.length - this.commentsDisplayLimit, 0);
  }

  get canShowMoreComments(): boolean {
    return this.remainingCommentsCount > 0;
  }

  showMoreComments(): void {
    this.commentsVisibleCount = Math.min(
      this.commentsVisibleCount + this.commentsPageSize,
      this.comments.length
    );
  }

  setGraphCredit() {
    const current = liveCreditScore(this.client);
    this.displayedCreditScore = current.score;
    this.creditScoreLateWeeks = current.lateWeeks;
    this.avgPerf = Math.max(0, Math.min(100, current.score));
  }

  @HostListener('window:focus')
  refreshDisplayedCreditScore(): void {
    this.setGraphCredit();
  }

  endDate() {
    return Number(this.client.paymentPeriodRange) === 8
      ? this.time.getDateInNineWeeks(this.client.debtCycleStartDate!)
      : this.time.getDateInFiveWeeks(this.client.debtCycleStartDate!);
  }

  private checkDebtOverdue(): boolean {
    if (Number(this.client.debtLeft) <= 0) return false;
    const end = this.endDate();
    if (!end) return false;
    const parts = end.split('-');
    const endDate = new Date(+parts[2], +parts[0] - 1, +parts[1]);
    return new Date() > endDate;
  }

  minimumPayment() {
    const pay =
      Number(this.client.amountToPay) / Number(this.client.paymentPeriodRange);
    this.minPay = pay.toString();
  }

  startNewDebtCycle() {
    if (
      this.client.amountPaid?.toString() !== this.client.amountToPay?.toString()
    ) {
      alert(
        `Vous devez encore FC ${this.client.debtLeft}. Terminez d'abord ce cycle.`
      );
      return;
    } else {
      this.router.navigate(['/new-cycle-register/' + this.id]);
    }
  }
  withDrawFromSavings() {
    if (this.client.savings === '0') {
      alert("Vous n'avez pas d'argent d'epargnes!");
      return;
    } else {
      this.router.navigate(['/withdraw-savings/' + this.id]);
    }
  }
  requestWithDrawFromSavings() {
    if (this.client.savings?.toString() === '0') {
      alert("Vous n'avez pas d'argent d'epargnes!");
      return;
    } else if (Number(this.client.debtLeft) > 0) {
      alert(
        'Vous devez d’abord finir votre dette avant de demander votre épargne!'
      );
      return;
    } else {
      this.router.navigate(['/request-savings-withdraw/' + this.id]);
    }
  }

  delete() {
    let result = confirm('Êtes-vous sûr de vouloir supprimer ce client?');
    if (!result) {
      return;
    }
    this.auth
      .deleteClient(this.client)
      .then(() => {
        alert('Client supprimé avec succès !');
        this.router.navigate(['/client-info/']);
      })
      .catch((error) => {
        alert('Error deleting client: ');
      });

    this.auth
      .UpdateUserInfoForDeletedClient(this.client)
      .then(() => {
        console.log('updated user info');
      })
      .catch((error) => {
        alert('Error deleting client: ');
      });
    this.removeClientFromAgentList();
  }

  removeClientFromAgentList() {
    this.agent!.clients = this.agent?.clients?.filter(
      (element) => element !== this.client.uid
    );

    this.data
      .updateEmployeeInfoForClientAgentAssignment(this.agent!)
      .then(() => console.log('agent clients list updated succesfully.'));
  }
  async startUpload(event: FileList) {
    if (this.profilePhotoUpload.busy) return;
    const file = event?.item(0);
    if (!file) return;
    if (!file.type.startsWith('image/')) { alert('Veuillez choisir une image.'); return; }
    if (file.size >= 20000000) { alert('La photo doit faire moins de 20 Mo.'); return; }
    const client = this.client;
    if (!client?.uid) { alert('Client introuvable.'); return; }
    const path = `clients-avatar/${client.uid}-${Date.now()}`;
    try {
      const photo = await this.profilePhotoUpload.save(this.storage, path, file,
        avatar => this.data.updateClientPictureData(client, avatar));
      if (photo) {
        this.url = photo.downloadURL!;
        if (this.client?.uid === client.uid) this.client.profilePicture = photo;
      }
    } catch (error) {
      this.data.logClientRegistrationError(error, 'profile-photo', client.uid);
      console.error('Client profile photo could not be saved:', error);
      alert('La photo du client n’a pas pu être enregistrée. Vérifiez votre connexion et réessayez. La photo précédente est conservée.');
    }
  }
  onImageClick(id: string): void {
    if (id === 'changeHomePicture' && this.isHomePictureUploading) return;
    if ((id === 'putPicture' || id === 'changePicture') && this.profilePhotoUpload.busy) return;
    const fileInput = document.getElementById(id) as HTMLInputElement;
    fileInput.click();
  }

  addComment() {
    if (this.comment === '' || this.personPostingComment === '') {
      alert('Remplissez toutes les données.');
      return;
    }
    let conf = confirm(`Êtes-vous sûr de vouloir publier ce commentaire`);
    if (!conf) {
      return;
    }
    try {
      const com = {
        name: this.personPostingComment,
        comment: this.comment,
        time: this.time.todaysDate(),
      };
      this.comments?.push(com);
      this.data
        .addCommentToClientProfile(this.client, this.comments)
        .then(() => {
          this.personPostingComment = '';
          this.comment = '';
        });
    } catch (error) {
      alert(
        "Une erreur s'est produite lors de la publication du commentaire. Essayer à nouveau."
      );
    }
  }

  deleteComment(index: number, event?: Event) {
    event?.stopPropagation();

    if (!this.auth.isAdmin) {
      return;
    }

    if (index < 0 || index >= this.comments.length) {
      return;
    }

    const conf = confirm('Êtes-vous sûr de vouloir supprimer ce commentaire ?');
    if (!conf) {
      return;
    }

    const previousComments = [...this.comments];
    const updated = this.comments.filter((_, i) => i !== index);
    const sanitized = this.stripUndefinedDeep(updated);

    this.comments = sanitized;
    this.data
      .addCommentToClientProfile(this.client, sanitized)
      .then(() => {
        alert('Commentaire supprimé avec succès !');
      })
      .catch((error) => {
        console.error(error);
        this.comments = previousComments;
        alert('Erreur lors de la suppression du commentaire.');
      });
  }

  async startRecording() {
    try {
      // 1) getUserMedia
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      // 2) pick a mimeType
      const preferredMimeTypes = [
        'audio/mp4;codecs=mp4a',
        'audio/ogg;codecs=opus',
        'audio/webm;codecs=opus',
      ];

      let selectedMimeType = '';
      for (const mt of preferredMimeTypes) {
        if (MediaRecorder.isTypeSupported(mt)) {
          selectedMimeType = mt;
          break;
        }
      }
      const options = selectedMimeType ? { mimeType: selectedMimeType } : {};

      // 3) create MediaRecorder
      this.mediaRecorder = new MediaRecorder(stream, options);
      this.audioChunks = [];

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data?.size > 0) {
          this.audioChunks.push(event.data);
        }
      };

      // 4) start
      this.mediaRecorder.start();
      this.isRecording = true;
      this.recordingProgress = 0;
      this.elapsedTime = '00:00';
      this.startTimer();

      console.log(
        'Recording started with mimeType:',
        selectedMimeType || 'browser default'
      );
    } catch (err) {
      console.error('Error accessing microphone:', err);
      alert(
        'Could not access the microphone. Check permissions and try again.'
      );
    }
  }

  stopRecording() {
    if (!this.mediaRecorder) return;

    // Stop the MediaRecorder
    this.mediaRecorder.stop();
    this.isRecording = false;
    clearInterval(this.recordingTimer);

    // Once it fully stops, combine the chunks into a single Blob
    this.mediaRecorder.onstop = () => {
      this.recordedBlob = new Blob(this.audioChunks, { type: 'audio/webm' });

      // Create a local URL for immediate playback
      this.recordedAudioURL = URL.createObjectURL(this.recordedBlob);

      console.log('Recording complete. Blob size:', this.recordedBlob.size);
      console.log('the local url', this.recordedAudioURL);
      // The user can now preview the audio right away
      // Force Angular to detect the new value
      this.cd.detectChanges();
    };
  }
  private startTimer() {
    let seconds = 0;
    this.recordingTimer = setInterval(() => {
      seconds++;
      this.elapsedTime = this.formatTime(seconds);
      this.recordingProgress = (seconds / 60) * 100; // Assuming max recording time is 60 seconds
    }, 1000);
  }
  private formatTime(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${this.pad(minutes)}:${this.pad(secs)}`;
  }
  getLimitedProgress(): number {
    return Math.min(this.recordingProgress, 100);
  }

  private pad(num: number): string {
    return num < 10 ? `0${num}` : `${num}`;
  }

  // Helper: Upload the audio if it exists, then post comment

  async uploadRecordedAudioAndThenPostComment() {
    try {
      // 1) Convert blob to File, upload to Firebase
      const fileName = `audio-${Date.now()}.webm`;
      const audioFile = new File([this.recordedBlob!], fileName, {
        type: this.recordedBlob!.type,
      });

      const path = `clients-audio/${this.client.uid}-${fileName}`;
      const uploadTask = await this.storage.upload(path, audioFile);
      this.commentAudioUrl = await uploadTask.ref.getDownloadURL();

      // 2) Now finalize posting the comment with the audio URL
      this.finalizeCommentPost(this.commentAudioUrl);
    } catch (error) {
      console.error('Error uploading recorded audio:', error);
      alert('Error uploading audio. Please try again.');
    }
  }

  postCommentWithoutAudio() {
    this.finalizeCommentPost('');
  }
  // Let user discard the current recording if they don’t want it
  discardAudio() {
    // 1) If we were actively recording, stop the recorder
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.isRecording = false;
    this.audioChunks = [];
    this.recordedBlob = undefined;
    this.recordedAudioURL = undefined;

    // 2) If we had selected an audio file to upload, clear that
    if (this.selectedAudioPreviewURL) {
      // Revoke the object URL to free memory
      URL.revokeObjectURL(this.selectedAudioPreviewURL);
    }
    this.selectedAudioPreviewURL = undefined;
    this.selectedAudioFile = undefined;
    // 3) Also reset the <input> value so the user can pick the same file again
    const input = document.getElementById('audioFile') as HTMLInputElement;
    if (input) {
      input.value = '';
    }

    console.log('Audio canceled/reset.');
  }

  // Optional: Example method to upload the recorded audio

  finalizeCommentPost(audioUrl: string) {
    const newComment: Comment = {
      name: this.personPostingComment,
      comment: this.comment,
      time: this.time.todaysDate(), // or new Date().toISOString()
      audioUrl: audioUrl,
    };

    // Add to local array (so it displays immediately)
    this.comments.push(newComment);

    // Update in Firestore
    this.data
      .addCommentToClientProfile(this.client, this.comments)
      .then(() => {
        this.personPostingComment = '';
        this.comment = '';
        this.commentAudioUrl = '';
        this.recordedBlob = undefined;
        this.recordedAudioURL = '';
        alert('Comment posted successfully!');
      })
      .catch((err) => {
        console.error(err);
        alert('Error posting comment.');
      });
  }

  // addCommentWithAudioFile() {
  //   // 1) Must have a name
  //   if (!this.personPostingComment || !this.personPostingComment.trim()) {
  //     alert('Veuillez saisir votre nom.');
  //     return;
  //   }

  //   // 2) Check for text or audio
  //   const hasText = this.comment && this.comment.trim().length > 0;
  //   const hasRecordedAudio = !!this.recordedBlob; // if user used mic
  //   const hasUploadedAudio = !!this.selectedAudioFile; // if user selected a file

  //   if (!hasText && !hasRecordedAudio && !hasUploadedAudio) {
  //     alert(
  //       'Veuillez saisir un commentaire OU un fichier audio (enregistré ou téléversé).'
  //     );
  //     return;
  //   }

  //   // 3) Confirm
  //   if (!confirm('Êtes-vous sûr de vouloir publier ce commentaire ?')) {
  //     return;
  //   }

  //   // 4) If we do have audio, upload it. Priority: recorded first, else selected file.
  //   if (hasRecordedAudio) {
  //     this.uploadRecordedBlobAndThenPostComment();
  //   } else if (hasUploadedAudio) {
  //     this.uploadSelectedFileAndThenPostComment();
  //   } else {
  //     // just text
  //     this.postCommentToFirestore('');
  //   }
  // }

  // Keep backward compatibility with your template call if needed:
  addCommentWithAudioFile() {
    this.addCommentWithMedia();
  }

  async addCommentWithMedia() {
    // 1) validate author name
    if (!this.personPostingComment || !this.personPostingComment.trim()) {
      alert('Veuillez saisir votre nom.');
      return;
    }

    const hasText = this.comment && this.comment.trim().length > 0;
    const hasRecordedAudio = !!this.recordedBlob;
    const hasUploadedAudio = !!this.selectedAudioFile;
    const hasImage = !!this.selectedImageFile;
    const hasVideo = !!this.selectedVideoFile;

    if (
      !hasText &&
      !hasRecordedAudio &&
      !hasUploadedAudio &&
      !hasImage &&
      !hasVideo
    ) {
      alert('Ajoutez un texte, un audio, une image ou une vidéo.');
      return;
    }

    if (!confirm('Êtes-vous sûr de vouloir publier ce commentaire ?')) return;
    this.isPosting = true;
    try {
      // 2) Upload audio if present
      let audio: { url: string; meta: AudioMeta } | null = null;
      if (hasRecordedAudio) {
        audio = await this.uploadRecordedBlobReturnUrl();
      } else if (hasUploadedAudio) {
        audio = await this.uploadSelectedAudioFileReturnUrl();
      }

      // 3) Upload media (image/video) in parallel
      const [imgAtt, vidAtt] = await Promise.all([
        this.uploadImageForComment(),
        this.uploadVideoForComment(),
      ]);
      const attachments: MediaAttachment[] = [imgAtt, vidAtt].filter(
        (x): x is MediaAttachment => x !== null
      );

      // 4) Post to Firestore with attachments + audio (+audio meta)
      await this.postCommentToFirestoreWithAttachments(audio, attachments);

      // 5) Reset local UI state
      this.clearSelectedImage();
      this.clearSelectedVideo();
      this.discardAudio();
    } catch (e) {
      console.error(e);
      alert('Erreur lors de l’envoi des pièces jointes.');
    } finally {
      this.isPosting = false;
      this.cd.detectChanges();
    }
  }

  // Recorded audio -> return URL + meta with capture time = now
  private async uploadRecordedBlobReturnUrl(): Promise<{
    url: string;
    meta: AudioMeta;
  }> {
    const fileName = `recorded-${Date.now()}.webm`;
    const mimeType = this.recordedBlob?.type || 'audio/webm';
    const durationSec = this.recordedBlob
      ? await this.getAudioDurationFromBlob(this.recordedBlob)
      : undefined;

    const audioFile = new File([this.recordedBlob!], fileName, {
      type: mimeType,
    });

    const meta: AudioMeta = {
      mimeType,
      durationSec,
      captureTimeOriginalISO: new Date().toISOString(),
      captureTimeSource: 'recordTime',
    };

    const path = `clients-audio/${this.client.uid}-${fileName}`;
    const uploadTask = await this.storage.upload(path, audioFile, {
      customMetadata: {
        captureTimeOriginalISO: meta.captureTimeOriginalISO!,
        captureTimeSource: meta.captureTimeSource!,
        durationSec: (meta.durationSec ?? '').toString(),
        mimeType: mimeType,
      },
      contentType: mimeType,
    });
    const url = await uploadTask.ref.getDownloadURL();
    return { url, meta };
  }

  // Uploaded audio file -> return URL + meta read via MediaInfo (fallback to lastModified)
  private async uploadSelectedAudioFileReturnUrl(): Promise<{
    url: string;
    meta: AudioMeta;
  }> {
    const file = this.selectedAudioFile!;
    const fileName = `upload-${Date.now()}-${file.name}`;
    const path = `clients-audio/${this.client.uid}-${fileName}`;

    const meta = await this.analyzeAudioFile(file);

    const uploadTask = await this.storage.upload(path, file, {
      customMetadata: {
        captureTimeOriginalISO:
          meta.captureTimeOriginalISO || new Date().toISOString(),
        captureTimeSource: meta.captureTimeSource || 'uploadTime',
        durationSec: (meta.durationSec ?? '').toString(),
        bitrateKbps: (meta.bitrateKbps ?? '').toString(),
        mimeType: meta.mimeType || '',
      },
      contentType: file.type || undefined,
    });
    const url = await uploadTask.ref.getDownloadURL();
    return { url, meta };
  }

  private async postCommentToFirestoreWithAttachments(
    audio: { url: string; meta?: AudioMeta } | null,
    attachments: MediaAttachment[]
  ): Promise<void> {
    const newComment: any = {
      name: this.personPostingComment!,
      time: this.time.todaysDate(),
      ...(this.comment && this.comment.trim()
        ? { comment: this.comment.trim() }
        : {}),
      ...(audio?.url ? { audioUrl: audio.url } : {}),
      ...(audio?.meta ? { audioMeta: audio.meta } : {}),
      ...(attachments.length ? { attachments } : {}),
    };

    const updated = [...this.comments, newComment];
    const sanitized = this.stripUndefinedDeep(updated);
    const galleryPictures = attachments
      .filter(
        (attachment): attachment is ImageAttachment =>
          attachment.type === 'image'
      )
      .map((attachment) =>
        commentImageToGalleryPicture(attachment, {
          id: attachment.galleryPictureId,
          uploadedAt: attachment.uploadedAt,
          uploadedBy: attachment.uploadedBy,
          uploadedByName: this.personPostingComment?.trim(),
        })
      );

    try {
      await this.data.addCommentToClientProfileWithGalleryPictures(
        this.client,
        sanitized,
        galleryPictures
      );
      this.comments = sanitized;
      this.client.comments = sanitized;
      if (galleryPictures.length) {
        this.client.galleryPictures = {
          ...(this.client.galleryPictures ?? {}),
          ...Object.fromEntries(
            galleryPictures.map((picture) => [picture.id, picture])
          ),
        };
      }
      this.personPostingComment = '';
      this.comment = '';
      alert('Commentaire publié avec succès !');
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  private async uploadRecordedBlobAndThenPostComment() {
    try {
      // Convert Blob -> File
      const fileName = `recorded-${Date.now()}.webm`;
      const audioFile = new File([this.recordedBlob!], fileName, {
        type: this.recordedBlob!.type,
      });

      const path = `clients-audio/${this.client.uid}-${fileName}`;
      const uploadTask = await this.storage.upload(path, audioFile);
      const downloadURL = await uploadTask.ref.getDownloadURL();

      // Now finalize
      this.postCommentToFirestore(downloadURL);

      // Reset local fields
      this.recordedBlob = undefined;
      this.recordedAudioURL = '';
    } catch (error) {
      console.error('Error uploading recorded blob:', error);
      alert('Erreur lors du téléversement de votre enregistrement.');
    }
  }

  private async uploadSelectedFileAndThenPostComment() {
    try {
      const fileName = `upload-${Date.now()}-${this.selectedAudioFile?.name}`;
      const path = `clients-audio/${this.client.uid}-${fileName}`;

      const uploadTask = await this.storage.upload(
        path,
        this.selectedAudioFile!
      );
      const downloadURL = await uploadTask.ref.getDownloadURL();

      // Now finalize
      this.postCommentToFirestore(downloadURL);

      // Reset local fields
      if (this.selectedAudioPreviewURL) {
        URL.revokeObjectURL(this.selectedAudioPreviewURL);
      }
      this.selectedAudioPreviewURL = undefined;
      this.selectedAudioFile = undefined;
    } catch (error) {
      console.error('Error uploading selected file:', error);
      alert('Erreur lors du téléversement du fichier audio.');
    }
  }

  private postCommentToFirestore(audioUrl: string) {
    const newComment: any = {
      name: this.personPostingComment!,
      time: this.time.todaysDate(),
      ...(this.comment && this.comment.trim()
        ? { comment: this.comment.trim() }
        : {}),
      ...(audioUrl ? { audioUrl } : {}),
    };

    const updated = [...this.comments, newComment];
    const sanitized = this.stripUndefinedDeep(updated);

    this.comments = sanitized;

    this.data
      .addCommentToClientProfile(this.client, sanitized)
      .then(() => {
        this.personPostingComment = '';
        this.comment = '';
        alert('Commentaire publié avec succès!');
      })
      .catch((error) => {
        console.error(error);
        alert('Erreur lors de la publication du commentaire.');
      });
  }

  formatISOToDRC(iso?: string): string {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      const fmt = new Intl.DateTimeFormat('fr-CD', {
        timeZone: 'Africa/Kinshasa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      // Build "dd/MM/yyyy HH:mm:ss"
      const parts = fmt.formatToParts(d).reduce((acc: any, p) => {
        acc[p.type] = p.value;
        return acc;
      }, {});
      return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
    } catch {
      return iso!;
    }
  }

  /** Parse "+01:00" / "-07:00" -> minutes offset */
  private parseTZOffset(str?: string): number | undefined {
    if (!str) return undefined;
    const m = str.match(/^([+-])(\d{2}):?(\d{2})?$/);
    if (!m) return undefined;
    const sign = m[1] === '-' ? -1 : 1;
    const hh = parseInt(m[2], 10);
    const mm = m[3] ? parseInt(m[3], 10) : 0;
    return sign * (hh * 60 + mm);
  }

  /** Extract Y/M/D/h/m/s from a Date or EXIF-like string "YYYY:MM:DD HH:mm:ss" */
  private extractYMDHMS(dt: any): {
    Y: number;
    M: number;
    D: number;
    h: number;
    mi: number;
    s: number;
  } | null {
    if (!dt) return null;
    if (dt instanceof Date) {
      return {
        Y: dt.getFullYear(),
        M: dt.getMonth() + 1,
        D: dt.getDate(),
        h: dt.getHours(),
        mi: dt.getMinutes(),
        s: dt.getSeconds(),
      };
    }
    const m = String(dt).match(
      /(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/
    );
    if (!m) return null;
    const [, Y, M, D, h, mi, s] = m.map(Number);
    return { Y, M, D, h, mi, s };
  }

  /**
   * Convert an EXIF local time (no tz) to a true ISO by assuming it was taken
   * in a given timezone. Default: Africa/Kinshasa (UTC+1, no DST).
   */
  private exifLocalToISO(
    dt: any,
    assumedOffsetMinutes = 60
  ): string | undefined {
    const parts = this.extractYMDHMS(dt);
    if (!parts) return undefined;
    const { Y, M, D, h, mi, s } = parts;
    // EXIF local time -> UTC instant = local - offset
    const utcMs =
      Date.UTC(Y, M - 1, D, h, mi, s) - assumedOffsetMinutes * 60 * 1000;
    return new Date(utcMs).toISOString();
  }

  private toISO(d: Date | string | undefined | null): string | undefined {
    if (!d) return undefined;
    if (d instanceof Date) return d.toISOString();
    const maybe = new Date(d);
    return isNaN(maybe.getTime()) ? undefined : maybe.toISOString();
  }

  async onImageSelected(fileList: FileList | null) {
    if (!fileList || !fileList.length) return;
    const file = fileList[0];

    if (file.size > 10 * 1024 * 1024) {
      // 10 MB
      alert("L'image dépasse 10MB.");
      return;
    }
    if (!file.type.startsWith('image/')) {
      alert('Veuillez choisir un fichier image.');
      return;
    }

    this.selectedImageFile = file;
    this.selectedImagePreviewURL = URL.createObjectURL(file);
    this.imageMetaWH = null;
    this.imageGPS = null;
    this.imageCaptureTimeISO = undefined;
    this.imageCaptureTimeSource = undefined;

    // Read width/height quickly
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.imageMetaWH = { width: img.width, height: img.height };
        resolve();
      };
      img.src = this.selectedImagePreviewURL!;
    });

    // Extract EXIF (DateTimeOriginal, GPS)
    try {
      const { default: exifr } = await import('exifr');
      const exif: any = await exifr.parse(file, {
        gps: true,
        tiff: true,
        exif: true,
        ifd1: false,
        xmp: true,
      });

      const dt = exif?.DateTimeOriginal || exif?.CreateDate || exif?.ModifyDate;

      // Prefer embedded offset if present; else assume Kinshasa (+01:00 = 60 min)
      let offsetMin = this.parseTZOffset(
        exif?.OffsetTimeOriginal || exif?.OffsetTime
      );
      // Some cameras store TimeZoneOffset as number or array of hours
      if (offsetMin == null) {
        const tzo: any = exif?.TimeZoneOffset;
        if (typeof tzo === 'number') offsetMin = tzo * 60;
        else if (Array.isArray(tzo) && typeof tzo[0] === 'number')
          offsetMin = tzo[0] * 60;
      }
      if (offsetMin == null) offsetMin = 60; // default Africa/Kinshasa

      let iso: string | undefined;
      if (dt) iso = this.exifLocalToISO(dt, offsetMin);

      if (iso) {
        this.imageCaptureTimeISO = iso;
        this.imageCaptureTimeSource = 'exif';
      } else {
        // fallback: file last modified (as UTC ISO)
        this.imageCaptureTimeISO = new Date(file.lastModified).toISOString();
        this.imageCaptureTimeSource = 'fileLastModified';
      }

      if (
        typeof exif?.latitude === 'number' &&
        typeof exif?.longitude === 'number'
      ) {
        this.imageGPS = {
          lat: exif.latitude,
          lng: exif.longitude,
          alt: exif.altitude,
        };
      }
    } catch {
      // EXIF stripped; fallback
      this.imageCaptureTimeISO = new Date(file.lastModified).toISOString();
      this.imageCaptureTimeSource = 'fileLastModified';
    }

    // reset input so picking the same file later triggers change
    const input = document.getElementById('imageFile') as HTMLInputElement;
    if (input) input.value = '';
  }

  clearSelectedImage() {
    if (this.selectedImagePreviewURL)
      URL.revokeObjectURL(this.selectedImagePreviewURL);
    this.selectedImageFile = undefined;
    this.selectedImagePreviewURL = undefined;
    this.imageCaptureTimeISO = undefined;
    this.imageCaptureTimeSource = undefined;
    this.imageMetaWH = null;
    this.imageGPS = null;
  }

  async onVideoSelected(fileList: FileList | null) {
    if (!fileList || !fileList.length) return;
    const file = fileList[0];

    if (file.size > 100 * 1024 * 1024) {
      // 100 MB
      alert('La vidéo dépasse 100MB.');
      return;
    }
    if (!file.type.startsWith('video/')) {
      alert('Veuillez choisir un fichier vidéo.');
      return;
    }

    this.selectedVideoFile = file;
    this.selectedVideoPreviewURL = URL.createObjectURL(file);
    this.videoMeta = {};

    // MediaInfo (heavy-ish, but client-side)
    try {
      const { default: MediaInfo } = await import('mediainfo.js');
      const mediaInfo = await MediaInfo({ format: 'object' });

      const getSize = () => file.size;
      const readChunk = (size: number, offset: number) =>
        new Promise<Uint8Array>((resolve) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(new Uint8Array(reader.result as ArrayBuffer));
          reader.readAsArrayBuffer(file.slice(offset, offset + size));
        });

      const res: any = await mediaInfo.analyzeData(getSize, readChunk);
      const tracks: any[] = res?.media?.track || [];
      const general =
        tracks.find((t) => (t['@type'] || t.Type) === 'General') || {};
      const videoTrack =
        tracks.find((t) => (t['@type'] || t.Type) === 'Video') || {};

      // Dates come like "UTC 2024-06-30 14:22:10"
      const rawDate: string | undefined =
        general.Encoded_Date ||
        general.Tagged_Date ||
        general.Mastered_Date ||
        general.File_Last_Modified_Date;

      const parseUtcLike = (s?: string): string | undefined => {
        if (!s) return undefined;
        const m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
        if (!m) return undefined;
        const [_, Y, M, D, h, m2, s2] = m.map(Number);
        return new Date(Date.UTC(Y, M - 1, D, h, m2, s2)).toISOString();
      };

      const isoMaybe = parseUtcLike(rawDate);
      if (isoMaybe) {
        this.videoCaptureTimeISO = isoMaybe;
        this.videoCaptureTimeSource = 'mediainfo';
      } else {
        this.videoCaptureTimeISO = new Date(file.lastModified).toISOString();
        this.videoCaptureTimeSource = 'fileLastModified';
      }

      // Dimensions / duration
      const width = Number(videoTrack?.Width) || undefined;
      const height = Number(videoTrack?.Height) || undefined;
      // MediaInfo duration often ms
      const durationMs =
        Number(general?.Duration) || Number(videoTrack?.Duration) || undefined;
      const durationSec =
        typeof durationMs === 'number' && !isNaN(durationMs)
          ? Math.round(durationMs / 1000)
          : undefined;

      this.videoMeta = { width, height, durationSec };
    } catch {
      // fallback
      this.videoCaptureTimeISO = new Date(file.lastModified).toISOString();
      this.videoCaptureTimeSource = 'fileLastModified';
      this.videoMeta = {};
    }

    // reset input
    const input = document.getElementById('videoFile') as HTMLInputElement;
    if (input) input.value = '';
  }

  clearSelectedVideo() {
    if (this.selectedVideoPreviewURL)
      URL.revokeObjectURL(this.selectedVideoPreviewURL);
    this.selectedVideoFile = undefined;
    this.selectedVideoPreviewURL = undefined;
    this.videoCaptureTimeISO = undefined;
    this.videoCaptureTimeSource = undefined;
    this.videoMeta = null;
  }
  private async uploadImageForComment(): Promise<ImageAttachment | null> {
    if (!this.selectedImageFile) return null;

    const file = this.selectedImageFile;
    const captureISO = this.imageCaptureTimeISO || new Date().toISOString();
    const captureSrc = this.imageCaptureTimeSource || 'uploadTime';
    const attachmentId = `comment-image-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const uploadedAt = new Date().toISOString();

    const path = `clients-media/images/${this.client.uid}-${attachmentId}-${file.name}`;
    const metadata = {
      contentType: file.type,
      customMetadata: {
        captureTimeOriginalISO: captureISO,
        captureTimeSource: captureSrc,
        width: this.imageMetaWH?.width?.toString() || '',
        height: this.imageMetaWH?.height?.toString() || '',
        gps_lat: this.imageGPS?.lat?.toString() || '',
        gps_lng: this.imageGPS?.lng?.toString() || '',
        gps_alt: this.imageGPS?.alt?.toString() || '',
      },
    };

    const uploadTask = await this.storage.upload(path, file, metadata);
    const url = await uploadTask.ref.getDownloadURL();

    const att: ImageAttachment = {
      id: attachmentId,
      type: 'image',
      url,
      name: file.name,
      path,
      mimeType: file.type,
      size: file.size,
      uploadedAt,
      uploadedBy: this.auth.currentUser?.uid,
      galleryPictureId: attachmentId,
      ...(this.imageMetaWH?.width !== undefined
        ? { width: this.imageMetaWH.width }
        : {}),
      ...(this.imageMetaWH?.height !== undefined
        ? { height: this.imageMetaWH.height }
        : {}),
      ...(captureISO ? { captureTimeOriginalISO: captureISO } : {}),
      ...(captureSrc ? { captureTimeSource: captureSrc } : {}),
      ...(this.imageGPS
        ? {
            gps: {
              lat: this.imageGPS.lat,
              lng: this.imageGPS.lng,
              ...(this.imageGPS.alt !== undefined
                ? { alt: this.imageGPS.alt }
                : {}),
            },
          }
        : {}),
    };

    return att;
  }

  private async uploadVideoForComment(): Promise<VideoAttachment | null> {
    if (!this.selectedVideoFile) return null;

    const file = this.selectedVideoFile;
    const captureISO = this.videoCaptureTimeISO || new Date().toISOString();
    const captureSrc = this.videoCaptureTimeSource || 'uploadTime';

    const path = `clients-media/videos/${this.client.uid}-${Date.now()}-${
      file.name
    }`;
    const metadata = {
      contentType: file.type,
      customMetadata: {
        captureTimeOriginalISO: captureISO,
        captureTimeSource: captureSrc,
        width: this.videoMeta?.width?.toString() || '',
        height: this.videoMeta?.height?.toString() || '',
        durationSec: this.videoMeta?.durationSec?.toString() || '',
      },
    };

    const uploadTask = await this.storage.upload(path, file, metadata);
    const url = await uploadTask.ref.getDownloadURL();

    const att: VideoAttachment = {
      type: 'video',
      url,
      mimeType: file.type,
      size: file.size,
      ...(this.videoMeta?.width !== undefined
        ? { width: this.videoMeta.width }
        : {}),
      ...(this.videoMeta?.height !== undefined
        ? { height: this.videoMeta.height }
        : {}),
      ...(this.videoMeta?.durationSec !== undefined
        ? { durationSec: this.videoMeta.durationSec }
        : {}),
      ...(captureISO ? { captureTimeOriginalISO: captureISO } : {}),
      ...(captureSrc ? { captureTimeSource: captureSrc } : {}),
    };

    return att;
  }

  private stripUndefinedDeep<T>(value: T): T {
    if (Array.isArray(value)) {
      return value
        .map((v) => this.stripUndefinedDeep(v))
        .filter((v) => v !== undefined) as unknown as T;
    }
    if (value && typeof value === 'object') {
      const out: any = {};
      for (const [k, v] of Object.entries(value as any)) {
        if (v === undefined) continue;
        out[k] = this.stripUndefinedDeep(v as any);
      }
      return out;
    }
    return value;
  }

  /** Re-usable parser for "UTC 2024-06-30 14:22:10" like strings from MediaInfo */
  private parseUtcLike(s?: string): string | undefined {
    if (!s) return undefined;
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!m) return undefined;
    const [_, Y, M, D, h, m2, s2] = m.map(Number);
    return new Date(Date.UTC(Y, M - 1, D, h, m2, s2)).toISOString();
  }

  /** Decode duration using Web Audio API when we have a Blob (for recordings) */
  private async getAudioDurationFromBlob(
    blob: Blob
  ): Promise<number | undefined> {
    try {
      const arrayBuf = await blob.arrayBuffer();
      const audioCtx = new (window.AudioContext ||
        (window as any).webkitAudioContext)();
      const decoded = await audioCtx.decodeAudioData(arrayBuf.slice(0));
      return Math.round(decoded.duration);
    } catch {
      return undefined;
    }
  }

  /** Read audio metadata (duration/bitrate/capture date) using mediainfo.js */
  private async analyzeAudioFile(file: File): Promise<AudioMeta> {
    try {
      const { default: MediaInfo } = await import('mediainfo.js');
      const mediaInfo = await MediaInfo({ format: 'object' });
      const getSize = () => file.size;
      const readChunk = (size: number, offset: number) =>
        new Promise<Uint8Array>((resolve) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve(new Uint8Array(reader.result as ArrayBuffer));
          reader.readAsArrayBuffer(file.slice(offset, offset + size));
        });

      const res: any = await mediaInfo.analyzeData(getSize, readChunk);
      const tracks: any[] = res?.media?.track || [];
      const general =
        tracks.find((t) => (t['@type'] || t.Type) === 'General') || {};
      const audio =
        tracks.find((t) => (t['@type'] || t.Type) === 'Audio') || {};

      const rawDate: string | undefined =
        general.Encoded_Date ||
        general.Tagged_Date ||
        general.Mastered_Date ||
        general.File_Last_Modified_Date;

      const captureISO =
        this.parseUtcLike(rawDate) || new Date(file.lastModified).toISOString();

      const durationMs = Number(general.Duration) || Number(audio.Duration);
      const durationSec = Number.isFinite(durationMs)
        ? Math.round(durationMs / 1000)
        : undefined;

      const bitrate = Number(audio.BitRate) || Number(general.OverallBitRate);
      const bitrateKbps = Number.isFinite(bitrate)
        ? Math.round(bitrate / 1000)
        : undefined;

      return {
        mimeType: file.type || undefined,
        durationSec,
        bitrateKbps,
        captureTimeOriginalISO: captureISO,
        captureTimeSource: this.parseUtcLike(rawDate)
          ? 'mediainfo'
          : 'fileLastModified',
      };
    } catch {
      // Fall back to file modified time only
      return {
        mimeType: file.type || undefined,
        captureTimeOriginalISO: new Date(file.lastModified).toISOString(),
        captureTimeSource: 'fileLastModified',
      };
    }
  }

  get allPhones(): string[] {
    // Current first, then previous; normalize + dedupe
    const raw = [
      this.client?.phoneNumber || '',
      ...(this.client?.previousPhoneNumbers || []),
    ].filter(Boolean);

    const norm = (x: string) => x.replace(/\D+/g, '');
    const out: string[] = [];
    for (const p of raw) {
      if (!out.some((q) => norm(q) === norm(p))) out.push(p);
    }
    return out;
  }

  togglePhoneHistory(): void {
    if (!this.allPhones.length) return;
    this.showPhoneHistory = !this.showPhoneHistory;
  }

  @HostListener('document:click', ['$event'])
  onDocClick(ev: Event) {
    const target = ev.target as Node;
    if (this.showPhoneHistory) {
      const phoneHost = this.phoneHistoryRef?.nativeElement as
        | HTMLElement
        | undefined;
      if (phoneHost && !phoneHost.contains(target)) {
        this.showPhoneHistory = false;
      }
    }
    if (this.showBonusHistory) {
      const bonusHost = this.bonusHistoryRef?.nativeElement as
        | HTMLElement
        | undefined;
      if (bonusHost && !bonusHost.contains(target)) {
        this.showBonusHistory = false;
      }
    }
  }

  get homePictureHistory(): Avatar[] {
    const currentUrl = this.client?.homePicture?.downloadURL || '';
    const out: Avatar[] = [];
    for (const picture of this.client?.previousHomePictures || []) {
      if (!picture?.downloadURL || picture.downloadURL === currentUrl) continue;
      if (!out.some((item) => item.downloadURL === picture.downloadURL)) {
        out.push(picture);
      }
    }
    return out;
  }

  openHomePictureHistory(): void {
    if (!this.homePictureHistory.length) return;
    this.selectedHomePictureHistoryIndex = 0;
    this.isHomePictureHistoryVisible = true;
  }

  closeHomePictureHistory(): void {
    this.isHomePictureHistoryVisible = false;
  }

  get selectedHomePictureHistory(): Avatar | undefined {
    return this.homePictureHistory[this.selectedHomePictureHistoryIndex];
  }

  shiftHomePictureHistory(direction: number): void {
    const total = this.homePictureHistory.length;
    if (total <= 1) return;
    this.selectedHomePictureHistoryIndex =
      (this.selectedHomePictureHistoryIndex + direction + total) % total;
  }

  homePictureHistoryDate(picture: Avatar): string {
    const raw = (picture as any)?.replacedAt;
    if (!raw) return 'Ancienne photo';
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return 'Ancienne photo';
    return date.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  async copy(p: string) {
    try {
      await navigator.clipboard.writeText(p);
      this.copied = p;
      setTimeout(() => (this.copied = undefined), 1200);
    } catch {
      alert('Impossible de copier.');
    }
  }

  formatPhone(val?: string): string {
    const d = (val || '').replace(/\D+/g, '');
    if (!d) return '—';
    // (XXX) XXX-XXXX for 10 digits
    if (d.length === 10)
      return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 10)}`;
    // E.164-ish: split country / rest for 11–13 digits
    if (d.length >= 11 && d.length <= 13) {
      return `+${d.slice(0, d.length - 9)} ${d.slice(-9, -6)} ${d.slice(
        -6,
        -3
      )} ${d.slice(-3)}`;
    }
    // Fallback: group by 3s from the end
    return d.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  /** ---------- Client Transfer Feature ---------- */
  showClientTransferSection = false;
  allUsers: User[] = [];
  selectedTargetLocationUserId: string | null = null;
  transferWord = '';
  clientTransferInProgress = false;
  clientTransferSuccess = false;
  clientTransferError = '';
  currentLocationUserId: string = '';
  transferActionInProgress = false;
  transferActionType: 'accept' | 'reject' | null = null;

  toggleClientTransferSection(): void {
    this.showClientTransferSection = !this.showClientTransferSection;
    this.transferWord = '';
    if (this.showClientTransferSection && this.allUsers.length === 0) {
      this.loadAllUsers();
    }
    // Get current location user ID
    if (this.auth.currentUser?.uid) {
      this.currentLocationUserId = this.auth.currentUser.uid;
    }
  }

  private loadAllUsers(): void {
    this.auth.getTransferDestinations().subscribe((users: User[]) => {
      const list = users ?? [];
      this.clientTransferError = list.length ? '' : 'Aucune destination autorisée pour cette localisation.';
      this.allUsers = list.slice().sort((a: User, b: User) => {
        const nameA = (
          a.firstName ||
          a.lastName ||
          a.email ||
          ''
        ).toLowerCase();
        const nameB = (
          b.firstName ||
          b.lastName ||
          b.email ||
          ''
        ).toLowerCase();
        return nameA.localeCompare(nameB);
      });
    });
  }

  async copyClientToLocation(): Promise<void> {
    if (this.clientTransferInProgress) return;
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    if (!this.selectedTargetLocationUserId) {
      alert('Veuillez sélectionner une localisation de destination.');
      return;
    }

    if (this.currentLocationUserId === this.selectedTargetLocationUserId) {
      alert(
        'Le client est déjà dans cette localisation. Veuillez sélectionner une autre localisation.'
      );
      return;
    }

    if (
      !confirm(
        `Êtes-vous sûr de vouloir transférer ce client (${this.client.firstName} ${this.client.lastName}) vers la nouvelle localisation ? Le dossier original reste sur place tant que le transfert est en attente.\n\nL'agent associé ne sera pas transféré et devra être réassigné à la nouvelle localisation.`
      )
    ) {
      return;
    }

    this.clientTransferInProgress = true;
    this.clientTransferSuccess = false;
    this.clientTransferError = '';

    try {
      await this.auth.copyClientToLocation(
        this.currentLocationUserId,
        this.client.uid,
        this.selectedTargetLocationUserId,
        this.transferWord
      );

      this.clientTransferSuccess = true;
      this.clientTransferError = '';

      // Reset selection
      this.selectedTargetLocationUserId = null;

      setTimeout(() => {
        this.clientTransferSuccess = false;
      }, 5000);
    } catch (error: any) {
      console.error('Error transferring client:', error);
      this.clientTransferError =
        error?.message ||
        "Une erreur s'est produite lors du transfert du client.";
      this.clientTransferSuccess = false;
    } finally {
      this.transferWord = '';
      this.clientTransferInProgress = false;
    }
  }

  async acceptTransfer(): Promise<void> {
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    if (this.client.transferStatus !== 'pending') {
      alert("Ce client n'a pas de transfert en attente.");
      return;
    }

    if (
      !confirm(
        `Êtes-vous sûr de vouloir accepter le transfert de ce client (${this.client.firstName} ${this.client.lastName}) ? Cette action supprime le dossier de la localisation d’origine.`
      )
    ) {
      return;
    }

    this.transferActionInProgress = true;
    this.transferActionType = 'accept';

    try {
      // Accepting a transfer atomically refreshes the destination copy from
      // the source and removes the source document, preventing double-counting.
      await this.auth.acceptClientTransfer(this.client);

      // Update local client object
      this.client.transferStatus = 'accepted';

      alert('Transfert accepté avec succès !');
    } catch (error: any) {
      console.error('Error accepting transfer:', error);
      alert(
        "Une erreur s'est produite lors de l'acceptation du transfert. Réessayez."
      );
    } finally {
      this.transferActionInProgress = false;
      this.transferActionType = null;
    }
  }

  async rejectTransfer(): Promise<void> {
    if (!this.client?.uid) {
      alert('Client introuvable.');
      return;
    }

    if (this.client.transferStatus !== 'pending') {
      alert("Ce client n'a pas de transfert en attente.");
      return;
    }

    if (
      !confirm(
        `Êtes-vous sûr de vouloir rejeter le transfert de ce client (${this.client.firstName} ${this.client.lastName}) ?\n\nLe client sera supprimé de cette localisation.`
      )
    ) {
      return;
    }

    this.transferActionInProgress = true;
    this.transferActionType = 'reject';

    try {
      // A pending transfer was never credited to this location's aggregates,
      // so rejection only removes the copied client document.
      await this.auth.deleteClient(this.client);

      // Remove client from agent list if agent exists
      if (this.agent && this.agent.uid) {
        this.removeClientFromAgentList();
      }

      alert('Transfert rejeté. Le client a été supprimé de cette localisation.');
      this.router.navigate(['/client-info/']);
    } catch (error: any) {
      console.error('Error rejecting transfer:', error);
      alert(
        "Une erreur s'est produite lors du rejet du transfert. Réessayez."
      );
    } finally {
      this.transferActionInProgress = false;
      this.transferActionType = null;
    }
  }
}
