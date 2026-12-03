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
