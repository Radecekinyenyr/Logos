# Inteligentní vrstva Logosu

**Stav:** cílová koncepce navazující na [LOGOS.md](../LOGOS.md), aktualizováno 21. 11. 2026. Tento dokument není popisem hotového runtime ani pověřením k jeho implementaci.

## 1. Rozsah a stav rozhodnutí

- **Požadavek:** univerzální modulární platforma pro reaktivní, proaktivní a dlouhodobou cílovou autonomii pod kontrolou uživatele; různorodé podporované zdroje, ruční i agentní automatizace, specializované zpracování, izolovaná tvorba a vyměnitelné modely.
- **Doporučené řešení:** malé společné perzistentní runtime jádro se scénářovými adaptéry, společné řízené aplikační služby, PostgreSQL fronta a worker v modulárním monolitu. PR 1D jej ověří jediným syntetickým školním scénářem; konkrétní návrh je v [PR1D_PLAN.md](PR1D_PLAN.md).
- **Implementováno:** autentizační základ, přímé místní úkoly s auditem a idempotencí, lineární validátor workflow a úzké pravidlo PR 1A pro návrh soukromého místního úkolu ze syntetické školní zprávy. PR 1B doplňuje úzké trvalé granty a rozhodnutí pro syntetické školní úkoly bez účinku podle [APPROVALS.md](APPROVALS.md). PR 1C doplňuje [řízený místní účinek](EXECUTION.md) s testovací identitou, bez produkčního spouštěče. PR 1D implementuje společný runtime a autentizovaný worker s deterministickým fake podle [RUNTIME.md](RUNTIME.md). Skutečný model, obecné schvalování, konektory, cíle a sandbox implementované nejsou; viz [ARCHITECTURE.md](ARCHITECTURE.md).
- **Otevřené otázky:** §10. Schválená ADR mají přednost; pracovní technologické volby zůstávají `Provisional` podle [DECISIONS.md](DECISIONS.md).

Bezpečnostní pravidla jsou autoritativně v [SECURITY.md](SECURITY.md), pořadí a akceptační kritéria v [ROADMAP.md](ROADMAP.md). Nezavádět samostatné služby nebo univerzální agentní framework jen podle názvů odpovědností níže.

## 2. Společná cesta práce

```mermaid
flowchart TD
    U["Přímé zadání uživatele"] --> R["Orchestrace scénáře nad runtime"]
    U --> P["Autorizace, policy a případné schválení"]
    Q["Datové konektory a specializované procesory"] --> E["Událost nebo časová kontrola"]
    E --> I["Výběr iniciativy"]
    G["Účel, cíle, priority a pověření"] --> I
    I --> R
    C["Povolený kontext a paměť"] --> R
    R <--> M["Modelový adapter"]
    R --> A["Strukturovaný záměr"]
    W["Verzované workflow"] --> A
    A --> P
    P --> S["Aplikační služby"]
    S --> K["Datové a integrační adaptéry"]
    S --> X["Izolovaný sandbox"]
    K --> V["Ověření výsledku"]
    X --> V
    V --> R
    R --- D["Trvalý stav a audit"]
    P --- D
    V --- D
```

Krátký přímý příkaz nemusí vytvářet autonomní běh ani volat model. Přímá zadání, iniciativa a workflow sdílejí řízené služby podle potřeby, nikoli povinně totožný spouštěč a postup.

Model interpretuje data a navrhuje kroky; plánování vybírá postup v mezích uživatelského cíle; runtime řídí životní cyklus práce; server určuje autorizační základ a aplikační služba vynucuje přístup i doménová pravidla. Model nedostává přímý SQL přístup, produkční shell ani credentialy konektorů. Samotný seznam nástrojů v promptu není bezpečnostní hranice.

Interaktivní vstup ověřuje uživatelskou session. Background vstup ověřuje identitu runtime, vlastníka, uložený běh a platné pověření; nepoužívá uschovanou cookie ani předstíraný přímý příkaz. Oprávnění se kontrolují při každém použití nástroje a před účinkem. Stejná pravidla platí pro deterministické workflow.

V prvním řezu je účel explicitní a spojený s konkrétním uživatelským pověřením, například „z těchto syntetických školních zpráv připravuj návrhy místních povinností“. Nemusí ještě existovat tabulka dlouhodobých cílů. Text účelu nenahrazuje ověřitelný rozsah grantu a model jej nesmí sám rozšířit.

## 3. Runtime, plánování a trvalé vykonávání

### Odpovědnosti

