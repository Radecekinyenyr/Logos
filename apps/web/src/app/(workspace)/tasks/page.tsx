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
        return <li key={item.id} className="taskItem">
          <strong>{item.title}</strong>
          <p className="muted">{item.dueDate ? <>Termín: <time dateTime={item.dueDate}>{item.dueDate.split('-').reverse().join('. ')}</time></> : 'Bez termínu'}</p>
          {audit && <details><summary>Historie úkolu</summary>
            <p className="muted">Vytvořeno přímým příkazem uživatele · <time dateTime={audit.createdAt}>{audit.createdAt.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}</time></p>
          </details>}
        </li>;
      })}</ul>
      <p className="muted">Připojení externího kalendáře zatím není dostupné.</p>
    </Panel>
  </Screen>;
}
