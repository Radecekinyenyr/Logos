# LOGOS — autentizace (pracovní implementace v PR)

**Zatím pouze lokální vývoj.** Nejde o produkčně ověřenou autentizaci. Před vzdáleným přístupem jsou povinné testy, správné zálohování, HTTPS/VPN a proces obnovy přístupu.

## Co implementace obsahuje

- Better Auth + PostgreSQL, e-mail a heslo, databázová session.
- Argon2id pro hashování hesel, `HttpOnly` session cookies a kontrola originu prostřednictvím Better Auth.
- Veřejná registrace vypnutá; prvního admina vytvoří důvěryhodný CLI příkaz.
- Vstup do dashboardu, ostatních pracovních stránek, TV dema a /api/private/ping vyžaduje DB session a roli admin.
- Rate limit přihlášení 5 požadavků / 60 s pro vývojovou instalaci.

To **není** systém jemnozrnných oprávnění pro AI, cloud nebo skutečný samostatný read-only televizní účet. Zobrazované hodnoty jsou stále ukázkové.

## Příprava MacBooku

1. Nejdřív aktualizuj větev a závislosti:

```sh
cd ~/Developer/Logos
git fetch origin
git switch --track origin/feature/auth-foundation
npm install
```

Důležité: změna `apps/web/package.json` vyžaduje nové `package-lock.json`. **Bez této aktualizace CI `npm ci` selže.** Soubor commitni do vývojové větve.

2. Spusť lokální PostgreSQL. Příklad s Dockerem (nepoužívej tato demonstrační hesla pro reálná data):

```sh
docker run --name logos-postgres -e POSTGRES_USER=logos -e POSTGRES_PASSWORD=logos-dev-only -e POSTGRES_DB=logos_dev -p 127.0.0.1:5432:5432 -v logos-postgres-data:/var/lib/postgresql/data -d postgres:17
```

Pokud již PostgreSQL používáš, přizpůsob lokální přístup a nepřepisuj existující databáze.

3. Zkopíruj konfiguraci a nastav skutečné hodnoty:

```sh
cp .env.example apps/web/.env.local
openssl rand -base64 48
```

Uprav `apps/web/.env.local`: `BETTER_AUTH_SECRET` = náhodná vygenerovaná hodnota, `DATABASE_URL` = lokální PostgreSQL URL, `BETTER_AUTH_URL=http://localhost:3000`. Konfiguraci nikdy necommituj. Vývojové URL s heslem nepatří do sdílených logů.

4. Spusť databázovou migraci z adresáře aplikace:

```sh
cd apps/web
npx auth@latest migrate --config ./src/lib/auth.ts
npx auth@latest check --config ./src/lib/auth.ts
```

Před schválením migrace zkontroluj navrhované tabulky. Příkaz `migrate` vyžaduje dostupnou databázi. Pokud CLI nevidí `.env.local`, ověř načítání proměnných bez tisknutí secrets. Pro skutečné nasazení budeme migrace verzovat a zálohovat.

5. Vytvoř jediného vývojového administrátora:

```sh
npx auth@latest create-admin --config ./src/lib/auth.ts --email "tvoje-adresa@example.com" --name "Logos operator" --role admin
```

Nahraď e-mail vlastní adresou. Heslo zadej až na interaktivní výzvu. **Nikdy nedávej heslo do CLI argumentů ani do zdrojového kódu.** Výchozí instalace neumožňuje vytvořit další účet přes veřejný formulář.

6. Z kořene projektu:

```sh
cd ../..
npm test
npm run typecheck
npm run lint
npm run build
npm run dev
```

Otevři http://localhost:3000/login.

## Ověření a bezpečnostní gate

Ve druhém terminálu, zatímco běží `npm run dev`:

```sh
npm run auth:smoke -w @logos/web
```

Smoke test ověřuje nepřihlášené redirecty, HTTP 401 na privátním API a odmítnutí veřejné registrace. Dále je nutné ručně ověřit:
- Správné přihlašovací údaje otevřou dashboard; chybné ne.
- Po odhlášení jsou dashboard, TV i privátní API nedostupné.
- Přihlášení šesti rychlými chybnými pokusy vede k omezení pokusů.
- Session cookie je `HttpOnly`; při HTTPS používá `Secure`.
- Změna nebo odstranění session v DB se projeví zamítnutím přístupu.
- Záznamy chyb a testovací výstupy neobsahují hesla ani sessions.

Na GitHub se musí odeslat aktualizovaný `package-lock.json`, jinak `npm ci` v Actions selže.

**Neimplementováno:** produkční reset hesla, ověření e-mailu a obnovy účtu, E2E integrační testy s reálnou DB, samostatné TV oprávnění, MFA, per-resource policy. Zatím nepoužívat reálná osobní data ani přímý veřejný internet.
