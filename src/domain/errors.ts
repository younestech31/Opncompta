export type AccountCode = 'SDC' | 'OPN';

export class DomainComplianceError extends Error {
  constructor(
    public readonly ruleCode: string,
    public readonly accountCode: AccountCode | null,
    public readonly dossierId: number | null,
    public readonly details: Record<string, unknown>,
    message: string
  ) {
    super(message);
    this.name = 'DomainComplianceError';
  }
}
