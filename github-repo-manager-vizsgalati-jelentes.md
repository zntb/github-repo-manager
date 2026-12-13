# github-repo-manager – vizsgálati jelentés

Vizsgált verzió: `github.com/zntb/github-repo-manager`, main ág, 2026-12-09.
Mód: friss klón, tiszta `npm ci`, teljes ellenőrző sor, majd API-s és kód szintű vizsgálat.

## 1. Összefoglaló

A projekt jó állapotban van. A teljes automatikus ellenőrző sor zöld. A dokumentált funkciók megvannak, a bemenet-ellenőrzés és a hitelesítés következetes. Súlyos hibát nem találtam.

Mért eredmények:

| Ellenőrzés | Parancs | Eredmény |
| --- | --- | --- |
| Függőségek | `npm ci` | 243 csomag, 0 sebezhetőség |
| Típusellenőrzés | `npm run typecheck` | hibátlan |
| Lint | `npm run lint` | hibátlan, 0 figyelmeztetés |
| Unit tesztek | `npm run test:unit` | 17 fájl, **53/53 sikeres** |
| Éles build | `npm run build` | sikeres, 18 útvonal |
| Indítási füstteszt | `npm run smoke` | sikeres |
| Böngészős tesztek | `npx playwright test` | **28/28 sikeres** (1,2 perc) |

Megjegyzés a böngészős tesztekhez: egy csupasz Linux gépen a Chromium nem indul el, mert hiányoznak a rendszerkönyvtárak (`libnspr4.so` stb.). A `playwright install --with-deps` nem telepítette őket. A könyvtárakat kézzel pótoltam, utána mind a 28 teszt átment. A README ezt a lépést leírja, tehát nem hiba, csak környezeti feltétel.

## 2. Hibák

### H1 – Kattintás-eltérítés (clickjacking) lehetséges – közepes-alacsony – **javítva**

A válasz fejlécekben nincs `frame-ancestors` és nincs `X-Frame-Options`. Egy idegen weboldal ezért keretbe tudja tenni a `http://127.0.0.1:3000` oldalt, és rá tudja venni a felhasználót egy kattintásra.

Bizonyíték: `src/proxy.ts` csak ezt a CSP-t állítja be:

```
connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'
```

A `curl -I http://127.0.0.1:3112/` válaszban nincs `x-frame-options`, `frame-ancestors`, `x-content-type-options` és `referrer-policy`.

Hatás: egy kattintással járó művelet (például hitelesítő adat leválasztása vagy jegyzet törlése) átcsúsztatható a felhasználón.

Javítás: `frame-ancestors 'none'`, `default-src 'self'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` hozzáadása.

Javítás kész (commit `dbbcac7`, main ág):

- A `src/proxy.ts` CSP-je most `frame-ancestors 'none'`-t is tartalmaz, és bekerült az `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` és `Referrer-Policy: no-referrer` fejléc.
- A `default-src 'self'` szándékosan kimaradt: a Next.js beágyazott szkriptjeit blokkolná, és a hidratálás elromlana. A keretbe tétel ellen a `frame-ancestors` és az `X-Frame-Options` önmagában is elég.
- Az `e2e/secret-boundaries.spec.ts` teszt ellenőrzi az új fejléceket.
- Újramérés: typecheck, lint, 46/46 unit teszt, build (18 útvonal), smoke teszt és 28/28 böngészős teszt zöld.

### H2 – GET kérés ír az adatbázisba, és a GET nincs eredet-ellenőrzés alatt – alacsony – **javítva**

A `GET /api/sync` a `bulkState()`-et hívja, ami a `recoverRun()` miatt ír: a megszakadt bulk futást `paused` állapotra állítja. A `guardRequest` viszont csak a nem GET kéréseknél kér `Origin` fejlécet.

Bizonyíték: `src/server/http.ts` 26–31. sor, `src/server/github/bulk.ts` `bulkState` és `recoverRun`.

Hatás: egy idegen oldal `no-cors` GET kéréssel meg tudja zavarni egy megszakadt bulk futás állapotát. Adat nem szivárog ki, mert nincs CORS fejléc.

