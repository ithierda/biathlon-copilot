# Exploration des données IBU (V0)

*4 décembre 2026. Script : `uv run python scripts/explore_season.py --season 2526`. Les échantillons bruts sont écrits dans `data/exploration/` (non commité).*

## 1. Ce que donne l'API (biathlonresults.com)

**Couverture.** La saison 2025-26 compte 10 étapes de Coupe du monde et 69 courses, toutes avec `HasAnalysis = true`. La saison en cours (2026-27, 11 étapes) est déjà là : l'étape d'Hochfilzen a ses sprints officiels et les listes de départ des poursuites sont publiées. Le format est le même en 2022-23.

| Discipline | Courses (F / H / mixte) |
|---|---|
| Sprint (SP) | 8 / 8 |
| Poursuite (PU) | 8 / 8 |
| Mass start (MS) | 5 / 5 |
| Individuel (IN) et individuel court (SI) | 3+1 / 3+1 |
| Relais (RL), relais mixte, relais mixte simple (SR) | 6 / 6 / 4+3 |

**Étapes (`Events`).** On y trouve `Altitude` (de 124 m à Kontiolahti à 1 634 m à Antholz), `UTCOffset`, `OrganizerId` et les dates. → La table des sites (coordonnées GPS pour Open-Meteo) reste à construire, mais l'altitude est fournie.

**Courses (`Competitions`).** On y trouve `StartTime` (UTC), `LocalUTCOffset`, `NrShootings`, `ShootingPositions` (par ex. `PPSS`), `PenaltySeconds` (60 en individuel, 0 ailleurs), `NrSpareRounds`, `ResultStatus` et `ScheduleStatus`. → Le calendrier heure par heure se construit directement à partir de ces champs.

**Résultats (`Results`).** On y trouve le rang, le dossard, la nation, `TotalTime`, `Behind`, `Shootings` (`"1+0+2+0"`), `ShootingTotal`, les points WC et NC, `StartTime` et `StartGroup`, `IRM` (DNS/DNF/DSQ) et, pour les relais, `Leg` et `LegRank`.

**Analyses (`AnalyticResults`, un `TypeId` par mesure)** :

| TypeId | Contenu | Utilité |
|---|---|---|
| `CRST` | temps de ski total (sans pas de tir ni pénalités) | **modèle ski** |
| `CRS1..n` | temps de ski par tour | profil de course, débriefs |
| `RNGT`, `RNG1..n` | temps au pas de tir (total et par passage) | débriefs |
| `STTM`, `S1TM..n` | temps de tir (total et par passage) | rythme de tir |
| `SKIT` | temps de ski en individuel uniquement | |
| `PURS` | temps de la poursuite seule | |

### ⚠️ Correction d'une hypothèse du cahier des charges (puis résolue : voir §2 bis)

**Il n'y a pas de tir balle par balle.** On n'a que le **nombre de fautes par passage** (`"1+0"`), ce qui suffit pour modéliser *P(0 faute sur un passage)* et le nombre de fautes (loi binomiale sur 5 balles), mais pas l'ordre des balles. Une question comme « et si elle n'avait pas raté sa **dernière** balle ? » se traduira donc par « une faute de moins sur ce passage ». C'est sans conséquence sur le calcul, mais il faudra le formuler honnêtement dans « Et si ».

## 2. Les PDF officiels : les conditions de course sont bien là ✅

`Reports2?RaceId=…` (endpoint non exposé par le package, trouvé dans le code du site) renvoie 9 à 12 documents par course, hébergés sur `ibu.blob.core.windows.net/docs/`. Les plus utiles :

