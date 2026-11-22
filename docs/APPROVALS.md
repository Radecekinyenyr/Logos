# PR 1B — trvalý záměr a rozhodnutí

Implementováno pro jediný scénář: jedna verze syntetické školní zprávy → návrh vlastního soukromého místního úkolu → ověřené rozhodnutí. Schválení **nevytváří úkol**. PR 1D připojuje autentizovaný background vstup a frontu s místním fake; skutečné modelové API není připojeno. PR 1C doplňuje pouze interní syntetické [vykonání](EXECUTION.md); schvalovací operace sama účinek nezapisuje, ale připojený běh může po schválení pokračovat. Přímé úkoly podle [TASKS.md](TASKS.md) se nemění.

## Autoritativní zdroj práv

`schoolTaskSource` je autoritativní serverový záznam konkrétní verze syntetického obsahu. Unikátní `(ownerId, ref, version)` určuje identitu; tělo a příznaky `readable`, `draftAllowed`, `createAllowed` jsou neměnné. Čtení, příprava odvozeniny a její uložení jako úkol jsou oddělené podmínky. Odvolání nastaví `revokedAt` nevratně a zastaví další použití. Opětovná registrace stejné verze stav neobnoví; jiný obsah pod stejnou verzí je konflikt.

Registrace je důvěryhodný interní vstup adaptéru, nyní volaný výhradně syntetickými testy. Není dostupná jako HTTP endpoint ani Server Action. Uživatelské formuláře ani model nemohou zadat příznaky práv, obsah zdroje či jeho verzi. Žádné zdroje se automaticky neseedují do běžné databáze. Budoucí ingest musí ověřit identitu původu a nesmí vyrábět nové verze či reference jen kvůli obejití předchozího rozhodnutí. Reálné zdroje mají samostatné bezpečnostní a provozní podmínky.

Revokace zdroje je ověřený příkaz vlastníka. Zastaví použití všech jeho grantů a návrhů nad touto verzí. Seznam pak nezobrazuje tělo ani odvozený název/termín; již doručený obsah nelze prohlížeči zpětně odebrat. Snapshoty v záměru ani klientská data nenahrazují aktuální DB stav.

## Grant, návrh a rozhodnutí

`schoolTaskGrant` vydává čerstvě ověřený operátor pro vlastní zdroj. Neměnný rozsah povoluje dvě odlišné věci:

- `tasks.draft` pro `prepare_school_task_draft`: přípravu soukromého místního návrhu.
- Podmíněné `tasks.create` pro `create_private_school_task`: nejvýše jeden soukromý místní úkol, výhradně po schválení přesné verze. Žádné sdílení, automatické následky, kalendář nebo předání modelovému poskytovateli.

Nejde o tiché rozšíření draftového grantu PR 1A. Nový grant vzniká samostatným explicitním uživatelským úkonem s popisem obou rozsahů. Starý doménový kontrakt PR 1A dostává pouze projekci přípravného rozsahu. Platnost nového grantu je pevně 24 hodin; žádost platí nejvýše hodinu a nikdy za expiraci grantu. Jde o konzervativní výchozí nastavení tohoto syntetického scénáře, nikoli obecnou politiku budoucích integrací. Revokace je nevratná. Retry stejného `(ownerId, idempotencyKey)` vrací původní grant včetně jeho případné revokace; jiný zdroj se stejným klíčem je konflikt.

`schoolTaskProposal` má stabilní logickou identitu `(ownerId, sourceId, create_private_school_task)`. Protože `sourceId` má vlastní unikátní vazbu na `(ownerId, ref, version)`, změna UUID přípravy, názvu, data nebo grantu nevytvoří nový logický návrh. První scénář má **jeden slot povinnosti na jednu verzi zprávy**; více povinností v jedné zprávě je budoucí rozšíření vyžadující nový kontrakt.

`schoolTaskIntent` je neměnná verze zamýšleného `tasks.create`. Obsahuje normalizovaný název a datum, vlastníka, grant, zdroj, logický návrh, pořadí verze, verzi operace, destinaci, publikum a původ `assistant`. Hash vzniká na serveru z pevně uspořádané reprezentace v core; zahrnuje také účel a přesnou verzi zdroje. Je kontrolou shody, nikoli nositelem autority. Zdrojové vazby představují úplný manifest jednoho vstupu; nepřebírají se z modelových citací.

Stejné parametry a grant vracejí původní verzi. Odlišné parametry čekajícího platného návrhu vytvoří novou verzi a atomicky zruší starou žádost. Po rozhodnutí, odvolání souhlasu nebo expiraci se stejný logický návrh automaticky neotevírá. Identický retry může vrátit historické ID, ale nemění rozhodnutí ani jeho použitelnost. Zamítnutí blokuje i přípravu s novým grantem. UI pro výslovné znovuotevření není součástí PR 1B; skutečná nová verze podkladu má samostatnou identitu. Názvy se nepoužívají pro deduplikaci nezávislých zdrojů.

