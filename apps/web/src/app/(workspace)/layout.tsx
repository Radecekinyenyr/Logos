import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Navigation } from '@/components/navigation';
import { getOperatorSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function WorkspaceLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await getOperatorSession(await headers());
  if (!session) redirect('/login');
  return <div className="appShell">
    <Navigation />
    <div className="workspace">
      <header className="topbar">
        <span>OSOBNÍ PRACOVNÍ PROSTOR</span>
        <span className="demoIndicator">PŘIHLÁŠENO · OBSAH JE STÁLE DEMO</span>
      </header>
      <main className="mainArea">{children}</main>
    </div>
  </div>;
}
