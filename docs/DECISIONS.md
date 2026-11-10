# LOGOS — architektonická rozhodnutí (ADR-lite)

`Approved` = rozhodnutí podpořené schválenou produktovou vizí. `Provisional` = technický směr, který musí projít ověřením před integrací s reálnými daty.

| ID | Stav | Rozhodnutí | Důvod / možnost změny |
|---|---|---|---|
| ADR-001 | Approved | Počáteční funkční vertikální řez před plnou finální aplikací | Brzké ověření s minimem zbytečné práce |
| ADR-002 | Approved | Tmavé monochromatické UI a samostatné obrazovky | Konzistentní navigace, editovatelný dashboard později |
| ADR-003 | Approved | Privilegované akce pouze přes backend a Policy/Approval | Není přijatelné řídit oprávnění modelovým textem |
| ADR-004 | Approved | Workflow editor a vykonávání jsou oddělené | Snadná výměna jednoduchého editoru za grafový |
| ADR-005 | Approved | Archiv původních dat a odvozená znalostní vrstva odděleně | Prokazatelný původ, možnost nové indexace |
| ADR-006 | Provisional | Next.js 16.x, React 19.x, TypeScript, Node 26 LTS | Jednoduchá PWA a jeden stack; ověřit kompatibilitu při prvním npm install |
| ADR-007 | Provisional | Modulární monolit, PostgreSQL, později samostatný worker | Minimalizace provozní složitosti; lze oddělit podle potřeby |
| ADR-008 | Provisional | OpenAI Responses API přes vlastní AI adapter | Vyměnitelný model a řízené nástroje |
| ADR-009 | Provisional | Email + heslo, ověřená auth knihovna, server-side sessions | MVP bez passkeys, nikoli vlastní kryptografie |
| ADR-010 | Provisional | V0.1 lineární podmnožina verzovaného workflow grafu | Jednoduchý validátor a runner, budoucí větvení beze změny formátu |

## Revizní pravidlo

Rozhodnutí měnit při existujícím problému a s popisem dopadů; verzovat v Gitu. Není dovoleno přiřazovat status 'Approved' pouhému návrhu assistantova technologického stacku.
