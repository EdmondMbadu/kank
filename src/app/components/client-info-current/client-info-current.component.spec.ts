import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { ClientInfoCurrentComponent } from './client-info-current.component';

describe('ClientInfoCurrentComponent', () => {
  const clients = new BehaviorSubject([
    { uid: 'a', firstName: 'Anna', debtLeft: '10', savings: '0' },
    { uid: 'b', firstName: 'Benoît', debtLeft: '0', savings: '50' },
    { uid: 'c', firstName: 'Carole', debtLeft: '90', savings: '0' },
  ]);
  let fixture: ComponentFixture<ClientInfoCurrentComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [ClientInfoCurrentComponent],
      imports: [ReactiveFormsModule, RouterTestingModule, SharedModule],
      providers: [
        { provide: AuthService, useValue: { currentUser: {}, getAllClients: () => clients } },
        { provide: DataService, useValue: {
          findClientsWithDebts: (list: typeof clients.value) => list.filter(c => +c.debtLeft > 0),
        } },
      ],
    });
    fixture = TestBed.createComponent(ClientInfoCurrentComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('li.client-list-row').length).toBe(2);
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
});
