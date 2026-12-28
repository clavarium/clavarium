# Voice box: sound cases

The cases every voice box (Gambeli) is tested in: a place, a voice, and what can break. The source of truth
is the box's repository, `docs/TESTS-SON.md`; `tools/sim/campaign.py` turns most of them into synthetic
recordings (voice level, pauses, echo, background) and `wake_campaign.py` replays the wake word in them.

| # | Who, where | What can break |
|---|---|---|
| P1 | Jeanne, 84, weak voice, hearing aid, TV loud | wake missed, phrase cut, answer too fast or too quiet |
| P2 | Léo, 7, high fast voice | a child's wake word, odd dictation |
| P3 | Karim, strong accent, kitchen hood on | wrong language, steady noise |
| P4 | Sophie, long "euh" pauses | never cut under 2.5 s |
| P5 | Marc, loud voice in a tiled hall | echo, end of phrase |
| P6 | two people talking at once | who is heard |
| P7 | a meeting of 6 people, 1 h 30 | length, turns |
| P8 | Paul, in a car on a phone hotspot | Wi-Fi drops, road noise |
| P9 | a piano player | music taken for speech |
| P10 | a barking dog, a crying baby | false wakes |
| P11 | someone whispering at night | too quiet, answer too loud |
| P12 | a prankster with near-words of the wake word | false wakes |
| P13 | the box itself (its voice, the radio) | waking itself |
| P14 | two boxes in one house | both answer |
| P15 | power or network lost | recovery |

The simulation adds two rooms: a vacuum cleaner, and rain with the window open.

The kitchen cases (timers and stopwatch, 21-12): [cuisine-presse](cuisine-presse.md),
[cuisine-repas-de-huit](cuisine-repas-de-huit.md), [cuisine-patissier](cuisine-patissier.md),
[cuisine-ne-regarde-pas](cuisine-ne-regarde-pas.md).
