import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { ClientInfoSavingsComponent } from './client-info-savings.component';

describe('ClientInfoSavingsComponent', () => {
  const clients = new BehaviorSubject([
    { uid: 'a', firstName: 'Anna', debtLeft: '10', savings: '0' },
    { uid: 'b', firstName: 'Benoît', debtLeft: '0', savings: '50' },
    { uid: 'c', firstName: 'Carole', debtLeft: '90', savings: '0' },
  ]);
  let fixture: ComponentFixture<ClientInfoSavingsComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [ClientInfoSavingsComponent],
      imports: [ReactiveFormsModule, RouterTestingModule, SharedModule],
      providers: [
        { provide: AuthService, useValue: { currentUser: {}, getAllClients: () => clients } },
      ],
    });
    fixture = TestBed.createComponent(ClientInfoSavingsComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('li.client-list-row').length).toBe(1);
  });

  it('keeps the full-list index after filtering and releases listeners on exit', fakeAsync(() => {
    const page = fixture.componentInstance;
    page.searchControl.setValue('beno');
    tick(120);
    fixture.detectChanges();
    expect(page.filteredItems?.map(client => client.uid)).toEqual(['b']);
    expect(page.filteredItems?.[0].trackingId).toBe('1');
    expect(fixture.nativeElement.querySelectorAll('li.client-list-row').length).toBe(1);
    expect(clients.observed).toBeTrue();
    fixture.destroy();
    expect(clients.observed).toBeFalse();
    page.searchControl.setValue('Anna');
    tick(300);
    expect(page.filteredItems?.[0].uid).toBe('b');
  }));
});
