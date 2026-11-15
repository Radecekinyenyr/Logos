# LOGOS — řídicí specifikace

**Verze:** 0.5 · **Stav:** schválený produktový směr, technické detaily ve vývoji · **Aktualizováno:** 15. 11. 2026
**Účel:** jediný aktuální přehled požadované podoby a fungování Logosu. Historie změn je v Gitu. Podrobnější technický plán je v `docs/`.

## 1. Vize a zásady

Logos je **osobní inteligentní vrstva nad digitálním prostředím uživatele**. Propojí povolené aplikace, zařízení a data v jednotném rozhraní. Funguje jako asistent i proaktivní systém, který nachází souvislosti a podle kontrolovaných oprávnění navrhuje či provádí akce. Dlouhodobým cílem je sofistikovaný a výrazně autonomní systém, schopný řešit vícefázové náročné úkoly s dohledatelností a kontrolou uživatele.

**Principy:**
- Funkční malá řešení před předčasnou komplexitou a vizuálním dolaďováním.
- Modulární architektura se stabilními rozhraními a regresními testy.
- Uživatelská kontrola nad daty, oprávněními, rozpočty, automatizacemi a autonomií.
- AI jako vyměnitelná služba, nikoli autorita pro přístupová pravidla či jediný držitel dat.
- Větší autonomie = přísnější audit, srozumitelnější zdůvodnění a řízená schválení.
- Návrh celé vize, ale podrobně navrhovat vždy nejbližší implementovanou část.

## 2. UI a používání

Jedna aplikace pro **iPhone, MacBook a web**, synchronizace dat; výchozí instalovatelná webová aplikace (PWA). Tmavý monochromatický styl (černé, antracitové, šedé a bílé tóny), minimalistický a funkčně přehledný.

Hlavní sekce:
1. **Login:** e-mail + heslo v centrálním formuláři; jiné možnosti později.
2. **Dashboard:** podstatné informace, události, oznámení a rychlé odkazy. Obsah widgetů konfigurovatelný; přesuny a změny rozměrů až v další fázi. Bez přeplnění.
3. **TV / read-only režim:** samostatná celoobrazovková informační tabule pro větší monitor, serverově vynucené read-only, výchozí skrytí citlivého obsahu.
4. **AI chat:** historie vlevo, konverzace uprostřed, zpočátku text, zdroje, historii, řízené nástroje a schvalování akcí; multimodalita postupně.
5. **Automatizace:** oddělit aktivní/neaktivní, filtrovat a vyhledávat, zobrazovat historii, chyby, zdravotní stav, přepínání; aktivace != bezchybnost.
6. **Builder:** zpočátku jednoduchý seznam kroků nad verzovanou grafovou definicí workflow; později drag-and-drop grafový editor podobný Make.
7. **Soubory:** jednoduchý správce vlastních a připojených zdrojů, jasně odlišený původ a práva.
8. **Úkoly a kalendář:** vlastní prostor, ukázání povinností a vazeb na původní zdroje.
9. **Centrum schvalování:** samostatné přehledné žádosti a historie; u rizikové akce zobrazit důvod, plán, dopady, podklady, rizika, vratnost a přesný rozsah souhlasu.
10. **Nastavení:** integrace, oprávnění, limity AI a provozní informace.

Jednotná postranní navigace na desktopu; mobilní varianty přizpůsobit podle velikosti obrazovky. UI smí být postupně přepracované bez změny bezpečnostních hranic a podstaty datového modelu.

## 3. Funkcionality

- **F01 — Jednotné rozhraní:** dashboard, chat, úkoly, automatizace, schvalování, soubory.
- **F02 — Integrace:** e-mail, kalendář, cloudové dokumenty, další služby a zařízení; rozsah stanovuje uživatel.
- **F03 — AI asistent:** vyhledává a propojuje informace z povolených zdrojů, vysvětluje a vytváří návrhy a řízené příkazy v přirozeném jazyce.
- **F04 — Proaktivní analýza:** podle povolení vyhodnocuje e-maily, dokumenty, obrázky a události a odvozuje termíny, vztahy a akce.
- **F05 — Automatizace:** spouštěče, kroky, podmínky, akce; cílově vizuální a jazykové vytváření. Běží bez otevřené aplikace. Verze a audit běhů.
- **F06 — Kontrolovaná autonomie:** rozlišovat přímý autorizovaný příkaz uživatele, návrh AI a automatizaci. Ruční vytvoření vlastního soukromého místního úkolu bez dalších účinků nevyžaduje druhé potvrzení. Bezpečné akce mohou běžet automaticky v rozsahu platného pověření; rizikové/nejasné vyžadují konkrétní schválení. Backend ověřuje oprávnění, pověření k provedení a riziko konkrétní operace. Původ obsahu a autorizační základ se evidují odděleně; model ani klient je nemohou autoritativně určit.
- **F07 — Osobní znalostní vrstva:** metadata, indexy, odkazy na originály, historie a vztahy; nesmí se zaměňovat s původními daty.
- **F08 — Osobní cloud:** na domácím serveru, správa souborů, časem synchronizace a sdílení.
- **F09 — Více zařízení:** přístup a synchronizace na iPhone, Mac a web.
- **F10 — Digitální archiv (dlouhodobě):** do vlastní infrastruktury importovat dostupné původní digitální exporty a historii (dokumenty, e-maily, konverzace a další data), strukturovat a uchovat jejich provenienci. **Není prioritou MVP.** Respektovat soukromí a práva dalších osob, platformní omezení; jedna kopie v archivu není záloha.

