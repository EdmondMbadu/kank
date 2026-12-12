import { ClientPhotoUploadState } from 'src/app/utils/client-photo-upload-state.util';
import {
  auditConversationCycleStartedAt,
  currentAuditConversationAudios,
  isAuditAudioRecordedBeforeCycle,
} from 'src/app/utils/audit-conversation-audio.util';
import { Component, ElementRef, HostListener, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AuditConversationAudioAttachment,
  Client,
  Comment,
} from 'src/app/models/client';
import { Avatar, Employee } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { DataService, InvestigationMediaErrorStage } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { Audit, PendingClient } from 'src/app/models/management';
import { mediaErrorServerDetails } from 'src/app/utils/media-error-diagnostics.util';
import { isRetryableStorageError } from 'src/app/utils/client-photo-recovery.util';
import type { AuditMediaUploadResult } from 'src/app/utils/audit-media-upload.util';

type AuditClientCommentType = 'no_answer' | 'fraud' | 'other';
type AuditClientCommentAttachmentKind = 'image' | 'audio' | 'video';

@Component({
  selector: 'app-register-portal',
  templateUrl: './register-portal.component.html',
  styleUrls: ['./register-portal.component.css'],
})
export class RegiserPortalComponent {
  readonly auditAudioAccept =
    '.m4a,.mp3,.wav,.aac,.caf,.aif,.aiff,.amr,.flac,.ogg,.webm,.3gp,.3gpp,.3gpp2,.mp4,audio/mp4,audio/x-m4a,audio/aac,audio/mpeg,audio/wav,audio/x-wav,audio/aiff,audio/x-aiff,audio/3gpp,audio/3gpp2,audio/amr,audio/flac,audio/ogg,audio/webm,audio/*';
  readonly auditAudioMaxSizeMb = 40;
  readonly auditAudioMaxSizeBytes =
    this.auditAudioMaxSizeMb * 1024 * 1024;
  readonly auditConversationInlineInputId = 'auditConversationAudioInline';
  readonly auditConversationModalInputId = 'auditConversationAudioModal';
  readonly auditClientCommentAttachmentInputId =
    'auditClientCommentAttachment';
  readonly auditClientCommentAttachmentMaxSizeMb = 40;
  readonly auditClientCommentAttachmentMaxSizeBytes =
    this.auditClientCommentAttachmentMaxSizeMb * 1024 * 1024;
  readonly auditClientCommentTypes: Array<{
    value: AuditClientCommentType;
    label: string;
    tone: string;
  }> = [
    {
      value: 'no_answer',
      label: "Client n'a pas répondu à l'appel",
      tone: 'amber',
    },
    {
      value: 'fraud',
      label: 'Client fraude',
      tone: 'red',
    },
    {
      value: 'other',
      label: 'Autres',
      tone: 'slate',
    },
  ];
  private readonly supportedAudioExtensions = new Set([
    'm4a',
    'mp3',
    'wav',
    'aac',
    'caf',
    'aif',
    'aiff',
    'amr',
    'flac',
    'ogg',
    'webm',
    '3gp',
    '3gpp',
    '3gpp2',
    'mp4',
  ]);
  // === Performance Ring shared state ===
  size = 260;
  strokeWidth = 16;
  center = this.size / 2;
  radius2 = this.center - this.strokeWidth / 2;

  // unique gradient IDs for the two rings
  gradIdCredit = `gradPerfRingC-${Math.random().toString(36).slice(2)}`;
  gradIdWorth = `gradPerfRingW-${Math.random().toString(36).slice(2)}`;

  // tick angles (every 10%)
  ticks: number[] = Array.from({ length: 10 }, (_, i) => i * 36);

  // Month/Year label
  currentMonth = new Date().getMonth();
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

  // Clamp + compute stroke dasharray for any value
  progressDasharrayFor(val: number): string {
    const v = Math.max(0, Math.min(100, val ?? 0));
    const c = 2 * Math.PI * this.radius2;
    const filled = c * (v / 100);
    return `${filled} ${c - filled}`;
  }

  // Use ComputationService's gradient
  colorForPerf(v: number): string {
    const clamped = Math.max(0, Math.min(100, v ?? 0));
    return this.compute.getGradientColor(clamped);
  }

  // Convenient getters for values
  get creditScoreValue(): number {
    const raw = Number(this.client?.creditScore);
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0;
  }

  get worthinessValue(): number {
    const raw = Number(this.client?.creditworthinessScore);
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0;
  }

  client = new Client();
  readonly profilePhotoUpload = new ClientPhotoUploadState();
  minPay = '';
  employees: Employee[] = [];
  agent?: Employee = { firstName: '-' };
  url: string = '';
  agentVerifyingName: string = '';
  agentSubmmittedVerification: string = '';
  agentVerifiedAt: string = '';
  age: number | null = null; // ← nouveau
  birthDateDisplay = '';

  showPhoneHistory = false;
  isHomePictureHistoryVisible = false;
  selectedHomePictureHistoryIndex = 0;
  selectedHomePictureUrl = '';
  copied?: string;

  @ViewChild('phoneHistory', { static: false }) phoneHistoryRef?: ElementRef;

  showAuditConfirmation: boolean = false;
  private auditSaveStage: InvestigationMediaErrorStage = 'upload';
  private auditCommentSaveStage: InvestigationMediaErrorStage = 'upload';
  private auditPageScroll?: {
    x: number;
    y: number;
    styles: Pick<CSSStyleDeclaration, 'position' | 'top' | 'left' | 'width' | 'overflow'>;
  };
  showAuditConversation = false;
  isConfirmed: boolean = false;
  audits: Audit[] = [];
  suspiciousReason = '';
  similarClients: Array<{ link: string; label: string; overlap: number }> = [];
  showSimilarClients = true;

  // ====== Nouveaux champs ======
  showRefundDialog = false;
  selectedReturnDate = ''; // ISO yyyy-MM-dd (lié à l’input date)
  minReturnDate = ''; // ISO de demain (initialisé dans ngOnInit)

