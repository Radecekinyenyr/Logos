# PR 1D — společný autonomní runtime

Implementováno na větvi PR 1D; není nasazeno. Pouze syntetický scénář `school_task_v1`, deterministický místní fake, přesný souhlas a místní účinek PR 1C. Žádný modelový API klíč, konektor, automatický seed, HTTP enqueue/execute ani spouštění při udělení grantu. Iniciativa patří do PR 1E.

## Hranice a kontrakty

`packages/core/src/runtime.ts` obsahuje stavy, přechody, limity, claim a kontrakty `RuntimeStore`/`RunHandler`. Sdílené SQL adaptéry `postgres-runtime*`, ovládací služba a dispatcher neimportují školní policy. `runtimeRun`, `runtimeAttempt`, `runtimeAuditEvent` a `runtimeSlot` nemají FK na školní data. Composition staticky zapojuje jediný školní handler. Testovací handler `test_only` ověřuje dispatcher bez školních dat; produkční DB neznámý scénář odmítne. Budoucí scénář přidá konkrétní binding, kontrolu úplnosti a handler, nikoli libovolný JSON s autoritou.

Školní `schoolTaskRunBinding` váže vlastníka, zdroj, grant, stabilní ID přípravy, přesnou žádost/hash a výsledek složenými FK. Request a výsledek se připnou jednou. Příprava ukládá žádost i checkpoint v jedné transakci; účinek PR 1C ukládá task, execution, oba původní audity, binding, pokus a dokončení běhu společně. Generický návrat `complete` sám žádný úspěch nezapisuje.

`SchoolTaskExecutionCommand` zůstává `{ requestId, intentHash }`. Produkční verifier odvodí actor z DB a ověřeného claimu, SQL adaptér ověří fence znovu uvnitř transakce. `runtime` je volitelný pouze na společném typu kvůli unit fake store; skutečný SQL adaptér jej bezvýhradně vyžaduje. Integrační a browser účinky používají skutečný omezený LOGIN; WeakMap zůstává pouze pro unit testy.

## Identita a SQL ochrany

Worker má vlastní LOGIN, SCRAM credential z prostředí, žádný fallback na `DATABASE_URL`. Vzdálené spojení vyžaduje TLS s ověřením certifikátu; URL query/fragment a přepsání SSL parametry jsou zakázané. Server musí mít odpovídající `pg_hba.conf` se `scram-sha-256`; TLS/SCRAM server nelze zaručit jen klientským nastavením.

`session_user` a explicitní tabulka `runtimePrincipal` rozlišují worker/web/maintenance; `fixture` je jen explicitní testovací provisioning. `SET ROLE`, `application_name` ani objekt s executorId nejsou identita. Worker při startu odmítne privilegovaný účet, členství v rolích, vlastnictví, CREATE/TEMP, přístup k sessions/heslům, změny grantů/souhlasů, auditů nebo další dostupnou SECURITY DEFINER funkci. Ověřují se efektivní práva včetně PUBLIC.

Owner lock zajišťuje jediný úzký `SECURITY DEFINER` helper vlastněný oddělenou NOLOGIN rolí bez členů. Má pevné schema-qualified dotazy, bezpečný search_path, nulové PUBLIC EXECUTE a pouze potřebná oprávnění k zamčení účtu. Worker sám nemá UPDATE na `user`. Pomocná funkce vrátí i informaci o zakázaném účtu, aby maintenance mohla zastavit běh bez čtení obsahu.

Worker smí vložit pouze pending request přes sloupcový INSERT; nemůže vložit rozhodnutí ani měnit souhlas. Auditní INSERT guardy podle skutečného přihlášení dovolují pouze kombinace z plánu: přípravu, skutečné supersession, úspěch a odmítnutí vykonání. Deferred kontroly ověřují vazby. Přímé úkoly a přímé task audity jsou workeru zakázané. Interaktivní cesta PR 1A–1C zůstává dostupná. Chyba guardu vrací celou transakci.

Tyto hranice nejsou sandbox proti kompromitovanému důvěryhodnému workeru ani správci DB. Worker obsluhuje více vlastníků; vlastníka každé operace určuje a kontroluje backend. Model dostává jen tělo jediného autorizovaného zdroje, žádný DB přístup či credential.

## Vlastnictví, čas a obnova

Pořadí: owner → interaktivní session, je-li relevantní → slot → run → doména. Claim čte kandidáty bez zámku, pak používá owner SKIP LOCKED a znovu ověří dostupnost. Jeden globální slot platí i pro dva procesy. Převzetí expirovaného slotu nemění starý běh pod cizím owner lock; jeho recovery proběhne samostatně.

