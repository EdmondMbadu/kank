import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { AccountModule } from 'src/app/public/account.module';
import { PublicAuthService } from 'src/app/services/public-auth.service';

import { CreateAccountComponent } from './create-account.component';

describe('CreateAccountComponent', () => {
  let component: CreateAccountComponent;
  let fixture: ComponentFixture<CreateAccountComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RouterTestingModule, AccountModule],
      providers: [{
        provide: PublicAuthService,
        useValue: jasmine.createSpyObj('PublicAuthService', ['register', 'forgotPassword']),
      }],
    })
    .compileComponents();

    fixture = TestBed.createComponent(CreateAccountComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('passes registration details to the existing service from the lazy account module', () => {
    Object.assign(component, {
      firstName: 'Test', lastName: 'User', email: 'test@example.test',
      password: 'example', rePassword: 'example',
    });
    component.createAccount();
    expect(TestBed.inject(PublicAuthService).register).toHaveBeenCalledOnceWith(
      'Test', 'User', 'test@example.test', 'example'
    );
  });
});
