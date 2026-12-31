'use client'

import { type ComponentProps, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AddFromSearch } from '@/components/add-from-search'
import { useBookingAccess } from '@/components/booking-launcher'
import { CustomerForm } from '@/features/customers/Components/CustomerForm'
import { newCustomerFromSearch } from '@/features/customers/Lib/newCustomerFromSearch'
import { CustomerCombobox } from './CustomerCombobox'

/**
 * The customer picker with a way out for somebody who is not on file yet: the
 * full customer form, started from what was typed in the search. The new
 * customer is picked as soon as they are saved.
 *
 * Without it a quote for a first-time caller stopped at "No customers found",
 * and the way on was to leave for the Customers page and start over.
 */
export function CustomerComboboxWithAdd({
  initialCustomer,
  onChange,
  ...props
}: Omit<ComponentProps<typeof CustomerCombobox>, 'footer'>) {
  const t = useTranslations('calendar.appointment')
  const { canAddCustomer } = useBookingAccess()
  // `null` is closed; the string is what the search was for.
  const [adding, setAdding] = useState<string | null>(null)
  // The picker names its choice from what it was given, and the page only has
  // the new customer's id.
  const [created, setCreated] = useState<{
    id: string
    name: string
    company: string | null
    laborRate?: number | null
  } | null>(null)

  return (
    <>
      <CustomerCombobox
        {...props}
        initialCustomer={created && created.id === props.value ? created : initialCustomer}
        onChange={onChange}
        footer={
          canAddCustomer
            ? (close, search) => (
                <AddFromSearch
                  label={
                    search.trim()
                      ? t('newCustomerNamed', { name: search.trim() })
                      : t('newCustomer')
                  }
                  onClick={() => {
                    close()
                    setAdding(search)
                  }}
                />
              )
            : undefined
        }
      />
      {/* Drawn outside the page's own form, but in React its events still
          climb to it: saving the customer must not submit the quote. */}
      <div
        className="contents"
        onSubmit={(e) => e.stopPropagation()}
        onInput={(e) => e.stopPropagation()}
      >
        <CustomerForm
          open={adding !== null}
          onOpenChange={(next) => {
            if (!next) setAdding(null)
          }}
          defaults={adding ? newCustomerFromSearch(adding) : undefined}
          onCreated={(customer) => {
            setCreated(customer)
            onChange(customer.id, customer)
          }}
        />
      </div>
    </>
  )
}
