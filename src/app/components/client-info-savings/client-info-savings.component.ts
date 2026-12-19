import { trackClient } from 'src/app/utils/track-client';
import { OnDestroy, Component, OnInit } from '@angular/core';
import { FormControl } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, takeUntil, debounceTime, distinctUntilChanged, switchMap, of } from 'rxjs';
import { Client } from 'src/app/models/client';
import { AuthService } from 'src/app/services/auth.service';

@Component({
  selector: 'app-client-info-savings',
  templateUrl: './client-info-savings.component.html',
  styleUrls: ['./client-info-savings.component.css'],
})
export class ClientInfoSavingsComponent implements OnInit, OnDestroy {
  private readonly destroy$ = new Subject<void>();

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  clients?: Client[];
  currentClients?: Client[] = [];
  filteredItems?: Client[];
  readonly trackClient = trackClient;
  searchControl = new FormControl();
  constructor(private router: Router, public auth: AuthService) {
    this.retrieveClients();
  }
  debts: string[] = [];
  ngOnInit(): void {
    this.searchControl.valueChanges
      .pipe(
        debounceTime(120),
        distinctUntilChanged(),
        switchMap((value) => this.search(value)),
        takeUntil(this.destroy$)
      )
      .subscribe((results) => {
        this.filteredItems = results;
      });
  }

  retrieveClients(): void {
    this.auth.getAllClients().pipe(takeUntil(this.destroy$)).subscribe((data: any) => {
      this.clients = data;
      this.currentClients = [];
      this.findClientsWithoutDebtsButWithSavings();
      this.filteredItems = this.currentClients;
      this.addIdToFilterItems();
    });
  }

  addIdToFilterItems() {
    let total = 0;
    for (let i = 0; i < this.clients!.length; i++) {
      this.clients![i].trackingId = `${i}`;
      total += Number(this.clients![i].debtLeft);
    }
  }
  search(value: string) {
    if (value) {
      const lowerCaseValue = value.toLowerCase();
      return of(
        this.clients!.filter((client) => {
          try {
            return (
              client.firstName?.toLowerCase().includes(lowerCaseValue) ||
              client.lastName?.toLowerCase().includes(lowerCaseValue) ||
              client.middleName?.toLowerCase().includes(lowerCaseValue) ||
              client.phoneNumber?.toLowerCase().includes(lowerCaseValue) ||
              client.amountPaid?.toString().includes(lowerCaseValue) // Safely convert
            );
          } catch (err) {
            console.error(
              'Error with client:',
              client,
              'amountPaid:',
              client.amountPaid,
              err
            );
            return false;
          }
        })
      );
    } else {
      return of(this.clients);
    }
  }
  findClientsWithoutDebtsButWithSavings() {
    this.currentClients = [];
    this.clients?.forEach((client) => {
      if (
        Number(client.debtLeft) === 0 &&
        Number(client.savings) > 0 &&
        client.type !== 'register'
      ) {
        this.currentClients!.push(client);
      }
    });
  }
}
