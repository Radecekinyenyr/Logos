import { Navigation } from '@/components/navigation';
export default function WorkspaceLayout({children}: Readonly<{children: React.ReactNode}>) {
  return <div className="appShell"><Navigation/><div className="workspace"><header className="topbar"><span>OSOBNÍ PRACOVNÍ PROSTOR</span><span className="demoIndicator">UKÁZKOVÁ DATA · NENÍ ZABEZPEČENO</span></header><main className="mainArea">{children}</main></div></div>;
}
