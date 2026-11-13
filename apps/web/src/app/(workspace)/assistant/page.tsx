import { requireOperatorSession } from '@/lib/session';
import { Panel, Placeholder, Screen } from '@/components/ui';
export default async function Assistant() {
  await requireOperatorSession();
  return <Screen title="AI asistent" description="Zde později vznikne textový chat s řízeným přístupem k datům a nástrojům."><Panel title="Konverzace" subtitle="NEAKTIVNÍ NÁHLED"><div className="conversation"><p className="bubble">Dokážeš prohlédnout můj kalendář a navrhnout úkoly?</p><p className="bubble bubbleAssistant">Až budou připojené účty a schválená oprávnění, Logos zobrazí informace se zdroji a navrhne akce.</p></div><Placeholder>Textový vstup a připojení k modelu budou součástí MVP. Nyní nejsou aktivní.</Placeholder></Panel></Screen>}
