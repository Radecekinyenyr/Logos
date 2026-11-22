# LOGOS — řídicí specifikace

**Verze:** 0.7 · **Stav:** schválený produktový směr, technické detaily ve vývoji · **Aktualizováno:** 21. 11. 2026
**Účel:** jediný aktuální přehled požadované podoby a fungování Logosu. Popisuje cílové chování, nikoli seznam hotových funkcí. Implementovaný stav a postup jsou v [roadmapě](docs/ROADMAP.md), technická koncepce v [architektuře](docs/ARCHITECTURE.md) a [inteligentní vrstvě](docs/INTELLIGENCE.md). Historie změn je v Gitu.

## 1. Vize a zásady

Logos je **univerzální, modulární a rozšiřitelná inteligentní platforma nad osobním a digitálním životem uživatele**. Propojuje informace z povolených zdrojů, vyhodnocuje souvislosti a prostřednictvím připojených modulů vykonává autorizované operace. Uživatel stanovuje cíle, priority, pravidla a rozsah pověření; Logos samostatně navrhuje postup, provádí povolené kroky a ověřuje výsledky.

Propojuje **reaktivní práci** na přímém zadání, **proaktivní iniciativu** na základě relevantních změn a souvislostí a **dlouhodobou cílovou autonomii** s průběžným plánováním a vyhodnocováním pokroku. Může vytvářet a upravovat dílčí plány v povoleném rozsahu. Nové samostatné cíle navrhuje; aktivovat je může jen podle výslovného pověření uživatele.

Cílově pracuje s různorodými podporovanými zdroji: školními a pracovními systémy, e-mailem, kalendáři, komunikačními službami, soubory, programátorskými projekty a vlastními znalostními databázemi; později také se senzory, domácí automatizací, kamerovými detekcemi či provozem 3D tiskáren. Jde o příklady otevřeného směru, nikoli uzavřený katalog nebo rozšíření současného MVP. Školní scénář ověřuje první společné mechanismy; neurčuje hranice produktu.

**Principy:**
- Funkční malé celky před předčasnou komplexitou a vizuálním dolaďováním.
- Uživatelská kontrola nad daty, cíli, prioritami, oprávněními, rozpočty a autonomií.
- Bez souhlasu neměnit uživatelem stanovené cíle, priority, pravidla či omezení a nerozšiřovat vlastní oprávnění. Konflikt či neefektivnost oznámit a navrhnout změnu; do rozhodnutí pokračovat jen v neproblematické práci.
- Iniciativa ani modelový návrh nezakládají oprávnění. V platném pověření pracovat bez opakovaných potvrzení; rizikové a nejasné kroky předložit uživateli.
- AI je vyměnitelná služba, nikoli autorita pro přístupová pravidla ani jediný držitel dat a stavu.
- Nové zdroje a schopnosti přidávat přes jasná rozhraní bez opakovaného přepisování společného jádra. Sdílet mechanismy běhu, obnovy, limitů a auditu; zachovat konkrétní pravidla jednotlivých domén a zdrojů.
- Navrhnout celou vizi, podrobně rozpracovávat a implementovat nejbližší část.

## 2. UI a používání

Jedna aplikace pro **iPhone, MacBook a web**, synchronizace dat; výchozí instalovatelná webová aplikace (PWA). Tmavý monochromatický styl (černé, antracitové, šedé a bílé tóny), minimalistický a přehledný.

