# Numéros de version (projets Clavarium)

Un numéro a trois chiffres, `MAJEUR.MINEUR.CORRECTIF`, selon la norme [semver.org](https://semver.org).
Exemple : **0.4.1-beta.2** est la deuxième bêta de la future 0.4.1.

## Les trois chiffres

| Chiffre | Il monte quand… |
|---|---|
| Correctif (0.4.**1**) | on corrige ou on ajoute un petit détail |
| Mineur (0.**5**.0) | une grosse nouveauté arrive |
| Majeur (**1**.0.0) | quelque chose change de façon incompatible (à partir de la 1.0) |

## Les trois étapes

Une version garde son numéro de l'essai à la sortie.

| Étape | Exemple | Étiquette npm |
|---|---|---|
| Essai | 0.4.1-next.3 | `next` |
| Bêta | 0.4.1-beta.2 | `beta` |
| Stable | 0.4.1 | `latest` |

Le nombre après le tiret compte les essais de chaque étape.
Une étape qui n'a pas de sens pour un projet est omise (par exemple, pas de bêta pour un outil) ; les autres règles restent les mêmes.

## Après une stable

Quand 0.4.0 devient stable, le chantier suivant s'appelle 0.4.1-next.1 : le plus petit numéro qui suffit.
Un passage au mineur suivant (0.5.0) se décide à part.

## Règles

- Un numéro publié ne change jamais et ne se réutilise pas.
- On ne redescend pas : une correction, ou une version publiée par erreur, prend un numéro plus grand.
- Les outils fournis avec Clavarium (Parley, Tether, Folio, Docket, Binder) ont chacun leur numéro.
- Les bêtas et la stable n'embarquent que des versions stables de ces outils.
