export class IncompleteReportFx extends Error {
  constructor(readonly missingRatePairs: string[]) {
    super('Ordinary report conversion is incomplete');
  }
}
