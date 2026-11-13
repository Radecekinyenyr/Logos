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
5. Rizikové akce vyžadují konkrétní explicitní serverově uložené schválení svázané s přesnou verzí záměru. Upravený záměr = nové schválení. Zamítnutí má být skutečně vynuceno.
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
