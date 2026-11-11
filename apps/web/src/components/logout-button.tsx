'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { authClient } from '@/lib/auth-client';

export function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    if (pending) return;
    setPending(true);
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error('sign-out failed');
      router.replace('/login');
      router.refresh();
    } catch {
      setPending(false);
      // Preserve the current page if session revocation could not be verified.
      window.alert('Odhlášení se nepodařilo. Zkus to znovu.');
    }
  }

  return <button className="sidebarLogout" type="button" onClick={signOut} disabled={pending}>
    {pending ? 'Odhlašování…' : 'Odhlásit se'}
  </button>;
}
