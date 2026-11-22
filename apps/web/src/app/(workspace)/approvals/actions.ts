'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { ApprovalError } from '@logos/core';
import { runtimeControls } from '@/lib/runtime-controls';
import { approvals } from '@/lib/approvals';

export async function approvalAction(kind: 'grant' | 'revoke' | 'decide', input: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    if (!['grant', 'revoke', 'decide'].includes(kind)) throw new ApprovalError('invalid_input');
    await approvals[kind](await headers(), input);
    revalidatePath('/approvals');
    return { ok: true, message: 'Změna byla uložena. Schválení umožní připojenému běhu pokračovat k vytvoření úkolu.' };
  } catch (error) {
    if (error instanceof ApprovalError) {
      const messages = {
        forbidden: 'K této operaci nemáš přístup. Přihlas se znovu.',
        invalid_input: 'Požadavek není platný. Obnov přehled.',
        conflict: 'Návrh nebo rozhodnutí se změnilo. Obnov přehled.',
        authority_expired: 'Pověření, souhlas nebo právo ke zdroji již neplatí. Obnov přehled.',
        already_executed: 'Souhlas již nelze odvolat, úkol byl vytvořen. Obnov přehled.',
        unavailable: 'Výsledek uložení se nepodařilo ověřit. Zopakuj stejnou operaci.',
      };
      return { ok: false, message: messages[error.code] };
    }
    console.error('[approvals] action_failed');
    return { ok: false, message: 'Výsledek uložení se nepodařilo ověřit. Zopakuj stejnou operaci.' };
  }
}

export async function runtimeAction(input: unknown): Promise<{ok:boolean;message:string}> {
  try {
    const result=await runtimeControls.control(await headers(),input);
    revalidatePath('/approvals');
    return {ok:true,message:result==='already_completed'?'Běh již dokončil úkol. Zrušení nevrací potvrzený účinek.':'Stav běhu byl uložen.'};
  } catch (error) {
    return {ok:false,message:error instanceof ApprovalError && error.code==='forbidden'
      ?'K této operaci nemáš přístup. Přihlas se znovu.':'Výsledek změny se nepodařilo ověřit. Obnov přehled.'};
  }
}
