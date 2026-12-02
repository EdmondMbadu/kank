import { BehaviorSubject, firstValueFrom, of, throwError } from 'rxjs';

import {
  normalizePerformanceMetricMode,
  PerformanceMetricSettingsService,
} from './performance-metric-settings.service';

describe('PerformanceMetricSettingsService', () => {
  it('shares a private preview across page subscriptions without changing the published mode', () => {
    const stored = new BehaviorSubject({ employeeMode: 'legacy' });
    const set = jasmine.createSpy('set');
    const service = new PerformanceMetricSettingsService({ doc: () => ({ valueChanges: () => stored, set }) } as any);
    const first: any[] = [], second: any[] = [];
    const a = service.viewState$.subscribe((state) => first.push(state));
    service.setAdminPreviewMode('amount');
    a.unsubscribe(); // Navigation destroys the first page.
    const b = service.viewState$.subscribe((state) => second.push(state));
    expect(second[0]).toEqual({ publishedMode: 'legacy', previewMode: 'amount' });
    stored.next({ employeeMode: 'amount' });
    expect(second[1].publishedMode).toBe('amount');
    service.setAdminPreviewMode(null);
    expect(second[2]).toEqual({ publishedMode: 'amount', previewMode: null });
    expect(set).not.toHaveBeenCalled();
    b.unsubscribe();
  });

  it('retains the private preview when publication fails', async () => {
    const service = new PerformanceMetricSettingsService({ doc: () => ({ valueChanges: () => of({ employeeMode: 'legacy' }), set: () => Promise.reject(new Error('denied')) }) } as any);
    service.setAdminPreviewMode('amount');
    await expectAsync(service.updateEmployeeMode('amount', 'admin')).toBeRejected();
    expect(await firstValueFrom(service.viewState$)).toEqual({ publishedMode: 'legacy', previewMode: 'amount' });
  });
  it('defaults every missing or invalid persisted value to the legacy mode', () => {
    expect(normalizePerformanceMetricMode(undefined)).toBe('legacy');
    expect(normalizePerformanceMetricMode(null)).toBe('legacy');
    expect(normalizePerformanceMetricMode('unexpected')).toBe('legacy');
    expect(normalizePerformanceMetricMode('amount')).toBe('amount');
  });

  it('publishes the normalized stored employee mode', async () => {
    const afs = {
      doc: () => ({
        valueChanges: () => of({ employeeMode: 'amount' }),
        set: jasmine.createSpy('set').and.resolveTo(),
      }),
    } as any;
    const service = new PerformanceMetricSettingsService(afs);

    expect(await firstValueFrom(service.employeeMode$)).toBe('amount');
  });

  it('falls back safely when the settings document cannot be read', async () => {
    spyOn(console, 'error');
    const afs = {
      doc: () => ({
        valueChanges: () =>
          throwError(() => new Error('settings unavailable')),
        set: jasmine.createSpy('set').and.resolveTo(),
      }),
    } as any;
    const service = new PerformanceMetricSettingsService(afs);

    expect(await firstValueFrom(service.employeeMode$)).toBe('legacy');
  });

  it('writes only a normalized mode and audit metadata', async () => {
    const set = jasmine.createSpy('set').and.resolveTo();
    const afs = {
      doc: jasmine.createSpy('doc').and.returnValue({
        valueChanges: () => of(undefined),
        set,
      }),
    } as any;
    const service = new PerformanceMetricSettingsService(afs);

    await service.updateEmployeeMode('amount', 'admin-1');

    expect(afs.doc).toHaveBeenCalledWith('performanceMetricSettings/default');
    expect(set).toHaveBeenCalledWith(
      jasmine.objectContaining({
        employeeMode: 'amount',
        updatedByUid: 'admin-1',
        updatedAtMs: jasmine.any(Number),
      }),
      { merge: true }
    );
  });
});
