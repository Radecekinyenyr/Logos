'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { approvalAction } from '@/app/(workspace)/approvals/actions';

export function ApprovalControl({ kind, input, label }: {
  kind: 'grant' | 'revoke' | 'decide'; input: Record<string, string>; label: string;
}) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  async function submit() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const response = await approvalAction(kind, input);
      setResult(response);
      if (response.ok) router.refresh();
    } catch { setResult({ ok: false, message: 'Výsledek uložení se nepodařilo ověřit. Zopakuj stejnou operaci.' }); }
    finally { busy.current = false; setPending(false); }
  }
  return <div><button type="button" onClick={submit} disabled={pending}>{pending ? 'Ukládání…' : label}</button>
    {result && <p role={result.ok ? 'status' : 'alert'}>{result.message}</p>}</div>;
}
