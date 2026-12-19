import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { DeferredPlotComponent } from 'src/app/shared/deferred-plot.component';
import { ClientPortalSavingsComponent } from './client-portal-savings.component';

describe('ClientPortalSavingsComponent', () => {
  let fixture: ComponentFixture<ClientPortalSavingsComponent>;
  const employees = new BehaviorSubject([{ uid: 'agent' }]);
  const clients = new BehaviorSubject([
    { uid: 'first' },
    { uid: 'second', agent: 'agent', paymentPeriodRange: '4', amountToPay: '100', creditScore: '70' },
  ]);

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [ClientPortalSavingsComponent],
      imports: [RouterTestingModule, SharedModule, DeferredPlotComponent],
      providers: [
        { provide: AuthService, useValue: {
          currentUser: {}, getAllClients: () => clients, getAllEmployees: () => employees,
        } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '1' }) } } },
        { provide: AngularFireStorage, useValue: {} },
        { provide: DataService, useValue: {} },
        { provide: TimeService, useValue: {
          nextPaymentDate: () => '', translateDayInFrench: () => 'Lundi',
          getDateInFiveWeeks: () => '', formatDateString: () => '',
        } },
        { provide: ComputationService, useValue: { getGradientColor: () => 'green' } },
      ],
    });
    fixture = TestBed.createComponent(ClientPortalSavingsComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('keeps the selected client and stops both listeners on exit', () => {
    const page = fixture.componentInstance;
    expect(page.client.uid).toBe('second');
    expect(page.agent?.uid).toBe('agent');
    expect(page.minPay).toBe('25');
    expect(clients.observed).toBeTrue();
    expect(employees.observed).toBeTrue();
    fixture.destroy();
    expect(clients.observed).toBeFalse();
    expect(employees.observed).toBeFalse();
  });
});
