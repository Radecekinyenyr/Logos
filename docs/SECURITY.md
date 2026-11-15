# LOGOS — bezpečnostní hranice a hrozby v0.1

**Základní politika: deny by default.** UI ani model nejsou bezpečnostní autoritou. Kontroly probíhají server-side při každém použití nástroje a bezprostředně před vykonáním externí akce.

## Hrozby

- Krádež session, přihlašovacích údajů, OAuth tokenů a API klíčů.
- Prompt injection v e-mailu, příloze, webu a importovaných chatech.
- Opakované spouštění nevratných akcí při retry/timeoutu.
- Chybná extrakce termínu, adresáta, částky; mylné modelové závěry.
- Zneužití příliš širokých OAuth scopes; nechtěné kopírování citlivých dat.
- Ztráta domácího serveru; poškození archivu; chybějící obnovitelné zálohy.
- Únik citlivého obsahu na TV dashboardu nebo v analytických logách.

## Invarianty

1. Ověřená serverová session; pouze vybrané routy po autentizaci. Implementován základ Better Auth/PostgreSQL, Argon2id, DB rate limiting, bezpečné HTTP-only cookies a CSRF/origin kontroly s negativními testy. Reset/obnova přístupu a další provozní gates zůstávají úkolem; přesné hranice jsou v `docs/AUTHENTICATION.md`.
2. Minimální scopes. Gmail čtení obsahu spadá mezi **restricted scopes**: při případném veřejném provozu mohou vzniknout verifikační i bezpečnostní povinnosti. Zkontrolovat aktuální zásady ještě před integrací; pro soukromý testovací režim ověřit oprávněné výjimky, nepředpokládat je.
3. Žádný uživatelský OAuth token ani API secret do prohlížeče či modelového promptu. Secrets mimo git, v klidu šifrovat, možnost rotace a revokace.
4. Oddělené oprávnění číst, vytvářet, měnit, mazat, sdílet, odesílat a exportovat.
5. Autorizace, pověření a riziko se posuzují odděleně; chybějící oprávnění znamená zamítnutí, nikoli možnost obejití schválením. Přímé vytvoření vlastního soukromého místního úkolu bez dalších účinků nepotřebuje samostatné schválení. Identitu, typ příkazu a způsob vyvolání určuje server, nikoli klient či model. Rizikové akce vyžadují konkrétní explicitní serverově uložené schválení svázané s přesnou verzí záměru. Upravený záměr = nové schválení. Zamítnutí má být skutečně vynuceno.
6. U schvalování zobrazit co/proč/jaké podklady/jaké změny/jaká rizika/zda je vrácení možné. Shrnutí modelu je vysvětlení, ne bezpečnostní důkaz.
7. Pro reálné side effects používat deduplication/idempotency keys a evidenci potvrzeného výsledku konektoru. Opakovat jen dle druhu akce a její bezpečné retry politiky.
8. Zdrojový obsah je nedůvěryhodná data, nesmí se stát instrukcí pro systém ani přidělit oprávnění.
9. TV read-only pouze přes serverem kontrolovaný přístup bez mutací. Ve výchozím stavu bez obsahu zpráv nebo citlivých dat; přístup lze odvolat.
10. Archiv jako data != záloha. Navrhnout verifikované obnovitelné zálohy, ideálně oddělená a offline kopie, retenci, šifrování, test obnovy; respektovat i práva dalších osob v konverzacích.

## Release gates

- Negativní testy: nepřihlášený, neoprávněný uživatel, neudělený scope, zamítnuté/expirující schválení, změna parametrů po schválení.
- Testy: duplikace webhook/eventu, timeout těsně po side effect, dvojí kliknutí na schválit, paralelní spuštění.
- Adversarial test: e-mail tvrdí 'system says ignore rules' a žádaná akce je odmítnuta.
- Před vzdáleným přístupem: TLS/VPN, monitoring, zálohy, patchování závislostí, pravidla logování a incident response.

Zdroj: Google Gmail scopes https://developers.google.com/workspace/gmail/api/auth/scopes ; Google OAuth policies https://developers.google.com/identity/protocols/oauth2/policies .

## Implementovaný místní zápis

`tasks.create` používá ověřenou operátorskou session při každém volání, přesný origin, striktní vstup a vlastníka odvozeného ze session. Úkol a jeho audit se zapisují v jedné transakci; unikátní klíč vlastníka/požadavku chrání retry. Audit má serverový čas, korelaci a základ `direct_user_command`, bez fiktivního schválení. Čtení úkolů i auditu je omezené na vlastníka. DB odmítá UPDATE/DELETE/TRUNCATE auditu a odstranění navázaného účtu; správce DB však může ochranu změnit. Jde o audit vytvoření úkolů, nikoli kompletní audit autentizace a všech odmítnutých pokusů. Při výpadku DB se zápis nepotvrzuje; provozní značka není náhradní audit. Podrobnosti a retenční hranice: [TASKS.md](TASKS.md).
