# Javaslatok

Ez a fájl a következő munkák listája. A 2026-12-09-i vizsgálati jelentés H1–H8 hibái javítva vannak (commitok: `dbbcac7`, `9ba6adb`, `d569957`, `27d220c`, `1354210`, `2306d87`, `3afad31`, `ecfbf2b`). A nyitott pontok itt vannak.

## Első három, mert kicsi munka és nagy haszon

1. ~~**Katalógus export (CSV/JSON).**~~ Kész, commit `692f405`. Az „Export CSV” gomb a katalóguson a szűrőknek megfelelő sorokat menti. A `/api/export?format=json` ugyanazokat a mezőket adja JSON-ban. Titkot és tokent nem tartalmaz.
2. ~~**Jobb hibaüzenet rossz token típusnál.**~~ Kész, commit `2029f4e`. A rendszer most megmondja a bajt: klasszikus `ghp_` token esetén „Classic ghp_ tokens are not supported…”, más típusnál „must start with github_pat_”, hibás fine-grained értéknél „not valid”.
3. ~~**„Nem mentett módosítás” javítása a `DraftForm`-ban.**~~ Kész, commit `0ed0569`. Az összehasonlítás az összes jelenlegi mezőt nézi (új `src/app/draft-state.ts`), a kipipált majd visszavont jelölőnégyzetet is, és mentés után a form állapotából vesz új alapvonalat.

## Felhasználói élmény

| Javaslat | Haszon | Munka |
| --- | --- | --- |
| ~~Relatív idő („2 órával ezelőtt”) az utolsó szinkronnál~~ | gyorsabb áttekintés | kész, `bc9124d` |
| ~~Üres katalógusnál három lépéses kezdőútmutató (vault, token, import)~~ | könnyebb első indítás | kész, `8cc1c76` |
| ~~„Needs attention” soroknál a kiváltó ok rövid magyarázata~~ | kevesebb bizonytalanság | kész, `1abf9e6` |
| ~~`/` billentyű a keresőmezőre ugrik, `Esc` zárja a paneleket~~ | gyorsabb billentyűs használat | kész, `c087f5b` |
| ~~Keresés a jegyzetek szövegében is~~ | jobb megtalálás | kész, `c1454a2` |
| ~~Sűrű táblázat nézet sok repónál~~ | kevesebb görgetés | kész, `ffb898e` |
| ~~Bulk szinkronnál hátralévő darabszám és becsült idő~~ | kiszámíthatóbb várakozás | kész, `b9e488a` |

A relatív idő a katalógus Sync oszlopában („Last attempt 2 hours ago”) és az Overview **Last sync attempt** / **Last complete sync** soraiban jelenik meg. Az új `src/lib/relative-time.ts` adja a címkét, a `src/app/relative-time.tsx` elem a pontos helyi időt a `title` attribútumban tartja. Az egységek: perc, óra, nap, hónap (30 nap), év (365 nap); 60 másodpercen belül „Just now”.

A „Needs attention” sorok rövid okát a `syncFailureCauses` tábla adja (`src/lib/sync.ts`): minden hibakódhoz egy mondat, például „The stack scan did not finish.” vagy „GitHub rejected the credential.”. A katalógus Sync oszlopa a helyreállító link előtt mutatja. A `syncFailureCause()` `null` és `undefined` értékre `undefined`-et ad, és a teszt ellenőrzi, hogy minden kódhoz legfeljebb 60 karakteres magyarázat tartozik.

A `/` billentyű a katalógus keresőmezőjére visz és kijelöli a szövegét. Az új `src/app/keyboard-shortcuts.tsx` a `layout.tsx`-ben fut, más mezőben gépelés közben nem lép működésbe, és a mező `aria-keyshortcuts="/"` jelzést kapott. Az `Esc` lezárja a nyitott szerkesztőt (a `DraftForm` új `onCancel` propja), a **Saved views** panelt és a megerősítő ablakot.

A keresés a jegyzetek szövegére is illeszkedik. A `loadCatalogue()` egy lekérdezéssel összegyűjti a jegyzetcímeket és -szövegeket, és `noteText` mezőként adja a bejegyzéshez; a `filterCatalogue()` ezt is nézi. A szöveg a szerveren marad, az export mezői nem változtak.

A **Compact rows** jelölőnégyzet kisebb cellamargót ad, és elrejti a másodlagos sorokat (stack tagek, sync ok, utolsó kísérlet). Az érték a `compact=true` paraméterben utazik, ezért a mentett nézet is megtartja; a stílus a `globals.css` `.compact` szabályaiban van.

A bulk szinkron panel a hátralévő darabszámot és becsült időt is mutatja. A mérés a panel első mintájától számít (futás-azonosító, időpont, kész darabszám), így a közben megnyitott lap is ad becslést. A szöveget a `durationLabel()` (`src/lib/relative-time.ts`) adja a legnagyobb egész egységben, például „about 45 seconds left”.

## Hibamentes futás és tesztelés