  id: any = '';
  paymentDate = '';
  debtStart = '';
  requestDate = '';
  requestDeliveryDateLabel = '';
  requestSubmittedDateLabel = '';
  debtEnd = '';
  worhty? = '';
  savings: string = '0';
  public graphWorthiness = {
    data: [
      {
        domain: { x: [0, 1], y: [0, 1] },
        value: 270,
        title: { text: 'Speed' },
        type: 'indicator',
        mode: 'gauge+number',
        gauge: {
          axis: { range: [0, 100], tickcolor: 'blue' }, // Color of the ticks (optional)
          bar: { color: 'blue' }, // Single color for the gauge bar (needle)
        },
      },
    ],
    layout: {
      margin: { t: 0, b: 0, l: 0, r: 0 }, // Adjust margins
      responsive: true, // Make the chart responsive
    },
  };
  toast: any;
  dateJoined: string = '';
  /** Cherche les autres clients partageant ≥ 2 noms avec celui affiché.
   *  currentIdx  = index (position) du client courant dans `all`.
   *  all         = tableau complet des clients.
   *  Met à jour `similarClients` (avec le nombre de noms en commun) et `suspiciousReason`. */
  private detectSuspicious(currentIdx: number, all: Client[]): void {
    const norm = (s?: string) => (s ?? '').trim().toLowerCase();
    const cur = all[currentIdx];
    const curNames = [
      norm(cur.firstName),
      norm(cur.middleName),
      norm(cur.lastName),
    ];

    const matches = all
      .map((other, i) => {
        if (i === currentIdx) {
          return null;
        }
        const otherNames = [
          norm(other.firstName),
          norm(other.middleName),
          norm(other.lastName),
        ];
        const overlap = curNames.filter(
          (n) => n && otherNames.includes(n)
        ).length;

        if (overlap >= 2) {
          const displayName = [other.firstName, other.middleName, other.lastName]
            .filter((part) => !!part?.trim())
            .join(' ');

          return {
            link: `/client-portal/${i}`,
            label: displayName || 'Client inconnu',
            overlap,
          };
        }
        return null;
      })
      .filter(
        (entry): entry is { link: string; label: string; overlap: number } =>
          entry !== null
      )
      .sort((a, b) => b.overlap - a.overlap || a.label.localeCompare(b.label));

    this.similarClients = matches;
    this.suspiciousReason = matches.length
      ? '2 noms similaires à un client déjà dans le système'
      : '';
  }

  public graphCredit = {
    data: [
      {
        domain: { x: [0, 1], y: [0, 1] },
        value: 270,
        title: { text: 'Speed' },
        type: 'indicator',
        mode: 'gauge+number',
        gauge: {
          axis: { range: [0, 100], tickcolor: 'blue' }, // Color of the ticks (optional)
          bar: { color: 'blue' }, // Single color for the gauge bar (needle)
        },
      },
    ],
    layout: {
      margin: { t: 0, b: 0, l: 0, r: 0 }, // Adjust margins
      responsive: true, // Make the chart responsive
    },
  };
  constructor(
    public auth: AuthService,
    public activatedRoute: ActivatedRoute,
    private router: Router,
    private time: TimeService,
    private data: DataService,
    private compute: ComputationService,
    private storage: AngularFireStorage
  ) {
    this.id = this.activatedRoute.snapshot.paramMap.get('id');
  }
  isFullPictureVisible = false;
  isHomePictureVisible = false;
  readonly homePhotoUpload = new ClientPhotoUploadState();
  get isHomePictureUploading(): boolean { return this.homePhotoUpload.busy; }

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
  ngOnInit(): void {
    this.retrieveClient();
    this.minReturnDate = this.time.getTomorrowsDateISO();
  }
  comment?: string = '';

  comments: Comment[] = [];
  selectedAuditClientCommentType: AuditClientCommentType = 'no_answer';
  auditClientCommentAttachmentKind: AuditClientCommentAttachmentKind = 'image';
  auditClientCommentAttachmentFile?: File;
  auditClientCommentAttachmentPreviewUrl?: string;
  auditClientCommentAttachmentError = '';
  auditClientCommentSubmitting = false;
  isRecording = false;
  personPostingComment?: string = '';
  mediaRecorder!: MediaRecorder;
  audioChunks: BlobPart[] = []; // Will store the recorded audio data (chunks)
  recordedBlob?: Blob; // Final audio blob
  recordedAudioURL?: string; // Local blob URL for playback in the UI
  commentAudioUrl: string = ''; // Final upload URL from Firebase
  selectedAuditAudioFile?: File;
  selectedAuditAudioPreviewUrl?: string;
  auditAudioUploading = false;
  auditAudioDeletingIndex: number | null = null;
  auditVerificationSaving = false;

  get requiresAuditConversationAudio(): boolean {
    return (
      (this.auth.isAdmin || this.auth.isDistributor) &&
      !this.hasPersistedAuditConversationAudio
    );
  }

  get canConfirmAudit(): boolean {
    return (
      this.isConfirmed &&
      !this.auditVerificationSaving &&
      !this.auditAudioUploading &&
      !this.selectedAuditAudioCycleError &&
      (!this.requiresAuditConversationAudio || !!this.selectedAuditAudioFile)
    );
  }

  get shouldShowAuditAudioRequirementMessage(): boolean {
    return (
      this.requiresAuditConversationAudio && !this.selectedAuditAudioFile
    );
  }

