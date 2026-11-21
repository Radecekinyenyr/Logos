import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { requireOperatorSession } from '@/lib/session';
import { tasks } from '@/lib/tasks';
import { TaskForm } from '@/components/task-form';
import { Panel, Placeholder, Screen } from '@/components/ui';
export default async function Tasks() {
  await requireOperatorSession();
  const requestHeaders = await headers();
  const [items, events] = await Promise.all([tasks.listTasks(requestHeaders), tasks.listTaskAudit(requestHeaders)]);
  const auditByTask = new Map(events.map(event => [event.taskId, event]));
  return <Screen title="Úkoly a kalendář" description="Samostatná evidence povinností a vazeb na původní zdroje.">
    <Panel title="Nový místní úkol"><TaskForm initialKey={randomUUID()} /></Panel>
    <Panel title="Moje úkoly" subtitle="POSLEDNÍCH 100">
      {items.length === 0 && <Placeholder>Zatím nemáš žádné úkoly.</Placeholder>}
      <ul className="taskList">{items.map(item => {
        const audit = auditByTask.get(item.id);
        return <li id={`task-${item.id}`} key={item.id} className="taskItem">
          <strong>{item.title}</strong>
          <p className="muted">{item.dueDate ? <>Termín: <time dateTime={item.dueDate}>{item.dueDate.split('-').reverse().join('. ')}</time></> : 'Bez termínu'}</p>
          {audit && <details><summary>Historie úkolu</summary>
            <p className="muted">{audit.authorizationBasis === 'direct_user_command' ? 'Vytvořeno přímým příkazem uživatele' : 'Vytvořeno aplikací na základě pověření a schváleného návrhu'} · <time dateTime={audit.createdAt}>{audit.createdAt.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}</time></p>
            {audit.authorizationBasis === 'delegated_grant' && <p className="muted">Zdroj: {audit.source.ref} · verze {audit.source.version} · Pověření: {audit.grantId} · Žádost: {audit.actionRequestId} · Výsledek: {audit.executionId}</p>}
          </details>}
        </li>;
      })}</ul>
      <p className="muted">Připojení externího kalendáře zatím není dostupné.</p>
    </Panel>
  </Screen>;
}
