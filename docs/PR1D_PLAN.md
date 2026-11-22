# PR 1D — revize plánu společného autonomního runtime

**Stav: návrh k revizi, není implementováno. Aktualizováno: 21. 11. 2026.** Nahrazuje předchozí plán se scénářově specifickou frontou. Podkladem je ověřený `origin/main` na `e4e3423087350f5dc53ea14a60262c3c9902e681` (PR 1C), [produktová specifikace](../LOGOS.md), [inteligentní vrstva](INTELLIGENCE.md), [architektura](ARCHITECTURE.md), [bezpečnost](SECURITY.md) a [ADR](DECISIONS.md). Toto zadání realizuje pouze dokumentaci; kód, migrace, závislosti ani nasazení nemění.

## 1. Závěr a ověřený současný stav

**Doporučení: malé společné runtime jádro s jedním školním adaptérem.** Společné jsou životní cyklus, fronta, vlastnictví, pokusy, rozpočty, čekání a historie. Konkrétní grant, zdroj, příprava, schválení a účinek zůstávají v doménovém adaptéru s relačními FK. Nepřenášet školní omezení do univerzální policy ani neukládat autoritu jako libovolný JSON.

- PR 1A kontroluje účel a oprávnění před přípravou i po ní; PR 1B ukládá stabilní logický návrh, neměnné revize a odvolatelná rozhodnutí. Nové UUID ani grant neobcházejí zamítnutí.
- `createSchoolTaskExecution` v PR 1C vyžaduje verifier, ale produkční composition neexistuje. `WeakMap` v testech je náhrada identity, nikoli produkční autentizace.
- PR 1C potvrzuje úkol, neměnný výsledek a oba audity v jedné transakci. UNIQUE na návrhu a grantu čerpají nejvýše jeden účinek; retry vrací původní potvrzení i po revokaci/expiraci. Ban a odebrání role blokují také toto čtení.
- PR 1B/1C používají společný owner lock a READ COMMITTED; časové podmínky kontrolují přes `clock_timestamp()` po zámku a před dokončením. Žádný zámek se nedrží přes modelové volání.
- Služby a SQL adaptéry v `apps/web` už lze používat bez Next.js. `src/lib` obsahuje webovou composition se `server-only`; worker ji nesmí importovat.
- Migrace `0001`–`0004` mají transakční runner s checksumy. CI má Node 24/26, PostgreSQL 17.12 a browser testy. Nové běhové kontroly ani role zatím nejsou implementované či ověřené.

### Porovnání variant

| Kritérium | Původní školní infrastruktura | Malé společné jádro + školní vazba |
|---|---|---|
| Bezpečnost | Přímé doménové FK jsou snadno dohledatelné | Stejné FK v konkrétní vazbě; navíc kontrola typu běhu a úplnosti vazby |
| Složitost | Čtyři tabulky, ale směšování fronty a domény | Čtyři společné tabulky a jedna doménová vazba; jeden statický handler |
| Databázové invarianty | Pravidla runtime a účinku v jedné entitě | Oddělené skupiny invariantů; explicitní transakční spojení, žádná polymorfní FK do JSONu |
| Testování | Fronta se testuje přes školní fixture | Čisté přechody zvlášť; skutečná SQL autorita a účinek přes školní integraci |
| Migrace | Další scénář by vyžadoval extrakci nebo kopii runtime | Nová doménová vazba/handler, případně konkrétní nová migrace; žádný slib rozšíření bez migrací |
| Worker a delší operace | Krátký školní pokus snadno určuje celou smyčku | Worker řídí lease a budget; délku kroku a checkpointy určuje verzovaný scénář |
| Budoucí provoz | Hrozí jedna nová fronta pro každý modul | Společná kontrola práce, ale specializované výpočty mohou mít jiný vykonávací režim |

Výhoda společného jádra plyne z již oddělených transakčních mechanismů, nikoli pouze z obecnějšího názvu tabulky. Musí ji potvrdit implementační testy níže. Úplný plugin framework by nyní přidal dispatch, typové a bezpečnostní problémy bez druhého skutečného scénáře; nenavrhuje se.

## 2. Hranice a minimální rozhraní

Zachovat jeden projekt, PostgreSQL a samostatný Node proces v `@logos/web`. Nový workspace ani balíček nejsou nutné. Doménové typy a čisté přechody patří do `packages/core`; autentizace, SQL, časování a composition mimo něj.

