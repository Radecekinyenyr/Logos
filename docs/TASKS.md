# Místní úkoly — kontrakt a hranice

## Uživatelské chování

Operátor vytvoří vlastní soukromý úkol názvem a volitelným kalendářním datem. Jedno odeslání formuláře je přímý příkaz, bez druhého schválení. Úkol nemá externí účinky, sdílení ani automatické následky. Seznam zobrazuje posledních 100 úkolů vlastníka a jejich historii vytvoření. Editace, dokončování, mazání, kalendář a automatizace nejsou implementované. PR 1B ukládá a schvaluje syntetické návrhy odděleně, bez vytváření úkolů; viz [APPROVALS.md](APPROVALS.md). PR 1C přidává oddělené interní syntetické [vykonání](EXECUTION.md) a pravdivé zobrazení výsledku.

## Rozhraní a důvěra

- `CreateTaskInput`: `title`, volitelné `dueDate`, `idempotencyKey`. Neznámá pole se odmítají, včetně `ownerId`, `actorId`, `initiatedBy`, `approved`, `risk` a `capability`.
- Název se ořízne; délka 1–200 UTF-16 jednotek odpovídá browserovému `maxlength`. Validace odmítá řídicí znaky ASCII, samostatné surrogate znaky a explicitní směrové znaky Unicode s vlastností `Bidi_Control`. Česká diakritika i běžné písmo psané zprava doleva jsou povoleny. HTML a instrukce v textu zůstávají daty; UI je vykresluje jako escapovaný text.
- Termín je skutečně platné gregoriánské datum `YYYY-MM-DD` v letech 0001–9999. Čte se pouze vlastní vlastnost `dueDate`. Prázdný nebo neuvedený termín je `null`. Nejde o okamžik, neprobíhá časová konverze ani odhad termínu.
- Přímý příkaz vyžaduje vlastní vlastnost `idempotencyKey` s UUID v4. Klíč se normalizuje na malá písmena. Stejný vlastník, klíč a normalizované parametry vrátí původní úkol. Změna parametrů se stejným klíčem je konflikt. Nový klíč představuje nový příkaz i při stejném názvu.
- `createTask(headers, input)`, `listTasks(headers)` a `listTaskAudit(headers)` vždy ověří čerstvou databázovou session přes operátorský guard. Admin role v této iteraci dovoluje pouze vlastní místní úkoly, nikoli přístup k úkolům jiného admina. Mutace navíc vyžaduje přesný `Origin` z validované `BETTER_AUTH_URL`; chybějící a `null` origin se odmítají.
- Server Action → aplikační služba → čistá validace/pravidlo v `packages/core` → PostgreSQL adapter. Infrastruktura a auth zůstávají mimo core. Runtime composition má `server-only`; injektovatelné factory odpovídají vzoru auth testů a nejsou veřejnými endpointy.
- Vlastník, příkaz `tasks.create`, autorizační základ `direct_user_command` i korelační ID vznikají na serveru. Aplikační služba je vstupem pro přímé příkazy; AI a worker musí mít později vlastní vstup s ověřeným pověřením. Typ kontextu ani tvrzení modelu nejsou bezpečnostním důkazem.

## Persistence a audit

`0002-tasks.sql` přidává `task` a `taskAuditEvent`. `0001-auth.sql`, checksum historie i CLI `auth:migrate` se nemění. Nezavádí se ORM ani další služba.

PostgreSQL transakce vloží úkol pod unikátním `(ownerId, idempotencyScope, idempotencyKey)` s pevným scope `direct_user_command` a právě jednu auditní událost. Otisk je SHA256 pevně uspořádaného pole `["tasks.create", 1, title, dueDate]`. Konfliktní souběh čeká na unikátním omezení; následující příkaz v READ COMMITTED načte potvrzeného vítěze. Rozdílný otisk znamená konflikt. Selhání auditu vrátí zpět i úkol. Potvrzení ztracené po COMMIT lze obnovit opakováním stejného příkazu.

Formulář při chybě zachovává klíč i údaje. Nový klíč získá až po potvrzeném úspěchu; reload stránky zahajuje nový formulář. Po nejistém výsledku opakovat stejné údaje, případně nejprve zkontrolovat seznam. Nejde o obecnou deduplikaci obsahu napříč novými formuláři či zařízeními.

Audit obsahuje aktéra, příkaz, serverový čas, korelaci, vazbu na úkol a `succeeded` s `direct_user_command`. `actionRequestId` je NULL; žádný fiktivní souhlas nevzniká. `sourceRefs` je pro přímé příkazy prázdné: vstup z formuláře není důkazem původu napsaného obsahu. Budoucí návrhy AI musí zachovat vlastní provenienci nezávisle na pověření k provedení. Text úkolu není duplikován do auditu ani provozních logů.

