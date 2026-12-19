import { PerformanceModeControlComponent } from '../components/performance-mode-control/performance-mode-control.component';
import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { DeferredPlotComponent } from '../shared/deferred-plot.component';
import { RotationScheduleComponent } from '../components/rotation-schedule/rotation-schedule.component';
import { SharedModule } from '../shared/shared.module';
import { CentralRoutingModule } from './central-routing.module';
import { HomeCentralComponent } from './home-central/home-central.component';
import { SummaryCardCentralComponent } from './summary-card-central/summary-card-central.component';
import { TeamRankingMonthComponent } from './team-ranking-month/team-ranking-month.component';
import { RankingDetailsComponent } from './team-ranking-month/ranking-details/ranking-details.component';
import { TodayCardCentralComponent } from './today-card-central/today-card-central.component';
import { TodayCentralComponent } from './today-central/today-central.component';
import { AuditProfitChartComponent } from './today-central/audit-profit-chart.component';
import { TrackingCardMonthCentralComponent } from './tracking-card-month-central/tracking-card-month-central.component';
import { TrackingCentralComponent } from './tracking-central/tracking-central.component';
import { TrackingMonthCentralComponent } from './tracking-month-central/tracking-month-central.component';

@NgModule({
  declarations: [
    HomeCentralComponent,
    TrackingCentralComponent,
    TodayCentralComponent,
    TrackingMonthCentralComponent,
    TodayCardCentralComponent,
    TrackingCardMonthCentralComponent,
    SummaryCardCentralComponent,
    TeamRankingMonthComponent,
    RotationScheduleComponent,
  ],
  imports: [
    AuditProfitChartComponent,
    PerformanceModeControlComponent,
    RankingDetailsComponent,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    DeferredPlotComponent,
    SharedModule,
    CentralRoutingModule,
  ],
})
export class CentralModule {}
