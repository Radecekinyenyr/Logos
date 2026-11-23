# PR 1C — řízený místní účinek

Implementace jednoho scénáře: přesně schválený syntetický školní návrh → jeden soukromý místní úkol. Navazuje na [APPROVALS.md](APPROVALS.md) a [TASKS.md](TASKS.md). Nejde o hotový autonomní běh.

## Dostupnost a důvěra

`createSchoolTaskExecution` má povinný `authenticateInvocation`. Command obsahuje pouze `requestId` a `intentHash`; ostatní pole odmítá. Verifier určuje identitu aplikace, vlastníka, účel, grant a přesnou žádost. Identita nesmí být odvozena z commandu, cookie, modelového textu nebo prostého typového přetypování.

**Historický stav PR 1C:** existovala pouze testovací composition. Unit testovací harness registruje neprůhledný objekt v lokálním WeakMap a porovnává identitu objektu. Je to syntetická náhrada autentizace pro izolované testy, nikoli implementace produkční background identity. V `src/lib`, Server Actions ani HTTP routách není vykonavatel složen nebo exportován. Neexistuje produkční bypass, automatický seed, spouštěcí tlačítko ani přepínač dovolující syntetické vykonání.

Tento historický požadavek PR 1C nyní realizuje verifier PR 1D ověřující runtime a trvalý běh. Worker, fronta, lease, cancellation běhu, retry orchestrace a chování logoutu vůči autonomii patří do PR 1D. Modelový adapter, iniciativa a celý scénář patří do PR 1E. Nyní se neukládá uživatelská cookie jako autorita vykonavatele a nevyrábí se fiktivní ID běhu.

## Návaznost PR 1D

Nové účinky používají skutečný omezený PostgreSQL LOGIN a claim s run/instance/generací a náhodným dokladem. SQL adapter ověřuje fence uvnitř transakce, potvrzuje binding, pokus a runtime audit společně s původním účinkem. Nový execution bez runtime vazby DB odmítne; historické výsledky zůstávají NULL a jejich historie se nepřepisuje. Restart čte atomický checkpoint a samostatný receipt bez požadavku na zaniklý lease. Ban/demotion blokuje i receipt. Integrační a browser testy používají omezený LOGIN, WeakMap jen unit fake store. Aktuální postup a výsledky jsou v [RUNTIME.md](RUNTIME.md) a [PR1D_REVIEW.md](PR1D_REVIEW.md).

## Autorizační kontrakt

Aplikace ověří interního volajícího, pak SQL adapter pod zámkem vlastníka ověří aktivního admina. Načte aktuální autoritativní záznamy a zkontroluje shodu vlastníka, zdroje/verze, grantu a přesné žádosti. Název a datum pocházejí pouze z uloženého záměru; vykonání nevolá přípravu a nepracuje s novým modelem či dalšími vstupy.

Nový účinek vyžaduje aktuální nejnovější revizi, `tasks.create` v podporované verzi 1, `local.tasks`, publikum `owner`, původ `assistant`, účel `create_private_school_task`, oba scopes grantu, `approvalRequired = true`, `maxEffects = 1`, neodvolaný zdroj i grant a současná práva `readable`, `draftAllowed`, `createAllowed`. Žádost musí být approved, nenahrazená, neodvolaná a neexpirovaná. Platný souhlas nenahrazuje chybějící práva.

Přepočtený hash neměnného záměru musí souhlasit s uloženým a očekávaným hashem. Protože encoding používá pevné konstanty operace, skutečné sloupce operace, verze, publika, destinace a původu se kontrolují také explicitně. Normalizace nesmí změnit uložené parametry. `eligible` z přehledu ani `tasks.draft` allow nejsou oprávněním vykonat.

## Transakce a výsledek

`schoolTaskTransaction` používá READ COMMITTED, nejprve `user FOR UPDATE`, pak případně ověření interaktivní session pomocí `FOR SHARE`. PR 1B používá stejný přenesený helper; kromě explicitního určení již předpokládané izolace se jeho postup nezměnil. Všechny aplikační mutace autority musejí dodržovat stejné pořadí zámků.

Vykonání po owner lock načte přesný záměr a případný výsledek. Existující výsledek stejné žádosti vrátí jako `replayed`; jiná verze stejného návrhu je konflikt. Před novým účinkem provede všechny aktuální kontroly. Deadline porovnává přímo v PostgreSQL přes `clock_timestamp()`, po čekání na zámek a znovu po zápisech.

V jedné transakci vznikne:

