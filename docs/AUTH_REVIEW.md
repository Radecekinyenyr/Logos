# Revize autentizačního základu

**Datum:** 13. 11. 2026. **Rozsah:** [PR #1](https://github.com/Radecekinyenyr/Logos/pull/1), původní `feature/auth-foundation` na `cbdf34f1f61a453ca4dc78039d0666a74483f39e` vůči `main` na `359ad7574cf6e4f83fed3559870eb86c8c140868`.

Revize vychází z `AGENTS.md`, `LOGOS.md`, architektury, bezpečnostních invariantů a auth dokumentace. Opravy zachovávají Next.js, Better Auth, Argon2id, PostgreSQL a databázové session. Nevznikla další služba ani nový autorizační model. Aplikace zůstává demonstrací s přístupem operátora; tento výsledek sám neuzavírá podmínky pro práci s osobními daty nebo vzdálené nasazení.

## Nálezy a opravy

| Priorita | Původní problém | Výsledná oprava a důkaz |
|---|---|---|
| Vysoká | Rate limit přebíral klientské IP hlavičky bez definované důvěryhodné proxy. Změna podvrženého `X-Forwarded-For` mohla oddělit pokusy do dalších limitů. | `ipAddressHeaders: []` používá společný databázový limit pro danou cestu. Testy ověřují podvržené hlavičky, šestý pokus, souběžné požadavky a sdílení stavu více instancemi. |
| Vysoká | Kontrola přesné role `admin` neodmítala již vydanou session zakázaného účtu. Samotná kontrola stránek nepokrývala všechny endpointy poskytovatele. | Operátorský guard ověřuje roli i `banned`. Společný hook odmítne zakázanou session také na auth/admin API, přičemž odhlášení zůstává dostupné. Testy pokrývají existující session, seznam účtů, změnu profilu, odhlášení a další login. |
| Vysoká pro budoucí práci s daty | Ochrana pracovního prostoru byla soustředěná do layoutu. Layout nemá být jedinou hranicí pro každou stránku či budoucí operaci, zvlášť při klientské navigaci. | Každá chráněná stránka, TV demo, layout a privátní API provádějí serverovou kontrolu session. Browser test revokuje session v DB a ověřuje zamítnutí při následné RSC navigaci. Budoucí datové služby a mutace musí kontrolu provádět také. |
| Střední | Serverové čtení session mohlo prodloužit DB expiraci, aniž by prohlížeč dostal odpovídající `Set-Cookie`. | Guard používá `disableRefresh: true`. `SessionSync` obnovuje session přes HTTP; integrační i browser test ověřují souběžné prodloužení DB expirace a cookie. Odhlášení se promítne i do další otevřené záložky. |
| Střední | Konfigurace URL kontrolovala jen přítomnost hodnoty; nastavení `Secure` záviselo pouze na `NODE_ENV`. | Validace povoluje pouze čistý HTTP(S) origin, HTTP jen na přesném loopback hostu. Odmítá přístupy v URL, cestu, query a fragment. `Secure` vychází z HTTPS; testy kontrolují i `HttpOnly`, host-only, `SameSite=Lax` a odmítnutí cizího originu/callbacku. |
| Blokující ověření | Závislosti PR neodpovídaly lockfile, chyběly verzované migrace a skutečné databázové/browser testy. Dokumentace spoléhala na neověřené `@latest` CLI. | Aktualizovány manifesty a lockfile. Better Auth a CLI jsou připnuté na 1.7.23; existující příkazy `check` a `create-admin` byly ověřeny proti této verzi. CLI používá stejnou factory konfigurace bez importu Next runtime. SQL je vygenerované a zkontrolované vůči skutečnému schématu poskytovatele. |
| Střední | Poškozený password hash mohl způsobit výjimku namísto běžného odmítnutí přihlášení; zprávy knihovny mohly obsahovat citlivé či nedůvěryhodné detaily. | Argon2 ověření při chybě vrací `false`. Test porovnává veřejnou odpověď s neexistujícím účtem. Provider logy používají pevné značky bez původních zpráv a parametrů; telemetrie je vypnutá. |
| Střední | Mobilní styl skrýval odhlašovací tlačítko společně s informacemi v postranní navigaci. | Tlačítko zůstává viditelné na mobilu. Desktopové i mobilní E2E testy provedou login/logout a ověří neplatnost přehrané odhlášené cookie. |

Další zpřesnění: serverové auth importy jsou oddělené pomocí `server-only`, vývojové reloady znovu používají DB pool a chyba spojení má pevnou logovací značku. Privátní API používá `Cache-Control: no-store`. Neoprávněná registrace a eskalace role jsou odmítnuty na serveru.

## Databáze a migrace

Ověření běželo na izolovaném PostgreSQL **17.12** s připnutým Docker image, pouze na loopback rozhraní a s dočasnými daty v tmpfs. Použity byly náhodné lokální přístupy a syntetické účty v doméně `example.invalid`. Žádná existující uživatelská databáze ani produkční přístup nebyly použity.

`0001-auth.sql` obsahuje User, Session, Account, Verification a RateLimit včetně unikátních omezení, cizích klíčů a indexů. Kontrola `getMigrations()` z Better Auth 1.7.23 po aplikaci nehlásí chybějící tabulky, sloupce či indexy ani problémy schématu.

Migrační runner používá jednu transakci, advisory lock a historii se SHA256. Testy ověřují první souběžné spuštění, opakování beze změn, zachování dat a odmítnutí změněné či neznámé historie. Existující neversionované auth tabulky odmítne bez poškození dat a bez částečně vytvořené historie. Přechod ze staré DB vytvořené CLI vyžaduje zálohu a samostatně zkontrolovaný import; automatické převzetí nebo destruktivní rollback nejsou součástí PR.

## Výsledky ověření

Lokální prostředí: **Node.js 24.22.1**, **Next.js 16.4.6**, **Better Auth 1.7.23**, **PostgreSQL 17.12**, Chromium přes Playwright. Browser testy používají produkční build Next pouze na `127.0.0.1`.

| Kontrola | Poslední dokončený výsledek |
|---|---:|
| Doménové unit testy | 13/13 |
| Auth unit testy | 8/8 |
| Auth integrační a bezpečnostní testy nad PostgreSQL | 25/25 |
| Migrační regresní testy | 5/5 |
| Browser E2E: desktop a mobil | 10/10 |
| **Celkem** | **61/61** |
| Typecheck, lint, produkční build | Prošlo |
| `npm ci`, skutečná migrace a opakovaná migrace, CLI kontrola schématu | Prošlo |
| Audit produkčních i vývojových závislostí | 0 známých zranitelností (`npm audit`, včetně dev) |

Testy zahrnují úspěšné a chybné přihlášení, neexistující účet, poškozený hash, neplatné vstupy, anonymní přístup, podvrženou session, chybějící roli, zakázaný účet, odhlášení a replay cookie, expiraci a revokaci, obnovu session, CSRF, zakázanou registraci, eskalaci role, limit pokusů a nedostupné úložiště. Testy neprohlašují časovou nerozlišitelnost účtů; ověřují shodnou veřejnou chybovou odpověď.

Test RSC navigace blokuje pouze klientský session polling a prefetch, aby nemohl uspět díky dřívějšímu přesměrování z `SessionSync`; ověřuje skutečný RSC požadavek, serverové přesměrování i nepřítomnost chráněného obsahu v odpovědi. Obnovu session a odhlášení mezi záložkami nadále ověřují samostatné E2E scénáře. Dočasný CI secret se maskuje před předáním dalším krokům.

Výsledky jsou zaznamenány nad konečným lockfile po čistém `npm ci`, včetně cílené opravy vývojové závislosti `minimatch`. CI je připravené pro Node 24 a 26, vlastní PostgreSQL službu, migrační a browser testy i audit. Stav vzdálených kontrol příslušného commitu je uveden přímo u PR; lokální běh na Node 24 jej nenahrazuje.

## Zbývající rizika a podmínky dalšího provozu

- **Obnova přístupu:** veřejný reset hesla, ověřování e-mailu, MFA a bezpečně ověřený proces obnovy účtu nejsou dokončené. Vytvoření dalšího admina přes CLI neodvolá původní účty ani session.
- **Společný limit:** konzervativní limit 5 přihlášení za 60 sekund nelze obejít změnou IP hlavičky, jiný klient ho však může vyčerpat. Pro více uživatelů je potřeba schválit důvěryhodný ingress a pravidla pro účet/IP; přímé vystavení internetu není výsledkem této revize.
- **Audit a oprávnění:** pevné provozní značky nenahrazují perzistentní AuditEvent. Jemnozrnná oprávnění pro zdroje, AI nástroje, integrace a samostatný read-only TV účet zůstávají další etapou. TV je nyní admin demo.
- **Provozní zabezpečení:** před reálnými daty nebo vzdáleným přístupem dokončit TLS/VPN, omezená DB oprávnění, retenci a revokaci session, monitoring, incident response a ověřené obnovitelné zálohy. DB obsahuje citlivé session/credential údaje.
- **Rozsah důkazu:** testy potvrzují uvedené scénáře a verze, nejsou certifikací ani důkazem absence všech zranitelností. Již vykreslená data nelze po revokaci zpětně odebrat z prohlížeče. Node 26 ověřuje samostatná vzdálená CI matice; její výsledek je nutné kontrolovat u příslušného commitu.

Praktické příkazy a provozní hranice jsou v [AUTHENTICATION.md](AUTHENTICATION.md). Sloučení do `main` ani veřejné nasazení nejsou součástí revize.