| Část | Odpovědnost v PR 1D |
|---|---|
| Společný runtime | Claim, lease/generace, pokusy, rezervace prostředků, pause/resume/cancel, trvalé čekání, obnova a audit přechodů |
| Školní scénář `school_task_v1` | Zdroj/grant, pevné kroky příprava → souhlas → účinek, současná policy, skutečný výsledek PR 1C |
| Fake model | Deterministická místní příprava názvu a absolutního data z dokumentované syntetické fixture; bez sítě a bez rozhodování o autoritě |
| Webová služba | Čerstvá session a origin pro ovládání vlastního běhu; malý stav a ovladače na `/approvals` |
| Composition | Staticky připojí jednu známou verzi handleru a důvěryhodné adaptéry; žádné dynamické importy podle dat z DB |

Stačí kontrakt `RuntimeStore` pro životní cyklus a úzký `RunHandler` pro provedení jednoho kroku s `AbortSignal` a načtení jeho checkpointu. Výsledek kroku je next/wait/complete/stop s pevným důvodem, nikoli libovolný seznam vykonatelných příkazů. Handler sám nepotvrzuje obecné tvrzení „úspěch“ bez doménového důkazu. Pro místní účinek musí doménový adaptér spojit zápis s runtime checkpointem uvnitř jedné SQL transakce; následný obecný callback po COMMIT nestačí.

Core neobsahuje `PoolClient`. Úzké sdílené transakční funkce jsou soukromou infrastrukturou SQL adaptérů. `SchoolTaskExecutionCommand` zůstane `{ requestId, intentHash }`; ověřený actor dostane runtime vazbu z verifieru, nikdy z modelu či webového commandu. Příprava dostane stabilní ID z uložené školní vazby místo nového UUID při každém pokusu.

Vstupem je interní enqueue nad existujícím syntetickým zdrojem a grantem po ověření runtime principalu. Neexistuje HTTP/Server Action pro enqueue či execute, automatické seeding ani automatický start při udělení grantu. Testovací producent používá pouze izolovanou DB. Výběr iniciativy patří do PR 1E.

Přímý příkaz, autonomní podnět a budoucí workflow mohou používat stejné služby, aniž by všechny procházely tímto handlerem. Kamera či senzor může mimo hlavní model agregovat data a dodat autorizovanému ingressu strukturovaný podnět; samotná detekce neuděluje právo k akci. Žádný takový producent se v PR 1D nepřidává.

## 3. Data, identita a životní cyklus

Nová migrace bude `0005-runtime.sql`; aplikované migrace se nemění.

| Tabulka | Obsah a hlavní omezení |
|---|---|
| `runtimeRun` | UUID, vlastník, `scenarioKey`/verze, explicitní účel, serverový namespace/klíč události, čas přijetí, stav/verze stavu, opaque `stepKey`, `waitReason`, `availableAt`, deadline, snapshot limitů a čerpání, lease/instance/generace/hash dokladu claimu, obecný důvod ukončení. Bez FK na školní zdroj, grant, request či task. |
| `runtimeAttempt` | Běh/vlastník, stabilní klíč kroku, pořadí pokusu, generace, rezervované prostředky, časy a pevný výsledek. UNIQUE `(runId, stepKey, attemptNumber)`. |
| `runtimeAuditEvent` | Append-only změny stavu a relevantní odmítnutí, běh/vlastník, verze přechodu, actor, pokus, korelace a čas. Bez textů zdrojů a tajemství. Stavový přechod má právě jeden odpovídající záznam; pomocné události mají vlastní identitu. |
| `runtimeSlot` | Jeden slot sdíleného souběhu pro v1, vazba na aktuální běh/generaci. Není to trvalé produktové omezení všech budoucích procesorů. |
| `schoolTaskRunBinding` | Jeden řádek na běh: vlastník, konstantní školní scenarioKey/účel, zdroj, grant, stabilní ID přípravy, později přesný návrh/request/hash a ověřený výsledek. Složené FK zachovají úplnou provenienci z PR 1B/1C. |

Generický event namespace/key slouží k deduplikaci, není autoritou původu. Pro školní scénář jej důvěryhodný adaptér odvodí z druhu události a stabilního zdroje; identita nezahrnuje nový pokus, grant ani verzi handleru. UNIQUE `(ownerId, scenarioKey, eventNamespace, eventKey)` chrání redelivery. Školní vazba navíc drží UNIQUE `(ownerId, sourceId, purpose)` napříč běhy; přejmenování scénáře nesmí obejít doménový slot návrhu. Skutečně nová verze zdroje má samostatnou identitu podle PR 1B. Existující účinek vrátí enqueue jako `already_executed`, nevytvoří nový běh vydávající se za jeho původce.

Vazba na `runtimeRun` je složená přes ID/vlastníka/scenarioKey/verzi/účel. Vazby na grant a intent zahrnují zdroj i vlastníka, ne jen jednotlivá UUID. Request se připne jednou po přípravě, výsledek jednou po potvrzení. Deferred kontroly při enqueue odmítnou školní běh bez vazby; neznámý scénář se nesmí zařadit jako vykonatelný. Další scénář přidá vlastní konkrétní vazbu a kontrolu úplnosti, nikoli obecnou tabulku libovolných referencí.

