import { resolveCurrencyCode, resolveCurrencyFormat } from '@/lib/currencies'
import { Document, Page, Text, View, Image } from '@react-pdf/renderer'
import {
  formatDateForPdf,
  DEFAULT_DATE_FORMAT,
  formatCurrency as formatCurrencyPdf,
} from '@/lib/format'
import { createStyles, gray, getFontBold } from '../invoice-pdf/styles'
import type { WorkshopInfo, InvoiceSettingsProps } from '../invoice-pdf/types'
import { typeKeyLine } from '@/features/vehicles/Lib/typeKey'
import { isCancelled } from '@/features/work-order-statuses/Lib/stages'
import { documentNumbers, jobStatusName, serviceTypeName } from '@/lib/document-numbers'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'

interface ServiceHistoryRecord {
  id: string
  title: string
  type: string
  status: string
  /** The workshop's own status, when the job carries one. */
  customStatus?: { name: string } | null
  serviceDate: Date
  mileage: number | null
  techName: string | null
  invoiceNumber: string | null
  cost: number
  totalAmount: number
  partItems: {
    name: string
    quantity: number
    unit: string | null
    unitPrice: number
    total: number
  }[]
  laborItems: { description: string; hours: number; rate: number; total: number }[]
}

interface ServiceHistoryPDFProps {
  vehicle: {
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    /** Null unless the workshop records the German type key. */
    hsn?: string | null
    tsn?: string | null
    mileage: number
    customer: {
      name: string
      email: string | null
      phone: string | null
      company: string | null
    } | null
  }
  records: ServiceHistoryRecord[]
  workshop?: WorkshopInfo
  invoiceSettings?: InvoiceSettingsProps
  logoDataUri?: string
  template?: {
    primaryColor?: string
    fontFamily?: string
    showLogo?: boolean
    showCompanyName?: boolean
    logoSize?: number
  }
  torqvoiceLogoDataUri?: string
  labels?: Record<string, string>
  /** The document's language, for a date format that spells the month. */
  locale?: string
}

