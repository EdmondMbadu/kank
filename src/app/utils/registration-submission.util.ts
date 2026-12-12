/** Resume a failed registration at its first unfinished write, in this form.
 * Steps capture their original payload so retries cannot add savings twice.
 * No automatic retries or extra requests are made on the successful path.
 */
export class RegistrationSubmission {
  completedSteps = 0;

  constructor(private readonly steps: ReadonlyArray<{
    stage: 'archive-cycle' | 'save-client' | 'save-totals' | 'assign-agent' | 'save-performance';
    save: () => Promise<unknown>;
  }>) {}

  get stage() { return this.steps[this.completedSteps]?.stage || 'save-client'; }

  async run(): Promise<void> {
    while (this.completedSteps < this.steps.length) {
      await this.steps[this.completedSteps].save();
      this.completedSteps++;
    }
  }
}

export function registrationFailureMessage(error: unknown, partial: boolean): string {
  if (partial) {
    return 'Une partie de l’enregistrement a été sauvegardée. Réessayez avec ce formulaire pour terminer sans répéter les étapes déjà enregistrées. Vos informations sont conservées.';
  }
  const code = String((error as { code?: string })?.code || '');
  return code.includes('permission-denied') || code.includes('unauthenticated')
    ? 'L’enregistrement a été refusé. Vérifiez votre accès avec le responsable. Vos informations sont conservées.'
    : 'L’enregistrement a échoué. Vérifiez votre connexion et réessayez. Vos informations sont conservées.';
}
