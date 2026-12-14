import { Client } from '../models/client';

// The primary agent lives on the client. Employee lists can also contain
// secondary followers, and a pending transfer still belongs to its source.
export function canAssignUnassignedClient(
  client: Client | undefined,
  scope: 'current' | 'all'
): boolean {
  return !!client && client.transferStatus !== 'pending' &&
    !String(client.agent ?? '').trim() &&
    (scope === 'all' || isActivelyFollowedClient(client));
}

export function isActivelyFollowedClient(
  client: Client | null | undefined
): boolean {
  if (!client) return false;

  const status = String(client.vitalStatus || '').trim().toLowerCase();
  const hasActiveStatus = status === '' || status === 'vivant';
  const debtLeft = Number(client.debtLeft);

  return hasActiveStatus && Number.isFinite(debtLeft) && debtLeft > 0;
}