Hlavní sekce:
1. **Login:** e-mail + heslo v centrálním formuláři; jiné možnosti později.
2. **Dashboard:** podstatné informace, události, oznámení a odkazy. Přehled cílů a autonomní práce: proč začala, stav, výsledky, náklady a možnost pozastavení. Obsah widgetů konfigurovatelný; přesuny a změny rozměrů později.
3. **TV / read-only režim:** samostatná celoobrazovková tabule, serverově vynucené read-only, výchozí skrytí citlivého obsahu.
4. **AI chat:** historie vlevo, konverzace uprostřed, text, zdroje, řízené nástroje a schvalování; multimodalita postupně.
5. **Automatizace:** aktivní/neaktivní, filtrování, vyhledávání, historie, chyby, zdravotní stav a přepínání; aktivace != bezchybnost.
6. **Builder:** zpočátku seznam kroků nad verzovanou grafovou definicí; později drag-and-drop grafový editor podobný Make.
7. **Soubory:** vlastní a připojené zdroje, jasně odlišený původ, práva a odvozené artefakty.
8. **Úkoly a kalendář:** povinnosti a vazby na původní zdroje.
9. **Centrum schvalování:** žádosti a historie; důvod, plán, podklady, dopady, rizika, vratnost, konkrétní obsah, příjemce a přesný rozsah souhlasu.
10. **Nastavení:** integrace, oprávnění, pověření, limity, provozní informace, povolení zpracovávat data modely a odvolání autonomie.

Jednotná postranní navigace na desktopu; mobilní varianty podle velikosti obrazovky. UI lze přepracovat bez změny bezpečnostních hranic a podstaty datového modelu. Správa cílů se může rozvíjet postupně bez předepisování nové obrazovky v prvním řezu.

Pro plánovaný background provoz platí: odhlášení ukončí interaktivní session, ale nepřeruší povolené běhy. Samostatné ovládání umožní běh pozastavit, obnovit nebo zrušit; zákaz účtu a revokace zastaví další práci. PR 1D tyto funkce implementuje pro první syntetický scénář; provozní stav a ověření jsou v [RUNTIME.md](docs/RUNTIME.md).

## 3. Funkcionality

- **F01 — Jednotné rozhraní:** dashboard, chat, úkoly, automatizace, schvalování, soubory.
- **F02 — Integrace a rozšiřující moduly:** postupně připojovat podporované datové zdroje, události, specializované zpracování a vykonávací schopnosti. Rozsah stanovuje uživatel; připojení zdroje samo neopravňuje ke všem operacím s jeho daty nebo zařízením.
- **F03 — AI asistent:** v přirozeném jazyce přijímá zadání, vysvětluje, vyhledává a propojuje informace z povolených zdrojů, plánuje více kroků, používá řízené nástroje a ověřuje výsledky. Nejasnosti přizná a vyžádá upřesnění.
- **F04 — Autonomní iniciativa:** rozpoznává relevantní události, povinnosti, problémy a příležitosti, i bez jednotlivého přímého příkazu. Práci zahajuje jen pro explicitní účel v rozsahu uživatelského pověření; respektuje priority, rozpočty a pozornost uživatele.
- **F05 — Automatizace:** ruční i agentní tvorba spouštěčů, kroků, podmínek a akcí; cílově vizuálně i přirozeným jazykem. Běží bez otevřené aplikace, používají verzované definice a audit. Editace nemění běžící verzi; vytvoření či aktivace workflow samo nepřiděluje oprávnění.
- **F06 — Kontrolovaná autonomie:** rozlišovat přímý autorizovaný příkaz, návrh AI a automatizaci. Ruční vytvoření vlastního soukromého místního úkolu bez dalších účinků nevyžaduje druhé potvrzení. Povolené bezpečné akce mohou běžet v platném odvolatelném pověření; rizikové/nejasné vyžadují konkrétní schválení. Backend ověřuje oprávnění, pověření a riziko. Původ obsahu a autorizační základ se evidují odděleně a neurčuje je model ani klient. Uživatel může další práci zastavit; již provedené účinky nemusejí být vratné.
- **F07 — Osobní znalostní vrstva:** metadata, indexy, odkazy, historie a vztahy oddělené od originálů. Rozlišovat doložená fakta, modelové hypotézy a uživatelská rozhodnutí; evidovat původ, aktuálnost a omezení použití.
- **F08 — Osobní cloud:** na domácím serveru, správa souborů, časem synchronizace a sdílení.
- **F09 — Více zařízení:** přístup a synchronizace na iPhone, Mac a web.
- **F10 — Digitální archiv (dlouhodobě):** import dostupných původních exportů a historie do vlastní infrastruktury se zachováním provenience. **Není prioritou MVP.** Respektovat soukromí a práva dalších osob i platformní omezení; archiv není záloha.
- **F11 — Dlouhodobé cíle:** uchovávat uživatelské cíle, priority, omezení a podmínky úspěchu. Samostatně vytvářet dílčí plány, sledovat pokrok, reagovat na překážky a obnovovat práci po přerušení. Změna plánu nesmí změnit uživatelské zadání ani pověření.
- **F12 — Izolovaná tvorba a rozšiřování:** v sandboxu připravovat artefakty a vytvářet či testovat nástroje. Přenos výsledků mimo sandbox a trvalé zpřístupnění nástroje podléhají kontrole; sandbox neuděluje produkční oprávnění a nezaručuje správnost výsledku.

