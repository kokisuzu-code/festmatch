import { redirect } from 'next/navigation'
import { getCurrentProfile } from '@/lib/auth'

export async function requireCrmAccess() {
  const session = await getCurrentProfile()
  if (!session.user) redirect('/login?next=/admin/crm')
  if (session.profile?.role !== 'admin') redirect('/dashboard')
  const { data, error } = await session.supabase.rpc('is_platform_admin')
  if (error || data !== true) redirect('/dashboard')
  return { ...session, user: session.user }
}
