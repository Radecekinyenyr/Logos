'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { runtimeAction } from '@/app/(workspace)/approvals/actions';
import type { RunControl } from '@/application/runtime-controls';
export function RuntimeControl({runId,action,label}:{runId:string;action:RunControl;label:string}) {
  const router=useRouter(), busy=useRef(false);
  const [pending,setPending]=useState(false), [message,setMessage]=useState('');
  async function submit() {
    if(busy.current)return;
    busy.current=true;setPending(true);
    try {const result=await runtimeAction({runId,action});setMessage(result.message);if(result.ok)router.refresh();}
    catch{setMessage('Výsledek změny se nepodařilo ověřit. Obnov přehled.');}
    finally{busy.current=false;setPending(false);}
  }
  return <div><button onClick={submit} disabled={pending}>{pending?'Ukládání…':label}</button>{message&&<p role="status">{message}</p>}</div>;
}
