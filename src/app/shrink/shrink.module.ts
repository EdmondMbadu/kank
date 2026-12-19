import { PerformanceModeControlComponent } from '../components/performance-mode-control/performance-mode-control.component';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';

import { ShrinkRoutingModule } from './shrink-routing.module';
import { ShrinkComponent } from './shrink.component';
import { NavbarComponent } from '../components/navbar/navbar.component';
import { FormsModule } from '@angular/forms';
import { DeferredPlotComponent } from '../shared/deferred-plot.component';
import { EmployeePageComponent } from './employee-page/employee-page.component';
import { EmployeePaymentDialogComponent } from './employee-payment-dialog/employee-payment-dialog.component';
import { SharedModule } from '../shared/shared.module';
import { TeamPageComponent } from '../components/team-page/team-page.component';

@NgModule({
  declarations: [ShrinkComponent, EmployeePageComponent],
  imports: [
    PerformanceModeControlComponent,
    CommonModule,
    EmployeePaymentDialogComponent,
    SharedModule,
    FormsModule,
    DeferredPlotComponent,
    ShrinkRoutingModule,
  ],
})
export class ShrinkModule {}
