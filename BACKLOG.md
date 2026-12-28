# NET Tools backlog

Foundry v13. See the [player guide](README.md) and [release history](CHANGELOG.md) for current behavior.

## Player-owned Black ICE

- [ ] **Target selection.** Decide whether Direct should let the player select a specific eligible deployed program when several qualify. The existing command targets another runner on the same floor and can select the first eligible deployed program.
- [ ] **Target loss.** Define when ICE should return to waiting, pursue or offer a new target if the runner changes floors, exits or loses the last eligible program. Compare existing ambush, pursuit and release behavior before changing it.

## Live Foundry verification

- [ ] With a GM and two players, rez Black ICE lying in wait and direct it at a valid runner. Compare the menu and GM validation for possession, turn ownership, floor, REZ and eligibility. Change the target after the menu opens and verify stale commands fail without a duplicate combatant or pending check.