Auditní adapter poskytuje zápis pouze uvnitř vytvoření úkolu a čtení vlastníka. DB trigger odmítá UPDATE/DELETE/TRUNCATE auditní tabulky; FK brání smazání navázaného úkolu a uživatele. Správce DB může trigger změnit — nejde o ochranu proti privilegovanému správci ani externí nezměnitelné úložiště. Provozní chyba vrací pevný kód a značku bez původní DB zprávy. Tento modul nezaznamenává každé odmítnutí vstupu ani neúspěšné přihlášení a není obecným bezpečnostním auditem.

## Migrace, obnova a provoz

Testy používají výhradně izolované `TEST_DATABASE_URL` a náhodné schéma podle [AUTHENTICATION.md](AUTHENTICATION.md). Ověřují fresh/concurrent/repeat migraci i upgrade z původního auth schématu při zachování účtů, sessions a původního checksumu. Runtime migrace nespouští. Přechod nad reálnými daty vyžaduje explicitní pověření, ověřenou zálohu a kontrolu oprávnění DB role.

Návrat na starší checkout se provádí obnovou předmigrační zálohy do oddělené DB a nasazením odpovídající verze aplikace. Starý runner má novou historii odmítnout; nedělat automatický down ani odstraňovat záznam `0002-tasks.sql`. Obnova plné zálohy po migraci musí zahrnout úkoly, audit, omezení, trigger a migrační historii. Pro `pg_dump`/`pg_restore` použít omezený přístup a předání přístupů mimo argumenty příkazů; obnovenou DB ověřit před přepnutím aplikace.

V syntetické vývojové fázi není automatická retence ani mazání úkolů/auditu. Pro skutečná data je nutné předem stanovit retenci, proces odstranění dat, obnovu přístupu a záloh a ostatní provozní gates. Omezení UI na 100 položek není retenční politika. Zákaz mazání účtu s úkoly platí i pro auth API; pro obnovu přístupu se nesmí spoléhat na smazání původního účtu.

## PR 1A — návrh soukromého místního úkolu

Doména vyhodnocuje jediný účel `prepare_school_task_draft`. `SchoolTaskDraftIntent` zpřesňuje existující `ActionIntent` o vlastníka, účel, ID grantu, zdroj s verzí, publikum a normalizované parametry. Aplikace určuje operaci `draft`, schopnost `tasks.draft`, cíl `local.tasks` a publikum vlastníka. Výsledek `allow` platí pouze pro tento návrh v paměti. PR 1B vytváří samostatnou přesnou verzi záměru `tasks.create` a váže na ni `ActionRequest`; draftové povolení samo zápis neautorizuje.

- Aplikace dodává identitu záměru, vlastníka, účel, vazbu na konkrétní grant, aktuální čas a metadata všech vstupů přípravy. Testovací prostředí tuto důvěryhodnou stranu nahrazuje lokální fixture. Obsah zprávy ani modelové citace seznam vstupů neurčují.
- Před místní přípravou ověří `checkSchoolTaskDraftScope` shodu vlastníka, účelu a rozsahu aktivního neexpirovaného grantu. Povolí právě jednu konkrétní verzi syntetické školní zprávy. Zdroj musí dovolit jak čtení, tak odvození soukromého školního návrhu pro vlastníka. Další vstup, neznámá verze či chybějící právo přípravu zastaví.
- `evaluateSchoolTaskDraft(intentId, application)` načte aplikační fakta, ověří rozsah a pořídí neměnnou kopii identity záměru, vlastníka, účelu, grantu a verze zdroje. S touto vazbou zavolá důvěryhodnou místní přípravu `prepare`. Každé volání čeká na vlastní odpověď. Adaptér odpovídá za izolaci vstupu na přesně určenou verzi zprávy a za směrování odpovědi k volání, které ji vyžádalo. Modelový JSON obsahuje pouze název a volitelný termín.
- Po obdržení návrhu funkce znovu zavolá `readCurrentContext(intentId)` a načte aktuální čas. Aplikace musí při každém čtení dodat aktuální oprávnění a úplný seznam vstupů příslušné přípravy. Při nedostupnosti autoritativních údajů vrátí `null` nebo chybu. Návrh lze přijmout jen při shodě s původní vazbou a platnosti všech práv v okamžiku kontroly. Výsledný záměr nese základ `delegated_grant`. Zamítnutí vrací pevný důvod bez obsahu zprávy či návrhu.

