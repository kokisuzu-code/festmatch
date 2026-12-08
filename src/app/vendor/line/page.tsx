import { getCurrentProfile } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { connectLine,unlinkOwnLine } from './actions'
export const dynamic='force-dynamic'
export const metadata={title:'LINE連携 | FestMatch',robots:{index:false,follow:false}}
export default async function Page({searchParams}:{searchParams:Promise<{ticket?:string}>}){
 const session=await getCurrentProfile();if(!session.user||session.profile?.role!=='vendor')redirect('/login')
 const {ticket}=await searchParams
 return <main style={{maxWidth:600,margin:'40px auto',padding:24}}><h1>LINEとFestMatchを連携</h1><p>ログイン中のベンダーアカウントとLINEを紐づけ、出店の打診とご回答を管理します。参加希望だけでは出店は確定しません。</p>{ticket?<form action={connectLine}><input type="hidden" name="ticket" value={ticket}/><p>このアカウントとの連携を確認して、LINEの本人確認へ進んでください。</p><button>確認してLINE連携へ進む</button></form>:<p>FestMatchのLINE公式アカウントへ「連携」と送信し、届いたリンクからお進みください。</p>}<hr/><p>連携はいつでも解除できます。過去の業務記録は保持されます。</p><form action={unlinkOwnLine}><button>自分のLINE連携を解除</button></form><p><Link href="/vendor/settings">ベンダー設定へ戻る</Link></p></main>
}