Javítás: a `bulkState` írási részét tegyük külön, csak olvasó lekérdezésbe; vagy ellenőrizzük az `Origin` fejlécet GET esetén is.

Javítás kész:

- A `bulkState` már nem ír. Az új `interruptedRun` függvény csak a visszaadott állapotban mutatja `paused` vagy `cancelled` értékre állított megszakadt futást, az adatbázis sort nem módosítja. Így a `GET /api/sync` és a kezdőlap csak olvas.
- A tényleges mentést továbbra is a `recoverRun` végzi, de csak állapotot módosító hívásokban (`startBulk`, `resumeBulk`, `cancelBulk`).
- Új unit teszt: `tests/sync.test.ts` „reports an interrupted bulk run without writing it”. Ellenőrzi, hogy a `bulkState` nem ír, és hogy a `resumeBulk` később menti a helyes állapotot.
- Újramérés: typecheck, lint, 47/47 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld (benne a megszakadt bulk futás újraindításáról szóló eset).

### H3 – A stack-szkennelés nem korlátozódik három alprojektre – közepes-alacsony – **javítva**

A README ezt ígéri: „It checks the root plus up to three child projects under `apps` and `packages`”.

A kód ezt nem teszi. A `src/server/github/detector.ts` `for (const child of eligible)` ciklusa minden alkönyvtárat végigjár. Csak a fájl- és kéréskeret (18 fájl, 22 kérés) fogja meg.

Hatás: a dokumentáció és a viselkedés eltér. Sok alprojektnél a szkennelés a keretig fut, és a találat sorrendje nem az, amit a README leír.

Javítás: vagy `eligible.slice(0, 3)` a kódban, vagy a README pontosítása.

Javítás kész:

- A `src/server/github/detector.ts` bevezette a `maxChildProjects = 3` korlátot, és a ciklus `eligible.slice(0, maxChildProjects)`-ot jár. A `apps` és `packages` mindegyikében a név szerint rendezett első három alkönyvtárat olvassa.
- A README pontosítva: „up to three child projects in each of `apps` and `packages`”. A viselkedés most megfelel a leírásnak.
- Új unit teszt: `tests/detector.test.ts` „reads at most three child projects in each workspace directory”. Öt alkönyvtárból csak az első hármat olvassa.
- Újramérés: typecheck, lint, 48/48 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

### H4 – Elavult számok a dokumentációban – alacsony – **javítva**

A `recommendations.md` ezt írja: „44 unit tests and 26 Chromium tests per platform”. A tényleges szám ma 53 unit teszt és 28 böngészős teszt. A `build-plan.md` mind a 43 pontja kész.

Javítás kész:

- A `recommendations.md` már nem ír konkrét darabszámot: „the current unit and Chromium suites passing on each platform”, és kimondja, hogy a számokat a munkafolyamat futtatja. Így a szöveg nem avul el, amikor új teszt kerül be.
- A `build-plan.md` és a `README.md` nem tartalmaz elavult darabszámot. A `build-plan.md` 2026-12-01-i naplóbejegyzése történeti adat, ezért marad.
- Újramérés: typecheck, lint, 48/48 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

### H5 – A biztonsági mentés nem kér vaultot, és nincs darabszám-korlát – alacsony – **javítva (a darabszám-korlát)**

A `POST /api/backup` zárt vault mellett is fut (201). A mentés csak rejtjelezett titkot tartalmaz, ezért ez önmagában nem hiba. Viszont nincs korlát: minden hívás új fájlt ír a `catalogue.sqlite3.backups` mappába, és nincs törlési szabály. Hosszú távon ez megtöltheti a lemezt.

Bizonyíték: `src/server/db/backup.ts`, `createCatalogueBackup` (nincs retention).

Javítás: tartsuk meg az utolsó N mentést, és töröljük a régieket; vagy kérjünk vaultot a mentéshez.

Javítás kész:

