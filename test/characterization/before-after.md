# API before / after (1475 rows, 57 differ)

## Administrators: 5 rows differ

| row | before | after |
|---|---|---|
| POST /api/boxes/<id>/move -> mine (its owner not given it) \| admin | 409 error | 200 ok ok=true |
| POST /api/conversations/<name>/resources @mine \| admin | 409 error | 200 ok,reach,resources[2] ok=true |
| POST /api/conversations/<name>/secrets @mine \| admin | 409 error | 200 ok,reach,secrets[1] ok=true |
| POST /api/rooms (mine and the voice box, its owner not given it) \| admin | 409 error | 201 at,host,id,members[3],name,perHour,perHourSet |
| POST /api/tether/level -> conversation:mine (its owner not given it) \| admin | 400 error | 200 level,rules[0] |

## Members, API keys, anonymous: 52 rows differ

| row | before | after |
|---|---|---|
| GET /api/boxes \| nothing | 403 error | 200 array:0 |
| GET /api/boxes \| owner | 403 error | 200 array:1 |
| GET /api/boxes \| reader | 403 error | 200 array:0 |
| GET /api/boxes \| writer | 403 error | 200 array:0 |
| GET /api/boxes/<id>/wake \| owner | 403 error | 200 cutoff,false,falsePerDay,improveAsked,kept,missed,missedPerDay,mode,model,modelProblem,near,oldest,real,tuning,wakeModel |
| GET /api/files?r=work&c=mine (owner narrowed to the chat) \| owner | 404 error | 403 error |
| GET /api/rooms \| nothing | 403 error | 200 array:0 |
| GET /api/rooms \| owner | 403 error | 200 array:0 |
| GET /api/rooms \| reader | 403 error | 200 array:0 |
| GET /api/rooms \| writer | 403 error | 200 array:0 |
| GET /api/tether \| nothing | 403 error | 200 approvals[0],changes,given,targets[0] |
| GET /api/tether \| owner | 403 error | 200 approvals[0],changes,given,targets[2] |
| GET /api/tether \| reader | 403 error | 200 approvals[0],changes,given,targets[0] |
| GET /api/tether \| writer | 403 error | 200 approvals[0],changes,given,targets[0] |
| GET /m/api/me \| reader | 200 chat,conversations[1],name,phase,quota,resources[1],shared[0],terminal,toolLabel,used,voiceMark,work | 200 chat,conversations[1],name,phase,quota,resources[1],shared[1],terminal,toolLabel,used,voiceMark,work |
| GET /m/api/me \| writer | 200 chat,conversations[1],name,phase,quota,resources[1],shared[0],terminal,toolLabel,used,voiceMark,work | 200 chat,conversations[1],name,phase,quota,resources[1],shared[1],terminal,toolLabel,used,voiceMark,work |
| POST /api/binder \| nothing | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| owner | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| reader | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| writer | 403 error | 200 data[0],ok,text ok=true |
| POST /api/boxes/<id>/alert \| owner | 403 error | 409 error |
| POST /api/boxes/<id>/move -> mine \| owner | 403 error | 200 ok ok=true |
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
| POST /api/ext/v1/rooms/<id>/messages (key: the room, not its AI) \| apikey | 201 notReached[1],ok ok=true | 403 error |
| POST /api/tether/level -> conversation:mine \| owner | 403 error | 200 level,rules[0] |
| POST /api/tether/remove-target \| owner | 403 error | 200 id |

## Why each difference (the owner's model, CONVENTIONS.md "Access: ONE check")

Administrators -- every other administrator row is identical (each runs on a bench of its own):
- A key or a folder attached to a member's own conversation, a Tether access given to it, a voice box moved to it, a
  room holding it with a voice box -- its owner not given them (409/400 -> 200/201): the ceiling ("give it to them
  first") is gone; confirmed by the owner. What a conversation's AI reaches through them is out of scope.
- Unchanged on purpose: while the file of who owns what cannot be read, no key is delivered to a member's
  conversation (fail closed), as before.

Members:
- GET /api/rooms, /api/tether, /api/boxes and POST /api/binder (403 -> 200): the same routes serve a member what it
  may see; the owner member sees the voice box and the access it owns.
- Owner of the voice box: rename, place, revoke, its tests, its Wi-Fi, its wake word, moving it to its own
  conversation (403 -> 200, or 400/409 where the dummy body or the offline box answers): its owner manages it.
- Owner of the Tether access: given to its own conversation, removed (403 -> 200).
- Writer on family, owner on mine: chat name, health seen, chat on/off, attaching a folder or a key it may use
  (403 -> 200): settings and links need w on the conversation, whoever owns it.
- Writer on family, owner on mine: pin, react, split (403 -> 409/400): no longer refused by a role.
- Its older page, /m/api/me: the folders it may read are listed among its own (shared[0] -> shared[1]).
- An owner whose line an administrator narrowed to the chat: no Files of its work (404 -> 403) -- its line is exactly
  what the administrator left (POSIX: the owner class is its own bits); confirmed by the owner.
- Its older page, a chat-only member: the pictures and files its chat shows open as before (no difference).

API keys:
- A key given a room but not its host AI's conversation, posting without naming an AI (201 -> 403): the words go into
  the host's conversation, which needs talk on it (w); with talk on the host's conversation, as before.

## Going back to the release before (beta.16)

What beta.16 does with what this release allowed:
- An attachment past its conversation owner's rights (a key, a folder on a member's conversation, made by an
  administrator, or by a member who may write in a conversation it does not own): beta.16 says it once (an alert at
  its start) and takes it off at its next change of access (its ceiling), as it always did. This release cannot keep
  a mirror beta.16 would accept: beta.16 accepts such an attachment only if the owner has the thing, and giving the
  owner the thing would be a gift nobody made. Going forward again does not bring it back; it is attached again by
  hand. Its marker for a full reconcile at start is removed by this release, so going back never cuts at once.
- Lists: Binder keeps its own lines (read by beta.16); the table's extra lines are ignored by it. A list deleted under
  beta.16 loses its owner and its lines at the next start of this release; a list made again under the same id is
  another one (its creation stamp).