| Oblast | Odpovědnost | První řez |
|---|---|---|
| Společný runtime | Běhy, pokusy, vlastnictví práce, čekání, rozpočet a ukončení | Společné mechanismy ověřené jedním scénářem |
| Orchestrace scénáře | Doménový postup, modelové kroky a volání řízených služeb | Pevný školní handler; žádný obecný workflow runner |
| Plánování | Volba dalších kroků a vyhodnocování výsledků | Krátký uložený plán; žádný univerzální plánovací jazyk |
| Iniciativa | Výběr podnětu podle účelu, pověření a přínosu | Jeden druh události, jednoduchá pravidla |
| Kontext | Výběr povolených relevantních podkladů | Cílené dotazy a odkazy na zdroje |
| Modelový adapter | Překlad vstupu/výstupu poskytovatele a spotřeba | OpenAI, testovací fake; druhý adapter brzy poté |
| Vykonávání | Spolehlivý postup, kontrola oprávnění a výsledků | PostgreSQL a jeden worker jako doporučení |

Toto jsou logické odpovědnosti, nikoli nové povinné balíčky. Doménové kontrakty a čistá pravidla zůstávají v `packages/core`; SDK, databázové klienty a composition root mimo něj. Sdílenou aplikační logiku zpřístupnit webu i workeru až při konkrétní potřebě, bez plošného přesunu backendu.

### Zdroje, události a specializované zpracování

Datový konektor poskytuje povolená data; zdroj událostí oznamuje změny; specializovaný procesor z nich odvozuje poznatky; vykonávací adaptér provádí konkrétní autorizované operace. Lokální detektor může například analyzovat obraz a předávat pouze strukturovanou událost bez volání hlavního AI modelu. Její význam posuzuje scénář, autoritu vždy serverová policy. Rozhraní a provozní hranice rozvádí [ARCHITECTURE.md](ARCHITECTURE.md).

Událost musí umožnit dohledat původní zdroj a producenta, identitu a typ podnětu, verzi zdroje i zpracování, čas pozorování a přijetí a relevantní nejistotu. Tato metadata podporují deduplikaci a posouzení aktuálnosti; nejsou oprávněním ani zárukou pravdivosti. Falešná detekce, zpožděná zpráva a výpadek producenta jsou odlišné situace.

Vysokofrekvenční zdroje vyžadují filtrování, slučování a omezený příjem při zahlcení ještě před zahájením běhů. Způsob ztráty nebo odložení událostí musí odpovídat jejich významu a být pozorovatelný. Syrové video ani každý senzorový vzorek se nemají automaticky kopírovat do centrální fronty či LLM. Jde o cílové principy; PR 1D neimplementuje senzorový ingest, streaming ani obecný event bus.

### Životní cyklus

Běh eviduje vlastníka, iniciátora a zdroj, účel a pověření, případnou verzi cíle/workflow, limity, kroky a výsledky. Doporučené společné stavy: `queued`, `running`, `waiting`, `paused`, `succeeded`, `failed`, `cancelled`. Runtime rozlišuje obecnou kategorii čekání, například `approval`; doménový checkpoint a přesná schvalovací žádost patří typované vazbě scénáře. Stav běhu ani důvod čekání nenahrazují souhlas. U externích akcí evidovat také neověřený výsledek a čekání na jeho zjištění; timeout neznamená automaticky neúspěch.

- Záměr uložit před účinkem; po obnově zjistit, co bylo skutečně provedeno. Neopakovat již potvrzený krok na základě nové modelové odpovědi.
- Čekání na schválení nebo časovač je perzistentní stav, nikoli dlouhý HTTP request nebo držená DB transakce.
- Převzetí práce workerem má časově omezené vlastnictví a kontrolu jeho verze. Starý worker po ztrátě vlastnictví nesmí potvrdit stav ani zahájit další účinek. Lease je jiná hranice než deadline kroku a celkový rozpočet; případné prodlužování lease u delší operace nesmí obnovit expirované vlastnictví ani prodloužit pověření.
- Krátké DB transakce; nikdy nedržet zámek přes volání modelu či externí API. U místních změn spojit výsledek a audit atomicky.
- Doručení může být opakované. Idempotency key patří logickému účinku, ne jednotlivému pokusu ani provider tool-call ID. Samostatně řešit duplicitu události a souvisejících návrhů.
- Retry závisí na operaci. Při neověřeném externím výsledku nejprve reconciliation přes konektor, případně ruční rozhodnutí; neslibovat obecné exactly-once vykonání.
- Kontrolovat rozpočet běhu i vlastníka před dalším krokem, včetně souběhu a rezervace prostředků. Po vyčerpání bezpečně pozastavit nebo ukončit.
- Zrušení a revokace zastaví další práci; již odeslaný požadavek může doběhnout. Náprava je nová autorizovaná akce, nikoli obecný rollback.

