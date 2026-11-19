# LOGOS · Vývojový základ

Logos je osobní inteligentní vrstva nad digitálním prostředím uživatele. Repozitář obsahuje doménové kontrakty, autentizační základ a místní úkoly s auditem; ostatní produktové obrazovky zůstávají demo a integrace s reálnými osobními službami zatím nejsou implementované.

## Připravené části

- Produktová specifikace `LOGOS.md`, modulární architektura a bezpečnostní pravidla.
- Next.js App Router s českými obrazovkami a ilustračními daty.
- Better Auth + PostgreSQL, Argon2id, databázové session, operátorský přístup, CSRF a omezení pokusů.
- Verzovaná migrace, izolovaná testovací databáze, unit/integrační a browser testy.
- `@logos/core`: čisté kontrakty workflow, validace úkolů a konkrétní pravidlo přímého vytvoření vlastního úkolu.
- [Místní úkoly](docs/TASKS.md): vytvoření a seznam, idempotence a audit v jedné transakci, bez samostatného schvalování.

## Lokální spuštění a testy

Vyžaduje Node.js 24 nebo 26, npm a PostgreSQL 17. Instaluj přes `npm ci`. Nastavení prostředí, migrace, vytvoření operátora a kompletní testovací postup jsou v [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).

```sh
npm ci
npm test
npm run typecheck
npm run lint
```

Build a DB/browser testy navíc vyžadují lokální auth konfiguraci podle návodu. Vývojový server spouštěj pouze na loopback:

```sh
npm run dev -w @logos/web -- --hostname 127.0.0.1
```

Veřejná registrace je vypnutá. Nepřipojuj reálná data ani nevystavuj aplikaci veřejně, dokud nejsou vyřešeny provozní gates: obnova přístupu, zálohy, TLS/VPN, audit a pravidla autorizace konkrétních zdrojů. AI/Gmail/Calendar, skutečné automatizace a samostatný TV účet jsou další fáze.

## Pravidla projektu

- Produktový zdroj pravdy: [LOGOS.md](LOGOS.md).
- Technická rozhodnutí: [docs/DECISIONS.md](docs/DECISIONS.md).
- Cílová inteligentní vrstva, doporučené řešení a otevřené otázky: [docs/INTELLIGENCE.md](docs/INTELLIGENCE.md). Jde o koncepci; runtime, granty, cíle a sandbox zatím implementované nejsou.
- Stav a akceptační kritéria: [docs/ROADMAP.md](docs/ROADMAP.md).
- Bezpečnostní hranice: [docs/SECURITY.md](docs/SECURITY.md).
- Pokyny pro přispěvatele: [AGENTS.md](AGENTS.md).

Doménové moduly zůstávají nezávislé na Next.js. UI ani AI nejsou bezpečnostní autoritou; privilegované operace musí prověřit backend.
