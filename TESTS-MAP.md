# Carte des tests

En cas de doute : `npm run test:release` (tout, environ 1 h).

Fichier généré par `node tools/test-map.mjs` depuis `tools/test-manifest.json` : ne pas l'écrire à la main. Niveaux : **always** (à chaque changement), **touch** (quand on touche la fonctionnalité), **release** (mise en production, nuit, stable). Voir `TESTS.md`.

## Boîtier vocal

Ce que c'est : Voix, réveil, wifi, câble, diffusion

Source (43 fichiers) : `server/box*.mjs`, `server/voice.mjs`, `server/wake*.mjs`, `server/speech.mjs`, `server/spoken.mjs`, `server/aloud.mjs`, `server/talk.mjs`, `server/dictation-engines.mjs`, `server/wifi.mjs`, `server/pocket.mjs`, `server/linewords.mjs`, `web/boxcable.js`, `web/boxone.js`, `web/voice*.js`, `web/wake*.js`, `web/wake/**`, `tools/trial-box/**`, `deploy/clavarium-host`

Tests : 32 unitaires, 23 e2e (environ 13,1 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/box-cast.e2e.mjs` | e2e | touch | 7 s |
| `e2e/box-install.e2e.mjs` | e2e | touch | 3 s |
| `e2e/box-journal.e2e.mjs` | e2e | touch | 22 s |
| `e2e/box-one.e2e.mjs` | e2e | touch | 40 s |
| `e2e/box-page.e2e.mjs` | e2e | touch | 22 s |
| `e2e/box-sources.e2e.mjs` | e2e | touch | 16 s |
| `e2e/box-update.e2e.mjs` | e2e | touch | 26 s |
| `e2e/box-usb.e2e.mjs` | e2e | touch | 7 s |
| `e2e/box-wifi-journey.e2e.mjs` | e2e | release | 89 s |
| `e2e/box-wifi.e2e.mjs` | e2e | touch | 33 s |
| `e2e/box-wizard.e2e.mjs` | e2e | touch | 40 s |
| `e2e/hands.e2e.mjs` | e2e | touch | 1,7 min |
| `e2e/speak.e2e.mjs` | e2e | touch | 45 s |
| `e2e/talk-fold.e2e.mjs` | e2e | touch | 38 s |
| `e2e/talk-kept.e2e.mjs` | e2e | touch | 14 s |
| `e2e/talk-search.e2e.mjs` | e2e | touch | 26 s |
| `e2e/talk-window.e2e.mjs` | e2e | touch | 11 s |
| `e2e/talk.e2e.mjs` | e2e | touch | 27 s |
| `e2e/wake-mode.e2e.mjs` | e2e | touch | 8 s |
| `e2e/wake-typing.e2e.mjs` | e2e | touch | 25 s |
| `e2e/wake-words.e2e.mjs` | e2e | touch | 8 s |
| `e2e/wake.e2e.mjs` | e2e | touch | 84 s |
| `e2e/wakeups.e2e.mjs` | e2e | touch | 89 s |
| `test/box-cable.test.mjs` | unitaire | always | - |
| `test/box-journal.test.mjs` | unitaire | always | - |
| `test/box-one.test.mjs` | unitaire | always | - |
| `test/box-settings.test.mjs` | unitaire | always | - |
| `test/box-sources.test.mjs` | unitaire | always | - |
| `test/box-update.test.mjs` | unitaire | always | - |
| `test/box-wifi.test.mjs` | unitaire | always | - |
| `test/boxcollect.test.mjs` | unitaire | always | - |
| `test/boxes-cast.test.mjs` | unitaire | always | - |
| `test/boxes.test.mjs` | unitaire | always | - |
| `test/cast-e2e.test.mjs` | unitaire | always | - |
| `test/dictation-engines.test.mjs` | unitaire | always | - |
| `test/line-words.test.mjs` | unitaire | always | - |
| `test/pocket.test.mjs` | unitaire | always | - |
| `test/speech.test.mjs` | unitaire | always | - |
| `test/spoken.test.mjs` | unitaire | always | - |
| `test/talk-window.test.mjs` | unitaire | always | - |
| `test/talk.test.mjs` | unitaire | always | - |
| `test/tap-guard.test.mjs` | unitaire | always | - |
| `test/trial-fake-model.test.mjs` | unitaire | always | - |
| `test/trial-launcher.test.mjs` | unitaire | always | - |
| `test/trial-wsl-layer.test.mjs` | unitaire | always | - |
| `test/voice-speak.test.mjs` | unitaire | always | - |
| `test/voice-start.test.mjs` | unitaire | always | - |
| `test/voice-wake.test.mjs` | unitaire | always | - |
| `test/voice.test.mjs` | unitaire | always | - |
| `test/wake-words.test.mjs` | unitaire | always | - |
| `test/wake.test.mjs` | unitaire | always | - |
| `test/wakelearn.test.mjs` | unitaire | always | - |
| `test/wakeups.test.mjs` | unitaire | always | - |
| `test/wifi-host.test.mjs` | unitaire | always | - |
| `test/wifi.test.mjs` | unitaire | always | - |

## Chat et conversations

Ce que c'est : Chat et conversations

Source (9 fichiers) : `server/conversations.mjs`, `server/converse.mjs`, `server/answerer.mjs`, `server/rooms.mjs`, `server/typeturn.mjs`, `server/people.mjs`, `server/parley.mjs`, `web/askline.js`, `web/chatdock.js`

- `server/answerer.mjs`
- `server/conversations.mjs`
- `server/converse.mjs`
- `server/parley.mjs`
- `server/people.mjs`
- `server/rooms.mjs`
- `server/typeturn.mjs`
- `web/askline.js`
- `web/chatdock.js`

Tests : 10 unitaires, 7 e2e (environ 3,1 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/answerer.e2e.mjs` | e2e | touch | 38 s |
| `e2e/ask-line.e2e.mjs` | e2e | touch | 3 s |
| `e2e/chat-names.e2e.mjs` | e2e | touch | 8 s |
| `e2e/conversation.e2e.mjs` | e2e | touch | 74 s |
| `e2e/converse.e2e.mjs` | e2e | always | 34 s |
| `e2e/jobs.e2e.mjs` | e2e | touch | 7 s |
| `e2e/one-conversation.e2e.mjs` | e2e | touch | 21 s |
| `test/answerer.test.mjs` | unitaire | always | - |
| `test/api-attach.test.mjs` | unitaire | always | - |
| `test/api-rooms-shown.test.mjs` | unitaire | always | - |
| `test/ask-line.test.mjs` | unitaire | always | - |
| `test/chatdock.test.mjs` | unitaire | always | - |
| `test/conversations.test.mjs` | unitaire | always | - |
| `test/converse.test.mjs` | unitaire | always | - |
| `test/jobs.test.mjs` | unitaire | always | - |
| `test/rooms.test.mjs` | unitaire | always | - |
| `test/typeturn.test.mjs` | unitaire | always | - |

## Minuteurs et rappels

Ce que c'est : Minuteurs et rappels

Source (4 fichiers) : `server/timers.mjs`, `server/beat.mjs`, `web/timers.js`, `web/timerchat.js`

- `server/beat.mjs`
- `server/timers.mjs`
- `web/timerchat.js`
- `web/timers.js`

Tests : 4 unitaires, 4 e2e (environ 1,7 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/chat-timers-ring-phone.e2e.mjs` | e2e | touch | 3 s |
| `e2e/chat-timers.e2e.mjs` | e2e | touch | 15 s |
| `e2e/quiet-alert.e2e.mjs` | e2e | touch | 35 s |
| `e2e/timers.e2e.mjs` | e2e | touch | 51 s |
| `test/beat.test.mjs` | unitaire | always | - |
| `test/timerchat.test.mjs` | unitaire | always | - |
| `test/timers-api.test.mjs` | unitaire | always | - |
| `test/timers.test.mjs` | unitaire | always | - |

## Machines et terminal

Ce que c'est : Machines, disques, terminal

Source (24 fichiers) : `server/machinelist.mjs`, `server/machinesmove.mjs`, `server/vm.mjs`, `server/vmwatch.mjs`, `server/sshmachine.mjs`, `server/sshconsole.mjs`, `server/tmux.mjs`, `server/capacity.mjs`, `server/meshcentral.mjs`, `server/watchdog.mjs`, `server/backups.mjs`, `server/desktop.mjs`, `server/retention.mjs`, `server/copywork.mjs`, `web/machinesize.js`, `deploy/backup*`, `deploy/restore.sh`, `deploy/move-*.sh`, `deploy/multipass-*`, `deploy/clavarium-host`

Tests : 29 unitaires, 9 e2e (environ 6,0 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/backups.e2e.mjs` | e2e | release | 1,8 min |
| `e2e/machine-fr.e2e.mjs` | e2e | touch | 24 s |
| `e2e/machine.e2e.mjs` | e2e | touch | 2,7 min |
| `e2e/meshcentral.e2e.mjs` | e2e | touch | 12 s |
| `e2e/runner-attack.e2e.mjs` | e2e | touch | 3 s |
| `e2e/ssh-machine.e2e.mjs` | e2e | touch | 3 s |
| `e2e/ssh-share.e2e.mjs` | e2e | touch | 24 s |
| `e2e/terminal-two.e2e.mjs` | e2e | touch | 13 s |
| `e2e/worksize.e2e.mjs` | e2e | touch | 14 s |
| `test/backup-programs.test.mjs` | unitaire | always | - |
| `test/backup.test.mjs` | unitaire | always | - |
| `test/backups-api.test.mjs` | unitaire | always | - |
| `test/backups.test.mjs` | unitaire | always | - |
| `test/capacity.test.mjs` | unitaire | always | - |
| `test/desktop.test.mjs` | unitaire | always | - |
| `test/hosttally.test.mjs` | unitaire | always | - |
| `test/machine-actions.test.mjs` | unitaire | always | - |
| `test/machine.test.mjs` | unitaire | always | - |
| `test/machinelist.test.mjs` | unitaire | always | - |
| `test/machinesdisks.test.mjs` | unitaire | always | - |
| `test/machinesmove.test.mjs` | unitaire | always | - |
| `test/meshcentral.test.mjs` | unitaire | always | - |
| `test/putback.test.mjs` | unitaire | always | - |
| `test/real-tmux.test.mjs` | unitaire | always | - |
| `test/removal.test.mjs` | unitaire | always | - |
| `test/retention.test.mjs` | unitaire | always | - |
| `test/runner-attack.test.mjs` | unitaire | always | - |
| `test/shared-machine.test.mjs` | unitaire | always | - |
| `test/sshconsole.test.mjs` | unitaire | always | - |
| `test/sshmachine.test.mjs` | unitaire | always | - |
| `test/tmux.test.mjs` | unitaire | always | - |
| `test/twolevels.test.mjs` | unitaire | always | - |
| `test/vm-trim.test.mjs` | unitaire | always | - |
| `test/vm.test.mjs` | unitaire | always | - |
| `test/vmstate.test.mjs` | unitaire | always | - |
| `test/vmwatch.test.mjs` | unitaire | always | - |
| `test/watchdog.test.mjs` | unitaire | always | - |
| `test/worksize.test.mjs` | unitaire | always | - |

## Mises à jour et installation

Ce que c'est : Mises à jour, installation, outils de la machine

Source (44 fichiers) : `server/updates.mjs`, `server/pageversion.mjs`, `server/setup.mjs`, `server/toolbox.mjs`, `server/bundle.mjs`, `server/revive.mjs`, `server/freshstart.mjs`, `server/instance.mjs`, `deploy/updater.mjs`, `deploy/install.sh`, `deploy/appliance.sh`, `deploy/doctor.mjs`, `deploy/maintenance.html`, `deploy/parley-archive.mjs`, `deploy/clavarium.mjs`, `config/**`, `web/whats-new.json`, `web/sw.js`, `tools/check-pins.mjs`

Tests : 24 unitaires, 6 e2e (environ 53 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/fresh-start.e2e.mjs` | e2e | touch | 7 s |
| `e2e/home-step.e2e.mjs` | e2e | always | 5 s |
| `e2e/install.e2e.mjs` | e2e | touch | 8 s |
| `e2e/rebuild.e2e.mjs` | e2e | touch | 13 s |
| `e2e/updates.e2e.mjs` | e2e | always | 4 s |
| `e2e/whats-new.e2e.mjs` | e2e | touch | 16 s |
| `test/appliance.test.mjs` | unitaire | always | - |
| `test/bundle.test.mjs` | unitaire | always | - |
| `test/byhand.test.mjs` | unitaire | always | - |
| `test/check-pins.test.mjs` | unitaire | always | - |
| `test/doctor.test.mjs` | unitaire | always | - |
| `test/freshstart.test.mjs` | unitaire | always | - |
| `test/host-program.test.mjs` | unitaire | always | - |
| `test/install.test.mjs` | unitaire | always | - |
| `test/kit-guard.test.mjs` | unitaire | always | - |
| `test/kit.test.mjs` | unitaire | always | - |
| `test/launch.test.mjs` | unitaire | always | - |
| `test/maintenance.test.mjs` | unitaire | always | - |
| `test/manifest.test.mjs` | unitaire | always | - |
| `test/move-to-mnt.test.mjs` | unitaire | always | - |
| `test/multipass-refresh.test.mjs` | unitaire | always | - |
| `test/pageversion.test.mjs` | unitaire | always | - |
| `test/relay-program.test.mjs` | unitaire | always | - |
| `test/revive.test.mjs` | unitaire | always | - |
| `test/setup.test.mjs` | unitaire | always | - |
| `test/toolbox.test.mjs` | unitaire | always | - |
| `test/tools-host.test.mjs` | unitaire | always | - |
| `test/updater.test.mjs` | unitaire | always | - |
| `test/updateswhen.test.mjs` | unitaire | always | - |
| `test/vendor.test.mjs` | unitaire | always | - |

## Accès et comptes

Ce que c'est : Accès, comptes, connexion, droits

Source (23 fichiers) : `server/access.mjs`, `server/accessmap.mjs`, `server/accounts.mjs`, `server/grants.mjs`, `server/groups.mjs`, `server/membercreate.mjs`, `server/ownership.mjs`, `server/operators.mjs`, `server/signin*.mjs`, `server/oauth.mjs`, `server/mcpoauth.mjs`, `server/apikeys.mjs`, `server/seats.mjs`, `server/secrets.mjs`, `server/secret-scan.mjs`, `server/vault.mjs`, `server/gate.mjs`, `server/names.mjs`, `server/profile.mjs`, `web/accessboard.js`, `deploy/oidc.mjs`, `deploy/operators.mjs`

Tests : 47 unitaires, 17 e2e (environ 5,2 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/access-why-fold.e2e.mjs` | e2e | touch | 4 s |
| `e2e/apikeys.e2e.mjs` | e2e | touch | 14 s |
| `e2e/french-accounts-perms.e2e.mjs` | e2e | touch | 3 s |
| `e2e/mcp-oauth.e2e.mjs` | e2e | touch | 3 s |
| `e2e/member-515.e2e.mjs` | e2e | touch | 15 s |
| `e2e/member-assets.e2e.mjs` | e2e | touch | 9 s |
| `e2e/member-chat-only.e2e.mjs` | e2e | touch | 14 s |
| `e2e/member-lists.e2e.mjs` | e2e | touch | 16 s |
| `e2e/member-open.e2e.mjs` | e2e | touch | 7 s |
| `e2e/member-own.e2e.mjs` | e2e | touch | 35 s |
| `e2e/member-uses.e2e.mjs` | e2e | touch | 20 s |
| `e2e/members.e2e.mjs` | e2e | touch | 14 s |
| `e2e/names.e2e.mjs` | e2e | touch | 33 s |
| `e2e/private-git.e2e.mjs` | e2e | touch | 19 s |
| `e2e/secrets.e2e.mjs` | e2e | touch | 53 s |
| `e2e/settings-four.e2e.mjs` | e2e | touch | 21 s |
| `e2e/signin-code.e2e.mjs` | e2e | always | 29 s |
| `test/access-gate.test.mjs` | unitaire | always | - |
| `test/access-overview.test.mjs` | unitaire | always | - |
| `test/access-posix.test.mjs` | unitaire | always | - |
| `test/access-ui-505.test.mjs` | unitaire | always | - |
| `test/access-why-fold.test.mjs` | unitaire | always | - |
| `test/accessboard.test.mjs` | unitaire | always | - |
| `test/accounts.test.mjs` | unitaire | always | - |
| `test/api-rooms-give.test.mjs` | unitaire | always | - |
| `test/apikeys-act-manage.test.mjs` | unitaire | always | - |
| `test/apikeys-binders-reminders.test.mjs` | unitaire | always | - |
| `test/apikeys-jobs.test.mjs` | unitaire | always | - |
| `test/apikeys-rooms-boxes.test.mjs` | unitaire | always | - |
| `test/apikeys.test.mjs` | unitaire | always | - |
| `test/fr-ressources.test.mjs` | unitaire | always | - |
| `test/gate.test.mjs` | unitaire | always | - |
| `test/grants.test.mjs` | unitaire | always | - |
| `test/groups.test.mjs` | unitaire | always | - |
| `test/mcpoauth.test.mjs` | unitaire | always | - |
| `test/member-api.test.mjs` | unitaire | always | - |
| `test/member-binder.test.mjs` | unitaire | always | - |
| `test/member-boxes.test.mjs` | unitaire | always | - |
| `test/member-mail.test.mjs` | unitaire | always | - |
| `test/member-own.test.mjs` | unitaire | always | - |
| `test/member-paths.test.mjs` | unitaire | always | - |
| `test/member-room.test.mjs` | unitaire | always | - |
| `test/member-rooms.test.mjs` | unitaire | always | - |
| `test/member-tether-acts.test.mjs` | unitaire | always | - |
| `test/member-tether.test.mjs` | unitaire | always | - |
| `test/members.test.mjs` | unitaire | always | - |
| `test/names.test.mjs` | unitaire | always | - |
| `test/oauth.test.mjs` | unitaire | always | - |
| `test/oidc.test.mjs` | unitaire | always | - |
| `test/operators.test.mjs` | unitaire | always | - |
| `test/ownership-step2.test.mjs` | unitaire | always | - |
| `test/ownership-step2b.test.mjs` | unitaire | always | - |
| `test/ownership-through.test.mjs` | unitaire | always | - |
| `test/ownership.test.mjs` | unitaire | always | - |
| `test/profile.test.mjs` | unitaire | always | - |
| `test/seats.test.mjs` | unitaire | always | - |
| `test/secret-scan.test.mjs` | unitaire | always | - |
| `test/secrets.test.mjs` | unitaire | always | - |
| `test/settings-four.test.mjs` | unitaire | always | - |
| `test/settingswords.test.mjs` | unitaire | always | - |
| `test/signin-code.test.mjs` | unitaire | always | - |
| `test/signin.test.mjs` | unitaire | always | - |
| `test/signinhelp.test.mjs` | unitaire | always | - |
| `test/team.test.mjs` | unitaire | always | - |

## Planning et agenda

Ce que c'est : Planning, agenda, évènements

Source (5 fichiers) : `server/agenda.mjs`, `server/planning.mjs`, `server/plantools.mjs`, `server/events.mjs`, `web/planning.js`

- `server/agenda.mjs`
- `server/events.mjs`
- `server/planning.mjs`
- `server/plantools.mjs`
- `web/planning.js`

Tests : 4 unitaires, 2 e2e (environ 49 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/agenda.e2e.mjs` | e2e | touch | 21 s |
| `e2e/planning.e2e.mjs` | e2e | touch | 28 s |
| `test/agenda.test.mjs` | unitaire | always | - |
| `test/events.test.mjs` | unitaire | always | - |
| `test/planning-api.test.mjs` | unitaire | always | - |
| `test/planning.test.mjs` | unitaire | always | - |

## Classeurs et fiches

Ce que c'est : Classeurs, fiches, demandes

Source (4 fichiers) : `server/binders.mjs`, `server/demandes.mjs`, `server/proposals.mjs`, `server/suggest.mjs`

- `server/binders.mjs`
- `server/demandes.mjs`
- `server/proposals.mjs`
- `server/suggest.mjs`

Tests : 5 unitaires, 12 e2e (environ 4,3 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/binder-scroll.e2e.mjs` | e2e | touch | 28 s |
| `e2e/binder-tabs.e2e.mjs` | e2e | touch | 11 s |
| `e2e/binders-nav.e2e.mjs` | e2e | touch | 35 s |
| `e2e/card-links.e2e.mjs` | e2e | touch | 13 s |
| `e2e/demandes.e2e.mjs` | e2e | touch | 35 s |
| `e2e/list-chip-whose.e2e.mjs` | e2e | touch | 8 s |
| `e2e/list-fold.e2e.mjs` | e2e | touch | 3 s |
| `e2e/list-window.e2e.mjs` | e2e | touch | 25 s |
| `e2e/lists.e2e.mjs` | e2e | touch | 35 s |
| `e2e/pins.e2e.mjs` | e2e | touch | 7 s |
| `e2e/propose.e2e.mjs` | e2e | touch | 16 s |
| `e2e/tasks.e2e.mjs` | e2e | touch | 41 s |
| `test/binder-reports.test.mjs` | unitaire | always | - |
| `test/binders.test.mjs` | unitaire | always | - |
| `test/demandes.test.mjs` | unitaire | always | - |
| `test/proposals.test.mjs` | unitaire | always | - |
| `test/suggest.test.mjs` | unitaire | always | - |

## Fichiers et aperçus

Ce que c'est : Fichiers, dossiers, aperçus, ressources

Source (9 fichiers) : `server/files.mjs`, `server/carry.mjs`, `server/shelf.mjs`, `server/dataformat.mjs`, `server/assettypes.mjs`, `server/seen-size.mjs`, `web/seen.js`, `web/code-lang.js`, `web/prism-manual.js`

- `server/assettypes.mjs`
- `server/carry.mjs`
- `server/dataformat.mjs`
- `server/files.mjs`
- `server/seen-size.mjs`
- `server/shelf.mjs`
- `web/code-lang.js`
- `web/prism-manual.js`
- `web/seen.js`

Tests : 9 unitaires, 30 e2e (environ 10,9 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/asset-groups.e2e.mjs` | e2e | touch | 11 s |
| `e2e/assets.e2e.mjs` | e2e | touch | 47 s |
| `e2e/carry.e2e.mjs` | e2e | touch | 32 s |
| `e2e/code-colour.e2e.mjs` | e2e | touch | 8 s |
| `e2e/copy-wizard.e2e.mjs` | e2e | touch | 9 s |
| `e2e/editor-annotepage.e2e.mjs` | e2e | touch | 61 s |
| `e2e/editor-asks.e2e.mjs` | e2e | touch | 8 s |
| `e2e/editor-audit.e2e.mjs` | e2e | touch | 3 s |
| `e2e/editor-boxes.e2e.mjs` | e2e | touch | 12 s |
| `e2e/editor-follow.e2e.mjs` | e2e | touch | 16 s |
| `e2e/editor-gestures.e2e.mjs` | e2e | touch | 7 s |
| `e2e/editor-notes.e2e.mjs` | e2e | touch | 7 s |
| `e2e/editor-place.e2e.mjs` | e2e | touch | 41 s |
| `e2e/editor-shots.e2e.mjs` | e2e | touch | 3 s |
| `e2e/editor-write.e2e.mjs` | e2e | touch | 22 s |
| `e2e/file-info.e2e.mjs` | e2e | touch | 8 s |
| `e2e/files-folder.e2e.mjs` | e2e | touch | 3 s |
| `e2e/folders.e2e.mjs` | e2e | touch | 76 s |
| `e2e/google-files.e2e.mjs` | e2e | touch | 3 s |
| `e2e/history.e2e.mjs` | e2e | touch | 13 s |
| `e2e/map.e2e.mjs` | e2e | touch | 42 s |
| `e2e/markdown.e2e.mjs` | e2e | touch | 28 s |
| `e2e/microsoft-files.e2e.mjs` | e2e | touch | 3 s |
| `e2e/nextcloud-connect.e2e.mjs` | e2e | touch | 3 s |
| `e2e/preview-chat.e2e.mjs` | e2e | touch | 11 s |
| `e2e/preview-follow.e2e.mjs` | e2e | touch | 14 s |
| `e2e/preview-scroll.e2e.mjs` | e2e | touch | 59 s |
| `e2e/preview-zoom-chat.e2e.mjs` | e2e | touch | 16 s |
| `e2e/preview.e2e.mjs` | e2e | touch | 58 s |
| `e2e/shelf.e2e.mjs` | e2e | touch | 28 s |
| `test/carry-whole.test.mjs` | unitaire | always | - |
| `test/carry.test.mjs` | unitaire | always | - |
| `test/copy.test.mjs` | unitaire | always | - |
| `test/dataformat.test.mjs` | unitaire | always | - |
| `test/files-blocks.test.mjs` | unitaire | always | - |
| `test/files.test.mjs` | unitaire | always | - |
| `test/folders.test.mjs` | unitaire | always | - |
| `test/shelf-turns.test.mjs` | unitaire | always | - |
| `test/shelf.test.mjs` | unitaire | always | - |

## Courrier et contacts

Ce que c'est : Courrier et contacts

Source (7 fichiers) : `server/mail*.mjs`, `server/imap.mjs`, `server/contactview.mjs`, `web/mail-view.js`

- `server/contactview.mjs`
- `server/imap.mjs`
- `server/mailbox.mjs`
- `server/mailproviders.mjs`
- `server/mailref.mjs`
- `server/mailview.mjs`
- `web/mail-view.js`

Tests : 7 unitaires, 5 e2e (environ 42 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/contactview.e2e.mjs` | e2e | touch | 5 s |
| `e2e/mail-ref.e2e.mjs` | e2e | touch | 16 s |
| `e2e/mail-view.e2e.mjs` | e2e | touch | 8 s |
| `e2e/mailbox.e2e.mjs` | e2e | touch | 7 s |
| `e2e/mailview.e2e.mjs` | e2e | touch | 6 s |
| `test/contactview.test.mjs` | unitaire | always | - |
| `test/imap.test.mjs` | unitaire | always | - |
| `test/mail-oauth.test.mjs` | unitaire | always | - |
| `test/mail-view.test.mjs` | unitaire | always | - |
| `test/mailbox.test.mjs` | unitaire | always | - |
| `test/mailref.test.mjs` | unitaire | always | - |
| `test/mailview.test.mjs` | unitaire | always | - |

## Git

Ce que c'est : Git

Source (7 fichiers) : `server/git*.mjs`, `deploy/git-read`, `web/gitgraph.js`

- `deploy/git-read`
- `server/gitaccess.mjs`
- `server/gitchecks.mjs`
- `server/gitkeeper.mjs`
- `server/gitpush.mjs`
- `server/gitrunner.mjs`
- `web/gitgraph.js`

Tests : 6 unitaires, 1 e2e (environ 76 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/gitsend.e2e.mjs` | e2e | touch | 76 s |
| `test/gitaccess.test.mjs` | unitaire | always | - |
| `test/gitchecks.test.mjs` | unitaire | always | - |
| `test/gitgraph.test.mjs` | unitaire | always | - |
| `test/gitkeeper.test.mjs` | unitaire | always | - |
| `test/gitpush.test.mjs` | unitaire | always | - |
| `test/gitrunner.test.mjs` | unitaire | always | - |

## Outils et extension navigateur

Ce que c'est : Outils (Tether, MCP) et extension navigateur

Source (10 fichiers) : `server/tethers.mjs`, `server/tools.mjs`, `server/mcpx.mjs`, `server/catalog.mjs`, `server/features.mjs`, `server/guide.mjs`, `server/browsers.mjs`, `server/annotations.mjs`, `web/features.js`, `tools/extension-zips.mjs`

- `server/annotations.mjs`
- `server/browsers.mjs`
- `server/catalog.mjs`
- `server/features.mjs`
- `server/guide.mjs`
- `server/mcpx.mjs`
- `server/tethers.mjs`
- `server/tools.mjs`
- `tools/extension-zips.mjs`
- `web/features.js`

Tests : 18 unitaires, 5 e2e (environ 1,6 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/browser.e2e.mjs` | e2e | touch | 14 s |
| `e2e/mcp.e2e.mjs` | e2e | touch | 9 s |
| `e2e/switch-ai.e2e.mjs` | e2e | touch | 26 s |
| `e2e/switch-speed.e2e.mjs` | e2e | touch | 28 s |
| `e2e/switching.e2e.mjs` | e2e | touch | 18 s |
| `test/annotations.test.mjs` | unitaire | always | - |
| `test/browsers.test.mjs` | unitaire | always | - |
| `test/catalog.test.mjs` | unitaire | always | - |
| `test/features.test.mjs` | unitaire | always | - |
| `test/guichet.test.mjs` | unitaire | always | - |
| `test/guide.test.mjs` | unitaire | always | - |
| `test/mcpx.test.mjs` | unitaire | always | - |
| `test/switch-tool.test.mjs` | unitaire | always | - |
| `test/tether-device.test.mjs` | unitaire | always | - |
| `test/tether-files-folder.test.mjs` | unitaire | always | - |
| `test/tether-gdrive.test.mjs` | unitaire | always | - |
| `test/tether-lease.test.mjs` | unitaire | always | - |
| `test/tether-mail.test.mjs` | unitaire | always | - |
| `test/tether-msfiles.test.mjs` | unitaire | always | - |
| `test/tether-notices.test.mjs` | unitaire | always | - |
| `test/tether-result.test.mjs` | unitaire | always | - |
| `test/tether-rooms.test.mjs` | unitaire | always | - |
| `test/tools.test.mjs` | unitaire | always | - |

## Relais et réseau

Ce que c'est : Relais, tunnel, certificat, adresse

Source (11 fichiers) : `relay/**`, `server/relayjoin.mjs`, `server/network.mjs`, `server/certificate.mjs`, `deploy/tunnel.mjs`, `deploy/online.mjs`, `deploy/caddyfile.mjs`, `deploy/clavarium-tunnel`, `deploy/relay.sh`

- `deploy/caddyfile.mjs`
- `deploy/clavarium-tunnel`
- `deploy/online.mjs`
- `deploy/relay.sh`
- `deploy/tunnel.mjs`
- `relay/README.md`
- `relay/clavarium-relay`
- `relay/package.json`
- `server/certificate.mjs`
- `server/network.mjs`
- `server/relayjoin.mjs`

Tests : 7 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `test/certificate.test.mjs` | unitaire | always | - |
| `test/network.test.mjs` | unitaire | always | - |
| `test/online.test.mjs` | unitaire | always | - |
| `test/relay-router.test.mjs` | unitaire | always | - |
| `test/relay.test.mjs` | unitaire | always | - |
| `test/relayjoin.test.mjs` | unitaire | always | - |
| `test/tunnel.test.mjs` | unitaire | always | - |

## Serveur de base

Ce que c'est : API, stockage, santé, journaux

Source (34 fichiers) : `server/main.mjs`, `server/devicesgone.mjs`, `server/api.mjs`, `server/store.mjs`, `server/smoke.mjs`, `server/health*.mjs`, `server/dockets.mjs`, `server/jobs.mjs`, `server/bridge.mjs`, `server/serverlogs.mjs`, `server/resources.mjs`, `server/history.mjs`, `server/linkguard.mjs`, `server/alerts.mjs`, `server/shortcuts.mjs`, `server/capacity.mjs`, `hooks/**`, `tools/check-*.mjs`, `tools/test-*.mjs`, `tools/test-manifest.json`, `tools/try-agents.mjs`

Tests : 12 unitaires, 1 e2e (environ 1,7 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/server.e2e.mjs` | e2e | touch | 1,7 min |
| `test/alerts.test.mjs` | unitaire | always | - |
| `test/bridge.test.mjs` | unitaire | always | - |
| `test/dockets.test.mjs` | unitaire | always | - |
| `test/health.test.mjs` | unitaire | always | - |
| `test/healthdocket.test.mjs` | unitaire | always | - |
| `test/healthreact.test.mjs` | unitaire | always | - |
| `test/history.test.mjs` | unitaire | always | - |
| `test/linkguard.test.mjs` | unitaire | always | - |
| `test/resources.test.mjs` | unitaire | always | - |
| `test/serverlogs.test.mjs` | unitaire | always | - |
| `test/shortcuts.test.mjs` | unitaire | always | - |
| `test/testlevels.test.mjs` | unitaire | always | - |

## Page web en général

Ce que c'est : Page web en général (écrans communs, styles)

Source (13 fichiers) : `server/settingswords.mjs`, `web/app.js`, `web/style.css`, `web/index.html`, `web/kit.js`, `web/icons.js`, `web/links.js`, `web/desk.js`, `web/view-morph.js`, `web/manifest.webmanifest`, `web/vendor/**`

Tests : 4 unitaires, 17 e2e (environ 8,8 min)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `e2e/bureau.e2e.mjs` | e2e | touch | 12 s |
| `e2e/header-phone.e2e.mjs` | e2e | touch | 7 s |
| `e2e/keyboard-seen.e2e.mjs` | e2e | touch | 29 s |
| `e2e/navigation.e2e.mjs` | e2e | always | 35 s |
| `e2e/no-shift.e2e.mjs` | e2e | touch | 47 s |
| `e2e/offline-shared.e2e.mjs` | e2e | touch | 8 s |
| `e2e/places.e2e.mjs` | e2e | touch | 16 s |
| `e2e/progress.e2e.mjs` | e2e | touch | 35 s |
| `e2e/screen.e2e.mjs` | e2e | touch | 40 s |
| `e2e/settings-tab.e2e.mjs` | e2e | always | 8 s |
| `e2e/simple.e2e.mjs` | e2e | always | 14 s |
| `e2e/tap.e2e.mjs` | e2e | touch | 12 s |
| `e2e/tosend-under-way.e2e.mjs` | e2e | touch | 40 s |
| `e2e/tosend.e2e.mjs` | e2e | touch | 41 s |
| `e2e/touch.e2e.mjs` | e2e | touch | 2,1 min |
| `e2e/where.e2e.mjs` | e2e | touch | 22 s |
| `e2e/work.e2e.mjs` | e2e | touch | 36 s |
| `test/code-lang.test.mjs` | unitaire | always | - |
| `test/icons.test.mjs` | unitaire | always | - |
| `test/seen-size.test.mjs` | unitaire | always | - |
| `test/seen.test.mjs` | unitaire | always | - |

## Site public

Ce que c'est : Site public et tutoriels

Source (195 fichiers) : `docs/**`, `tools/site/**`, `tools/video/**`

Tests : 2 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `test/site.test.mjs` | unitaire | always | - |
| `test/tutorials.test.mjs` | unitaire | always | - |

## Recette

Ce que c'est : Recette (acceptance)

Source (4 fichiers) : `acceptance/**`

- `acceptance/README.md`
- `acceptance/claude-for-chrome.md`
- `acceptance/phone.md`
- `acceptance/run.mjs`

Tests : 1 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée estimée |
|---|---|---|---|
| `test/acceptance.test.mjs` | unitaire | always | - |
