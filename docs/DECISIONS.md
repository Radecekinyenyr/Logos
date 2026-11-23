# LOGOS — architektonická rozhodnutí (ADR-lite)

`Approved` = rozhodnutí podpořené výslovným schválením uživatele; neznamená hotovou implementaci. `Provisional` = doporučený technický směr, který musí projít ověřením před integrací s reálnými daty. Koncepce je v [INTELLIGENCE.md](INTELLIGENCE.md), stav implementace v [ARCHITECTURE.md](ARCHITECTURE.md).

Aktualizace 19. 11. 2026 zachovává rozhodnutí a stavy ADR-001 až ADR-011. Uživatel schválil produktový a architektonický směr a doplnil pravidla odvozených dat, explicitní účel prvního řezu a jeho postupné dodání; technické detaily tím nepřecházejí automaticky do `Approved`.

| ID | Stav | Rozhodnutí | Důvod / možnost změny |
|---|---|---|---|
| ADR-001 | Approved | Počáteční funkční vertikální řez před plnou finální aplikací | Brzké ověření s minimem zbytečné práce |
| ADR-002 | Approved | Tmavé monochromatické UI a samostatné obrazovky | Konzistentní navigace, editovatelný dashboard později |
| ADR-003 | Approved | Privilegované akce pouze přes backend a Policy/Approval | Není přijatelné řídit oprávnění modelovým textem |
| ADR-004 | Approved | Workflow editor a vykonávání jsou oddělené | Snadná výměna jednoduchého editoru za grafový |
| ADR-005 | Approved | Archiv původních dat a odvozená znalostní vrstva odděleně | Prokazatelný původ, možnost nové indexace |
| ADR-006 | Provisional | Next.js 16.x, React 19.x, TypeScript, Node 26 LTS | Jednoduchá PWA a jeden stack; ověřit kompatibilitu při prvním npm install |
| ADR-007 | Provisional | Modulární monolit, PostgreSQL, později samostatný worker | Minimalizace provozní složitosti; lze oddělit podle potřeby |
| ADR-008 | Provisional | OpenAI Responses API přes vlastní AI adapter | Vyměnitelný model a řízené nástroje |
| ADR-009 | Provisional | Email + heslo, ověřená auth knihovna, server-side sessions | MVP bez passkeys, nikoli vlastní kryptografie |
| ADR-010 | Provisional | V0.1 lineární podmnožina verzovaného workflow grafu | Jednoduchý validátor a runner, budoucí větvení beze změny formátu |

## ADR-011 — Přímé místní úkoly a jejich audit

**Stav: Provisional.** Produktové rozlišení přímého příkazu, návrhu AI a automatizace je potvrzené v LOGOS.md; toto ADR zaznamenává pracovní technické provedení.

Jediný příkaz `tasks.create` pro vlastní soukromý úkol je po ověření operátora a originu proveden bez dalšího potvrzení. Aplikační služba skládá důvěryhodný kontext a volá čisté pravidlo v core a PostgreSQL adapter. Parametry požadavku nesmějí určovat vlastníka, druh operace, riziko ani oprávnění. Tabulky `task` a `taskAuditEvent` sdílejí transakci; idempotenci vynucuje unikátní klíč vlastníka a požadavku a otisk normalizovaných parametrů. Audit uchovává autorizační základ bez schvalovacího záznamu.

Důvod: ověřit reálnou zápisovou cestu bez obecného policy enginu, workeru a předčasného schvalovacího subsystému. Omezení: jeden druh operace, bez externích účinků a automatických následků. Opětovně posoudit při zavedení AI/automatizací, sdílení, externích změn, retenčního mazání nebo nových následků vytvoření úkolu. Další moduly nesmějí tuto cestu používat k vydávání vlastních požadavků za přímé uživatelské příkazy. [Kontrakt a provozní hranice](TASKS.md).

## ADR-012 — Autonomie v uživatelském pověření a účelové použití dat

**Stav: Approved — cílový princip.** Schváleno uživatelem 19. 11. 2026 v navazující diskusi k aktualizaci LOGOS.md; implementace není součástí tohoto rozhodnutí.

