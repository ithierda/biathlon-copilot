# Playbook du coach : comment lire une course

Chaque débrief suit **un seul angle**, choisi par des règles (dans `agents/debrief.py`), jamais par
le LLM. Le texte de l'angle est donné au modèle comme « lecture du coach » : il le reformule, il
ne le décide pas. Modifier une lecture ici change le ton des débriefs sans toucher au code.
Le titre suit lui aussi l'angle (`TITLES` dans `agents/debrief.py`) : le modèle ne l'écrit pas.

## tir_gagnant
Course construite au tir : peu ou pas de fautes, nettement moins que le plateau, et un classement final bien meilleur que le rang à ski.

## tir_couteux
Le tir coûte cher : les fautes pèsent plus lourd que le ski dans le résultat du jour, qui aurait été nettement meilleur sans elles.

## remontee
Remontée en poursuite : partie plus loin au départ, elle ou il a gagné des places jusqu'à l'arrivée.

## ski_porteur
Course portée par le ski : parmi les meilleurs temps de ski du jour, ce qui a compensé le tir.

## ski_en_retrait
Journée difficile sur les skis : un résultat en dessous du pronostic, avec un rang à ski nettement moins bon qu'attendu.

## equilibre
Course équilibrée : ni le ski ni le tir ne fait à lui seul la différence, le résultat suit les deux.
