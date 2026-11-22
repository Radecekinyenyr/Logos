# LOGOS — technická architektura

**Aktualizováno:** 22. 11. 2026. Cílové hranice a doporučené řešení; implementovaný stav je označen samostatně. [LOGOS.md](../LOGOS.md) určuje produktové požadavky, [INTELLIGENCE.md](INTELLIGENCE.md) rozvádí agentní koncepci a [DECISIONS.md](DECISIONS.md) stav rozhodnutí.

## Architektonický styl

Modulární monolit. Výchozí frontend a HTTP vrstva Next.js App Router (TypeScript); TypeScript doménové moduly oddělené od UI. Pro první autonomní řez se doporučuje samostatný **worker proces** ze stejného projektu s perzistentní frontou. PR 1D implementuje tuto hranici se syntetickým adaptérem podle [RUNTIME.md](RUNTIME.md); nejde o nasazenou službu. PostgreSQL je již použita pro auth a místní úkoly; cílově je autoritativní databáze pro účty, úkoly, workflow, execution history, approvals, audit a index/metadata. Binární soubory se nemají ukládat do DB přímo.

Logos je cílově univerzální rozšiřitelná inteligentní platforma. Společné mechanismy běhů, fronty, pokusů, obnovy a auditu nemají bez doloženého důvodu záviset na školním scénáři, konkrétním konektoru ani modelu. Specifické operace a jejich autorizační pravidla zůstávají v doménových modulech; obecnost infrastruktury nesmí oslabit jejich invarianty.

Web i worker vstupují přes ověřené aplikační use cases. Ty koordinují čistou doménu, policy a adaptéry úložiště či konektorů; žádná modelová ani workflow větev nesmí přeskočit autorizaci. Datový tok inteligentní vrstvy je zakreslen v [INTELLIGENCE.md](INTELLIGENCE.md).

## Logické moduly a pravidla závislostí

| Modul | Odpovědnost | Nesmí |
|---|---|---|
| Identity/Auth | uživatelská session, CSRF; cílově také ověření identity runtime a vlastníka delegace | být obejitelný UI nebo nahrazovat background pověření uloženou cookie |
| Dashboard/UI | prezentace a editace widgetů | volat Gmail/OpenAI s uživatelskými tokeny |
| Tasks/Calendar | úkoly, čas, vazby na zdroje | znát model poskytovatele AI |
| Společný runtime | stav běhů a pokusů, fronta, lease, rozpočty, čekání, obnova a zrušení | znát parametry školního úkolu, přidělovat oprávnění nebo určovat doménový úspěch |
| Plánování / scénáře | iniciativa, výběr kontextu, modelové kroky a postup v mezích cíle | měnit uživatelský cíl, pravidla či vlastní oprávnění |
| Cíle / kontext | účel, uživatelské cíle a priority, relevantní zdroje a odvozené poznatky | zaměňovat plán s cílem nebo čtení s oprávněním dále použít data |
| Automation Engine | definice workflow, validace, executions, retry | záviset na vizuálním builderu |
| Policy/Approval | vyhodnocení záměru, trvalých grantů, stavu souhlasů | přijmout vlastní 'approval' z textu modelu |
| Integrations / procesory | konektory dat, příjem událostí, specializované zpracování a adaptéry konkrétních operací | předávat credentialy modelu či prohlížeči nebo zaměňovat detekci za povolení k akci |
| Data/Archive | metadata, provázání, importy, verzování, zálohy | směšovat původní archiv s odvozenými AI poznatky |
| Audit | append-only evidence rozhodnutí, autority a výsledků | spoléhat se na historii chatu nebo tvrdit ochranu proti správci DB |

## Hranice rozšiřujících modulů

| Role | Výstup a hranice |
|---|---|
| Datový konektor | Zpřístupňuje povolené zdroje, jejich identitu, verzi a práva; čtení samo neautorizuje odvození ani zápis |
| Zdroj událostí | Přijímá nebo vytváří podněty s proveniencí a časem; ověřuje původ a řeší opakované doručení |
| Specializovaný procesor | Například lokálně analyzuje obraz nebo telemetrii; vrací doloženou interpretaci s verzí zpracování a nejistotou, může pracovat bez hlavního LLM |
| Vykonávací adaptér | Provádí konkrétní autorizovanou operaci a ověřuje skutečný výsledek; deklaruje možnosti retry a idempotence |
| Doménová aplikační služba | Validuje záměr, aktuální práva a souhlas; propojuje modul s runtime a vlastní pravidla účinku |

