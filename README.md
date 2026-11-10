# LOGOS · Development Starter (10. 11. 2026)

Logos je osobní inteligentní vrstva nad digitálním prostředím uživatele. Tato složka obsahuje **vývojový základ a ověřitelné doménové kontrakty**, nikoli hotovou zabezpečenou aplikaci.

## Co už je připraveno

- Schválená produktová specifikace `LOGOS.md` (v0.4).
- Výchozí architektura, rozhodnutí, bezpečnostní principy, plán vývoje a instrukce pro Codex.
- Kostra Next.js App Router s tmavými obrazovkami a **výhradně ilustračními daty**.
- Samostatný TypeScript modul `@logos/core`: validace lineárního workflow uloženého jako graf a konzervativní klasifikace oprávnění.
- Unit testy pro první doménové invarianty a návrh CI.

## Co zatím NEFUNGUJE

- **Není implementované přihlášení ani autorizace.** Aplikaci nevystavujte na internet a nezadávejte do ní osobní data.
- Žádné reálné napojení na AI API, Gmail, Calendar, databázi nebo cloud.
- Žádné skutečné vykonávání automatizací, fronty, auditní úložiště nebo zálohy.
- Ukázkové obrazovky nejsou konečný frontend ani funkční builder.
- Kvůli nedostupnému npm registru při přípravě nelze potvrdit sestavení webové části; před přijetím projektu je nutné instalaci a build lokálně ověřit.

## První lokální spuštění

Vyžaduje Node.js 26 LTS, npm, git. V terminálu ve složce projektu:

```sh
npm install
npm test
npm run typecheck
npm run lint
npm run dev
```

Otevři http://localhost:3000. Jde pouze o **lokální nezabezpečené DEMO**. Před reálným použitím implementovat serverem vynucené přihlášení.

Po úspěšné instalaci commitnout vygenerovaný `package-lock.json`, poté v CI přejít z `npm install` na `npm ci`. Aktuální balíček nezahrnuje lockfile, protože npm registry nebylo dostupné.

## Doporučený první vývojový úkol

**Zprovoznit autentizaci a serverem vynucené chráněné routy.** Viz `docs/ROADMAP.md`; nepřipojovat osobní účty před úspěšnými bezpečnostními testy. Nejprve pouze lokální přístup, pak bezpečný vzdálený přístup přes VPN.

## Pravidla projektu

- Jediný aktuální produktový zdroj pravdy: `LOGOS.md`.
- Technická rozhodnutí: `docs/DECISIONS.md`.
- Úkoly a přijímací kritéria: `docs/ROADMAP.md`.
- Bezpečnostní model: `docs/SECURITY.md`.
- Pravidla pro AI/Codex: `AGENTS.md`.
- Domain moduly jsou nezávislé na Next.js, UI nesmí přímo vykonávat privilegované akce.
