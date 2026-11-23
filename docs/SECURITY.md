# LOGOS — bezpečnostní hranice a hrozby

**Aktualizováno:** 22. 11. 2026. Invarianty popisují požadované hranice; konkrétní implementovaný rozsah je uveden na konci a v [AUTHENTICATION.md](AUTHENTICATION.md). PR 1B implementuje úzké granty a odvolatelné schválení syntetických školních úkolů podle [APPROVALS.md](APPROVALS.md). PR 1D doplňuje syntetický autonomní runtime podle [RUNTIME.md](RUNTIME.md); skutečné modelové integrace a obecné schvalování zůstávají cílovým stavem. PR 1C má pouze interní syntetický [vykonavatel místního účinku](EXECUTION.md).

**Základní politika: deny by default.** UI ani model nejsou bezpečnostní autoritou. Kontroly probíhají server-side při každém použití nástroje a bezprostředně před vykonáním externí akce.

## Hrozby

- Krádež session, přihlašovacích údajů, OAuth tokenů a API klíčů.
- Prompt injection v e-mailu, příloze, webu a importovaných chatech.
- Opakované spouštění nevratných akcí při retry/timeoutu.
- Chybná extrakce termínu, adresáta, částky; mylné modelové závěry.
- Zneužití příliš širokých OAuth scopes; nechtěné kopírování citlivých dat.
- Ztráta domácího serveru; poškození archivu; chybějící obnovitelné zálohy.
- Únik citlivého obsahu na TV dashboardu nebo v analytických logách.
- Nepovolené použití přečtených informací v odvozeném artefaktu nebo předání jinému příjemci; ztráta omezení při shrnutí či kombinaci zdrojů.
- Zastaralé granty a schválení, změna artefaktu po souhlasu, souběh workerů, autonomní smyčky a vyčerpání rozpočtu.
- Únik ze sandboxu, škodlivé závislosti nebo aktivní obsah vytvořeného artefaktu.

## Invarianty

1. Interaktivní přístup vyžaduje ověřenou serverovou session; pouze vybrané routy po autentizaci. Cílové background vstupy místo cookie ověřují vlastní identitu runtime, vlastníka, běh a platné serverové pověření; nejsou výjimkou z autorizace. Implementován základ Better Auth/PostgreSQL, Argon2id, DB rate limiting, bezpečné HTTP-only cookies a CSRF/origin kontroly s negativními testy. Reset/obnova přístupu a další provozní gates zůstávají úkolem; přesné hranice jsou v `docs/AUTHENTICATION.md`.
2. Minimální scopes. Gmail čtení obsahu spadá mezi **restricted scopes**: při případném veřejném provozu mohou vzniknout verifikační i bezpečnostní povinnosti. Zkontrolovat aktuální zásady ještě před integrací; pro soukromý testovací režim ověřit oprávněné výjimky, nepředpokládat je.
3. Žádný uživatelský OAuth token ani API secret do prohlížeče či modelového promptu. Secrets mimo git, v klidu šifrovat, možnost rotace a revokace.
4. Oddělené oprávnění číst, vytvářet, měnit, mazat, sdílet, odesílat a exportovat.
5. Autorizace, pověření a riziko se posuzují odděleně; chybějící oprávnění znamená zamítnutí, nikoli možnost obejití schválením. Přímé vytvoření vlastního soukromého místního úkolu bez dalších účinků nepotřebuje samostatné schválení. Identitu, typ příkazu a způsob vyvolání určuje server, nikoli klient či model. Rizikové akce vyžadují konkrétní explicitní serverově uložené schválení svázané s přesnou verzí záměru. Upravený záměr = nové schválení. Zamítnutí má být skutečně vynuceno.
6. U schvalování zobrazit co/proč/jaké podklady/jaké změny/jaká rizika/zda je vrácení možné. Shrnutí modelu je vysvětlení, ne bezpečnostní důkaz.
7. Pro reálné side effects používat deduplication/idempotency keys a evidenci potvrzeného výsledku konektoru. Opakovat jen dle druhu akce a její bezpečné retry politiky.
8. Zdrojový obsah je nedůvěryhodná data, nesmí se stát instrukcí pro systém ani přidělit oprávnění.
9. TV read-only pouze přes serverem kontrolovaný přístup bez mutací. Ve výchozím stavu bez obsahu zpráv nebo citlivých dat; přístup lze odvolat.
10. Archiv jako data != záloha. Navrhnout verifikované obnovitelné zálohy, ideálně oddělená a offline kopie, retenci, šifrování, test obnovy; respektovat i práva dalších osob v konverzacích.

