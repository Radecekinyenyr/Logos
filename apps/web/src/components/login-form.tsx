'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { authClient } from '@/lib/auth-client';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const result = await authClient.signIn.email({
        email: email.trim(),
        password,
        rememberMe: true,
      });
      if (result.error) {
        setError('Přihlášení se nezdařilo. Zkontroluj údaje a zkus to znovu.');
        return;
      }
      router.replace('/dashboard');
      router.refresh();
    } catch {
      setError('Přihlášení není dostupné. Zkus to později.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="email">E-mail
        <input id="email" type="email" autoComplete="username" required maxLength={254}
          value={email} onChange={event => setEmail(event.target.value)} placeholder="vas@email.cz" />
      </label>
      <label htmlFor="password">Heslo
        <input id="password" type="password" autoComplete="current-password" required maxLength={128}
          value={password} onChange={event => setPassword(event.target.value)} />
      </label>
      {error && <p className="loginError" role="alert">{error}</p>}
      <button disabled={pending} type="submit">{pending ? 'Ověřování…' : 'Přihlásit se'}</button>
    </form>
  );
}