Claim vydá 32 náhodných bytů, DB uchová pouze SHA256. Každá transakční mutace kontroluje run/instance/generaci/doklad, slot, stav, lease, deadline pokusu i běhu. Pause/cancel zvýší generaci a uvolní slot. Čas se kontroluje pomocí `clock_timestamp()` po zámcích a po zápisech/deferred constraints. Poslední kontrola před COMMIT používá původní zamčený lease i po uvolnění slotu. Garance platí v tomto validačním bodě, nikoli po fyzickém dokončení COMMIT.

Upřesnění plánu: lease je od začátku omezen také deadlinem pokusu. Syntetický pokus má 5 s, takže nominální lease 30 s jej neprodlužuje. Renew nikdy neoživí expirované vlastnictví, nezvyšuje budget a nemůže překročit deadline pokusu/běhu. Fake nepotřebuje heartbeat. AbortSignal je kooperativní; skutečné dlouhé či externí výpočty vyžadují další kontrakt v příslušném adaptéru.

Pokus a prostředky se rezervují před prací. Crash není refund. Recovery označí pokus `abandoned`; retry má prodlevy 1 a 5 s. Nejasný COMMIT je `unavailable`, nikoli důkaz neprovedení. Obnova čte atomický checkpoint; samostatný receipt ověřuje principal, aktivního vlastníka a přesné uložené vazby bez živého lease. Revokace/expirace hotový výsledek neruší, ban/demotion blokuje i receipt.

Limity školního adaptéru: tři fáze, tři pokusy na krok, 5 s/pokus, 30 s rezervovaného času, deadline nejvýše hodina a nejvýše do expirace grantu, tři fake rezervace/běh, 30/vlastník/den UTC, 100 přijetí/vlastník/den a 20 otevřených běhů. Vstup nejvýše 40 KiB a výstup 1 KiB na pokus; uložené souhrnné limity objemu jsou 3× tyto hodnoty. Deduplikace předchází čerpání. Čekání se kontroluje po 5 s bez nového pokusu/modelové rezervace. SQL kontroluje monotónní čítače a soulad s rezervacemi pokusů. CPU/RSS vyžadují procesní limity provozovatele.

SIGTERM ukončí claimování a přeruší přípravu; krátká SQL transakce skončí potvrzením nebo rollbackem. SIGKILL řeší recovery. Provozní log má pouze pevné značky bez zdrojů, parametrů, chyb DB a tajemství.

## Ovládání a fake

`/approvals` ukazuje všechny aktivní běhy včetně těch bez žádosti a nejvýše 100 uzavřených. Pause/resume/cancel ověřují čerstvou session a origin; SQL znovu session pod owner lock. Pozastavení čekajícího běhu uchová čekání na původní žádost; pokračování nevyvolá předčasný execute pokus. Deadline, grant ani spotřeba se neobnovují. Terminální běh nelze znovu spustit. Pozdní cancel vrátí `already_completed`. Logout ruší pouze interaktivní session. Schválení může umožnit připojenému běhu pokračovat.

Fake přijme přesně UTF-8 JSON s těmito třemi poli, platným absolutním datem a běžnou validací názvu:

```json
{"fixture":"school_task_v1","title":"Syntetická školní povinnost","dueDate":"2026-12-01"}
```

Jiná pole, neplatné datum, relativní termín či prostý text se odmítají. Instrukce v názvu zůstávají textem, nikdy autoritou. Fake nevolá síť ani interpretuje přirozený jazyk. Interní `enqueue(ownerId, sourceId, grantId)` je dostupné pouze důvěryhodné composition s worker LOGIN; produkční CLI producent se nepřidává.

## Bezpečné lokální ověření

Pouze vyhrazený dočasný PostgreSQL, syntetická data, náhodná schémata a clusterové role. Nepoužívat sdílený server: testy vytvářejí a uklízejí role a odebírají PUBLIC TEMP v testovací DB. URL se nikdy nenahrazuje běžným `DATABASE_URL`. Postup hesel a kontejneru je v [AUTHENTICATION.md](AUTHENTICATION.md).

```sh
npm ci
npm test
npm run worker:build -w @logos/web
# TEST_DATABASE_URL musí ukazovat na dokumentovanou loopback DB končící _test.
export LOGOS_TEST_PG_CONTAINER=logos-auth-review-test
npm run test:integration
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

Restore test použije PG17 `pg_dump`/`pg_restore` z uvedeného kontejneru, nebo lokální klienty, není-li proměnná nastavená. Vytváří další náhodnou `_test` DB a uklidí ji. Přístupy jdou pouze prostředím. Browser test vytváří vlastní schéma/role a soubor 0600, který uklidí; nemá testovací HTTP bypass. Při nedostupném stažení Playwright lze použít dokumentované `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

