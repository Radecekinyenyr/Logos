import { requireOperatorSession } from '@/lib/session';
import Link from 'next/link';
import { Panel, Screen } from '@/components/ui';
const steps=['Spouštěč: nová zpráva Gmail','Krok: extrakce termínu AI','Krok: návrh úkolu'];
export default async function Builder() {
  await requireOperatorSession();
  return <Screen title="Builder automatizací" description="První editor bude jednoduchý seznam kroků; definice se ukládá jako verzovaný graf."><Panel title="Ukázkové lineární workflow" subtitle="BEZ UKLÁDÁNÍ"><div className="steps">{steps.map((step,i)=><div className="step" key={step}><span className="stepIndex">{i+1}</span><span>{step}</span></div>)}</div><p className="muted">Toto je pouze vizuální náhled. Není připojen k engine ani databázi.</p><Link href="/automations" className="textLink">Zpět do automatizací</Link></Panel></Screen>}