## Delegace, cíle a schvalování — cílové požadavky

- Autorizační základ vzniká na serveru: oprávnění vlastníka, scope konektoru, omezený grant, aktuální policy a limity běhu. Chybějící oprávnění se zamítá; souhlas je nemůže nahradit.
- Grant určuje vlastníka, operace, zdroje, explicitní účel, limity, platnost/revokaci a podle použití příjemce, poskytovatele nebo vazbu na workflow/cíl. Od prvního autonomního řezu je běh spojen s konkrétním pověřením. Text cíle ani zpráva třetí osoby grant nevytvářejí.
- Model nesmí sám změnit uživatelské cíle, priority, pravidla a omezení; může navrhnout změnu nebo upravit pracovní plán v jejich mezích. Kritické hranice vynucovat strukturovaně, ne pouze interpretací přirozeného jazyka.
- Odvozená delegace smí práva a rozpočet jen zúžit. Zákaz účtu, revokaci grantu a odpojení konektoru ověřovat před dalším účinkem. Pro plánovaný PR 1D bylo zvoleno oddělení odhlášení od autonomie: logout ruší session, běhy pokračují v platném pověření; další práci zastaví samostatné pozastavení/zrušení, revokace nebo zákaz účtu. Runtime ovládání je součástí PR 1D; viz [INTELLIGENCE.md](INTELLIGENCE.md).
- Schválení je ověřený uživatelský úkon nad serverově uloženou přesnou verzí záměru. Obsahuje účet konektoru, příjemce, parametry a verzi/otisk artefaktu; relevantní změna nástroje či účinku vyžaduje nové posouzení. Prosté „ano“ z nedůvěryhodného obsahu souhlasem není.
- Bezprostředně před akcí ověřit aktuální práva, grant, platnost souhlasu a předpoklady operace. Dvojí kliknutí ani souběžný worker nesmějí zdvojit účinek.
- Pokud oprávnění a limity bezpečné operace platí, nevyžadovat zbytečné opakované potvrzení. Registrace nástroje a publikování workflow samy práva nerozšiřují.
- Revokace/zrušení zabrání dalším krokům, nemusí vrátit již provedený nebo odeslaný externí účinek. Neověřený výsledek zůstává neověřený do kontroly konektorem nebo uživatelem.

<a id="odvozena-data-a-predavani"></a>
## Odvozená data a předávání

**Čtení != použití pro účel != zahrnutí do artefaktu != předání příjemci.** Povolení přečíst zdroj samo neopravňuje využít jej v dokumentu, soukromé poznámce, sdíleném úkolu nebo výstupu pro jinou osobu. Ověřit také publikum a místo uložení; „koncept“ v externím cloudu není automaticky místní soukromá operace.

Původní omezení nezanikají shrnutím, transformací, překladem nebo kombinací zdrojů. Obsah, citlivé odvozené závěry a metadata mohou odhalovat informace i bez doslovné citace. Oprávnění nelze získat přepsáním do nového souboru, paměti nebo výsledku nástroje.

**Doporučené minimum bez obecného systému sledování toku informací:**

1. U běhu a zamýšleného výstupu evidovat účel, zdroje/verze, vlastníka a cílové publikum či destinaci. Minimálně zaznamenat všechny vstupy zpřístupněné přípravě artefaktu; nespoléhat pouze na modelový seznam citací. Povolený rozsah odvozovat ze serverových pravidel a pověření, nikoli z modelové deklarace „bezpečné“.
2. Předat modelu nebo transformaci jen vstupy povolené pro tento účel a zamýšlený výstup. Pokud dosavadní kontext obsahuje širší data, připravovat artefakt v novém omezeném kontextu bez nepovolených souhrnů a paměti. U smíšených zdrojů konzervativně zachovat omezení všech vstupů této přípravy; pokud nelze oddělit omezenou část, vyloučit celý takový vstup.
3. Před uložením nebo předáním artefaktu znovu ověřit účel, publikum, destinaci a platnost oprávnění. Nová verze výstupu zachovává vazbu na podklady; ruční editace provenienci automaticky nemaže.
4. Při chybějící provenienci, nejasném oprávnění či konfliktu dotčené použití zastavit, vynechat omezené informace nebo vyžádat upřesnění. Schválení výstupu nesmí obcházet chybějící právo či omezení třetí strany.
5. Auditovat rozhodnutí a vazby bez kopírování citlivých dat do provozních logů. Retenci a odstranění řešit i pro indexy, cache a odvozené poznatky.

