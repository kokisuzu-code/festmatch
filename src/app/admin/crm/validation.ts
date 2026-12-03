import { z } from 'zod'

export const crmId = z.string().uuid()
export const crmVersion = z.string().datetime({ offset: true })
export const crmDate = z.union([z.literal(''), z.string().date()]).transform(value => value || null)
const requiredNumber = z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number())

// Staff enter percentages; storage uses integer basis points.
export const dealFields = z.object({
  title: z.string().trim().min(1).max(160),
  event_date: crmDate,
  venue: z.string().trim().max(300),
  expected_units: requiredNumber.pipe(z.number().int().min(1).max(500)),
  booth_fee_yen: requiredNumber.pipe(z.number().int().min(0).max(10000000)),
  commission_percent: requiredNumber.pipe(z.number().min(0).max(100))
    .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8)
    .transform(value => Math.round(value * 100)),
  next_action_date: crmDate,
})

export function dealValues(input: z.output<typeof dealFields>) {
  const { commission_percent, ...rest } = input
  return { ...rest, commission_bps: commission_percent }
}

export const vendorFields = z.object({
  name:z.string().trim().min(1).max(160), category:z.string().trim().max(100),
  contact_name:z.string().trim().max(100), email:z.union([z.literal(''),z.string().trim().email().max(254)]),phone:z.string().trim().max(40),
})
export const proposalFields = z.object({
  amount_yen:z.union([z.literal('').transform(()=>null),requiredNumber.pipe(z.number().int().min(0).max(10000000))]),
  amount_note:z.string().trim().max(160), tax_basis:z.enum(['undecided','inclusive','exclusive']),
  status:z.enum(['candidate','proposed','accepted','declined','on_hold','withdrawn']),
  vendor_response:z.enum(['unconfirmed','available','unavailable','on_hold']),
  proposed_on:crmDate,response_due:crmDate,notes:z.string().trim().max(4000),
})
