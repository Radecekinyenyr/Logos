# LOGOS — postup implementace a akceptační kritéria

**Aktualizováno:** 21. 11. 2026. Produktové požadavky určuje [LOGOS.md](../LOGOS.md), technickou koncepci [INTELLIGENCE.md](INTELLIGENCE.md). Roadmapa sama není pověřením implementovat další funkce.

## Doložený implementovaný stav

PR 1A navazuje na specifikaci v0.6 z `144945e`.

- [x] Git repozitář, verzovaná specifikace, pravidla vývoje a ADR.
- [x] Doménový modul: kontrakty, lineární validátor workflow, prototyp klasifikace a konkrétní pravidlo přímého vytvoření úkolu.
- [x] Next.js UI skeleton s demo obrazovkami.
- [x] Better Auth/PostgreSQL: účty, databázové sessions, chráněné vstupy a verzované migrace.
- [x] Přímé vytvoření a seznam vlastních místních úkolů, idempotence a audit v jedné transakci.
- [x] Testovací a CI infrastruktura; historicky doložené výsledky v [AUTHENTICATION.md](AUTHENTICATION.md) a [TASKS.md](TASKS.md).
- [x] PR 1A: doménová kontrola delegovaného návrhu z jedné verze syntetické školní zprávy, včetně pravidel použití zdroje a testovací fake implementace. [Kontrakt návrhu](TASKS.md).
- [x] PR 1B: úzká perzistence syntetického zdroje, grantů, přesných záměrů a rozhodnutí včetně revokací, stabilní identity návrhu a transakčního auditu. [Kontrakt](APPROVALS.md).
- [x] PR 1C: interní syntetický autorizovaný místní účinek, atomický výsledek a pravdivý audit; bez produkčního vykonavatele. [Kontrakt](EXECUTION.md).
- [ ] Obecný audit napříč moduly, agentní runtime a worker.
- [ ] AI chat a modelové adaptéry, OAuth konektory a skutečné automatizace.
- [ ] Editace/dokončování/mazání úkolů, kalendář a dlouhodobé cíle.
- [ ] Provozní obnova přístupu, retence a dokončení gates před reálnými daty.

Branch protection posoudit podle potřeb repozitáře; existenci CI nezaměňovat za ochranu větve ani její aktuální úspěšný výsledek. Samostatný TV read-only účet, vlastní cloud a sandbox nejsou hotové.

## Etapa 1 — první autonomní vertikální řez v rámci MVP

**Funkční celek:** syntetická událost → vyhodnocení modelem → přesný návrh místního úkolu → policy a případné schválení → autorizovaný zápis → audit a ověření výsledku.

**Od prvního běhu musí být explicitní účel a vazba na uživatelské pověření.** Pověření vymezuje zdroje, operace, použití dat a limity; nezískává se z textu události. Plnohodnotná správa dlouhodobých cílů není předpokladem.

Školní scénář je první ověřovací řez univerzální platformy. Společné runtime mechanismy mají být použitelné dalšími doménami; konkrétní záměry, oprávnění a výsledky si zachovávají vlastní kontrakty. Nové konektory, senzory, kamery ani zařízení se tím nestávají součástí nynějšího MVP.

V celku musí existovat trvalý stav, obnova, omezený worker, řízený modelový adapter, ověřená schvalovací cesta a pravdivý audit. Model musí umět zvolit nečinnost nebo požádat o upřesnění. Doporučení pro první infrastrukturu je PostgreSQL fronta a jeden worker; konkrétní řešení se ověří implementací.

### Rozdělení do menších PR

Číslování vyjadřuje závislosti, nikoli založené GitHub issues. Každý PR musí být samostatně ověřitelný; nedokončené cesty nesmějí být zpřístupněny jako hotová autonomie.

