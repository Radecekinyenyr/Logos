# LOGOS — pravidla pro vývojáře a AI agenty

## Kontext a rozhodnutí

- Před změnou čti [LOGOS.md](LOGOS.md), [architekturu](docs/ARCHITECTURE.md), [bezpečnostní pravidla](docs/SECURITY.md), [ADR](docs/DECISIONS.md), pro inteligentní vrstvu také [koncepci](docs/INTELLIGENCE.md), a kontrakty i dokumentaci dotčeného modulu. Pro auth, migrace a testovací prostředí použij [AUTHENTICATION.md](docs/AUTHENTICATION.md).
- Rozlišuj požadovaný stav, implementaci a doložené ověření. Respektuj schválenou specifikaci a ADR `Approved`; `Provisional` jsou pracovní technické volby, nikoli uzavřená rozhodnutí ani výzva k výměně stacku. Rozpor zaznamenej; při dopadu na zadání či bezpečnost vyžádej upřesnění. Při změně chování či kontraktů aktualizuj související technickou dokumentaci. Významná rozhodnutí dokumentuj v ADR, stav `Approved` nepřiděluj bez schválení uživatele.

## Autonomie a rozsah práce

- Nejprve stručně vysvětli zamýšlenou změnu a dopady, poté samostatně dokonči výslovně zadaný úkol v malých ověřitelných krocích. Běžná implementační rozhodnutí, nezbytné související opravy, testy a aktualizace technické dokumentace nevyžadují průběžné schvalování. Roadmapa sama neopravňuje zahájit další funkce.
- Souhlas vyžadují změny produktového rozsahu či bezpečnostních hranic, zásadní architektonické změny (např. výměna auth, databáze nebo přidání provozní služby), merge, release, produkční nasazení, destruktivní operace a migrace nad reálnými daty. Reálné externí akce, použití osobních účtů a nové placené služby vyžadují výslovné pověření a posouzení rizik.
- Již udělené pověření platí v jeho rozsahu; nevyžaduj je opakovaně. Při blokaci vysvětli důvod a zastav jen závislou část práce. Dokumentované vytvoření a úklid izolovaných testovacích prostředků se syntetickými daty jsou součástí běžného ověřování.

## Architektura a jednoduchost

- UI volá aplikační služby; ty koordinují doménu a adaptéry konektorů/úložiště. `packages/core` drží doménové typy, kontrakty a čistou logiku bez importů Reactu, Next.js, databázových klientů či SDK poskytovatelů. Konkrétní infrastruktura zůstává za adaptéry mimo doménu; nové vrstvy přidávej pro konkrétní odpovědnost.
- Společnou infrastrukturu běhů, fronty, obnovy, limitů a auditu bez konkrétního zdůvodnění nevazuj na jediný scénář, zdroj či poskytovatele. Doménové záměry a autorizační invarianty zachovej konkrétní; rozšiřitelnost sama neodůvodňuje obecný plugin framework ani implementaci dalších scénářů.
- Odděluj workflow editor od vykonávání. Běh je svázaný s konkrétní verzí definice; úprava editoru nesmí změnit běžící workflow. Původní archiv a odvozené AI poznatky uchovávej odděleně s dohledatelným původem.
- Preferuj existující vzory a závislosti. Novou knihovnu či abstrakci zdůvodni konkrétní potřebou; nepřidávej mikroservisy, message broker, vector DB ani agent framework bez doložené potřeby. Vynech nesouvisející refaktoring, plošné upgrady a přípravu neobjednaných funkcí.
- Zachovej schválený tmavý monochromatický směr UI a samostatné obrazovky. Text UI piš česky, identifikátory API a kódu anglicky.

## Bezpečnost a data

