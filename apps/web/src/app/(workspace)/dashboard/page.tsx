import { requireOperatorSession } from '@/lib/session';
import Link from 'next/link';
import { Panel, Screen } from '@/components/ui';
const metrics=[['2','Čeká na schválení'],['3','Dnešní události'],['1','Aktivní automatizace']];
export default async function Dashboard() {
  await requireOperatorSession();

  return <Screen title="Přehled" description="Důležité události na jednom místě. Vše níže je zatím pouze ukázka.">
  <div className="metricGrid">{metrics.map(([value,label])=><div className="metric" key={label}><div className="metricValue">{value}</div><div className="muted">{label}</div></div>)}</div>
  <div className="contentGrid">
    <Panel title="Vyžaduje pozornost" subtitle="UKÁZKA"><div className="listRow"><span>Schválit vytvoření události v kalendáři</span><Link href="/approvals">Otevřít</Link></div><div className="listRow"><span>Upozornění: nový důležitý e-mail</span><Link href="/assistant">Prozkoumat</Link></div></Panel>
    <Panel title="Nejbližší události" subtitle="UKÁZKA"><div className="listRow"><span>11:30 · Pracovní blok</span><span className="muted">zítra</span></div><div className="listRow"><span>15:00 · Termín úkolu</span><span className="muted">pátek</span></div></Panel>
    <Panel title="Aktivita automatizací" subtitle="UKÁZKA"><div className="listRow"><span>E-mail → návrh úkolu</span><span className="state">Úspěch</span></div><Link className="textLink" href="/automations">Přejít na automatizace</Link></Panel>
    <Panel title="Rychlý přístup"><div className="quickLinks"><Link href="/assistant">Otevřít AI chat</Link><Link href="/tasks">Úkoly a kalendář</Link><Link href="/files">Soubory</Link></div></Panel>
  </div>
</Screen>}