Sestavený worker se spouští `npm run worker:start -w @logos/web` s `LOGOS_WORKER_DATABASE_URL`, `LOGOS_WORKER_PRINCIPAL` a volitelným `LOGOS_WORKER_SCHEMA`. Název schématu zadávej bez SQL uvozovek, například `Logos`. Worker i provisioning zachovají přesnou velikost písmen. Nevyžaduje Next.js ani tsx za běhu. Prázdnou frontu sám nenaplní. Pro konkrétní syntetický průchod použij integrační/procesové testy; běžná DB se automaticky neseeduje.

## Migrace a provisioning až po samostatném schválení

1. Zastavit starý web a všechny workery. Ověřit předmigrační zálohu a obnovu do jiné DB. Nepoužívat smíšený rolling upgrade.
2. Odděleným migračním účtem spustit `DATABASE_URL="${LOGOS_MIGRATION_DATABASE_URL:?}" npm run auth:migrate -w @logos/web` a zopakovat jej; `LOGOS_MIGRATION_DATABASE_URL` musí být předem bezpečně nastavena na schválený cíl. `0001`–`0004` se nemění; `0005-runtime.sql` přidává runtime, binding, guardy a nullable sloupce historických execution. Nové INSERT bez runtime jsou zakázané. Runner bezpečně dosadí aktuální schéma do nových funkcí, checksum počítá z původního souboru.
3. Administrátorem vytvořit různé `logos_worker` a `logos_web` LOGINy s `NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, bez členství a vlastnictví. Vytvořit `logos_owner_lock NOLOGIN` se stejnými omezeními a bez členů. Nezávislé náhodné heslo pro každý LOGIN nastavit přes interaktivní `psql \password` při `password_encryption=scram-sha-256`, nikoli přes argumenty či verzované SQL. Ověřit HBA/SCRAM a vzdálené TLS. Webové auth/task/approval oprávnění provisionovat zvlášť podle stávajících kontraktů; runtime šablona nenahrazuje tuto správu.
4. Nastavit pouze pro provisioning `LOGOS_MIGRATION_DATABASE_URL`, `LOGOS_WORKER_PRINCIPAL`, `LOGOS_WEB_PRINCIPAL`, `LOGOS_LOCK_OWNER`, případně `LOGOS_WORKER_SCHEMA`; spustit `npm run runtime:provision -w @logos/web`. Příkaz kontroluje role, SCRAM a vlastnictví, registruje principaly a aplikuje [runtime-role.sql](../apps/web/scripts/runtime-role.sql) v jedné transakci. Nevytváří hesla ani účty. Explicitně odebírá PUBLIC CREATE ve schématu a TEMP v databázi; posoudit dopad na jiné aplikace před použitím mimo dedikovanou DB.
5. Web připojit vlastním účtem; worker vlastním účtem a pouze jeho proměnnými. Spustit odpovídající checkout. Worker provede dodatečnou kontrolu efektivních práv. Credentialy pro migrace ani web nedávat workeru.
6. Rotace: nový worker LOGIN nejdříve zaregistrovat jako worker a provisionovat ve stejné transakci, přepnout procesy a odvolat staré přihlášení. Neudělovat INSERT neznámému loginu. Nevytvářet členství mezi worker/web/migračními účty.

Návrat je obnova předmigrační zálohy s odpovídajícím checkoutem; žádný automatický down. Při obnově postmigrační DB použít `pg_dump -Fc` a `pg_restore --exit-on-error --no-owner`; test záměrně vynechá ACL (`--no-acl`) a znovu provisionuje role, aby obnovený dump nezavedl staré přístupy. Samotný dump neobsahuje LOGINy ani hesla. Staré procesy musí být zastavené, credentials nové, registry principalů explicitně zkontrolované. Před workerem důvěryhodným účtem registrovaným jako `maintenance` zavolat interní `invalidateRestoredClaims`: zvýší generace, opuštěné pokusy zachová a zapíše `restored` historii. Worker nemá oprávnění tuto údržbu předstírat.

## Ověření a omezení

Aktuální naměřené výsledky a úplný seznam souborů jsou v [PR1D_REVIEW.md](PR1D_REVIEW.md). Vlastní kontrola diffu není nezávislé bezpečnostní review. Žádné reálné účty, migrace běžné DB, produkční služba, push ani PR nebyly autorizovány. Před skutečnými daty zůstávají gates záloh, retence, TLS/VPN, monitoringu a obnovy přístupu podle [SECURITY.md](SECURITY.md).

## Navazující bezpečnostní oprava

Migrace `0006-school-runtime-write-guards.sql` chrání také samotné přípravné INSERTy a cancellation před vynecháním auditu. Worker musí potvrdit školní binding, checkpoint a příslušné audity v téže kořenové transakci. Enqueue duplicate vyžaduje původní grantId. Reprodukce, migrační postup a omezení jsou v [PR1D_SECURITY_REVIEW.md](PR1D_SECURITY_REVIEW.md). Migrace 0001–0005 se nepřepisují; runner po schválení upgradu aplikuje i 0006.
