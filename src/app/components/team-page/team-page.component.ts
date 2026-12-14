import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import {
  AngularFireStorage,
  AngularFireUploadTask,
} from '@angular/fire/compat/storage';
import { Router } from '@angular/router';
import { Client } from 'src/app/models/client';
import { Employee, Trophy } from 'src/app/models/employee';
import { AuthService } from 'src/app/services/auth.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { DataService } from 'src/app/services/data.service';
import { PerformanceService } from 'src/app/services/performance.service';
import { TimeService } from 'src/app/services/time.service';
import { combineLatest, Subject, takeUntil } from 'rxjs';
import { FollowedClientRow } from './followed-clients-dialog.component';
import { canAssignUnassignedClient } from 'src/app/utils/active-followed-client.util';

type BulkTab = 'transfer' | 'copy' | 'swap' | 'duplicates' | 'assign';

@Component({
  selector: 'app-team-page',
  templateUrl: './team-page.component.html',
  styleUrls: ['./team-page.component.css'],
})
export class TeamPageComponent implements OnInit, OnDestroy {
  constructor(
    private router: Router,
    public auth: AuthService,
    public data: DataService,
    private time: TimeService,
    private performance: PerformanceService,
    private storage: AngularFireStorage,
    private compute: ComputationService
  ) {}
  displayEditEmployees: boolean[] = [];
  tenurePopoverEmployee: Employee | null = null;
  private tenurePopoverTrigger: HTMLElement | null = null;

  toggleTenurePopover(employee: Employee, event: MouseEvent): void {
    const opening = this.tenurePopoverEmployee !== employee;
    this.tenurePopoverEmployee = opening ? employee : null;
    this.tenurePopoverTrigger = opening ? event.currentTarget as HTMLElement : null;
  }

  @HostListener('document:click', ['$event'])
  @HostListener('document:focusin', ['$event'])
  onTenureOutsideClick(event: Event): void {
    if (this.tenurePopoverEmployee && !(event.target as Element | null)?.closest('.employee-tenure')) {
      this.tenurePopoverEmployee = null;
      this.tenurePopoverTrigger = null;
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onTenureEscape(event: KeyboardEvent): void {
    if (!this.tenurePopoverEmployee) return;
    event.preventDefault();
    event.stopPropagation();
    this.tenurePopoverEmployee = null;
    this.tenurePopoverTrigger?.focus();
    this.tenurePopoverTrigger = null;
  }

  followedClientsEmployee: Employee | null = null;
  followedClientRows: FollowedClientRow[] = [];
  followedClientsTotalDebt = '0 FC';
  private followedClientsScope: 'current' | 'all' = 'current';
  private readonly debtFormatter = new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 2,
  });
  private readonly WORKING_STATUSES = [
    'travaille',
    'tavaille',
    'travail',
    'en travail',
    'working',
    'work',
    'vacance',
    'vacances',
    'vacation',
    'malade',
    'malades',
    'sick',
  ];

  // ===== Trophy Modal state =====
  trophyModalVisible = false;
  trophyModalType: 'team' | 'employee' | null = null;
  trophyModalEmployee: Employee | null = null;

  // ===== Transfer state =====
  transferModalVisible = false;
  isTransferring = false;
  transfer = {
    sourceId: null as string | null,
    targetId: null as string | null,
    sourceClientCount: 0,
    targetClientCount: 0,
  };
  employeeScope: 'current' | 'all' = 'current';
  transferEmployeeScope: 'current' | 'all' = 'current';
  transferClientScope: 'current' | 'all' = 'current';
  bulkAction = {
    activeTab: 'transfer' as BulkTab,
    subset: 'all' as 'all' | 'count',
    count: null as number | null,
    randomize: true,
    duplicateIds: [] as string[],
    duplicatesRemoveFrom: 'source' as 'source' | 'target',
    duplicatesLoading: false,
  };
  private clientDictionary: Record<string, Client> = {};
  unassignedIds: Record<'current' | 'all', string[]> = { current: [], all: [] };
  selectedUnassigned = new Set<string>();
  private currentClientIdsByAgent = new Map<string, string[]>();
  private allClientIdsByAgent = new Map<string, string[]>();
  private readonly destroy$ = new Subject<void>();
  private teamDataInitialized = false;

  ngOnInit(): void {
    this.initializeTeamData();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }
  readonly DEFAULT_VACATION_DAYS = 7;
  today = this.time.todaysDateMonthDayYear();
  tomorrow = this.time.getTomorrowsDateMonthDayYear();
  frenchDate = this.time.convertDateToDayMonthYear(this.today);

  url: string = '';
  task?: AngularFireUploadTask;
  employees: Employee[] = [];
  allEmployees: Employee[] = [];
  allClients: Client[] = [];
  clientsWithDebts: Client[] = [];
  year = new Date().getFullYear();
  employee: Employee = {};
  firstName: string = '';
  lastName: string = '';
  middleName: string = '';
  phoneNumber: string = '';
  role: string = '';
  dateOfBirth: string = '';
  sex: string = '';
  dateJoined: string = '';
  status: string = '';
  attendance: string = '';
  displayAddNewEmployee: boolean = false;
  displayEditEmployee: boolean = false;
  agentClientMap: any = {};
  vacation: number = 0;
  originLocation: string = '';

  toggleAddNewEmployee() {
    this.displayAddNewEmployee = !this.displayAddNewEmployee;
  }
  toggleEditEmployee(index: number) {
    this.displayEditEmployees[index] = !this.displayEditEmployees[index];
  }
  retrieveEmployees(): void {
    this.initializeTeamData();
  }

  setEmployeeScope(scope: 'current' | 'all'): void {
    if (this.employeeScope === scope) return;
    this.closeFollowedClients();
    this.employeeScope = scope;
    this.applyEmployeeScope();
  }