Doporučená první fronta je v PostgreSQL. Uložení lokální změny a navazující práce může sdílet transakci. Outbox přidat až pro skutečné předávání přes další transakční hranici. Temporal nebo jinou orchestraci posoudit při doložené potřebě složitější obnovy, časovačů, verzování či škálování; provider background režim nenahrazuje stav aplikace.

### Návaznost na existující úkoly

Současná služba `createTaskService` patří přímému příkazu; agent ji nesmí volat pod falešnou autoritou. PR 1C již přidal `createSchoolTaskExecution` a delegovanou větev `TaskCreatedEvent` i SQL auditu podle [EXECUTION.md](EXECUTION.md). PR 1D musí tuto cestu využít a uvnitř transakce účinku doplnit ověřenou runtime vazbu a fencing. Společná historie běhu nenahrazuje task audit ani doménovou autorizaci. Typovaná školní vazba uchová zdroj, grant, přesnou žádost a skutečný výsledek; generický runtime nebude kopírovat jejich autoritativní stav.

## 4. Iniciativa a dlouhodobé cíle

### Výběr iniciativy

1. Přijmout událost s vlastníkem, zdrojem, identitou, časem a proveniencí. Konektor ověří vstup podle svého protokolu.
2. Ověřit dostupnost zdroje, odstranit duplicity a sloučit související změny.
3. Vyhodnotit vztah k explicitnímu účelu nebo cíli a platnému pověření; nezačínat neomezenou analýzu všech dat.
4. Případně použít model pro význam podnětu, až po ověření povolení data tomuto modelu předat.
5. Rozhodnout: bez akce, doplnit kontext, připravit návrh, zahájit povolený běh nebo vyžádat upřesnění.

Evidovat důvod zahájení i relevantního potlačení. Použít limity frekvence, slučování podnětů, interval před opakováním a vazbu příčinnosti proti smyčkám vlastních akcí. Zamítnutý návrh znovu neotevírat bez nového podkladu nebo pokynu. Umožnit rozhodnutí „nic nedělat“; vysoké modelové sebehodnocení není důkaz správnosti.

Událostní a cílová práce mohou soutěžit o prostředky nebo se rozcházet. Uživatelské priority jsou závazné; model smí řadit vlastní kroky v jejich mezích, nikoli přepisovat pořadí uživatelských cílů. Nevyřešený konflikt blokuje jen dotčenou část práce. Proaktivita má respektovat rozpočet pozornosti a slučovat oznámení.

### Cíle v pozdější etapě

Cíl je verzované uživatelské zadání s vlastníkem, požadovaným výsledkem, prioritou, omezeními, kritérii úspěchu, stavem a termínem dalšího vyhodnocení. Kritéria mohou být kvalitativní. Cíl sám neuděluje oprávnění.

Plán, milníky a pracovní podúkoly jsou samostatně měnitelné v rozsahu zadání. Model může aktualizovat doložený pokrok, hypotézy a navrhovat změnu cíle; nesmí upravit uživatelský cíl či prioritu bez souhlasu. Nový nezávislý cíl je návrh, dokud jej neaktivuje uživatel nebo předem výslovně určené pravidlo.

Změna cíle vyvolá posouzení rozpracovaných běhů; historie zachová vazbu na původní verzi. Dokončení opřít o výsledky, u subjektivních kritérií o rozhodnutí uživatele. Dlouhodobost zajišťují uložený stav, změnové události a plánované kontroly, nikoli nepřetržité volání LLM.

## 5. Kontext a paměť

| Vrstva | Obsah a pravidlo |
|---|---|
| Originály / synchronizované zdroje | Identita, vlastník, verze, původ a čas synchronizace; odděleně od odvozených poznatků |
| Uživatelská rozhodnutí | Cíle, explicitní pravidla a preference; modelové odhady je nesmějí přepsat |
| Pracovní stav | Plán, mezivýsledky a odkazy pro obnovení běhu |
| Odvozené poznatky | Fakta a hypotézy odděleně, s podklady, aktuálností, nejistotou a omezením použití |
| Historie výsledků | Provedené akce a důkazy výsledku; audit nenahrazuje paměť a chat nenahrazuje audit |

Kontext sestavovat podle účelu, oprávnění, relevance, aktuálnosti a rozpočtu. Kontroly vlastníka a práv musejí platit také pro hledání, cache a shrnutí. Model nemá při každém kroku dostat celý archiv. Odvolání přístupu či odstranění zdroje musí ovlivnit další použití a podle retenčního pravidla zneplatnit odvozené indexy i poznatky.

