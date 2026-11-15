'use client';

export default function TasksError({ reset }: { reset: () => void }) {
  return <section role="alert"><h1>Úkoly se nepodařilo načíst</h1>
    <p>Zkus načtení znovu. Pokud přístup vypršel, přihlas se znovu.</p>
    <button onClick={reset}>Zkusit znovu</button>
  </section>;
}
