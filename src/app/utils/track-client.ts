import type { Client } from '../models/client';

// DOM identity only. Links must still use the position in the full client list.
export function trackClient(index: number, client: Client): string | number {
  return client.uid || client.trackingId || index;
}
