# LOGOS — postup implementace a akceptační kritéria

## Fáze 0 — technický základ (probíhá)

- [x] Konsolidace schválené vize v `LOGOS.md`.
- [x] Návrh hranic modulů, bezpečnostního modelu a ADR.
- [x] Samostatný doménový modul s validací workflow a policy klasifikací + unit testy.
- [x] Next.js UI skeleton s demo obrazovkami.
- [x] Reprodukovatelný `npm ci`, lockfile, build/lint/typecheck webu v izolovaném prostředí.
- [ ] Git repozitář a první commit, branch protection podle potřeby.
- [x] Přihlášení e-mail/heslo a serverem vynucené chráněné routy; testy přístupu bez session.
- [ ] Postgres, migrace a první perzistentní modely User/Session/AuditEvent.

PostgreSQL, verzované auth migrace a User/Session jsou implementovány a ověřeny integračně. Audit vytvoření místního úkolu je implementovaný; obecný AuditEvent, provozní obnova přístupu a pravidla retence zůstávají nedokončené; viz `AUTHENTICATION.md`.

Místní úkoly: hotové přímé vytvoření a seznam vlastních úkolů, idempotence a transakční audit bez dodatečného schválení. Editace/mazání, AI návrhy, kalendář a obecná schvalovací cesta zůstávají další prací; viz [TASKS.md](TASKS.md).

## MVP 0.1 — první bezpečná užitečná vertikála

1. Založení účtu/login/logout: zabezpečení, session cookie, rate-limit, reset přístupu. Test anonymního a neoprávněného přístupu.
2. Chat přes vyměnitelný AI adapter: text, historie, streaming, token usage a budget. Bez přenosu všech osobních dat v promptu.
3. Gmail + Calendar OAuth nejmenších potřebných scopes, revokace spojení, indikace stavu a bezpečné ukládání tokenů.
4. První úkoly a kalendář: ruční CRUD (server-side checks), provenance původního e-mailu.
5. ActionIntent + approval queue + Policy služba + audit; backend kontroluje parametry a schválení při exekuci.
6. Jeden **end-to-end** scénář: nový testovací e-mail → extrakce termínu → návrh úkolu → kontrola duplicit → podle policy schválení → zápis úkolu/případně kalendáře → dohledatelný audit.
7. Odolnost: restart workeru, duplicitní event, chyba Google API, zmatený termín, prompt injection, zamítnutí, opakovaný běh bez duplicit.

### Kritérium dokončení MVP

Při testovacím e-mailu vznikne nejvýše jeden úkol, případná externí akce má odpovídající oprávnění/schválení, její výsledek má prověřenou auditní stopu a přístup funguje na mobilu i desktopu. Negativní scénáře musí být otestované; žádné reálné externí účty před gate zabezpečení.

## Následující fáze

- v0.2: konfigurovatelné lineární automatizace, stav běhů, upozornění, editace dashboard widgetů.
- v0.3: podpora Google Drive, dokumenty, obrazové vstupy, indexace a kontextové vyhledávání.
- Později: osobní cloud, import digitální historie, pokročilý grafový builder, multimodalita, další kontextová autonomie.

## Priorita prvních GitHub issues (až vznikne repozitář)

| # | Úkol | Akceptační test |
|---|---|---|
| 1 | Zprovoznit vývojový stack a commitnout lockfile | `npm test && npm run typecheck && npm run lint && npm run build` |
| 2 | Autentizace e-mail/heslo | anonymní request je 401/redirect, autorizovaný prochází; bezpečné cookie |
| 3 | PostgreSQL + migrace + data access boundary | migrace fresh DB i upgrade, test perzistence |
| 4 | Audit log s korelačním ID | každý action intent a výsledek má dohledatelnou stopu |
| 5 | AI text chat s adapterem | mock test bez API klíče + řízené použití reálného API |
| 6 | Gmail + Calendar konektory | OAuth tok, scopes a revokace otestované v testovacím účtu |
| 7 | Approval end-to-end | nesprávný/expirující souhlas žádnou akci neprovede |
| 8 | Worker a jedna lineární automatizace | duplicate + retry + restart + audit testy |

## Definition of Done pro každý PR

- jasný use case a hranice modulu
- test úspěšného i relevantních chybových stavů
- aktualizované schéma/API a dokumentace pokud se změnily
- žádné citlivé údaje v logu nebo repozitáři
- lint, typecheck, unit/integration test a relevantní security regression
