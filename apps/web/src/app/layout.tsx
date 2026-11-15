import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'LOGOS — vývojová verze', description: 'Osobní pracovní prostor s přihlášením a místními úkoly. Bez externích integrací.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="cs"><body>{children}</body></html>;
}