Do `schoolTaskExecution` přidat `runId` a generaci; staré řádky zůstanou NULL bez přepisu historie, nové INSERT musejí mít platnou školní vazbu a runtime vlastnictví. FK a nové guardy musí zabránit obcházení přes NULL. `schoolTaskRunBinding.executionId` a stav `succeeded` jsou vzájemně ověřené při COMMIT; výsledek a vazba jsou po dokončení neměnné. Runtime audit přes runId dohledá skutečný školní výsledek; nenahrazuje existující oba audity účinku.

CHECK/triggery vynutí povolené přechody, neměnné identity/limity, monotónní generaci, kladné rezervace, horní meze čerpání a terminální stav. Indexy pokryjí queued/availableAt, running/leaseUntil, waiting/availableAt, vlastník/stav, vlastník/čas rezervace a běh/historie. Nepoužívat aktuální čas v predikátu částečného indexu.

Stavy společného jádra: `queued`, `running`, `waiting`, `paused`, `succeeded`, `failed`, `cancelled`. `waiting` s důvodem `approval` odkazuje přes školní vazbu na skutečnou žádost. Polling čekání nečerpá nový modelový pokus ani krok a nedrží lease/transakci. Po schválení se zařadí původní execute krok, po odmítnutí/revokaci/expiraci konečný stop. Neznámá verze handleru se pozastaví bez změny na jinou verzi.

Pause a cancel pod owner lock zvýší generaci a uvolní vlastnictví. Resume zachová identitu, spotřebu, grant, žádost a deadline; terminální běh nelze obnovit. Již potvrzený účinek zůstává skutečným úspěchem, pozdní cancel vrátí `already_completed`. Logout podle volby uživatele ruší jen interaktivní session; malé ovládání na `/approvals` musí tento rozdíl vysvětlit. Přehled zahrne i běhy před vznikem žádosti a nesmí skrýt aktivní ovládání za limitem uzavřené historie.

## 4. Autentizace, zámky a atomický účinek

### Identita a minimální oprávnění

Samostatný Node worker použije oddělený PostgreSQL LOGIN principal, SCRAM a při vzdáleném připojení ověřené TLS. Credential je mimo repo/logy/argumenty; žádná session cookie ani fallback na webový či migrační účet. `session_user` ověřuje skutečné přihlášení, `application_name`, převzaté `executorId` ani `SET ROLE` nejsou autentizace. Principal je konfigurace důvěryhodné composition/provisioningu, worker jej nesmí přepsat řádkem fronty.

Claim vydá 256bitový náhodný doklad, v DB je pouze hash. Verifier vyžaduje doklad a přesnou vazbu run/instance/generace; vlastník/grant/request se odvozují z DB. Samotný nakonfigurovaný pool nepotvrzuje identitu libovolného objektu předaného do služby. Při každé transakční mutaci se znovu ověří vlastnictví. Po restartu se přebírá práce novým claimem, neobnovuje se tajemství starého procesu.

Role nesmí být superuser, vlastník schématu, člen webové/migrační role ani mít CREATE/DDL, přístup k sessions/heslům, změnu práv zdroje či vydávání grantů. Dostane jen potřebné SELECT, INSERT a UPDATE konkrétních stavových sloupců. V obou směrech vyloučit možnost převzít druhou roli. Kontrolovat také implicitní práva PUBLIC a vlastnictví, nikoli jen seznam GRANTů.

**Oprava původního plánu:** `SELECT ... FOR UPDATE` nad `user` vyžaduje UPDATE privilege. Nedávat workeru `UPDATE(id)` jako technickou zkratku. Navrhnout úzkou `SECURITY DEFINER` funkci pouze pro získání owner lock a ověření účtu. Pevné schema-qualified SQL, bezpečný `search_path`, důvěryhodný NOLOGIN vlastník, `REVOKE EXECUTE FROM PUBLIC`, povolení pouze potřebným rolím; žádné dynamické SQL nebo libovolný název tabulky. Runtime transakce a execution guard z `0004` budou v `0005` používat tuto funkci při zachování přesných kontrol PR 1C. Historická migrace se nepřepisuje.

