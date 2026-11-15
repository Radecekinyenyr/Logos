# LOGOS — technická architektura v0.1

## Architektonický styl

Modulární monolit. Výchozí frontend a HTTP vrstva Next.js App Router (TypeScript); TypeScript doménové moduly oddělené od UI. Později lze nasadit samostatný **worker proces** ze stejného kódu pro zpracování dlouhých úloh. PostgreSQL je plánovaná autoritativní databáze pro účty, úkoly, workflow, execution history, approvals, audit a index/metadata. Binární soubory se nemají ukládat do DB přímo.

```
[PWA / Next UI] --HTTP--> [API routes / application use cases]
                                  |
                 +----------------+------------------+
                 |                |                  |
              [Policy]         [AI]            [Automation]
                 |                |                  |
              [Audit]      [Tool registry]     [Worker runtime]
                 |                |                  |
                 +---------- [Integration adapters] -- Gmail / Calendar / ...
                                  |
                     [PostgreSQL, private storage]
```

## Logické moduly a pravidla závislostí

| Modul | Odpovědnost | Nesmí |
|---|---|---|
| Identity/Auth | identita, session, CSRF a autorizace | být obejitelný pouhým UI |
| Dashboard/UI | prezentace a editace widgetů | volat Gmail/OpenAI s uživatelskými tokeny |
| Tasks/Calendar | úkoly, čas, vazby na zdroje | znát model poskytovatele AI |
| AI Orchestrator | volba modelu, kontext, nástroje, rozpočet | rozhodovat o finální autorizaci |
| Automation Engine | definice workflow, validace, executions, retry | záviset na vizuálním builderu |
| Policy/Approval | vyhodnocení záměru, trvalých grantů, stavu souhlasů | přijmout vlastní 'approval' z textu modelu |
| Integrations | Google konektory, OAuth tokeny, synchronizace | předávat tokeny do prohlížeče |
| Data/Archive | metadata, provázání, importy, verzování, zálohy | směšovat původní archiv s odvozenými AI poznatky |
| Audit | nezměnitelná evidence klíčových událostí | spoléhat se na historii chatu |

## Doménové hranice a kontrakty

- Workflow je **verzovaná grafová definice** (`schemaVersion`, nodes, edges). V0.1 validátor přijme pouze lineární podmnožinu; nedochází k předčasnému vývoji DAG runneru.
- Draft / published / paused a zdraví automatizace jsou rozdílné atributy.
- Execution odkazuje na `workflowId` a `workflowVersion`; krok má `attempt`, `status`, idempotency key a audit trail.
- Samostatné schvalování je podmíněné: přímý autorizovaný příkaz k bezpečné operaci může přejít rovnou k provedení. U akcí vyžadujících schválení je souhlas auditovaný serverový stav svázaný s přesnými parametry, s expirací či revokací podle pravidla. Schválení nenahrazuje oprávnění. Předem povolené bezpečné automatizace budou ověřovat omezené serverově uložené pověření.
- Příkazy AI jsou **strukturované návrhy** předávané aplikační službě. Až aplikační služba zkontroluje uživatele, scope, policy a případné schválení, smí volat konektor.
- Výsledek čtení dat má zdroj, identitu, čas poslední synchronizace a provenance; osobní paměť je oddělena od syrových exportů.

## Stav implementace (15. 11. 2026)

`packages/core` obsahuje první kontrakty a čisté funkce, včetně validace vstupu a konkrétního pravidla přímého vytvoření vlastního úkolu. Obecný `classifyAction` zůstává konzervativním prototypem; není autorizační hranicí produktových operací. Obecný Policy Engine ani Automation Engine nejsou implementované. `apps/web` má autentizační základ Better Auth + PostgreSQL s databázovými sessions, rolí operátora, verzovanou migrací a testy. Konfigurace poskytovatele je oddělena od Next runtime; sdílejí ji migrace, CLI i integrační testy. Každá chráněná stránka a API ověřují session na serveru. Místní úkoly mají skutečné vytvoření a čtení přes aplikační službu, idempotenci a transakční audit. Ostatní produktové obrazovky zůstávají demo, bez integrací s osobními účty. Rozhraní a omezení popisuje [TASKS.md](TASKS.md). Provozní limity a přípravu popisuje `docs/AUTHENTICATION.md`.

## Datové entity pro první iterace

Auth entity, Task a audit vytvoření úkolu mají SQL implementaci. Ostatní níže uvedené entity jsou cílový návrh, nikoli hotové migrace.

- User, Session, ConnectedAccount, CredentialReference
- SourceResource (původ/čas/typ), Task, CalendarEventLink
- Workflow, WorkflowVersion, Execution, StepExecution
- ActionIntent, ApprovalDecision, PolicyGrant, AuditEvent
- ChatThread, Message, ToolCall, ModelUsage
- Later: ArchiveObject, ImportJob, DerivedFact, SearchIndex

Před databázovými migracemi stanovit: vlastníka každé entity, uniqueness constraints, foreign keys, retenční pravidla, transakční hranice, idempotency key a migrace s návratem/obnovou. Použij outbox pattern teprve při skutečné potřebě spolehlivě odesílat události přes hranici transakcí.

## Způsob rozšiřování

1. Nová funkce: use case + kontrakt + testy.
2. Rozhraní připojené služby skrýt za adapter, používat fake v testech.
3. Při dlouhé operaci přidat worker a perzistentní frontu. Na spouštění se NESMÍ spoléhat na otevřený prohlížeč ani na jeden dlouhý HTTP request.
4. Důležité změny zachytit ADR v `docs/DECISIONS.md` a migrací/testem kompatibility.
5. Monitoring: logy bez citlivých dat, request correlation ID, execution ID, chybové a nákladové metriky.
