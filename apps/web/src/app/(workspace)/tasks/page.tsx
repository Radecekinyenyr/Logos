import { requireOperatorSession } from '@/lib/session';
import { Panel, Placeholder, Screen } from '@/components/ui';
export default async function Tasks() {
  await requireOperatorSession();
  return <Screen title="Úkoly a kalendář" description="Samostatná evidence povinností a vazeb na původní zdroje."><Panel title="Úkoly"><Placeholder>Po implementaci databáze zde budou skutečné úkoly, termíny a zdrojové odkazy.</Placeholder></Panel></Screen>}