  get selectedAuditAudioOldWarning(): string {
    if (!this.selectedAuditAudioFile || this.selectedAuditAudioCycleError) return '';

    const recordedAt = this.selectedAuditAudioRecordedDate();
    if (!recordedAt) return '';

    const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
    const ageMs = Date.now() - recordedAt.getTime();
    if (ageMs < twoDaysMs) return '';

    const formatted = recordedAt.toLocaleString('fr-FR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    return `Attention : cet audio semble très ancien. Il date du ${formatted}. Vous pouvez continuer, mais vérifiez bien que c’est le bon audio de conversation avec ce client.`;
  }

  get selectedAuditAudioCycleError(): string {
    const file = this.selectedAuditAudioFile;
    if (!file || !isAuditAudioRecordedBeforeCycle(
      this.client, this.detectAuditAudioRecordedAt(file), file.name
    )) return '';
    return "Cet audio est antérieur à l'inscription de ce cycle. Ajoutez un nouvel audio de conversation avec le client.";
  }

  get canAddAuditClientComment(): boolean {
    return this.auth.isAdmninistrator || this.auth.isDistributoring;
  }

  get auditClientCommentAttachmentAccept(): string {
    if (this.auditClientCommentAttachmentKind === 'audio') {
      return this.auditAudioAccept;
    }
    if (this.auditClientCommentAttachmentKind === 'video') {
      return 'video/*,.mp4,.mov,.m4v,.webm,.3gp,.3gpp,.3gpp2';
    }
    return 'image/*';
  }

  get latestClientComment(): Comment | null {
    return this.comments.length ? this.comments[0] : null;
  }

  get isClientAuditVerified(): boolean {
    return String(
      this.agentSubmmittedVerification ||
        this.client.agentSubmittedVerification ||
        ''
    ).toLowerCase() === 'true';
  }

  get formattedAgentVerifiedAt(): string {
    return this.formatAgentVerifiedAt(this.agentVerifiedAt);
  }

  get shouldShowLatestClientCommentAttention(): boolean {
    return !!this.latestClientComment && !this.isClientAuditVerified;
  }

  get latestClientCommentAttention(): Comment | null {
    return this.shouldShowLatestClientCommentAttention
      ? this.latestClientComment
      : null;
  }

  get latestClientCommentPreview(): string {
    const latest = this.latestClientComment;
    const text = (latest?.comment || '').trim();
    if (!text) {
      return latest?.attachments?.length
        ? 'Pièce jointe ajoutée au commentaire.'
        : 'Commentaire ajouté au dossier.';
    }
    return text.length > 140 ? `${text.slice(0, 140)}...` : text;
  }

  scrollToComments(): void {
    document
      .getElementById('client-comments')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  retrieveClient(): void {
    this.auth.getAllClients().subscribe((data: any) => {
      const idx = Number(this.id); // position du client courant
      this.client = data[idx];
      this.age = this.compute.computeAge(this.client.birthDate);
      this.birthDateDisplay = this.formatBirthDate(this.client.birthDate);
      this.requestSubmittedDateLabel =
        this.resolveRequestSubmittedDateLabel();
      // … (votre logique existante) …
      this.detectSuspicious(idx, data);
      console.log('the client', this.client);
      this.ensureAuditCommentAuthor();
      this.auth.getAuditInfo().subscribe((data) => {
        // this.auditInfo = data[0];
        this.audits = data;
        // this.audits = this.auditInfo;
        console.log('this.auditInfo', this.audits);

        //    Assuming the field is named `clientId`.
        const matchingAudit = this.audits.find((audit) => {
          if (!audit.pendingClients) return false;
          return audit.pendingClients.some(
            (pc) => pc.clientId === this.client.uid
          );
        });

        const matchingPendingClient = matchingAudit?.pendingClients?.find(
          (pc) => pc.clientId === this.client.uid
        );
        this.requestSubmittedDateLabel =
          this.resolveRequestSubmittedDateLabel(matchingPendingClient);

        // 4) If found, store that audit's name in agentVerifyingName
        if (matchingAudit) {
          this.agentVerifyingName = matchingAudit.name!;
          console.log('Matching audit found:', matchingAudit);
          // optionally, also store it in the client object if desired:
          // this.client.agentVerifyingName = matchingAudit.name;
        }
      });
      // 3) Find the audit that has a pendingClient with this client's ID

      this.setGraphCredit();
      this.setFields();
      this.setComments();
      this.setGraphWorthiness();
      this.client.debtCycle =
        this.client.debtCycle === undefined || this.client.debtCycle === '0'
          ? '1'
          : this.client.debtCycle;
      this.requestDate = this.time.convertDateToDayMonthYear(
        this.client.requestDate!
      );
      this.requestDeliveryDateLabel = this.formatFrenchLongDate(
        this.client.requestDate
      );
    });
  }

  private resolveRequestSubmittedDateLabel(
    pendingClient?: PendingClient
  ): string {
    const requestedDate = this.firstValidRequestDate([
      pendingClient?.dateOfRequest,
      this.client?.dateOfRequest,
      pendingClient?.requestedAt,
      pendingClient?.requestCreatedAt,
      pendingClient?.assignedAt,
      pendingClient?.createdAt,
      this.client?.dateJoined,
    ]);

    return requestedDate ? this.formatFrenchLongDate(requestedDate) : '';
  }

  private formatFrenchLongDate(value: unknown): string {
    const parsed =
      value instanceof Date ? value : this.parseRequestSubmittedDate(value);
    if (!parsed || Number.isNaN(parsed.getTime())) return '';

    return new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(parsed);
  }

  private firstValidRequestDate(candidates: unknown[]): Date | null {
    for (const candidate of candidates) {
      const parsed = this.parseRequestSubmittedDate(candidate);
      if (parsed) return parsed;
    }
    return null;
  }

  private parseRequestSubmittedDate(value: unknown): Date | null {
    if (!value) return null;

    if (typeof (value as any)?.toDate === 'function') {
      const timestampDate = (value as any).toDate();
      return timestampDate instanceof Date &&
        !Number.isNaN(timestampDate.getTime())
        ? timestampDate
        : null;
    }

    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value;
    }

    const raw = String(value).trim();
    if (!raw) return null;

    const isoDateOnly = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoDateOnly) {
      return this.createValidatedLocalDate(
        Number(isoDateOnly[1]),
        Number(isoDateOnly[2]),
        Number(isoDateOnly[3])
      );
    }

    const appDate = raw.match(
      /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[-/](\d{1,2})[-/](\d{1,2})[-/](\d{1,2}))?$/
    );
    if (appDate) {
      return this.createValidatedLocalDate(
        Number(appDate[3]),
        Number(appDate[1]),
        Number(appDate[2]),
        Number(appDate[4] || 0),
        Number(appDate[5] || 0),
        Number(appDate[6] || 0)
      );
    }

