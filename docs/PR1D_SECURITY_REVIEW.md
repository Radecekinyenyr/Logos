# PR 1D — cílená bezpečnostní revize, 23. 11. 2026

Výchozí implementace: `86e8419`. Původní tři commity a migrace 0001–0005 zůstávají zachované. Revize je vlastní kontrola s reprodukcí, nikoli nezávislý audit.

## Reprodukce před opravou

Nové negativní testy byly spuštěny před změnou implementace, se skutečným omezeným SCRAM worker LOGIN, na dočasném PostgreSQL 17.12, loopback 55435. Všechny tři selhaly `Missing expected rejection`:

| Nález | Provedený útok | Výsledek před opravou |
|---|---|---|
| P1 cancellation | Přímý UPDATE cancelledAt existující pending žádosti bez runtime request bindingu, novější revize či auditu | COMMIT prošel |
| P1 orphan request | Jedna transakce INSERT platného proposal, intent a pending request; žádný přípravný checkpoint ani audit | COMMIT prošel |
| P2 enqueue | Stejný owner/source, nový platný grant téhož vlastníka | Vráceno duplicate |

Fixture používaly platné vlastníky, zdroje, granty a čerstvá UUID. Odmítnutí tedy nebylo maskováno konfliktem PK či chybným FK. Původní auditní INSERT guard chránil pouze vložené audity, nikoli jejich vynechání.

## Minimální opravy

- Nová migrace `0006-school-runtime-write-guards.sql` přidává deferred constraint triggery přímo na INSERT proposal/intent/request a UPDATE request. Platí pro skutečný worker principal. Interaktivní a důvěryhodné ingest/fixture cesty se nemění.
- Zápis vyžaduje přesný školní binding, čekající připravený běh, dokončený prepare pokus a audit přípravy. U cancellation navíc novou následující revizi téhož proposal a audit `request.cancelled/superseded`. Checkpoint a audity musí vzniknout v téže transakci; historická příprava nestačí.
- Transakční původ kontroluje PostgreSQL `xmin` proti aktuálnímu XID, bez klientem nastavitelného příznaku. Kontroly jsou odložené, protože legitimní supersession ruší předchozí žádost před vložením nové revize.
- Enqueue validuje formát grantId a pod owner lock porovnává grant s immutable bindingem, než vrátí duplicate. Jiný grant vrací conflict. Přesný replay stále nečerpá prostředky a neobnovuje autoritu.
- Obecné runtime moduly a kontrakty se nemění. Ochrana zůstává v konkrétní školní databázové hranici.

## Regrese

Nové testy ověřují také samostatný INSERT každé ze tří tabulek, úplný rollback, jiný platný/neexistující/neplatně formátovaný grant a původní platný replay. Migrační test pokrývá upgrade 0005 → 0006, opakování a rollback při kolizi triggeru bez změny původní historie. Stávající reálné LOGIN testy dokazují legitimní přípravu, supersession, rozhodnutí, odmítnutí a atomický účinek.

Aktuální výsledky závěrečných sad jsou doplněny níže. Při průběžném ověření vznikly také dvě chyby testovacího postupu: souběžné provisioningové sady kolidovaly při změně společného DB ACL (`tuple concurrently updated`) a úprava nové migrace za běhu restore testu způsobila nesoulad checksumu. Závěrečné běhy používají neměnný zdroj a běží postupně. První verze triggeru také odhalila přístup k neexistujícímu cancelledAt na proposal; podmínka byla rozdělena a legitimní tok znovu ověřen.

## Provoz a zbývající rizika

Migrace běžné DB nebyla provedena. Po samostatném schválení použít zastavení procesů, zálohu, migraci a odpovídající checkout podle [RUNTIME.md](RUNTIME.md). Nová migrace nemaže ani nepřepisuje historické záznamy; pokud by původní zranitelná verze byla provozována, je nutná samostatná revize již existujících orphan žádostí a cancellation historie.

Příprava nyní běží v kořenové transakci bez savepointu. Důkaz přes xmin záměrně odmítne checkpoint vytvořený v podtransakci; případné zavedení savepointů do přípravy vyžaduje rozšířit a otestovat tento kontrakt. PR 1C savepoint účinku se tím nemění. Nový guard nenahrazuje transakční fence ani aktuální autorizační kontroly adaptéru. Worker zůstává důvěryhodná služba, nikoli sandbox proti kompletnímu kompromitování. Produkční TLS/HBA a vzdálené CI nejsou tímto lokálním ověřením prokázané.

Dřívější ZIP a diff pro HEAD 86e8419 jsou historické artefakty a neobsahují tuto opravu.


## Závěrečné výsledky

Na Node 24.22.1 i 26.13.0: `npm test` 35 core + 19 aplikačních testů, `npm run test:integration` 116/116, `npm run test:e2e` 28/28 (desktop a mobil). Na obou verzích prošly také typecheck, lint a produkční build webu i samostatného workeru. Browser použil systémové Chromium 156 podle dosavadního lokálního postupu. Žádná kontrola v závěrečných sadách neselhala ani nebyla přeskočena.

`git diff --check` a lokální dokumentační odkazy prošly. Migrace 0001–0005 i společné runtime jádro jsou proti 86e8419 beze změn. Závislosti ani lockfile se neměnily. Po testech nezůstala žádná testovací schémata, role či restore DB; vlastní kontejner a síť byly odstraněny. Nebyl proveden push, PR, merge, nasazení ani migrace běžné databáze.

Lokální export změn této revize: `/workspace/logos-pr1d-security.diff`. Výsledky reprodukce a závěrečných testů: `/workspace/logos-pr1d-security-results.txt`.
