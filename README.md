# Biathlon Copilot

**Le biathlon, raconté par des agents IA open source, mesurés et vérifiés, pour 0 €.**

👉 **https://biathlon-copilot.vercel.app**

Calendrier, résultats balle par balle, pronostics chiffrés et simulateur « Et si… ? ». Les données se mettent à jour toutes seules pendant la saison. Chaque chiffre affiché vient d'un modèle statistique évalué ; les petits modèles de langue (LLM) se contentent de **raconter** ces chiffres, et un agent vérificateur contrôle chacun d'eux.

> Projet personnel, sans lien avec l'IBU. Il sert de démonstration : concevoir, évaluer et déployer des agents IA en production, avec de petits modèles open source et un budget nul.

---

## En bref

| | |
|---|---|
| **Pronostics** | 10 000 simulations de Monte-Carlo par course, à partir de trois modèles : ski, pas de tir, tir couché et debout |
| **Qualité mesurée** | Sur les saisons de test (58 courses jamais vues pendant le réglage, au 8 décembre 2026), l'erreur baisse de **−10 %** pour la victoire, **−10 %** pour le podium et **−11 %** pour le top 10 par rapport au classement Coupe du monde (score de Brier) |
| **LLM** | Qwen3-4B (GGUF, CPU) dans GitHub Actions. Retenu face à Gemma-3-4B et Qwen2.5-3B sur un banc d'essai de 24 courses : **100 %** de textes validés par le vérificateur, **0** chiffre inventé |
| **Données** | 5 saisons, 347 courses, 23 926 résultats, **307 722 balles** tirées une par une, 284 PDF officiels extraits |
| **Coût** | 0 € : Vercel (plan gratuit) et GitHub Actions (dépôt public), sans serveur ni API payante |

---

## Ce que fait le site

- **Accueil et calendrier** : la saison dessinée comme un profil d'altitude des étapes, la prochaine course avec son déroulé (boucles et tirs), le programme de la semaine et toute la saison à l'heure de Paris.
- **Résultats** : le classement complet de chaque course, avec les **5 cibles de chaque passage** au tir (disque plein si touchée, anneau si manquée).
- **Pronostics** : probabilités de victoire, de podium et de top 10, place probable, fautes attendues. Chaque pronostic s'accompagne d'un court texte écrit par un LLM, et après la course il reste affiché à côté du résultat.
- **Athlètes** : une fiche par athlète de la saison. Vitesse à ski, temps au pas de tir et réussite au tir, chacun situé dans le plateau ; réussite balle par balle, cadence de tir, dernières courses. Tout est calculé en Python, sans LLM.
- **Qui ressemble à qui ?** : les cinq profils les plus proches de chaque athlète, d'après un mini-transformer entraîné de zéro sur les courses ([étude complète](research/README.md), comparée à des méthodes simples).
- **Débriefs** : après chaque course individuelle, un court texte par athlète (les six premiers et le meilleur Français) dit ce qui a fait le résultat : le ski, le tir, ce que les fautes ont coûté, l'écart avec le pronostic.
- **Et si… ?** : sur une course terminée, on clique sur une cible pour la changer, et le classement est recalculé avec le **vrai temps de boucle de pénalité** de chaque athlète ce jour-là.
- **Le modèle est-il bon ?** : les scores du backtest, la courbe de calibration et le comparatif des LLM sont publiés sur le site, mis à jour automatiquement.

---

## Architecture

```mermaid
flowchart LR
    subgraph GA["GitHub Actions (cron, toutes les 2 h en saison)"]
        C[Collecte<br/>API IBU + chrono en direct] --> X[Extraction<br/>PDF C82 : règles]
        X --> W[(Entrepôt Parquet<br/>commité)]
        W --> P[Moteur de pronostic<br/>3 modèles + Monte-Carlo]
        P --> N[Narrateur<br/>Qwen3-4B, llama.cpp]
        N --> V{Vérificateur<br/>chiffres + noms}
        V -- rejet ×2 --> T[Texte de secours<br/>sans LLM]
        V -- ok --> E[Export JSON statique]
        T --> E
        P --> B[Backtest<br/>vs classement CM]
        B --> E
    end
    E -- commit --> G[(GitHub)] -- déploiement --> S[Vercel<br/>site React statique, PWA]
    S --> U[Navigateur<br/>« Et si » calculé sur place]
```

Le site est **100 % statique**. Tout le calcul lourd tourne en batch dans GitHub Actions, et le résultat est commité sous forme de JSON. Un passage sans nouvelle donnée ne crée ni commit ni redéploiement.

### Les agents