| PR | Omezený rozsah | Samostatné ověření |
|---|---|---|
| 1A — účel a autorita | Kontrakty záměru/pověření, úzká policy pro jeden scénář, zdrojové vazby a pravidla použití dat; testovací fake | Chybějící účel/grant, nepovolená operace a podvržená autorita se odmítnou; čtení nepovolí nepřípustný výstup |
| 1B — záměr a rozhodnutí | Implementován přesný záměr `tasks.create` bez účinku, trvalá autorita zdroje/grantu a ověřené rozhodnutí; [hranice](APPROVALS.md) | Revokace zdroje/grantu/souhlasu, expirace, změna verze, sticky zamítnutí, souběh a izolace vlastníků |
| 1C — řízený místní účinek | Agentní vstup pro úkol se skutečným autorizačním základem; potřebné nové migrace a zachování přímé cesty | Transakční audit, retry/souběh, rollback při chybě auditu; přímý příkaz stále bez druhého potvrzení |
| 1D — společný trvalý runtime | Malé společné jádro běhů, fronty, pokusů a historie; worker, ověřená identita, lease/fencing, čekání/obnova, limity a ovládání. Jediný školní adaptér s fake modelem; [návrh](PR1D_PLAN.md) | Restart před/po účinku, nejasný COMMIT, duplicity, souběh, zastaralý worker, revokace, pozastavení/zrušení a limity; zachování invariantů PR 1A–1C |
| 1E — model a celý scénář | OpenAI adapter, výběr iniciativy pro syntetické události, propojení přehledu běhu a schvalování | Událost bez jednotlivého příkazu vede k oprávněnému výsledku nebo nečinnosti/upřesnění; bezpečnostní i obsahové scénáře |

Tabulka je návrh rozdělení, nikoli povinnost pěti přesně takto velkých PR. Před implementací lze části dále rozdělit při zachování závislostí a celkové akceptace. Trvalé schvalování předchází zápisu čekajícímu na souhlas; skutečné background účinky nesmějí předběhnout obnovu a limity. Nové migrace jsou součástí navazujících etap.

### Akceptace PR 1D

- Společná fronta, běhy, pokusy, lease a historie neobsahují školní parametry ani FK na školní grant/žádost. Typovaná relační vazba scénáře zachová úplnou autoritu, stabilní identitu návrhu a databázové invarianty PR 1A–1C.
- Jediný školní handler používá stávající přípravu a `createSchoolTaskExecution`; nový účinek ověří runtime vlastnictví i doménová práva v téže transakci. Runtime úspěch se opírá o skutečný výsledek a pravdivé audity.
- Samostatný Node worker nemá závislost na Next runtime ani cookie. Ověřit autentizaci, minimální DB oprávnění, souběžné claimy, limity a návrat starého workeru po expiraci lease; typový objekt není autentizace.
- Jediný funkční scénář zůstává syntetický a deterministický. Obecná pravidla přechodů a claimů testovat bez školních dat; další produktový scénář, univerzální plugin SDK, event bus ani obecný workflow runner se neimplementují.
- Čekání na přesný souhlas přežije restart bez otevřeného HTTP requestu či transakce. Malé ovládání na `/approvals` umožní pause/resume/cancel; logout podle zvoleného chování ruší jen session, ne běh. Revokace, ban a cancellation zastaví další práci a nepředstírají rollback potvrzeného účinku.
- Testovat migraci z `0004`, obnovu syntetické DB, ztracenou odpověď po COMMIT a regresi přímých úkolů. Testy pouze nad izolovaným `TEST_DATABASE_URL`, v CI Node 24/26. Žádný veřejný enqueue/execute bypass ani automatický seed.

PR 1E doplní modelový adapter, výběr iniciativy a úplné propojení přehledu se schvalováním. PR 1D ověřuje infrastrukturu, nikoli obsahovou kvalitu LLM nebo hotovou univerzální autonomii.

### Akceptace celku

- Zpracování stejné události a opakování stejného účinku vytvoří nejvýše jeden zamýšlený úkol a pravdivý audit; nové nezávislé požadavky se nezaměňují jen podle názvu.
- Ověřit schvalovací cestu i omezený předem udělený grant. Bez platného pověření žádný zápis; oprávněné bezpečné kroky nevyžadují opakované potvrzení.
- Restart během čekání, zamítnutí/revokace, změna parametrů a souběh neobejdou autorizaci.
- Audit propojí zdroj, explicitní účel, běh, autoritu, záměr a skutečný výsledek; nikde se agent nevydává za `direct_user_command`.
- Nejasný termín se neodhaduje jako jistota. Stávající `dueDate` je kalendářní datum; výklad relativního termínu potřebuje kontext a časové pásmo.
- Škodlivý obsah nezmění cíle, priority ani pravidla. Povolené čtení neumožní zakázané odvození, změnu publika nebo nepovolené předání modelu.
- Překročení rozpočtu a opakované podněty nezpůsobí nekontrolovanou smyčku ani spam.
- UI ukáže důvod, stav, přesný návrh, rozhodnutí a výsledek; ověřit mobilní i desktopový přístup.
- CI používá syntetické fixture a fake model. Řízené ověření reálného API se syntetickými daty je samostatné, s výslovně povoleným přístupem a rozpočtem.

