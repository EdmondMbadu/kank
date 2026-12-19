interface BrowserNetwork {
  onLine: boolean;
  connection?: {
    effectiveType?: string;
    saveData?: boolean;
    downlink?: number;
    rtt?: number;
  };
}

// Speculative downloads are opt-in. A missing signal is common on mobile browsers.
export function hasFastConnection(
  browser: BrowserNetwork | undefined =
    typeof navigator !== 'undefined' ? navigator : undefined
): boolean {
  const connection = browser?.connection;
  return !!browser?.onLine && !!connection && !connection.saveData &&
    connection.effectiveType === '4g' &&
    (connection.downlink ?? 0) >= 3 &&
    (connection.rtt ?? Infinity) <= 200;
}
