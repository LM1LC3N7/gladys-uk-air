# UK Air Pollution

Intégration non officielle, sans lien avec Defra ni Ricardo, ni approuvée par
eux. Elle n'a **jamais été testée** dans une vraie maison pour l'instant.

Elle amène dans Gladys l'**indice quotidien de qualité de l'air** du Royaume-Uni
(Daily Air Quality Index), de 1 (pollution faible) à 10 (très élevée), tel que
publié sur [UK-AIR](https://uk-air.defra.gov.uk/) :

- l'indice **mesuré** aux stations de votre choix, toutes les heures ;
- l'indice **prévu** sur 5 jours aux lieux de votre choix.

Sans compte ni clé. Gladys 5.3 ou plus récent.

Deux autres intégrations sont proches de celle-ci : **gladys-londonair** (guim31)
lit le réseau de Londres, et **gladys-airquality** (prohand) donne les valeurs du
modèle CAMS pour le monde entier, et non les mesures d'une station.

## Attribution

© Crown 2027 copyright Defra via uk-air.defra.gov.uk, licenced under the Open Government Licence (OGL).

Les fichiers portent la mention « (c) Ricardo-AEA ». Licence :
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
Les noms Defra, UK-AIR et Ricardo appartiennent à leurs titulaires ; aucun de
leurs logos n'est utilisé.

## Configuration

Les stations et les lieux de prévision sont **deux listes différentes** : un lieu
de prévision (une ville, un aéroport, une plage...) n'est pas une station de
mesure.

1. Cliquez sur **Chercher des stations** ou **Chercher des lieux de prévision**.
   Sans mot, ils donnent les lieux les plus proches de votre maison (sa position
   doit être renseignée dans Gladys ; elle sert sur le moment et n'est jamais
   envoyée). Avec un mot, ils donnent les lieux dont le nom le contient.
2. Copiez les noms dans **Stations de mesure** (20 au maximum, un code comme
   `MY1` marche aussi) et **Lieux de prévision** (10 au maximum), séparés par des
   virgules ou des points-virgules.
3. Enregistrez, puis ajoutez les appareils depuis l'onglet **Découverte**.

Un mot que porte un seul lieu suffit. Si plusieurs correspondent, le statut le
dit et le lieu n'est pas utilisé.

Pour une station, le **code** est le choix le plus sûr : il reste le même quand
UK-AIR renomme la station. Une station déjà choisie par son nom est encore
reconnue ensuite, grâce à son code ; si une autre station a repris son ancien nom,
le statut dit que plusieurs lieux correspondent et aucune des deux n'est utilisée
tant que vous n'avez pas saisi le code. Un lieu de prévision n'a pas de code :
renommé, c'est un nouveau lieu à choisir.

Quelques lieux de prévision ne diffèrent que par un signe (« GREAT YARMOUTH » et
« GREAT_YARMOUTH ») : ils sont affichés exactement comme UK-AIR les écrit.

## Les appareils

Une **station** a trois fonctions (leurs noms sont en anglais) :

| Fonction                   | Valeur                                                   |
| -------------------------- | -------------------------------------------------------- |
| Air pollution index (1-10) | le dernier indice mesuré                                 |
| Air pollution band         | Low (faible), Moderate (modéré), High (élevé), Very High |
| Measured at (UK time)      | l'heure de cette mesure (GMT, ou BST l'été)              |

Un **lieu de prévision** en a six : l'indice prévu aujourd'hui, demain, et dans
2, 3 et 4 jours, et un texte avec les dates (« Fri 1 Jan: 2, Sat 2 Jan: 2... »).

Les jours avancent d'un cran à minuit, heure du Royaume-Uni. Jusqu'à la nouvelle
prévision du matin, « dans 4 jours » n'a pas de nouvelle valeur et Gladys affiche
encore l'ancienne : le texte avec les dates, lui, ne les mélange pas.

Les niveaux : 1 à 3 faible, 4 à 6 modéré, 7 à 9 élevé, 10 très élevé. UK-AIR
explique chacun et donne les conseils de santé :
[à propos de l'indice](https://uk-air.defra.gov.uk/air-pollution/daqi).

## Scènes

- **Air pollué à une station** : l'indice mesuré est passé à un niveau supérieur
  (modéré, élevé ou très élevé). Elle part à chaque montée : un indice qui va et
  vient entre 3 et 4 la relance à chaque fois. Choisissez seulement « Élevé » et
  « Très élevé » pour être prévenu moins souvent.
- **Air pollué prévu** : la nouvelle prévision du jour donne au moins « modéré »
  pour aujourd'hui ou demain. Une fois par jour annoncé, quand la nouvelle
  prévision est lue (en général entre 5 h et 8 h, heure du Royaume-Uni).

Si UK-AIR corrige un indice pour la même heure, l'appareil suit, et la même scène
ne part pas deux fois pour cette heure.

Le premier niveau vu d'un lieu ne lance rien. Une lecture ratée non plus ; si
l'air s'est dégradé entre-temps, la scène part à la première bonne lecture. Si
Gladys refuse un événement, il est renvoyé chaque minute tant que l'air est
encore pollué.

L'indice lui-même peut aussi servir de déclencheur, comme toute valeur de
capteur.

## Ce qui est actuel

- Une mesure de plus de **4 heures** n'est plus actuelle, une prévision émise il y
  a plus de **48 heures** non plus : rien n'est publié, et le statut nomme les
  lieux sans valeur actuelle. Gladys affiche encore la dernière valeur reçue.
- Une station muette, ou une ligne que l'intégration ne connaît pas, est une
  valeur inconnue : jamais 0. Le niveau vient de l'indice : si UK-AIR l'écrit avec
  un nouveau mot, l'indice est utilisé et le mot est écrit une fois dans le
  journal ; si les deux se contredisent, la valeur est inconnue.
- Une station absente des fichiers garde sa dernière valeur et sa date. Elle n'est
  dite retirée, son appareil étant gardé, qu'après au moins 24 heures de fichiers
  sans elle ; les lectures ratées ne comptent pas.

### Le fichier de la nuit

Vers 01:00 (UTC), le fichier des mesures ne contient que quelques stations pendant
une heure environ. L'intégration garde la liste qu'elle avait (7 jours au plus).
Si vous l'installez à ce moment, elle n'a pas encore de liste : le statut dit
qu'elle est incomplète, et les noms sont cherchés à la lecture suivante, une heure
plus tard environ.

## Quand UK-AIR est lu

Un fichier contient toutes les stations, un autre tous les lieux de prévision :
une lecture de chaque, quel que soit le nombre de lieux. Un fichier sans lieu
choisi n'est pas lu.

- Mesures : toutes les 60 à 70 minutes. UK-AIR les publie chaque heure, avec
  environ 40 minutes de retard.
- Prévisions : une fois par jour, à partir de 5 h, heure du Royaume-Uni, plus 3
  heures au plus, au hasard ; puis toutes les 3 heures seulement si la nouvelle est en retard.

Rien ne lit plus tôt : ni un redémarrage, ni une nouvelle configuration, ni un
bouton.

Après un échec, le nouvel essai vient 15 minutes plus tard, puis 30, 60... jusqu'à
3 heures (6 si le serveur le demande). Le statut montre une panne après 3 échecs
de suite et 3 heures sans les mesures, ou 30 heures sans les prévisions.