`ActionRequest` je nyní přesný kontrakt žádosti. `schoolTaskRequest.id` je zároveň FK na konkrétní verzi záměru. Rozhodující uživatel je vždy vlastník a je zaznamenán auditem. Změna rozhodnutí není povolená. Souhlas lze před účinkem nevratně odvolat přes `withdrawnAt`; `decision = approved` a původní `decidedAt` zůstávají zachované. Odvolání funguje i po expiraci nebo revokaci grantu. Opakované odvolání je idempotentní. Příznak `eligible` v přehledu je pouze aktuální informace, **nikoli oprávnění použitelné pro vykonání**.

## Transakce, souběh a audit

Každá mutace tohoto modulu nejprve zamkne řádek vlastníka v `user` přes `FOR UPDATE`, ověří aktivní operátorskou roli a teprve poté čte grant, zdroj a žádost. Interaktivní služba nejprve ověří Better Auth session a přesný origin; adaptér po získání zámku znovu kontroluje existenci, vlastníka a expiraci této serverem ověřené session a drží její sdílený zámek. Formulář nesmí dodat session ID.

Stejný zámek používá registrace zdroje, vydání/revokace grantu, revokace zdroje, uložení nové verze i rozhodnutí/odvolání. Pro malý scénář je serializace podle vlastníka záměrně jednodušší než několik druhů jemných zámků. Samostatní vlastníci se navzájem neblokují. Přímé úkoly a existující auth si zachovávají své vstupy. Žádná transakce nezůstává otevřená při přípravě obsahu; po návratu proběhne další kontrola uvnitř transakce ukládání.

Čas pro rozhodnutí se získává pomocí `clock_timestamp()` po čekání na zámek. Čas začátku transakce by dovolil použít již expirované pověření. Revokace potvrzená před získáním zámku schválení zabrání. Pokud se nejprve potvrdilo schválení, revokace následně zneplatní jeho použití. Stejné rozhodnutí lze bezpečně opakovat po ztracené odpovědi; odlišné rozhodnutí pro stejnou žádost je konflikt. Zastaralý hash nebo zrušená verze se odmítají.

Změna a její `authorityAuditEvent` sdílejí transakci. Výpadek auditu vrací změnu zpět. Relevantní odmítnutí známé vlastní žádosti mají pevný důvod `conflict` nebo `authority_expired` a audit se potvrdí před vrácením odmítnutí. Neznámá/cizí identita se neprozrazuje. Nejde o audit každého neplatného vstupu nebo přihlášení. Události nenesou obsah zprávy, název úkolu, credentials ani modelový chain-of-thought. `subjectId` odkazuje podle typu události na zdroj, grant nebo žádost; záměr obsahuje FK pro celé související vazby.

Audit a záměry mají ochranu proti UPDATE/DELETE/TRUNCATE; rozsah zdroje a grantu i historické rozhodnutí chrání triggery. Složené FK brání vazbám mezi vlastníky. Tyto ochrany nejsou obranou proti privilegovanému správci DB. Všechny budoucí aplikační zápisy do těchto tabulek musejí respektovat společný zámek; přímé administrátorské SQL není běžná aplikační cesta.

## Moduly a UI

Čistá pravidla jsou v `packages/core/src/approvals.ts`; interaktivní autentizace v `application/approvals.ts`; interní koordinace PR 1A a perzistence v `application/school-task-preparation.ts`; SQL v `adapters/postgres-approvals.ts`. Webová composition zpřístupňuje pouze interaktivní modul s `server-only`. PR 1D připojuje přípravu ve vlastním autentizovaném workeru; interní producent nemá HTTP export ani autentizační výjimku.

Stránka `/approvals` ukazuje přesnou verzi, původní podklad, účel, účinek, termín, publikum, platnost, stav a historii. Obsah se escapuje. Vlastník může udělit/odvolat pověření, odvolat použití zdroje, schválit/zamítnout a odvolat již udělený souhlas. Bez interně registrovaných syntetických zdrojů zůstává přehled prázdný. UI rozlišuje návrh bez účinku a potvrzený výsledek PR 1C; běhy PR 1D mají samostatné pause/resume/cancel ovládání podle [RUNTIME.md](RUNTIME.md).

Limit historie nesmí skrýt ovládání aktivních záznamů. Přehled proto vrací všechny neodvolané zdroje a granty a všechny žádosti, které nejsou zamítnuté, nahrazené ani s odvolaným souhlasem. Zahrnuje i schválené žádosti s dosud neodvolaným souhlasem, pokud ještě nebyl potvrzen účinek. Dokončené žádosti patří do uzavřené historie. Expirace ani odvolání souvisejícího zdroje/grantu samy o sobě záznam z tohoto přehledu neodstraňují; stále dostupná revokace či odvolání souhlasu neobnovují jeho použitelnost.

