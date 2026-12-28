# Carte des tests

En cas de doute : `npm run test:release` (tout, environ 1 h).

Fichier généré par `node tools/test-map.mjs` depuis la carte calculée `tools/test-coverage-map.json` (dernier commit vert 52d577e, 2026-12-28) : ne pas l'écrire à la main. Chaque test est rangé dans le domaine de la plupart des fichiers qu'il charge vraiment. Niveau : **toujours** (fumée, à chaque changement) ou **carte** (quand un fichier qu'il charge change). Voir `TESTS.md`.

## Boîtier vocal

Source (36 fichiers)

Tests : 47 unitaires, 52 e2e (environ 49,9 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/answerer.e2e.mjs` | e2e | carte | 37 s | 69 |
| `e2e/apikeys.e2e.mjs` | e2e | carte | 17 s | 69 |
| `e2e/backups.e2e.mjs` | e2e | carte | 1,7 min | 73 |
| `e2e/binders-nav.e2e.mjs` | e2e | carte | 38 s | 64 |
| `e2e/box-boot-image.e2e.mjs` | e2e | carte | 36 s | 70 |
| `e2e/box-cast.e2e.mjs` | e2e | carte | 9 s | 62 |
| `e2e/box-install.e2e.mjs` | e2e | carte | 34 s | 59 |
| `e2e/box-journal.e2e.mjs` | e2e | carte | 27 s | 63 |
| `e2e/box-one.e2e.mjs` | e2e | carte | 16,7 min | 80 |
| `e2e/box-page.e2e.mjs` | e2e | carte | 27 s | 66 |
| `e2e/box-sources.e2e.mjs` | e2e | carte | 1,6 min | 78 |
| `e2e/box-update.e2e.mjs` | e2e | carte | 29 s | 62 |
| `e2e/box-usb.e2e.mjs` | e2e | carte | 9 s | 58 |
| `e2e/box-wifi-journey.e2e.mjs` | e2e | carte | 2,2 min | 62 |
| `e2e/box-wifi.e2e.mjs` | e2e | carte | 46 s | 62 |
| `e2e/box-wizard.e2e.mjs` | e2e | carte | 46 s | 60 |
| `e2e/converse.e2e.mjs` | e2e | toujours | 30 s | 60 |
| `e2e/folders.e2e.mjs` | e2e | carte | 1,8 min | 73 |
| `e2e/french-accounts-perms.e2e.mjs` | e2e | carte | 4 s | 49 |
| `e2e/home-step.e2e.mjs` | e2e | toujours | 5 s | 19 |
| `e2e/install.e2e.mjs` | e2e | carte | 11 s | 67 |
| `e2e/jobs.e2e.mjs` | e2e | carte | 8 s | 67 |
| `e2e/list-fold.e2e.mjs` | e2e | carte | 3 s | 39 |
| `e2e/list-window.e2e.mjs` | e2e | carte | 23 s | 58 |
| `e2e/machine.e2e.mjs` | e2e | carte | 2,9 min | 78 |
| `e2e/map.e2e.mjs` | e2e | carte | 55 s | 77 |
| `e2e/member-515.e2e.mjs` | e2e | carte | 18 s | 75 |
| `e2e/meshcentral.e2e.mjs` | e2e | carte | 13 s | 68 |
| `e2e/nav-phone.e2e.mjs` | e2e | carte | 2 s | 15 |
| `e2e/no-shift.e2e.mjs` | e2e | carte | 49 s | 70 |
| `e2e/places.e2e.mjs` | e2e | carte | 21 s | 72 |
| `e2e/planning.e2e.mjs` | e2e | carte | 31 s | 59 |
| `e2e/preview-scroll.e2e.mjs` | e2e | carte | 53 s | 58 |
| `e2e/preview.e2e.mjs` | e2e | carte | 62 s | 73 |
| `e2e/progress.e2e.mjs` | e2e | carte | 34 s | 60 |
| `e2e/propose.e2e.mjs` | e2e | carte | 17 s | 63 |
| `e2e/quiet-alert.e2e.mjs` | e2e | carte | 38 s | 58 |
| `e2e/screen.e2e.mjs` | e2e | carte | 44 s | 69 |
| `e2e/server.e2e.mjs` | e2e | carte | 1,7 min | 82 |
| `e2e/settings-four.e2e.mjs` | e2e | carte | 24 s | 70 |
| `e2e/shelf.e2e.mjs` | e2e | carte | 30 s | 67 |
| `e2e/speak.e2e.mjs` | e2e | carte | 44 s | 72 |
| `e2e/switch-ai.e2e.mjs` | e2e | carte | 24 s | 58 |
| `e2e/talk-fold.e2e.mjs` | e2e | carte | 36 s | 58 |
| `e2e/talk.e2e.mjs` | e2e | carte | 33 s | 72 |
| `e2e/tasks.e2e.mjs` | e2e | carte | 39 s | 62 |
| `e2e/timers.e2e.mjs` | e2e | carte | 49 s | 60 |
| `e2e/updates.e2e.mjs` | e2e | toujours | 4 s | 42 |
| `e2e/wake-mode.e2e.mjs` | e2e | carte | 10 s | 56 |
| `e2e/wake-words.e2e.mjs` | e2e | carte | 8 s | 73 |
| `e2e/wake.e2e.mjs` | e2e | carte | 81 s | 77 |
| `e2e/whats-new.e2e.mjs` | e2e | carte | 17 s | 68 |
| `test/agenda.test.mjs` | unitaire | carte | - | 16 |
| `test/api-attach.test.mjs` | unitaire | carte | - | 12 |
| `test/apikeys-act-manage.test.mjs` | unitaire | carte | - | 12 |
| `test/apikeys-rooms-boxes.test.mjs` | unitaire | carte | - | 13 |
| `test/box-cable.test.mjs` | unitaire | carte | - | 4 |
| `test/box-journal.test.mjs` | unitaire | carte | - | 9 |
| `test/box-one.test.mjs` | unitaire | carte | - | 10 |
| `test/box-ports.test.mjs` | unitaire | carte | - | 2 |
| `test/box-programs.test.mjs` | unitaire | carte | - | 10 |
| `test/box-settings.test.mjs` | unitaire | carte | - | 13 |
| `test/box-source-address.test.mjs` | unitaire | carte | - | 4 |
| `test/box-sources.test.mjs` | unitaire | carte | - | 9 |
| `test/box-step.test.mjs` | unitaire | carte | - | 2 |
| `test/box-update.test.mjs` | unitaire | carte | - | 10 |
| `test/box-usb.test.mjs` | unitaire | carte | - | 4 |
| `test/box-wifi.test.mjs` | unitaire | carte | - | 9 |
| `test/boxcollect.test.mjs` | unitaire | carte | - | 8 |
| `test/boxes-cast.test.mjs` | unitaire | carte | - | 7 |
| `test/boxes.test.mjs` | unitaire | carte | - | 12 |
| `test/capacity.test.mjs` | unitaire | carte | - | 6 |
| `test/contactview.test.mjs` | unitaire | carte | - | 17 |
| `test/converse.test.mjs` | unitaire | carte | - | 8 |
| `test/dictation-engines.test.mjs` | unitaire | carte | - | 7 |
| `test/dockets.test.mjs` | unitaire | carte | - | 8 |
| `test/freshstart.test.mjs` | unitaire | carte | - | 3 |
| `test/history.test.mjs` | unitaire | carte | - | 12 |
| `test/host-program.test.mjs` | unitaire | carte | - | 5 |
| `test/machine-actions.test.mjs` | unitaire | carte | - | 16 |
| `test/machine.test.mjs` | unitaire | carte | - | 19 |
| `test/mailview.test.mjs` | unitaire | carte | - | 17 |
| `test/ownership-step2b.test.mjs` | unitaire | carte | - | 19 |
| `test/pocket.test.mjs` | unitaire | carte | - | 4 |
| `test/putback.test.mjs` | unitaire | carte | - | 7 |
| `test/real-tmux.test.mjs` | unitaire | carte | - | 27 |
| `test/relayjoin.test.mjs` | unitaire | carte | - | 5 |
| `test/speech.test.mjs` | unitaire | carte | - | 3 |
| `test/spoken.test.mjs` | unitaire | carte | - | 2 |
| `test/trial-fake-model.test.mjs` | unitaire | carte | - | 2 |
| `test/trial-wsl-layer.test.mjs` | unitaire | carte | - | 3 |
| `test/typeturn.test.mjs` | unitaire | carte | - | 5 |
| `test/voice-start.test.mjs` | unitaire | carte | - | 2 |
| `test/voice.test.mjs` | unitaire | carte | - | 8 |
| `test/wake-words.test.mjs` | unitaire | carte | - | 37 |
| `test/wake.test.mjs` | unitaire | carte | - | 29 |
| `test/wakelearn.test.mjs` | unitaire | carte | - | 9 |
| `test/watchdog.test.mjs` | unitaire | carte | - | 17 |
| `test/wifi.test.mjs` | unitaire | carte | - | 14 |

## Chat et conversations

Source (7 fichiers)

- `server/answerer.mjs`
- `server/conversations.mjs`
- `server/converse.mjs`
- `server/parley.mjs`
- `server/rooms.mjs`
- `server/typeturn.mjs`
- `web/chatdock.js`

Tests : 22 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/answerer.test.mjs` | unitaire | carte | - | 6 |
| `test/bundle.test.mjs` | unitaire | carte | - | 4 |
| `test/carry-whole.test.mjs` | unitaire | carte | - | 7 |
| `test/carry.test.mjs` | unitaire | carte | - | 7 |
| `test/chatdock.test.mjs` | unitaire | carte | - | 4 |
| `test/files-blocks.test.mjs` | unitaire | carte | - | 5 |
| `test/files.test.mjs` | unitaire | carte | - | 8 |
| `test/folders.test.mjs` | unitaire | carte | - | 7 |
| `test/gitrunner.test.mjs` | unitaire | carte | - | 6 |
| `test/imap.test.mjs` | unitaire | carte | - | 4 |
| `test/machinesdisks.test.mjs` | unitaire | carte | - | 4 |
| `test/machinesmove.test.mjs` | unitaire | carte | - | 4 |
| `test/meshcentral.test.mjs` | unitaire | carte | - | 4 |
| `test/rooms.test.mjs` | unitaire | carte | - | 8 |
| `test/serverlogs.test.mjs` | unitaire | carte | - | 4 |
| `test/shelf-turns.test.mjs` | unitaire | carte | - | 7 |
| `test/shelf.test.mjs` | unitaire | carte | - | 6 |
| `test/signinhelp.test.mjs` | unitaire | carte | - | 11 |
| `test/tags.test.mjs` | unitaire | carte | - | 4 |
| `test/talk-window.test.mjs` | unitaire | carte | - | 14 |
| `test/talk.test.mjs` | unitaire | carte | - | 15 |
| `test/wakeups.test.mjs` | unitaire | carte | - | 6 |

## Minuteurs et rappels

Source (2 fichiers)

- `web/timerchat.js`
- `web/timers.js`

Tests : 1 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/timerchat.test.mjs` | unitaire | carte | - | 7 |

## Machines et terminal

Source (14 fichiers)

Tests : 13 unitaires, 8 e2e (environ 2,4 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/copy-wizard.e2e.mjs` | e2e | carte | 13 s | 57 |
| `e2e/fresh-start.e2e.mjs` | e2e | carte | 16 s | 56 |
| `e2e/history.e2e.mjs` | e2e | carte | 16 s | 56 |
| `e2e/names.e2e.mjs` | e2e | carte | 30 s | 57 |
| `e2e/offline-shared.e2e.mjs` | e2e | carte | 11 s | 56 |
| `e2e/settings-tab.e2e.mjs` | e2e | toujours | 9 s | 57 |
| `e2e/where.e2e.mjs` | e2e | carte | 28 s | 56 |
| `e2e/worksize.e2e.mjs` | e2e | carte | 18 s | 56 |
| `test/backups-api.test.mjs` | unitaire | carte | - | 7 |
| `test/beat.test.mjs` | unitaire | carte | - | 9 |
| `test/copy.test.mjs` | unitaire | carte | - | 9 |
| `test/hosttally.test.mjs` | unitaire | carte | - | 3 |
| `test/machinelist.test.mjs` | unitaire | carte | - | 19 |
| `test/multipass-refresh.test.mjs` | unitaire | carte | - | 2 |
| `test/shared-machine.test.mjs` | unitaire | carte | - | 9 |
| `test/sshmachine.test.mjs` | unitaire | carte | - | 12 |
| `test/switch-tool.test.mjs` | unitaire | carte | - | 10 |
| `test/tmux.test.mjs` | unitaire | carte | - | 3 |
| `test/vm-trim.test.mjs` | unitaire | carte | - | 3 |
| `test/vm.test.mjs` | unitaire | carte | - | 3 |
| `test/vmwatch.test.mjs` | unitaire | carte | - | 2 |

## Mises à jour et installation

Source (39 fichiers)

Tests : 42 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/access-gate.test.mjs` | unitaire | carte | - | 138 |
| `test/access-overview.test.mjs` | unitaire | carte | - | 133 |
| `test/apikeys.test.mjs` | unitaire | carte | - | 130 |
| `test/backup-programs.test.mjs` | unitaire | carte | - | 5 |
| `test/backups.test.mjs` | unitaire | carte | - | 6 |
| `test/cast-e2e.test.mjs` | unitaire | carte | - | 133 |
| `test/check-pins.test.mjs` | unitaire | carte | - | 2 |
| `test/conversations.test.mjs` | unitaire | carte | - | 18 |
| `test/doctor.test.mjs` | unitaire | carte | - | 4 |
| `test/gate.test.mjs` | unitaire | carte | - | 132 |
| `test/guichet.test.mjs` | unitaire | carte | - | 2 |
| `test/guide.test.mjs` | unitaire | carte | - | 36 |
| `test/install.test.mjs` | unitaire | carte | - | 5 |
| `test/launch.test.mjs` | unitaire | carte | - | 26 |
| `test/maintenance.test.mjs` | unitaire | carte | - | 132 |
| `test/member-api.test.mjs` | unitaire | carte | - | 134 |
| `test/member-binder.test.mjs` | unitaire | carte | - | 131 |
| `test/member-boxes.test.mjs` | unitaire | carte | - | 133 |
| `test/member-mail.test.mjs` | unitaire | carte | - | 136 |
| `test/member-own.test.mjs` | unitaire | carte | - | 132 |
| `test/member-paths.test.mjs` | unitaire | carte | - | 134 |
| `test/member-room.test.mjs` | unitaire | carte | - | 132 |
| `test/member-rooms.test.mjs` | unitaire | carte | - | 132 |
| `test/member-tether-acts.test.mjs` | unitaire | carte | - | 134 |
| `test/members.test.mjs` | unitaire | carte | - | 176 |
| `test/pageversion.test.mjs` | unitaire | carte | - | 2 |
| `test/planning-api.test.mjs` | unitaire | carte | - | 131 |
| `test/proposals.test.mjs` | unitaire | carte | - | 130 |
| `test/removal.test.mjs` | unitaire | carte | - | 136 |
| `test/retention.test.mjs` | unitaire | carte | - | 131 |
| `test/setup.test.mjs` | unitaire | carte | - | 134 |
| `test/signin-code.test.mjs` | unitaire | carte | - | 131 |
| `test/timers-api.test.mjs` | unitaire | carte | - | 131 |
| `test/toolbox.test.mjs` | unitaire | carte | - | 30 |
| `test/tools-host.test.mjs` | unitaire | carte | - | 3 |
| `test/tools.test.mjs` | unitaire | carte | - | 5 |
| `test/updater.test.mjs` | unitaire | carte | - | 8 |
| `test/updateswhen.test.mjs` | unitaire | carte | - | 4 |
| `test/vendor-missing-file.test.mjs` | unitaire | carte | - | 129 |
| `test/voice-speak.test.mjs` | unitaire | carte | - | 131 |
| `test/voice-wake.test.mjs` | unitaire | carte | - | 132 |
| `test/worksize.test.mjs` | unitaire | carte | - | 133 |

## Accès et comptes

Source (23 fichiers)

Tests : 35 unitaires, 44 e2e (environ 20,4 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/access-why-fold.e2e.mjs` | e2e | carte | 4 s | 30 |
| `e2e/agenda.e2e.mjs` | e2e | carte | 21 s | 30 |
| `e2e/asset-groups.e2e.mjs` | e2e | carte | 13 s | 60 |
| `e2e/binder-tabs.e2e.mjs` | e2e | carte | 12 s | 59 |
| `e2e/browser.e2e.mjs` | e2e | carte | 16 s | 61 |
| `e2e/chat-names.e2e.mjs` | e2e | carte | 25 s | 62 |
| `e2e/chat-timers.e2e.mjs` | e2e | carte | 78 s | 57 |
| `e2e/contactview.e2e.mjs` | e2e | carte | 6 s | 26 |
| `e2e/conversation.e2e.mjs` | e2e | carte | 82 s | 63 |
| `e2e/demandes.e2e.mjs` | e2e | carte | 32 s | 64 |
| `e2e/editor-annotepage.e2e.mjs` | e2e | carte | 66 s | 61 |
| `e2e/editor-boxes.e2e.mjs` | e2e | carte | 14 s | 60 |
| `e2e/files-folder.e2e.mjs` | e2e | carte | 18 s | 25 |
| `e2e/google-files.e2e.mjs` | e2e | carte | 39 s | 31 |
| `e2e/hands.e2e.mjs` | e2e | carte | 1,8 min | 84 |
| `e2e/list-chip-whose.e2e.mjs` | e2e | carte | 11 s | 61 |
| `e2e/lists.e2e.mjs` | e2e | carte | 33 s | 58 |
| `e2e/mailbox.e2e.mjs` | e2e | carte | 8 s | 60 |
| `e2e/mailview.e2e.mjs` | e2e | carte | 6 s | 27 |
| `e2e/mcp-oauth.e2e.mjs` | e2e | carte | 4 s | 30 |
| `e2e/mcp.e2e.mjs` | e2e | carte | 11 s | 65 |
| `e2e/member-assets.e2e.mjs` | e2e | carte | 12 s | 63 |
| `e2e/member-chat-only.e2e.mjs` | e2e | carte | 38 s | 60 |
| `e2e/member-lists.e2e.mjs` | e2e | carte | 29 s | 61 |
| `e2e/member-open.e2e.mjs` | e2e | carte | 10 s | 60 |
| `e2e/member-own.e2e.mjs` | e2e | carte | 38 s | 65 |
| `e2e/member-uses.e2e.mjs` | e2e | carte | 21 s | 61 |
| `e2e/members.e2e.mjs` | e2e | carte | 15 s | 66 |
| `e2e/microsoft-files.e2e.mjs` | e2e | carte | 12 s | 26 |
| `e2e/nextcloud-connect.e2e.mjs` | e2e | carte | 21 s | 29 |
| `e2e/one-conversation.e2e.mjs` | e2e | carte | 24 s | 61 |
| `e2e/preview-zoom-chat.e2e.mjs` | e2e | carte | 17 s | 60 |
| `e2e/secrets.e2e.mjs` | e2e | carte | 57 s | 62 |
| `e2e/signin-code.e2e.mjs` | e2e | toujours | 29 s | 60 |
| `e2e/ssh-machine.e2e.mjs` | e2e | carte | 3 s | 32 |
| `e2e/ssh-share.e2e.mjs` | e2e | carte | 24 s | 64 |
| `e2e/switch-speed.e2e.mjs` | e2e | carte | 31 s | 57 |
| `e2e/switching.e2e.mjs` | e2e | carte | 20 s | 58 |
| `e2e/tags-page.e2e.mjs` | e2e | carte | 1,6 min | 59 |
| `e2e/talk-kept.e2e.mjs` | e2e | carte | 15 s | 59 |
| `e2e/tap.e2e.mjs` | e2e | carte | 13 s | 58 |
| `e2e/terminal-two.e2e.mjs` | e2e | carte | 13 s | 59 |
| `e2e/topbar-views.e2e.mjs` | e2e | carte | 18 s | 63 |
| `e2e/wake-typing.e2e.mjs` | e2e | carte | 65 s | 56 |
| `test/access-posix.test.mjs` | unitaire | carte | - | 7 |
| `test/accessboard.test.mjs` | unitaire | carte | - | 3 |
| `test/accounts.test.mjs` | unitaire | carte | - | 10 |
| `test/annotations.test.mjs` | unitaire | carte | - | 5 |
| `test/api-rooms-give.test.mjs` | unitaire | carte | - | 15 |
| `test/apikeys-binders-reminders.test.mjs` | unitaire | carte | - | 13 |
| `test/apikeys-jobs.test.mjs` | unitaire | carte | - | 10 |
| `test/bridge.test.mjs` | unitaire | carte | - | 6 |
| `test/byhand.test.mjs` | unitaire | carte | - | 4 |
| `test/grants.test.mjs` | unitaire | carte | - | 5 |
| `test/groups.test.mjs` | unitaire | carte | - | 14 |
| `test/line-words.test.mjs` | unitaire | carte | - | 127 |
| `test/mail-oauth.test.mjs` | unitaire | carte | - | 6 |
| `test/mailbox.test.mjs` | unitaire | carte | - | 11 |
| `test/mcpoauth.test.mjs` | unitaire | carte | - | 22 |
| `test/mcpx.test.mjs` | unitaire | carte | - | 20 |
| `test/names.test.mjs` | unitaire | carte | - | 2 |
| `test/oauth.test.mjs` | unitaire | carte | - | 2 |
| `test/oidc.test.mjs` | unitaire | carte | - | 2 |
| `test/operators.test.mjs` | unitaire | carte | - | 2 |
| `test/ownership-step2.test.mjs` | unitaire | carte | - | 7 |
| `test/ownership-through.test.mjs` | unitaire | carte | - | 6 |
| `test/ownership.test.mjs` | unitaire | carte | - | 15 |
| `test/profile.test.mjs` | unitaire | carte | - | 3 |
| `test/seats.test.mjs` | unitaire | carte | - | 2 |
| `test/secret-scan.test.mjs` | unitaire | carte | - | 2 |
| `test/secrets.test.mjs` | unitaire | carte | - | 17 |
| `test/settings-four.test.mjs` | unitaire | carte | - | 110 |
| `test/signin.test.mjs` | unitaire | carte | - | 7 |
| `test/team.test.mjs` | unitaire | carte | - | 6 |
| `test/tether-files-folder.test.mjs` | unitaire | carte | - | 14 |
| `test/tether-gdrive.test.mjs` | unitaire | carte | - | 15 |
| `test/tether-mail.test.mjs` | unitaire | carte | - | 15 |
| `test/tether-msfiles.test.mjs` | unitaire | carte | - | 15 |
| `test/vmstate.test.mjs` | unitaire | carte | - | 5 |

## Planning et agenda

Source (4 fichiers)

- `server/events.mjs`
- `server/planning.mjs`
- `server/plantools.mjs`
- `web/planning.js`

Tests : 2 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/events.test.mjs` | unitaire | carte | - | 2 |
| `test/planning.test.mjs` | unitaire | carte | - | 11 |

## Classeurs et fiches

Source (4 fichiers)

- `server/binders.mjs`
- `server/demandes.mjs`
- `server/proposals.mjs`
- `server/suggest.mjs`

Tests : 12 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/binder-reports.test.mjs` | unitaire | carte | - | 6 |
| `test/binders.test.mjs` | unitaire | carte | - | 2 |
| `test/browsers.test.mjs` | unitaire | carte | - | 17 |
| `test/demandes.test.mjs` | unitaire | carte | - | 7 |
| `test/member-tether.test.mjs` | unitaire | carte | - | 12 |
| `test/revive.test.mjs` | unitaire | carte | - | 6 |
| `test/sshconsole.test.mjs` | unitaire | carte | - | 9 |
| `test/suggest.test.mjs` | unitaire | carte | - | 3 |
| `test/tether-lease.test.mjs` | unitaire | carte | - | 9 |
| `test/tether-result.test.mjs` | unitaire | carte | - | 9 |
| `test/tether-rooms.test.mjs` | unitaire | carte | - | 12 |
| `test/usb-window.test.mjs` | unitaire | carte | - | 17 |

## Fichiers et aperçus

Source (9 fichiers)

- `server/assettypes.mjs`
- `server/carry.mjs`
- `server/dataformat.mjs`
- `server/files.mjs`
- `server/seen-size.mjs`
- `server/shelf.mjs`
- `web/code-lang.js`
- `web/prism-manual.js`
- `web/seen.js`

Tests : 4 unitaires, 18 e2e (environ 7,5 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/card-links.e2e.mjs` | e2e | carte | 15 s | 60 |
| `e2e/carry.e2e.mjs` | e2e | carte | 37 s | 58 |
| `e2e/code-colour.e2e.mjs` | e2e | carte | 10 s | 58 |
| `e2e/editor-asks.e2e.mjs` | e2e | carte | 10 s | 59 |
| `e2e/editor-follow.e2e.mjs` | e2e | carte | 17 s | 58 |
| `e2e/editor-gestures.e2e.mjs` | e2e | carte | 9 s | 58 |
| `e2e/editor-notes.e2e.mjs` | e2e | carte | 9 s | 58 |
| `e2e/editor-place.e2e.mjs` | e2e | carte | 38 s | 62 |
| `e2e/editor-write.e2e.mjs` | e2e | carte | 26 s | 60 |
| `e2e/file-info.e2e.mjs` | e2e | carte | 10 s | 58 |
| `e2e/keyboard-seen.e2e.mjs` | e2e | carte | 28 s | 57 |
| `e2e/machine-fr.e2e.mjs` | e2e | carte | 24 s | 57 |
| `e2e/mail-view.e2e.mjs` | e2e | carte | 10 s | 57 |
| `e2e/markdown.e2e.mjs` | e2e | carte | 33 s | 60 |
| `e2e/preview-chat.e2e.mjs` | e2e | carte | 12 s | 59 |
| `e2e/preview-follow.e2e.mjs` | e2e | carte | 14 s | 58 |
| `e2e/simple.e2e.mjs` | e2e | toujours | 15 s | 56 |
| `e2e/touch.e2e.mjs` | e2e | carte | 2,2 min | 63 |
| `test/code-lang.test.mjs` | unitaire | carte | - | 3 |
| `test/dataformat.test.mjs` | unitaire | carte | - | 3 |
| `test/seen-size.test.mjs` | unitaire | carte | - | 2 |
| `test/seen.test.mjs` | unitaire | carte | - | 2 |

## Courrier et contacts

Source (7 fichiers)

- `server/contactview.mjs`
- `server/imap.mjs`
- `server/mailbox.mjs`
- `server/mailproviders.mjs`
- `server/mailref.mjs`
- `server/mailview.mjs`
- `web/mail-view.js`

Tests : 8 unitaires, 1 e2e (environ 18 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/mail-ref.e2e.mjs` | e2e | carte | 18 s | 64 |
| `test/api-rooms-shown.test.mjs` | unitaire | carte | - | 18 |
| `test/mail-view-bounded.test.mjs` | unitaire | carte | - | 2 |
| `test/mail-view-scan.test.mjs` | unitaire | carte | - | 2 |
| `test/mailref.test.mjs` | unitaire | carte | - | 15 |
| `test/mailview-scan.test.mjs` | unitaire | carte | - | 4 |
| `test/regex-guard.test.mjs` | unitaire | carte | - | 9 |
| `test/tether-device.test.mjs` | unitaire | carte | - | 8 |
| `test/tether-notices.test.mjs` | unitaire | carte | - | 8 |

## Git

Source (6 fichiers)

- `server/gitaccess.mjs`
- `server/gitchecks.mjs`
- `server/gitkeeper.mjs`
- `server/gitpush.mjs`
- `server/gitrunner.mjs`
- `web/gitgraph.js`

Tests : 6 unitaires, 10 e2e (environ 6,2 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/assets.e2e.mjs` | e2e | carte | 44 s | 66 |
| `e2e/bureau.e2e.mjs` | e2e | carte | 12 s | 61 |
| `e2e/gitsend.e2e.mjs` | e2e | carte | 1,6 min | 67 |
| `e2e/navigation.e2e.mjs` | e2e | toujours | 42 s | 78 |
| `e2e/private-git.e2e.mjs` | e2e | carte | 22 s | 78 |
| `e2e/rebuild.e2e.mjs` | e2e | carte | 16 s | 57 |
| `e2e/tosend-under-way.e2e.mjs` | e2e | carte | 38 s | 64 |
| `e2e/tosend.e2e.mjs` | e2e | carte | 42 s | 63 |
| `e2e/wakeups.e2e.mjs` | e2e | carte | 22 s | 61 |
| `e2e/work.e2e.mjs` | e2e | carte | 39 s | 63 |
| `test/gitaccess.test.mjs` | unitaire | carte | - | 14 |
| `test/gitchecks.test.mjs` | unitaire | carte | - | 4 |
| `test/gitgraph.test.mjs` | unitaire | carte | - | 2 |
| `test/gitkeeper.test.mjs` | unitaire | carte | - | 15 |
| `test/gitpush.test.mjs` | unitaire | carte | - | 10 |
| `test/runner-attack.test.mjs` | unitaire | carte | - | 12 |

## Outils et extension navigateur

Source (3 fichiers)

- `server/catalog.mjs`
- `server/features.mjs`
- `web/features.js`

Tests : 2 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/catalog.test.mjs` | unitaire | carte | - | 2 |
| `test/features.test.mjs` | unitaire | carte | - | 6 |

## Relais et réseau

Source (8 fichiers)

- `deploy/clavarium-tunnel`
- `deploy/online.mjs`
- `deploy/relay.sh`
- `deploy/tunnel.mjs`
- `relay/clavarium-relay`
- `relay/package.json`
- `server/certificate.mjs`
- `server/network.mjs`

Tests : 7 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/certificate.test.mjs` | unitaire | carte | - | 2 |
| `test/network.test.mjs` | unitaire | carte | - | 3 |
| `test/online.test.mjs` | unitaire | carte | - | 9 |
| `test/relay-program.test.mjs` | unitaire | carte | - | 3 |
| `test/relay-router.test.mjs` | unitaire | carte | - | 2 |
| `test/relay.test.mjs` | unitaire | carte | - | 2 |
| `test/tunnel.test.mjs` | unitaire | carte | - | 6 |

## Serveur de base

Source (18 fichiers)

Tests : 14 unitaires, 10 e2e (environ 2,5 min)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/ask-line.e2e.mjs` | e2e | carte | 18 s | 57 |
| `e2e/binder-scroll.e2e.mjs` | e2e | carte | 27 s | 55 |
| `e2e/chat-timers-ring-phone.e2e.mjs` | e2e | carte | 20 s | 56 |
| `e2e/editor-audit.e2e.mjs` | e2e | carte | 1 s | 1 |
| `e2e/editor-shots.e2e.mjs` | e2e | carte | 1 s | 1 |
| `e2e/header-phone.e2e.mjs` | e2e | carte | 7 s | 55 |
| `e2e/pins.e2e.mjs` | e2e | carte | 10 s | 56 |
| `e2e/talk-search.e2e.mjs` | e2e | carte | 26 s | 56 |
| `e2e/talk-window.e2e.mjs` | e2e | carte | 12 s | 56 |
| `e2e/topbar-title.e2e.mjs` | e2e | carte | 29 s | 56 |
| `test/alerts.test.mjs` | unitaire | carte | - | 5 |
| `test/health.test.mjs` | unitaire | carte | - | 6 |
| `test/healthdocket.test.mjs` | unitaire | carte | - | 7 |
| `test/healthreact.test.mjs` | unitaire | carte | - | 6 |
| `test/jobs.test.mjs` | unitaire | carte | - | 3 |
| `test/linkguard.test.mjs` | unitaire | carte | - | 5 |
| `test/resources.test.mjs` | unitaire | carte | - | 8 |
| `test/shortcuts.test.mjs` | unitaire | carte | - | 5 |
| `test/test-select-main.test.mjs` | unitaire | carte | - | 3 |
| `test/testcoverage.test.mjs` | unitaire | carte | - | 4 |
| `test/testlanes.test.mjs` | unitaire | carte | - | 2 |
| `test/testlevels.test.mjs` | unitaire | carte | - | 8 |
| `test/tether-vendor-routes.test.mjs` | unitaire | carte | - | 2 |
| `test/twolevels.test.mjs` | unitaire | carte | - | 8 |

## Page web en général

Source (11 fichiers)

- `server/settingswords.mjs`
- `web/app.js`
- `web/desk.js`
- `web/icons.js`
- `web/index.html`
- `web/kit.js`
- `web/links.js`
- `web/manifest.webmanifest`
- `web/style.css`
- `web/vendor/diff2html/LICENSE`
- `web/view-morph.js`

Tests : 15 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/access-ui-505.test.mjs` | unitaire | carte | - | 3 |
| `test/access-why-fold.test.mjs` | unitaire | carte | - | 3 |
| `test/ask-line.test.mjs` | unitaire | carte | - | 7 |
| `test/back-words.test.mjs` | unitaire | carte | - | 2 |
| `test/desktop.test.mjs` | unitaire | carte | - | 26 |
| `test/fr-ressources.test.mjs` | unitaire | carte | - | 2 |
| `test/icons.test.mjs` | unitaire | carte | - | 5 |
| `test/kit-guard.test.mjs` | unitaire | carte | - | 30 |
| `test/kit.test.mjs` | unitaire | carte | - | 24 |
| `test/mail-view.test.mjs` | unitaire | carte | - | 24 |
| `test/manifest.test.mjs` | unitaire | carte | - | 2 |
| `test/settingswords.test.mjs` | unitaire | carte | - | 4 |
| `test/tap-guard.test.mjs` | unitaire | carte | - | 30 |
| `test/timers.test.mjs` | unitaire | carte | - | 13 |
| `test/vendor.test.mjs` | unitaire | carte | - | 22 |

## Site public

Source (78 fichiers)

Tests : 2 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/site.test.mjs` | unitaire | carte | - | 83 |
| `test/tutorials.test.mjs` | unitaire | carte | - | 15 |

## Recette

Source (1 fichier)

- `acceptance/run.mjs`

Tests : 1 unitaires, 0 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `test/acceptance.test.mjs` | unitaire | carte | - | 2 |

## Divers

Source (0 fichier)

Tests : 8 unitaires, 1 e2e (environ 0 s)

| Fichier | Sorte | Niveau | Durée | Fichiers chargés |
|---|---|---|---|---|
| `e2e/runner-attack.e2e.mjs` | e2e | carte | 0 s | 0 |
| `test/appliance.test.mjs` | unitaire | carte | - | 1 |
| `test/backup.test.mjs` | unitaire | carte | - | 1 |
| `test/move-to-mnt.test.mjs` | unitaire | carte | - | 1 |
| `test/prepush.test.mjs` | unitaire | carte | - | 1 |
| `test/release-notes.test.mjs` | unitaire | carte | - | 2 |
| `test/trial-launcher.test.mjs` | unitaire | carte | - | 1 |
| `test/usb-window-client.test.mjs` | unitaire | carte | - | 2 |
| `test/wifi-host.test.mjs` | unitaire | carte | - | 2 |
