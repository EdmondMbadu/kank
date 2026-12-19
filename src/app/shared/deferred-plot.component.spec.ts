import { TestBed } from '@angular/core/testing';
import { DeferredPlotComponent, PlotLoader } from './deferred-plot.component';

describe('DeferredPlotComponent', () => {
  let intersect: (visible: boolean) => void;
  let disconnect: jasmine.Spy;
  const original = window.IntersectionObserver;

  beforeEach(() => {
    disconnect = jasmine.createSpy('disconnect');
    window.IntersectionObserver = class {
      observe() {}
      disconnect = disconnect;
      constructor(callback: IntersectionObserverCallback) {
        intersect = visible => callback(
          [{ isIntersecting: visible } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
    } as unknown as typeof IntersectionObserver;
    TestBed.configureTestingModule({ imports: [DeferredPlotComponent] });
  });

  afterEach(() => { window.IntersectionObserver = original; });

  it('skips offscreen charts and disconnects the observer on navigation', () => {
    const load = spyOn(TestBed.inject(PlotLoader), 'load');
    const fixture = TestBed.createComponent(DeferredPlotComponent);
    fixture.detectChanges();
    intersect(false);
    expect(load).not.toHaveBeenCalled();
    fixture.destroy();
    expect(disconnect).toHaveBeenCalled();
  });

  it('allows a failed download to be retried without reloading the page', async () => {
    const loader = spyOn(TestBed.inject(PlotLoader), 'load').and.rejectWith(new Error('offline'));
    const fixture = TestBed.createComponent(DeferredPlotComponent);
    fixture.detectChanges();
    intersect(true);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(disconnect).toHaveBeenCalled();
    expect(fixture.componentInstance.failed).toBeTrue();
    loader.and.resolveTo();
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.ready).toBeTrue();
    expect(fixture.componentInstance.failed).toBeFalse();
  });

  it('shares a real Plotly load and renders the latest values as SVG bars', async () => {
    const loader = TestBed.inject(PlotLoader);
    const fixture = TestBed.createComponent(DeferredPlotComponent);
    const plot = fixture.componentInstance;
    plot.layout = { height: 220, width: 300 };
    plot.data = [{ x: [1], y: [5], type: 'bar' }];
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('plotly-plot')).toBeNull();
    intersect(true);
    const pending = loader.load();
    expect(loader.load()).toBe(pending);
    plot.data = [{ x: [1, 2], y: [5, -8], type: 'bar' }];
    await pending;
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.barlayer .point path').length).toBe(2);
    plot.data = [{ x: [1], y: [10], type: 'bar' }];
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.barlayer .point path').length).toBe(1);
  }, 15000);
});