Jeden modul může plnit více rolí; nejde o požadavek pěti balíčků ani služeb. Kontrakty vznikají podle skutečného use case, nikoli jako univerzální plugin SDK. Vyšší frekvence, odlišná retence a latence mohou vyžadovat místní filtraci, slučování a omezení příjmu před centrální frontou. Každý snímek či vzorek nemusí být samostatný autonomní běh. Časově kritické řízení zařízení zůstává u lokálního kontroléru s bezpečným chováním při výpadku; sdílený runtime není real-time řídicí smyčka.

### Hranice PR 1D

Malé společné jádro ukládá běhy, pokusy a jejich historii bez FK na školní zdroje, granty či žádosti. Školní adaptér je spojuje typovanou relační vazbou `schoolTaskRunBinding` s přesnou autoritou a výsledkem PR 1A–1C; libovolné JSON payloady nebo dvojice `type/id` nenahrazují tyto FK. Zámek vlastníka, ověření lease, doménová autorizace a místní účinek musí sdílet odpovídající transakční hranici.

Worker má samostatný Node entrypoint ve stávajícím projektu a staticky připojený jediný školní handler. Runtime část neimportuje tento handler; propojuje je composition root. Nový workspace, dynamické pluginy, univerzální event bus, obecný plánovací jazyk ani převedení stávajícího schvalování na obecné tabulky nejsou potřeba. Konkrétní implementaci a ověření popisují [RUNTIME.md](RUNTIME.md) a [PR1D_REVIEW.md](PR1D_REVIEW.md). Výchozí návrh a varianty obsahuje [plán PR 1D](PR1D_PLAN.md); technický směr je Provisional podle ADR-016 v [DECISIONS.md](DECISIONS.md).

## Doménové hranice a kontrakty

