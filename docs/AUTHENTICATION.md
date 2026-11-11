# LOGOS — autentizace (pracovní implementace v PR)

Tato etapa přidává přihlášení e-mail + heslo se serverově ověřovanou session. Zatím jde o **lokální vývojovou instalaci**. Před skutečným vzdáleným přístupem budou nutné end-to-end a bezpečnostní testy, reset účtu, TLS/VPN a provozní hardening.

## Proč Better Auth

Používáme ověřovanou autentizační knihovnu místo vlastních tokenů a kryptografie. Authentikace a session jsou uloženy v PostgreSQL; knihovna řeší HTTP-only cookies, ochranu mutačních endpointů a expiraci. Hesla jsou hashována pomocí Argon2id; veřejná registrace je vypnutá. První účet se založí důvěryhodným CLI příkazem, nikoliv veřejným formulářem.

Autorizační hranice MVP: validní DB session s rolí `admin`. Neznamená to hotové jemnozrnné oprávnění pro budoucí AI nástroje, zdroje a TV zařízení.

## 1. PostgreSQL

Připrav lokální PostgreSQL (např. Docker nebo Homebrew), databázi `logos_dev` a uživatele s právy vytvářet tabulky. Přístup k DB omez na localhost. Heslo a URL databáze nezadávej do Gitu.

## 2. Lokální konfigurace

Z kořene projektu:

```sh
cp .env.example apps/web/.env.local
openssl rand -base64 48
```

Zkopíruj vygenerovanou hodnotu do `BETTER_AUTH_SECRET` a uprav `DATABASE_URL` podle svého PostgreSQL. `BETTER_AUTH_URL` pro lokální vývoj ponech `http://localhost:3000`. Do produkce nikdy nepřenášej ukázkové hodnoty.

## 3. Instalace a databázové migrace

```sh
npm install
cd apps/web
npx auth@latest migrate --config ./src/lib/auth.ts
npx auth@latest check schema --config ./src/lib/auth.ts
```

CLI by měl načítat `.env.local` z pracovního adresáře aplikace. Pokud hlásí chybějící konfiguraci, ověř načtení proměnných a neobcházej kontrolu použitím výchozího secretu.

**Před každou další produkční migrací:** zkontroluj vygenerované změny, zálohuj databázi a použij ověřenou migrační politiku. Automaticky neupravuj produkční DB bez kontroly.

## 4. Vytvoření prvního účtu

Z adresáře `apps/web`:

```sh
npx auth@latest create-admin --config ./src/lib/auth.ts --email "tvuj@email.cz" --name "Logos operator" --role admin
```

CLI vyžádá heslo interaktivně. NIKDY nepoužívej argument `--password` (zůstává v historii terminálu). Zvol dlouhé unikátní heslo. V aplikaci je veřejná registrace vypnutá.

## 5. Spuštění

Z kořene projektu:

```sh
npm run dev
```

Otevři http://localhost:3000/login. Přístup do `/dashboard` a dalších privátních stránek musí vyžadovat session; `/tv` je zatím za stejnou session a zobrazuje pouze demo hodnoty. Režim pro samostatnou TV s omezeným read-only oprávněním bude až samostatná etapa.

## 6. Negativní kontroly

Při běžícím serveru z kořene projektu:

```sh
npm run auth:smoke -w @logos/web
```

Ověří anonymní přesměrování všech privátních stránek, HTTP 401 na chráněném API a zablokovanou veřejnou registraci.

Dále ručně ověř:
- špatné heslo je odmítnuto bez informace o existenci účtu;
- správné heslo otevře dashboard;
- po odhlášení není dostupný dashboard, TV ani privátní API;
- po revokaci session v DB již není přístup platný;
- 6 rychlých neúspěšných přihlášení má vyvolat rate limit;
- v DevTools je session cookie `HttpOnly`, v nasazení pod HTTPS také `Secure`.

**Neimplementováno:** samoobslužný reset hesla, recovery flow, session-management UI, samostatná TV identita, E2E test s DB, produkční nasazení. Zatím nevkládej skutečná citlivá data a nevystavuj Logos přímo na internet.