export function ServiceHistoryPDF({
  vehicle,
  records,
  workshop,
  invoiceSettings,
  logoDataUri,
  template,
  torqvoiceLogoDataUri,
  labels = {},
  locale,
}: ServiceHistoryPDFProps) {
  const primaryColor = template?.primaryColor || '#d97706'
  const fontFamily = template?.fontFamily || 'Helvetica'
  const showLogo = template?.showLogo !== false
  const showCompanyName = template?.showCompanyName !== false
  const styles = createStyles(primaryColor, fontFamily)
  const fontBold = getFontBold(fontFamily)
  const cc = resolveCurrencyCode(invoiceSettings?.currencyCode)
  const cf: 'symbol' | 'code' = resolveCurrencyFormat(invoiceSettings?.currencyFormat)
  const df = invoiceSettings?.dateFormat || DEFAULT_DATE_FORMAT
  const tz = invoiceSettings?.timezone || undefined
  const nums = documentNumbers(locale)
  const unitLabel = invoiceSettings?.unitSystem === 'metric' ? labels.km || 'km' : labels.mi || 'mi'

  const vehicleName = `${vehicleNameOf(vehicle)}`
  const shopDisplayName = workshop?.name || 'Torqvoice'

  // A cancelled job was never charged, nor its parts used: it stays in the list
  // below, marked as cancelled, and out of the sums, as on the vehicle's page.
  const charged = records.filter((r) => !isCancelled(r.status))
  const grandTotal = charged.reduce((sum, r) => {
    const display = r.totalAmount > 0 ? r.totalAmount : r.cost
    return sum + display
  }, 0)

  const totalParts = charged.reduce((sum, r) => sum + r.partItems.length, 0)
  const totalLabor = charged.reduce((sum, r) => sum + r.laborItems.length, 0)

  const logoScale = (template?.logoSize || 100) / 100

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            {showLogo && logoDataUri && (
              <Image
                src={logoDataUri}
                style={{
                  maxWidth: 40 * logoScale,
                  maxHeight: 40 * logoScale,
                  marginBottom: 6,
                  borderRadius: 4,
                  objectFit: 'contain',
                  objectPosition: 'left',
                }}
              />
            )}
            {showCompanyName && <Text style={styles.brandName}>{shopDisplayName}</Text>}
            {workshop?.address && <Text style={styles.brandSub}>{workshop.address}</Text>}
            {workshop?.phone && (
              <Text style={styles.brandContact}>
                {labels.tel
                  ? labels.tel.replace('{phone}', workshop.phone)
                  : `Tel: ${workshop.phone}`}
              </Text>
            )}
            {workshop?.email && <Text style={styles.brandContact}>{workshop.email}</Text>}
            {torqvoiceLogoDataUri && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 4 }}>
                <Image src={torqvoiceLogoDataUri} style={{ width: 16, height: 16 }} />
                <Text style={{ fontSize: 9, fontFamily: fontBold, color: gray }}>Torqvoice</Text>
              </View>
            )}
          </View>
          <View>
            <Text style={styles.invoiceTitle}>
              {labels.serviceHistoryTitle || 'SERVICE HISTORY'}
            </Text>
            <Text style={styles.invoiceNumber}>{formatDateForPdf(new Date(), df, tz, locale)}</Text>
          </View>
        </View>

        {/* Vehicle & Customer Info */}
        <View style={styles.infoRow}>
          <View style={{ flex: 1 }}>
            <View style={styles.infoBox}>
              <Text style={styles.infoLabel}>{labels.vehicle || 'Vehicle'}</Text>
              <Text style={styles.infoTextBold}>{vehicleName}</Text>
              {vehicle.vin && (
                <Text style={styles.infoTextSmall}>
                  {labels.vin ? labels.vin.replace('{vin}', vehicle.vin) : `VIN: ${vehicle.vin}`}
                </Text>
              )}
              {vehicle.licensePlate && (
                <Text style={styles.infoTextSmall}>
                  {labels.plate
                    ? labels.plate.replace('{plate}', vehicle.licensePlate)
                    : `Plate: ${vehicle.licensePlate}`}
                </Text>
              )}
              {typeKeyLine(vehicle, labels.typeKey) && (
                <Text style={styles.infoTextSmall}>{typeKeyLine(vehicle, labels.typeKey)}</Text>
              )}
              <Text style={styles.infoTextSmall}>
                {labels.mileage
                  ? labels.mileage.replace(
                      '{mileage}',
                      `${nums.distance(vehicle.mileage)} ${unitLabel}`
                    )
                  : `Mileage: ${nums.distance(vehicle.mileage)} ${unitLabel}`}
              </Text>
            </View>
          </View>
          {vehicle.customer && (
            <View style={{ flex: 1 }}>
              <View style={styles.infoBox}>
                <Text style={styles.infoLabel}>{labels.billTo || 'Customer'}</Text>
                <Text style={styles.infoTextBold}>{vehicle.customer.name}</Text>
                {vehicle.customer.company && (
                  <Text style={styles.infoTextSmall}>{vehicle.customer.company}</Text>
                )}
                {vehicle.customer.email && (
                  <Text style={styles.infoTextSmall}>{vehicle.customer.email}</Text>
                )}
                {vehicle.customer.phone && (
                  <Text style={styles.infoTextSmall}>{vehicle.customer.phone}</Text>
                )}
              </View>
            </View>
          )}
        </View>

        {/* Summary Stats */}
        <View style={{ flexDirection: 'row', gap: 12, marginBottom: 16 }}>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: '#f3f4f6',
              borderRadius: 4,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 16, fontFamily: fontBold, color: primaryColor }}>
              {records.length}
            </Text>
            <Text style={{ fontSize: 8, color: gray }}>
              {labels.totalServices || 'Total Services'}
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: '#f3f4f6',
              borderRadius: 4,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 16, fontFamily: fontBold, color: primaryColor }}>
              {totalParts}
            </Text>
            <Text style={{ fontSize: 8, color: gray }}>
              {labels.totalPartsUsed || 'Parts Used'}
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: '#f3f4f6',
              borderRadius: 4,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 16, fontFamily: fontBold, color: primaryColor }}>
              {totalLabor}
            </Text>
            <Text style={{ fontSize: 8, color: gray }}>
              {labels.totalLaborItems || 'Labor Items'}
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              padding: 8,
              backgroundColor: '#f3f4f6',
              borderRadius: 4,
              alignItems: 'center',
            }}
          >
            <Text style={{ fontSize: 16, fontFamily: fontBold, color: primaryColor }}>
              {formatCurrencyPdf(grandTotal, cc, cf)}
            </Text>
            <Text style={{ fontSize: 8, color: gray }}>{labels.grandTotal || 'Grand Total'}</Text>
          </View>
        </View>

        {/* Service Records Table */}
        <Text style={styles.sectionTitle}>{labels.serviceRecords || 'Service Records'}</Text>
        <View style={styles.table}>
          {/* Table Header */}
          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderCell, { width: '16%' }]}>{labels.date || 'Date'}</Text>
            <Text style={[styles.tableHeaderCell, { width: '21%' }]}>
              {labels.serviceTitle || 'Service'}
            </Text>
            <Text style={[styles.tableHeaderCell, { width: '18%' }]}>{labels.type || 'Type'}</Text>
            <Text style={[styles.tableHeaderCell, { width: '15%' }]}>
              {labels.status || 'Status'}
            </Text>
            <Text style={[styles.tableHeaderCell, { width: '13%', textAlign: 'right' }]}>
              {labels.mileageCol || 'Mileage'}
            </Text>
            <Text style={[styles.tableHeaderCell, { width: '17%', textAlign: 'right' }]}>
              {labels.total || 'Total'}
            </Text>
          </View>

          {/* Table Rows */}
          {records.map((record) => {
            const displayTotal = record.totalAmount > 0 ? record.totalAmount : record.cost
            return (
              <View key={record.id} style={styles.tableRow} wrap={false}>
                <Text style={[styles.tableCell, { width: '16%' }]}>
                  {formatDateForPdf(record.serviceDate, df, tz, locale)}
                </Text>
                <View style={{ width: '21%', paddingRight: 4 }}>
                  <Text style={styles.tableCellBold}>{record.title}</Text>
                  {record.invoiceNumber && (
                    <Text style={{ fontSize: 7, color: gray }}>{record.invoiceNumber}</Text>
                  )}
                </View>
                <Text style={[styles.tableCell, { width: '18%', paddingRight: 4 }]}>
                  {serviceTypeName(record.type, labels)}
                </Text>
                <Text style={[styles.tableCell, { width: '15%', paddingRight: 4 }]}>
                  {jobStatusName(record.status, record.customStatus?.name, labels)}
                </Text>
                <Text style={[styles.tableCell, { width: '13%', textAlign: 'right' }]}>
                  {record.mileage ? nums.distance(record.mileage) : '-'}
                </Text>
                <Text style={[styles.tableCellBold, { width: '17%', textAlign: 'right' }]}>
                  {formatCurrencyPdf(displayTotal, cc, cf)}
                </Text>
              </View>
            )
          })}
        </View>

        {/* Grand Total */}
        <View style={styles.totalsBox}>
          <View style={styles.totalDivider} />
          <View style={styles.grandTotalRow}>
            <Text style={styles.grandTotalLabel}>{labels.grandTotal || 'Grand Total'}</Text>
            <Text style={styles.grandTotalValue}>{formatCurrencyPdf(grandTotal, cc, cf)}</Text>
          </View>
        </View>

        {/* Footer */}
        {torqvoiceLogoDataUri ? (
          <View
            style={{
              ...styles.footer,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            }}
          >
            <Text style={{ fontSize: 8, color: gray }}>
              {shopDisplayName} · {labels.serviceHistoryTitle || 'Service History'}
            </Text>
            <Text style={{ fontSize: 7, color: gray }}> · {labels.poweredBy || 'Powered by'}</Text>
            <Image src={torqvoiceLogoDataUri} style={{ width: 14, height: 14 }} />
            <Text style={{ fontSize: 7, color: gray, fontFamily: fontBold }}>Torqvoice</Text>
          </View>
        ) : (
          <Text style={styles.footer}>
            {shopDisplayName} · {labels.serviceHistoryTitle || 'Service History'} · {vehicleName}
          </Text>
        )}
      </Page>
    </Document>
  )
}
