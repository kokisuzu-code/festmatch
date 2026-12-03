import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceFromRecord, invoiceFilename, issuerSchema, sampleIssuer, jpegInvoicePdf } from '../src/app/admin/crm/invoice-document.ts'
const invoice={id:'invoice-1',invoice_no:'I-001',billing_party:'日本語の取引先',service_code:'brokerage',net_yen:39600,tax_yen:3960,total_yen:43560,status:'issued',payment_method:'bank',issued_at:'2026-12-02T16:00:00Z',due_date:'2026-12-20'}
test('PDF uses the existing invoice amounts and Japan issue date without mutating its record',()=>{
 const original=structuredClone(invoice)
 const d=invoiceFromRecord(invoice,sampleIssuer,'仲介手数料')
 assert.equal(d.issued,'2026-12-03');assert.equal(d.total,43560);assert.equal(d.net,39600);assert.equal(d.tax,3960);assert.equal(d.draft,false);assert.equal(d.sample,false)
 assert.deepEqual(invoice,original)
})
test('draft and sample exports remain visibly distinguishable',()=>{
 const d=invoiceFromRecord({...invoice,status:'draft',issued_at:null},sampleIssuer,'出店料',true,new Date('2026-12-03T15:30:00Z'))
 assert.equal(d.draft,true);assert.equal(d.sample,true);assert.equal(d.issued,'2026-12-04')
 assert.equal(invoiceFilename('I/001',true,true),'SAMPLE_請求書_I_001.pdf')
 assert.equal(invoiceFilename('I:001',false,true),'DRAFT_請求書_I_001.pdf')
})
test('PDF blocks cancelled/Stripe invoices, missing issue dates and inconsistent amounts',()=>{
 for(const patch of [{status:'void'},{status:'unknown'},{payment_method:'stripe'},{issued_at:null},{issued_at:'invalid'},{total_yen:43561},{net_yen:null},{tax_yen:-1},{net_yen:39600.5},{due_date:'2026-02-30'}]) {
  assert.throws(()=>invoiceFromRecord({...invoice,...patch},sampleIssuer,'出店料'),JSON.stringify(patch))
 }
 assert.throws(()=>invoiceFromRecord(invoice,sampleIssuer,''))
})
test('issuer requires an actual settings entry; optional registration cannot be malformed',()=>{
 assert.equal(issuerSchema.safeParse({...sampleIssuer,name:''}).success,false)
 assert.equal(issuerSchema.safeParse({...sampleIssuer,registration:'T123'}).success,false)
 assert.equal(issuerSchema.safeParse({...sampleIssuer,account:'123456'}).success,false)
 assert.equal(issuerSchema.safeParse(sampleIssuer).success,true)
})
test('PDF wrapper rejects non-JPEG image data',()=>{
 assert.throws(()=>jpegInvoicePdf(new Uint8Array([1,2,3,4])))
})
