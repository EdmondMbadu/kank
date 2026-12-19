import { MonoTypeOperatorFunction, ReplaySubject, share, timer } from 'rxjs';

// Angular destroys the outgoing page before constructing the next one. Keep
// one live listener through that synchronous handoff, then release its replay
// buffer if the new page doesn't need it. Auth changes still switch immediately.
export function shareAcrossNavigation<T>(): MonoTypeOperatorFunction<T> {
  return share({
    connector: () => new ReplaySubject<T>(1),
    resetOnRefCountZero: () => timer(0),
  });
}