    const direct = new Date(raw);
    return Number.isNaN(direct.getTime()) ? null : direct;
  }

  private createValidatedLocalDate(
    year: number,
    month: number,
    day: number,
    hours = 0,
    minutes = 0,
    seconds = 0
  ): Date | null {
    const parsed = new Date(year, month - 1, day, hours, minutes, seconds);
    if (
      parsed.getFullYear() !== year ||
      parsed.getMonth() + 1 !== month ||
      parsed.getDate() !== day ||
      parsed.getHours() !== hours ||
      parsed.getMinutes() !== minutes ||
      parsed.getSeconds() !== seconds
    ) {
      return null;
    }
    return parsed;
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
    if (!Number.isFinite(day) || !Number.isFinite(month) || !Number.isFinite(year)) {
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
  setComments() {
    this.comments = [];
    if (this.client.comments) {
      this.comments = [...this.client.comments];
      // add the formatted time
      this.comments.forEach((comment) => {
        if (comment.time) {
          comment.timeFormatted = this.time.convertDateToDesiredFormat(
            comment.time
          );
        }
      });
    }
    this.comments.sort((a: any, b: any) => {
      const parseTime = (time: string) => {
        if (!time) return 0;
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

  startNewDebtCycle() {
    if (this.client.amountPaid !== this.client.amountToPay) {
      alert(
        `Vous devez encore FC ${this.client.debtLeft}. Terminez d'abord ce cycle.`
      );
      return;
    } else {
      this.router.navigate(['/debt-cycle/' + this.id]);
    }
  }
  withDrawFromSavings() {
    if (this.client.savings === '0') {
      alert("Vous n'avez pas d'argent !");
      return;
    } else {
      this.router.navigate(['/withdraw-savings/' + this.id]);
    }
  }

  // delete() {
  //   let result = confirm('Êtes-vous sûr de vouloir supprimer ce client?');
  //   if (!result) {
  //     return;
  //   }
  //   this.auth
  //     .deleteClient(this.client)
  //     .then(() => {
  //       alert('Client supprimé avec succès !');
  //       this.router.navigate(['/client-info/']);
  //     })
  //     .catch((error) => {
  //       alert('Error deleting client: ');
  //     });

  //   this.auth
  //     .UpdateUserInfoForDeletedRegisterClient(this.client)
  //     .then(() => {
  //       console.log('updated user info');
  //     })
  //     .catch((error) => {
  //       alert('Error deleting client: ');
  //     });
  // }

  toggle(property: 'showAuditConfirmation' | 'isConfirmed') {
    if (property === 'showAuditConfirmation') {
      this.showAuditConfirmation ? this.closeAuditConfirmation() : this.confirmAudit();
      return;
    }
    this.isConfirmed = !this.isConfirmed;
  }
  confirmAudit() {
    if (!this.auditPageScroll) {
      const {position, top, left, width, overflow} = document.body.style;
      this.auditPageScroll = {
        x: window.scrollX,
        y: window.scrollY,
        styles: {position, top, left, width, overflow},
      };
      // Fix the page behind the dialog, including on mobile Safari.
      Object.assign(document.body.style, {
        position: 'fixed',
        top: `-${this.auditPageScroll.y}px`,
        left: `-${this.auditPageScroll.x}px`,
        width: '100%',
        overflow: 'hidden',
      });
    }
    this.showAuditConfirmation = true;
    this.isConfirmed = false;
  }

  closeAuditConfirmation(): void {
    this.showAuditConfirmation = false;
    this.isConfirmed = false;
    this.restoreAuditPageScroll();
  }

  private restoreAuditPageScroll(): void {
    if (!this.auditPageScroll) return;
    const {x, y, styles} = this.auditPageScroll;
    Object.assign(document.body.style, styles);
    this.auditPageScroll = undefined;
    window.scrollTo(x, y);
  }
  async cancelRegistration() {
    let total =
      Number(this.client.savings) +
      Number(this.client.membershipFee) +
      Number(this.client.applicationFee);
    let result = confirm(
      `Êtes-vous sûr de vouloir annuler l'enregistrement?. Cela entraînera le retour de tout l'argent aux clients pour un total de ${total} FC`
    );
    if (!result) {
      return;
    }

    try {
      this.client.applicationFeePayments = {
        [this.time.todaysDate()]:
          Number(this.client.applicationFee) > 0
            ? `-${this.client.applicationFee}`
            : `${this.client.applicationFee}`,
      };

      this.client.membershipFeePayments = {
        [this.time.todaysDate()]:
          Number(this.client.membershipFee) > 0
            ? `-${this.client.membershipFee}`
            : `${this.client.membershipFee}`,
      };
      this.client.savingsPayments = {
        [this.time.todaysDate()]:
          Number(this.client.savings) > 0
            ? `-${this.client.savings}`
            : `${this.client.savings}`,
      };
      const updateUser =
        await this.data.UpdateUserInfoForCancelingdRegisteredClient(
          this.client
        );
      const clientCancel = await this.auth.cancelClientRegistration(
        this.client
      );

      // removed client from pending audit list.
      const removeFromPending = await this.removeClientFromPending();

      this.router.navigate(['/client-info-current/']);
    } catch (err) {
      console.log('error occured while cancelling registration', err);
      alert("Une erreur s'est de l'annulation de l'enregistrement, Réessayez");
      return;
    }
  }
  setGraphCredit() {
    let num = Number(this.client.creditScore);
    let gaugeColor = this.compute.getGradientColor(Number(num));

    this.graphCredit = {
      data: [
        {
          domain: { x: [0, 1], y: [0, 1] },
          value: num,
          title: {
            text: `Client Score Credit`,
          },
          type: 'indicator',
          mode: 'gauge+number',
          gauge: {
            axis: { range: [0, 100], tickcolor: gaugeColor }, // Color of the ticks (optional)
            bar: { color: gaugeColor }, // Single color for the gauge bar (needle)
          },
        },
      ],
      layout: {
        margin: { t: 20, b: 20, l: 20, r: 20 }, // Adjust margins
        responsive: true, // Make the chart responsive
      },
    };
  }
  setGraphWorthiness() {
    let num = Number(this.client.creditworthinessScore);
    let gaugeColor = this.compute.getGradientColor(Number(num));
    let text = this.getCreditworthinessCategory(num);
    this.graphWorthiness = {
      data: [
        {
          domain: { x: [0, 1], y: [0, 1] },
          value: num,
          title: {
            text: text,
          },
          type: 'indicator',
          mode: 'gauge+number',
          gauge: {
            axis: { range: [0, 100], tickcolor: gaugeColor }, // Color of the ticks (optional)
            bar: { color: gaugeColor }, // Single color for the gauge bar (needle)
          },
        },
      ],
      layout: {
        margin: { t: 20, b: 20, l: 20, r: 20 }, // Adjust margins
        responsive: true, // Make the chart responsive
      },
    };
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
  getCreditworthinessCategory(score: number): string {
    if (score >= 90 && score <= 100) {
      return 'Excellent – Très solvable, faible risque.';
    } else if (score >= 70 && score <= 89) {
      return 'Bon – Solvable avec un risque modéré.';
    } else if (score >= 50 && score <= 69) {
      return 'Moyen – Risque potentiel.';
    } else if (score < 50) {
      return 'Faible – Risque élevé ; prêt non recommandé.';
    } else {
      return 'Score invalide.';
    }
  }

  async setClientField(field: string, value: any) {
    if (!this.compute.isNumber(value)) {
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
  async setClientFieldAgent(field: string, value: any) {
    if (!field || !String(value ?? '').trim()) {
      alert("Entrer un nom d'agent valide");
      return;
    }
    if (this.selectedAuditAudioCycleError) {
      alert(this.selectedAuditAudioCycleError);
      return;
    }
    if (this.requiresAuditConversationAudio && !this.selectedAuditAudioFile) {
      alert("Ajoutez l'audio sans lequel vous ne pouvez pas confirmer ce client.");
      return;
    }
    if (!this.client.uid || this.auditVerificationSaving) {
      return;
    }

    try {
      this.auditVerificationSaving = true;
      this.auditSaveStage = 'upload';
      let audioFields: Partial<Client> = {};
      const verifiedAt = this.time.todaysDate();
      const verifiedBy = String(value).trim();

      if (
        this.selectedAuditAudioFile &&
        !this.hasPersistedAuditConversationAudio
      ) {
        this.auditAudioUploading = true;
        const attachment = await this.uploadAuditConversationAudio(
          this.selectedAuditAudioFile
        );
        audioFields = this.buildAuditConversationAudioFields([
          ...this.auditConversationAudioAttachments,
          attachment,
        ]);
      }

      this.auditSaveStage = 'save-audit';
      await this.data.setClientFields(this.client.uid, {
        [field]: verifiedBy,
        agentSubmittedVerification: 'true',
        agentVerifiedAt: verifiedAt,
        ...audioFields,
      });

      this.client.agentVerifyingName = verifiedBy;
      this.client.agentSubmittedVerification = 'true';
      this.client.agentVerifiedAt = verifiedAt;
      Object.assign(this.client, audioFields);
      this.agentSubmmittedVerification = 'true';
      this.agentVerifyingName = verifiedBy;
      this.agentVerifiedAt = verifiedAt;
      alert('Confirmer avec succès');
      this.closeAuditConfirmation();
      this.clearSelectedAuditAudio();
      await this.removeClientFromPending();
    } catch (err) {
      console.error('Failed to confirm audit with optional audio:', err);
      this.reportAuditSaveError(err);
    } finally {
      this.auditAudioUploading = false;
      this.auditVerificationSaving = false;
    }
  }

  setFields() {
    if (this.client.savings) {
      this.savings = this.client.savings;
    }
    if (this.client.agentVerifyingName) {
      this.agentVerifyingName = this.client.agentVerifyingName!;
    }
    if (this.client.agentSubmittedVerification) {
      this.agentSubmmittedVerification =
        this.client.agentSubmittedVerification!;
    }
    if (this.client.agentVerifiedAt) {
      this.agentVerifiedAt = this.client.agentVerifiedAt;
    }
    if (this.client.dateJoined) {
      this.dateJoined = this.time.formatDateForDRC(this.client.dateJoined);
    }
  }
  // In your component (e.g., questions.component.ts):

  async removeClientFromPending(): Promise<void> {
    // 1) Find the audit that has this.client.uid in its pendingClients
    const matchingAudit = this.audits.find((audit) =>
      audit.pendingClients?.some((pc) => pc.clientId === this.client.uid)
    );

    if (!matchingAudit) {
      console.log('No matching audit found for this client.');
      return;
    }

    // 2) Call your DataService method to filter out this client
    try {
      await this.data.removePendingClientFromAudit(
        matchingAudit.id!,
        this.client.uid!
      );
      console.log('Client removed from pendingClients successfully!');

      // 3) Optionally remove the client locally for immediate UI feedback
      matchingAudit.pendingClients = matchingAudit.pendingClients?.filter(
        (pc) => pc.clientId !== this.client.uid
      );
    } catch (err) {
      console.error('Error removing client from pendingClients:', err);
    }
  }
  async addComment(): Promise<void> {
    if (!this.canAddAuditClientComment || this.auditClientCommentSubmitting) {
      return;
    }

    const selectedType = this.selectedAuditClientCommentType;
    const selectedOption = this.auditClientCommentTypes.find(
      (option) => option.value === selectedType
    );
    const commentText = (this.comment || '').trim();
    const author = (this.personPostingComment || this.auditActorName()).trim();

    if (!selectedOption) {
      alert('Choisissez le type de commentaire.');
      return;
    }

    if (!commentText && !this.auditClientCommentAttachmentFile) {
      alert('Ajoutez un commentaire ou une pièce jointe.');
      return;
    }

    if (!author) {
      alert("Le nom de l'auteur est introuvable.");
      return;
    }

    if (!this.client.uid) {
      alert('Client introuvable.');
      return;
    }

    let conf = confirm(`Êtes-vous sûr de vouloir publier ce commentaire`);
    if (!conf) {
      return;
    }

    this.auditClientCommentSubmitting = true;
    this.auditCommentSaveStage = 'upload';
    try {
      const attachments = this.auditClientCommentAttachmentFile
        ? [
            await this.uploadAuditClientCommentAttachment(
              this.auditClientCommentAttachmentFile
            ),
          ]
        : [];
      const com: Comment = {
        name: author,
        comment: commentText,
        time: this.time.todaysDate(),
        category: selectedOption.value,
        categoryLabel: selectedOption.label,
        tag: selectedOption.label,
        visible: true,
        source: 'register-portal-audit',
        createdById: this.auth.currentUser?.uid,
        createdByName: author,
        ...(attachments.length ? { attachments } : {}),
      };

      const updatedComments = [...this.comments, com];
      this.auditCommentSaveStage = 'save-comment';
      await this.data.setClientFields(this.client.uid!, {
        comments: updatedComments,
        auditCommentTag: selectedOption.value,
        auditCommentTagLabel: selectedOption.label,
        auditCommentTaggedAt: com.time,
        auditCommentTaggedBy: author,
      } as Partial<Client>);

      this.client.comments = updatedComments;
      this.client.auditCommentTag = selectedOption.value;
      this.client.auditCommentTagLabel = selectedOption.label;
      this.client.auditCommentTaggedAt = com.time;
      this.client.auditCommentTaggedBy = author;
      this.comment = '';
      this.selectedAuditClientCommentType = 'no_answer';
      this.clearAuditClientCommentAttachment();
      this.ensureAuditCommentAuthor();
      this.setComments();
    } catch (error) {
      console.error('Failed to publish audit client comment:', error);
      this.reportAuditClientCommentError(error);
    } finally {
      this.auditClientCommentSubmitting = false;
    }
  }

  private reportAuditClientCommentError(error: unknown): void {
    this.data.logAuditClientCommentError(
      error, this.client.uid || '', this.auditCommentSaveStage,
      this.auditClientCommentAttachmentFile
    );
    const code = String((error as { code?: unknown } | null)?.code || '');
    const safeCode = /^[a-z0-9/_-]+$/i.test(code) ? ` (${code})` : '';
    const details = mediaErrorServerDetails(error);
    const action = this.auditCommentSaveStage === 'save-comment'
      ? "Impossible d'enregistrer le commentaire."
      : this.auditCommentSaveStage === 'download-url'
        ? 'La pièce jointe a été envoyée, mais son lien est indisponible.'
        : "Impossible d'envoyer la pièce jointe du commentaire.";
    alert(`${action} Réessayez.${safeCode}${details ? `\n${details}` : ''}`);
  }

  selectAuditClientCommentType(type: AuditClientCommentType): void {
    this.selectedAuditClientCommentType = type;
  }

  setAuditClientCommentAttachmentKind(
    kind: AuditClientCommentAttachmentKind
  ): void {
    if (this.auditClientCommentAttachmentKind === kind) return;
    this.auditClientCommentAttachmentKind = kind;
    this.clearAuditClientCommentAttachment();
  }

  onAuditClientCommentAttachmentSelected(fileList: FileList | null): void {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    this.auditClientCommentAttachmentError = '';

    if (!this.isSupportedAuditClientCommentAttachment(file)) {
      this.clearAuditClientCommentAttachment();
      this.auditClientCommentAttachmentError =
        'Le type de fichier ne correspond pas au format choisi.';
      return;
    }

    if (file.size > this.auditClientCommentAttachmentMaxSizeBytes) {
      this.clearAuditClientCommentAttachment();
      this.auditClientCommentAttachmentError = `Fichier trop volumineux. Maximum ${this.auditClientCommentAttachmentMaxSizeMb}MB.`;
      return;
    }

    const normalizedFile =
      this.auditClientCommentAttachmentKind === 'audio'
        ? this.normalizeAudioFile(file)
        : file;
    this.clearAuditClientCommentAttachment(false);
    this.auditClientCommentAttachmentFile = normalizedFile;
    this.auditClientCommentAttachmentPreviewUrl =
      URL.createObjectURL(normalizedFile);
    this.resetFileInput(this.auditClientCommentAttachmentInputId);
  }

  clearAuditClientCommentAttachment(resetInput = true): void {
    this.auditClientCommentAttachmentFile = undefined;
    this.auditClientCommentAttachmentError = '';
    if (this.auditClientCommentAttachmentPreviewUrl) {
      URL.revokeObjectURL(this.auditClientCommentAttachmentPreviewUrl);
    }
    this.auditClientCommentAttachmentPreviewUrl = undefined;
    if (resetInput) {
      this.resetFileInput(this.auditClientCommentAttachmentInputId);
    }
  }

  auditCommentCategoryLabel(comment: Comment): string {
    const value = comment.category || comment.commentType || comment.tag;
    const option = this.auditClientCommentTypes.find(
      (entry) => entry.value === value || entry.label === value
    );
    return option?.label || comment.categoryLabel || comment.tag || 'Autres';
  }

  auditCommentCategoryClass(comment: Comment): string {
    const value = comment.category || comment.commentType || comment.tag;
    const option = this.auditClientCommentTypes.find(
      (entry) => entry.value === value || entry.label === value
    );
    switch (option?.tone) {
      case 'red':
        return 'bg-red-100 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-200 dark:ring-red-900/60';
      case 'amber':
        return 'bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900/60';
      default:
        return 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700';
    }
  }

  auditCommentAttachmentLabel(): string {
    if (this.auditClientCommentAttachmentKind === 'audio') return 'Audio';
    if (this.auditClientCommentAttachmentKind === 'video') return 'Vidéo';
    return 'Photo';
  }

  requestCancel(c: Client) {
    const amount =
      Number(c.savings || 0) +
      Number(c.applicationFee || 0) +
      Number(c.membershipFee || 0);

    if (!amount) {
      alert('Aucun montant à rembourser');
      return;
    }

    if (
      !confirm(
        `Êtes-vous sûr de vouloir demander le remboursement des fonds avancés (dossier et épargne) au client, pour un montant total de ${amount.toLocaleString()} FC ?`
      )
    )
      return;

    const today = this.time.todaysDate(); // 05/28/2025
    const tomorrow = this.time.getTomorrowsDateMonthDayYear(); // 05/29/2025

    c.rejectionReturnAmount = amount.toString();
    c.previouslyRequestedAmount = c.requestAmount;
    c.requestAmount = c.rejectionReturnAmount;
    c.requestStatus = 'pending';
    c.requestType = 'rejection';
    c.requestDate = tomorrow;
    c.dateOfRequest = today;
    this.data
      .clientRequestRejectionRefund(c)
      .then(() => this.toast.success('Demande enregistrée 🚀'));
  }
  // ====== Ouvre la boîte de dialogue ======
  openRefundDialog() {
    this.selectedReturnDate = '';
    this.showRefundDialog = true;
  }

  // ====== Valide et enregistre la demande ======
  confirmRequestCancel(c: Client) {
    const amount =
      Number(c.savings || 0) +
      Number(c.applicationFee || 0) +
      Number(c.membershipFee || 0);

    if (!amount) {
      alert('Aucun montant à rembourser');
      return;
    }

    // Re‐formate la date ISO (yyyy-MM-dd) vers MM/dd/yyyy pour rester cohérent
    const [y, m, d] = this.selectedReturnDate.split('-');
    const formattedDate = `${parseInt(m, 10)}-${parseInt(d, 10)}-${y}`; // ex. 6/11/2025

    c.rejectionReturnAmount = amount.toString();
    c.previouslyRequestedAmount = c.requestAmount;
    // c.requestAmount = c.rejectionReturnAmount;
    c.requestStatus = 'pending';
    c.requestType = 'rejection';
    c.requestDate = formattedDate;
    c.dateOfRequest = this.time.todaysDate();

    this.data.clientRequestRejectionRefund(c).then(() => {
      alert('Demande enregistrée 🚀');
      // this.showRefundDialog = false;
      this.showRefundDialog = false;
    });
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
      const host = this.phoneHistoryRef?.nativeElement as HTMLElement | undefined;
      if (host && !host.contains(target))
        this.showPhoneHistory = false;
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

  onAuditAudioSelected(fileList: FileList | null): void {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];

    if (!this.isSupportedAudioFile(file)) {
      this.resetAuditConversationInputs();
      alert('Veuillez sélectionner un audio valide.');
      return;
    }

    if (file.size > this.auditAudioMaxSizeBytes) {
      this.resetAuditConversationInputs();
      alert(
        `L'audio dépasse la limite de ${this.auditAudioMaxSizeMb}MB.`
      );
      return;
    }

    const normalizedFile = this.normalizeAudioFile(file);
    this.clearSelectedAuditAudio();
    this.selectedAuditAudioFile = normalizedFile;
    if (this.selectedAuditAudioCycleError) {
      alert(this.selectedAuditAudioCycleError);
      this.clearSelectedAuditAudio();
      return;
    }
    this.selectedAuditAudioPreviewUrl = URL.createObjectURL(normalizedFile);
    this.resetAuditConversationInputs();
  }

  clearSelectedAuditAudio(): void {
    this.selectedAuditAudioFile = undefined;
    if (this.selectedAuditAudioPreviewUrl) {
      URL.revokeObjectURL(this.selectedAuditAudioPreviewUrl);
    }
    this.selectedAuditAudioPreviewUrl = undefined;
    this.resetAuditConversationInputs();
  }

  get auditConversationAudioAttachments(): AuditConversationAudioAttachment[] {
    return currentAuditConversationAudios(this.client);
  }

  get hasPersistedAuditConversationAudio(): boolean {
    return this.auditConversationAudioAttachments.length > 0;
  }

  auditConversationAudioUploadedAtFormatted(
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

  private formatAgentVerifiedAt(raw: string | undefined | null): string {
    if (!raw) return '';

    const parsed = this.time.parseFlexibleDateTime(raw);
    if (Number.isNaN(parsed.getTime())) return raw;

    return parsed.toLocaleString('fr-FR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  async saveAuditConversationAudioOnly(): Promise<void> {
    if (this.selectedAuditAudioCycleError) {
      alert(this.selectedAuditAudioCycleError);
      return;
    }
    if (
      !this.client.uid ||
      !this.selectedAuditAudioFile ||
      this.auditAudioUploading ||
      this.auditVerificationSaving ||
      this.hasPersistedAuditConversationAudio
    ) {
      return;
    }

    try {
      this.auditAudioUploading = true;
      this.auditSaveStage = 'upload';
      const attachment = await this.uploadAuditConversationAudio(
        this.selectedAuditAudioFile
      );
      const audioFields = this.buildAuditConversationAudioFields([
        ...this.auditConversationAudioAttachments,
        attachment,
      ]);

      this.auditSaveStage = 'save-audit';
      await this.data.setClientFields(this.client.uid, audioFields);
      Object.assign(this.client, audioFields);
      this.clearSelectedAuditAudio();
      this.showAuditConversation = true;
      alert('Audio joint avec succès');
    } catch (err) {
      console.error('Failed to attach audit audio without confirmation:', err);
      this.reportAuditSaveError(err);
    } finally {
      this.auditAudioUploading = false;
    }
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
      const audioFields = this.buildAuditConversationAudioFields(remaining);
      await this.data.setClientFields(this.client.uid, audioFields);
      Object.assign(this.client, audioFields);
    } catch (err) {
      console.error('Failed to delete audit conversation audio:', err);
      alert("Une erreur s'est produite lors de la suppression de l'audio.");
    } finally {
      this.auditAudioDeletingIndex = null;
    }
  }

  private async uploadAuditConversationAudio(
    file: File
  ): Promise<AuditConversationAudioAttachment> {
    if (isAuditAudioRecordedBeforeCycle(this.client, this.detectAuditAudioRecordedAt(file), file.name)) {
      throw new Error("L'audio est antérieur à l'inscription de ce cycle.");
    }
    const normalizedFile = this.normalizeAudioFile(file);
    const fileName = `${Date.now()}-${normalizedFile.name}`;
    const path = `audit-conversations/${this.client.uid}/${fileName}`;
    const mimeType =
      normalizedFile.type || this.inferAudioMimeType(normalizedFile) || 'audio/mp4';
    const recordedAt = this.detectAuditAudioRecordedAt(normalizedFile);
    const recordedAtSource = recordedAt ? 'fileLastModified' : 'uploadTime';

    const metadata = {
      customMetadata: {
        fileName: normalizedFile.name,
        uploadedAt: new Date().toISOString(),
        uploadedBy: this.auditActorName(),
        mimeType,
        recordedAt: recordedAt || '',
        recordedAtSource,
      },
      contentType: mimeType,
    };
    let uploadTask: AuditMediaUploadResult;
    try {
      uploadTask = await this.storage.upload(path, normalizedFile, metadata);
    } catch (error) {
      if (!isRetryableStorageError(error)) throw error;
      this.data.logAuditVerificationError(error, this.client.uid || '', 'upload', normalizedFile);
      this.auditSaveStage = 'upload-fallback';
      // Reuse the same path so an ambiguous completed transfer cannot create
      // duplicate audio objects. Auth, rules, and metadata stay the same.
      uploadTask = await this.data.uploadAuditMediaBytes(path, normalizedFile, metadata);
    }
    this.auditSaveStage = 'download-url';
    const url = await uploadTask.ref.getDownloadURL();

    return {
      url,
      debtCycle: String(this.client.debtCycle || '1'),
      name: normalizedFile.name,
      mimeType,
      // Firestore rejects undefined values inside attachment arrays. Some
      // mobile file providers don't supply a usable lastModified timestamp.
      ...(recordedAt ? { recordedAt } : {}),
      recordedAtSource,
      uploadedAt: this.time.todaysDate(),
      uploadedBy: this.auditActorName(),
    };
  }

  private reportAuditSaveError(error: unknown): void {
    this.data.logAuditVerificationError(
      error, this.client.uid || '', this.auditSaveStage, this.selectedAuditAudioFile
    );
    const code = String((error as { code?: unknown } | null)?.code || '');
    const action = this.auditSaveStage === 'save-audit'
      ? "Impossible d'enregistrer la vérification d'audit."
      : this.auditSaveStage === 'download-url'
        ? "L'audio a été envoyé, mais son lien est indisponible."
        : "Impossible d'envoyer l'audio de vérification.";
    const advice = /unauthenticated/.test(code)
      ? 'Reconnectez-vous puis réessayez.'
      : /unauthorized|permission-denied/.test(code)
        ? 'Accès refusé. Vérifiez le compte connecté avec un administrateur.'
        : /quota-exceeded/.test(code)
          ? 'Le stockage est indisponible. Contactez un administrateur.'
          : /cannot-slice-blob/.test(code)
            ? 'Enregistrez le fichier sur cet appareil puis sélectionnez-le à nouveau.'
            : 'Réessayez. Si le problème persiste, contactez un administrateur.';
    const safeCode = /^[a-z0-9/_-]+$/i.test(code) ? ` (${code})` : '';
    const serverDetails = mediaErrorServerDetails(error);
    alert(`${action} ${advice}${safeCode}${serverDetails ? `\n${serverDetails}` : ''}`);
  }

  private buildAuditConversationAudioFields(
    attachments: AuditConversationAudioAttachment[]
  ): Partial<Client> {
    const latest = attachments[attachments.length - 1];

    return {
      auditConversationAudios: attachments,
      auditConversationCycleStartedAt: auditConversationCycleStartedAt(this.client) || '',
      auditConversationAudioUrl: latest?.url || '',
      auditConversationAudioName: latest?.name || '',
      auditConversationAudioMimeType: latest?.mimeType || '',
      auditConversationAudioRecordedAt: latest?.recordedAt || '',
      auditConversationAudioRecordedAtSource: latest?.recordedAtSource || '',
      auditConversationAudioUploadedAt: latest?.uploadedAt || '',
      auditConversationAudioUploadedBy: latest?.uploadedBy || '',
    };
  }

  private auditActorName(): string {
    const firstName = this.auth.currentUser?.firstName || '';
    const lastName = this.auth.currentUser?.lastName || '';
    const fullName = `${firstName} ${lastName}`.trim();
    return (
      fullName ||
      this.agentVerifyingName ||
      this.auth.currentUser?.email ||
      'Audit'
    );
  }

  private isSupportedAudioFile(file: File): boolean {
    const mimeType = (file.type || '').toLowerCase();
    if (mimeType.startsWith('audio/')) return true;
    if (mimeType === 'video/3gpp' || mimeType === 'video/3gpp2') return true;

    const extension = this.fileExtension(file.name);
    return !!extension && this.supportedAudioExtensions.has(extension);
  }

  private normalizeAudioFile(file: File): File {
    const inferredMimeType = this.inferAudioMimeType(file);
    if (!inferredMimeType || file.type === inferredMimeType) {
      return file;
    }

    return new File([file], file.name, {
      type: inferredMimeType,
      lastModified: file.lastModified,
    });
  }

  private inferAudioMimeType(file: File): string {
    const mimeType = (file.type || '').toLowerCase();
    if (this.fileExtension(file.name) === 'm4a') return 'audio/mp4';
    if (mimeType.startsWith('audio/')) return mimeType;

    switch (this.fileExtension(file.name)) {
      case 'm4a':
      case 'mp4':
        return 'audio/mp4';
      case 'mp3':
        return 'audio/mpeg';
      case 'wav':
        return 'audio/wav';
      case 'aac':
        return 'audio/aac';
      case 'caf':
        return 'audio/x-caf';
      case 'aif':
      case 'aiff':
        return 'audio/aiff';
      case 'amr':
        return 'audio/amr';
      case 'flac':
        return 'audio/flac';
      case 'ogg':
        return 'audio/ogg';
      case 'webm':
        return 'audio/webm';
      case '3gp':
      case '3gpp':
        return 'audio/3gpp';
      case '3gpp2':
        return 'audio/3gpp2';
      default:
        return mimeType;
    }
  }

  private fileExtension(fileName?: string): string {
    const normalized = (fileName || '').trim().toLowerCase();
    const lastDot = normalized.lastIndexOf('.');
    if (lastDot < 0 || lastDot === normalized.length - 1) return '';
    return normalized.slice(lastDot + 1);
  }

  private detectAuditAudioRecordedAt(file: File): string | undefined {
    if (!file.lastModified) return undefined;

    const recordedAt = new Date(file.lastModified);
    if (Number.isNaN(recordedAt.getTime())) {
      return undefined;
    }

    return recordedAt.toISOString();
  }

  private selectedAuditAudioRecordedDate(): Date | null {
    if (!this.selectedAuditAudioFile?.lastModified) return null;

    const recordedAt = new Date(this.selectedAuditAudioFile.lastModified);
    return Number.isNaN(recordedAt.getTime()) ? null : recordedAt;
  }

  private async uploadAuditClientCommentAttachment(file: File): Promise<any> {
    const normalizedFile =
      this.auditClientCommentAttachmentKind === 'audio'
        ? this.normalizeAudioFile(file)
        : file;
    const mimeType =
      normalizedFile.type ||
      this.inferAuditClientCommentAttachmentMimeType(normalizedFile);
    const fileName = `${Date.now()}-${this.safeStorageFileName(
      normalizedFile.name || this.auditClientCommentAttachmentKind
    )}`;
    const path = `audit-client-comments/${this.client.uid}/${fileName}`;

    const metadata = {
      contentType: mimeType,
      customMetadata: {
        fileName: normalizedFile.name,
        uploadedAt: new Date().toISOString(),
        uploadedBy: this.auditActorName(),
        commentAttachmentType: this.auditClientCommentAttachmentKind,
        mimeType,
      },
    };
    let uploadTask: AuditMediaUploadResult;
    try {
      uploadTask = await this.storage.upload(path, normalizedFile, metadata);
    } catch (error) {
      if (!isRetryableStorageError(error)) throw error;
      this.data.logAuditClientCommentError(
        error, this.client.uid || '', 'upload', normalizedFile
      );
      this.auditCommentSaveStage = 'upload-fallback';
      // Use the same object and metadata if iOS rejects the resumable transfer.
      uploadTask = await this.data.uploadAuditMediaBytes(path, normalizedFile, metadata);
    }
    this.auditCommentSaveStage = 'download-url';
    const url = await uploadTask.ref.getDownloadURL();

    return {
      type: this.auditClientCommentAttachmentKind,
      url,
      name: normalizedFile.name,
      mimeType,
      size: uploadTask.totalBytes || normalizedFile.size,
      path,
      uploadedAt: this.time.todaysDate(),
      uploadedBy: this.auditActorName(),
    };
  }

  private isSupportedAuditClientCommentAttachment(file: File): boolean {
    const mimeType = (file.type || '').toLowerCase();

    if (this.auditClientCommentAttachmentKind === 'image') {
      return mimeType.startsWith('image/');
    }

    if (this.auditClientCommentAttachmentKind === 'video') {
      return (
        mimeType.startsWith('video/') ||
        ['mp4', 'mov', 'm4v', 'webm', '3gp', '3gpp', '3gpp2'].includes(
          this.fileExtension(file.name)
        )
      );
    }

    return this.isSupportedAudioFile(file);
  }

  private inferAuditClientCommentAttachmentMimeType(file: File): string {
    if (this.auditClientCommentAttachmentKind === 'audio') {
      return this.inferAudioMimeType(file) || 'audio/mp4';
    }

    const extension = this.fileExtension(file.name);
    if (this.auditClientCommentAttachmentKind === 'video') {
      switch (extension) {
        case 'mov':
          return 'video/quicktime';
        case 'webm':
          return 'video/webm';
        case '3gp':
        case '3gpp':
          return 'video/3gpp';
        case '3gpp2':
          return 'video/3gpp2';
        default:
          return 'video/mp4';
      }
    }

    switch (extension) {
      case 'png':
        return 'image/png';
      case 'webp':
        return 'image/webp';
      case 'gif':
        return 'image/gif';
      default:
        return 'image/jpeg';
    }
  }

  private safeStorageFileName(fileName: string): string {
    return fileName
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'attachment';
  }

  private ensureAuditCommentAuthor(): void {
    if (!this.personPostingComment?.trim()) {
      this.personPostingComment = this.auditActorName();
    }
  }

  private resetAuditConversationInputs(): void {
    this.resetFileInput(this.auditConversationInlineInputId);
    this.resetFileInput(this.auditConversationModalInputId);
  }

  private resetFileInput(inputId: string): void {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    if (input) {
      input.value = '';
    }
  }

  ngOnDestroy(): void {
    this.restoreAuditPageScroll();
    this.clearSelectedAuditAudio();
    this.clearAuditClientCommentAttachment(false);
  }
}
