import { hasFastConnection } from './fast-connection';

describe('Sign-in preloading', () => {
  const fast = { effectiveType: '4g', downlink: 8, rtt: 50 };
  it('only warms signed-in pages on a known fast connection', () => {
    expect(hasFastConnection({ onLine: true, connection: fast })).toBeTrue();
    expect(hasFastConnection({ onLine: true })).toBeFalse();
    expect(hasFastConnection({ onLine: false, connection: fast })).toBeFalse();
    for (const connection of [
      {}, { ...fast, saveData: true }, { ...fast, downlink: 1 },
      { ...fast, rtt: 450 }, { ...fast, effectiveType: '3g' },
      { ...fast, effectiveType: '2g' }, { ...fast, effectiveType: 'slow-2g' },
    ]) {
      expect(hasFastConnection({ onLine: true, connection })).toBeFalse();
    }
  });
});
