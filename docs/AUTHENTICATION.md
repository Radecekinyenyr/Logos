# LOGOS — autentizační základ

Ověřeno lokálně nad syntetickými účty a izolovaným PostgreSQL. Aplikace umožňuje místní úkoly a jejich audit; PR 1B navíc přidává úzké syntetické schvalování podle [APPROVALS.md](APPROVALS.md); ostatní produktové obrazovky zůstávají demo; veřejné nasazení a připojení osobních služeb nejsou součástí tohoto PR.

## Hranice implementace

- Better Auth **1.7.23** a jeho CLI **1.7.23**, PostgreSQL 17, Argon2id (64 MiB, 3 průchody, paralelismus 1). Knihovna i CLI jsou připnuté; změna verze vyžaduje kontrolu migrace a regresní testy.
- Veřejná registrace je zakázaná. Prvního operátora s rolí `admin` vytváří lokální důvěryhodné CLI. Admin HTTP API používá oprávnění knihovny; běžný účet nemůže sám změnit svou roli.
- Každá chráněná stránka, workspace layout, TV demo a privátní API znovu ověřují session v DB a přesnou roli `admin`. Budoucí datové služby a mutace musí tuto kontrolu provádět také; layout ani klientské UI nejsou autorizační hranice.
- Zakázaný účet nemůže použít ani dříve vydanou session na stránkách nebo autentizačních/admin API. Odhlášení zůstává povolené. Revokace, expirace a odebrání role se projeví při následujícím serverovém požadavku. Již zobrazená data prohlížeči zpětně odebrat nelze.
- Session platí 7 dní, po 1 dni může být obnovena. Serverové čtení neobnovuje DB bez doručení cookie; `SessionSync` provádí obnovu přes HTTP `get-session` a reaguje na odhlášení. Cookie cache je vypnutá.
- Cookies jsou host-only, `HttpOnly`, `SameSite=Lax`, při HTTPS také `Secure`. HTTP je povoleno pouze pro přesný loopback host. URL nesmí obsahovat přístupy, cestu, query ani fragment. CSRF/origin a callback kontroly zajišťuje knihovna.
- Přihlášení má **společný databázový limit 5 pokusů za 60 sekund**, ostatní endpointy výchozí limit 100/60 s plus přísnější pravidla knihovny. Počítají se i úspěšné pokusy. Hlavičky klientské IP se nepovažují za důvěryhodné, proto jejich změna limit neobejde. To je konzervativní výchozí nastavení pro současnou instalaci s jedním operátorem; jiný klient může vyčerpat společný limit. Před víceuživatelským provozem navrhnout důvěryhodný ingress a per-account/per-IP pravidla. Nezapínat `disableIpTracking`.
- Logy poskytovatele jsou redukované na pevné značky bez zpráv, URL, přihlašovacích údajů a DB chyb. Jde o provozní signál, nikoliv plný bezpečnostní audit. Telemetrie Better Auth je vypnutá.

## Background identita — PR 1D

Současné guardy a session pravidla zůstávají pro interaktivní vstupy. Worker nesmí používat dlouhodobě uloženou cookie operátora ani předstírat přímý příkaz. Jeho aplikační vstup ověřuje identitu runtime, vlastníka a stav účtu, identitu běhu, explicitní účel a platné serverové pověření. Better Auth session sama není delegovaný grant; role admin neuděluje autonomnímu modelu neomezené pravomoci.