| Agent | Rôle | Le LLM y fait quoi ? | Contrat | Évaluation | État |
|---|---|---|---|---|---|
| **Collecte** | API IBU, captures du chronométrage en direct (balle par balle), cache, incrémental | rien | tables Parquet | rapport qualité : 99,5 % des passages identiques à l'API officielle | ✅ |
| **Extraction** | météo et piste depuis les PDF officiels (C82) | rien pour l'instant (règles d'abord, LLM en repli prévu) | Pydantic `RaceConditions` | 279 PDF sur 284 extraits | ✅ |
| **Calendrier** | saison, étapes, horaires, podiums | rien | `calendar.json` | — | ✅ |
| **Moteur de pronostic** | notes des athlètes + simulation de Monte-Carlo | **rien : aucun chiffre ne vient d'un LLM** | Pydantic `RaceForecast` | Brier, log-loss, calibration vs classement CM | ✅ |
| **Narrateur (Pronostic)** | explique un pronostic en français | **raconte** une fiche de faits, en JSON contraint | Pydantic `Narration`, prompt versionné | banc d'essai de 24 cas, 3 modèles | ✅ |
| **Vérificateur** | rejette tout nombre absent de la fiche, tout athlète absent de la course, tout texte mal formé | rien (déterministe, exprès) | liste des problèmes relevés | tests unitaires et taux de rejet par modèle | ✅ |
| **Et si…** | recalcule une course avec des cibles changées | rien en V1 ; en V3, comprendra la question en langage naturel | Python (référence) = TypeScript, mêmes cas de test | pytest + vitest | ✅ simple |
| **Coach / débrief** | après chaque course, explique le résultat des six premiers et du meilleur Français | rédige un titre et 2-3 phrases ; l'angle est choisi par des règles (`playbooks/debrief.md`), les chiffres par Python (dont le « Et si » exact) | Pydantic `Debrief` | mêmes 24 cas pour chaque modèle, même vérificateur | ✅ |
| **Chat orchestrateur** | comprend une question et l'oriente vers le bon agent, dans le navigateur (WebLLM) | routage en JSON strict | — | exactitude du routage | V3 |

Tous les appels LLM passent par **une seule interface** (`pipeline/copilot/llm/client.py`) aux moteurs interchangeables : llama.cpp pour les GGUF, ou un gabarit sans modèle. Chaque appel est consigné dans `data/llm_logs/` : prompt et version, modèle, latence, jetons, validité du JSON, problèmes relevés.

---

## Les modèles, en clair

**Le temps d'une course se décompose** en écart au départ + temps de ski + temps au pas de tir + nombre de fautes × coût d'une faute (≈ 23 s de boucle, 60 s en individuel). Sur 5 saisons, cette décomposition explique le temps final à 10–15 s près. Le moteur prédit chaque terme séparément :

1. **Ski** : log(temps de ski) = effet de la course + effet de l'athlète. L'effet course absorbe la piste, la neige et le niveau du plateau : une mass start ne réunit que les 30 meilleurs.
2. **Pas de tir** : secondes par passage, avec la même décomposition.
3. **Tir** : réussite au couché et au debout (loi Bêta-binomiale). Les fautes se regroupent dans un même passage (une rafale, un rythme perdu), donc la réussite d'un passage varie elle-même d'un passage à l'autre ; ce regroupement est mesuré sur les données.

Les performances récentes comptent davantage (demi-vie de 180 jours pour le ski, 2 ans pour le tir), et un athlète avec peu de courses est ramené vers le niveau d'un débutant. Chaque course est ensuite **simulée 10 000 fois**.

**Évaluation sans tricher** : chaque course du backtest est prédite avec les seules courses terminées *avant* son départ. Les réglages ont été choisis sur 2024-25, et le test porte sur 2025-26 et 2026-27.

| Score de Brier (plus bas = mieux) | Modèle | Classement CM 12 mois | Gain |
|---|---|---|---|
| Victoire | 0,0114 | 0,0127 | −10 % |
| Podium | 0,0292 | 0,0324 | −10 % |
| Top 10 | 0,0713 | 0,0805 | −11 % |

Chiffres au 8 décembre 2026 (58 courses). Ils bougent à chaque course : la page Pronostics du site affiche les valeurs du jour.

Le classement CM est converti en probabilités d'après toutes les autres saisons de l'historique, pour que l'adversaire soit aussi bien réglé que possible (D20). Le modèle le bat dans **chaque discipline**, et surtout en poursuite (−19 % pour la victoire), parce que le classement CM ignore les écarts au départ. En sprint et en individuel, l'avance est mince (−3 à −7 %).