- A `src/server/db/backup.ts` új `pruneBackups` függvényt kapott. Új mentés után a program az utolsó öt mentést (`backupRetention = 5`) tartja meg a `.backups` mappában, a régebbiek sorát és fájlját törli.
- A sorrend egyezik a `backupStatus` sorrendjével, tehát a „latest” mindig megmarad.
- A README kimondja a korlátot: „The app keeps the five most recent copies and deletes older ones.”
- Új unit teszt: `tests/backup.test.ts` „keeps five catalog backup files and removes the older copies”. Hét mentés után öt sor és öt fájl marad.
- A vault nélküli mentés szándékos maradt. A mentés csak rejtjelezett titkot tartalmaz, ezért ez nem hiba.
- Újramérés: typecheck, lint, 49/49 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

### H6 – Üres alapértelmezett ág átmegy az ellenőrzésen – alacsony – **javítva**

A `client.ts` `readRepository` függvényében ez a sor gyakorlatilag nem ellenőriz:

```ts
defaultBranch: typeof row.default_branch === "string" && row.default_branch.length <= 1024
  ? row.default_branch : nonEmpty(row.default_branch, 1024),
```

Az `""` sztring átmegy, mert az első ág igaz rá. Utána a commit lekérés nem küld `sha` paramétert. A GitHub ezt nem szokta küldeni, ezért a gyakorlati hatás kicsi.

Javítás: `nonEmpty(row.default_branch, 1024)` használata a feltétel helyett.

Javítás kész:

- A `src/server/github/client.ts` `readRepository` függvénye most csak `nonEmpty(row.default_branch, 1024)`-et használ. Az üres vagy 1024 karakternél hosszabb ágnév `invalid-response` hibát ad, mint a többi mező.
- Új unit teszt: `tests/github-client.test.ts` „rejects a repository response with an empty default branch”. Üres és túl hosszú ágat elutasít, a helyes `main` értéket elfogadja.
- Újramérés: typecheck, lint, 50/50 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

### H7 – Titkok memóriabeli élettartama – alacsony – **javítva**

A `readSecret` sima JS sztringet ad vissza, és a `runSync` a tokent addig tartja, amíg a hívás tart. A Buffer-alapú titkosítás helyes, de a visszafejtett szöveg nem nullázódik. A visszafejtett kulcs (data key) viszont igen.

Hatás: memóriaképben a token tovább él, mint kellene. Egy már kompromittált gép ellen ez nem véd, de a véletlen naïve dump ellen igen.

Javítás kész:

- A `src/server/vault/index.ts` új `readSecretBytes` függvénye `Buffer`-t ad vissza, a `readSecret` ezt használja, és azonnal nullázza a puffert.
- A GitHub kliens `Token = string | Buffer` típust fogad. A szinkron (`src/server/github/sync.ts`) és az import (`src/server/github/imports.ts`) a tokent `Buffer`-ként olvassa, használat után `fill(0)`-val törli. A szöveggé alakítás csak a kimenő kérés fejlécében történik.
- Korlát: a JavaScript sztringet nem lehet nullázni. A kérés fejlécében rövid ideig még él egy szöveges másolat, amíg a szemétgyűjtő el nem viszi. A hosszú életű változó viszont már `Buffer`, és az nullázva van. Ezt a jelentés is kimondja, hogy ne legyen túlzott ígéret.
- Új tesztek: `tests/vault.test.ts` „a stored secret can be read as a buffer the caller clears”, `tests/github-client.test.ts` „accepts a buffer token and sends it in the authorization header”.
- Újramérés: typecheck, lint, 52/52 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

### H8 – Nincs kísérlet-korlát a vault nyitásánál – alacsony – **javítva**

A `startVaultSession` nem számolja a hibás jelszópróbákat. A scrypt (N=2^17) drága, ezért a találgatás lassú, de egy helyi folyamat korlátlanul próbálkozhat. Egy rövid késleltetés vagy óránkénti korlát segítene.

Javítás kész:

- Az új `src/server/vault/attempts.ts` `UnlockAttempts` osztálya számolja a hibás nyitásokat. Két hibás próba után nincs várakozás, a harmadiktól a várakozás 1 másodperc, és duplázódik legfeljebb 30 másodpercig. A jó jelszó nullázza a számlálót.
- A `startVaultSession` hibás jelszónál növeli a számlálót, és 429-es hibát ad ezzel az üzenettel: „Too many failed passphrase attempts. Try again in N seconds.” A várakozás alatt a scrypt sem fut le.
- Az állapot a `globalThis`-en él, mint a munkamenetek, tehát újratöltés után is megmarad.
- Új unit teszt: `tests/vault.test.ts` „repeated failed unlocks wait with a growing delay that a success clears”.
- Újramérés: typecheck, lint, 53/53 unit teszt, build, smoke teszt és 28/28 böngészős teszt zöld.

## 3. Hiányosságok és korlátok

- Csak fine-grained token (`github_pat_...`) fogadható el. A klasszikus `ghp_...` tokent a rendszer elutasítja. Ez szándékos, de a hibaüzenet nem mondja meg külön, hogy a token típusa a probléma.
- Nincs mappa- vagy projektlista export. A katalógus csak SQLite-ban és biztonsági mentésben él.
- Nincs automatikus vagy ütemezett szinkron. Ez a build-plan szerint szándékos.
- A `DraftForm` csak az `initial` kulcsait figyeli. A később hozzáadott mezők változása nem jelzi a „nem mentett módosítás” állapotot.
- A böngészős tesztcsomag csak Chromiummal fut. Firefox és WebKit nincs lefedve.
- Élő GitHub-teszt (`npm run test:live`) nem futott, mert nincs engedélyezett teszt-token. Ez a README szerint opcionális.

## 4. Amit ellenőriztem és rendben találtam

Éles szerveren, ideiglenes adatbázissal, `curl`-lel:

- Idegen `Host` fejléc: 403. Idegen `Origin` a POST-on: 403. Hiányzó `Origin` POST-on: 403.
- Nem JSON `Content-Type`: 415. 512 KB feletti kérés: 413. Hibás JSON: 400.
- Rövid jelszó: 400. Helyes jelszó: 200, cookie beállítva. Zárás: 200, a munkamenet azonnal érvénytelen.
- Zárt vault mellett a titkos műveletek: 423 (sync, bulk, setup actual, import). A helyi jegyzet- és katalógusműveletek zárt vault mellett is működnek.
- Jegyzet: 65 536 karakter felett 400; üres cím 400; ismeretlen repó 404.
- Repó törlése csak pontos `fullName` megerősítéssel; rossz névre 400.
- Címke: normalizálás működik (`Work Stuff` → `work stuff`), tiltott karakterre 400.
- Mentett nézet: kis-nagybetűtől független egyediség, ismétlésre 409.
- Stack override: ismeretlen címkére 400, érvényesre mentés.
- Setup profil: ismételt névre 409; nem létező profilra 404.
- Bulk indítás hitelesítő adat nélkül: 409, érthető üzenettel. Egy repó szinkronja adat nélkül: `failed` / „No GitHub credentials are linked.”
- Oldalak: `/`, `/import`, `/connections`, `/vault`, `/recovery`, `/repositories/[id]` mind 200; ismeretlen útvonal 404.
- Kódban nincs `dangerouslySetInnerHTML`, `eval` és `child_process`, tehát nincs nyilvánvaló XSS- vagy parancsvégrehajtási felület.
- A GitHub kliens allowlisttel, átirányítás-ellenőrzéssel, időkorláttal és mérethatárral dolgozik. A token csak az `api.github.com` címre megy el.
- A titkosítás AES-256-GCM, scrypt N=2^17, rekordonkénti nonce és kötött AAD. A jelszócsere csak a kulcsot csomagolja újra.

## 5. Javasolt sorrend

1. ~~H1 (biztonsági fejlécek)~~ – kész, commit `dbbcac7`.
2. ~~H2 (GET írás)~~ – kész.
3. ~~H3 (három alprojekt korlátja)~~ és ~~H4 (dokumentáció)~~ – kész.
4. ~~H5 (mentés-korlát)~~ és ~~H8 (nyitási korlát)~~ – kész. Ezzel a H1–H8 hibák mind javítva vannak.