Logos podporuje reaktivní práci, proaktivní iniciativu i dlouhodobé cíle. Model smí měnit pracovní plán v povoleném rozsahu, nikoli uživatelské cíle, priority, pravidla nebo vlastní oprávnění. Už první autonomní řez musí mít explicitní účel a vazbu na uživatelské pověření; plný systém dlouhodobých cílů může vzniknout později.

Oprávnění číst zdroj samo neopravňuje použít jeho informace v odvozeném artefaktu ani je předat jinému příjemci. Omezení se neztrácejí transformací. Autorizaci vykonává backend, modelová iniciativa ji nezakládá. Autoritativní stav cílů, pověření a běhů zůstává v Logosu; ruční i agentní workflow používají stejné hranice.

Důvod: vysoká autonomie s kontrolou uživatele bez předstírání, že čtení nebo modelové rozhodnutí uděluje další práva. Hranice a minimální postup jsou v [SECURITY.md](SECURITY.md). Konkrétní granty, datové politiky a chování odhlášení zůstávají otevřené.

## ADR-013 — První perzistentní autonomní řez

**Stav: Provisional.** Doporučené technické provedení schváleného směru, nikoli hotová infrastruktura.

Doporučuje se jeden agentní runtime, PostgreSQL fronta a worker ze stejného projektu. Trvalý záměr, schválení, audit, idempotence a obnova jsou součástí prvního funkčního celku; dodat je lze v menších samostatně ověřitelných PR podle [ROADMAP.md](ROADMAP.md). Samostatné dokončení podpůrného PR není dokončení autonomie.

Navazuje na ADR-007 a ADR-008: zachovat modulární monolit a OpenAI Responses jako první adapter, brzy ověřit Anthropic, později lokální modely. Rozšíření poskytovatelů nemění oprávnění předávat jim data. Není důvod nyní zavést broker, univerzální agent framework, vector DB nebo samostatné enginy pro každou logickou odpovědnost.

ADR-011 zůstává platné pro existující přímé místní úkoly. Před autonomním zápisem je nutný nový ověřený vstup a pravdivý autorizační základ auditu; historické události ani aplikované migrace nepřepisovat. Interaktivní session a background pověření mají odlišné ověření identity, společnou povinnost autorizace.

Ověřit v prvním řezu: restart, duplicity, souběh, revokaci, nejasný výsledek a limity. Přehodnotit frontu/orchestraci teprve při doložených problémech obnovy, časovačů, verzování nebo provozu. Sandbox a plné dlouhodobé cíle nejsou předpokladem tohoto řezu.

## ADR-014 — Trvalé rozhodnutí před místním účinkem

**Stav: Approved — architektonický směr.** Uživatel 19. 11. 2026 výslovně přijal hranici PR 1B/1C, úzký relační model, oddělení `tasks.draft`/`tasks.create`, neměnné záměry a transakční audit. Vyžádal aktuální autoritu zdroje, stabilní logickou identitu návrhu a odvolání již uděleného souhlasu při zachování historie.

PR 1B ukládá přesný budoucí účinek a rozhodnutí bez vytvoření úkolu. PR 1C doplní ověřený delegovaný zápis a pravdivý task audit. Nevzniká obecný framework ani nová provozní služba. Přímé úkoly zachovávají ADR-011.

**Implementační detaily jsou pracovní volby, nikoli další samostatně schválené produktové zásady:** společný zámek řádku vlastníka, jeden logický návrh na verzi syntetického zdroje, monotónní revokace, 24hodinový grant a nejvýše hodinová žádost. Kontrakty, kompromisy a ověření popisuje [APPROVALS.md](APPROVALS.md). Jemnější souběh, více povinností na zdroj a UI znovuotevření zamítnutého návrhu přidávat teprve s konkrétním use case.

## ADR-015 — Atomický místní účinek a oddělený vykonavatel PR 1C

**Stav: Approved — výchozí technický návrh.** Uživatel výslovně schválil implementační plán PR 1C, doplnil požadavek databázových invariantů, minimálních zásahů do PR 1B a bezpečného retry při nejednoznačném COMMIT. Zvolil pouze interní syntetickou dostupnost vykonání a zachování hotového úkolu po revokaci zdroje.