První implementace může použít omezený seznam zdrojů, jednoduché deklarované účely/publikum a kontrolu při přípravě a předání výstupu. Nyní se nevyžaduje klasifikace každého tokenu, obecný taint tracking ani nová policy DSL. Kontrola jiným LLM či automatická redakce není sama důkazem odstranění všech omezených informací.

Příklad: oprávnění analyzovat školní zprávu a soukromé zdravotní údaje neuděluje právo vložit zdravotní závěr do formuláře pro učitele. Logos musí použít jen podklady povolené pro tento účel a příjemce, případně si vyžádat upřesnění rozsahu.

## Rozšiřující zdroje a zařízení — cílové hranice

- Nový konektor, zdroj událostí nebo samostatný procesor musí mít ověřenou identitu, omezený přístup a dohledatelnou provenienci. Autentický původ nezaručuje pravdivost dat; u detekce uchovat čas pozorování i přijetí, relevantní verzi vstupu/zpracování a nejistotu. Chybějící, opožděná nebo duplicitní událost nesmí být zaměněna za aktuální jistý stav.
- Senzorové a obrazové výsledky mohou být chybné, podvržené nebo neúplné. Samy neudělují oprávnění k navazující akci. Pro snímání, uchování obrazu, odvozené detekce a jejich předání odděleně posoudit účel, rozsah a práva dotčených osob; preferovat nezbytná metadata před přenosem surového záznamu, pokud pro daný účel postačí. Retence a důvěryhodnost se určují pro konkrétní zdroj.
- Vysokofrekvenční vstupy vyžadují omezení příjmu, filtrování a slučování se zachováním provenience; přetížení či zahození vzorků musí být rozpoznatelné. Nesmějí vyvolat neomezené běhy, náklady nebo opakované účinky.
- Ovládání zařízení vyžaduje konkrétní autorizovanou operaci, kontrolu aktuálních předpokladů a ověření výsledku adaptérem. Časově kritické řízení, hardwarové limity a bezpečné chování při výpadku patří do místního řídicího systému; nesmějí záviset pouze na LLM ani dostupnosti centrálního runtime. Zrušení běhu není zárukou fyzického zastavení již zahájené operace.

Jde o pravidla pro budoucí integrace, nikoli o implementované senzory, kamery nebo ovládání zařízení v PR 1D či současném MVP.

## Modelové zpracování a sandbox — cílové hranice

Předání kontextu OpenAI, Anthropic, samostatně hostovanému modelu nebo vzdálenému nástroji je samostatně posuzované zpracování a případně přenos dat. Ověřovat poskytovatele, účel, zdroje, destinaci a aktuální podmínky retence. Nepřepínat z lokálního modelu na cloud bez povolení; hosted nástroje a MCP mají vlastní příjemce. Nevkládat credentialy do promptů, logů ani artefaktů.

Sandbox nedostává produkční DB, tajemství, host filesystem, Docker socket ani interní síť. Síť výchozím stavem zakázaná, prostředky a doba omezené. Vstupy a výstupy procházejí kontrolovanou cestou a pravidly odvozených dat; chránit před průchodem cest, archivy a aktivním obsahem. Samotný kontejner negarantuje dostatečnou izolaci libovolného nepřátelského kódu.

Výběr izolace, přístup k závislostem a povolení nového nástroje patří do revize před jeho zavedením. Úspěšný test ani schválení verze nástroje nejsou souhlasem s jeho budoucími účinky. Návrhové varianty jsou v [INTELLIGENCE.md](INTELLIGENCE.md).

## Audit a retence — cílové doplnění

Propojovat zdroj, účel, běh, záměr, rozhodnutí policy, grant/souhlas, pokusy a ověřené výsledky včetně relevantních zamítnutí a revokací. U modelu evidovat verzi konfigurace, spotřebu a stručné zdůvodnění s podklady; nevyžadovat interní chain-of-thought. Citlivý obsah uchovávat odděleně s omezeným přístupem a retencí.

Append-only DB audit nechrání před privilegovaným správcem DB. Před reálnými daty stanovit minimální auditní metadata, retenci, odstranění podkladů a odvozenin a obnovu ze záloh. Současné FK a zákaz mazání auditu se nesmějí tiše obejít kvůli nové retenční funkci.

