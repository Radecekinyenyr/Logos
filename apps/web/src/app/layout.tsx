import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'LOGOS — vývojový náhled', description: 'Vývojové demo rozhraní LOGOS. Bez autentizace a bez skutečných dat.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="cs"><body>{children}</body></html>;
}