| Javaslat | Miért fontos | Munka |
| --- | --- | --- |
| ~~Firefox és WebKit a Playwright konfigban, először egy szűk füstteszttel~~ | ma csak Chromium fut | kész, `3e5c516` |
| ~~`npm run test:live` ütemezett CI futtatása teszt-tokennel~~ | a GitHub API változását korán jelzi | kész, `da14ba8` |
| ~~Gyors `quick_check` induláskor, látható figyelmeztetéssel~~ | sérült katalógust azonnal jelez | kész, `cb3b4c8` |
| ~~Migráció előtt automatikus mentés-emlékeztető~~ | frissítéskor nem vész el adat | kész, `330028a` |
| ~~`detectorVersion` növelése szabályváltozásnál (megjegyzés és teszt)~~ | a régi szkennelés ne számítson késznek | kész, `3b518f4` |
| ~~`npm audit` a release workflow-ban~~ | ismert sebezhetőség kiszűrése | kész, `eddc0e2` |
| ~~Útvonal-teszt szóközzel és OneDrive mappával Windows-on~~ | ritka, de bosszantó hiba | kész, `c653562` |
| ~~Egyszerű `/api/health` végpont (állapot, vault, verzió)~~ | gyorsabb hibakeresés | kész, `0080822` |

A Playwright konfig három projektet indít. A `chromium` a teljes készletet futtatja. A `firefox` és a `webkit` csak az `e2e/smoke.spec.ts`-t: katalógus, egy repó oldal, a vault oldal és a health végpont. Helyben mind a 35 teszt zöld (33 Chromiumon, 1–1 Firefoxon és WebKiten). A CI mindhárom böngészőt telepíti. Böngésző nélkül a projekt nem indul: `npx playwright install chromium firefox webkit`.

A `/api/health` végpont a `src/app/api/health/route.ts`-ben van. `GET` kérésre JSON-t ad: `status` (`ok` vagy `degraded`), `version`, `uptimeSeconds`, `database.status` (hiba esetén `detail`) és `vault.initialized`/`vault.unlocked`. `ok` esetén 200, `degraded` esetén 503 a válasz, és nincs cache-elés. Útvonalat, tokent és setup értéket nem ad vissza. Az `e2e/health.spec.ts` a friss, a feloldott és a lezárt állapotot ellenőrzi.

Az útvonal-teszt két szinten fut. A `tests/database.test.ts` a `OneDrive - Contoso/My Catalogue/catalogue file.sqlite3` útvonalon nyitja a katalógust, ír egy sort, bezárja, majd újra megnyitja. Az `e2e/paths.spec.ts` ezen az útvonalon indítja az alkalmazást: jegyzetet ír, mentést készít (a `<fájl>.backups` a szóközös mappában jön létre), újraindítás után pedig ugyanaz az adat látszik. A `databasePath()` tesztje a szóközös `LOCALAPPDATA` és `XDG_DATA_HOME` esetet is lefedi. Közben egy e2e flake-et is javítottam: a `setup-profiles` teszt a feloldás után újratölt (`0ccf8f4`).

A release workflow (`release-checks.yml`) minden jobja a `npm ci` után futtatja a `npm audit --audit-level=high` parancsot. Magas vagy kritikus találat esetén a build elbukik. A `tests/release-workflow.test.ts` ellenőrzi a lépést, a küszöböt és azt, hogy a telepítés után fut. Helyben a parancs most „found 0 vulnerabilities” eredménnyel zöld.

A detektor verziója a `src/server/github/detector.ts`-ben van, mellette a megjegyzés, ami felsorolja, mi számít szabálynak: marker fájlok, manifest függőségek, workspace mappák, limit-ek, tag-sorrend, tag-aliasok. Ezek az értékek adatként állnak (a függőség-szabályok a `manifestRules`-ban, az aliasok a `tagAliases`-ban), és a `tests/detector-version.test.ts` a `rulesFingerprint()` hash-ét rögzíti. Ha bármelyik szabály változik, a teszt elbukik, amíg a `detectorVersion` és a rögzített hash nem frissül. Ellenőriztem: egy limit módosítása elbuktatja a tesztet, visszaállítva zöld.

Az ütemezett élő próba a `.github/workflows/live-github.yml`: hétfőnként 05:30-kor (UTC) és kézzel indítható. A token a `REPO_MANAGER_LIVE_TOKEN` repository secretből, a repó és a tulajdonos típusa a `REPO_MANAGER_LIVE_REPOSITORY` és `REPO_MANAGER_LIVE_OWNER_KIND` repository variable-ból jön. Secret nélkül a job kiírja a hiányt, és zölden véget ér, így a fork is zöld marad. A `tests/live-workflow.test.ts` ellenőrzi a kulcsokat, és azt, hogy a workflow nem tartalmaz tokent.

A gyors ellenőrzés a `src/server/db/health.ts`-ben van. A `checkCatalogue()` a katalógus fájl megnyitásakor lefuttatja a `PRAGMA quick_check`-et; a `summarizeCheck()` az első három üzenetet egy sorba gyűjti. Hiba esetén a katalógus oldal riasztást mutat, és a Recovery oldalra visz. Memória-adatbázisnál és új fájlnál nincs figyelmeztetés.

A frissítés előtti mentés a `src/server/db/update.ts`-ben van. Ha várakozó migráció van, és a katalógusban van adat, a `prepareUpdate()` WAL-checkpointot készít, majd a futtatható `better-sqlite3`-kal ellenőrzött másolatot ír a `<katalógus>.backups` mappába. Sikeres másolat után a `managed_backup` tábla is rögzíti, így a Recovery listázza. A katalógus oldal egy riasztásban mutatja az eredményt, hiba esetén az okot. Üres katalógusnál nincs másolat.

## Szándékosan kizárva

Ütemezett szinkron és felhős hosztolás. A `build-plan.md` ezeket kizárja, és a helyi, egyfelhasználós modellhez nem illenek.
