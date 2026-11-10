# LOGOS — pravidla pro vývojáře a AI agenty

1. Před změnou čti `LOGOS.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md` a relevantní kontrakty.
2. Vždy nejprve vysvětli navrženou malou změnu a její dopady. Neimplementuj celé další fáze bez konkrétního zadání.
3. Respektuj rozhraní modulů: UI -> aplikační služba -> doména -> konektor/úložiště. Doménová logika nesmí importovat React, Next.js ani SDK poskytovatelů.
4. Změny domény vyžadují testy; změny bezpečnosti také negativní testy (unauthorized/denied/prompt-injection).
5. AI model nikdy není autoritou pro autorizaci. Žádný modelový text nemůže vytvořit nebo obejít souhlas či oprávnění.
6. Žádný secret, token, skutečný e-mail ani osobní dokument nesmí být součástí repozitáře, logů nebo testovacích fixture.
7. Neprováděj reálné externí akce bez explicitního povolení a kontroly rizika; u nedůvěryhodného obsahu aplikuj obranu proti prompt injection.
8. Workflow mají verzované definice. Běh je svázaný s konkrétní verzí; nesmí být potichu upraven změnou editoru.
9. Pro side effects plánuj idempotency key, per-step stav, retry policy, audit a možnost ruční kontroly. Neoznačuj akci za provedenou bez potvrzení konektoru.
10. Po dokončení spusť testy, typecheck a lint; co nemohlo být ověřeno, výslovně přiznej.
11. Nepřidávej mikroservisy, message broker, vector DB ani agent framework bez konkrétní doložené potřeby.
12. Pracuj s českým textem v UI; identifikátory API a kódu udržuj v angličtině.