Worker smí měnit jen provozní stav žádosti potřebný pro přípravu, ne rozhodnutí, souhlas nebo expiraci. Pro `schoolTaskRequest` dostane pouze sloupcový INSERT `(id, ownerId, expiresAt)` a potřebný UPDATE `cancelledAt`; žádný tabulkový INSERT nebo právo vložit `decision`, `decidedAt` či `withdrawnAt`. Nový INSERT guard pro runtime principal vyžaduje pending žádost. Původní trigger z `0003` chrání přechody UPDATE, nikoli vložení rovnou schválené žádosti; tato mezera v rolovém návrhu se musí výslovně otestovat. Task a task-audit INSERT guard pro worker principal musí odmítnout přímý namespace/`direct_user_command`; samotný grant INSERT toto rozlišení nezaručuje. Úspěšný delegovaný zápis nadále podléhá úplnosti a autoritě PR 1C. Potřebná oprávnění všech invoker triggerů ověřit skutečnou omezenou rolí. SQL login autentizuje důvěryhodnou službu, neomezuje ji sám na jednoho uživatele; toto není sandbox proti kompromitovanému workeru ani DB správci.

### Databázová hranice auditních zápisů workeru — návrh, dosud neimplementováno

Existující CHECK/FK, append-only triggery a kontroly úplnosti PR 1B/1C chrání tvar, vazby a neměnnost auditu. **Nerozlišují však oprávnění zapisující PostgreSQL role podle typu události.** Samotné odebrání práv měnit grant či rozhodnutí proto nestačí: worker nesmí vložit jejich podvržený audit ani při přímém SQL mimo službu. Níže uvedené role/INSERT guardy jsou požadavkem na budoucí `0005-runtime.sql` a provisioning, nikoli již fungující ochranou.

Doporučené minimum jsou konkrétní `BEFORE INSERT` guardy na `authorityAuditEvent` a `taskAuditEvent`, navazující na dosavadní omezení. Databáze určí worker principal podle skutečného `session_user` a důvěryhodné konfigurace provisioningu, kterou worker nemůže měnit; ne podle `actorKind`, předaného `executorId`, `application_name` nebo klientem nastavitelného session parametru. Případná SECURITY DEFINER cesta nesmí tuto kontrolu obejít změnou `current_user`. Není potřeba obecný auditní framework.

Worker dostane pouze nezbytný sloupcový INSERT pro své audity, bez UPDATE/DELETE/TRUNCATE, vlastnictví tabulek/funkcí, změny či vypnutí triggerů nebo přepnutí `session_replication_role`. Sloupcová práva sama hodnoty událostí nerozlišují, proto jsou guardy povinné. Kontrolovat efektivní práva včetně PUBLIC, členství, SET ROLE a EXECUTE na případné privilegované auditní funkce. Neznámý principal nesmí získat obecné právo zapisovat audit; interaktivní a fixture role mají oddělený explicitní provisioning. Případné rotované worker loginy musejí podléhat stejné restriktivní větvi guardu ještě před udělením INSERT.

Pro worker v `authorityAuditEvent` povolit **pouze** následující kombinace, vždy s `actorKind = 'application'` a `actorId IS NULL`. Vše ostatní včetně neznámých kombinací a neplatných NULL hodnot se odmítá:

| `eventType` | `reason` | Zachovaná legitimní vazba |
|---|---|---|
| `intent.proposed` | `synthetic_preparation` | Uložení přesného záměru a žádosti pro zdroj/grant běhu, ve stejné transakci s checkpointem |
| `request.cancelled` | `superseded` | Skutečně nahrazená nerozhodnutá předchozí revize téhož logického návrhu a zdroje; nelze zaměnit za pause/cancel běhu |
| `execution.succeeded` | `approved_effect` | Tentýž immutable execution, owner/request a korelace jako v PR 1C; skutečný účinek a oba audity v jedné transakci |
| `execution.denied` | `conflict` nebo `authority_expired` | Odmítnutí známé vlastní žádosti podle PR 1C; není důkazem účinku ani novou autoritou |

Guard spolu s FK a kontrolami dokončení ověří příslušný subject/owner a školní vazby; samotné povolené jméno události nestačí. Kontrola nahrazení žádosti musí být deferred do dokončení transakce: současný adaptér zapisuje `request.cancelled` před vložením nové revize, ale obě změny potvrzuje společně. Audit odmítnutí má `executionId IS NULL` a musí zůstat možný i po vypršení autority/deadline nebo rollbacku účinku do savepointu, bez požadavku na existující výsledek či znovu platný souhlas. Popisuje odmítnutý pokus, nikoli záruku neexistence dřívějšího účinku. Nenahrazuje to kontrolu identity a vazby; zastaralý worker tím nesmí potvrdit nový stav běhu. Identický retry návrhu ani úspěšný replay nepřidávají druhý audit přípravy či úspěchu.

