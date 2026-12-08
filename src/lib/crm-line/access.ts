export function mayReadLineRecord(binding:{profile_id:string;ended_at:string|null;vendor_id?:string}|null,profileId:string,expiresAt:string,vendorId?:string,now=Date.now()){
 return !!binding&&!binding.ended_at&&binding.profile_id===profileId&&(!vendorId||binding.vendor_id===vendorId)&&Number.isFinite(Date.parse(expiresAt))&&Date.parse(expiresAt)>now
}
