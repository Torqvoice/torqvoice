import { NO_STANDARD } from './norwayControlPoints'

/** Where Directive 2014/45/EU applies: the EU, Iceland, Liechtenstein and Norway. */
const DIRECTIVE_COUNTRIES = new Set(
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO'.split(
    ' '
  )
)

/**
 * Whether a checklist is a roadworthiness test under Directive 2014/45/EU, so
 * whether the screens may cite it. An ordinary workshop check is not one, and
 * neither is a copy of an EU checklist made for a country outside it.
 */
export function isEuChecklist(checklist: {
  standard?: string | null
  country?: string | null
  severityScale?: string | null
}): boolean {
  const { standard, country, severityScale } = checklist
  if (country && !DIRECTIVE_COUNTRIES.has(country)) return false
  if (standard?.startsWith('eu-') || standard === NO_STANDARD) return true
  // Written from scratch, for one of those countries and on the EU's scale.
  return !!country && severityScale === 'eu'
}
