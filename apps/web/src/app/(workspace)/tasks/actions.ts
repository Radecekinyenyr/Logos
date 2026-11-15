'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { TaskError } from '@logos/core';
import { tasks } from '@/lib/tasks';

export type CreateTaskResult = { ok: true } | { ok: false; message: string };

export async function createTaskAction(input: unknown): Promise<CreateTaskResult> {
  try {
    await tasks.createTask(await headers(), input);
    revalidatePath('/tasks');
    return { ok: true };
  } catch (error) {
    if (error instanceof TaskError) {
      const messages = {
        forbidden: 'K vytvoření úkolu nemáš přístup. Přihlas se znovu.',
        invalid_input: 'Zkontroluj název (1–200 znaků) a platné datum termínu.',
        idempotency_conflict: 'Tento požadavek už vytvořil úkol s jinými údaji. Obnov stránku a zkontroluj seznam před vytvořením dalšího.',
        unavailable: 'Výsledek uložení se nepodařilo ověřit. Zkus znovu odeslat stejné údaje; opakování nevytvoří duplicitní úkol.',
      };
      return { ok: false, message: messages[error.code] };
    }
    console.error('[tasks] create_failed');
    return { ok: false, message: 'Výsledek uložení se nepodařilo ověřit. Zkus znovu odeslat stejné údaje; opakování nevytvoří duplicitní úkol.' };
  }
}
