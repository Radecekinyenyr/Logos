import { requireOperatorSession } from '@/lib/session';
import Link from 'next/link';
import { Panel, Screen } from '@/components/ui';
export default async function Automations() {
  await requireOperatorSession();
  return <Screen title="Automatizace" description="Správa definic, běhů a zdravotního stavu workflow. Pouze ilustrační seznam."><Panel title="Aktivní" subtitle="UKÁZKA"><div className="listRow"><div><strong>E-mail → úkol</strong><p className="muted">Nová zpráva · analýza · návrh úkolu</p></div><span className="state">Bez chyb</span></div></Panel><div className="spaced"/><Panel title="Neaktivní / koncepty"><div className="listRow"><strong>Ranní přehled</strong><span className="muted">Koncept</span></div><Link className="textLink" href="/automations/new">Zobrazit náhled builderu</Link></Panel></Screen>}
