import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { AccountModule } from 'src/app/public/account.module';
import { PublicAuthService } from 'src/app/services/public-auth.service';

import { ForgotPasswordComponent } from './forgot-password.component';

describe('ForgotPasswordComponent', () => {
  let component: ForgotPasswordComponent;
  let fixture: ComponentFixture<ForgotPasswordComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RouterTestingModule, AccountModule],
      providers: [{
        provide: PublicAuthService,
        useValue: jasmine.createSpyObj('PublicAuthService', ['register', 'forgotPassword']),
      }],
    })
    .compileComponents();

    fixture = TestBed.createComponent(ForgotPasswordComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('uses the existing password reset service from the lazy account module', () => {
    component.email = 'test@example.test';
    component.restorePassword();
    expect(TestBed.inject(PublicAuthService).forgotPassword).toHaveBeenCalledOnceWith(component.email);
  });
});
