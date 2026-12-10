# API before / after (1456 rows, 48 differ)

## Administrators: 2 rows differ

| row | before | after |
|---|---|---|
| POST /api/conversations/<name>/resources @mine \| admin | 409 error | 200 ok,reach,resources[2] ok=true |
| POST /api/conversations/<name>/secrets @mine \| admin | 409 error | 200 ok,reach,secrets[1] ok=true |

## Members, API keys, anonymous: 46 rows differ

| row | before | after |
|---|---|---|
| GET /api/boxes \| nothing | 403 error | 200 array:0 |
| GET /api/boxes \| owner | 403 error | 200 array:1 |
| GET /api/boxes \| reader | 403 error | 200 array:0 |
| GET /api/boxes \| writer | 403 error | 200 array:0 |
| GET /api/boxes/<id>/wake \| owner | 403 error | 200 cutoff,false,falsePerDay,improveAsked,kept,missed,missedPerDay,mode,model,modelProblem,near,oldest,real,tuning,wakeModel |
| GET /api/rooms \| nothing | 403 error | 200 array:0 |
| GET /api/rooms \| owner | 403 error | 200 array:0 |
| GET /api/rooms \| reader | 403 error | 200 array:0 |
| GET /api/rooms \| writer | 403 error | 200 array:0 |
| GET /api/tether \| nothing | 403 error | 200 approvals[0],changes,given,targets[0] |
| GET /api/tether \| owner | 403 error | 200 approvals[0],changes,given,targets[2] |
| GET /api/tether \| reader | 403 error | 200 approvals[0],changes,given,targets[0] |
| GET /api/tether \| writer | 403 error | 200 approvals[0],changes,given,targets[0] |
| POST /api/binder \| nothing | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| owner | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| reader | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| writer | 403 error | 200 data[0],ok,text ok=true |
| POST /api/boxes/<id>/alert \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/place \| owner | 403 error | 200 ok ok=true |
| POST /api/boxes/<id>/reboot \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/rename \| owner | 403 error | 200 ok ok=true |
| POST /api/boxes/<id>/revoke \| owner | 403 error | 200 ok ok=true |
| POST /api/boxes/<id>/test-mic \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/test-result \| owner | 403 error | 200 state,text |
| POST /api/boxes/<id>/test-sound \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/volume \| owner | 403 error | 400 error |
| POST /api/boxes/<id>/wake-erase \| owner | 403 error | 200 cutoff,false,falsePerDay,improveAsked,kept,missed,missedPerDay,mode,model,modelProblem,near,oldest,real,tuning,wakeModel |
| POST /api/boxes/<id>/wake-mode \| owner | 403 error | 400 error |
| POST /api/boxes/<id>/wifi-forget \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/wifi-join \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/wifi-known \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/wifi-scan \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/zone \| owner | 403 error | 400 error |
| POST /api/conversations/<name>/chat-name @family \| writer | 403 error | 200 chatName,createdAt,memoryMb,name,phase,title,tool,work |
| POST /api/conversations/<name>/health/seen @family \| writer | 403 error | 200 object |
| POST /api/conversations/<name>/health/seen @mine \| owner | 403 error | 200 object |
| POST /api/conversations/<name>/resources @family \| writer | 403 error | 200 ok,resources[1] ok=true |
| POST /api/conversations/<name>/secrets @family \| writer | 403 error | 200 ok,secrets[1] ok=true |
| POST /api/conversations/<name>/talk @family \| writer | 403 error | 200 altered[0],files[0],messages[0],on,pins[0],possible,pulse,split,status,steps[0],tools,unread,waiting,wake |
| POST /api/conversations/<name>/talk/pin @family \| writer | 403 error | 409 error |
| POST /api/conversations/<name>/talk/pin @mine \| owner | 403 error | 409 error |
| POST /api/conversations/<name>/talk/react @family \| writer | 403 error | 409 error |
| POST /api/conversations/<name>/talk/react @mine \| owner | 403 error | 409 error |
| POST /api/conversations/<name>/talk/split @family \| writer | 403 error | 400 error |
| POST /api/conversations/<name>/talk/split @mine \| owner | 403 error | 400 error |
| POST /api/tether/remove-target \| owner | 403 error | 200 id |

## Why each difference (the owner's model, CONVENTIONS.md "Access: ONE check")

- Administrators, a key or a folder attached to a member's own conversation (409 -> 200): the sharing ceiling
  ("give it to them first") is gone -- confirmed by the owner. Every other administrator row is identical (each
  administrator row runs on a bench of its own).
- Members, GET /api/rooms, /api/tether, /api/boxes and POST /api/binder (403 -> 200): the same routes serve a member
  what it may see; the owner member sees the voice box and the access it owns (the box's own target included).
- Owner of the voice box: rename, place, revoke, its tests, its Wi-Fi, its wake word (403 -> 200, or 400/409 where
  the dummy body or the box being offline answers): its owner manages it.
- Owner of the Tether access: removed (403 -> 200): its owner manages it.
- Writer on family, owner on mine: chat name, health seen, chat on/off, attaching a folder or a key it may use
  (403 -> 200): a conversation's settings and links need w on it, whoever owns it.
- Writer on family, owner on mine: pin, react, split (403 -> 409/400): no longer refused by a role; w on the
  conversation lets them through to the handler, which answers on the (dummy) body.
- API keys: no difference in this fixture (a key's lines, conversations and lists, now read through the one
  component).