  setTransferEmployeeScope(scope: 'current' | 'all'): void {
    if (this.transferEmployeeScope === scope) return;
    this.transferEmployeeScope = scope;
    const allowedIds = new Set(
      this.transferEmployees.map((employee) => employee.uid)
    );
    if (this.transfer.sourceId && !allowedIds.has(this.transfer.sourceId)) {
      this.transfer.sourceId = null;
    }
    if (this.transfer.targetId && !allowedIds.has(this.transfer.targetId)) {
      this.transfer.targetId = null;
    }
    this.refreshTransferCounts();
    this.bulkAction.duplicateIds = [];
  }

  setTransferClientScope(scope: 'current' | 'all'): void {
    if (this.transferClientScope === scope) return;
    this.transferClientScope = scope;
    if (this.bulkAction.activeTab === 'assign') this.selectAllUnassigned(true);
    this.refreshTransferCounts();
    this.bulkAction.duplicateIds = [];
  }
  isFullPictureVisible = false;
  fullPictureURL: string | null = null;

  /** Opens the viewer (pass the URL) or closes it when called without a URL */
  toggleFullPicture(url?: string): void {
    if (url) {
      this.fullPictureURL = url;
      this.isFullPictureVisible = true;
    } else {
      this.isFullPictureVisible = false;
      this.fullPictureURL = null;
    }
  }

  retreiveClients(): void {
    this.initializeTeamData();
  }

  private initializeTeamData(): void {
    if (this.teamDataInitialized) return;
    this.teamDataInitialized = true;

    combineLatest([this.auth.getAllClients(), this.auth.getAllEmployees()])
      .pipe(takeUntil(this.destroy$))
      .subscribe(([clientData, employeeData]) => {
        this.allClients = Array.isArray(clientData) ? clientData : [];
        this.allEmployees = Array.isArray(employeeData) ? employeeData : [];
        this.buildClientDictionary();
        this.findClientsWithDebts();
        this.prepareEmployees(this.allEmployees);
        this.applyEmployeeScope();
        if (this.followedClientsEmployee) {
          const employee = this.employees.find(
            (entry) => entry.uid === this.followedClientsEmployee?.uid
          );
          if (employee) {
            this.followedClientsEmployee = employee;
            this.refreshFollowedClientRows();
          } else {
            this.closeFollowedClients();
          }
        }
        if (this.transferModalVisible) {
          this.refreshTransferCounts();
        }
      });
  }

  private buildClientDictionary(): void {
    this.clientDictionary = {};
    this.allClients?.forEach((client) => {
      if (client.uid) {
        this.clientDictionary[client.uid] = client;
      }
    });
  }
  addNewEmployee() {
    if (
      this.firstName === '' ||
      this.lastName === '' ||
      this.middleName === '' ||
      this.phoneNumber === '' ||
      this.role === '' ||
      this.dateOfBirth === '' ||
      this.sex === '' ||
      this.dateJoined === '' ||
      this.status === ''
    ) {
      alert('Remplissez toutes les données.');
      return;
    }
    this.fillEmployee();
    this.auth
      .addNewEmployee(this.employee)
      .then(() => {
        alert('Employé Ajouté avec Succès');
      })
      .catch((err) => {
        alert(
          "Une erreur s'est produite lors de l'ajout d'un employé. Essayez encore."
        );

        console.log(err);
      });
    this.toggleAddNewEmployee();
  }
  private prepareEmployees(employees: Employee[]) {
    // let commonElements = this.employees[0].clients!.filter((item) =>
    //   this.employees[1].clients!.includes(item)
    // );
    // console.log('common elements', commonElements);

    for (let i = 0; employees && i < employees.length; i++) {
      // Migrate old single trophy fields to new array format
      this.migrateTrophyData(employees[i]);
      // console.log(' here I am employee ', this.employees[i]);
      employees[i].trackingId = `${i}`;
      if (
        employees[i].vacationTotalDays === undefined ||
        employees[i].vacationTotalDays === null ||
        employees[i].vacationTotalDays === ''
      ) {
        employees[i].vacationTotalDays = `${this.DEFAULT_VACATION_DAYS}`;
      }
      employees[i].age = this.time
        .calculateAge(employees[i].dateOfBirth!)
        .toString();

      employees[i].currentClients = this.getClientIdsForEmployee(
        employees[i].uid,
        'current'
      );

      if (employees[i].role === 'Manager') {
        let result = this.performance.findAverageAndTotalAllEmployee(
          employees
        );

        employees[i].averagePoints = `${result[0]} / ${result[1]}`;
        employees[i].letterGrade = this.performance.findLetterGrade(
          result[0] / result[1]
        );
        let rounded = this.compute.roundNumber((result[0] * 100) / result[1]);
        employees[i].performancePercantage = rounded.toString();
      } else {
        let result = this.performance.findAverageAndTotal(employees[i]);

        employees[i].averagePoints = `${result[0]} / ${result[1]}`;
        employees[i].letterGrade = this.performance.findLetterGrade(
          result[0] / result[1]
        );
        let rounded = this.compute.roundNumber((result[0] * 100) / result[1]);
        employees[i].performancePercantage = rounded.toString();
      }
    }
  }

  private applyEmployeeScope(): void {
    const canSeeAllStatuses = this.auth.isAdmin && this.employeeScope === 'all';
    const scopedEmployees = canSeeAllStatuses
      ? [...this.allEmployees]
      : this.allEmployees.filter((employee) =>
          this.isWorkingStatus(employee?.status)
        );

    this.employees = this.applyRoleVisibility(scopedEmployees);
    this.displayEditEmployees = new Array(this.employees.length).fill(false);
  }

