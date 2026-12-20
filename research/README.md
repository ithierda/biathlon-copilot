# Lire une course de biathlon comme une phrase

Étude de deep learning sur les données de Biathlon Copilot. Une course est une suite d'événements
(tour de ski, cinq tirs, tour de ski…). Question : un petit transformer entraîné sur ces suites
apprend-il un **profil d'athlète** plus utile que des méthodes simples ?

## En bref

| Question | Réponse |
|---|---|
| Prédit-il mieux le prochain tir ? | Non : AUC de 0,612 contre 0,611 pour des arbres de décision |
| Prédit-il mieux les durées ? | À égalité au ski, un peu mieux au tir (14,4 % d'erreur contre 14,6 %) |
| Reconnaît-il un athlète d'une saison à l'autre ? | Oui : 54 % au premier rang parmi 117, contre 44 % avec 8 mesures faites à la main |
| Fait-il mieux qu'une méthode linéaire bien réglée ? | Pas démontré : 54 % contre 52 % (LDA sur les états du transformer et les mesures) |
| Y a-t-il des familles d'athlètes ? | Rien ne le montre : un continuum l'explique aussi bien |

**Conclusion.** Pour prédire, des arbres suffisent. L'intérêt du transformer est la représentation qu'il apprend,
utilisée par la page « Qui ressemble à qui ? » du site (`/athletes/similaires`).

**Pour lire le code**, dans l'ordre : `sequences.py`, `baselines.py`, `autoencoder.py`, `transformer.py`,
`next_event.py`, `contrastive.py`, `athlete.py`, `evaluate.py`.

| Étape | Contenu | État |
|---|---|---|
| 1 | Séquences, découpage, références simples | ✅ |
| 2 | Autoencodeur | ✅ |
| 3 | Mini-transformer causal | ✅ |
| 4 | Embedding d'athlète (contrastif) | ✅ |
| 5 | Évaluation complète | ✅ |
| 6 | Page « Qui ressemble à qui ? » du site | ✅ |

```bash
make research        # environ 12 min sur un Mac M1 ; écrit research/results/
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

## Étape 1 : deux épreuves, et les scores à battre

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

## Étape 2 : l'autoencodeur

**Question.** À nombre de dimensions égal, un autoencodeur non linéaire décrit-il mieux un athlète que l'ACP ?

**Réseau.** 8 mesures → 64 neurones → code de 2 à 6 nombres → 64 neurones → 8 mesures. 1 400 à 1 900
paramètres, 5 graines par réglage. La version « débruiteur » reçoit une entrée bruitée et doit rendre l'entrée propre.

| Dimensions | Erreur ACP | Erreur autoencodeur | Erreur débruiteur | 1er rang ACP | 1er rang autoencodeur | 1er rang débruiteur |
|---|---|---|---|---|---|---|
| 2 | 0,537 | **0,467** | 0,470 | 8 % | 10 % | 10 % |
| 3 | 0,405 | **0,321** | 0,336 | 15 % | 18 % | 18 % |
| 4 | 0,276 | **0,213** | 0,236 | 23 % | 24 % | 25 % |
| 6 | 0,101 | **0,054** | 0,081 | **36 %** | 28 % | 36 % |

![Autoencodeur contre ACP](results/step2_autoencoder.png)

**Résultat.** L'autoencodeur **reconstruit mieux** (13 à 47 % d'erreur en moins), mais **ne reconnaît pas
mieux les athlètes**. Aucun écart en sa faveur n'est significatif, et à 6 dimensions la version simple fait
moins bien. Les 8 mesures brutes (44 %) restent devant.

**Pourquoi.** Reconstruire une course, c'est aussi reconstruire son hasard. Part de chaque mesure qui vient de
l'athlète plutôt que de la course (entraînement) :

| Ski | 1er tir couché / debout | Rythme couché / debout | Baisse de vitesse | Réussite couché / debout |
|---|---|---|---|---|
| 69 % | 51 / 53 % | 51 / 49 % | 24 % | 16 / 19 % |

La réussite sur une course est surtout du bruit, mais la perte de reconstruction lui donne autant de poids
qu'à la vitesse à ski. Il faut une perte qui récompense ce qui **se répète d'une course à l'autre** : c'est
l'apprentissage contrastif de l'étape 4.

**Un piège évité.** Une première mesure donnait l'autoencodeur gagnant (30 % contre 23 % à 4 dimensions). Elle
moyennait les courses après décodage. Or la moyenne de points d'une surface courbe sort de cette surface :
le profil portait plus de 4 nombres. La mesure retenue moyenne d'abord les courses, puis encode. Les autres
variantes sont dans `results/step2.json`. Le protocole a été corrigé après avoir vu ces premiers résultats.

**Contrôle.** Sans fonction d'activation, l'autoencodeur retrouve l'erreur de l'ACP (0,276 à 4 dimensions) :
la boucle d'entraînement est saine.

## Étape 3 : le mini-transformer

**Principe.** Un GPT miniature lit la course événement par événement et prédit le suivant : touché ou
manqué, et durée. Il reçoit au départ la discipline, le sexe et le niveau de tir passé de l'athlète.

**Réseau.** 2 couches, 4 têtes, vecteurs de 64 nombres, 104 066 paramètres. L'attention est écrite à la main
(`transformer.py`) et un test vérifie qu'elle donne le même résultat que celle de PyTorch. 3 graines.

**Pertes.** Entropie croisée binaire pour le tir ; Huber pour la durée (poids 0,3), moins sensible qu'une
erreur quadratique aux tirs très lents. Le poids 0,3 n'a pas été optimisé ; seul 0 a aussi été essayé.

### Résultats sur le test

| Prochain tir | Log-loss | AUC |
|---|---|---|
| Niveau de l'athlète | 0,4497 | 0,607 |
| Arbres (étape 1) | 0,4491 | 0,611 |
| Arbres, passé détaillé | 0,4495 | 0,609 |
| Transformer, tir + durées | 0,4495 | 0,610 |
| **Transformer, tir seul** | **0,4489** | **0,612** |

| Durée du prochain événement (erreur moyenne) | Tour de ski | Tir |
|---|---|---|
| Médiane du plateau | 3,20 % | 18,7 % |
| Moyenne de l'athlète depuis le départ | 1,95 % | 16,4 % |
| Arbres, passé détaillé | 1,86 % | 14,6 % |
| Transformer sans mémoire | 3,18 % | 15,4 % |
| **Transformer** | **1,86 %** | **14,4 %** |

![Scores du transformer](results/step3_scores.png)

**Lecture.**
- **Tir : match nul.** Le meilleur transformer bat le niveau de l'athlète, mais pas les arbres de façon
  significative. Comme prévu à l'étape 1, il reste très peu à apprendre.
- **Durées : la mémoire compte.** Privé du passé de la course, le modèle fait 3,18 % d'erreur au lieu de
  1,86 % sur le ski. Il égale les arbres au ski et les bat légèrement sur le rythme de tir (−0,2 point,
  intervalle à 95 % : −0,25 à −0,17), sans qu'on lui ait préparé de variables.

### Ce que le modèle regarde

![Attention](results/step3_attention.png)

Dans la couche 1, pour prédire un tour de ski, il regarde les tours précédents ; pour un premier tir, les
premiers tirs précédents. Personne ne lui a donné cette règle. Un poids d'attention montre où le modèle lit, pas
pourquoi il décide : c'est un indice, pas une explication.

### Le masque causal, démontré

Sans masque, l'AUC du tir passe de 0,61 à **1,000** : chaque position voit l'événement qu'elle doit prédire et
le recopie. Le score est parfait et le modèle inutilisable. Un test modifie la fin d'une course et vérifie que
les prédictions d'avant ne bougent pas.

### Aperçu de l'étape 4

On cache le niveau de tir, et on prend l'état moyen du réseau comme profil. Après blanchiment, il retrouve
**45 %** des athlètes au premier rang, autant que les 8 mesures faites à la main (44 %), alors qu'il n'a jamais
été entraîné pour cela. Sans blanchiment : 9 %. Ce profil compte 64 nombres contre 8.

## Étape 4 : l'embedding d'athlète

**Principe.** On apprend un vecteur de 32 nombres par course, tel que deux groupes de courses du même athlète
soient proches et ceux d'athlètes différents éloignés. C'est la perte de CLIP (InfoNCE), avec deux groupes de
courses à la place d'une image et de sa légende.

**Un lot** : 64 athlètes du même sexe, chacun avec deux groupes de 4 courses sans course commune. Pour chaque
athlète, il faut retrouver son second groupe parmi les 64 ; les 63 autres sont les exemples négatifs.

**Réglages.** Température 0,1 (0,05 et 0,2 essayées sur la validation, écarts faibles). 600 pas, 3 graines,
meilleur pas choisi sur la validation. Le niveau de tir passé est toujours caché au réseau.

**Le bon adversaire.** Cette perte utilise l'identité des athlètes, pas les méthodes des étapes 1 à 3. On la
compare donc aussi à l'analyse discriminante linéaire (LDA), qui utilise la même information.

### Résultats sur le test (190 athlètes, environ 117 candidats)

| Méthode | 1er rang | 5 premiers | MRR |
|---|---|---|---|
| 8 mesures brutes | 44 % | 72 % | 0,568 |
| États du transformer (étape 3) | 45 % | 66 % | 0,558 |
| LDA, 8 mesures | 47 % | 75 % | 0,598 |
| LDA, mesures + états | 52 % | 77 % | 0,634 |
| Contrastif, 8 mesures | 50 % | 78 % | 0,630 |
| Contrastif, séquences, sans pré-entraînement | 50 % | 81 % | 0,636 |
| Contrastif, séquences, pré-entraîné | 48 % | 80 % | 0,623 |
| **Contrastif, séquences + 8 mesures** | **54 %** | **80 %** | **0,655** |

![Reconnaissance](results/step4_recognise.png)

**Lecture.**
- **Contre les 8 mesures brutes, le gain est net** : +0,087 de MRR, intervalle à 95 % de +0,047 à +0,129.
- **Contre la meilleure LDA, il n'est pas démontré** : +0,021, intervalle de −0,009 à +0,051. L'essentiel du
  progrès vient de l'usage de l'identité et des états du transformer, pas de la perte contrastive elle-même.
- **Le pré-entraînement n'aide pas ici** : partir de zéro fait aussi bien.
- **Les séquences seules valent les 8 mesures**, mais les deux se complètent.

### Sans exemples négatifs, tout s'effondre

Si l'on rapproche les paires sans rien éloigner, le réseau place toutes les courses au même point : le cosinus
moyen entre deux courses au hasard vaut 0,9998 (0,05 avec négatifs), et le premier rang tombe à 30 %.

### Précautions
- Un premier calcul donnait le contrastif très loin devant (+0,22 de MRR). La LDA y était mal réglée
  (régularisation fixée à la main) ; une fois celle-ci estimée, l'écart disparaît presque.
- 172 des 190 athlètes étaient déjà dans les saisons d'entraînement. Sur les 18 nouveaux, le premier rang tombe à
  30 % : le modèle se généralise moins bien, mais 18 athlètes ne suffisent pas pour un chiffre fiable.

## Étape 5 : l'évaluation complète

241 athlètes de la saison 2025-26 (au moins 5 courses), jamais utilisée pour l'entraînement. Aucun réseau
n'est réentraîné ici (`evaluate.py`, environ 30 s).

### Y a-t-il des familles d'athlètes ? Rien ne le montre

K-means renvoie toujours des groupes. On compare donc les vrais athlètes à des **athlètes fictifs tirés d'un
continuum** (même moyenne, même dispersion, même bruit de course), passés dans le même réseau.

![Groupes](results/step5_clusters.png)

- **De 2 à 7 groupes, la silhouette réelle (0,15 à 0,16) reste dans la zone des athlètes fictifs.** À 8 groupes
  elle dépasse un peu (0,167 contre 0,157), mais c'est 1 dépassement sur 14 comparaisons.
- **Le test sait voir de vrais groupes** : si 4 groupes portent la moitié de la variance, la silhouette les
  détecte dans 70 à 95 % des cas. Des groupes plus discrets pourraient lui échapper. Le second critère
  (mêmes groupes sur deux moitiés) détecte mal, il ne prouve rien seul.
- **Un piège évité** : comparée à un simple nuage gaussien dans l'espace de l'embedding, la silhouette paraît
  significative dès 3 groupes. Les athlètes fictifs montrent que c'est le réseau qui crée cette forme.

Découpés malgré tout en 4 zones, pour décrire la carte (écarts-types par rapport à la moyenne du même sexe) :

| Zone | Athlètes | Trait principal | Exemples proches du centre |
|---|---|---|---|
| Skieurs rapides | 60 | ski 1,1 plus rapide | Wright, Claude Fabien, Grotian |
| Tireurs rapides | 57 | rythme de tir 1,0 à 1,2 plus rapide | Sidorowicz, Dmytrenko, Knotten |
| Plus lents partout | 51 | ski 1,3 plus lent, tir 0,7 à 0,9 plus lent | Makarov, Morton, Bouvard |
| Milieu | 73 | proche de la moyenne | Repinc, Lie, Strolia |

### Que contient l'embedding ?

![Carte](results/step5_map.png)

Carte t-SNE : les voisinages y sont lisibles, pas les distances ni la taille des amas.

- **Les voisins se ressemblent par le ski et le rythme, peu par la réussite.** L'écart entre voisins vaut 38 % de
  l'écart entre athlètes au hasard pour le ski, 42 à 49 % pour le rythme, mais 80 à 83 % pour la réussite.
  C'est logique : à l'étape 2, la réussite ne dépendait de l'athlète qu'à 16-19 %.
- **Le réseau qui n'a vu que les séquences a retrouvé les mesures.** Une simple régression les relit dans ses
  vecteurs : R² de 0,91 à 0,96 pour ski et rythme, 0,76 et 0,81 pour la réussite, 0,52 pour la baisse à ski.
- **Voisins de même nation** : 8,4 %, contre 3,5 % au hasard. L'effet est réel, sa cause n'est pas établie
  (entraînement commun ou niveau de ski proche).
- **Les voisins sont assez stables** : 81 % des 5 plus proches sont les mêmes d'une graine à l'autre.

### Qui n'est pas reconnu ?

Les profils moyens. Le tiers le plus ordinaire est retrouvé à 42 %, le tiers le plus atypique à 67 %.
Pires cas : Stefansson et Zawol, vers le 50e rang, avec les 3 graines.

### Les probabilités de tir sont-elles fiables ?

![Calibration](results/step5_calibration.png)

- **Oui en moyenne.** Quand le transformer annonce 70 %, on observe 72 % ; pour 92 %, 92 %. Écart moyen :
  0,6 point, contre 0,35 pour un modèle parfait soumis au seul hasard.
- **Non course par course.** La réussite d'une course s'écarte de la prévision de 2,9 points en moyenne
  quadratique, contre 1,2 si seul le hasard jouait. Il manque ce qui est commun à une course, sans doute le vent
  et les conditions. C'est la piste d'amélioration principale, plus qu'un réseau plus gros.

## Étape 6 : la page du site

Pour chaque athlète de 2025-26, les 5 plus proches selon la moyenne des 3 réseaux, et combien de réseaux sont
d'accord (3 sur 3 dans 72 % des cas). La page montre des rangs et des voisins, jamais de « familles », et dit
ce qu'elle ne sait pas. `evaluate.py` écrit `web/public/data/similar.json` ; le fichier est figé, la mise à
jour automatique du site ne le touche pas.

## Limites

- Seuls les athlètes ayant terminé tous leurs tirs sont gardés : les abandons manquent.
- La médiane de la course n'est connue qu'à la fin. C'est sans effet sur les profils, mais l'épreuve A
  n'est pas un vrai pronostic en direct.
- Le vent et les conditions manquent, alors qu'ils expliquent sans doute les écarts par course (étape 5).
- Les données sont petites (6 858 séquences d'entraînement) : ces résultats ne disent rien d'un modèle plus gros
  avec plus de données.
- Les saisons de test ont été regardées à chaque étape. Les réglages sont choisis sur la validation, mais deux
  protocoles ont été corrigés après un premier résultat (étapes 2 et 4).
- Reconnaître un athlète mesure la stabilité d'un profil, pas son intérêt sportif.
