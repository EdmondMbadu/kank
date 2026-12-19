import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { ClientInfoComponent } from './client-info.component';

describe('ClientInfoComponent', () => {
  const clients = new BehaviorSubject([
    { uid: 'a', firstName: 'Anna', debtLeft: '10', savings: '0' },
    { uid: 'b', firstName: 'Benoît', debtLeft: '0', savings: '50' },
    { uid: 'c', firstName: 'Carole', debtLeft: '90', savings: '0' },
  ]);
  let fixture: ComponentFixture<ClientInfoComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [ClientInfoComponent],
      imports: [ReactiveFormsModule, RouterTestingModule, SharedModule],
      providers: [
        { provide: DataService, useValue: {} },
        { provide: AuthService, useValue: { currentUser: {}, getAllClients: () => clients } },
      ],
    });
    fixture = TestBed.createComponent(ClientInfoComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('li.client-list-row').length).toBe(3);
  });

  it('keeps the full-list index after filtering and releases listeners on exit', fakeAsync(() => {
    const page = fixture.componentInstance;
    page.searchControl.setValue('carole');
    tick(120);
    fixture.detectChanges();
    expect(page.filteredItems?.map(client => client.uid)).toEqual(['c']);
    expect(page.filteredItems?.[0].trackingId).toBe('2');
    expect(fixture.nativeElement.querySelectorAll('li.client-list-row').length).toBe(1);
    expect(clients.observed).toBeTrue();
    fixture.destroy();
    expect(clients.observed).toBeFalse();
    page.searchControl.setValue('Anna');
    tick(300);
    expect(page.filteredItems?.[0].uid).toBe('c');
  }));

  it('reuses row elements on a large refresh and updates the link index after reordering', () => {
    const original = clients.value;
    const many = Array.from({ length: 500 }, (_, i) => ({
      uid: 'client-' + i, firstName: 'Test ' + i, debtLeft: '10', savings: '0',
    }));
    try {
      clients.next(many);
      fixture.detectChanges();
      const rows = () => fixture.nativeElement.querySelectorAll('li.client-list-row');
      expect(rows().length).toBe(500);
      const first = rows()[0];
      clients.next(many.map(client => ({ ...client })).reverse());
      fixture.detectChanges();
      expect(rows()[499]).toBe(first);
      expect(fixture.componentInstance.filteredItems?.[499].trackingId).toBe('499');
    } finally {
      clients.next(original);
    }
  });
});
