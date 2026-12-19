import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from 'src/app/services/auth.service';
import { DataService } from 'src/app/services/data.service';
import { TimeService } from 'src/app/services/time.service';
import { ComputationService } from 'src/app/shrink/services/computation.service';
import { SharedModule } from 'src/app/shared/shared.module';
import { DeferredPlotComponent } from 'src/app/shared/deferred-plot.component';
import { InvestementsSummaryComponent } from './investements-summary.component';

describe('InvestementsSummaryComponent', () => {
  const clients = new BehaviorSubject([]);
  const days = { '2-1-2026': 10, '12-31-2025': 20, '1-5-2026': 30 };
  let fixture: ComponentFixture<InvestementsSummaryComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [InvestementsSummaryComponent],
      imports: [RouterTestingModule, SharedModule, DeferredPlotComponent],
      providers: [
        { provide: AuthService, useValue: {
          currentUser: { dailyReimbursement: days, dailyLending: days, performances: days },
          getAllClients: () => clients,
        } },
        { provide: TimeService, useValue: { todaysDateMonthDayYear: () => '2-1-2026' } },
        { provide: ComputationService, useValue: {
          convertToDollarsArray: (v: number[]) => v,
          convertToNumbers: (v: number[]) => v,
          convertCongoleseFrancToUsDollars: () => 0,
          filterOutElements: (items: string[]) => items.slice(0, 5),
          findColor: () => 'green',
        } },
        { provide: DataService, useValue: {
          findTotalDebtLeft: () => '0', findClientsWithDebts: () => [],
        } },
      ],
    });
    fixture = TestBed.createComponent(InvestementsSummaryComponent);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
    expect(clients.observed).toBeTrue();
    fixture.destroy();
    expect(clients.observed).toBeFalse();
  });

  it('parses every date once per series and preserves chronological value pairs', () => {
    const page = fixture.componentInstance;
    const dates = spyOn(page, 'toDate').and.callThrough();
    const expected = [['1-5-2026', '2-1-2026'], [30, 10]];
    expect(page.sortKeysAndValuesPayments(2)).toEqual(expected);
    expect(page.sortKeysAndValuesLending(2)).toEqual(expected);
    expect(page.sortKeysAndValuesPerformance(2)).toEqual(expected);
    expect(dates).toHaveBeenCalledTimes(9);
  });
});
