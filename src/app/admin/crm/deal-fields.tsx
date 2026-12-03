import type { Deal } from './model'

export default function DealFields({ deal }: { deal?: Deal }) {
  return <>
    <label>商談名<input name="title" required maxLength={160} defaultValue={deal?.title ?? ''}/></label>
    <label>開催日<input name="event_date" type="date" defaultValue={deal?.event_date ?? ''}/></label>
    <label>会場<input name="venue" maxLength={300} defaultValue={deal?.venue ?? ''}/></label>
    <label>希望台数<input name="expected_units" type="number" min={1} max={500} defaultValue={deal?.expected_units ?? 1} required/></label>
    <label>1台あたり出店料（円）<input name="booth_fee_yen" type="number" min={0} max={10000000} defaultValue={deal?.booth_fee_yen ?? 0} required/></label>
    <label>手数料率（%）<input name="commission_percent" type="number" min={0} max={100} step="0.01" defaultValue={(deal?.commission_bps ?? 2000) / 100} required/></label>
    <label>次回対応日<input name="next_action_date" type="date" defaultValue={deal?.next_action_date ?? ''}/></label>
  </>
}