## 4. Architektura a modularita

Logické odpovědnosti: UI, Identity/Auth, společný autonomní runtime a iniciativa, cíle a kontext, Automation Engine, Policy & Approval, konektory, specializované datové procesory, vykonávací adaptéry, Data & Storage, Audit & Notifications a doménové moduly jako Tasks/Calendar. Jde o odpovědnosti v současném modulárním monolitu, nikoli požadavek na samostatné služby. Chat, autonomní běhy i workflow podle potřeby používají společné řízené aplikační služby; nemusejí mít stejný způsob spouštění. Interpretace a plánování jsou oddělené od autorizace, provedení a ověření výsledku.

Společné mechanismy nesmějí bez konkrétního důvodu záviset na školním scénáři, jediném konektoru nebo AI poskytovateli. Konektor zpřístupňuje data, zdroj událostí hlásí změny, specializovaný modul může nezávisle vyhodnocovat například obraz a vykonávací adaptér poskytuje konkrétní povolené operace. Zpracování může probíhat lokálně a předávat pouze nezbytnou strukturovanou událost s původem a nejistotou; různé nároky na latenci, soukromí a výkon nevyžadují jediný způsob výpočtu.

Cílově Logos podporuje OpenAI, Anthropic a postupně lokální či samostatně hostované modely; schopnosti se mohou lišit. Autoritativní stav cílů, pověření a běhů zůstává v Logosu. Uživatel určuje, která data smí zpracovávat který poskytovatel.

**Pracovní technický směr:** React / Next.js (PWA), TypeScript / Node.js modulární monolit, PostgreSQL, soubory na vlastním serveru, OpenAI jako první modelový adapter, Gmail a Google Calendar oficiálním OAuth, Linux + Docker Compose, bezpečný přístup přes VPN a worker pro dlouhotrvající úlohy. Konkrétní volby a jejich stav určují [ADR](docs/DECISIONS.md).

Nové moduly a závislosti přidávat pro doloženou potřebu; veřejné kontrakty a relevantní testy mají omezit dopad změn. Podrobnosti patří do technické dokumentace.

## 5. Bezpečnost a data

