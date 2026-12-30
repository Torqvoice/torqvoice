/** An observation as a line of work: what was seen, the workshop's rate, the hours left to fill in. */
export function findingLaborLine(
  finding: { description: string; notes: string | null },
  rate: number
) {
  return {
    description: `${finding.description}${finding.notes ? ` - ${finding.notes}` : ''}`,
    hours: 0,
    rate,
    total: 0,
    pricingType: 'hourly' as const,
  }
}