Workeru výslovně zakázat `grant.issued`, `grant.revoked`, `request.approved`, `request.rejected`, `request.withdrawn`, `request.denied` a `source.revoked`, i kdyby zadal `actorKind = 'application'` nebo ID existujícího vlastníka a legitimního záznamu. `source.registered` s `synthetic_preparation` zůstává legitimní událostí důvěryhodného ingestu/testovací fixture, nikoli runtime workeru; registrační cesta ani její audit se nemažou a worker toto oprávnění nezdědí. Události grantů a rozhodnutí zůstanou dostupné interaktivním službám s jejich dosavadními kontrolami. Runtime vlastní historie přechodů zůstává zachována; worker v ní také nesmí předstírat uživatelské pause/resume/cancel. Pozastavení či zrušení běhu nevyrábí událost odvolání souhlasu.

Pro `taskAuditEvent` worker smí vložit pouze `task.created` / `tasks.create` / `succeeded` s `authorizationBasis = 'delegated_grant'`, `actorKind = 'application'`, `actorId IS NULL` a nenulovými `actionRequestId`/`executionId`. Zachovat přesné FK, korelaci s výsledkem a task v namespace `school_task_proposal`. Odmítnout přímou větev `direct_user_command`, `actorKind = 'user'`, podvrženého uživatele, vynechaná pole přebírající přímé defaulty i smíšené kombinace. Stávající přímé vytváření úkolů ověřenou webovou službou zůstane funkční. Chyba auditního guardu vrátí celou související transakci; historické audity se nepřepisují.

### Pořadí zámků a převzetí

Všechny mutace runtime: **owner → případná interaktivní session → slot → run → doménové zápisy**. Kandidáty lze číst bez zámku, potom získat owner lock pomocí úzké funkce s variantou SKIP LOCKED, zamknout slot a běh a znovu ověřit jejich dostupnost. Neprovádět nejprve `run FOR UPDATE SKIP LOCKED` a potom owner lock: to by obrátilo pořadí vůči cancellation a PR 1C.

Claim, zvýšení generace, rezervace pokusu/prostředků a audit sdílejí transakci. Při převzetí slotu po jiném expirovaném běhu neaktualizovat starý běh pod zámkem nového vlastníka. Změna slotu zneplatní staré vlastnictví; starý běh se uklidí samostatně pod vlastním owner lock. Globální kapacita jedna je explicitní v1 politika, platná i při omylem spuštěných dvou workerech.

### Transakční integrace PR 1C

Runtime wrapper kolem služby není dostatečný. SQL adaptér volaný `createSchoolTaskExecution` musí na témže `PoolClient` po owner lock zamknout slot/run a ověřit platný lease, generaci, povolený krok, deadline a rozpočet. Před účinkem zůstávají všechny přesné kontroly PR 1C včetně latest revision, hash/normalizace, scopes, zdrojových práv, approved request a neodvolaného souhlasu.

V jedné transakci vzniknou task, immutable execution, oba dosavadní audity, odkaz ze školní vazby, dokončení pokusu a stav/historie runtime. Savepoint musí zahrnovat celé toto dokončení. Po zápisech a vynucení deferred constraints znovu použít `clock_timestamp()` pro lease, grant, request a run deadline; poté COMMIT. Pokud se slot při dokončení uvolnil, finální kontrola času používá původní lease zamčený v této transakci, nikoli nově chybějící aktivní slot. Vlastnictví se mezitím nemůže změnit.

Pozdní expirace vrátí celý účinek včetně runtime dokončení a zapíše jen pravdivé odmítnutí. Selhání auditu vrátí změnu. Stejně jako PR 1C je časová garance poslední validační bod, ne fyzické dokončení COMMIT. Revokace/cancel získané před owner lock vyhrají; potvrzený účinek získaný první se dodatečně nevydává za rollback.

Příprava potřebuje stejnou vazbu: vyčlenit jen transakční část stávajícího persist tak, aby request a checkpoint vznikly atomicky po kontrole lease a aktuální autority. Fake/model běží mimo zámky. Zastaralý výstup se neuloží. Maintenance smí za owner lock označit běh zakázaného účtu za zastavený bez načítání obsahu; nesmí vzniknout obecný přepínač obcházející autorizaci.

## 5. Obnova, limity a delší operace

Před každým retry načíst checkpoint a případný potvrzený výsledek původního účinku. Nejasný COMMIT je `unavailable`, nikoli důkaz neprovedení. Atomické dokončení umožní po restartu rozlišit existující úspěch od stále nedokončeného běhu; při nedostupné DB zůstává výsledek neověřený. Grant ani logický klíč se kvůli tomu nemění. Opuštěný pokus se eviduje jako abandoned, jeho rezervace se nevrací.

