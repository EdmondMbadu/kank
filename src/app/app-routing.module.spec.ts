import { TestBed } from '@angular/core/testing';
import { LoadChildrenCallback, Router } from '@angular/router';
import { RouterTestingHarness, RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject, defer, of } from 'rxjs';
import { DataService } from './services/data.service';
import { TimeService } from './services/time.service';
import { ComputationService } from './shrink/services/computation.service';
import { shareAcrossNavigation } from './utils/share-across-navigation';
import { AuthService } from './services/auth.service';
import { AuthGuard } from './services/auth.guard';
import { routes } from './app-routing.module';

describe('Lazy feature routing', () => {
  let router: Router;
  let subscriptions: jasmine.Spy;
  let clients: BehaviorSubject<{ uid: string, firstName: string, debtLeft: string }[]>;

  beforeEach(() => {
    subscriptions = jasmine.createSpy('subscribe');
    clients = new BehaviorSubject([{ uid: 'a', firstName: 'Marie', debtLeft: '100' }]);
    const sharedClients = defer(() => {
      subscriptions();
      return clients;
    }).pipe(shareAcrossNavigation());
    TestBed.configureTestingModule({
      imports: [RouterTestingModule.withRoutes(routes)],
      providers: [
        { provide: AuthService, useValue: {
          currentUser: { uid: 'fixture' }, user$: of({ uid: 'fixture' }),
          getAllClients: () => sharedClients, getAllEmployees: () => of([]),
        } },
        { provide: DataService, useValue: { findClientsWithDebts: (rows: unknown[]) => rows } },
        { provide: TimeService, useValue: { todaysDateMonthDayYear: () => '12-1-2026' } },
        { provide: ComputationService, useValue: {} },
      ],
    });
    router = TestBed.inject(Router);
  });

  async function open(url: string) {
    expect(await router.navigateByUrl(url)).withContext(url).toBeTrue();
    let route = router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    return route;
  }

  it('opens the landing page without loading accounts or protected pages', async () => {
    const loadProtected = spyOn(router.config[1] as { loadChildren: LoadChildrenCallback }, 'loadChildren').and.callThrough();
    expect((await open('/')).component?.name).toBe('LandingPageComponent');
    expect(loadProtected).not.toHaveBeenCalled();
    for (const path of ['create-account', 'forgot-password', 'verify-email', 'prise-contact']) {
      expect((await open('/' + path)).routeConfig?.path).toBe(path);
    }
    expect(loadProtected).not.toHaveBeenCalled();
  });

  it('renders the client lists across route changes using the same live collection', async () => {
    const harness = await RouterTestingHarness.create();
    for (const path of ['/client-info', '/client-info-current', '/pay-today', '/client-info']) {
      await harness.navigateByUrl(path);
      expect(harness.routeNativeElement?.querySelector('.client-list-row')?.textContent)
        .withContext(path).toContain('Marie');
    }
    expect(subscriptions).toHaveBeenCalledTimes(1);
    clients.next([{ uid: 'a', firstName: 'Mireille', debtLeft: '10' }]);
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Mireille');
    await harness.navigateByUrl('/');
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(clients.observed).toBeFalse();
    expect(harness.routeNativeElement?.querySelector('input[type=password]')).toBeTruthy();
  });

  it('skips the public shell on direct links and retains guards, IDs and gallery data', async () => {
    const loadPublic = spyOn(router.config[0] as { loadChildren: LoadChildrenCallback }, 'loadChildren').and.callThrough();
    const guard = spyOn(AuthGuard.prototype, 'canActivate').and.callThrough();
    for (const path of ['home', 'today', 'today-central', 'tracking-month-central']) {
      expect((await open('/' + path)).routeConfig?.path).toBe(path);
    }
    expect(guard).toHaveBeenCalledTimes(4);
    for (const path of ['client-info-current', 'pay-today', 'gestion-today', 'gestion-month',
      'investigation', 'whatsapp-admin', 'certificate', 'tutorial', 'reviews', 'questions']) {
      expect((await open('/' + path)).routeConfig?.path).withContext(path).toBe(path);
    }
    for (const path of ['payment', 'payment-savings', 'client-portal', 'employee-page']) {
      const target = await open('/' + path + '/17?owner=abc');
      expect(target.params['id']).withContext(path).toBe('17');
      expect(target.queryParams['owner']).toBe('abc');
    }
    expect((await open('/client-gallery/17')).data['ownerType']).toBe('client');
    expect((await open('/client-card-gallery/17')).data['ownerType']).toBe('card');
    expect((await open('/trophy-gallery')).data['ownerType']).toBe('trophy');
    expect(loadPublic).not.toHaveBeenCalled();
    expect((await open('/unknown-link')).component?.name).toBe('LandingPageComponent');
  });
});
