import { TestBed, ComponentFixture } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { PerformanceMetricSettingsService } from '../../services/performance-metric-settings.service';
import { PerformanceModeControlComponent } from './performance-mode-control.component';

describe('PerformanceModeControlComponent', () => {
  let fixture: ComponentFixture<PerformanceModeControlComponent>;
  let auth: any;
  let settings: PerformanceMetricSettingsService;
  let stored: BehaviorSubject<any>;
  let write: jasmine.Spy;

  beforeEach(async () => {
    stored = new BehaviorSubject({ employeeMode: 'legacy' });
    write = jasmine.createSpy('write').and.callFake(async (data) => stored.next(data));
    settings = new PerformanceMetricSettingsService({ doc: () => ({ valueChanges: () => stored, set: write }) } as any);
    auth = { isAdmin: true, currentUser: { uid: 'admin-1' } };
    await TestBed.configureTestingModule({
      imports: [PerformanceModeControlComponent],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: PerformanceMetricSettingsService, useValue: settings },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(PerformanceModeControlComponent);
    fixture.componentInstance.enabled = true;
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  function openSwitch(): void {
    fixture.nativeElement.querySelector('[role="switch"]').click();
    fixture.detectChanges();
  }

  it('warns about the global scope before changing anything, and allows cancellation', () => {
    openSwitch();
    expect(fixture.nativeElement.querySelector('[role="dialog"]').textContent).toContain('tous les employés et tous les utilisateurs');
    expect(fixture.nativeElement.querySelector('[role="switch"]').getAttribute('aria-checked')).toBe('false');
    expect(write).not.toHaveBeenCalled();
    fixture.componentInstance.cancel(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.componentInstance.mode).toBe('legacy');
  });

  it('previews privately without writing, then offers publication or a return to the global mode', () => {
    openSwitch(); fixture.componentInstance.preview(); fixture.detectChanges();
    expect(fixture.componentInstance.mode).toBe('amount');
    expect(fixture.componentInstance.publishedMode).toBe('legacy');
    expect(write).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Aperçu privé');
    expect(fixture.nativeElement.textContent).toContain('Appliquer cet aperçu partout');
    fixture.componentInstance.resetPreview(); fixture.detectChanges();
    expect(fixture.componentInstance.mode).toBe('legacy');
  });

  it('publishes once after confirmation and updates other sessions through the shared document', async () => {
    const otherSession = new PerformanceMetricSettingsService({ doc: () => ({ valueChanges: () => stored }) } as any);
    let otherMode: string | undefined;
    const sub = otherSession.employeeMode$.subscribe((mode) => otherMode = mode);
    openSwitch();
    await fixture.componentInstance.publish(); fixture.detectChanges();
    expect(write).toHaveBeenCalledOnceWith(jasmine.objectContaining({ employeeMode: 'amount', updatedByUid: 'admin-1' }), { merge: true });
    expect(otherMode).toBe('amount');
    expect(fixture.componentInstance.mode).toBe('amount');
    expect(fixture.componentInstance.previewMode).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    sub.unsubscribe();
  });

  it('keeps the choice retryable on a failed save and blocks duplicate submissions', async () => {
    spyOn(console, 'error');
    let reject!: (error: Error) => void;
    write.and.returnValue(new Promise<void>((_, fail) => reject = fail));
    openSwitch();
    const saving = fixture.componentInstance.publish();
    await fixture.componentInstance.publish();
    fixture.componentInstance.cancel();
    expect(fixture.componentInstance.pendingMode).toBe('amount');
    expect(write).toHaveBeenCalledTimes(1);
    reject(new Error('offline')); await saving; fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Impossible');
    expect(fixture.componentInstance.publishedMode).toBe('legacy');
    expect(fixture.componentInstance.saving).toBeFalse();
  });

  it('hides all controls and rejects actions for ordinary users and employee view', async () => {
    auth.isAdmin = false; fixture.detectChanges();
    fixture.componentInstance.requestChange('amount');
    fixture.componentInstance.pendingMode = 'amount';
    fixture.componentInstance.preview(); await fixture.componentInstance.publish();
    expect(write).not.toHaveBeenCalled();
    expect(fixture.componentInstance.previewMode).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="switch"]')).toBeNull();
    auth.isAdmin = true; fixture.componentInstance.enabled = false; fixture.detectChanges();
    await fixture.componentInstance.publish();
    expect(write).not.toHaveBeenCalled();
  });
});
