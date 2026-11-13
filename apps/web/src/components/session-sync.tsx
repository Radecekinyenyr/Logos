'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';

/** Deliver session renewal cookies over HTTP and observe cross-tab sign-out. */
export function SessionSync() {
  const router = useRouter();
  const { data, isPending, error } = authClient.useSession();
  useEffect(() => {
    if (!isPending && !error && !data) {
      router.replace('/login');
      router.refresh();
    }
  }, [data, isPending, error, router]);
  return null;
}
