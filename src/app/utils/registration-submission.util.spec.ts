import { RegistrationSubmission } from './registration-submission.util';

describe('registration write checkpoints', () => {
  it('waits for each write and retries only the failed step and remaining writes', async () => {
    let finish!: () => void;
    const first = jasmine.createSpy().and.returnValue(new Promise<void>(resolve => finish = resolve));
    const second = jasmine.createSpy().and.rejectWith(new Error('offline'));
    const last = jasmine.createSpy().and.resolveTo();
    const submission = new RegistrationSubmission([
      { stage: 'save-client', save: first }, { stage: 'save-totals', save: second },
      { stage: 'assign-agent', save: last },
    ]);
    const work = submission.run();
    expect(second).not.toHaveBeenCalled();
    finish();
    await expectAsync(work).toBeRejectedWithError('offline');
    expect(submission.stage).toBe('save-totals');
    expect(last).not.toHaveBeenCalled();
    second.and.resolveTo();
    await submission.run();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    expect(last).toHaveBeenCalledTimes(1);
    await submission.run();
    expect(last).toHaveBeenCalledTimes(1);
  });
});