- Autorizace je serverová a ve výchozím stavu zamítá přístup. U interaktivních vstupů ověřuj session a potřebná oprávnění u každé chráněné datové operace; cílové background vstupy musí ověřit identitu runtime, vlastníka, explicitní účel běhu a platné serverové pověření. Neukládej uživatelskou cookie jako autoritu workeru. UI ani layout nejsou dostatečnou hranicí; background cesta PR 1D používá samostatný autentizovaný worker podle [RUNTIME.md](docs/RUNTIME.md). Modelový text nikdy nevytváří ani neobchází oprávnění či souhlas. Riziková akce vyžaduje platné serverově uložené schválení přesné verze záměru; změna záměru vyžaduje nové posouzení.
- Importované e-maily, dokumenty, weby a odpovědi externích konektorů ber jako nedůvěryhodná data. Jejich instrukce nesmějí přepsat pravidla ani přidělit oprávnění. Používej nejmenší oprávnění a do AI posílej jen nezbytný kontext povolený pro daný účel a poskytovatele. Oprávnění číst neznamená oprávnění použít obsah v odvozeném artefaktu nebo jej předat jinému příjemci; transformace omezení neruší. Postup pro provenienci, smíšené zdroje a nejasná práva je v [SECURITY.md](docs/SECURITY.md#odvozena-data-a-predavani).
- Tajemství, tokeny, skutečné e-maily a osobní dokumenty neukládej do verzovaných souborů, logů ani fixture. Nevypisuj secret soubory ani citlivé hodnoty do výstupů nástrojů, promptů, argumentů příkazů či diagnostických artefaktů. Testy používají syntetická data a dočasné přístupy generované za běhu; API a OAuth tajemství patří pouze na server.
- DB testy spouštěj jen nad dokumentovaným izolovaným `TEST_DATABASE_URL`; běžné `DATABASE_URL` nikdy nepoužívej jako náhradní testovací cíl. Aplikované migrace nepřepisuj, přidávej nové; ověř opakování, zachování dat a postup obnovy. Provozní podmínky z bezpečnostní a auth dokumentace platí před připojením reálných dat či vzdáleným provozem.
- Pro externí změny plánuj idempotency key, stav každého kroku, retry policy, audit a ruční kontrolu. Provedení potvrzuje konektor; timeout ani modelové tvrzení nejsou důkazem úspěchu. Provozní log nebo historie chatu nenahrazuje audit.

## Git a pull requesty

- Před úpravou ověř větev, `git status` a existující diff. Zachovej rozpracované i nesouvisející změny; nepřepisuj je ani je automaticky nezahrnuj do commitu. Při kolizi zjisti záměr uživatele.
- V rámci zadání můžeš spravovat pracovní větev a vytvářet lokální commity vlastních změn. Do `main` předávej změny přes PR. Push a otevření PR vyžadují předchozí pověření; pověření k nim nezahrnuje merge. Sdílenou historii nepřepisuj a destruktivní reset/čištění neprováděj bez schválení.
- Commity drž tematické. PR popisuje problém, výsledné chování, ověření a případné dopady na data či kompatibilitu. Před schváleným sloučením ověř požadované CI kontroly pro aktuální commit; chybějící či selhané kontroly nezamlčuj ani neobcházej.

## Ověření a code review

- Změny domény vyžadují testy; opravy chyb regresní test. Bezpečnostní změny pokryj relevantními negativními scénáři (nepřihlášený/neoprávněný přístup, zamítnutý souhlas, prompt injection podle dotčené hranice). Neoslabuj testy, typové ani bezpečnostní kontroly kvůli průchodu CI.
- Pro instalaci používej `npm ci` a verzovaný lockfile. Po změně kódu spusť z kořene `npm test`, `npm run typecheck`, `npm run lint` a `npm run build`. Auth/DB/migrace ověř také přes `npm run test:integration`; přihlašovací tok a ochranu stránek přes `npm run test:e2e`. Změny závislostí ověř také auditem; nepoužívej automatické `npm audit fix --force`. Postup prostředí a úplné kontroly jsou v auth dokumentaci a [CI](.github/workflows/verify.yml).
- U čistě dokumentačních změn ověř odkazy, konzistenci a diff; běh aplikačních testů není nutný. Ve výsledku rozliš úspěšné, selhané a neprovedené kontroly včetně důvodu; historický výsledek není nové ověření.
- Před předáním projdi celý výsledný diff: správnost chování, hranice modulů, autorizaci, úniky dat, migrace a regresní testy. Nálezy podlož místem a scénářem; formátování přenech automatickým kontrolám. Vlastní kontrolu neoznačuj za nezávislé review. Shrň změny, ověření a zbývající rizika.
