import Link from 'next/link';
import { LogoutButton } from '@/components/logout-button';

const links = [
  { label: 'Přehled', href: '/dashboard', icon: '◫' },
  { label: 'AI asistent', href: '/assistant', icon: '◌' },
  { label: 'Automatizace', href: '/automations', icon: '◇' },
  { label: 'Soubory', href: '/files', icon: '▤' },
  { label: 'Úkoly a kalendář', href: '/tasks', icon: '▦' },
  { label: 'Ke schválení', href: '/approvals', icon: '☐' },
  { label: 'Nastavení', href: '/settings', icon: '⚙' },
];

export function Navigation() {
  return <aside className="sidebar" aria-label="Hlavní navigace">
    <Link href="/dashboard" className="brand"><span className="brandMark">◈</span><span>LOGOS</span><span className="brandVersion">v0.1</span></Link>
    <nav className="sideLinks">
      {links.map(link => <Link className="navItem" key={link.href} href={link.href}><span aria-hidden="true" className="navIcon">{link.icon}</span>{link.label}</Link>)}
    </nav>
    <div className="sidebarFoot"><Link href="/tv">Režim pro TV</Link><LogoutButton /></div>
  </aside>;
}
