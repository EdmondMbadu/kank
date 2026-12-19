import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { PayTodayComponent } from './pay-today.component';

describe('PayTodayComponent', () => {
  let fixture: ComponentFixture<PayTodayComponent>;
  const clients = new BehaviorSubject([
    { uid: 'a', agent: 'agent', debtLeft: '0', paymentDay: 'Tuesday' },
    { uid: 'b', agent: 'agent', debtLeft: '200', paymentDay: 'Monday' },
  ]);
  const employees = new BehaviorSubject([{ uid: 'agent', firstName: 'Pierre' }]);

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [PayTodayComponent],
      imports: [FormsModule, ReactiveFormsModule, RouterTestingModule, SharedModule],
      providers: [
        { provide: AuthService, useValue: {
          currentUser: {}, getAllClients: () => clients, getAllEmployees: () => employees,
        } },
        { provide: DataService, useValue: {
          findClientsWithDebts: (list: typeof clients.value) => list.filter(c => +c.debtLeft > 0),
        } },
        { provide: TimeService, useValue: { todaysDateMonthDayYear: () => '12-1-2026' } },
        { provide: ComputationService, useValue: {} },
      ],
    });
    fixture = TestBed.createComponent(PayTodayComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('keeps one employee subscription through live client updates and releases both on exit', () => {
    const page = fixture.componentInstance;
    for (let i = 0; i < 10; i++) clients.next(clients.value.map(client => ({ ...client })));
    expect(employees.observers.length).toBe(1);
    expect(clients.observers.length).toBe(1);
    employees.next([{ uid: 'agent', firstName: 'Jeanne' }]);
    expect(page.filteredItems?.length).toBe(1);
    expect(page.filteredItems?.[0].trackingId).toBe('1');
    expect(page.filteredItems?.[0].employee?.firstName).toBe('Jeanne');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.client-list-row').textContent).toContain('Jeanne');
    fixture.destroy();
    expect(clients.observed).toBeFalse();
    expect(employees.observed).toBeFalse();
  });
});