Receipt je oddělené čtení bez dalšího účinku či nového čerpání. Ověří runtime principal, vlastníka a přesnou uloženou vazbu, nezávisí na živém lease zaniklého procesu; stále jej blokuje ban/demotion. Nový zápis vždy vyžaduje nový platný claim a aktuální autoritu. Chybný vstup, zamítnutí, konflikt a revokace nejsou důvod pro automatický retry.

Výchozí limity jsou **politika syntetického školního adaptéru**, ne konstanty univerzální platformy: tři logické fáze; nejvýše tři pokusy přípravy a tři vykonání; pět sekund na aktivní pokus a 30 sekund rezervovaného času; jedna hodina životnosti nejvýše do expirace grantu; lease 30 sekund; nejvýše tři fake volání/běh a 30/vlastník/den UTC; 100 přijatých běhů/vlastník/den a 20 neukončených; vstup 40 KiB, výstup 1 KiB. Retry po 1 a 5 sekundách; čekání na schválení kontrolovat po 5 sekundách. Jeden slot globálního souběhu. Pokusy, čas a objem rezervovat před prací pod owner lock; deduplikace předchází novému čerpání.

Přesně rozlišit počet logických kroků od pokusů, wall-clock deadline od aktivního rozpočtu a rezervaci od skutečně změřené spotřeby. Čítače/rezervace se mění atomicky a nesmějí přesáhnout uložený limit; crash není refund. Pause neprodlužuje deadline. DB neomezuje fyzické RSS/CPU procesu; připojení, transakce a lokální operace mají timeouty, proces má samostatné provozní limity. Grantové `maxEffects = 1` se nadále čerpá neměnným výsledkem PR 1C.

Společné jádro nesmí předpokládat, že každý budoucí model skončí do pěti sekund. Navrhnout úzkou operaci renew se stejným pořadím zámků, dokladem/generací a kontrolou dosud platného lease, cancellation a deadline. Nový konec lease je omezen deadline pokusu/běhu; renew neobnovuje expirované vlastnictví, nenuluje pokusy ani rozpočet. Krátký fake scénář periodický heartbeat nepotřebuje, ale claim/renew/fence kontrakt se otestuje už v PR 1D. Skutečná dlouhá modelová volání, průběžná spotřeba a jejich interval heartbeat se ověří s adaptérem v PR 1E. Nejde o povolení neomezeného prodlužování.

Při SIGTERM worker přestane claimovat a přes AbortSignal ukončí přípravu; krátká DB transakce se dokončí nebo vrátí. SIGKILL řeší expirace lease. Po ztrátě vlastnictví může nedůvěryhodný/externí výpočet fyzicky dobíhat, ale nesmí potvrdit další místní stav či účinek. Fencing PostgreSQL sám neřeší budoucí externí zařízení nebo API: ty budou potřebovat idempotenci, kontrolu vlastní autority a reconciliation na své hranici.

## 6. Postup implementace a ověření

1. **Kontrakty a společné přechody:** core typy run/attempt/limit/claim, verzovaný handler a čisté negativní testy. Žádný obecný plánovací jazyk ani plugin registry.
2. **Migrace a role:** `0005-runtime.sql`, binding, indexy/triggery a úzký owner-lock helper; explicitní provisioning a SQL testy pod omezenými účty dříve než worker loop.
3. **Fronta a prostředky:** claim/renew/reclaim, slot, rezervace, audit a cancellation, s reálnými souběžnými DB spojeními.
4. **Školní adaptér:** stabilní příprava, fake, atomické checkpointy a čekání. Připojit PR 1C s fence kontrolou uvnitř jeho transakce a nezměněnou policy.
5. **Proces a UI:** samostatný TypeScript build do `dist/worker` a Node start bez Next runtime či závislosti na dev-only tsx; pause/resume/cancel na `/approvals`. Upravit text, že schválení může umožnit pokračování připojeného běhu.
6. **Obnova a review:** procesové pády, upgrade, dump/restore, CI Node 24/26 a aktuální dokumentace. Vlastní revize není nezávislé bezpečnostní review.

### Mapa budoucích souborů

Jde o plán následného implementačního PR, ne soubory vytvořené tímto dokumentačním zadáním. Cesty jsou relativní ke kořeni repozitáře.

