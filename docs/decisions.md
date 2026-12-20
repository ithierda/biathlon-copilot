# Journal des décisions

Chaque choix structurant : le contexte, les options envisagées, la décision et sa raison. Le plus récent est en haut.

---

## D29 · Une page « Qui ressemble à qui ? », sans familles d'athlètes (2026-12-20)

**Contexte.** L'embedding d'athlète (D28) retrouve 54 % des athlètes d'une saison à l'autre, et ses voisins
sont assez stables (81 % communs d'un entraînement à l'autre).

**Options.** (a) Rien sur le site ; (b) des familles nommées (« sprinteurs », « tireurs »…) ; (c) les plus proches
voisins de chaque athlète.

**Décision (prise avec l'auteur).** (c). Le test contre des athlètes fictifs ne montre pas de familles : les
afficher inventerait une structure. La page indique combien des 3 réseaux sont d'accord.

**Cadre.** `similar.json` est figé sur 2025-26 et produit à la main (`research/race_lm/evaluate.py`). Le site et le
cron ne dépendent toujours pas de PyTorch.

## D28 · Un mini-transformer sur les séquences de course, dans `research/` (2026-12-20)

**Contexte.** Le projet n'avait aucun réseau de neurones entraîné par l'auteur. But : des profils
d'athlètes appris sans étiquettes, et un projet technique défendable de bout en bout.

**Options.** (a) Autoencodeur et clustering de moyennes par athlète ; (b) petit transformer causal
entraîné de zéro sur les séquences tours + tirs, puis embedding d'athlète ; (c) distillation d'un
petit LLM rédacteur.

**Décision (prise avec l'auteur).** (b), par étapes courtes, évalué contre des méthodes simples. (c) reste
une suite possible. Le k-means seul est écarté : sur les profils moyens, la silhouette (0,13 à 0,25)
ne se distingue pas de celle d'un nuage gaussien de même covariance.

**Cadre.** Code dans `research/`, dépendances dans un groupe optionnel : ni le site ni la collecte n'en
dépendent. Données gelées au 20 décembre 2026. Détail et résultats : `research/README.md`.

---

## D27 · Le jeu : paris en pièces virtuelles, ligues entre amis (2026-12-11)

**Contexte.** Rendre le site plus ludique et partageable : chaque joueur reçoit des pièces
chaque semaine et les mise sur les courses, seul ou contre ses amis. Le site n'avait jusqu'ici
aucun serveur.

**Cadre légal.** Pièces virtuelles seulement : elles ne s'achètent pas, ne se revendent pas,
ne s'échangent contre aucun lot. Sans mise d'argent ni gain de valeur, ce n'est pas un jeu
d'argent au sens de l'ANJ. Les règles affichées le disent.

**Décisions (prises avec l'auteur).**
- **Serveur** : Supabase, offre gratuite (Postgres, comptes, règles d'accès par ligne).
  Le site reste statique ; il parle à Supabase avec la clé publique, et toutes les écritures
  sensibles passent par des fonctions SQL qui vérifient solde, horaire et règles.
- **Connexion** : lien envoyé par e-mail, sans mot de passe. Un pseudo est affiché, jamais
  l'e-mail.
- **Pièces** : 100 par semaine (le lundi, heure de Paris), cumulables, versées à la première
  action de la semaine. Toute opération est une ligne d'un registre : le solde en est la somme.
  Les classements se font au bénéfice (solde moins pièces reçues), pour ne pas favoriser
  l'ancienneté.
- **Paris suggérés, cotes du modèle** : le bot crée pour chaque course à venir des paris tirés
  des simulations (victoire, podium, top 10, sans-faute, duels, podium d'une nation, écart à
  l'arrivée…). Cote = (1 − marge) / probabilité, marge 8 %, bornée entre 1,05 et 50 ; pas de
  pari sous 1 % ni au-dessus de 97 %. La cote est figée au moment de la mise. Fermeture au
  départ de la course.
- **Défis entre amis** (modèles à trous) : dans une ligue, un joueur compose un pari à partir
  des mêmes types de faits que les paris suggérés, mise, et les autres se placent pour ou
  contre. Pas de cote : le pot est partagé entre les gagnants au prorata des mises ; si un
  camp est vide, tout le monde est remboursé.
- **Règlement** : automatique, par le bot après les résultats officiels, à partir de l'entrepôt
  (pas de saisie à la main, pas de litige). Athlète non partant : pari annulé et remboursé.
- **Interface** : un espace « Jeu » au style plus ludique (solde, cartes de paris, ligues,
  classements), relié aux pages techniques : chaque pari renvoie au pronostic, à la fiche
  athlète et, après la course, à la course rejouée.

**Pourquoi.** Les cotes du modèle mettent le travail de prédiction au cœur du jeu (« battre
le modèle »). Les faits tranchés par les données évitent toute modération. Supabase gratuit
garde le coût à 0 €.

**Ce que l'auteur doit faire.** Créer le projet Supabase, renseigner l'adresse du site pour
les liens de connexion, donner l'adresse du projet et la clé publique (pas secrète), et ranger
la clé de service dans les secrets GitHub (`SUPABASE_SERVICE_KEY`) : elle ne passe jamais
par le dépôt.

**Limites assumées.** Offre gratuite : le projet Supabase se met en pause après une semaine
sans activité. Pas de pari en direct. Relais non couverts au départ.

---

## D26 · La course rejouée : chances de victoire à chaque passage (2026-12-09)

**Contexte.** Le pronostic s'arrête au départ. L'idée : suivre les chances de chacun pendant
la course. Un vrai direct demanderait un serveur qui lit le chronométrage à la seconde, ce que
GitHub Actions ne permet pas (gratuit, mais par lots). On rejoue donc la course une fois finie,
à partir des pointages et des tirs collectés (`live_bouts`), en ne montrant à chaque instant
que ce qui était connu à cet instant.

**Options.** (a) refaire tourner le modèle d'avant-course sans rien savoir de la course ;
(b) simulation conditionnelle : le temps déjà couru et les fautes déjà faites sont fixés, la
suite est tirée au sort par le même modèle ; (c) un modèle appris directement sur
« situation à mi-course → vainqueur ».

**Décision.** (b), dans `pipeline/copilot/predict/live.py`, commande `copilot replay`.
- À chaque passage au tir (arrivée, sortie) et à l'arrivée, on relance 2000 simulations de la
  fin de course. Les tours de pénalité sont comptés une seule fois ; à l'individuel, les
  minutes de pénalité s'ajoutent au temps.
- Les conditions du jour sont lues sur les temps déjà faits : le rapport médian entre temps
  observé et temps attendu, sur les athlètes déjà chronométrés, ralentit ou accélère la suite
  de la course de tout le monde, y compris ceux pas encore partis (départs échelonnés).
- Deux réglages essayés sur 2024-25 seulement, puis abandonnés : une « forme du jour »
  personnelle tirée des premières boucles (0 ; 0,3 ; 0,6 ; 0,85 : 0 est le meilleur) et un
  bruit supplémentaire par boucle restante (0 ; 0,03 ; 0,06 ; 0,1 : 0 est le meilleur).
- Site : section « La course rejouée » sur la page de chaque course individuelle (courbes,
  lecture, curseur, classement des chances à l'instant choisi) et bloc « Et pendant la
  course ? » sur la page Pronostics. Le bot ne rejoue que les courses pas encore rejouées.

**Pourquoi.** (b) réutilise le modèle déjà évalué, et chaque chiffre s'explique (« 2 fautes
couché = 2 tours de 23 s »). (c) demanderait bien plus de courses que les quelques centaines
disponibles.

**Résultat sur les saisons de test** (58 courses, 2025-26 et 2026-27 ; score de Brier de la
victoire, comparé au pronostic d'avant-course gardé tel quel) : −13 % en moyenne, −21 % à 60 %
des passages, −64 % à 80 %. Calibration correcte sous 65 % ; au-dessus, trop sûr de lui
(annoncé 74 %, observé 61 % ; annoncé 98 %, observé 86 %).

**Limites assumées.** Pas de direct. En tout début de course (10 à 20 % des passages), les
premiers temps brouillent un peu le pronostic (+0 à +1 %). Le défaut de calibration du haut
de l'échelle est affiché, pas corrigé à la main. Relais non couverts. Seules les courses de la
saison en cours sont rejouées sur le site.

---

## D25 · Scène 3D d'un stade, où l'on se promène (2026-12-08)

**Contexte.** Le survol de D24 a été jugé trop simple. Référence visée : un réel « Choose your
seat » (Grand Prix d'Abou Dabi) où la caméra descend du circuit entier jusqu'à un siège. Ce
réel est très probablement fait de vidéo pré-rendue ou générée : on ne s'y déplace pas.

**Options.** (a) scène temps réel dans le navigateur ; (b) séquences pré-rendues enchaînées ;
(c) un mélange : scène temps réel, plus une introduction pré-rendue.

**Décision.** (c), en commençant par la scène temps réel.
- **Technique** : Three.js avec React Three Fiber, chargé seulement quand la page s'ouvre.
- **Premier site** : Le Grand-Bornand (stade Sylvie-Becaert), prochaine étape.
- **Ambiance** : jour et nuit, avec une bascule.
- **Modèles** : procéduraux. Relief réel figé une fois dans le dépôt (tuiles d'altitude
  publiques, lues par `scripts/venue_scene.py`), pistes, forêts et bâtiments tirés
  d'OpenStreetMap ; tribunes, 30 couloirs, cibles, anneau de pénalité et projecteurs générés
  par le code. La page n'appelle aucun service tiers.

**Pourquoi.** C'est la seule option où l'on se promène, et elle reste gratuite et statique.
Les séquences pré-rendues demandent un travail de modélisation par site ; la génération par IA
est payante et invente la géométrie (pas 30 couloirs).

**Limites assumées.** Rendu « jeu vidéo propre », pas photoréaliste. Au Grand-Bornand les
tribunes sont provisoires et absentes d'OpenStreetMap : leur disposition, comme celle de
l'anneau de pénalité, est plausible et réglementaire, pas relevée au mètre près.
L'introduction pré-rendue reste à faire.

**Premier jalon (2026-12-08).** Page `/stade`, hors menu comme `/carte`. Environ un million de
triangles, une soixantaine d'appels de dessin. Mesuré dans l'aperçu sur un Apple M1 :
60 images/s en résolution simple, de jour comme de nuit ; non confirmé en résolution Retina
(l'aperçu plafonnait alors à 30). Si la cadence tombe sous 48 images/s, la page repasse seule
en résolution simple. Captures dans `docs/captures/stade/`. Les bâtiments réels situés sous
l'emprise du stade sont retirés, et les routes s'y arrêtent.

**Parcours complet (2026-12-08).** Le réel de référence combine une maquette 3D codée et des
vues générées par IA (Higgsfield, payant) : on garde donc le temps réel pour se promener, et
les vues générées restent une option à budget. La boucle de 3,3 km et le plan du stade viennent
de l'invitation aux équipes de l'édition 2021 (plan de l'organisateur). Le tracé est relevé à
la main dans `scripts/courses/le-grand-bornand.json` et recalé à l'œil sur OpenStreetMap :
quelques mètres d'erreur, et une boucle de 3,1 km dans la scène contre 3,355 km officiels.
L'ordre de passage est déduit du plan et du profil, pas confirmé. Mode « Suivre la piste » :
la caméra parcourt la boucle à hauteur de skieur, avec pause pour regarder autour de soi.

**Image (2026-12-08).** Passe de finition sur chaque image (halos autour des lumières, couleurs
plus saturées, vignette). « Nuit » devient un crépuscule : ciel bleu profond et orangé, piste
éclairée par des lampadaires (les flaques de lumière sont peintes, pas calculées), fenêtres du
village allumées, neige qui tombe. Seuls les quatre mâts derrière les tribunes portent une
vraie lumière. 60 images/s de jour dans l'aperçu ; la cadence de nuit n'a pas pu être mesurée
de façon fiable.

**Biathlètes (8 décembre 2026).** Les figurines en blocs sont remplacées par des biathlètes articulés
(`web/src/stadium/athletes.ts`) : membres arrondis, skis, bâtons, carabine, posés par quelques articulations
(genou et coude calculés à partir du pied et de la main). Trois poses : pas de patineur animé sur la boucle
et l'anneau de pénalité, tir debout et tir couché sur le pas de tir. Les 40 athlètes passent par deux
maillages instanciés (2 appels de dessin). Athlètes anonymes, combinaisons aux couleurs inventées : aucun
visage ni tenue réelle (droit à l'image). Limites : silhouettes stylisées, pas de transition entre ski et
tir, les tireurs ne bougent pas. Captures 10 et 11 dans `docs/captures/stade/`.

**Données IGN (8 décembre 2026).** Le LiDAR HD de l'IGN couvre tout Le Grand-Bornand (Licence Ouverte 2.0,
gratuit, mention « IGN » à afficher). `scripts/venue_scene.py` y prend, une fois pour toutes : le relief du
sol (maille de 2 m sous la boucle et le stade, 1090 × 610 m ; maille de 10 m sur les 3,2 km autour, moyenne
du 2 m), la hauteur de végétation à 1 m, dont on tire un point par cime d'arbre (4 300 arbres réels près de
la boucle, puis le plus haut par case de 12 m plus loin, 39 700 en tout) et la part de forêt, et la hauteur
réelle de chaque bâtiment (les contours restent ceux d'OpenStreetMap). Les montagnes lointaines gardent les
tuiles publiques. Le fichier binaire passe de 0,3 à 0,9 Mo ; la page n'appelle toujours aucun service.
Limites : tous les arbres sont dessinés en sapins ; le tracé de la boucle, relevé à la main, n'a pas été
recalé sur ce relief plus fin ; un arbre qui surplombe un petit toit fausse sa hauteur (plafonnée). Captures
12 et 13. Cadence : 60 images/s lues dans l'aperçu en vue d'ensemble, à confirmer sur la piste.

**Tracé recalé et netteté (8 décembre 2026).** En suivant la piste on traversait des maisons et des sapins :
le relevé à la main passait au milieu du hameau à l'est du stade. `scripts/venue_scene.py` recale maintenant
le tracé : l'aller et le retour le long du hameau reprennent la forme des deux pistes de ski de fond
cartographiées dans OpenStreetMap (une au nord-est, une au sud-ouest des maisons ; les tronçons sont désignés
dans `scripts/courses/le-grand-bornand.json`, clé `snap`), puis chaque point est écarté des bâtiments jusqu'à
7,5 m de dégagement. Contrôle sur la photo aérienne de l'IGN. Les arbres sont retirés à moins de 8 m de
l'axe (piste de 7 m), y compris le long de la branche d'arrivée. Le tour fait 3,08 km dans la scène (3,355 km
officiels). Rendu : pleine résolution de l'écran (jusqu'à 2 pixels par point) au lieu de 1,5, avec un repli
par paliers (2, 1,5, 1,25, 1) si la cadence passe sous 48 images/s ; ombres deux fois plus fines.
Limite : ailleurs que le long du hameau, le tracé reste celui relevé à la main. Capture 14.

**Sapins, chalets et neige détaillés (8 décembre 2026).** Annoncé comme « vrais modèles 3D libres de droits » ;
fait autrement, et pourquoi : la scène compte 39 700 arbres et 1 787 bâtiments aux emprises toutes
différentes, ce qu'un modèle téléchargé (lourd, de forme fixe) ne permet pas de tenir à 60 images/s. Les
modèles et les textures sont donc construits par le code (`web/src/stadium/textures.ts`, `landscape.ts`),
sans rien télécharger ni ajouter au poids du site. Sapins : couronnes de branches tombantes à bord découpé,
aiguilles et neige posée, 8 étages près de la boucle, 4 au loin. Chalets : rez-de-chaussée crépi, bardage
bois vertical, balcons, cheminée, toit à débord sous une couche de neige épaisse, encadrements et volets ;
ils portent maintenant une ombre. Neige : grain fin en relief sur tout le terrain. Limites : pas de
feuillus, intérieurs absents, détails de menuiserie seulement à moins de 1,1 km du stade. Option non
retenue pour l'instant : textures photographiques libres (Poly Haven), qui demandent un téléchargement.
Captures 15 et 16.

**Lumière (8 décembre 2026).** La carte d'ombres ne reste plus fixée sur le stade : elle suit ce que regarde
le visiteur (220 m de côté à hauteur d'homme, soit 5 cm par point d'ombre, jusqu'à 1,8 km vu du ciel) et se
déplace par points entiers pour que les bords d'ombre ne tremblent pas. Tous les sapins proches de la boucle
portent une ombre. Ombres de contact : assombrissement bleuté du sol au pied de chaque arbre et de chaque
mur, calculé une fois au chargement sur le relief fin (pas de passe d'occlusion à l'écran, trop coûteuse en
pleine résolution). Neige : cristaux qui scintillent au soleil près du visiteur. Piste : texture de damage
refaite, stries dans le sens de la piste (elles étaient en travers), traces de skating, deux rails de
classique. Limites : les sapins lointains ne portent pas d'ombre ; les ombres de contact n'existent que sur
la zone du relief fin. Captures 17 et 18.

**À pied (9 décembre 2026).** Nouveau point de vue « Se promener » : on est posé à 1,70 m au-dessus de la
neige, là où « Suivre la piste » s'est arrêté (sinon derrière les tireurs). Z Q S D ou les flèches pour marcher
(touches lues par leur place sur le clavier, donc W A S D ailleurs qu'en France), Maj pour courir, glisser pour
regarder (le monde suit la main, comme dans une visite en photos de rue), boutons « Avancer » et « Reculer »
pour les écrans tactiles. On ne traverse ni les chalets, ni les sapins (leurs branches à hauteur de tête),
ni les tribunes, cabines et murs du stade (`web/src/stadium/walk.ts`, testé). Limites : on peut monter sur
les objets bas du pas de tir ; pas de saut ni d'escalier dans les tribunes ; la promenade s'arrête au bord
du relief détaillé (3,2 km de côté). Capture 19.

**Accès (9 décembre 2026).** Choix de l'utilisateur : pas d'entrée dans le menu principal. On arrive au stade
depuis l'accueil (« Le stade en 3D » à côté du programme de la semaine, quand l'étape a une scène) et depuis la
carte (bouton « Visiter le stade en 3D » et lien sur l'étape) ; la carte est elle-même reliée depuis l'accueil
(« La carte », à côté de « Tout le calendrier »). Les étapes qui ont une scène sont listées dans
`web/src/lib/venues.ts` (`stadium3d`), aujourd'hui Le Grand-Bornand seul.

**Tous les stades de la saison (13 décembre 2026).** Les onze étapes ont leur scène (`/stade/<stade>`). Pour chaque
stade, un relevé dans `scripts/venues/<stade>.json` : plan officiel du parcours (dossiers des organisateurs,
souvent en vecteur, recalé sur les pistes OpenStreetMap), ligne de tir et cibles relevées sur vues aériennes,
sources de relief testées. Le générateur lit n'importe quel service national gratuit et sans compte : Tyrol
(Hochfilzen), Bavière (Ruhpolding, relief seul), Bolzano (Antholz, 2,5 m), ČÚZK (Nové Město), Estonie (Otepää),
Norvège (Holmenkollen), Slovénie (Pokljuka, nuages de points du relevé 2023-2025), Finlande (Kontiolahti, miroir
Funet, arbres du relevé laser de 2012). Sans relief fin ouvert (Thuringe hors service au moment du relevé,
Suède sur compte), relief public d'une dizaine de mètres et forêts d'OpenStreetMap peuplées d'arbres au hasard.
Limites : le stade lui-même reste le modèle réglementaire (tribunes, anneau à gauche du couloir 1) posé sur le
vrai pas de tir ; le côté du couloir 1 n'est documenté pour aucun stade ; à Antholz il n'y a pas de sprint en
2027, la boucle est celle de 3 km ; pas de tremplin à Holmenkollen. Captures 20 à 23.

## D24 · Carte de la saison et survol en relief des sites (proposition, 2026-12-08)

**Statut.** Prototype sur `/carte`, pas encore dans le menu : à valider avant d'aller plus loin.

**Idée.** Une carte où l'on se promène d'étape en étape, puis un survol en relief de chaque
site (la caméra tourne autour du stade), avec les pistes de ski de fond et le pas de tir.

**Choix proposés.**
- **MapLibre GL** (libre) pour la carte et le relief 3D, chargé seulement quand la page s'ouvre.
- **Fond de carte** : OpenFreeMap (gratuit, sans clé). **Relief** : tuiles d'altitude publiques
  (Mapzen sur AWS). Deux services tiers appelés par le navigateur : c'est la première page du
  site qui n'est pas 100 % statique. Si l'un tombe, seule cette page est touchée.
- **Stades, pistes et pas de tir** : OpenStreetMap (ODbL, crédité sur la page).
  `scripts/venue_trails.py` les extrait une fois, dans `web/public/geo/trails.json` (410 ko).

**Limite assumée.** Ce sont les pistes du site, pas le tracé officiel de chaque course : les
boucles de compétition (2 km, 2,5 km, 3,3 km…) ne sont publiées qu'en PDF d'homologation.
Un vrai « tour de piste » animé demande de tracer ces boucles à la main, site par site.

**Options écartées.** Leaflet (pas de relief 3D) ; un globe ou une scène Three.js modélisée à
la main comme les circuits de F1 (très beau, mais un modèle 3D par site à fabriquer).

## D23 · Fiches d'athlètes : le tir en relais, à part (2026-12-08)

**Constat.** Les fiches (D17) ne comptaient que les courses individuelles. Or un relais se tire
autrement : trois pioches par tir, puis l'anneau. Mélanger les deux fausserait les deux.

**Décision.** Un bloc « En relais » séparé sur la fiche (`export/athletes.py::relay_blocks`),
sans LLM, sur les deux dernières années comme les habitudes de tir :
- par position : réussite en relais, à côté du niveau estimé en individuel, tirs sans pioche,
  pioches par tir, anneaux ;
- les six derniers relais courus : numéro du relais, rang de l'équipe, tir en « anneaux + pioches ».
- La réussite est exacte sans le détail balle par balle : un tir de relais, c'est 5 balles plus
  les pioches utilisées, et il reste autant de cibles debout que d'anneaux, donc
  réussite = (5 − anneaux) / (5 + pioches).

**Pas fait.** Rang parmi le plateau pour le tir en relais ; vitesse à ski en relais.

## D22 · Relais : pronostic publié avec une composition provisoire (2026-12-08)

**Constat.** Les compositions d'un relais ne sortent que la veille. Attendre, c'est n'avoir rien
à montrer pendant neuf des dix jours où les autres courses ont déjà leur pronostic.

**Options.** (a) Rien avant la liste officielle. (b) Une composition probable, signalée comme
provisoire. Choix : (b), comme pour le sprint et l'individuel (D13).

**Décision.**
- Sans liste de départ, chaque nation reçoit les relayeurs de son **dernier relais du même
  format** (même discipline, même catégorie), dans le même ordre (`relay.lineups`). Dès que la
  liste officielle est collectée, le pronostic est recalculé avec elle, puis figé au départ.
- Contrat `RelayForecast` : par équipe, chances de victoire, de podium et de top 6, rang
  probable, pioches attendues, chance de tourner sur l'anneau, place médiane à chaque passage ;
  par relayeur, réussite au tir et rang attendu à ski sur son relais.
- Page du pronostic : les équipes classées par chance de victoire, chacune se déplie en ses
  relayeurs. Le bandeau dit « compositions provisoires » et explique la règle.
- Pas de texte rédigé par le LLM pour l'instant : le rédacteur ignore les fichiers de relais.

**Ce que coûte le provisoire** (mesure ponctuelle, 23 relais de test, 476 équipes, mêmes équipes
des deux côtés). En moyenne 62 % des relayeurs de la composition provisoire sont bien alignés.
Score de Brier, composition officielle puis provisoire : victoire 0,0282 → 0,0315 (+12 %),
podium 0,0574 → 0,0664 (+16 %), top 6 0,0960 → 0,1169 (+22 %).

**Pas fait.** Texte et « Et si » pour les relais ; une composition provisoire plus fine (les
meilleurs disponibles plutôt que les derniers alignés). Relais dans les fiches d'athlètes : fait en D23.

## D21 · Relais : un modèle évalué avant d'être publié (2026-12-08)

**Constat.** Un relais n'est pas quatre courses individuelles bout à bout : trois pioches par tir
avant l'anneau de pénalité, un tir plus rapide et moins précis, des paquets au premier relais.

**Décision.** `predict/relay.py` simule chaque relayeur à partir de ses notes individuelles (D13)
et n'apprend des relais passés que ce qui leur est propre : le tir balle par balle avec pioches,
un décalage de la réussite au tir et sa dispersion (réglés pour retrouver les pioches et les
anneaux observés), un temps de ski typique par format et par relais, le resserrement des écarts.
Il faut au moins 12 relais passés pour apprendre ces règles ; en dessous, pas de pronostic.

**Évaluation.** Même protocole que D13 et D20, avec les compositions réellement alignées. La
référence naïve : le rang de chaque nation d'après ses relais des 365 derniers jours. Sur le test
(23 relais, 501 équipes), score de Brier : −33 % pour la victoire, −23 % pour le podium, −26 %
pour le top 6. Sur la saison de réglage (20 relais) : +8 % pour la victoire (le modèle est
derrière), −14 % et −14 % pour le podium et le top 6. Avec une vingtaine de courses par jeu,
l'écart est encourageant, pas établi ; le site le dit.

**Pas fait.** Publier un pronostic de relais : les compositions ne sont connues que la veille,
il faut décider quoi afficher avant (composition probable ou rien). Tactique, aspiration dans un
relais et équipes doublées ne sont pas modélisées.

## D20 · Backtest : la référence naïve apprend sur toutes les autres saisons (2026-12-08)

**Constat.** La référence (classement Coupe du monde converti en probabilités) n'apprenait que sur
les *autres saisons notées*. Pour le test, 2025-26 n'avait donc que les quelques courses de
2026-27 pour apprendre, et la saison de réglage, seule, apprenait sur elle-même. Une référence
mal réglée rend le modèle meilleur qu'il n'est.

**Décision.** La référence apprend sur toutes les saisons de l'historique qui ne sont pas notées
(`reference_rows` dans `backtest.py`) : rang réel et rang Coupe du monde suffisent, sans relancer
le modèle. Aucune fuite : la saison notée reste exclue de son propre apprentissage.

**Effet** (test, 58 courses, score de Brier). Le modèle ne change pas, la référence s'améliore :
le gain passe de −18 % à −10 % pour la victoire, de −12 % à −10 % pour le podium et de −19 % à
−11 % pour le top 10. Le modèle reste devant dans chaque discipline, nettement en poursuite
(−19 à −24 %), de peu en sprint et en individuel (−3 à −7 %). Les chiffres de D13 et ceux
publiés avant cette date sont donc trop flatteurs.

## D19 · Relais : une page de résultats lue passage par passage, sans LLM (2026-12-08)

**Constat.** L'entrepôt avait déjà tout par relayeur (temps cumulé au passage, tirs, temps de ski),
mais la page d'un relais n'affichait qu'un tableau d'équipes.

**Décision.** On commence par les résultats, le pronostic des relais viendra ensuite (compositions
connues la veille seulement, format à part pour le relais mixte simple).
- `export/relay.py` : pure arithmétique. Temps d'un relais = différence de deux temps cumulés ;
  place de l'équipe au passage = rang du temps cumulé ; rang du relais et rang à ski calculés
  parmi les relayeurs du même relais. Le lien équipe-relayeurs se fait par le dossard, pas par
  l'identifiant (un athlète peut courir pour une autre nation que celle de son identifiant).
- Page : un graphique du rang de chaque équipe à chaque passage (podium et France en trait plein,
  les autres en courbes de niveau), puis un tableau où chaque équipe se déplie en ses relayeurs.
- Le tir d'un relais reste en notation biathlon « tours + pioches » : on sait combien de pioches
  ont servi, pas quelles balles ont manqué, donc pas de cibles dessinées.
- Une équipe doublée est arrêtée : sa ligne s'interrompt au dernier passage chronométré.

**Pas fait.** Pronostic, « Et si » et débrief des relais ; relais dans les fiches d'athlètes.

## D18 · Débriefs : l'agent coach raconte, des règles choisissent l'angle (2026-12-07)
- **Périmètre** : après chaque course individuelle terminée, un texte pour les six premiers et pour le meilleur Français s'il n'en fait pas partie (7 textes au plus). Le site est écrit pour des fans français : ce choix est assumé et affiché.
- **Faits calculés en Python** (`agents/debrief.py`) : rang et écart, rang du temps de ski et du temps au pas de tir, fautes par tir, moyenne du plateau, place au départ en poursuite, pronostic d'avant-course quand il existe. Deux faits viennent du « Et si » exact (D15) : ce que les fautes ont coûté en secondes, et le classement sans faute.
- **L'angle n'est pas choisi par le LLM** : des règles ordonnées (`pick_angle`) retiennent une lecture parmi six (tir coûteux, tir gagnant, remontée, ski porteur, ski en retrait, équilibre). Le texte de chaque lecture est dans `playbooks/debrief.md` et se modifie sans toucher au code. Le modèle reformule, il ne juge pas.
- **Même garde-fou que le narrateur** (D14) : JSON contraint `{title, text}`, vérificateur déterministe (aucun nombre hors des faits, aucun athlète non nommé dans les faits, l'athlète est nommé, pas de chiffre dans le titre, pas de consigne recopiée), un second essai, puis texte de secours sans LLM. La page dit toujours qui a écrit.
- **Coût maîtrisé** : un texte n'est réécrit que si ses faits changent (`facts_hash`), et un passage du workflow traite au plus 2 courses (environ 40 s par texte sur le runner gratuit) ; les autres suivent aux passages suivants.
- **Éval** : 24 cas figés de la saison 2025-26 (`data/evals/debrief_cases.jsonl`), mêmes mesures que le narrateur, mêmes modèles candidats, résultats publiés sur la page Pronostics.
- **Bogue trouvé au passage** : `grammar_schema` retirait aussi un champ *nommé* `title` de la grammaire, en le confondant avec le mot-clé de schéma. Corrigé et testé.
- **Limites** : en poursuite, le rang du temps de ski ne se compare pas directement au classement (écarts au départ) ; l'angle « ski en retrait » n'est donc retenu que si le résultat est en dessous du pronostic. Relais non couverts.

**Relecture des 12 premiers textes de Qwen3-4B (2026-12-07).** 12 publiés sur 12, mais la lecture
à la main a trouvé ce que le vérificateur laissait passer : une phrase inventée (« elle n'a pas tiré
au premier passage »), la lecture du coach recopiée telle quelle, des textes de cinq phrases.
Le prompt passe en version 2 et le vérificateur refuse désormais : sept mots consécutifs repris de
la lecture du coach, les sujets absents des faits (météo, chute, blessure, « n'a pas tiré »…), plus
de quatre phrases, plus de 480 caractères. Rejoués sur ces 12 textes, les nouveaux contrôles en
refusent 3. Limite connue : les tournures maladroites (« aurait valu une place 1er ») passent
encore ; aucune règle ne les attrape, c'est le modèle qu'il faut juger là-dessus.

**Relecture des 24 textes en prompt v2 (2026-12-08).** Plus de phrase inventée ni de lecture
recopiée, mais trois titres contredisaient le texte (« Ski et tir dominants » pour un 16e temps de
ski). Le titre sort donc du modèle : il est choisi par règle d'après l'angle (trois formulations par
angle, tirées selon le rang), et le LLM n'écrit plus que `{text}` (prompt v3). Les noms sont remis
dans leur graphie attendue dès les faits (Lægreid, Öberg, Océane…) au lieu d'être corrigés à
l'affichage ; le vérificateur plie « æ », « ø », « ö » pour continuer à reconnaître la graphie ASCII
du flux IBU. Éval du 2026-12-07 sur 24 cas : Qwen3-4B 96 % de textes publiés et 0 % d'appels avec
un chiffre inventé, contre 79 % / 26 % pour Gemma 3 4B et 75 % / 6 % pour Qwen2.5-3B.

## D17 · Fiches d'athlètes : des faits calculés, pas de LLM (2026-12-07)
- **Périmètre** : une fiche par athlète ayant pris le départ d'une course individuelle de la saison (229 au 7 décembre). Les rangs comparent l'athlète à ce plateau, même genre.
- **Une seule source de niveaux** : la vitesse à ski, le temps au pas de tir et la réussite couché / debout sont les notes du moteur de pronostic (D13), recalculées à la date de l'export. La fiche et le pronostic ne peuvent donc pas se contredire. Ski et pas de tir sont donnés en écart au milieu du plateau.
- **Estimé contre observé** : la réussite « estimée » est ramenée vers le niveau d'un débutant quand il y a peu de tirs. Le décompte brut de la saison (« 29 sur 30 ») est affiché à côté, sans mélange.
- **Balle par balle** : sur les deux dernières années de courses individuelles, réussite de chaque balle (1 à 5), durée médiane d'un tir, délai avant la première balle, cadence entre deux balles. Un rang de tempo n'est donné qu'à partir de 4 tirs.
- **Aucun LLM** : `pipeline/copilot/export/athletes.py` calcule tout et l'export l'écrit dans `web/public/data/athletes/`. Le futur agent de débrief ne fera que raconter ces fiches, sous le même vérificateur que le narrateur (D14).
- **Limites** : relais exclus ; les fiches suivent la saison en cours seulement ; les courses des saisons passées sont listées mais sans lien, leurs pages de résultats n'étant pas exportées.

## D16 · Identité visuelle « Relevé » (2026-12-07)
- **Constat** : l'ancienne interface (fond nuit, accent orange, capitales italiques, pastilles, cartes, drapeaux emoji) ressemblait à un gabarit généré. Rien n'y venait du biathlon. Usage visé : l'ordinateur d'abord, le téléphone ensuite.
- **Principe** : tout part du plan de piste, et chaque dessin porte une donnée.
  - **La saison en profil** (`SeasonProfile`) : les étapes à leur altitude réelle, trait plein pour ce qui est couru, pointillé pour la suite, losange rouge sur l'étape en cours.
  - **Le déroulé** (`Trace`) : une arche par boucle de ski, une barre couchée pour un tir couché, une barre debout pour un tir debout. C'est un schéma, annoncé comme tel : le dépôt n'a pas le relief réel des pistes.
- **Formes** : pas de carte, pas de pastille, pas de dégradé, aucun angle arrondi hors des cibles. Des filets, des tableaux, des liens soulignés avec une flèche, un seul bouton plein par écran.
- **Jetons** (`web/src/styles.css`) : neige, encre sapin, mousse (texte secondaire), contour et filet (traits), rouge réservé aux tirs et au « maintenant ». Thème sombre automatique selon le système, sans bascule dans l'app. Les couples de texte visent un contraste d'au moins 4,5:1.
- **Typographie** : une seule famille, Overpass (issue de la signalétique routière), et Overpass Mono pour les heures, les temps et les pourcentages.
- **Accessibilité** : rien n'est porté par la couleur seule (cible touchée = disque plein, manquée = anneau ; tir couché ou debout = orientation de la barre), codes pays en texte à la place des emoji, navigation identique sur toutes les tailles d'écran (5 destinations), tableaux défilables sur mobile au lieu de colonnes masquées.
- **Navigation** : Saison (accueil, calendrier, résultats), Pronostics, Et si, Athlètes, Sous le capot. Le chat (V3) n'a plus d'entrée tant qu'il n'existe pas.
- **Inspiration** : la grille de revue de `dickwu/apple-design-skill` (accessibilité, conventions, soin visuel, interaction, écriture). Maquettes : `docs/design/`.

## D15 · « Et si » sur une course passée : un calcul exact, pas une simulation (2026-12-04, précise D3)
- **Constat** : sur une course terminée, tout est connu sauf ce qu'on change. Changer une balle ne change que le nombre de pénalités, donc le recalcul est **exact** et n'a besoin d'aucun hasard.
- **Calcul** : nouveau temps = temps réel ± fautes × coût d'une faute **pour cet athlète, ce jour-là**. En sprint, poursuite et mass start, ce coût est mesuré dans le chronométrage en direct : temps dans la zone de pénalité, moins les ~5,7 s que tout le monde y passe même sans faute, divisé par le nombre de boucles. On obtient de 22 à 26 s selon l'athlète ; la médiane de la course sert pour qui n'a pas tourné. En individuel, c'est la règle : 60 s, ou 45 s en individuel court.
- **Une seule logique, deux langages** : `pipeline/copilot/whatif.py` fait référence, `web/src/lib/whatif.ts` tourne dans le navigateur, et le même fichier de cas (`tests/fixtures/whatif_cases.json`) est vérifié par pytest et par vitest, en CI.
- **Limite affichée** : en poursuite et en mass start, un autre temps changerait aussi les groupes et l'aspiration. Ce n'est pas modélisé, et la page le dit.
- **D3 reste valable** pour les courses à venir : un « Et si » en langage naturel (V3) relancera la simulation de Monte-Carlo dans le navigateur.

## D14 · Narrateur LLM + vérificateur déterministe (2026-12-04)
- **Rôle du LLM** : il **raconte**, il ne calcule rien. Python prépare une fiche de faits par course (probabilités, rang du ski dans le plateau, réussite au tir, derniers résultats, écart au départ), déjà arrondis et formulés en français. Le modèle écrit un JSON `{summary, favourites[]}` à partir de cette fiche (prompt versionné : `pipeline/copilot/prompts/narrator.md`).
- **Sortie contrainte** : llama.cpp force la structure du JSON par une grammaire tirée du schéma Pydantic. Les bornes de longueur sont retirées de la grammaire (elles la rendaient énorme) et vérifiées après coup.
- **Vérificateur déterministe** (`agents/verifier.py`), pas un second LLM :
  - chaque nombre du texte doit figurer dans la fiche ;
  - aucun athlète absent de la course ;
  - chaque favori a sa phrase, qui le nomme ;
  - pas de consigne recopiée.
  En cas d'échec, un second essai liste les erreurs au modèle. S'il échoue encore, c'est un **texte de secours sans LLM** qui s'affiche, et le site le dit.
- **Journal** : chaque appel est consigné dans `data/llm_logs/` (prompt, modèle, latence, jetons, validité, problèmes relevés).
- **Choix du modèle par l'éval** : 24 pronostics figés de courses passées (`data/evals/narrator_cases.jsonl`) passent par chaque candidat de D5. Le workflow `narrator-eval.yml` les fait tourner sur le runner gratuit, et la comparaison est publiée sur le site. Qwen3-4B reste le modèle par défaut tant que l'éval n'a pas tranché.
- **Résultat de l'éval** (24 cas, runner GitHub gratuit, CPU) :
  - Qwen3-4B-Instruct-2507 : 100 % des textes publiés, 100 % validés au premier essai, aucun problème relevé, 34 s par texte (médiane) ;
  - Gemma-3-4B : 100 % publiés, 92 % au premier essai, 1 chiffre inventé (rattrapé au second essai), 61 s ;
  - Qwen2.5-3B : 75 % publiés (favoris oubliés), 29 s.
  → **Qwen3-4B est en service.** Limite connue : le vérificateur contrôle les chiffres et les noms, pas le sens. Une relecture humaine a relevé des maladresses (« bonne position de départ » pour un sprint), mais aucune erreur de fait.
- **Constat local** (Mac M1, 8 Go, 2 Go de disque libre, d'où des essais avec Qwen2.5-0.5B seulement) : le 0,5B recopie les consignes ou coupe son JSON. Le vérificateur le rejette à chaque fois, ce qui montre que le garde-fou fonctionne, mais confirme qu'il faut au moins 3 à 4 milliards de paramètres.
- **Coût** : la narration ne tourne que si la fiche de faits d'une course a changé (empreinte `facts_hash`), et le modèle n'est chargé qu'à ce moment-là.

## D13 · Moteur de pronostic : trois modèles simples + Monte-Carlo (2026-12-04)
- **Constat de départ** : sur 5 saisons, le temps final se décompose en écart au départ + temps de ski (CRST) + temps au pas de tir (RNGT) + un coût par faute (24 à 27 s de boucle, 60 s en individuel, 45 s en individuel court), avec un résidu de 10 à 15 s.
- **Modèles** (`pipeline/copilot/predict/`) :
  - ski : log(temps de ski) = effet course + effet athlète. L'effet course absorbe la piste, la neige et la composition du plateau (une mass start ne réunit que les 30 meilleurs) ;
  - pas de tir : secondes par passage = effet course + effet athlète ;
  - tir : réussite par athlète et par position (Beta-Binomiale). Les fautes se regroupent dans un même passage (rafale, rythme), donc la réussite d'un passage est elle-même tirée dans une loi Beta dont la concentration est estimée sur les données ;
  - toutes les moyennes sont pondérées par l'ancienneté (demi-vie de 180 jours pour le ski, 2 ans pour le tir) et ramenées vers le niveau d'un débutant quand l'historique est court ;
  - en poursuite et en mass start, les écarts de ski sont resserrés d'environ 25 % (aspiration), mesuré sur les données.
- **Simulation** : 10 000 courses par pronostic. La formule reste simple pour être reprise telle quelle dans le navigateur par « Et si » (D3).
- **Pas de fuite** : chaque course du backtest est prédite avec les seules courses terminées avant son départ. Réglages choisis sur 2024-25 uniquement ; 2025-26 et 2026-27 servent de test.
- **Résultat sur le test** (56 courses, 4 254 athlètes-courses), en score de Brier contre le classement Coupe du monde des 365 derniers jours : −16 % d'erreur pour la victoire, −13 % pour le podium, −23 % pour le top 10. Le modèle gagne dans chaque discipline, surtout en poursuite (le classement CM ignore les écarts au départ). La calibration est bonne jusqu'à environ 50 % ; au-delà, il y a trop peu de cas pour conclure.
- **Pronostics publiés** : courses des 10 prochains jours. Ils sont recalculés à chaque passage jusqu'au départ, puis **figés**, pour comparer honnêtement pronostic et résultat. Sans liste de départ, le sprint et l'individuel utilisent le plateau de la dernière course (signalé comme « provisoire ») ; la poursuite et la mass start attendent leur liste.
- **Limites assumées** : relais non couverts en V1, ni chutes, ni abandons, ni fartage, ni tactique du dernier tour.

## D12 · Rafraîchissement automatique incrémental (2026-12-04)
- **Contexte** : le cache brut (environ 200 Mo) n'est pas commité, et un runner GitHub démarre à vide. Tout recollecter prendrait environ une heure à chaque passage.
- **Décision** : le workflow `data.yml` ne collecte que la **saison en cours**, puis **fusionne** le résultat avec l'entrepôt commité (`--merge` : les lignes des autres saisons sont conservées). Le cache brut de la saison en cours est gardé entre deux passages avec `actions/cache`.
- **Fréquence** : tous les jours vers 5 h UTC, puis toutes les 2 h de 10 h à 22 h UTC de novembre à mars. Les crons sont posés à une minute « impaire », comme dans tele7sport. On ne commite que si quelque chose a changé, et chaque commit de données redéploie Vercel.
- **Robustesse** : une course absente de sa capture n'est pas mise en cache comme vide, elle sera retentée au passage suivant. Les tests tournent avant chaque commit de données.
- **CI séparée** (`ci.yml`) : ruff, pytest et build du site à chaque push de code.
- **Pas de commit vide** : les fichiers Parquet n'ont pas les mêmes octets d'une machine à l'autre, même à contenu identique. Les lignes sont donc triées de façon stable, et `scripts/drop_unchanged.py` compare le *contenu* de chaque table avec la version commitée avant de commiter. Les horodatages seuls (`manifest.json`, `meta.json`) ne déclenchent pas de commit. Résultat vérifié : un passage sans nouvelle course se termine par « Nothing new », sans commit ni redéploiement.

## D11 · PWA sans plugin : service worker écrit à la main (2026-12-04)
- **Contexte** : `vite-plugin-pwa` (workbox) ne se construit pas avec la version de Node installée en local (18.16), à cause de dépendances transitives qui demandent Node 18.19 ou plus.
- **Options** : (a) installer une version récente de Node ; (b) contourner en épinglant des dépendances ; (c) un service worker de 30 lignes, réseau d'abord avec le cache en secours (le même principe que tele7sport).
- **Décision** : (c). Une dépendance de moins, un comportement entièrement lisible et adapté à des données qui changent plusieurs fois par jour.

## D10 · Tir balle par balle via les captures du chronométrage en direct (2026-12-04)
- **Contexte** : l'API ne donne que les fautes par passage (D8). Le site biathlonresults.com, lui, rejoue chaque course depuis une « session » du chronométrage (Siwidata) : `api/SessionInfo?RaceId=` donne un jeton de lecture temporaire vers une capture compressée sur `ibu.blob.core.windows.net/sessions/`.
- **Contenu** : pour chaque balle, son numéro, la cible, touché ou raté, le **temps depuis la balle précédente** et l'horodatage. Pour chaque passage, le couloir de tir, l'ordre des cibles, le temps de tir et le temps de pénalité. Champs de vent par balle présents mais vides. Disponible au moins depuis 2019-20.
- **Validation** : en individuel, 99,5 % des passages (1 670 sur 1 678) donnent exactement le même nombre de fautes que l'API officielle. Les écarts sont des balles manquantes dans le flux.
- **Décision** : collecte séparée (`copilot collect-shots`). Seules les tables extraites sont gardées, jamais les captures brutes (10 à 15 Mo chacune). Une pause de 2 s sépare deux téléchargements, et on télécharge d'abord la capture de la dernière course de l'étape, qui contient presque toutes les précédentes.
- **Risque assumé** : ce format n'est pas documenté et peut changer. Le modèle de tir doit donc pouvoir se rabattre sur les données par passage (D8).
- **Effet sur D8** : « Et si elle n'avait pas raté sa dernière balle ? » devient une question exacte.

## D9 · Extraction des PDF : des règles d'abord, le LLM en repli (proposé, 2026-12-04)
- **Contexte** : les conditions de course figurent dans le PDF C82, dont la mise en page est stable depuis au moins 2022-23 (voir `docs/exploration.md`).
- **Options** : (a) tout faire passer par un LLM ; (b) un modèle de vision ; (c) des règles, avec le LLM en repli quand la validation échoue.
- **Décision** : (c), avec une mesure de la précision des deux voies sur un échantillon annoté.
- **Pourquoi** : sur un document structuré, les règles sont plus justes, plus rapides et gratuites. On montre ainsi qu'on réserve le LLM aux cas où il apporte quelque chose.

## D8 · Tir modélisé par passage, pas balle par balle (2026-12-04, remplacé en partie par D10)
- **Contexte** : l'API ne donne que les fautes par passage (`"1+0"`).
- **Décision** : loi binomiale sur 5 balles par passage. L'agent « Et si » traduit « la dernière balle » en « une faute de moins sur ce passage » et l'indique dans sa réponse.

## D7 · realbiathlon.com : référence, pas source de données (2026-12-04)
- **Options** : (a) récupérer ses données ; (b) s'en servir comme référence de métriques et de contrôle ; (c) demander l'accès à l'auteur.
- **Décision** : (b), et (c) reste possible.
- **Pourquoi** : son `robots.txt` interdit le dossier des données, le site vit d'un Patreon, et ses données brutes viennent de l'IBU, que nous interrogeons directement.

## D6 · Client IBU maison avec cache sur disque (2026-12-04)
- **Contexte** : le package `biathlonresults` n'a ni délai d'expiration, ni cache, ni limite de débit, et n'expose pas `Reports2` ni `weather2`.
- **Décision** : `pipeline/copilot/collect/ibu.py` réutilise seulement la récupération de la clé API et les en-têtes du package. Il ajoute un cache JSON sur disque, une limite d'une requête par seconde et un délai d'expiration de 30 s.

## D5 · Modèles LLM : choix par comparaison sur nos évals
- **Batch** (runner GitHub Actions, CPU) : candidats Qwen3-4B-Instruct, Gemma-3-4B-it et Qwen2.5-3B-Instruct en GGUF Q4_K_M, avec `llama-cpp-python` et une sortie JSON contrainte par le schéma.
- **Navigateur** : WebLLM avec un modèle de 1,5 à 1,7 milliard de paramètres, **chargé seulement si l'utilisateur l'active** (environ 1 Go), et un routeur par règles en repli.
- **Pourquoi** : le choix du modèle devient lui-même un résultat d'évaluation, et la sortie contrainte rend les petits modèles fiables sur le JSON.

## D4 · Stockage : Parquet + DuckDB
- **Options** : SQLite, Parquet + DuckDB, CSV.
- **Décision** : cache brut non commité, entrepôt Parquet commité (quelques Mo).
- **Pourquoi** : c'est fait pour l'analyse, ça se lit directement avec polars, et la CI peut faire des mises à jour incrémentales sans tout recharger.

## D3 · « Et si… ? » simulé dans le navigateur
- **Options** : (a) fonction Python avec numpy sur Vercel ; (b) TypeScript côté client.
- **Décision** : (b), avec Python comme implémentation de référence et un test qui vérifie sur des cas fixes que les deux donnent les mêmes résultats.
- **Pourquoi** : 10 000 tirages Monte-Carlo prennent moins de 100 ms en JS, sans démarrage à froid ni limite de durée du plan gratuit, et le site reste 100 % statique.

## D2 · Front : Vite + React + TypeScript
- **Options** : Next.js en export statique, Astro, Vite + React.
- **Pourquoi** : le site est statique et le LLM tourne dans le navigateur, donc le rendu serveur n'apporte rien. Vite est le plus simple. PWA via `vite-plugin-pwa`.

## D1 · Schéma général repris de tele7sport
- Batch Python sur un cron GitHub Actions → JSON statique commité → Vercel sert le site. On reprend le schéma, pas le code ni le design.
- Détail repris : un cron à une minute « impaire », parce que GitHub retarde les tâches lancées pile à l'heure.
