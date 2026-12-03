'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { requireCrmAccess } from './access'
import { stages } from './model'
import { crmId as id, crmDate as date, crmVersion, dealFields, dealValues, vendorFields, proposalFields } from './validation'

const stage = z.enum(['new','hearing','negotiation','recruiting','confirmed','completed','lost'])
const resultError = { ok: false, message: '保存できませんでした。入力内容と権限をご確認ください。' } as const
const resultOk = { ok: true, message: '保存しました。' } as const
const conflict = { ok: false, message: '他の操作で更新されたか、権限がありません。再読み込みして最新の内容をご確認ください。' } as const

export async function moveDeal(dealId: string, from: string, to: string, updatedAt: string) {
  const { supabase } = await requireCrmAccess()
  const input = z.object({dealId:id,from:stage,to:stage,updatedAt:z.string().datetime({offset:true})}).safeParse({dealId,from,to,updatedAt})
  if (!input.success || !stages.some(s=>s[0]===to)) return resultError
  if (from === to) return resultOk
  const { data, error } = await supabase.from('crm_opportunities').update({stage:to}).eq('id',dealId).eq('stage',from).eq('updated_at',updatedAt).select('id').maybeSingle()
  if (error || !data) return {ok:false,message:'他の操作で更新されたか、権限がありません。再読み込みしてください。'}
  revalidatePath('/admin/crm')
  return resultOk
}

export async function createAccount(form: FormData) {
  const { supabase } = await requireCrmAccess()
  const input = z.object({name:z.string().trim().min(1).max(160),category:z.string().max(100),contact_name:z.string().max(100),email:z.union([z.literal(''),z.string().email().max(254)]),phone:z.string().max(40)}).safeParse(Object.fromEntries(form))
  if (!input.success) return resultError
  const {error} = await supabase.from('crm_accounts').insert(input.data)
  if (error) return resultError
  revalidatePath('/admin/crm')
  return resultOk
}

export async function createDeal(form: FormData) {
  const {supabase} = await requireCrmAccess()
  const input = dealFields.extend({account_id:id}).safeParse(Object.fromEntries(form))
  if (!input.success) return resultError
  const {account_id,...fields} = input.data
  const {error} = await supabase.from('crm_opportunities').insert({account_id,...dealValues(fields)})
  if (error) return resultError
  revalidatePath('/admin/crm')
  return resultOk
}

export async function addActivity(dealId:string, form:FormData) {
  const {supabase,user} = await requireCrmAccess()
  const input = z.object({kind:z.enum(['phone','email','meeting','note']),body:z.string().trim().min(1).max(4000)}).safeParse(Object.fromEntries(form))
  if (!id.safeParse(dealId).success || !input.success) return resultError
  const {error} = await supabase.from('crm_activities').insert({...input.data,opportunity_id:dealId,actor_id:user.id})
  if (error) return resultError
  revalidatePath('/admin/crm')
  return resultOk
}

export async function updateDeal(dealId:string, updatedAt:string, form:FormData) {
  const {supabase} = await requireCrmAccess()
  const input = dealFields.safeParse(Object.fromEntries(form))
  if (!id.safeParse(dealId).success || !crmVersion.safeParse(updatedAt).success || !input.success) return resultError
  const {data,error} = await supabase.from('crm_opportunities').update(dealValues(input.data)).eq('id',dealId).eq('updated_at',updatedAt).select('id').maybeSingle()
  if (error || !data) return conflict
  revalidatePath('/admin/crm')
  return resultOk
}

export async function saveNextAction(dealId:string, updatedAt:string, form:FormData) {
  const {supabase} = await requireCrmAccess()
  const input = date.safeParse(form.get('next_action_date'))
  if (!id.safeParse(dealId).success || !crmVersion.safeParse(updatedAt).success || !input.success) return resultError
  const {data,error} = await supabase.from('crm_opportunities').update({next_action_date:input.data}).eq('id',dealId).eq('updated_at',updatedAt).select('id').maybeSingle()
  if (error || !data) return conflict
  revalidatePath('/admin/crm')
  return resultOk
}

export async function createLead(form: FormData) {
  const {supabase} = await requireCrmAccess()
  const input = z.object({
    organization:z.string().trim().min(1).max(160),
    contact_name:z.string().trim().max(100),
    email:z.union([z.literal(''),z.string().trim().email().max(254)]),
    phone:z.string().trim().max(40),
    event_name:z.string().trim().max(160),
    event_date:date,
    venue:z.string().trim().max(300),
    notes:z.string().trim().max(4000),
    source:z.enum(['phone','email','referral','manual']),
  }).safeParse(Object.fromEntries(form))
  if (!input.success) return resultError
  const {error}=await supabase.from('crm_leads').insert(input.data)
  if(error) return resultError
  revalidatePath('/admin/crm')
  return resultOk
}

export async function convertLead(leadId:string, form:FormData) {
  const {supabase}=await requireCrmAccess()
  const input=z.object({leadId:id,accountId:z.union([z.literal(''),id])}).safeParse({leadId,accountId:form.get('account_id')})
  if(!input.success) return resultError
  const {data,error}=await supabase.rpc('crm_convert_lead',{p_lead_id:input.data.leadId,p_account_id:input.data.accountId||null})
  if(error||typeof data!=='string') return resultError
  revalidatePath('/admin/crm')
  return {ok:true,message:'商談化しました。商談Kanbanに反映されます。'}
}

export async function createVendor(form:FormData) {
  const {supabase}=await requireCrmAccess()
  const input=vendorFields.safeParse(Object.fromEntries(form))
  if(!input.success)return resultError
  const {error}=await supabase.from('crm_vendors').insert(input.data)
  if(error)return resultError
  revalidatePath('/admin/crm');return resultOk
}
export async function updateVendor(vendorId:string,updatedAt:string,form:FormData) {
  const {supabase}=await requireCrmAccess()
  const input=vendorFields.safeParse(Object.fromEntries(form))
  if(!id.safeParse(vendorId).success||!crmVersion.safeParse(updatedAt).success||!input.success)return resultError
  const {data,error}=await supabase.from('crm_vendors').update(input.data).eq('id',vendorId).eq('updated_at',updatedAt).select('id').maybeSingle()
  if(error||!data)return conflict
  revalidatePath('/admin/crm');return resultOk
}
export async function createProposal(form:FormData) {
  const {supabase}=await requireCrmAccess()
  const input=proposalFields.extend({opportunity_id:id,vendor_id:id}).safeParse(Object.fromEntries(form))
  if(!input.success)return resultError
  const {error}=await supabase.from('crm_proposals').insert(input.data)
  if(error?.code==='23505')return {ok:false,message:'この商談にはすでに同じベンダーが登録されています。既存の提案を編集してください。'}
  if(error)return resultError
  revalidatePath('/admin/crm');return resultOk
}
export async function updateProposal(proposalId:string,updatedAt:string,form:FormData) {
  const {supabase}=await requireCrmAccess()
  const input=proposalFields.safeParse(Object.fromEntries(form))
  if(!id.safeParse(proposalId).success||!crmVersion.safeParse(updatedAt).success||!input.success)return resultError
  const {data,error}=await supabase.from('crm_proposals').update(input.data).eq('id',proposalId).eq('updated_at',updatedAt).select('id').maybeSingle()
  if(error||!data)return conflict
  revalidatePath('/admin/crm');return resultOk
}