  private applyRoleVisibility(employees: Employee[]): Employee[] {
    let visible = [...employees];
    const isAdmin = this.auth.isAdmin;
    const isGestion = this.auth.isDistributor;
    const isInvestigator = this.auth.isInvestigator;

    if (isInvestigator && !isAdmin) {
      visible = visible.filter((emp) =>
        this.isInvestigatorVisibleRole(emp.role)
      );
    }

    if (isGestion && !isAdmin) {
      visible = visible.filter(
        (emp) => !this.isInvestigatorVisibleRole(emp.role)
      );
    }

    if (!isAdmin && !isGestion && !isInvestigator) {
      visible = visible.filter((emp) => {
        return (
          emp.role === 'Manager' ||
          emp.role === 'Agent' ||
          emp.role === 'Agent Marketing' ||
          emp.role === 'Polyvalent' ||
          emp.role === 'Stagaire'
        );
      });
    }

    return visible;
  }

  get workingEmployees(): Employee[] {
    return (this.employees ?? []).filter((employee) =>
      this.isWorkingStatus(employee?.status)
    );
  }

  get nonWorkingEmployees(): Employee[] {
    if (this.employeeScope !== 'all') {
      return [];
    }
    return (this.employees ?? []).filter(
      (employee) => !this.isWorkingStatus(employee?.status)
    );
  }

  get transferEmployees(): Employee[] {
    const canSeeAllStatuses =
      this.auth.isAdmin && this.transferEmployeeScope === 'all';
    const scopedEmployees = canSeeAllStatuses
      ? [...this.allEmployees]
      : this.allEmployees.filter((employee) =>
          this.isWorkingStatus(employee?.status)
        );

    return this.applyRoleVisibility(scopedEmployees);
  }

  get currentEmployeeCount(): number {
    return this.applyRoleVisibility(
      this.allEmployees.filter((employee) =>
        this.isWorkingStatus(employee?.status)
      )
    ).length;
  }

  get allEmployeeCount(): number {
    return this.applyRoleVisibility(this.allEmployees).length;
  }

  employeeDisplayIndex(employee: Employee): number {
    if (!employee?.uid) {
      return this.employees.indexOf(employee);
    }
    return this.employees.findIndex((entry) => entry.uid === employee.uid);
  }

  getEmployeeClientCount(
    employee: Employee,
    scope: 'current' | 'all' = this.employeeScope
  ): number {
    if (!employee?.uid) return 0;
    const index =
      scope === 'all' ? this.allClientIdsByAgent : this.currentClientIdsByAgent;
    return index.get(employee.uid)?.length || 0;
  }

  openFollowedClients(employee: Employee): void {
    this.followedClientsScope = this.employeeScope;
    this.followedClientsEmployee = employee;
    this.refreshFollowedClientRows();
  }

  closeFollowedClients(): void {
    this.followedClientsEmployee = null;
    this.followedClientRows = [];
    this.followedClientsTotalDebt = '0 FC';
  }

  private refreshFollowedClientRows(): void {
    const ids = this.getClientIdsForEmployee(
      this.followedClientsEmployee?.uid,
      this.followedClientsScope
    );
    let totalDebt = 0;
    this.followedClientRows = ids.flatMap((uid) => {
      const client = this.clientDictionary[uid];
      if (!client) return [];
      const name = [client.firstName, client.middleName, client.lastName]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      const debt = String(client.debtLeft ?? '').trim();
      const amount = debt ? Number(debt) : NaN;
      if (Number.isFinite(amount)) totalDebt += Math.max(0, amount);
      return [{
        uid,
        name: name || client.name?.trim() || 'Client sans nom',
        debt: Number.isFinite(amount)
          ? `${this.debtFormatter.format(Math.max(0, amount))} FC`
          : '—',
        phone: String(client.phoneNumber ?? '').trim() || '—',
      }];
    });
    this.followedClientsTotalDebt = `${this.debtFormatter.format(totalDebt)} FC`;
  }

  getTransferClientCount(employee: Employee): number {
    return this.getClientIdsForEmployee(
      employee.uid,
      this.transferClientScope
    ).length;
  }

