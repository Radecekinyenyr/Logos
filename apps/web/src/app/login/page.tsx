import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/login-form';
import { getOperatorSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const session = await getOperatorSession(await headers());
  if (session) redirect('/dashboard');
  return <main className="loginCanvas">
    <div className="loginPanel">
      <div className="brand large">◈ LOGOS</div>
      <p className="eyebrow">BEZPEČNÉ PŘIHLÁŠENÍ</p>
      <h1>Vítej zpět</h1>
      <p className="muted">Přihlas se do svého osobního pracovního prostoru.</p>
      <LoginForm />
    </div>
  </main>;
}
