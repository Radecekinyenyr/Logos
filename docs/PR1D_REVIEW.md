# PR 1D — implementace k nezávislé revizi

Navazující cílená revize z 23. 11. 2026 potvrdila a opravila dva P1 nálezy a jeden P2 nález. Aktuální opravy a výsledky jsou v [PR1D_SECURITY_REVIEW.md](PR1D_SECURITY_REVIEW.md); níže zůstává historický report původních tří commitů.

Datum: 22. 11. 2026. Výchozí `origin/main`: `44a1023` (sloučené PR #8). Větev: `feat/pr1d-autonomous-runtime`. Při zahájení byl strom čistý. Žádný push, PR, merge, nasazení ani migrace běžné DB.

## Dokončený rozsah

Společný lifecycle a PostgreSQL fronta, pokusy a rezervace, jeden slot, claim/renew/fencing, omezené retry, recovery, immutable runtime historie a pause/resume/cancel. Samostatný sestavený Node worker ověřuje skutečný LOGIN a minimální práva. Konkrétní školní binding zachovává zdroj/grant/request/hash/výsledek a nemění policy PR 1A–1C. Příprava i účinek mají atomické checkpointy. Existuje pouze deterministický místní fake a jeden syntetický školní scénář.

Přímé vytvoření úkolu bez dalšího schvalování, jeho namespace a audit zůstávají zachované. Worker tuto cestu nemůže použít. SQL allowlist podle `session_user` blokuje podvržené autorizační i task audity. Samostatné čtení receipt nezávisí na starém lease, zachovává výsledek po revokaci a odmítá zakázaného vlastníka.

## Změněné soubory a migrace

| Oblast | Soubory / odpovědnost |
|---|---|
| Core | `packages/core/src/runtime.ts`, export v `index.ts`, runtime vazba v `school-task-execution.ts`, `tests/runtime.test.mjs` |
| Společná aplikace | `apps/web/src/application/runtime.ts`, `runtime-controls.ts` |
| Společné SQL | `postgres-runtime.ts`, `postgres-runtime-transaction.ts`, `postgres-runtime-identity.ts`, `postgres-runtime-controls.ts` v `apps/web/src/adapters` |
| Školní adaptér | `application/school-task-run.ts`, stabilní ID v `school-task-preparation.ts`, `adapters/postgres-school-task-run.ts`, `fake-school-task-model.ts`; transakční extrakce z `postgres-approvals.ts`, fence/checkpoint v `postgres-school-task-execution.ts`, owner helper v `postgres-school-task-transaction.ts` |
| DB | Jediná nová migrace `apps/web/migrations/0005-runtime.sql`; registrace v `src/lib/auth-migrations.ts`. Obsah a checksumy `0001`–`0004` beze změn |
| Proces a provisioning | `src/runtime/{worker,composition,config}.ts`, `tsconfig.worker.json`, `scripts/runtime-role.sql`, `runtime-provision.ts`, skripty v `apps/web/package.json`, `.env.example` |
| UI | `src/lib/runtime-controls.ts`, `components/runtime-control.tsx`, `/approvals/page.tsx` a `actions.ts` |
| Testy | Nové `runtime-{service,identity-integration,integration,worker-process,restore}.test.ts`, helpery `runtime-{database,fixtures,process}.ts`; rozšířené migrace, PR 1C integrace a browser suite včetně serveru a oddělených credentials |
| Ověřovací konfigurace | `.github/workflows/verify.yml` (build workeru a PG klient pro restore na Node 24/26); ESLint ignoruje sestavené `dist` |
| Dokumentace | `RUNTIME.md`, tento report; stav a návaznosti v AGENTS, LOGOS, README, plánu PR 1D, ARCHITECTURE, INTELLIGENCE, SECURITY, DECISIONS, AUTHENTICATION, APPROVALS, EXECUTION, TASKS a ROADMAP |

`0005` vytváří čtyři společné tabulky, školní binding a malou provozní tabulku principalů. Přidává indexy, neměnnost, kontrolu rezervací, přechodů, úplnosti bindingu a účinku i guardy auditů. Historické execution dostanou nullable `runId`/generaci bez přepisu historie; nové účinky musejí mít platnou runtime vazbu a identitu skutečného workeru. Role a credentials se vytvářejí odděleně, ne během migrace.

## Bezpečná upřesnění plánu

- Lease je už při claimu omezen i deadlinem pokusu. Pětisekundový fake tedy nezíská třicet sekund k pozdnímu zápisu; renew vlastníka ani jeho doklad nesmí změnit.
- Pause/resume zachovává, zda běh čekal na původní schválení. Pokračování nečerpá execute pokus před rozhodnutím.
- Runtime historii zapisuje DB trigger, takže aplikační větev nemůže zapomenout audit přechodu. Rezervace navíc musí souhlasit se součty pokusů při COMMIT.
- Tabulka principalů je důvěryhodná provozní konfigurace pro `session_user`, nikoli další grantový systém. Worker ji pouze čte. Startup kontroluje i PUBLIC, obousměrná členství, vlastnictví a dostupné SECURITY DEFINER funkce.
- Obnova nepřebírá staré ACL. Explicitně se provisionují nové LOGINy s nezávislými credentials a staré claimy se auditovaně zneplatní před spuštěním workeru.
- Omezené role se ověřují skutečným přihlášením, také web v browser suite. Testovací proces workeru nedědí administrační ani webové credentials. Testovací producent přesně váže uloženou PR 1B žádost pro regresní testy účinku; v produkci není bypass, HTTP endpoint ani fixture přepínač.

## Doložené ověření

Pouze vyhrazený PostgreSQL 17.12 z připnutého image, tmpfs a loopback port 55435; náhodná schémata a role, syntetická data. Credentials generované za běhu, bez verzování či výpisu. Restore vytváří druhou náhodnou `_test` DB. Ověřeno lokálně na Node 24.22.1 a 26.13.0; pro každý běh samostatný sestavený worker. Po ověření nezůstala žádná testovací schémata, runtime role ani restore databáze; vlastní dočasný kontejner a jeho síť byly odstraněny.

| Kontrola | Výsledek |
|---|---|
| `npm ci` | Verzovaný lockfile použit, závislosti ani lockfile se nemění |
| `npm test` | 35 core + 19 aplikačních/auth testů |
| `npm run test:integration` | 112 testů včetně migrací, rolí, procesů, obnovy a regresí |
| `npm run typecheck` | Prošlo |
| `npm run lint` | Prošlo |
| `npm run build` | Next produkční build a samostatný worker prošly |
| `npm run test:e2e` | 28 testů, desktop a mobilní viewport |
| `npm audit --audit-level=moderate` | 0 zranitelností |
| Diff / dokumentace | `git diff --check`, lokální odkazy a zachování původních migrací |

Podrobná matice důkazů:

| Hranice | Důkaz |
|---|---|
| Obecnost | Importní test sdílených modulů; neprodukční handler bez školních dat ověřuje dispatch, renew, čekání, stop a zákaz generického potvrzení úspěchu. SQL runtime tabulky nemají školní FK |
| Identita / role | Skutečný SCRAM LOGIN, nesprávné heslo jiné role, podvržený objekt/doklad/instance/generace/běh, SET ROLE, PUBLIC granty, CREATE/TEMP, účet/session/grant/souhlas, vypnutí triggerů a privilegovaná funkce |
| Audity | Zakázané authority typy nad platnými vlastními objekty, kombinace reason/actor a cizí actorId, přímý task/audit i defaulty, podvržená runtime user událost; pozitivní příprava, skutečné supersession, úspěch a oba důvody odmítnutí |
| SQL invarianty | Chybějící binding, nepravdivý úspěch, NULL runtime u nového execution, neúplné účinky/audity, přesné FK, změny dokladu během renew, counters, neměnnost |
| Souběh / fence | Paralelní enqueue a claim, dva sestavené Node procesy, stará příprava po pause/cancel, expirace lease, owner/audit zámky prokazované přes `pg_blocking_pids` |
| Revokace / cancellation | Zdroj/grant/souhlas a ban/demotion; cancel před owner lock vyhraje, potvrzený účinek první vrátí pozdnímu cancel `already_completed`; lease expirace při auditním zámku vrátí celý účinek i runtime checkpoint |
| Obnova / COMMIT | SIGKILL po claimu před čtením zdroje i při ukládání přípravy, restart po návrhu/čekání/účinku; skutečný DB COMMIT s následně simulovanou ztrátou odpovědi, chyba před COMMIT, receipt po revokaci/expiraci |
| Atomické chyby | Individuální selhání claimu, proposal/intent/request a task/execution/obou auditů/bindingu/pokusu/run/runtime auditu a přípravných zápisů; nulový částečný účinek, stabilní retry |
| Limity / UI | Tři pokusy bez refund, samostatné časové/modelové/vstupní/výstupní rozpočty, denní modelové rezervace, 100 přijetí a 20 otevřených běhů, deadline nezávislá na grantu, pause/resume/cancel a čekání, logout/session/origin a owner izolace |
| Upgrade / restore | Fresh/repeat/concurrent, zachování auth/session a všech stavů žádostí, historických přímých i delegovaných úkolů a auditů, úplný rollback vadné `0005`; `pg_dump -Fc`/`pg_restore`, nové role, zvýšení generace a zachovaná omezení |

První pokus o Playwright instalaci neměl zapisovatelnou výchozí cache; následné stažení připnutého Chromium 158 bylo odmítnuto HTTP 403. Browser ověření používá dokumentovaný fallback Chromium 156.0.8078.79. Tento rozdíl je zachovaný jako omezení, testy nebyly oslabeny.

## Vlastní kontrola a zbývající rizika

Provedena vlastní kontrola výsledného diffu, SQL pořadí zámků, rolí a guardů, NULL kombinací, atomických checkpointů, nejasného COMMIT, migrační kompatibility, importních hranic a UI tvrzení. Nejde o nezávislé review.

- Není ověřené vzdálené CI, připnutý CI browser ani skutečný Safari/iPhone. Workflow pro Node 24/26 je připravené; bez push nelze doložit CI konkrétního commitu.
- Vzdálené TLS, produkční HBA, rotace na skutečném serveru a provozní limity CPU/RSS nebyly nasazeny ani testovány. SCRAM a rolové hranice byly testovány v izolovaném PostgreSQL; TLS konfigurace unit testem.
- Jeden globální slot a owner lock jsou záměrná politika v1. Fronta zatím negarantuje fairness při dlouhodobém zatížení; nejsou zde priority ani univerzální plugin framework.
- Pět sekund platí jen pro fake scénář. Dlouhé modelové operace, průběžné náklady a nezrušitelné externí účinky čekají na konkrétní adaptér. AbortSignal a PostgreSQL fencing samy nezastaví vzdálené zařízení.
- Samostatný administrační příkaz `runtime:provision` nebyl v této práci spuštěn; jeho sdílená SQL šablona byla opakovaně použita v integračních testech. Validační část CLI prošla typecheckem a vlastní kontrolou.
- Účinnost nejmenších oprávnění závisí na revizovaném provisioningu. Worker je důvěryhodná služba pro více vlastníků, nikoli sandbox proti kompromitovanému procesu nebo DB správci. PUBLIC CREATE/TEMP změny je nutné posoudit před použitím v nesamostatné DB.
- Retence, produkční monitoring, přístupová obnova a odstranění odvozených dat zůstávají provozními gates. Limit 100 položek UI není retenční politika.

## Spuštění, migrace a diff

Přesné příkazy pro izolované lokální testy, samostatný worker, nový provisioning, schvalovaný upgrade a obnovu jsou v [RUNTIME.md](RUNTIME.md). Běžnou DB nyní nemigrovat. Návrat po budoucím upgradu je obnova předmigrační zálohy; žádný automatický down ani souběh starého checkoutu.

Diff vůči výchozímu main: `git diff 44a1023...feat/pr1d-autonomous-runtime`. Export pro lokální revizi je `/workspace/logos-pr1d.diff`; výpis výsledků je `/workspace/logos-pr1d-test-results.txt`. Větev je lokální; žádný vzdálený odkaz na PR neexistuje.
