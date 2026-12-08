import test from 'node:test'
import assert from 'node:assert/strict'
import { mayReadLineRecord } from '../src/lib/crm-line/access.ts'
test('A11 authenticated document/invitation boundaries deny foreign vendor, unlinked, expired and invalid dates',()=>{
 const b={profile_id:'vendor-1',vendor_id:'crm-1',ended_at:null},now=1000,expiry=new Date(2000).toISOString()
 assert(mayReadLineRecord(b,'vendor-1',expiry,'crm-1',now))
 assert(!mayReadLineRecord(b,'vendor-2',expiry,'crm-1',now))
 assert(!mayReadLineRecord(b,'vendor-1',expiry,'crm-2',now))
 assert(!mayReadLineRecord({...b,ended_at:'revoked'},'vendor-1',expiry,'crm-1',now))
 assert(!mayReadLineRecord(b,'vendor-1',expiry,'crm-1',3000))
 assert(!mayReadLineRecord(b,'vendor-1','invalid','crm-1',now))
})
