import { requireOperatorSession } from '@/lib/session';
import { Panel, Placeholder, Screen } from '@/components/ui';
export default async function Files() {
  await requireOperatorSession();
  return <Screen title="Soubory" description="Jedno rozhraní pro osobní cloud a připojené zdroje, s jasným původem dat."><Panel title="Zdroje dat"><div className="listRow"><span>Osobní cloud</span><span className="muted">Zatím nepřipojeno</span></div><div className="listRow"><span>Google Drive</span><span className="muted">Zatím nepřipojeno</span></div><Placeholder>Zde se v další fázi objeví soubory a vyhledávání.</Placeholder></Panel></Screen>}
