import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getOperatorSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function TvPreview() {
  const session = await getOperatorSession(await headers());
  if (!session) redirect('/login');
  return <main className="tvScreen">
    <div className="tvTop"><span>◈ LOGOS / TV</span><span>DEMO · BEZ OSOBNÍCH ÚDAJŮ</span></div>
    <div className="tvHeadline">Váš informační prostor</div>
    <div className="tvGrid">
      <div><small>NADCHÁZEJÍCÍ UDÁLOSTI</small><strong>3</strong><p>Ilustrační přehled</p></div>
      <div><small>KE SCHVÁLENÍ</small><strong>2</strong><p>Bez citlivých detailů</p></div>
      <div><small>STAV SYSTÉMU</small><strong>DEMO</strong><p>Bez připojených služeb</p></div>
    </div>
    <p className="tvFoot"><Link href="/dashboard">Zpět do aplikace</Link> · Samostatné read-only oprávnění TV zatím není implementováno.</p>
  </main>;
}