## 4. Architektura a modularita

Hlavní logické moduly: UI, Core API/Auth, AI Orchestrator, Automation Engine, Policy & Approval, Integration Manager, Data & Storage, Audit & Notifications, Tasks/Calendar. Externí konektory za adaptéry. UI nesmí implementovat privilegované operace; AI neobchází Policy. Doménová logika je izolovaná od modelových poskytovatelů a grafického builderu.

**Pracovní technický směr, nikoli nezměnitelné rozhodnutí:** React / Next.js (PWA); TypeScript / Node.js modulární monolit; PostgreSQL; soubory na vlastním serveru; OpenAI API přes vyměnitelnou službu; Gmail a Google Calendar oficiálním OAuth; Linux + Docker Compose; bezpečný přístup přes VPN; samostatný worker při zavedení dlouhotrvajících úloh. Podrobnosti v `docs/ARCHITECTURE.md` a ADR.

Každý modul má explicitní odpovědnost, veřejný kontrakt a testy. Významné změny vyžadují regresní/integrace ověření a podle potřeby datové migrace. Nezávislost není absolutní, ale kontrolované závislosti mají minimalizovat dopad změn.

## 5. Bezpečnost a data

- **S01:** Nejmenší oprávnění pro integrace a jednoznačný rozsah analýzy osobních dat.
- **S02:** Každá chráněná operace vyžaduje serverovou autorizaci. Samostatné schválení závisí na riziku, původu vyvolání a platném pověření; nenahrazuje chybějící oprávnění ani scope. Rizikové akce čekají na konkrétní souhlas svázaný s přesnými parametry.
- **S03:** Importované e-maily, stránky a dokumenty jsou nedůvěryhodný obsah, nemohou přepsat pravidla.
- **S04:** Audit zdroje, záměru, rozhodnutí, provedení a výsledku; idempotence externích akcí.
- **S05:** Ochrana tajemství a OAuth tokenů, obnovitelné zálohy; do AI API jen nezbytný kontext.
- **S06:** Evidovat spotřebu a nastavit uživatelské limity AI.
- **S07:** Schválení komplexních akcí ukáže co/proč, důsledky, rizika, vratnost a rozsah pravomoci; změna záměru vyžaduje nové posouzení.
- **S08:** Archiv původních dat je odvozené znalostní vrstvě nadřazen v otázkách původu; TV režim nesmí odhalovat citlivá data.

## 6. Etapy

1. **MVP 0.1:** skutečné přihlášení, UI, textový AI chat, Gmail, Calendar, úkoly, schvalování, audit, jedna kompletní automatizace „e-mail → analýza → úkol → kalendář“.
2. **0.2:** obecně konfigurovatelné lineární automatizace, oznámení a základní úpravy widgetů.
3. **0.3:** Google Drive, dokumenty a obrazové vstupy, indexace a kontextové hledání.
4. **Další:** osobní cloud, digitální archiv, grafový builder, vyšší autonomie, pokročilá multimodalita a případný lokální agent.

**MVP musí** bezpečně zpracovat testovací e-mail, správně zachytit nebo vyžádat upřesnění termínu, nevytvořit duplicity, respektovat schválení a ukázat audit na mobilu i MacBooku. Součástí ověření jsou chyby API, nejednoznačná data a škodlivé instrukce v e-mailu.

## 7. Spolupráce a změny

Diskuse → výslovné schválení → aktualizace tohoto dokumentu. Git uchovává historii. Vývoj probíhá v malých dokončených krocích s testy, což je prioritou před rozšiřováním návrhu UI. Při navázání na jiný chat je primárním kontextem `LOGOS.md` a kód, nikoli pouze paměť konverzace.

## 8. Otevřené otázky (neblokují kostru projektu)

- Hardware domácího serveru, prostor a ověřená strategie záloh.
- Rozsah importovaných dat a jejich retence / možnosti odstranění.
- Konečná autentizační knihovna, ORM, provozní infrastruktura a detaily deploymentu.
- OAuth rozsahy, testovací Google Cloud projekt a případné požadavky verifikace.
- Výběr fronty/workeru po prvním skutečném use case.
