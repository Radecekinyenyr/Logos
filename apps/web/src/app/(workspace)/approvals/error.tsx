'use client';
export default function ApprovalErrorPage({ reset }: { reset: () => void }) {
  return <div role="alert"><p>Přehled schvalování se nepodařilo načíst.</p><button onClick={reset}>Zkusit znovu</button></div>;
}
