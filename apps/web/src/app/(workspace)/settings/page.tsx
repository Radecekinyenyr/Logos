import { requireOperatorSession } from '@/lib/session';
import { Panel, Screen } from '@/components/ui';
export default async function Settings() {
  await requireOperatorSession();
  return <Screen title="Nastavení" description="Integrace, oprávnění, limity AI, bezpečnost a stav provozu."><Panel title="Stav prostředí"><div className="listRow"><span>AI API</span><span className="muted">Nepřipojeno</span></div><div className="listRow"><span>Autentizace</span><span className="muted">Aktivní</span></div><div className="listRow"><span>Databáze</span><span className="muted">Přihlášení, místní úkoly a jejich audit</span></div></Panel></Screen>}
