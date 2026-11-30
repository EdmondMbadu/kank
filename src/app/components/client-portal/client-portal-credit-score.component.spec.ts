import { CommonModule } from '@angular/common';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { ActivatedRoute } from '@angular/router';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { BehaviorSubject } from 'rxjs';
import { ClientPortalComponent } from './client-portal.component';
import { Client } from 'src/app/models/client';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';

describe('Client portal live score rendering', () => {
  it('updates both scores and arrows without extra reads, writes, subscriptions or cumulative deductions', async () => {
    const client: Client = { uid: 'client', creditScore: '70', debtLeft: '1000',
      amountToPay: '200000', amountPaid: '199000', paymentPeriodRange: '4',
      debtCycleStartDate: '10-1-2026', dateJoined: '10-1-2026', paymentDay: 'Thursday' };
    const clients = new BehaviorSubject([client]);
    const employees = new BehaviorSubject([]);
    const auth = { currentUser: { uid: 'site', email: '', firstName: '' }, isAdmin: false,
      isAdmninistrator: false, getAllClients: jasmine.createSpy('clients').and.returnValue(clients),
      getAllEmployees: jasmine.createSpy('employees').and.returnValue(employees) };
    const data = jasmine.createSpyObj('DataService', ['getClientCycles', 'setClientField', 'setClientFields']);
    await TestBed.configureTestingModule({
      declarations: [ClientPortalComponent], imports: [CommonModule, FormsModule, RouterTestingModule],
      schemas: [NO_ERRORS_SCHEMA], providers: [
        { provide: AuthService, useValue: auth }, { provide: DataService, useValue: data }, TimeService,
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '0' }, queryParamMap: { get: () => null } } } },
        { provide: AngularFireStorage, useValue: {} },
        { provide: ComputationService, useValue: { computeAge: () => 30, getGradientColor: () => '#16a34a' } },
      ],
    }).compileComponents();
    jasmine.clock().install();
    try {
      jasmine.clock().mockDate(new Date(2026, 10, 12, 12));
      const fixture = TestBed.createComponent(ClientPortalComponent);
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;
      const profile = () => element.querySelector('[data-testid="profile-credit-score"]')!;
      const ring = () => element.querySelector('[data-testid="ring-credit-score"]')!;
      expect(profile().textContent?.trim()).toBe('66');
      expect(ring().textContent?.trim()).toBe('66%');
      for (const score of [profile(), ring()]) {
        expect(score.querySelector('[aria-label="Score en baisse pour retard de paiement"]')?.classList.contains('text-red-600')).toBeTrue();
      }
      expect(fixture.componentInstance.avgPerf).toBe(66);
      expect(fixture.componentInstance.creditScore).toBe(70);
      expect(client.creditScore).toBe('70');

      jasmine.clock().mockDate(new Date(2026, 10, 19, 12));
      window.dispatchEvent(new Event('focus'));
      fixture.detectChanges();
      expect(profile().textContent?.trim()).toBe('64');
      expect(ring().textContent?.trim()).toBe('64%');
      window.dispatchEvent(new Event('focus'));
      expect(fixture.componentInstance.displayedCreditScore).toBe(64);

      clients.next([{ ...client, debtLeft: '0', creditScore: '64' }]);
      fixture.detectChanges();
      expect(profile().textContent?.trim()).toBe('64');
      expect(ring().textContent?.trim()).toBe('64%');
      expect(profile().querySelector('svg')).toBeNull();
      expect(ring().querySelector('svg')).toBeNull();
      expect(auth.getAllClients).toHaveBeenCalledTimes(1);
      expect(auth.getAllEmployees).toHaveBeenCalledTimes(1);
      expect(clients.observers.length).toBe(1);
      expect(data.getClientCycles).not.toHaveBeenCalled();
      expect(data.setClientField).not.toHaveBeenCalled();
      expect(data.setClientFields).not.toHaveBeenCalled();
      fixture.destroy();
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
