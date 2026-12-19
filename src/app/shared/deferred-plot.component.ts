import type { PlotlyComponent } from 'angular-plotly.js';
import { CommonModule } from '@angular/common';
import { Component, ElementRef, Injectable, Input, OnDestroy, OnInit } from '@angular/core';
import { PlotlyService, PlotlySharedModule } from 'angular-plotly.js';

@Injectable({ providedIn: 'root' })
export class PlotLoader {
  private pending?: Promise<void>;

  load(): Promise<void> {
    return this.pending ??= import('plotly.js-basic-dist')
      .then(module => {
        // The distribution is CommonJS. The bundler may expose a default export.
        PlotlyService.setPlotly('default' in module ? module.default : module);
      })
      .catch(error => {
        this.pending = undefined;
        throw error;
      });
  }
}

// Keep the same angular-plotly renderer and its change detection. Only create it
// once its local JS chunk is available and the chart is near the screen.
@Component({
  selector: 'app-deferred-plot',
  standalone: true,
  imports: [CommonModule, PlotlySharedModule],
  styles: [':host { display: block; min-width: 0; max-width: 100%; }'],
  template: `
    <plotly-plot *ngIf="ready; else placeholder"
      [data]="data" [layout]="layout" [config]="config">
    </plotly-plot>
    <ng-template #placeholder>
      <div class="grid place-items-center text-sm text-slate-500"
        [style.width.px]="layout?.['width']"
        [style.height.px]="layout?.['height'] ?? 450"
        [attr.aria-busy]="!failed">
        <span *ngIf="!failed" role="status" class="text-xs">Chargement…</span>
        <button *ngIf="failed" type="button" (click)="load()"
          class="rounded border px-2 py-1 text-xs" aria-label="Réessayer le graphique">
          Réessayer
        </button>
      </div>
    </ng-template>
  `,
})
export class DeferredPlotComponent implements OnInit, OnDestroy {
  @Input() data: any[] = [];
  @Input() layout?: PlotlyComponent['layout'];
  @Input() config?: PlotlyComponent['config'];
  ready = false;
  failed = false;
  private observer?: IntersectionObserver;

  constructor(private host: ElementRef<HTMLElement>, private loader: PlotLoader) {}

  ngOnInit(): void {
    if (typeof IntersectionObserver === 'undefined') {
      void this.load();
      return;
    }
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        this.observer?.disconnect();
        void this.load();
      }
    }, { rootMargin: '350px 0px' });
    this.observer.observe(this.host.nativeElement);
  }

  async load(): Promise<void> {
    this.failed = false;
    try {
      await this.loader.load();
      this.ready = true;
    } catch {
      // Let the user retry the chart without reloading or losing an open form.
      this.failed = true;
    }
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}