Oddělený ověřený aplikační vstup vykoná přesnou schválenou verzi pod stejným owner lock jako PR 1B. Úkol, výsledek a pravdivé audity sdílejí transakci. Unikátní neměnný výsledek čerpá limit grantu i slot logického návrhu; přímé a delegované klíče mají oddělené namespace. Identický retry obnovuje potvrzený výsledek, není novým účinkem. Historické záměry, rozhodnutí, task audity ani aplikované migrace se nepřepisují.

Konkrétní SQL ochrany, kontrakty a provozní omezení popisuje [EXECUTION.md](EXECUTION.md). Produkční runtime identita a běhy patří do PR 1D, model a iniciativa do PR 1E. Nevzniká obecný framework ani nová provozní služba. Implementační zpřesnění tohoto omezeného kontraktu nejsou schválením dalších produktových funkcí nebo migrace reálných dat.

## ADR-016 — Malé společné runtime jádro a konkrétní doménové adaptéry

**Stav: Provisional — technický směr implementovaný v PR 1D, čeká na nezávislou revizi.** Dne 21. 11. 2026 uživatel výslovně zadal zakotvit univerzální, modulární a rozšiřitelnou platformu a přehodnotit scénářovou vazbu PR 1D. Tento produktový požadavek neopravňuje implementovat nové konektory ani nemění stav ADR-001 až ADR-015.

Společné mechanismy životního cyklu, fronty, pokusů, vlastnictví, rozpočtů a historie běhu nemají bez konkrétního důvodu záviset na školním úkolu, konektoru nebo poskytovateli AI. Doporučení pro PR 1D je malé společné jádro a jeden staticky připojený školní adaptér. Záměr, grant, zdroj, rozhodnutí a skutečný výsledek zůstávají doménovými záznamy s typovanou relační vazbou na běh; obecný runtime stav není autorizace. Bezpečnostní invarianty PR 1A–1C ani jejich schválené hranice se nezobecňují do volného payloadu.

Zůstává modulární monolit, PostgreSQL a samostatný Node worker ze stejného projektu. Nevzniká plugin SDK, event bus, obecný workflow runner ani požadavek provozovat senzory, videoanalýzu či časově kritické řízení uvnitř stejné smyčky. Konektory dat, producenti událostí, specializované procesory a vykonávací adaptéry mají odlišné odpovědnosti; jejich rozhraní vznikají postupně s konkrétním použitím.

Důvod: ponechat relační kontroly a úzký první scénář, ale neopakovat frontu a fencing při každé nové doméně. Cena: jedna explicitní vazba navíc a testy oddělení odpovědností. Návrh se musí prokázat negativními SQL testy, omezenou DB rolí, procesovými testy obnovy a atomickou integrací s PR 1C. Porovnání variant, implementační postup a rizika jsou v [revizi plánu PR 1D](PR1D_PLAN.md).

**Navazující produktové rozhodnutí pro PR 1D:** uživatel v plánovací diskusi zvolil, že logout ruší interaktivní session a běhy pokračují; pozastavení, pokračování a zrušení budou samostatné ovladače na `/approvals`. Ban, odebrání role a revokace nadále blokují další práci. Tím se pro tento řez uzavírá dřívější otevřená otázka logoutu; historický text Approved ADR-012 se nepřepisuje. PR 1D toto chování implementuje pro syntetický scénář podle [RUNTIME.md](RUNTIME.md).

## Revizní pravidlo

Rozhodnutí měnit při existujícím problému a s popisem dopadů; verzovat v Gitu. Není dovoleno přiřazovat status 'Approved' pouhému návrhu assistantova technologického stacku.

## Implementační upřesnění PR 1D — 22. 11. 2026

Bez změny stavů Approved ADR: lease je od prvního claimu omezen deadlinem pokusu; pause/resume čekajícího běhu zachovává trvalé čekání na původní žádost; runtime audity se vytvářejí DB triggerem ve stejné transakci, nikoli volitelným aplikačním callbackem. Provisioning má samostatnou tabulku principalů a NOLOGIN owner-lock roli. Restore test nepřenáší ACL a před workerem auditovaně zneplatňuje staré claimy. Zdůvodnění, kontrakty a provozní hranice: [RUNTIME.md](RUNTIME.md). Nejde o schválení nasazení, obecných konektorů či dalších scénářů.
