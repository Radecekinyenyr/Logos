'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createTaskAction } from '@/app/(workspace)/tasks/actions';

export function TaskForm({ initialKey }: { initialKey: string }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [idempotencyKey, setKey] = useState(initialKey);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError('');
    setSuccess('');
    try {
      const result = await createTaskAction({ title, dueDate, idempotencyKey });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setTitle('');
      setDueDate('');
      setKey(crypto.randomUUID());
      setSuccess('Úkol byl vytvořen.');
      router.refresh();
    } catch {
      // Keep both values and key: the server may have committed before a timeout.
      setError('Výsledek uložení se nepodařilo ověřit. Zkus znovu odeslat stejné údaje; opakování nevytvoří duplicitní úkol.');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <form className="taskForm" onSubmit={submit} aria-busy={pending}>
    <label htmlFor="task-title">Název úkolu</label>
    <input id="task-title" name="title" required maxLength={200} value={title}
      onChange={event => setTitle(event.target.value)} disabled={pending} />
    <label htmlFor="task-due-date">Termín (nepovinný)</label>
    <input id="task-due-date" name="dueDate" type="date" min="0001-01-01" max="9999-12-31"
      value={dueDate} onChange={event => setDueDate(event.target.value)} disabled={pending} />
    <p className="muted">Soukromý místní úkol. Nic se neodesílá ani nezapisuje do externího kalendáře.</p>
    {error && <p role="alert">{error}</p>}
    <p role="status">{success}</p>
    <button type="submit" disabled={pending}>{pending ? 'Ukládání…' : 'Vytvořit úkol'}</button>
  </form>;
}