1. `task` s `idempotencyScope = school_task_proposal` a klíčem `proposalId`;
2. neměnný `schoolTaskExecution` spojující vlastníka, zdroj, návrh, grant, žádost, úkol a aplikaci;
3. pravdivý `taskAuditEvent`;
4. `authorityAuditEvent` typu `execution.succeeded` se stejnou korelací.

UNIQUE na proposalId i grantId v tabulce výsledků představuje atomické čerpání nejvýše jednoho účinku. Není zde oddělený čítač, který by mohl nesouhlasit s výsledkem. Složené FK brání nejen cizímu vlastníkovi, ale také spojení nesouvisejících objektů stejného vlastníka. Podmíněná CHECK omezení explicitně ošetřují NULL kombinace auditu.

Odložené constraint triggery nedovolí potvrdit delegovaný úkol/výsledek bez obou správných auditů, odpovídajícího namespace/klíče a přesných parametrů záměru. DB guard navíc kontroluje aktuální autoritu při INSERT výsledku. Aplikace vynutí odložené kontroly před posledním ověřením deadline. Na tomto finálním bodě musí autorita ještě platit; nelze garantovat, že samotné fyzické dokončení COMMIT nepřekročí deadline o dobu jeho zpracování.

Pokud během zápisů vyprší platnost, savepoint vrátí všechny části účinku a potvrdí pouze `execution.denied`. Selhání úložiště nebo auditu vrací celou transakci zpět, pokud COMMIT ještě nebyl potvrzen. Neznámá/cizí identita má pevné odmítnutí bez úniku údajů; známé vlastní odmítnutí eviduje pevný důvod conflict/authority_expired.

### Nejednoznačný COMMIT

Chyba spojení při COMMIT **neznamená, že účinek nenastal**. Služba vrátí `unavailable`, nikdy výrok o jistém neprovedení. Volající musí opakovat stejnou žádost a hash; nevytvářet nový grant, návrh ani klíč.

Pokud se COMMIT nepotvrdil, identický retry může vytvořit účinek při stále platné autoritě. Pokud se potvrdil, vrátí původní ID výsledku/úkolu a čas, i když mezitím grant/request expiroval nebo byl zdroj/grant odvolán. Tato cesta je čtením potvrzení bez obsahu zdroje a znovu ověřuje identitu, vlastníka a přesnou vazbu. Ban či odebrání role blokují i toto čtení. Retry nepřidává audit úspěchu ani nečerpá další účinek. PR 1D doplňuje omezené retry a obnovu přes trvalý checkpoint; potvrzení po restartu čte samostatná receipt cesta podle [RUNTIME.md](RUNTIME.md).

## Revokace a UI

Revokace potvrzená před získáním owner lock zabrání novému účinku. Pokud se účinek potvrdil první, withdrawal vrátí `already_executed`; rozhodnutí a historický čas zůstanou zachované a DB odmítne dodatečně nastavit withdrawnAt. Revokace zdroje či grantu je nadále dostupná.

Podle schváleného rozsahu revokace nemaže ani neskrývá již vytvořený soukromý úkol. Přehled schvalování nadále skryje podklad a název/termín návrhu, jehož zdroj byl odvolán. Retence a mazání odvozenin nejsou součástí PR 1C.

`/approvals` zobrazuje potvrzený výsledek, čas a odkaz na úkol, bez tlačítka vykonání. Dokončené žádosti patří do nejvýše 100 uzavřených záznamů; čekající a dosud odvolatelné žádosti zůstávají dostupné bez tohoto omezení. Přehled neznamená úplnou historii ani retenční politiku. Odkaz na starší úkol může mířit mimo posledních 100 položek task seznamu; identita výsledku zůstává zobrazena.

Task audit rozlišuje `actorKind=user`, přímý příkaz a nulovou žádost od `actorKind=application`, nulového actorId, `delegated_grant` a konkrétní žádosti/výsledku. Vlastník se při čtení auditu ověřuje přes `task.ownerId`, ne přes identitu vykonavatele. Původ assistant a přesná provenience jsou odvozeny z neměnných vazeb. Obsah se neduplikuje do auditu ani logů.

## Migrace a kompatibilita

`0004-school-task-execution.sql` používá existující runner. `0001`–`0003`, jejich checksumy, task parametry a historické auditní hodnoty se nepřepisují. Přidané sloupce mají jednoznačné historické defaulty; dosavadní NULL `actionRequestId` se převede na UUID. Přímé API/formulář a původní task fingerprint zůstávají stejné.

