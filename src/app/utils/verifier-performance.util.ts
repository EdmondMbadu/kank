/** Combine assignment amounts before dividing; a small site must not outweigh a large one. */
export function summarizeVerifierPerformance(
  assignments: ReadonlyArray<{ paidFc: number; expectedFc: number }>
): { paidFc: number; expectedFc: number; percent: number | null } {
  let paidFc = 0;
  let expectedFc = 0;
  for (const assignment of assignments) {
    if (!Number.isFinite(assignment.paidFc) || assignment.paidFc < 0 ||
        !Number.isFinite(assignment.expectedFc) || assignment.expectedFc < 0) continue;
    paidFc += assignment.paidFc;
    expectedFc += assignment.expectedFc;
  }
  return {
    paidFc,
    expectedFc,
    percent: expectedFc > 0 ? Math.round((paidFc / expectedFc) * 10000) / 100 : null,
  };
}
