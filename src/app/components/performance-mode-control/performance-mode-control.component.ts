import { Component, ElementRef, HostListener, Input, OnChanges, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { PerformanceMetricMode, PerformanceMetricSettingsService } from '../../services/performance-metric-settings.service';

@Component({
  selector: 'app-performance-mode-control',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './performance-mode-control.component.html',
})
export class PerformanceModeControlComponent implements OnChanges, OnDestroy {
  @Input() enabled = false;
  publishedMode: PerformanceMetricMode = 'legacy';
  previewMode: PerformanceMetricMode | null = null;
  pendingMode: PerformanceMetricMode | null = null;
  saving = false;
  message = '';
  error = '';
  private previousFocus: HTMLElement | null = null;
  private previousOverflow = '';
  private dialogElement?: HTMLElement;
  private readonly subscription: Subscription;

  @ViewChild('dialog') set dialog(value: ElementRef<HTMLElement> | undefined) {
    this.dialogElement = value?.nativeElement;
    this.dialogElement?.querySelector<HTMLElement>('button')?.focus();
  }

  constructor(public auth: AuthService, private settings: PerformanceMetricSettingsService) {
    this.subscription = settings.viewState$.subscribe((state) => {
      this.publishedMode = state.publishedMode;
      this.previewMode = state.previewMode;
    });
  }

  get canManage(): boolean { return this.enabled && this.auth.isAdmin; }
  get mode(): PerformanceMetricMode { return this.previewMode ?? this.publishedMode; }
  label(mode: PerformanceMetricMode): string { return mode === 'amount' ? 'Actuelle' : 'Habituelle'; }

  requestChange(mode: PerformanceMetricMode): void {
    if (!this.canManage || this.saving || this.pendingMode !== null) return;
    this.previousFocus = document.activeElement as HTMLElement | null;
    this.previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    this.error = '';
    this.message = '';
    this.pendingMode = mode;
  }

  preview(): void {
    if (!this.canManage || this.saving || this.pendingMode === null) return;
    this.settings.setAdminPreviewMode(this.pendingMode);
    this.close();
  }

  resetPreview(): void {
    if (!this.canManage || this.saving) return;
    this.settings.setAdminPreviewMode(null);
    this.message = '';
  }

  async publish(): Promise<void> {
    if (!this.canManage || this.saving || this.pendingMode === null) return;
    const mode = this.pendingMode;
    this.saving = true;
    this.error = '';
    try {
      await this.settings.updateEmployeeMode(mode, this.auth.currentUser?.uid);
      this.message = `Performance ${this.label(mode).toLowerCase()} appliquée partout pour tous les utilisateurs.`;
      this.close();
    } catch (error) {
      console.error('Failed to publish global performance mode:', error);
      this.error = 'Impossible d’appliquer le changement. Réessayez ; le réglage global précédent est conservé.';
    } finally {
      this.saving = false;
    }
  }

  cancel(): void { if (!this.saving) this.close(); }

  private close(): void {
    if (this.pendingMode === null) return;
    this.pendingMode = null;
    document.body.style.overflow = this.previousOverflow;
    if (this.previousFocus?.isConnected) this.previousFocus.focus();
  }

  @HostListener('document:keydown', ['$event']) onKeydown(event: KeyboardEvent): void {
    if (this.pendingMode === null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    } else if (event.key === 'Tab') {
      const buttons = Array.from(this.dialogElement?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []);
      if (!buttons.length) { event.preventDefault(); return; }
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }

  ngOnChanges(): void { if (!this.canManage) this.close(); }
  ngOnDestroy(): void { this.subscription.unsubscribe(); this.close(); }
}