- Workflow je **verzovaná grafová definice** (`schemaVersion`, nodes, edges). V0.1 validátor přijme pouze lineární podmnožinu; nedochází k předčasnému vývoji DAG runneru.
- Draft / published / paused a zdraví automatizace jsou rozdílné atributy.
- Execution odkazuje na `workflowId` a `workflowVersion`; krok má `attempt`, `status`, idempotency key a audit trail.
- Samostatné schvalování je podmíněné: přímý autorizovaný příkaz k bezpečné operaci může přejít rovnou k provedení. U akcí vyžadujících schválení je souhlas auditovaný serverový stav svázaný s přesnými parametry, s expirací či revokací podle pravidla. Schválení nenahrazuje oprávnění. Předem povolené bezpečné automatizace budou ověřovat omezené serverově uložené pověření.
- Příkazy AI jsou **strukturované návrhy** předávané aplikační službě. Až aplikační služba zkontroluje uživatele, scope, policy a případné schválení, smí volat konektor.
- Výsledek čtení dat má zdroj, vlastníka, verzi, čas poslední synchronizace a provenienci; osobní paměť je oddělena od syrových exportů. Čtení neuděluje právo zahrnout obsah do artefaktu nebo jej předat jiné osobě či modelu; pravidla použití definuje [SECURITY.md](SECURITY.md#odvozena-data-a-predavani).
- Každý autonomní běh má od prvního řezu explicitní účel a vazbu na uživatelské pověření. Plný model dlouhodobých cílů není jeho předpokladem. Model může měnit pracovní plán, nikoli uživatelský cíl nebo rozsah práv.
- Interaktivní i autonomní vstupy vedou přes aplikační služby. První ověřuje session, druhý důvěryhodnou identitu runtime, vlastníka a aktuální grant. Typový kontext nebo modelové tvrzení autoritu nevytváří.
- Stav záměrů, grantů, schválení a běhů vlastní Logos, nikoli poskytovatel LLM. Adaptéry OpenAI, Anthropic a později lokálních modelů ponechávají rozdíly schopností explicitní.
- Logické odpovědnosti nejsou seznam mikroservis. Jeden runtime může obsluhovat plánování i kontext; workflow sdílí řízené nástroje a bezpečnost, nemusí používat totožnou reprezentaci agentního plánu.

## Stav implementace

PR 1A váže návrh `tasks.draft` na jedno volání místní přípravy a kontroluje rozsah oprávnění před přípravou i po ní. Používá specializaci `ActionIntent` a sdílí s přímým příkazem validaci parametrů úkolu. PR 1D jej používá také uvnitř autentizovaného syntetického workeru.

`packages/core` obsahuje první kontrakty a čisté funkce, včetně validace vstupu a konkrétního pravidla přímého vytvoření vlastního úkolu. Obecný `classifyAction` zůstává konzervativním prototypem; není autorizační hranicí produktových operací. PR 1B přidává úzké trvalé schvalování syntetických školních úkolů podle [APPROVALS.md](APPROVALS.md). PR 1C přidává [atomický místní účinek](EXECUTION.md), původně dostupný pouze v interní syntetické testovací composition. PR 1D doplňuje autentizovaný worker, společnou frontu, obnovu a ovládání; nový účinek musí mít platný runtime claim. Obecný Policy Engine ani Automation Engine nejsou implementované. `apps/web` má autentizační základ Better Auth + PostgreSQL s databázovými sessions, rolí operátora, verzovanou migrací a testy. Konfigurace poskytovatele je oddělena od Next runtime; sdílejí ji migrace, CLI i integrační testy. Každá chráněná stránka a API ověřují session na serveru. Místní úkoly mají skutečné vytvoření a čtení přes aplikační službu, idempotenci a transakční audit. Schvalování má ověřené operátorské vstupy a UI; příprava návrhů je interní syntetická cesta workeru a testů. Ostatní produktové obrazovky zůstávají demo, bez integrací s osobními účty. Rozhraní a omezení popisuje [TASKS.md](TASKS.md). Provozní limity a přípravu popisuje `docs/AUTHENTICATION.md`.

## Datové entity pro první iterace

Auth entity, Task, audit vytvoření úkolu a úzké entity PR 1B popsané v [APPROVALS.md](APPROVALS.md) mají SQL implementaci. Ostatní níže uvedené entity jsou cílový návrh, nikoli hotové migrace.

- User, Session, ConnectedAccount, CredentialReference
- SourceResource (původ/čas/typ), Task, CalendarEventLink
- Workflow, WorkflowVersion, Execution, StepExecution
- ActionIntent, ApprovalDecision, PolicyGrant, AuditEvent
- ChatThread, Message, ToolCall, ModelUsage
- Postupně: záznam autonomního běhu, účelu a pověření; později Goal/GoalVersion, plán a milníky, ArchiveObject, ImportJob, DerivedFact, SearchIndex

Jde o pojmy, nikoli požadavek založit všechny tabulky v první etapě. `ActionIntent` má specializaci pro přesnou verzi vytvoření školního úkolu; `ActionRequest` odkazuje na tuto verzi a odděluje historické rozhodnutí od jeho aktuální použitelnosti. Nevytvářet paralelní autorizační modely.

Před databázovými migracemi stanovit: vlastníka každé entity, uniqueness constraints, foreign keys, retenční pravidla, transakční hranice, idempotency key a migrace s návratem/obnovou. Použij outbox pattern teprve při skutečné potřebě spolehlivě odesílat události přes hranici transakcí.

## Způsob rozšiřování

1. Nová funkce: use case + kontrakt + testy.
2. Rozhraní připojené služby skrýt za adapter, používat fake v testech.
3. První autonomní celek zahrnuje worker, trvalý stav, čekání na schválení a obnovu; jednotlivé PR mohou tyto části dodávat postupně. Na spouštění se NESMÍ spoléhat na otevřený prohlížeč ani jeden dlouhý HTTP request. Doporučená PostgreSQL fronta používá krátké transakce, časově omezené vlastnictví práce, stabilní idempotency keys a ověření nejasných výsledků; detaily v [INTELLIGENCE.md](INTELLIGENCE.md).
4. Důležité změny zachytit ADR v `docs/DECISIONS.md` a migrací/testem kompatibility.
5. Monitoring: logy bez citlivých dat, request correlation ID, execution ID, chybové a nákladové metriky.