| Oblast | Nové soubory | Změny existujících |
|---|---|---|
| Core | `packages/core/src/runtime.ts`, `packages/core/tests/runtime.test.mjs` | `packages/core/src/index.ts`, `packages/core/src/school-task-execution.ts` |
| Aplikace | `apps/web/src/application/runtime.ts`, `runtime-controls.ts`, `school-task-run.ts` ve stejné složce | `apps/web/src/application/school-task-preparation.ts`, `school-task-execution.ts` |
| SQL/model | `apps/web/src/adapters/postgres-runtime.ts`, `postgres-runtime-identity.ts`, `postgres-runtime-transaction.ts`, `postgres-school-task-run.ts`, `fake-school-task-model.ts` ve stejné složce | `apps/web/src/adapters/postgres-approvals.ts`, `postgres-school-task-execution.ts`, `postgres-school-task-transaction.ts` |
| Proces/migrace | `apps/web/src/runtime/worker.ts`, `composition.ts`, `config.ts`; `apps/web/tsconfig.worker.json`, `apps/web/migrations/0005-runtime.sql`, `apps/web/scripts/runtime-role.sql` | `apps/web/src/lib/auth-migrations.ts`, `apps/web/package.json`, `.env.example`, `.github/workflows/verify.yml` |
| UI | `apps/web/src/lib/runtime-controls.ts`, `apps/web/src/components/runtime-control.tsx` | `apps/web/src/app/(workspace)/approvals/page.tsx`, `actions.ts` |
| Testy | `apps/web/tests/runtime-service.test.ts`, `runtime-identity-integration.test.ts`, `runtime-integration.test.ts`, `runtime-worker-process.test.ts`, `runtime-restore.test.ts`; `apps/web/tests/helpers/runtime-database.ts`, `runtime-fixtures.ts` | `apps/web/tests/auth-migrations.test.ts`, `approvals-integration.test.ts`, `school-task-execution-service.test.ts`, `school-task-execution-integration.test.ts`, `helpers/synthetic-executor.ts`, `e2e/auth.spec.ts` |

Při implementaci aktualizovat README a dotčené kontrakty AUTHENTICATION/APPROVALS/EXECUTION/TASKS, stav ARCHITECTURE/INTELLIGENCE/ROADMAP a tento plán. Nepřesouvat plošně backend ani měnit Approved ADR. Závislosti a lockfile se předem měnit nemusí. Testovací WeakMap smí zůstat u unit fake store; reálné integrační účinky musejí použít nové autentizované vazby bez testovacího bypassu.

### Testovací matice

| Oblast | Důkaz požadovaný před dokončením PR 1D |
|---|---|
| Oddělení domén | Společné přechody/fronta bez importů školní policy; testovací neprodukční handler ověří lease/čekání/stop bez školních dat. Produkční neznámý handler se odmítne; nepřidává se druhý produktový scénář. |
| SQL vazby | Školní běh bez bindingu, cizí či nesouvisející vazby stejného vlastníka, chybějící audit, NULL runtime u nového účinku a přepis historie se odmítnou. |
| Role a invocation | Skutečná omezená LOGIN role provede povolený tok; nemůže měnit účet/grant/souhlas, obejít přímou task cestu ani získat session. Objekt s executorId, cookie, špatná role, SET ROLE, cizí token/běh/generace/request se odmítnou. |
| Auditní oprávnění — negativní | Přímé SQL INSERT pod skutečným worker LOGIN, nikoli superuserem nebo pouze mockem: odmítnout všechny výše zakázané authority události i nad existujícími vlastními objekty, s user i application aktérem, cizím actorId, správným i podvrženým reason. Odmítnout nesprávné kombinace povolených typů a důvodů, falešné vazby a přímý/smíšený task audit včetně vynechaných polí/defaultů. Test nesmí projít jen díky neplatnému FK či duplicitnímu klíči: použít jinak platné fixture a čerstvá ID. Ověřit nemožnost obejití přes role, PUBLIC, privilegované funkce nebo vypnutí triggerů; po chybě žádný podvržený audit ani částečný účinek. |
| Auditní oprávnění — pozitivní | Pod omezeným worker LOGIN projdou všechny čtyři povolené authority kombinace (oba důvody execution.denied), příprava i skutečné supersession, delegovaný task audit, runtime historie a odmítnutí po expiraci/savepoint rollbacku. Oddělenou oprávněnou rolí projdou registrace zdroje, interaktivní grant/decision/withdrawal a přímý task audit. Zachovat atomické rollbacky, přesnou korelaci, neměnnost historie a replay bez dalšího auditu úspěchu. |
| Souběh | Dva Node procesy, duplicitní událost a claim; nejvýše jeden platný slot a jeden účinek. Expirace při owner/audit lock; starý worker se pokusí uložit návrh i účinek. |
| Restart a COMMIT | Pád po claimu, během přípravy, po návrhu, při čekání a po účinku. Skutečně potvrzený COMMIT se ztracenou odpovědí i chyba před COMMIT, následná revokace a restart. |
| Autorita | Revokace zdroje/grantu/souhlasu, ban/demotion, zamítnutí a změna verze; oba směry závodu vůči účinku, sticky zamítnutí i s novým grantem. |
| Ovládání a limity | Pause/resume/cancel v každém neterminálním stavu, pozdní cancel, vyčerpané pokusy/čas/objem/denní rozpočet, souběžná rezervace, renew před/po expiraci a stop po deadline. Logout neukončí běh. |
| Selhání | Každý audit/checkpoint/DB zápis selže jednotlivě; žádný částečný úspěch. Výpadek DB ani kill nepřidá nový logický účinek nebo bezplatný pokus. |
| Regrese a UI | Všechny PR 1A–1C kontroly, přímé úkoly bez druhého souhlasu, namespaces a receipt po revokaci; CSRF/session, izolace vlastníků, skrytí odvolaného obsahu a dostupnost ovládání aktivních běhů. |

