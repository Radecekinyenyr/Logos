import { requireOperatorSession } from '@/lib/session';
import { Panel, Placeholder, Screen } from '@/components/ui';
export default async function Approvals() {
  await requireOperatorSession();
  return <Screen title="Ke schválení" description="Citlivé akce vyžadují zdůvodnění, dopady, rizika a přesný rozsah souhlasu."><Panel title="Fronta schválení"><Placeholder>Žádné skutečné požadavky. Schvalovací rozhraní zatím není připojeno k Policy Engine.</Placeholder></Panel></Screen>}
