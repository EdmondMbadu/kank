import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { ForgotPasswordComponent } from '../components/forgot-password/forgot-password.component';
import { CreateAccountComponent } from '../components/create-account/create-account.component';
import { VerifyEmailComponent } from '../components/verify-email/verify-email.component';
import { PriseContactComponent } from '../components/prise-contact/prise-contact.component';
import { AuthGuard } from '../services/auth.guard';

@NgModule({
  declarations: [
    ForgotPasswordComponent,
    CreateAccountComponent,
    PriseContactComponent,
    VerifyEmailComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    SharedModule,
    RouterModule.forChild([
      { path: 'forgot-password', component: ForgotPasswordComponent },
      { path: 'create-account', component: CreateAccountComponent },
      {
        path: 'prise-contact',
        component: PriseContactComponent,
        canActivate: [AuthGuard],
      },
      { path: 'verify-email', component: VerifyEmailComponent },
    ]),
  ],
})
export class AccountModule {}