Změní se SQL conflict target na `(ownerId, idempotencyScope, idempotencyKey)`. Stejné UUID přímého příkazu a delegovaného návrhu nemůže sloučit jejich účinky. **Starý aplikační checkout není kompatibilní s novým conflict targetem.** Při případném schváleném provozním upgradu zastavit staré procesy, ověřit zálohu, migrovat a spustit odpovídající novou verzi; nepoužívat smíšený rolling upgrade. Runtime migrace neprovádí.

Návrat probíhá obnovou předmigrační zálohy do oddělené DB s odpovídajícím checkoutem. Nevytváří se automatický down, nemaže se historie ani výsledek kvůli uvolnění grantu. Obnova zálohy po migraci musí zachovat všechny vazby, oba audity, triggery a migrační historii. Privilegovaný správce DB může ochrany odstranit; nejde o ochranu před správcem nebo libovolným přímým administrátorským SQL mimo zamykací protokol.

## Ověření

Pouze explicitní izolované `TEST_DATABASE_URL`, náhodná schémata a syntetická data podle [AUTHENTICATION.md](AUTHENTICATION.md). Spustit `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:integration`, `npm run test:e2e`.

Nejrizikovější scénáře jsou revokace versus zápis v obou pořadích, expirace během prokázaného čekání na owner lock i audit, rollback každého zápisu, ztracené potvrzení COMMIT před/po skutečném potvrzení a retry po revokaci/expiraci. SQL testy kontrolují vazby, NULL kombinace, úplnost, neměnnost a zachování historických dat. Browser suite schválí návrh přes skutečné UI; účinek poté vyvolá proces izolovaného testu přes interní službu, nikoli testovací HTTP endpoint.

### Doložené lokální ověření — 21. 11. 2026

Node 26.13.0, PostgreSQL 17.12 z připnutého image v samostatném kontejneru `logos-pr1c-test` na loopback portu 55434 s tmpfs. Náhodné přístupy zůstaly pouze v dočasném souboru 0600 a prostředí procesů; každá sada používala vlastní náhodné schéma. Žádná skutečná data ani běžný databázový cíl nebyly použity.

- `npm test`: 32 doménových a 14 auth/aplikačních testů prošlo.
- `npm run test:integration`: 90 testů prošlo, včetně regresí PR 1A/1B, upgradů z auth/task/approval schématu, rollbacku DDL, SQL kontrol práv a vazeb, limitu historie a nejasného COMMIT.
- `npm run test:e2e`: všech 26 testů prošlo na desktopovém i mobilním viewportu s připnutým Chromium 158.0.8127.18 (Playwright v1254).
- Typecheck, lint a produkční build prošly. Lokální dokumentační odkazy a `git diff --check` prošly; původní migrace a jejich obsah se nezměnily.
- Samostatný `pg_dump -Fc` a `pg_restore --exit-on-error --no-owner` do nové dočasné `_test` databáze zachoval všech 12 relevantních tabulek včetně účtu/session, historie migrací, přesných záměrů, výsledku a auditů. Opakování migrací i vykonání v obnovené DB bylo idempotentní; odmítnutí přepisu auditů/výsledku a pozdního withdrawal zůstalo funkční. Testovací schéma i obnovovací databáze byly odstraněny.

První browserový běh selhal kvůli chybějícímu browseru; připnutý browser byl následně nainstalován. Další běh odhalil závod původního testu obnovy session: navigace mohla přerušit první HTTP odpověď po umělém zestárnutí session. Test nyní před úpravou fixture čeká na dokončení prvního HTTP čtení; kontrola DB i skutečného prodloužení cookie zůstala zachovaná. Cílených 10 opakování a následná celá sada prošly. Nové souběžné testy explicitně obnovují snapshot statistických pohledů při čekání na blokující PID; výsledky nejsou založeny pouze na sleepu nebo paralelním spuštění.

Provedena vlastní kontrola celého diffu, autorizačních vstupů, SQL vazeb, NULL kombinací, časové hranice, rollbacku a UI tvrzení. Nejde o nezávislé review. Nesouvisející `apps/web/next-env.d.ts` byl po generování Next typů obnoven do původního rozpracovaného stavu a není součástí commitů.

Lokální Node 24, skutečný iPhone/Safari a vzdálené CI nebyly ověřeny. Závislosti ani lockfile se nemění; nový dependency audit nebyl prováděn. Neproběhl push, otevření PR, merge, nasazení, migrace reálných dat ani volání modelového API. Přenos do provozu vyžaduje odpovídající checkout, žádné současné staré procesy a gates z bezpečnostní/auth dokumentace.