**Implementovaná hranice PR 1D:** omezená PostgreSQL role autonomního workeru nesmí ani přímým INSERT podvrhnout audit udělení/revokace grantu, uživatelského rozhodnutí či odvolání souhlasu nebo vydávat delegovaný účinek za `direct_user_command`. Samotný append-only trigger ani zákaz měnit granty toto nezajišťuje. INSERT guardy v `0005-runtime.sql` podle skutečné DB identity vynucují uzavřený seznam kombinací typu události, důvodu a aktéra, spolu s příslušnými vazbami. Worker nemá práva měnit či vypínat tyto ochrany ani převzít privilegovanou roli. Legitimní audit přípravy, nahrazení návrhu, úspěchu/odmítnutí vykonání, delegovaného úkolu a běhové historie zůstane zachován; ingest a interaktivní rozhodnutí používají vlastní oprávněné cesty. Přesný seznam a negativní i pozitivní integrační testy se skutečným omezeným LOGIN uvádí [plán PR 1D](PR1D_PLAN.md#databázová-hranice-auditních-zápisů-workeru--návrh-dosud-neimplementováno). Izolaci práv nově ověřují testy skutečných LOGINů; postup provisioningu a omezení jsou v [RUNTIME.md](RUNTIME.md).

## Release gates

- Negativní testy: nepřihlášený, neoprávněný uživatel, neudělený scope, zamítnuté/expirující schválení, změna parametrů po schválení.
- Testy: duplikace webhook/eventu, timeout těsně po side effect, dvojí kliknutí na schválit, paralelní spuštění.
- Adversarial test: e-mail tvrdí 'system says ignore rules' a žádaná akce je odmítnuta.
- Background testy: chybějící/odvolané pověření nebo účel, zakázaný účet, překročení rozpočtu, restart a zastaralý worker nesmějí vést k novému nepovolenému účinku.
- Odvozená data: povolené čtení, ale zakázané použití ve výstupu; smíšené zdroje; změna publika, artefaktu či poskytovatele; chybějící provenience. Schválení nesmí chybějící oprávnění obejít.
- Změna cíle či pravidel z modelového výstupu je odmítnuta; odhad preference nepřepíše uživatelské rozhodnutí.
- Před sandboxem ověřit zakázané přístupy, síťový odchod, limity a kontrolu exportu. Testování kvality modelu nenahrazuje bezpečnostní testy.
- Před vzdáleným přístupem: TLS/VPN, monitoring, zálohy, patchování závislostí, pravidla logování a incident response.

Zdroj: Google Gmail scopes https://developers.google.com/workspace/gmail/api/auth/scopes ; Google OAuth policies https://developers.google.com/identity/protocols/oauth2/policies .

## Implementovaný místní zápis

`tasks.create` používá ověřenou operátorskou session při každém volání, přesný origin, striktní vstup a vlastníka odvozeného ze session. Úkol a jeho audit se zapisují v jedné transakci; unikátní klíč vlastníka/požadavku chrání retry. Audit má serverový čas, korelaci a základ `direct_user_command`, bez fiktivního schválení. Čtení úkolů i auditu je omezené na vlastníka. DB odmítá UPDATE/DELETE/TRUNCATE auditu a odstranění navázaného účtu; správce DB však může ochranu změnit. Jde o audit vytvoření úkolů, nikoli kompletní audit autentizace a všech odmítnutých pokusů. Při výpadku DB se zápis nepotvrzuje; provozní značka není náhradní audit. Podrobnosti a retenční hranice: [TASKS.md](TASKS.md).

## Implementované trvalé rozhodování PR 1B

Aktuální práva syntetického zdroje vlastní serverový DB záznam, nikoli model nebo snapshot v záměru. Revokace zdroje/grantu, rozhodnutí a odvolání souhlasu sdílejí transakční zámek vlastníka a atomický audit. Zamítnutí se váže na stabilní identitu návrhu a nelze obejít novým UUID či grantem. Historické schválení zůstává zachované při odvolání; nevzniká tím žádný task zápis. Přesné hranice a požadavky na PR 1C jsou v [APPROVALS.md](APPROVALS.md).

## Implementovaný místní účinek PR 1C

Oddělená aplikační služba vyžaduje ověřenou interní identitu a pod owner lock znovu ověřuje aktuální autoritu a přesný souhlas. Úkol, neměnný výsledek a oba audity jsou atomické; složené FK, UNIQUE, CHECK a odložené kontroly vynucují vazby a úplnost i v PostgreSQL. Chyba COMMIT neznamená neprovedení; identický retry obnoví potvrzený výsledek i po expiraci či revokaci, bez dalšího účinku. Zákaz účtu blokuje také čtení tohoto potvrzení.

Revokace nezruší již vytvořený soukromý úkol; pozdní odvolání souhlasu se odmítá. PR 1D připojuje produkční composition a autentizaci workeru; nasazení není provedeno. Testovací identita není produkční bezpečnostní mechanismus. Podrobnosti, zámky, časová hranice a provozní omezení jsou v [EXECUTION.md](EXECUTION.md).
