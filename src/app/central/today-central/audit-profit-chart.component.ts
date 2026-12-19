import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Input,
  OnChanges,
  SimpleChanges,
} from '@angular/core';
import { User } from '../../models/user';
import { aggregateMonthlyEntrySortie, MonthlyBalance } from '../monthly-entry-sortie';

interface ProfitMonth {
  key: number;
  label: string;
  shortLabel: string;
  year: number;
  balance: number;
  delta: number;
}

@Component({
  selector: 'app-audit-profit-chart',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './audit-profit-chart.component.html',
  styleUrls: ['./audit-profit-chart.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuditProfitChartComponent implements OnChanges {
  @Input({ required: true }) users!: User[];
  @Input({ required: true }) throughDay!: number;
  @Input({ required: true }) thresholdUsd!: number;
  @Input({ required: true }) rateFranc!: number;
  @Input() pendingUntil = '';

  readonly ranges = [
    { label: '3M', months: 3 },
    { label: '6M', months: 6 },
    { label: '9M', months: 9 },
    { label: '1A', months: 12 },
    { label: 'Max', months: 0 },
  ];
  range = 12;
  private balances: MonthlyBalance[] = [];
  private months: ProfitMonth[] = [];
  private readonly monthName = new Intl.DateTimeFormat('fr', { month: 'long' });
  bars: ProfitMonth[] = [];
  current?: ProfitMonth;
  selected?: ProfitMonth;
  upper = 0;
  lower = 0;
  scale = 1;
  zero = 0;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['users'] || changes['throughDay']) {
      this.balances = aggregateMonthlyEntrySortie(this.users, this.throughDay);
    }
    this.months = this.balances.map(month => this.profitMonth(month));
    const monthKey = Math.floor(this.throughDay / 100);
    this.current = this.months.find(month => month.key === monthKey);
    this.setRange(this.range);
  }

  private profitMonth({ monthKey, balanceFc }: MonthlyBalance): ProfitMonth {
    const year = Math.floor(monthKey / 100);
    const name = this.monthName.format(new Date(year, monthKey % 100 - 1));
    // Match the admin converter's rounding once per month, including negative balances.
    const balance = Math.ceil(balanceFc * this.rateFranc);
    return {
      key: monthKey,
      label: `${name} ${year}`,
      shortLabel: name.slice(0, name.startsWith('ju') || name === 'août' ? 4 : 3),
      year,
      balance,
      delta: balance - this.thresholdUsd,
    };
  }

  setRange(months: number): void {
    this.range = months;
    this.bars = months ? this.months.slice(-months) : this.months;
    this.selected = this.current;
    const values = this.bars.map(month => month.delta);
    this.upper = Math.max(0, ...values);
    this.lower = Math.min(0, ...values);
    if (this.upper === this.lower) {
      this.upper = 1;
      this.lower = -1;
    }
    this.scale = 100 / (this.upper - this.lower);
    this.zero = this.upper * this.scale;
  }
}