Ke každému seznamu se přidává nejvýše 100 uzavřených záznamů: odvolané zdroje podle času odvolání a ID; odvolané granty a zamítnuté/nahrazené žádosti či žádosti s odvolaným souhlasem nebo dokončeným účinkem podle času vytvoření a ID. Seznam zdrojů navíc vždy zahrnuje rodiče všech zobrazených grantů a žádostí, aby grant nezmizel z vnořeného UI a návrhu nechyběl podklad. Odvolaný či nečitelný obsah přitom zůstává skrytý. Všechny části výběru jsou omezené na ověřeného vlastníka. Auditní přehled zůstává omezen na 100 nejnovějších událostí. Nejde o úplný prohlížeč historie; počet neuzavřených záznamů nyní není zastropován. Případné budoucí stránkování musí zachovat dostupnost všech těchto záznamů i vazeb.

## Migrace, retence a PR 1C

`0003-approvals.sql` je nová migrace přes existující `auth:migrate`. Historické `0001` a `0002` ani task audit se nemění. Testy ověřují fresh/repeat/concurrent migraci, upgrade s existujícími úkoly a auditem i zachování auth dat/checksumů. Runtime migrace nespouští. Návrat vyžaduje obnovu předmigrační zálohy do oddělené DB a odpovídající checkout; žádný automatický down.

Syntetické záznamy se automaticky nemažou. Omezení zobrazené uzavřené historie není retence. Reálná data a vzdálený provoz vyžadují gates z [SECURITY.md](SECURITY.md) a [AUTHENTICATION.md](AUTHENTICATION.md), včetně otestované obnovy a procesu odstranění dat.

PR 1C ve **stejné transakci pod zámkem vlastníka** znovu ověřuje aktuální autoritu a neodvolaný souhlas, zajišťuje nejvýše jeden účinek na logický návrh napříč verzemi/granty a vytváří úkol, pravdivý task audit a výsledek. Neměnný výsledek atomicky čerpá `maxEffects = 1`. Odvolání souhlasu po dokončení vrátí `already_executed` a historický souhlas zachová. Před dokončením funguje i po revokaci/expiraci stejně jako v PR 1B. Přesný algoritmus, nové DB invarianty, retry po nejasném COMMIT a rozsah dostupnosti popisuje [EXECUTION.md](EXECUTION.md).

## Ověření

`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:integration`, `npm run test:e2e`. Pouze izolované `TEST_DATABASE_URL`; příprava v [AUTHENTICATION.md](AUTHENTICATION.md).

Negativní scénáře zahrnují chybějící/cizí/revokovanou session, roli a ban, origin, podvrženou autoritu, chybějící práva zdroje, změnu při přípravě, neměnnost, revokaci před/po rozhodnutí, souběh rozhodnutí a revokace, expiraci během čekání na zámek, sticky zamítnutí i s novým grantem, odvolání souhlasu, rollback auditu a zákaz zápisu úkolu. Browser scénáře na desktopovém a mobilním viewportu ověřují udělení grantu, přesný obsah, ztracenou odpověď s retry, odvolání souhlasu, revokaci session a skrytí obsahu po revokaci zdroje.

### Doložené lokální ověření po opravě limitů přehledu — 19. 11. 2026

Node 24.22.1, izolovaný PostgreSQL 17.12 v dokumentovaném dočasném kontejneru na loopback portu 55432, syntetická data a náhodná vlastní schémata.

- `npm test`: 30 doménových a 12 auth/aplikačních testů prošlo, včetně nezměněné regrese PR 1A.
- `npm run test:integration`: 68 testů prošlo, včetně souběhu, expirace během prokázaného čekání na zámek, rollbacku auditu a upgrade zachovávajícího původní data/checksumy.
- `npm run test:e2e`: 24 testů prošlo v desktopovém i mobilním viewportu. Použit systémový Chromium 156.0.8078.79 přes dokumentovaný `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; při původním ověření bylo stažení připnutého Playwright prohlížeče odmítnuto HTTP 403. Skutečný iPhone/Safari nebyl ověřen.
- Nové regrese ověřují více než 100 otevřených záznamů, více než 100 uzavřených záznamů i nahrazených revizí, izolaci vlastníků, individuální revokaci staršího grantu, dostupnost starších žádostí a zachování souvisejících odvolaných zdrojů při skrytém obsahu. Dva integrační scénáře před opravou reprodukovaly ztrátu dostupnosti; po opravě prošly. Browser ověřil skutečné ovládání staršího grantu, zdroje, čekající žádosti i souhlasu nad limitem 100.
- Typecheck, lint, produkční build a `npm audit --audit-level=moderate` prošly (0 zranitelností). Závislosti ani lockfile se neměnily; `npm ci` použilo pracovní cache, protože výchozí cache nebyla zapisovatelná.
- Provedena vlastní kontrola celého diffu, lokálních dokumentačních odkazů a `git diff --check`. Vlastní kontrola nenahrazuje nezávislé review. Lokální Node 26 a připnutý browser jsou ponechány CI; výsledek CI se ověřuje pro konkrétní commit v PR.

Neproběhla migrace skutečných dat, produkční nasazení, připojení osobních služeb ani volání modelového API. Samostatný nový test `pg_dump`/`pg_restore` nebyl součástí tohoto ověření; před reálnými daty platí požadavek obnovitelné a ověřené zálohy.
