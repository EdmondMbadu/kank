import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { DeferredPlotComponent } from '../shared/deferred-plot.component';
import { GestionDayComponent } from '../gestion/gestion-day/gestion-day.component';
import { GestionMonthComponent } from '../gestion/gestion-month/gestion-month.component';
import { GestionReserveComponent } from '../gestion/gestion-reserve/gestion-reserve.component';
import { GestionExpenseComponent } from '../gestion/gestion-expense/gestion-expense.component';
import { GestionServedComponent } from '../gestion/gestion-served/gestion-served.component';
import { GestionBankComponent } from '../gestion/gestion-bank/gestion-bank.component';
import { GestionLossComponent } from '../gestion/gestion-loss/gestion-loss.component';
import { GestionInvestmentComponent } from '../gestion/gestion-investment/gestion-investment.component';
import { GestionMoneyInHandsActivityComponent } from '../gestion/gestion-money-in-hands-activity/gestion-money-in-hands-activity.component';
import { GestionOtherExpensesComponent } from '../gestion/gestion-other-expenses/gestion-other-expenses.component';
import { GestionFraudeComponent } from '../gestion/gestion-fraude/gestion-fraude.component';

const routes: Routes = [
  { path: 'gestion-today', component: GestionDayComponent },
  { path: 'gestion-reserve', component: GestionReserveComponent },
  { path: 'gestion-served', component: GestionServedComponent },
  { path: 'gestion-expenses', component: GestionExpenseComponent },
  { path: 'gestion-bank', component: GestionBankComponent },
  { path: 'gestion-loss', component: GestionLossComponent },
  { path: 'gestion-investment', component: GestionInvestmentComponent },
  {
    path: 'gestion-money-in-hands-activity',
    component: GestionMoneyInHandsActivityComponent,
  },
  { path: 'gestion-fraudes', component: GestionFraudeComponent },
  { path: 'gestion-month', component: GestionMonthComponent },
  { path: 'gestion-other-expenses', component: GestionOtherExpensesComponent },
];

@NgModule({
  declarations: [
    GestionDayComponent,
    GestionMonthComponent,
    GestionReserveComponent,
    GestionExpenseComponent,
    GestionServedComponent,
    GestionBankComponent,
    GestionLossComponent,
    GestionInvestmentComponent,
    GestionMoneyInHandsActivityComponent,
    GestionOtherExpensesComponent,
    GestionFraudeComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    DeferredPlotComponent,
    RouterModule.forChild(routes),
  ],
})
export class GestionModule {}