Doménová knihovna sama nemá přístup k úložišti grantů. Správnost směrování odpovědi, úplnost podkladů a čerstvost údajů zajišťuje důvěryhodná aplikace. V PR 1A tuto roli plní testovací implementace v paměti. Přenos dat poskytovateli modelu, sdílení a zápis úkolu vyžadují vlastní oprávnění.

## Budoucí autonomní zápis

První autonomní řez navazuje na zdejší validaci, idempotenci a atomický audit, ale nesmí používat přímou cestu k vydávání agentní iniciativy za uživatelský příkaz. Vyžaduje explicitní účel a vazbu na platné uživatelské pověření, i bez plného systému dlouhodobých cílů.

Aplikační služba ověří background identitu, vlastníka, zdroje, rozsah grantu, aktuální policy a případný souhlas přesné verze záměru. Validace a doménový zápis se mohou sdílet s přímým vstupem; původ obsahu a autorizační základ zůstávají oddělené.

Před PR 1C dovolovaly `TaskCreatedEvent`, PostgreSQL adapter i CHECK omezení `taskAuditEvent` pouze `direct_user_command` a nulový `actionRequestId`. PR 1C rozšiřuje audit o diskriminovanou delegovanou větev podle [EXECUTION.md](EXECUTION.md). Nová migrace `0004-school-task-execution.sql` zachovává historické záznamy, idempotenci a atomický pravdivý audit. Přidání obecného auditu vedle nepravdivé task události není řešení. Aplikované `0001`/`0002` migrace neměnit.

Text úkolu a termín mohou být odvozenými osobními daty. Čtení zdroje samo neopravňuje přenést jeho obsah do úkolu; kontrolovat účel, místo uložení a publikum podle [SECURITY.md](SECURITY.md#odvozena-data-a-predavani). Soukromý místní úkol není automaticky povoleným cílem každého přečteného údaje. Výklad relativních termínů musí zachovat zdroj a časový kontext; nynější `dueDate` zůstává kalendářním datem.

Tento návrh nemění současné chování přímého vytvoření bez druhého potvrzení. Pokud vytvoření úkolu později spustí notifikaci, synchronizaci nebo jiné workflow, znovu posoudit původní předpoklad „bez dalších účinků“ podle ADR-011. Etapy a regresní scénáře jsou v [ROADMAP.md](ROADMAP.md).

## Ověření

Kořenové `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:integration` a `npm run test:e2e`. Integrační scénáře: vlastníci, zakázaný/neoprávněný účet, revokace/expirace, origin, podvržená autorita, souběh, konflikt parametrů, rollback auditu, výpadek session úložiště a ochrana auditních řádků. Browser scénáře na desktopu i mobilu: vytvoření bez potvrzovací fronty, reload a historie, doslovné zobrazení škodlivého textu, ztracená odpověď s retry a revokace před odesláním.

### Doložené lokální ověření — 15. 11. 2026

Node 26.13.0, PostgreSQL 17.12 v dokumentovaném dočasném kontejneru na loopback portu 55433, syntetická data a vlastní náhodná schémata. Existující DB na portu 5432 nebyla použita.

- Unit: 18 doménových + 12 auth/aplikačních testů prošlo.
- Integrace a migrace: 42 testů prošlo, včetně upgradu a rollbacku auditního zápisu.
- E2E: 16 testů prošlo (desktop a mobilní viewport), včetně skutečně ztracené odpovědi po COMMIT a bezpečného opakování.
- Kořenové typecheck, lint a produkční build prošly; kontrola diffu a lokálních dokumentačních odkazů také.
- Samostatná obnova přes `pg_dump`/`pg_restore` do nové dočasné testovací DB zachovala úkoly, audit, sessions, migrační historii, idempotenci i databázové ochrany. Obě vlastní testovací schémata/databáze byla po ověření odstraněna.

Stažení připnutého Playwright Chromium selhalo kvůli opakovaným síťovým timeoutům. E2E proto použilo dokumentovaný `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` se systémovým Chrome 157.0.8103.51 a izolovaným testovacím profilem. První browser běh také odhalil nejednoznačný testovací selektor `alert`; byl zpřesněn na formulář a celý běh zopakován úspěšně. Node 24, připnutý CI browser, skutečný iPhone/Safari a vzdálené CI této změny nebyly lokálně ověřeny. Závislosti se neměnily; nový dependency audit se neprováděl. Vlastní kontrola diffu nenahrazuje nezávislé review.

## Návaznost PR 1D

Přímá task cesta, namespace a požadavek jediného uživatelského příkazu zůstávají zachované. Worker má oddělený LOGIN a SQL guard mu zakazuje přímý task i přímý task audit; delegovaný účinek je svázaný s autentizovaným runtime. Migrace `0005-runtime.sql`, ověření a provisioning jsou v [RUNTIME.md](RUNTIME.md).