Pouze izolované `TEST_DATABASE_URL`, náhodná schémata a role, syntetická data a fake. Souběžné testy prokazují bariéry přes skutečné čekání a `pg_blocking_pids`, ne pouze sleep. Role jsou clusterové objekty: provisioning/úklid testů patří pouze do vyhrazeného dočasného PostgreSQL, ne do sdíleného serveru s reálnými účty. Testovací URL se nikdy nenahrazuje běžným DATABASE_URL.

Upgrade z `0004` musí zachovat auth/session data, všechny stavy žádostí, přímé úkoly, historické výsledky/audity a checksumy. Ověřit fresh/repeat/concurrent migraci i úplný rollback chybné `0005`. `pg_dump -Fc`/`pg_restore --exit-on-error --no-owner` do druhé syntetické `_test` DB musí zachovat frontu, čekání, výsledky, omezení a historii. LOGIN role a granty nejsou součástí samotného dumpu DB: znovu explicitně provisionovat a otestovat. Obnova běží bez starých workerů a s novými credentials; před spuštěním nového workeru auditovaně zneplatnit obnovené aktivní claimy zvýšením generace. Nemazat pokusy ani historické audity.

Definition of Done: kořenové `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:integration`, `npm run test:e2e`; sestavený worker a procesové/restore testy v CI Node 24 i 26; žádný veřejný bypass, automatický seed nebo credential v logu; doložená role/SQL a regresní matice. Historické výsledky PR 1C nejsou novým ověřením. Upgrade zastaví staré procesy, migruje a spustí odpovídající checkout; návrat je obnova předmigrační zálohy, žádný automatický down. Reálná data/nasazení vyžadují samostatné pověření.

## 7. Rizika, otevřená rozhodnutí a rozsah

- **Doporučená varianta není ještě technicky prokázaná.** Nejprve ověřit omezenou DB roli, owner-lock helper, guardy a atomickou vazbu runtime/účinku. Pokud vyžadují široké DML nebo framework, vrátit návrh k revizi, nikoli oslabit invarianty.
- **Obecnost přidává jednu relační hranici.** Deferred úplnost bindingu a neměnné důkazy úspěchu jsou povinné; prosté přejmenování školních tabulek ani obecný payload je nenahradí.
- **Single slot a školní rozpočty jsou výchozí v1 politika k revizi.** Nejsou vhodné pro video/senzory; více slotů, priority a fairness se rozhodnou až při skutečné potřebě. Událostní filtrace a agregace patří před enqueue, ne do neomezené fronty.
- **Budoucí dlouhá/external práce má jiné důkazy výsledku.** Renew primitivum samo neřeší průběžné LLM náklady, nezrušitelné API požadavky ani fyzická zařízení. Tyto kontrakty zůstávají otevřené pro příslušné adaptéry.
- **Provozní rozhodnutí zůstávají před reálnými daty:** retence a odstranění odvozenin, konkrétní credential provisioning/rotace, TLS/VPN, monitoring a obnova. Fyzické bezpečnostní blokace zařízení a soukromí kamer nejsou delegované centrálnímu LLM.

Jeden větší PR je nadále obhajitelný: jádro, binding a místní transakční hranice tvoří jeden ověřitelný celek. Držet výše uvedené kroky a jeden fake scénář; nové konektory, obecné plánování, plugin SDK nebo dashboard jsou důvodem samostatného zadání, nikoli přídavkem k PR 1D.

**PR 1D:** společný runtime, skutečná interní identita, fronta/lease/fencing/limity/obnova a ovládání; jeden školní fake scénář a povinný přesný souhlas. **PR 1E:** skutečný modelový adaptér, výběr iniciativy, nečinnost/upřesnění a úplné propojení přehledu scénáře. Gmail/Calendar/OAuth zůstávají ve svých dosavadních etapách; senzory, kamery, 3D tisk a další moduly jsou dlouhodobá možnost, nikoli rozšíření MVP.

Doporučený další krok je revize tohoto dokumentačního diffu a návrhu transakčních/rolových hranic; teprve následné výslovné zadání autorizuje implementaci PR 1D.