  private parseEmployeeStartDate(rawDate?: string | null): Date | null {
    const value = rawDate?.trim() || '';
    const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
    const legacy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value);
    if (!iso && !legacy) return null;
    const parts = (iso || legacy)!;
    const year = Number(parts[iso ? 1 : 3]);
    const month = Number(parts[iso ? 2 : 1]);
    const day = Number(parts[iso ? 3 : 2]);
    // Employment dates are calendar dates. Parsing an ISO string as UTC can
    // otherwise display the previous day in timezones west of Greenwich.
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 &&
      parsed.getDate() === day ? parsed : null;
  }

  formatEmployeeStartDate(rawDate?: string | null): string {
    if (!rawDate?.trim()) return 'Date inconnue';
    const parsed = this.parseEmployeeStartDate(rawDate);
    if (!parsed) return rawDate;

    return parsed.toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).replace(/^\d+\s+([a-zà-ÿ])/i, (match, initial) =>
      match.replace(initial, initial.toUpperCase())
    );
  }

  formatEmployeeTenure(rawDate?: string | null): string {
    const parsed = this.parseEmployeeStartDate(rawDate);
    if (!parsed) return '';

    const today = new Date();
    let totalMonths =
      (today.getFullYear() - parsed.getFullYear()) * 12 +
      (today.getMonth() - parsed.getMonth());

    if (today.getDate() < parsed.getDate()) {
      totalMonths -= 1;
    }

    const safeTotalMonths = Math.max(0, totalMonths);
    const years = Math.floor(safeTotalMonths / 12);
    const months = safeTotalMonths % 12;
    const durationParts: string[] = [];

    if (years > 0) {
      durationParts.push(`${years} ${years > 1 ? 'ans' : 'an'}`);
    }
    if (months > 0 || durationParts.length === 0) {
      durationParts.push(`${months} mois`);
    }

    return durationParts.join(' ');
  }

  private isInvestigatorVisibleRole(role?: string): boolean {
    if (!role) return false;
    const normalized = this.normalizeRoleName(role);
    return (
      normalized === 'verificateur' ||
      normalized === 'verificatrice' ||
      normalized === 'vérificateur' ||
      normalized === 'vérificatrice' ||
      normalized === 'stagaire polyvalent' ||
      normalized === 'stagiaire polyvalent'
    );
  }

  private normalizeRoleName(value?: string): string {
    return (value ?? '').trim().toLowerCase();
  }

  private isWorkingStatus(status?: string | null): boolean {
    const normalized = (status ?? '').trim().toLowerCase();
    return this.WORKING_STATUSES.includes(normalized);
  }

  private getClientIdsForEmployee(
    employeeId: string | null | undefined,
    scope: 'current' | 'all'
  ): string[] {
    if (!employeeId) return [];
    const index =
      scope === 'all' ? this.allClientIdsByAgent : this.currentClientIdsByAgent;
    return [...(index.get(employeeId) || [])];
  }

  private getStoredClientIdsForEmployee(
    employeeId: string | null | undefined,
    scope: 'current' | 'all'
  ): string[] {
    if (!employeeId) return [];
    const employee = this.allEmployees.find((entry) => entry.uid === employeeId);
    const ids = employee?.clients ?? employee?.currentClients ?? [];
    if (scope === 'all') {
      return Array.from(new Set(ids));
    }

    const currentSet = new Set((this.clientsWithDebts ?? []).map((c) => c.uid));
    return Array.from(new Set(ids)).filter((id) => currentSet.has(id));
  }

  findClientsWithDebts() {
    this.clientsWithDebts = this.data.findClientsWithDebts(this.allClients);
    this.allClientIdsByAgent = this.buildClientIdsByAgent(this.allClients);
    this.currentClientIdsByAgent = this.buildClientIdsByAgent(
      this.clientsWithDebts
    );
    this.agentClientMap = this.getAgentsWithClients();
    const all = Object.keys(this.clientDictionary).filter(id =>
      canAssignUnassignedClient(this.clientDictionary[id], 'all')
    );
    this.unassignedIds = {
      all,
      current: all.filter(id => canAssignUnassignedClient(this.clientDictionary[id], 'current')),
    };
    if (this.transferModalVisible && this.bulkAction.activeTab === 'assign') {
      // Never add clients to a selection the administrator is already reviewing.
      this.selectedUnassigned = new Set(
        this.unassignedIds[this.transferClientScope].filter(id => this.selectedUnassigned.has(id))
      );
    }
  }

  private buildClientIdsByAgent(clients: Client[]): Map<string, string[]> {
    const idsByAgent = new Map<string, Set<string>>();

    for (const client of clients || []) {
      const agentId = client?.agent || '';
      const clientId = client?.uid || '';
      if (!agentId || !clientId) continue;

      const ids = idsByAgent.get(agentId) || new Set<string>();
      ids.add(clientId);
      idsByAgent.set(agentId, ids);
    }

    return new Map(
      Array.from(idsByAgent.entries()).map(([agentId, ids]) => [
        agentId,
        Array.from(ids),
      ])
    );
  }

  async resetClientsAndEmployees() {
    try {
      let reset = await this.data.updateEmployeeInfoBulk(this.agentClientMap);
      this.router.navigate(['/home']);
    } catch (error) {
      console.log(
        'An error occured while reseting employees info in bulk',
        error
      );
    }
  }
  /** Met à jour this.vacation (= jours restants) */
  numberOfVacationDaysLeft(employee: Employee) {
    const acceptedDays = Number(employee.vacationAcceptedNumberOfDays) || 0;
    const totalDays =
      Number(employee.vacationTotalDays) || this.DEFAULT_VACATION_DAYS;

    return Math.max(0, totalDays - acceptedDays);
  }

  getAgentsWithClients() {
    const agentClientMap: Record<string, string[]> = {};

    for (const employee of this.allEmployees || []) {
      if (employee?.uid) agentClientMap[employee.uid] = [];
    }
    for (const [agentId, clientIds] of this.currentClientIdsByAgent.entries()) {
      agentClientMap[agentId] = [...clientIds];
    }

    return agentClientMap;
  }

  trackEmployeeByUid(index: number, employee: Employee): string | number {
    return employee?.uid || index;
  }

  onImageClick(index: number): void {
    const fileInput = document.getElementById(
      'getFile' + index
    ) as HTMLInputElement;
    fileInput.click();
  }
  onCVClick(): void {
    const fileInput = document.getElementById('getCV') as HTMLInputElement;
    fileInput.click();
  }
  onFieldClick(id: string): void {
    const fileInput = document.getElementById(id) as HTMLInputElement;
    fileInput.click();
  }

  private employeeUploadPath(
    emp: Employee,
    file: File,
    kind: 'profile' | 'cv'
  ): string {
    const userId = this.safeStorageSegment(this.auth.currentUser?.uid, 'user');
    const employeeId = this.safeStorageSegment(emp.uid, 'employee');
    const employeeName = this.safeStorageSegment(
      [emp.firstName, emp.middleName, emp.lastName].filter(Boolean).join('-'),
      'employee'
    );
    const extension = this.safeStorageExtension(file.name, file.type);
    const uniqueSuffix = `${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;

    return `avatar/${userId}-${employeeId}-${employeeName}-${kind}-${uniqueSuffix}.${extension}`;
  }

  private safeStorageSegment(value: string | undefined, fallback: string): string {
    const segment = (value || fallback)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    return segment || fallback;
  }

  private safeStorageExtension(fileName: string, fileType: string): string {
    const extensionFromName = fileName.split('.').pop()?.toLowerCase() || '';
    if (/^[a-z0-9]{1,8}$/.test(extensionFromName)) {
      return extensionFromName;
    }

    const extensionFromType = fileType.split('/').pop()?.toLowerCase() || '';
    return /^[a-z0-9]{1,8}$/.test(extensionFromType)
      ? extensionFromType
      : 'file';
  }

  async startUpload(event: FileList, emp: Employee) {
    console.log('current employee', emp);
    const file = event?.item(0);
    console.log(' current file data', file);

    if (file?.type.split('/')[0] !== 'image') {
      console.log('unsupported file type');
      return;
    }
    // the size cannot be greater than 20mb
    if (file?.size >= 20000000) {
      alert(
        "L'image est trop grande. La Taille maximale du fichier est de 20MB"
      );
      return;
    }
    const path = this.employeeUploadPath(emp, file, 'profile');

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
    this.data.updateEmployeePictureData(emp, avatar);
    this.router.navigate(['/home']);
  }

  async startUploadCV(event: FileList, emp: Employee) {
    console.log('current employee', emp);
    const file = event?.item(0);
    console.log(' current file data', file);

    if (file?.type !== 'application/pdf') {
      alert('Unsupported file type. Please upload a PDF.');
      return;
    }

    // the size cannot be greater than 20mb
    if (file?.size >= 20000000) {
      alert(
        "L'image est trop grande. La Taille maximale du fichier est de 20MB"
      );
      return;
    }
    const path = this.employeeUploadPath(emp, file, 'cv');

    // the main task
    console.log('the path', path);

    // this.task = await this.storage.upload(path, file);
    const uploadTask = await this.storage.upload(path, file);
    this.url = await uploadTask.ref.getDownloadURL();
    uploadTask.totalBytes;
    // console.log('the download url', this.url);
    const avatar = {
      CV: path,
      CVDownloadURL: this.url,
      CVSize: uploadTask.totalBytes.toString(),
    };
    this.data.updateEmployeePictureData(emp, avatar);
    this.router.navigate(['/home']);
  }
  fillEmployee() {
    this.employee.firstName = this.firstName;
    this.employee.lastName = this.lastName;
    this.employee.middleName = this.middleName;
    this.employee.phoneNumber = this.phoneNumber;
    this.employee.role = this.role;
    this.employee.dateOfBirth = this.dateOfBirth;
    this.employee.sex = this.sex;
    this.employee.dateJoined = this.dateJoined;
    this.employee.status = this.status;
    this.employee.vacationTotalDays = `${this.DEFAULT_VACATION_DAYS}`;
  }

  updateEmployeeInfo(index: number) {
    if (
      this.employees[index].firstName === '' ||
      this.employees[index].lastName === '' ||
      this.employees[index].middleName === '' ||
      this.employees[index].phoneNumber === '' ||
      this.employees[index].role === '' ||
      this.employees[index].dateOfBirth === '' ||
      this.employees[index].sex === '' ||
      this.employees[index].dateJoined === '' ||
      this.employees[index].status === ''
    ) {
      alert('Remplissez toutes les données.');
      return;
    }
    this.data
      .updateEmployeeInfo(this.employees[index])
      .then(() => {
        alert('Employé Modifier avec Succès');
      })
      .catch((err) => {
        alert(
          "Une erreur s'est produite lors de la modification de l'employé. Essayez encore."
        );
        console.log(err);
      });
    this.toggleEditEmployee(index);
  }

  updatePerformance() {
    let dummyClient = new Client();
    this.performance.updateUserPerformance(dummyClient);
    this.router.navigate(['/home']);
  }
  async startUploadContract(
    event: FileList,
    employee: Employee,
    path: string = 'contract'
  ) {
    console.log('path', path);
    try {
      await this.data.startUpload(
        event,
        `${path}/${employee.firstName}-${employee.lastName}`,
        employee.uid!,
        path
      );
    } catch (error) {
      console.error('Error uploading file:', error);
      alert('Error occurred while uploading file. Please try again.');
    }
  }

  openTransferModal(tab: 'transfer' | 'assign' = 'transfer') {
    this.transferModalVisible = true;
    this.transferEmployeeScope = this.employeeScope;
    this.transferClientScope = 'current';
    this.transfer = {
      sourceId: null,
      targetId: null,
      sourceClientCount: 0,
      targetClientCount: 0,
    };
    this.bulkAction = {
      activeTab: 'transfer',
      subset: 'all',
      count: null,
      randomize: true,
      duplicateIds: [],
      duplicatesRemoveFrom: 'source',
      duplicatesLoading: false,
    };
    if (tab === 'assign') this.setBulkTab(tab);
  }

  closeTransferModal() {
    this.transferModalVisible = false;
    this.bulkAction.duplicateIds = [];
  }

  onSourceChange() {
    this.transfer.sourceClientCount = this.getClientIdsForEmployee(
      this.transfer.sourceId,
      this.transferClientScope
    ).length;
    this.clampBulkCount();
    if (this.bulkAction.activeTab === 'duplicates') {
      this.bulkAction.duplicateIds = [];
    }
  }

  onTargetChange() {
    this.updateTargetCount();
    if (this.bulkAction.activeTab === 'duplicates') {
      this.bulkAction.duplicateIds = [];
    }
  }

  private updateTargetCount() {
    this.transfer.targetClientCount = this.getClientIdsForEmployee(
      this.transfer.targetId,
      this.transferClientScope
    ).length;
  }

  private refreshTransferCounts(): void {
    this.onSourceChange();
    this.updateTargetCount();
  }

  public clampBulkCount(): void {
    if (this.bulkAction.subset === 'all') {
      this.bulkAction.count = null;
      return;
    }
    const max = this.transfer.sourceClientCount;
    if (max === 0) {
      this.bulkAction.count = null;
      return;
    }
    if (!this.bulkAction.count || this.bulkAction.count < 1) {
      this.bulkAction.count = 1;
    }
    if (this.bulkAction.count > max) {
      this.bulkAction.count = max;
    }
  }

  setBulkTab(tab: BulkTab): void {
    if (this.isTransferring || this.bulkAction.activeTab === tab) return;
    if (tab === 'assign' || this.bulkAction.activeTab === 'assign') {
      this.transfer.sourceId = null;
      this.transfer.targetId = null;
      this.transferClientScope = 'current';
      this.refreshTransferCounts();
      this.selectAllUnassigned(tab === 'assign');
    }
    this.bulkAction.activeTab = tab;
    if (tab !== 'duplicates') {
      this.bulkAction.duplicateIds = [];
    }
    if (tab === 'swap') {
      this.bulkAction.subset = 'all';
      this.bulkAction.count = null;
    } else if (this.bulkAction.subset === 'count') {
      this.clampBulkCount();
    }
  }

  selectAllUnassigned(checked: boolean): void {
    this.selectedUnassigned = new Set(checked ? this.unassignedIds[this.transferClientScope] : []);
  }

  toggleUnassigned(id: string): void {
    if (!this.selectedUnassigned.delete(id)) this.selectedUnassigned.add(id);
  }

  setSubset(mode: 'all' | 'count'): void {
    if (this.bulkAction.activeTab === 'swap') {
      this.bulkAction.subset = 'all';
      this.bulkAction.count = null;
      return;
    }
    this.bulkAction.subset = mode;
    this.clampBulkCount();
  }

  canExecuteBulkAction(): boolean {
    if (this.isTransferring) return false;
    if (this.bulkAction.activeTab === 'assign') {
      return this.auth.isAdmin && this.selectedUnassigned.size > 0 &&
        !!this.transfer.targetId && this.transferEmployees.some(e => e.uid === this.transfer.targetId);
    }
    return (
      !!this.transfer.sourceId &&
      !!this.transfer.targetId &&
      this.transfer.sourceId !== this.transfer.targetId &&
      (this.bulkAction.activeTab === 'swap'
        ? this.transfer.sourceClientCount > 0 ||
          this.transfer.targetClientCount > 0
        : this.transfer.sourceClientCount > 0 &&
          (this.bulkAction.subset === 'all' ||
            (this.bulkAction.count !== null && this.bulkAction.count > 0)))
    );
  }

  async confirmBulkAction(): Promise<void> {
    if (!this.canExecuteBulkAction()) {
      return;
    }

    if (this.bulkAction.activeTab === 'assign') {
      return this.confirmAssignment();
    }
    this.isTransferring = true;
    const { sourceId, targetId } = this.transfer;
    const sourceName = this.getEmployeeName(sourceId);
    const targetName = this.getEmployeeName(targetId);

    let action: Promise<any>;
    if (this.bulkAction.activeTab === 'swap') {
      action = this.data.swapClientsBetweenEmployees(sourceId!, targetId!, {
        firstClientIds: this.getClientIdsForEmployee(
          sourceId,
          this.transferClientScope
        ),
        secondClientIds: this.getClientIdsForEmployee(
          targetId,
          this.transferClientScope
        ),
      });
    } else {
      const clientIds = this.getClientIdsForEmployee(
        sourceId,
        this.transferClientScope
      );
      const count =
        this.bulkAction.subset === 'count'
          ? this.bulkAction.count ?? undefined
          : undefined;
      const randomize = this.bulkAction.randomize;
      action =
        this.bulkAction.activeTab === 'copy'
          ? this.data.copyClientsToEmployee(sourceId!, targetId!, {
              count,
              randomize,
              clientIds,
            })
          : this.data.transferCurrentClients(sourceId!, targetId!, {
              count,
              randomize,
              clientIds,
            });
    }

    await action
      .then((result) => {
        this.isTransferring = false;

        if (this.bulkAction.activeTab === 'swap') {
          const swapResult = result as { toFirst: number; toSecond: number };
          this.closeTransferModal();
          alert(
            `Échange terminé : ${swapResult.toSecond} client(s) vers ${
              targetName || 'B'
            } et ${swapResult.toFirst} client(s) vers ${sourceName || 'A'}.`
          );
        } else {
          const affectedCount = result as number;
          const actionLabel =
            this.bulkAction.activeTab === 'copy' ? 'copié(s)' : 'transféré(s)';
          this.closeTransferModal();
          alert(`${affectedCount} client(s) ${actionLabel} avec succès.`);
        }
        this.retreiveClients();
      })
      .catch((err) => {
        this.isTransferring = false;
        console.error('Bulk action error:', err);
        alert(
          "Une erreur est survenue lors de l'opération. Réessayez dans un instant."
        );
      });
  }

  private async confirmAssignment(): Promise<void> {
    const targetId = this.transfer.targetId!;
    const name = this.getEmployeeName(targetId);
    const ids = [...this.selectedUnassigned];
    if (!confirm(`Affecter ${ids.length} client(s) sans agent à ${name} ?`)) return;
    this.isTransferring = true;
    try {
      const count = await this.data.assignUnassignedClients(targetId, ids, this.transferClientScope);
      const skipped = ids.length - count;
      this.closeTransferModal();
      alert(`${count} client(s) affecté(s) à ${name}.` +
        (skipped ? ` ${skipped} dossier(s) ignoré(s) car leur situation a changé.` : ''));
    } catch (error) {
      console.error('Client assignment failed', error);
      alert("Impossible d’affecter les clients. Vérifiez l’employé et réessayez.");
    } finally {
      this.isTransferring = false;
    }
  }

  getClientDisplayName(id: string): string {
    const client = this.clientDictionary[id];
    if (!client) return id;
    const composed = `${client.firstName || ''} ${client.middleName || ''} ${
      client.lastName || ''
    }`
      .replace(/\s+/g, ' ')
      .trim();
    return composed || client.name || client.phoneNumber || id;
  }

  getEmployeeName(id: string | null): string {
    if (!id) {
      return '';
    }
    const emp = this.allEmployees.find((e) => e.uid === id);
    if (!emp) {
      return '';
    }
    return `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
  }

  findDuplicateClients() {
    if (
      !this.transfer.sourceId ||
      !this.transfer.targetId ||
      this.transfer.sourceId === this.transfer.targetId
    ) {
      alert('Sélectionnez deux employés différents.');
      return;
    }
    this.bulkAction.duplicatesLoading = true;
    const srcClients = this.getStoredClientIdsForEmployee(
      this.transfer.sourceId,
      this.transferClientScope
    );
    const dstSet = new Set(
      this.getStoredClientIdsForEmployee(
        this.transfer.targetId,
        this.transferClientScope
      )
    );
    const duplicates = Array.from(new Set(srcClients)).filter((uid) =>
      dstSet.has(uid)
    );

    this.bulkAction.duplicateIds = duplicates;
    this.bulkAction.duplicatesLoading = false;
  }

  removeFoundDuplicates() {
    if (!this.bulkAction.duplicateIds.length) {
      return;
    }
    if (!this.transfer.sourceId || !this.transfer.targetId) {
      return;
    }

    this.isTransferring = true;
    const removeFrom = this.bulkAction.duplicatesRemoveFrom;
    this.data
      .removeDuplicateClientsBetweenEmployees(
        this.transfer.sourceId,
        this.transfer.targetId,
        removeFrom,
        { duplicateIds: this.bulkAction.duplicateIds }
      )
      .then((removedCount) => {
        this.isTransferring = false;
        alert(
          `${removedCount} doublon(s) retiré(s) de l'employé ${
            removeFrom === 'source' ? 'A' : 'B'
          }.`
        );
        this.bulkAction.duplicateIds = [];
        this.retreiveClients();
      })
      .catch((err) => {
        this.isTransferring = false;
        console.error('Duplicate cleanup error:', err);
        alert("Impossible de retirer les doublons pour l'instant. Réessayez.");
      });
  }

  /**
   * Check if employee has best team trophies
   */
  hasBestTeamTrophy(employee: Employee): boolean {
    return !!(
      employee.bestTeamTrophies && employee.bestTeamTrophies.length > 0
    );
  }

  /**
   * Check if employee has best employee trophies
   */
  hasBestEmployeeTrophy(employee: Employee): boolean {
    return !!(
      employee.bestEmployeeTrophies && employee.bestEmployeeTrophies.length > 0
    );
  }

  /**
   * Get formatted trophy date string
   */
  getTrophyDate(trophy: Trophy): string {
    if (!trophy || !trophy.month || !trophy.year) return '';
    const monthNames = [
      'Janvier',
      'Février',
      'Mars',
      'Avril',
      'Mai',
      'Juin',
      'Juillet',
      'Août',
      'Septembre',
      'Octobre',
      'Novembre',
      'Décembre',
    ];
    const monthIndex = parseInt(trophy.month, 10) - 1;
    const monthName =
      monthIndex >= 0 && monthIndex < 12
        ? monthNames[monthIndex]
        : trophy.month;
    return `${monthName} ${trophy.year}`;
  }

  /**
   * Get all team trophies for an employee
   */
  getTeamTrophies(employee: Employee): Trophy[] {
    return employee.bestTeamTrophies || [];
  }

  /**
   * Get all employee trophies for an employee
   */
  getEmployeeTrophies(employee: Employee): Trophy[] {
    return employee.bestEmployeeTrophies || [];
  }

  /**
   * Add a new team trophy
   */
  addTeamTrophy(index: number, month: string, year: string): void {
    if (!this.employees[index].bestTeamTrophies) {
      this.employees[index].bestTeamTrophies = [];
    }
    const defaultPeriod = this.getDefaultTrophyPeriod();
    this.employees[index].bestTeamTrophies!.push({
      month: month || defaultPeriod.month,
      year: year || defaultPeriod.year,
    });
  }

  /**
   * Add a new employee trophy
   */
  addEmployeeTrophy(index: number, month: string, year: string): void {
    if (!this.employees[index].bestEmployeeTrophies) {
      this.employees[index].bestEmployeeTrophies = [];
    }
    const defaultPeriod = this.getDefaultTrophyPeriod();
    this.employees[index].bestEmployeeTrophies!.push({
      month: month || defaultPeriod.month,
      year: year || defaultPeriod.year,
    });
  }

  /**
   * Remove a team trophy
   */
  removeTeamTrophy(index: number, trophyIndex: number): void {
    if (this.employees[index].bestTeamTrophies) {
      this.employees[index].bestTeamTrophies!.splice(trophyIndex, 1);
    }
  }

  /**
   * Remove an employee trophy
   */
  removeEmployeeTrophy(index: number, trophyIndex: number): void {
    if (this.employees[index].bestEmployeeTrophies) {
      this.employees[index].bestEmployeeTrophies!.splice(trophyIndex, 1);
    }
  }

  /**
   * Open trophy modal
   */
  openTrophyModal(employee: Employee, type: 'team' | 'employee'): void {
    this.trophyModalEmployee = employee;
    this.trophyModalType = type;
    this.trophyModalVisible = true;
  }

  /**
   * Close trophy modal
   */
  closeTrophyModal(): void {
    this.trophyModalVisible = false;
    this.trophyModalEmployee = null;
    this.trophyModalType = null;
  }

  /**
   * Get trophies for modal display
   */
  getModalTrophies(): Trophy[] {
    if (!this.trophyModalEmployee || !this.trophyModalType) return [];
    return this.trophyModalType === 'team'
      ? this.trophyModalEmployee.bestTeamTrophies || []
      : this.trophyModalEmployee.bestEmployeeTrophies || [];
  }

  /**
   * Get modal title
   */
  getModalTitle(): string {
    if (!this.trophyModalType) return '';
    return this.trophyModalType === 'team'
      ? 'Trophées Meilleure Équipe'
      : 'Trophées Meilleur Employé';
  }

  private getDefaultTrophyPeriod(): { month: string; year: string } {
    const today = new Date();
    const previousMonthDate = new Date(
      today.getFullYear(),
      today.getMonth() - 1,
      1
    );

    return {
      month: String(previousMonthDate.getMonth() + 1).padStart(2, '0'),
      year: String(previousMonthDate.getFullYear()),
    };
  }

  /**
   * Migrate old single trophy fields to new array format
   */
  private migrateTrophyData(employee: Employee): void {
    // Migrate best team trophy
    if (!employee.bestTeamTrophies || employee.bestTeamTrophies.length === 0) {
      employee.bestTeamTrophies = [];
      // Check for old format fields
      if (
        (employee as any).bestTeamTrophyMonth &&
        (employee as any).bestTeamTrophyYear
      ) {
        employee.bestTeamTrophies.push({
          month: (employee as any).bestTeamTrophyMonth,
          year: (employee as any).bestTeamTrophyYear,
        });
        // Clear old fields (they'll be removed on next save)
        delete (employee as any).bestTeamTrophyMonth;
        delete (employee as any).bestTeamTrophyYear;
      }
    }

    // Migrate best employee trophy
    if (
      !employee.bestEmployeeTrophies ||
      employee.bestEmployeeTrophies.length === 0
    ) {
      employee.bestEmployeeTrophies = [];
      // Check for old format fields
      if (
        (employee as any).bestEmployeeTrophyMonth &&
        (employee as any).bestEmployeeTrophyYear
      ) {
        employee.bestEmployeeTrophies.push({
          month: (employee as any).bestEmployeeTrophyMonth,
          year: (employee as any).bestEmployeeTrophyYear,
        });
        // Clear old fields (they'll be removed on next save)
        delete (employee as any).bestEmployeeTrophyMonth;
        delete (employee as any).bestEmployeeTrophyYear;
      }
    }
  }

  /**
   * Delete an employee completely from the system.
   * Only available to admins.
   */
  async deleteEmployee(employee: Employee, index: number): Promise<void> {
    if (!this.auth.isAdmin) {
      return;
    }

    const employeeName =
      `${employee.firstName || ''} ${employee.lastName || ''}`.trim() ||
      'Cet employé';
    const clientCount =
      employee.currentClients?.length || employee.clients?.length || 0;

    let confirmMessage = `Êtes-vous sûr de vouloir supprimer définitivement ${employeeName} ?\n\n`;
    if (clientCount > 0) {
      confirmMessage += `⚠️ ATTENTION : Cet employé a ${clientCount} client(s) assigné(s).\n`;
      confirmMessage += `Les clients ne seront pas supprimés, mais leur agent assigné sera retiré.\n\n`;
    }
    confirmMessage += `Cette action est irréversible.`;

    if (!confirm(confirmMessage)) {
      return;
    }

    try {
      const userId = this.auth.currentUser?.uid;
      if (!userId || !employee.uid) {
        alert("Impossible d'identifier l'employé ou l'utilisateur.");
        return;
      }

      await this.auth.deleteEmployee(userId, employee.uid);

      // Remove from local array
      this.employees.splice(index, 1);
      this.displayEditEmployees = new Array(this.employees.length).fill(false);

      alert(`${employeeName} a été supprimé avec succès.`);

      // Refresh the list
      this.retreiveClients();
    } catch (error: any) {
      console.error('Error deleting employee:', error);
      alert(
        `Une erreur s'est produite lors de la suppression de l'employé. ${
          error?.message || ''
        }`
      );
    }
  }

  /**
   * Convert a rotation employee to definitive (affectation)
   */
  async convertRotationToDefinitive(employee: Employee): Promise<void> {
    const currentUserId = this.auth.currentUser?.uid;
    if (!employee.uid || !currentUserId) {
      alert('Impossible de convertir cet employé. Informations manquantes.');
      return;
    }

    if (
      !confirm(
        `Convertir ${employee.firstName} ${employee.lastName} de rotation en affectation définitive ?\n\nL'employé sera traité comme un employé permanent de cette localisation.`
      )
    ) {
      return;
    }

    try {
      console.log('Converting rotation employee to definitive:', {
        employeeId: employee.uid,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        currentUserId: currentUserId,
        isRotation: employee.isRotation,
        rotationSourceLocationId: employee.rotationSourceLocationId,
      });

      await this.auth.convertRotationToDefinitive(currentUserId, employee.uid);

      // Reload employees to reflect the change
      this.retrieveEmployees();

      alert('Employé converti en affectation définitive avec succès.');
    } catch (error: any) {
      console.error('=== Error converting rotation to definitive ===');
      console.error('Error object:', error);
      console.error('Error message:', error?.message);
      console.error('Error code:', error?.code);
      console.error('Error stack:', error?.stack);
      console.error('Parameters used:', {
        userId: currentUserId,
        employeeId: employee.uid,
        employeeName: `${employee.firstName} ${employee.lastName}`,
      });
      console.error('================================================');
      alert(
        "Une erreur s'est produite lors de la conversion. Veuillez réessayer."
      );
    }
  }
}
