# Lire une course de biathlon comme une phrase

Étude de deep learning sur les données de Biathlon Copilot. Une course est une suite d'événements
(tour de ski, cinq tirs, tour de ski…). Question : un petit transformer entraîné sans étiquettes sur ces
suites apprend-il un **profil d'athlète** plus utile que des méthodes simples ?

**État : étape 1 sur 6 terminée** (données et références). Aucun réseau n'est encore entraîné.

| Étape | Contenu | État |
|---|---|---|
| 1 | Séquences, découpage, références simples | ✅ |
| 2 | Autoencodeur | à faire |
| 3 | Mini-transformer causal | à faire |
| 4 | Embedding d'athlète (contrastif) | à faire |
| 5 | Évaluation complète | à faire |
| 6 | Fiche de révision, intégration éventuelle au site | à faire |

```bash
make research        # environ 30 s sur un Mac M1 ; écrit research/results/
```

## Données

15 057 séquences (une par athlète et par course individuelle), 525 athlètes, 231 780 tirs, de 2022-23 au
20 décembre 2026. Un sprint fait 13 événements, les autres courses 25.

Chaque événement porte trois informations :
- **son type** : ski, tir couché ou tir debout ;
- **sa durée**, en logarithme du rapport à la médiane de la course pour ce même événement ;
- **touché ou manqué**, pour un tir.

**Pourquoi un rapport à la médiane ?** 25 minutes de ski ne veulent rien dire sans la piste et la neige. Le
rapport compare l'athlète au plateau du jour. Alternative écartée : les secondes brutes, qui feraient
apprendre au modèle le stade plutôt que l'athlète.

**Temps par tour reconstruits.** L'API ne les donne que depuis 2025-26. On les calcule donc avec les heures
d'entrée et de sortie du pas de tir. Contrôle sur 18 802 tours officiels : corrélation de 0,97, écart
médian de 0,45 %. Les fautes sont identiques à l'API sur 99,98 % des 46 356 passages au tir.

**Découpage par date**, jamais au hasard : entraînement 2022-24 (6 858 séquences), validation 2024-25
(3 507), test 2025-27 (4 692). Un découpage au hasard laisserait le modèle voir le futur d'un athlète.

## Deux épreuves, et les scores à battre

### A. Prédire le prochain tir

Chaque méthode ne voit que ce qui précède le tir. Test : 71 500 tirs.

| Méthode | Log-loss | AUC |
|---|---|---|
| Moyenne couché / debout | 0,4572 | 0,549 |
| Niveau de l'athlète avant la course | 0,4497 | 0,607 |
| Régression logistique (19 variables) | 0,4492 | 0,610 |
| **Arbres, boosting** | **0,4491** | **0,611** |

![Prédire le prochain tir](results/step1_next_shot.png)

Les barres sont des intervalles à 95 %, obtenus en retirant des courses entières au hasard : deux tirs
d'une même course ne sont pas indépendants.

**Lecture.** Le niveau de l'athlète fait presque tout. Le contexte de la course (fautes précédentes,
rythme, fatigue) n'ajoute qu'un gain minuscule. Le transformer aura donc peu de marge ici.

### B. Reconnaître un athlète d'une saison à l'autre

On résume la saison 2024-25 de chaque athlète par un vecteur, puis on cherche, pour chaque profil de
2025-26, le plus proche parmi environ 117 candidats du même sexe. Un bon profil retrouve la bonne personne.

| Profil | Premier rang | Dans les 5 premiers |
|---|---|---|
| Hasard | 0,9 % | 4 % |
| Vitesse à ski seule | 3 % | 18 % |
| ACP, 2 dimensions | 8 % | 32 % |
| ACP, 4 dimensions | 23 % | 55 % |
| ACP, 6 dimensions | 36 % | 68 % |
| **Les 8 mesures** | **44 %** | **72 %** |

![Reconnaître un athlète](results/step1_recognise.png)

**Lecture.** Les profils existent et durent. Deux ou trois axes ne suffisent pas à les décrire : c'est la
place à prendre pour un embedding appris.

![Carte des profils](results/step1_map.png)

La carte montre un nuage continu, sans familles séparées.

## Limites

- Seuls les athlètes ayant terminé tous leurs tirs sont gardés : les abandons manquent.
- La médiane de la course n'est connue qu'à la fin. C'est sans effet sur les profils, mais l'épreuve A
  n'est pas un vrai pronostic en direct.
- La régression et les arbres connaissent le niveau passé de l'athlète. Pour une comparaison juste, le
  transformer devra le recevoir aussi.
- Reconnaître un athlète mesure la stabilité d'un profil, pas son intérêt sportif.
