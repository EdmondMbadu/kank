import { fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, defer, finalize, of, switchMap } from 'rxjs';
import { shareAcrossNavigation } from './share-across-navigation';

describe('Shared live collections', () => {
  it('reuses one listener across a route change and releases it when unused', fakeAsync(() => {
    const connected = jasmine.createSpy('connected');
    const disconnected = jasmine.createSpy('disconnected');
    const source = new BehaviorSubject(1);
    const shared = defer(() => {
      connected();
      return source.pipe(finalize(disconnected));
    }).pipe(shareAcrossNavigation());
    const first = shared.subscribe();
    first.unsubscribe();
    const values: number[] = [];
    const second = shared.subscribe(value => values.push(value));
    tick();
    source.next(2);
    expect(values).toEqual([1, 2]);
    expect(connected).toHaveBeenCalledTimes(1);
    expect(disconnected).not.toHaveBeenCalled();
    second.unsubscribe();
    tick();
    expect(disconnected).toHaveBeenCalledTimes(1);
    source.next(3);
    shared.subscribe(value => values.push(value)).unsubscribe();
    tick();
    expect(values).toEqual([1, 2, 3]);
    expect(connected).toHaveBeenCalledTimes(2);
    expect(disconnected).toHaveBeenCalledTimes(2);
  }));

  it('propagates sign-out during a handoff and drops previous results', fakeAsync(() => {
    const account = new BehaviorSubject<string | null>('first');
    const shared = account.pipe(switchMap(user => of(user)), shareAcrossNavigation());
    shared.subscribe().unsubscribe();
    account.next(null);
    const values: (string | null)[] = [];
    const next = shared.subscribe(value => values.push(value));
    account.next('second');
    expect(values).toEqual([null, 'second']);
    next.unsubscribe();
    tick();
  }));
});