**Relais** : chaque relais est simulé relayeur par relayeur à partir des mêmes notes individuelles, avec les règles de tir du relais (trois pioches, puis l'anneau de pénalité). Sur les 23 relais de test, l'erreur baisse de −33 % pour la victoire, −23 % pour le podium et −26 % pour le top 6 par rapport aux résultats récents de chaque nation. C'est peu de courses, et sur la saison de réglage le modèle était un peu derrière pour la victoire : l'écart est encourageant, pas encore établi (D21).

Le pronostic d'un relais est publié comme les autres, dix jours avant. Tant que la liste de départ n'est pas sortie (la veille), chaque nation reçoit les relayeurs de son dernier relais du même format, et la page l'annonce comme « compositions provisoires ». Sur les relais de test, cette composition provisoire coûte 12 à 22 % d'erreur en plus par rapport à la composition officielle (D22).

**Limites assumées** : les relais n'ont pas encore de texte rédigé ni de « Et si », et le modèle ignore chutes, abandons, fartage et tactique du dernier tour.

---

## Pourquoi c'est construit comme ça

Quelques choix structurants ; le détail, avec les options écartées, est dans [`docs/decisions.md`](docs/decisions.md).

- **Le LLM ne calcule jamais un chiffre** (D13, D14). Un petit modèle se trompe en arithmétique. On lui donne donc des faits déjà calculés, et un vérificateur **déterministe** (pas un second LLM) contrôle sa sortie. S'il échoue deux fois, un texte de secours sans LLM s'affiche, et le site l'indique.
- **Le modèle de langue est choisi par une évaluation**, pas par réputation (D5, D14) : 24 pronostics figés passent par chaque candidat dans GitHub Actions.
- **Des règles avant le LLM pour l'extraction des PDF** (D9) : sur un document structuré, les règles sont plus justes, plus rapides et gratuites.
- **Des données balle par balle** retrouvées dans les captures du chronométrage en direct (D10), là où l'API publique ne donne que les fautes par passage.
- **0 € et sans serveur** (D1, D2, D12) : collecte incrémentale, entrepôt Parquet commité, site statique, et pas de commit vide.

---

## Lancer le projet

Prérequis : [uv](https://docs.astral.sh/uv/) et Node ≥ 18.

```bash
make install          # dépendances Python
make collect          # API IBU + PDF -> data/warehouse (avec cache, à rythme poli)
make collect-shots    # balle par balle depuis le chronométrage en direct
make predict          # pronostics des 10 prochains jours
make eval             # backtest du modèle contre le classement CM
make export           # entrepôt -> web/public/data/*.json
make test lint        # pytest + ruff
make web              # site sur http://127.0.0.1:5173
```

Les textes du narrateur demandent un modèle local (environ 2,5 Go) :

```bash
uv sync --extra llm
uv run copilot narrate --engine qwen3-4b       # ou --engine template, sans modèle
uv run copilot eval-narrator --engine qwen3-4b # banc d'essai sur les 24 cas
```

## Organisation du dépôt

```
pipeline/copilot/
  collect/     agents Collecte et Extraction (API IBU, chrono en direct, PDF)
  predict/     moteur de pronostic : données, notes des athlètes, Monte-Carlo, backtest
  agents/      narrateur, vérificateur, éval du narrateur
  llm/         interface LLM unique (llama.cpp, gabarit) et journal des appels
  prompts/     prompts versionnés
  export/      JSON statique du site
  whatif.py    « Et si » (référence Python)
web/           site Vite + React + TypeScript (PWA)
data/          entrepôt Parquet, évals, journaux LLM
research/      étude de deep learning : autoencodeur, transformer, embedding d'athlète
docs/          décisions (D1–D29) et exploration des données
.github/       collecte + pronostics + narration (cron), CI, éval des LLM
```

## Feuille de route

- **V1 ✅** collecte, calendrier, tir balle par balle, modèles et simulation, pronostics expliqués par un LLM vérifié, « Et si » simple, rafraîchissement automatique, évaluations publiées.
- **V2** (en cours) refonte visuelle « Relevé » ✅, fiches d'athlètes ✅, débriefs d'athlètes ✅, résultats des relais ✅, pronostic des relais, météo dans le modèle, extraction des PDF avec repli LLM mesuré.
- **V3** chat dans le navigateur (WebLLM) avec un routeur évalué, « Et si » en langage naturel, page « Sous le capot ».

## Sources

Résultats, chronométrage et PDF officiels : **IBU** ([biathlonresults.com](https://biathlonresults.com)). [realbiathlon.com](https://www.realbiathlon.com) a servi de référence pour les indicateurs, pas de source de données (D7).