Zákaz účtu, odvolání grantu a odpojení konektoru musí zablokovat další účinky. Pro PR 1D uživatel zvolil oddělení: logout ruší pouze interaktivní session, běhy pokračují v platném pověření; samostatné ovládání na `/approvals` umožní pozastavení, pokračování a zrušení. Jde o implementované chování syntetického runtime PR 1D, nikoli změnu nynějšího logoutu či výjimku z autorizace. Rozhodnutí zaznamenává [ADR-016](DECISIONS.md#adr-016--malé-společné-runtime-jádro-a-konkrétní-doménové-adaptéry); výchozí návrh identity workeru a omezené DB role popisuje [plán PR 1D](PR1D_PLAN.md). Cílová pravidla jsou v [SECURITY.md](SECURITY.md), návrh běhů v [INTELLIGENCE.md](INTELLIGENCE.md).

## Lokální příprava

Vyžaduje Node.js 24 nebo 26, npm a PostgreSQL 17. Z kořene:

```sh
npm ci
cp .env.example apps/web/.env.local
```

Do `apps/web/.env.local` nastav lokální `DATABASE_URL`, `BETTER_AUTH_URL=http://127.0.0.1:3000` a náhodný `BETTER_AUTH_SECRET` (alespoň 32 znaků; například `openssl rand -base64 48`). Hodnoty necommituj ani nevkládej do sdílených logů. K testování používej pouze syntetické adresy z `example.invalid`.

```sh
npm run auth:migrate -w @logos/web
npm run auth:check -w @logos/web
npm run auth:create-admin -w @logos/web
```

Po migraci `0005` a před spuštěním webu dokonči oddělený provisioning podle [RUNTIME.md](RUNTIME.md). Migrační účet nepoužívej pro web ani worker; samotná migrace principaly nezaregistruje.

CLI se zeptá na e-mail a heslo; heslo nedávej do argumentů příkazu. `auth-cli.ts` načítá stejnou konfiguraci jako aplikace, bez Next runtime. CLI může zobrazit e-mail vytvořeného účtu, proto jeho výstup nesdílej. Běžné rozhraní neumožňuje veřejnou registraci.

```sh
npm run dev -w @logos/web -- --hostname 127.0.0.1
```

Otevři `http://127.0.0.1:3000/login`. HTTP mimo loopback konfigurace odmítne. Žádný veřejný port ani deployment není pro tento postup potřeba.

## Verzované migrace a obnova

`apps/web/migrations/0001-auth.sql` je vygenerována a ověřena vůči instalované verzi Better Auth. Obsahuje User, Session, Account, Verification a RateLimit včetně unikátních omezení, FK a indexů poskytovatele. Role vlastní aplikace v DB mají mít jen potřebná oprávnění; migrace mohou běžet pod odděleným migračním účtem.

Příkaz `auth:migrate` nyní aplikuje také navazující `0002-tasks.sql`, `0003-approvals.sql`, `0004-school-task-execution.sql` a `0005-runtime.sql`; historický název příkazu a tabulky `logosAuthMigration` zůstává kvůli kompatibilitě zachován. Uživatelský účet s úkoly/auditem nelze odstranit; vazby v DB odmítnou i odstranění přes auth API. Obnova přístupu se musí řešit bez mazání těchto účtů. Podrobnosti v [TASKS.md](TASKS.md).

Runner používá jednu transakci, advisory lock a historii `logosAuthMigration` s SHA256. Opakování je beze změn a paralelní spuštění je serializováno. Změněnou nebo neznámou historii odmítne. Runtime webu migrace automaticky neprovádí. PR 1D navíc vyžaduje explicitní provisioning principalů a owner-lock funkce podle [RUNTIME.md](RUNTIME.md); bez něj nové chráněné zápisy selžou uzavřeně.

**Existující tabulky vytvořené původním `auth migrate` bez historie runner automaticky nepřevezme.** Před importem existující DB pořiď a ověř zálohu, porovnej schéma a data a připrav explicitní revizovaný přechod. Migrace se ověřují na čerstvé databázi i při přechodu z verzovaného auth schématu na úkoly; žádná existující uživatelská databáze nebyla změněna. Applied SQL soubory se neupravují, změny přidávají nové migrace. Destruktivní automatický down není poskytován; návrat probíhá obnovou zálohy a odpovídající verze aplikace.

Ztráta `BETTER_AUTH_SECRET` nebo jeho výměna zneplatní podepsané cookies a vyžádá nové přihlášení. Ztrátu hesla zatím řeší pouze důvěryhodná správa databáze/obnova instalace; veřejný e-mailový reset, ověřování e-mailu, MFA a uživatelská správa obnovy nejsou dokončené. Nepovažuj CLI vytvoření dalšího admina za revokaci původních účtů či session.

## Izolovaná testovací DB

`compose.test.yml` používá PostgreSQL 17.12 s připnutým digestem, loopback port **55432**, náhodné heslo a **tmpfs**. Zastavení kontejneru jeho data odstraní. Nevkládej sem žádná reálná data; nejde o vývojovou ani produkční databázi.

```sh
export LOGOS_TEST_DB_PASSWORD="$(openssl rand -hex 24)"
docker compose -f compose.test.yml up -d --wait
export TEST_DATABASE_URL="postgresql://logos_test:${LOGOS_TEST_DB_PASSWORD}@127.0.0.1:55432/logos_auth_test"
export DATABASE_URL="$TEST_DATABASE_URL"
export BETTER_AUTH_URL=http://127.0.0.1:3000
export BETTER_AUTH_SECRET="$(openssl rand -hex 48)"
```

Test helper přijímá pouze explicitní `TEST_DATABASE_URL`, loopback host a název DB končící `_test`, bez query/fragmentu. Každý běh vytvoří náhodné vlastní schéma a po testu je odstraní. Nikdy nepoužívá běžné `DATABASE_URL` jako náhradní testovací cíl.

```sh
npm ci
npm test
npm run auth:migrate -w @logos/web
npm run auth:migrate -w @logos/web
npm run worker:build -w @logos/web
export LOGOS_TEST_PG_CONTAINER=logos-auth-review-test
npm run test:integration
npm run typecheck
npm run lint
npm run build
npx --no-install playwright install chromium
npm run test:e2e
npm audit --audit-level=moderate
docker compose -f compose.test.yml down
```

Pro předinstalovaný Chromium lze nastavit `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Browser suite spouští vlastní produkční Next server pouze na `127.0.0.1:3000`, odmítá převzít existující server a používá další izolované DB schéma. Náhodné přístupy jsou jen v dočasném souboru s oprávněním 0600, po ukončení odstraněném. Traces, screenshoty a videa s formulářovými hodnotami se neukládají.

`npm test` zahrnuje doménové, auth a aplikační task unit testy. Task integrace pokrývají autorizaci, izolaci vlastníků, souběh, retry, atomický audit a zákaz přepisu auditu; migrační test ověřuje upgrade z původního auth schématu se zachováním účtů i sessions. Browser testy navíc ověřují vytvoření úkolu, ztracenou odpověď a opakování i revokaci při odeslání formuláře. Integrační testy ověřují skutečné API knihovny, databázové session, neúspěšné přihlášení, zákaz registrace a eskalace role, CSRF, zakázané účty, cookie atributy, revokaci, expiraci, podvržení IP, souběžný limit a chyby úložiště. Migrační testy kontrolují fresh/repeat/concurrent běh, uchování dat, checksum a rollback při nesouladu. Browser testy běží na desktopu i mobilu a pokrývají formulář, odhlášení, HTTP obnovu cookie a přístup po revokaci při RSC navigaci.

CI provádí tyto kontroly na Node 24 a 26 s vlastní PostgreSQL službou. Anonymní `auth:smoke` zůstává pomocnou kontrolou nad lokálně běžící aplikací; nenahrazuje integrační a browser testy.

## Zbývající provozní hranice

Před reálnými daty či vzdáleným provozem: obnovitelná a ověřená záloha, proces obnovy přístupu, TLS/VPN, monitoring a incident response, retence session/auditu a policy pro konkrétní zdroje. TV je stále chráněné admin demo, nikoli samostatný read-only účet. Obecný audit mimo vytvoření místních úkolů, MFA a e-mailová obnova jsou samostatné následující kroky. DB obsahuje citlivé credential/session údaje a musí mít omezený přístup.

## Aktualizace závislostí

Root `overrides` dočasně nahrazuje pouze závislost `minimatch` pod `@typescript-eslint/typescript-estree` verzí 11.0.8 kvůli [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) v lintovacím řetězci. Starší nezasažená řada 3 se nemění. Používaná API `minimatch()`, `Minimatch`, `.match()` a `.pattern` zůstávají dostupná, Node 24/26 je podporovaný; změna je ověřena lintem, typecheckem a buildem. Override odstranit, až typescript-eslint přejde na opravenou řadu sám. Neprovádět automatické `npm audit fix --force` ani nevracet starší auth knihovnu kvůli návrhu na downgrade lintovacího nástroje.

ESLint zůstává na nejnovější řadě 9 podporované peer kontrakty současných Next/React lint pluginů. Přechod na řadu 10 vyžaduje sladit také tyto pluginy; audit výsledného lockfile je čistý.

## Návaznost PR 1C

Interní syntetické vykonání nepoužívá uloženou cookie a není dostupné ve webovém runtime. Stávající operátorské a session guardy platí pro UI a rozhodování. Testovací verifier PR 1C zůstává pouze u unit fake store; skutečné vykonání nyní ověřuje runtime/běh PR 1D. Migrace PR 1C mění task conflict target; vyžaduje odpovídající verzi aplikace bez souběhu starého checkoutu. Kontrakt, obnova a ověření jsou v [EXECUTION.md](EXECUTION.md).

## Návaznost PR 1D

Samostatný sestavený Node worker používá vlastní SCRAM LOGIN a kontroluje efektivní oprávnění včetně PUBLIC. Interaktivní služby zachovávají session/origin kontroly. Role, migrace, provozní postup, obnova a aktuální výsledky: [RUNTIME.md](RUNTIME.md), [PR1D_REVIEW.md](PR1D_REVIEW.md). Testy vytvářejí clusterové role pouze ve vyhrazeném dočasném PostgreSQL; neběží na sdíleném serveru. Historické výsledky testů níže/v ostatních kontraktech nejsou výsledkem PR 1D.
