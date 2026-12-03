import test from 'node:test'
import assert from 'node:assert/strict'
import { dealFields, dealValues } from '../src/app/admin/crm/validation.ts'
import { estimate } from '../src/app/admin/crm/model.ts'

const valid = {
  title: ' 少年スポーツ大会 ', event_date: '2027-02-28', venue: ' 体育館 ',
  expected_units: '5', booth_fee_yen: '33000', commission_percent: '20', next_action_date: '',
}

test('CRM deal form stores percentages as exact basis points and optional dates as null', () => {
  const values = dealValues(dealFields.parse(valid))
  assert.equal(values.title, '少年スポーツ大会')
  assert.equal(values.venue, '体育館')
  assert.equal(values.commission_bps, 2000)
  assert.equal(values.next_action_date, null)
  assert.equal(estimate(values), 33000)
  for (const [input, expected] of [['0', 0], ['0.01', 1], ['12.34', 1234], ['100', 10000]]) {
    assert.equal(dealValues(dealFields.parse({ ...valid, commission_percent: input })).commission_bps, expected)
  }
})

test('CRM rejects missing numeric fields, invalid calendar dates, fractional yen and excessive rates', () => {
  for (const field of ['expected_units', 'booth_fee_yen', 'commission_percent']) {
    for (const value of ['', ' ', null, 'NaN', 'Infinity', '-1']) {
      assert.equal(dealFields.safeParse({ ...valid, [field]: value }).success, false, `${field}: ${value}`)
    }
  }
  for (const patch of [
    { title: ' ' }, { event_date: '2027-02-29' }, { next_action_date: '2027-04-31' },
    { expected_units: '501' }, { expected_units: '1.5' }, { booth_fee_yen: '33000.5' },
    { booth_fee_yen: '10000001' }, { commission_percent: '100.01' }, { commission_percent: '20.001' },
  ]) assert.equal(dealFields.safeParse({ ...valid, ...patch }).success, false, JSON.stringify(patch))
})

import { proposalFields, vendorFields } from '../src/app/admin/crm/validation.ts'
test('proposal amounts can be unknown, never silently zero; statuses and dates are validated',()=>{
 const valid={amount_yen:'',amount_note:'出店料 / 1日',tax_basis:'undecided',status:'candidate',vendor_response:'unconfirmed',proposed_on:'',response_due:'',notes:''}
 assert.equal(proposalFields.parse(valid).amount_yen,null)
 assert.equal(proposalFields.parse({...valid,amount_yen:'0'}).amount_yen,0)
 assert.equal(proposalFields.parse({...valid,amount_yen:'33000'}).amount_yen,33000)
 for(const patch of [{amount_yen:null},{amount_yen:' '},{amount_yen:'-1'},{amount_yen:'1.5'},{amount_yen:'10000001'},{status:'issued'},{tax_basis:'10%'},{proposed_on:'2026-02-30'},{vendor_response:'accepted'}])assert.equal(proposalFields.safeParse({...valid,...patch}).success,false)
 assert.equal(vendorFields.safeParse({name:' ',category:'',contact_name:'',email:'',phone:''}).success,false)
 const vendor=vendorFields.parse({name:'Kitchen',category:'',contact_name:'',email:'',phone:'',vendor_number:999,id:'spoof'})
 assert.equal('vendor_number' in vendor,false);assert.equal('id' in vendor,false)
})
