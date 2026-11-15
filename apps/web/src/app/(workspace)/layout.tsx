import { Navigation } from '@/components/navigation';
import { SessionSync } from '@/components/session-sync';
import { requireOperatorSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireOperatorSession();
  return <div className="appShell">
    <SessionSync />
    <Navigation />
    <div className="workspace">
      <header className="topbar">
        <span>OSOBNÍ PRACOVNÍ PROSTOR</span>
        <span className="demoIndicator">VÝVOJOVÁ VERZE · BEZ EXTERNÍCH INTEGRACÍ</span>
      </header>
      <main className="mainArea">{children}</main>
    </div>
  </div>;
}