- **S01:** Nejmenší oprávnění a jednoznačný rozsah analýzy osobních dat. Oprávnění číst informaci samo neopravňuje použít ji v odvozeném artefaktu ani předat jinému příjemci; kontrolovat účel, použité zdroje a cílové publikum.
- **S02:** Každá chráněná operace vyžaduje serverovou autorizaci. Interaktivní příkaz ověřuje session; autonomní běh vlastní identitu a platné uživatelské pověření. Schválení nenahrazuje chybějící oprávnění či scope. Rizikové akce čekají na souhlas přesné verze záměru.
- **S03:** Importované zprávy, dokumenty, weby a výsledky nástrojů jsou nedůvěryhodná data; nemohou přepsat pravidla ani přidělit oprávnění.
- **S04:** Audit zdroje, účelu, záměru, autorizačního rozhodnutí, provedení a výsledku; idempotence a bezpečné řešení neověřených výsledků.
- **S05:** Ochrana tajemství a OAuth tokenů, obnovitelné zálohy. Do modelu jen nezbytný kontext povolený pro daný účel a poskytovatele. Zpracování externím modelem je přenos dat; zákaz odeslání zprávy jej nenahrazuje.
- **S06:** Uživatelské limity nákladů, času, počtu kroků, souběhu a oznámení; možnost pozastavit nebo odvolat autonomii.
- **S07:** Schválení ukáže konkrétní obsah a dopady včetně artefaktů a příjemců. Změna záměru vyžaduje nové posouzení; platné oprávnění a souhlas ověřit znovu před provedením.
- **S08:** Originály a odvozené poznatky mají dohledatelný vztah; shrnutí ani transformace neruší omezení použití zdrojů. TV režim nesmí odhalovat citlivá data.
- **S09:** Generovaný kód běží izolovaně bez produkčních přístupů; jeho výstup ani úspěšný test nezakládají oprávnění k nasazení nebo sdílení.
- **S10:** Senzorová či obrazová detekce je nejistý podklad, nikoli oprávnění nebo zaručený fakt. Zpracování respektuje práva dotčených osob. Časově kritické a bezpečnostní řízení zařízení musí fungovat i bez vzdáleného modelu či centrálního runtime.

Konkrétní bezpečnostní pravidla včetně odvozených dat jsou v [SECURITY.md](docs/SECURITY.md).

## 6. Etapy

1. **První autonomní řez v rámci MVP:** syntetická událost → vyhodnocení modelem → přesný návrh místního úkolu → policy, schválení nebo omezený grant → zápis a audit. Jeden školní scénář ověřuje malé společné runtime jádro se scénářovými adaptéry. Od počátku explicitní účel, vazba na uživatelské pověření, trvalý stav a bezpečná obnova. Rozdělit do menších ověřitelných PR; dokončení jednotlivého PR neznamená dokončení celku.
2. **Dokončení MVP 0.1:** skutečné přihlášení, UI, textový AI chat, Gmail, Calendar, úkoly, schvalování, audit a úplná vertikála „e-mail → analýza → úkol → kalendář“. Brzy ověřit přenositelnost druhým modelovým adapterem.
3. **Další rozvoj:** plnohodnotná správa dlouhodobých cílů, konfigurovatelné lineární automatizace, oznámení; Google Drive, dokumenty, obrazové vstupy a kontextové hledání.
4. **Později:** sandbox pro generovaný kód a nové nástroje, osobní cloud, digitální archiv, grafový builder, pokročilá multimodalita a další lokální schopnosti.

První řez nevyžaduje plný systém dlouhodobých cílů. **MVP musí** bezpečně zpracovat testovací e-mail, zachytit nebo vyjasnit termín, nevytvořit duplicity, respektovat pověření/schválení a ukázat audit na mobilu i MacBooku. Ověřit chyby API, restart, revokaci, nejednoznačnost, škodlivé instrukce i nepovolené použití odvozených dat. Podrobné etapy a podmínky před reálnými daty jsou v [ROADMAP.md](docs/ROADMAP.md).

## 7. Spolupráce a změny

Diskuse → výslovné schválení → aktualizace specifikace. Schválení dokumentace není pověřením k implementaci dalších funkcí ani k nasazení. Git uchovává historii. Vývoj probíhá v malých dokončených krocích s testy. Při navázání na jiný chat je primárním kontextem tato specifikace, technická dokumentace a kód.

## 8. Otevřené otázky

- Hardware, provoz sandboxu, prostor a ověřená strategie záloh.
- Retence a odstranění originálů, odvozených dat, artefaktů a auditu.
- Výchozí rozsah autonomních grantů mimo první omezený scénář.
- Povolené účely, zdroje, příjemci a poskytovatelé zpracování dat.
- Konečná auth knihovna, ORM a provozní infrastruktura; současné volby bez důvodu neměnit.
- OAuth scopes, testovací projekt a požadavky verifikace.
- Ověření doporučené fronty/workeru a konkrétní izolace před jejich zavedením.
