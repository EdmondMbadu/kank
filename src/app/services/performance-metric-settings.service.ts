import { Injectable } from '@angular/core';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { BehaviorSubject, catchError, combineLatest, distinctUntilChanged, map, Observable, of, shareReplay } from 'rxjs';

export type PerformanceMetricMode = 'legacy' | 'amount';

export interface PerformanceMetricSettingsDocument {
  employeeMode?: PerformanceMetricMode;
  updatedAtMs?: number;
  updatedByUid?: string;
}

export function normalizePerformanceMetricMode(
  value: unknown
): PerformanceMetricMode {
  return value === 'amount' ? 'amount' : 'legacy';
}

@Injectable({ providedIn: 'root' })
export class PerformanceMetricSettingsService {
  private readonly settingsPath = 'performanceMetricSettings/default';
  // A preview belongs to this app session; it is never written to Firestore.
  private readonly previewMode = new BehaviorSubject<PerformanceMetricMode | null>(null);

  readonly employeeMode$: Observable<PerformanceMetricMode> = this.afs
    .doc<PerformanceMetricSettingsDocument>(this.settingsPath)
    .valueChanges()
    .pipe(
      map((settings) =>
        normalizePerformanceMetricMode(settings?.employeeMode)
      ),
      distinctUntilChanged(),
      catchError((error) => {
        console.error('Failed to load employee performance mode:', error);
        return of<PerformanceMetricMode>('legacy');
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  readonly viewState$ = combineLatest([this.employeeMode$, this.previewMode]).pipe(
    map(([publishedMode, previewMode]) => ({ publishedMode, previewMode })),
    shareReplay({ bufferSize: 1, refCount: true })
  );

  setAdminPreviewMode(mode: PerformanceMetricMode | null): void {
    this.previewMode.next(mode === null ? null : normalizePerformanceMetricMode(mode));
  }

  constructor(private afs: AngularFirestore) {}

  async updateEmployeeMode(
    employeeMode: PerformanceMetricMode,
    updatedByUid?: string
  ): Promise<void> {
    const normalizedMode = normalizePerformanceMetricMode(employeeMode);
    await this.afs.doc(this.settingsPath).set(
      {
        employeeMode: normalizedMode,
        updatedAtMs: Date.now(),
        updatedByUid: updatedByUid || '',
      },
      { merge: true }
    );
    this.setAdminPreviewMode(null);
  }
}