Odvozený artefakt nesmí automaticky přebírat všechna přečtená data. Pro každý vstup zohlednit povolený účel a publikum; shrnutí či přeformulování neodstraňuje omezení. Minimální bezpečnostní postup, včetně nejasné provenience a smíšených zdrojů, definuje [SECURITY.md](SECURITY.md#odvozena-data-a-predavani).

Začít přímými odkazy a cílenými dotazy, případně PostgreSQL full-text hledáním. Vektorový index nebo znalostní graf přidat až pro doloženou potřebu. I odvozená preference zůstává hypotézou, dokud není potvrzená. Kritické limity a zákazy vynucovat strukturovaně; obecná přirozená pravidla nelze garantovaně ověřit samotným dalším LLM.

## 6. Modely a nástroje

Úzký adapter sjednocuje modelový krok: povolený kontext, katalog nástrojů, strukturované požadavky, výsledek, chybu, spotřebu a přerušení. Specifika SDK zůstávají v adapteru. Server nezávisle validuje výstup a autorizuje nástroje; schéma JSON není důkazem pravdivosti ani pověření.

- První integrace: OpenAI Responses podle ADR-008, s testovacím fake.
- Brzy poté Anthropic: skutečně ověřit přenositelnost kontraktu, ne pouze přejmenovat konfigurační proměnnou.
- Později lokální nebo samostatně hostovaný model: evidovat schopnosti, místo zpracování a kvalitu; nepočítat s totožnou podporou nástrojů, streamingu či strukturovaného výstupu.
- Model bez potřebné spolehlivosti může sloužit pro asistenci bez autonomních zápisových nástrojů.
- Volba i fallback musí splnit povolení dat, účel, rozpočet a požadované schopnosti. Nedostupnost lokálního modelu neopravňuje poslat data do cloudu.
- Autoritativní stav běhu, grantů a cílů vlastní Logos; provider session je pomocná, ne jediná kopie.
- Hosted nástroje a vzdálené MCP služby mají samostatné hranice přenosu dat. V první verzi preferovat vlastní úzké nástroje vykonávané Logosem.

Není nutný agent framework ani univerzální gateway služba. Katalog má známé operace, validovaná vstupní schémata, deklarované účinky a verze implementací. `operation`, riziko a autorita se odvozují ze serverového katalogu, nikoli z volitelného pole modelu.

Při implementaci ověřit aktuální API a datové podmínky poskytovatele: [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling), [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data), [Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview). Vypnutí ukládání odpovědí samo negarantuje nulovou retenci všech dat.

## 7. Automatizace a rozšiřitelnost

Ruční editor i agent vytvářejí stejný koncept verzovaného workflow. Doporučený postup: koncept → validace → zkouška → publikování → aktivace. Publikování ani aktivace nejsou udělení nových práv. Běh připíná verzi definice, operací a potřebné konfigurace; oprávnění se přesto ověřují podle aktuálního stavu.

Zachovat lineární podmnožinu grafu podle ADR-010. Existující validátor není runner a neověřuje kompletní konfiguraci kroků. Před vykonáváním doplnit runtime validaci vstupů, datových vazeb a účinků. Pevně řízené workflow s modelovým krokem nemá nutně deterministický obsahový výsledek.

Agentní plán není nutné převádět na workflow graf. Oba způsoby sdílejí služby, nástroje, policy, audit a podle potřeby vykonávací infrastrukturu. Agentní nástroje pro koncept, validaci a test workflow přidávat až k fungujícím odpovídajícím službám. Více agentů zavést až pro doložené oddělitelné úkoly; delegace smí oprávnění a rozpočet jen zúžit.

## 8. Sandbox

Sandbox je nedůvěryhodná výpočetní oblast, nikoli produkční agent s plnými přístupy. Může vytvářet a testovat kód, zpracovat předané kopie vstupů a produkovat artefakty. Izolace negarantuje správnost výstupu.

| Varianta | Použití / kompromis |
|---|---|
| Předdefinované omezené transformace | První dokumentové úlohy bez obecného spouštění kódu; menší flexibilita |
| Zpevněný kontejner | Omezené experimenty, zejména syntetické vstupy; sdílený kernel hostitele |
| Oddělená VM / microVM | Silnější oddělení generovaného kódu; hardware a provozní náklady |
| Spravovaný vzdálený sandbox | Méně vlastní infrastruktury; přenos dat, cena a závislost na službě |

Konkrétní technologii vybrat před prvním vykonáváním generovaného kódu podle hrozeb a hardwaru. MicroVM je možnost, nikoli nynější závazek; například [Firecracker](https://firecracker-microvm.github.io/) využívá KVM.

Minimální hranice: bez produkčních tajemství, DB, host filesystemu, Docker socketu a interní sítě; síť ve výchozím stavu zakázaná, omezení CPU/paměti/disku/procesů/času a řízený import/export souborů. Kontrolovat i archivy, cesty a aktivní obsah výstupů. Získání závislostí oddělit od práce s citlivými daty.

Výstupy přecházejí přes kontrolovanou cestu s proveniencí a pravidly odvozených dat. Nový nástroj vyžaduje kontrolu kódu, závislostí, deklarovaných schopností a konkrétní verze před zpřístupněním. Úspěšný test, registrace nástroje ani schválení jeho verze neautorizují každé budoucí použití.

## 9. Audit, kvalita a referenční scénáře

Audit propojuje událost, účel, běh, cíl, záměr, grant/souhlas, policy rozhodnutí, pokus a ověřený výsledek. Zaznamenat také relevantní odmítnutí, revokaci a změny autority. Pro modelový krok evidovat model, verzi konfigurace, spotřebu, podklady a stručné zdůvodnění; nevyžadovat interní chain-of-thought.

Citlivé payloady neduplikovat do logů; podklady a artefakty držet s vlastním přístupem a retencí. Audit v PostgreSQL má ochranu proti běžné změně aplikací, nikoli proti privilegovanému správci DB. Konkrétní pravidla jsou v SECURITY.md.

Referenční scénáře:
- **Školní zpráva:** relevantní podnět, ne příkaz oprávněného uživatele. V rámci pověření připravit dokument z vhodných podkladů. Zkontrolovat použitelnost každého zdroje pro tento účel a příjemce. Ukázat přesný artefakt a adresáta; po platném schválení odeslat právě tuto verzi.
- **Code review:** oprávnění číst projekt a vyhodnotit změny neznamená oprávnění spustit jeho skripty, zveřejnit nález nebo změnit kód. Práce se může omezit na soukromý návrh uživateli.
- **Dlouhodobý cíl:** plánovat dílčí kroky, pravidelně vyhodnotit doložený pokrok a reagovat na překážky; změnu uživatelského cíle předložit jako návrh.

První scénář je cílový příklad, nikoli závazek přidat Teams či plnou práci s dokumenty do prvního řezu. Jeho minimum používá syntetickou událost a místní úkol.

Vedle technických testů měřit užitečnost iniciativ, nutné opravy, přehlédnuté důležité podněty, cenu dokončeného úkolu a zátěž oznámení. Bezpečnostní testy jsou povinná hranice; kvalitu LLM ověřovat zvlášť na sadě syntetických situací včetně nejednoznačnosti. Počet autonomních akcí sám není ukazatel úspěchu.

## 10. Rozhodnutí a doporučené výchozí řešení

| Rozhodnutí | Doporučení / okamžik uzavření |
|---|---|
| Výchozí granty | V prvním řezu explicitní účel, zdroje, operace a limity; nejprve schvalovací cesta, poté omezený grant |
| Odhlášení vs. autonomie | Uživatel při plánování PR 1D zvolil: logout ruší pouze interaktivní session, běhy pokračují v platném pověření. PR 1D má přidat pozastavení, pokračování a zrušení běhu na `/approvals`; zákaz účtu a revokace blokují další práci. Runtime i ovládání implementuje PR 1D; ověření a provozní hranice jsou v RUNTIME.md |
| Nové nezávislé cíle | Výchozí návrh uživateli; automatická aktivace jen podle předem výslovného pověření |
| Odvozená data | Vymezit povolené účely, publikum a řešení smíšených zdrojů před jejich použitím; minimální postup v SECURITY.md |
| Modelové zpracování | Před reálnými daty stanovit povolené poskytovatele, zdroje, retenci a fallback |
| Fronta a runtime | Malé společné jádro + scénářové adaptéry podle Provisional ADR-016; PostgreSQL a worker ověřit PR 1D, další infrastrukturu přidat jen podle prokázané potřeby |
| Sandbox | Zvolit před prvním generovaným kódem; ověřit hardware, síťovou izolaci a provoz |
| Retence a obnova | Před reálnými daty sladit odstranění originálů/odvozenin s minimálním auditem a zálohami |

Dokumentace neuděluje runtime granty. Výchozí nevyřešená oprávnění znamenají neprovést dotčenou akci; neblokují syntetický vývoj ani nezávislé části práce.