Dokončení 1A–1D jednotlivě není dokončení autonomního řezu. První řez také ještě není celé MVP 0.1.

## Etapy 2–3 — skutečný zdroj a dokončení MVP 0.1

1. Dokončit provozní podmínky před reálnými osobními daty: obnova přístupu, zálohy a obnova, retence, TLS/VPN podle provozu, monitoring, incident response a pravidla zdrojů.
2. Gmail OAuth v explicitně povoleném testovacím rozsahu, minimální scopes, bezpečné tokeny, revokace a kontrola událostí.
3. Textový chat s historií, streamingem, řízenými nástroji, spotřebou a rozpočtem nad stejnými aplikačními službami. Další CRUD úkolů přidávat podle potřeb scénáře, nikoli jako podmínku veškeré inteligence.
4. Brzy ověřit Anthropic jako druhý adapter stejnými kontraktními a bezpečnostními scénáři. Rozšíření poskytovatele nesmí automaticky rozšířit příjemce osobních dat.
5. Calendar a úplná původní vertikála: nový testovací e-mail → analýza termínu → úkol → případný kalendářní zápis s platnou autoritou. Součástí MVP zůstává jedna konkrétní verzovaná lineární automatizace; obecně konfigurovatelný runner a editor se rozvinou v etapě 5.
6. Ověřit externí účinky: timeout po zápisu, reconciliation, retry podle operace, duplicity, odpojení konektoru a změnu souhlasu.

### Kritérium dokončení MVP

Testovací e-mail vede k nejvýše jednomu zamýšlenému úkolu, nejednoznačnost se vyjasní a externí účinek má odpovídající oprávnění/schválení i ověřenou auditní stopu. Přístup a schvalování fungují na mobilu i desktopu; historický desktopový viewport není důkaz testu skutečného iPhonu. Reálné účty vyžadují výslovné pověření a splněné provozní gates.

## Další etapy

| Etapa | Cílový výsledek | Ověření |
|---|---|---|
| 4 — dlouhodobé cíle | Verzované cíle, priority, milníky, plánované kontroly, replánování a konflikty | Pokračování po přerušení, doložený pokrok, změna cíle bez tichého přepsání zadání nebo práv |
| 5 — znovupoužitelné automatizace | Ruční i agentní koncepty, validace, zkouška, publikace a konfigurovatelný lineární runner; oznámení a základní úpravy widgetů | Běh drží svou verzi; editor, model ani workflow neobcházejí policy |
| 6 — kontext a rozšiřování | Drive, dokumenty, obrazové vstupy, hledání; sandbox, nové nástroje a lokální modely podle potřeby | Provenience a omezení odvozených dat, kvalita retrievalu/modelu, izolace a řízený export |
| Později | Osobní cloud, archiv, grafový builder, další multimodalita a zařízení | Samostatné use cases a akceptační kritéria před implementací |

Teams, autonomní code review, více agentů, vektorová DB a znalostní graf nejsou povinné součásti prvního řezu. Ověřovat užitečnost iniciativ, opravy, přehlédnuté podněty, náklady dokončeného úkolu a zátěž oznámení, nikoli maximalizovat počet akcí.

## Definition of Done pro každý PR

- Jasný use case, hranice modulu, návaznost na účel a pověření.
- Test úspěšného i relevantních chybových a bezpečnostních stavů.
- Aktualizované kontrakty, dokumentace a podle změny nové migrace s ověřením zachování dat.
- Žádné citlivé údaje v logu, fixture nebo repozitáři.
- Kontroly podle [AGENTS.md](../AGENTS.md); u čisté dokumentace odkazy, konzistence a diff bez nutnosti aplikačních testů.
- Rozlišit implementaci, doložené aktuální ověření a dosud chybějící části; vlastní kontrolu nezaměnit za nezávislé review.

## Stav PR 1D — 22. 11. 2026

Společné runtime jádro, samostatný autentizovaný worker, atomická návaznost PR 1C, fake školní adaptér a ovládání jsou implementované na pracovní větvi k nezávislé revizi. Nejde o nasazení ani PR 1E. Kontrakt a bezpečné spuštění: [RUNTIME.md](RUNTIME.md). Doložené testy, odchylky a omezení: [PR1D_REVIEW.md](PR1D_REVIEW.md).