| Code | Document | Contenu |
|---|---|---|
| **C82** | *Competition Data Summary* (1 page) | **Météo à 4 moments** (30 min avant, au départ, 30 min après, à l'arrivée) : temps, **état de la neige** (*Hard packed variable*…), **température de la neige**, température de l'air, humidité, vent (direction et m/s). Plus le **profil de la piste** (longueur, dénivelé, montée maximale, montée totale), les décisions du jury et le nombre de DNS/DNF |
| C77 | *Competition Analysis* (environ 14 pages) | par athlète et par tour : temps, rang, temps de tir, temps au pas de tir, temps de ski, **temps de pénalité** |
| C73 | *Results* | identique à l'API, avec les décisions du jury |
| C51 / C59 | Listes de départ | |

Le format de C82 est identique en 2022-23 et en 2025-26. Le texte s'extrait proprement avec `pdfplumber`, sans OCR.

**Conséquence pour l'agent d'extraction.** De simples règles (expressions régulières) suffiront probablement pour atteindre près de 100 % de précision sur C82. Je propose donc d'**extraire d'abord avec des règles**, de ne passer **au LLM qu'en cas d'échec** de la validation (champ manquant, valeur hors bornes), et de **mesurer les deux** sur un échantillon annoté à la main. Ce sera plus honnête, et c'est un bon argument en entretien : *on n'utilise le LLM que là où il apporte quelque chose*.

## 2 bis. Le tir balle par balle existe, dans les captures du chronométrage en direct ✅

`api/SessionInfo?RaceId=` donne un jeton de lecture vers `ibu.blob.core.windows.net/sessions/<course>.initchangeset.session.js`. C'est du JSON compressé (deflate + base64) qui reconstruit tout le graphe d'objets d'une étape : Starter → `RaceData["S1"…]` → `BTHShooting` → `Shots[]`. Les temps sont en microsecondes.

| Niveau | Champs |
|---|---|
| Balle | `ShotNr`, `TargetNr`, `Hit`, `IntervalTime` (temps depuis la balle précédente ; pour la 1re balle, depuis l'arrivée sur le tapis), `DayTime` ; `WindMPS` et `WindDegrees` vides |
| Passage | `LaneNr` (couloir), `Target` (ordre des cibles), `ShootingTime`, `PenaltyTime`, `ArrivalTime`, `DepartureTime`, `MissedShots`, `SpareRounds` |

- En individuel, **99,5 %** des passages concordent exactement avec l'API. Disponible au moins depuis 2019-20.
- En relais, le Starter est l'équipe et les passages sont numérotés de 1 à 8 : relais = (passage+1)//2.
- Taux de réussite par rang de balle (sprint F, Östersund) : de 80 à 83 %, sans « dernière balle » nettement plus ratée sur cet échantillon. On le testera sur les 5 saisons.

## 3. Bonus : météo en direct au stade

`weather2?OrganizerId=HOC` donne les relevés de la station du stade (air, neige, humidité, pression, vent min/max, état de la neige), **mais seulement pour l'étape en cours**. C'est utile pour l'avant-course. Pour l'historique et les prévisions, on garde Open-Meteo.

## 4. realbiathlon.com

Son `robots.txt` interdit `/useddatacurrent/`, le dossier qui contient les données de course, et le reste passe par des endpoints PHP internes. Nous ne récupérons pas ses données. Nous reprenons ses **définitions de métriques**, qui sont publiques (temps de parcours, écart à la médiane, z-score, perte de temps théorique au tir), et nous comparons à la main quelques-unes de nos statistiques aux siennes.

## 5. Ce que ça change pour la modélisation

- **Tir** : on modélise le nombre de fautes par passage (binomiale sur 5 balles) par athlète × position (couché ou debout), avec un rapprochement vers la moyenne pour les athlètes qui ont peu de données. Variables explicatives : vent (C82), forme récente, altitude, type de course (le debout en mass start est plus difficile).
- **Ski** : on prend `CRST` rapporté à la médiane de la course (comme realbiathlon), avec comme covariables la température de la neige, l'état de la neige, le dénivelé (C82) et l'altitude.
- **Pénalités** : la durée du tour de pénalité dépend du site, et on l'estime à partir de C77 pour simuler précisément « une faute de moins ».
- **Volume** : environ 80 requêtes par saison pour les résultats et les analyses de base, plus 69 PDF C82. Avec le cache sur disque et 1 requête par seconde, une saison prend moins de 5 minutes.

## 6. Bilan de la collecte complète (2022-23 → 2026-27)

*`make collect` puis `uv run copilot collect-shots`. Contrôle qualité : `make check`.*

| Table | Lignes | Remarque |
|---|---|---|
| races | 347 | 51 étapes, Mondiaux et JO compris ; une course annulée (2022-23) |
| results | 23 926 | athlètes, équipes et relayeurs |
| bouts (API) | 61 459 | fautes par passage |
| analytics | 108 329 | temps de ski, au pas de tir et de tir (par tour pour 2025-26 et 2026-27) |
| shots (direct) | 307 722 | **balle par balle**, 282 courses sur 284 |
| conditions | 1 136 | 284 PDF C82 : 279 `ok`, 5 `empty` (JO 2026, autre mise en page) |

- **Concordance entre le tir balle par balle et l'API** : 99,5 à 99,7 % des passages identiques de 2023-24 à 2026-27 ; 97,6 % en 2022-23 (2,1 % de passages absents des captures).
- **Temps total = ski + pas de tir + pénalités** : en sprint, environ 30 s par tour de pénalité (médiane), plus environ 5 s de passage par la zone de pénalité.
- **Tir** : 85,4 % de réussite au couché et 80,0 % au debout ; 49 % de passages sans faute au couché et 35 % au debout.
- **Conditions** : de −15 à +15,8 °C au départ (Canmore, Nove Mesto et Otepää en mars, au soleil, valeurs vérifiées) ; vent maximal de 4,4 m/s.
- Les **5 PDF des JO** sont le premier vrai cas pour le repli LLM de l'agent d'extraction (D9).
