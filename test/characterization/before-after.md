# API before / after (1306 rows, 22 differ)

## Administrators: 2 rows differ

| row | before | after |
|---|---|---|
| POST /api/conversations/<name>/resources @mine \| admin | 409 error | 200 ok,reach,resources[2] ok=true |
| POST /api/conversations/<name>/secrets @mine \| admin | 409 error | 200 ok,reach,secrets[1] ok=true |

## Members, API keys, anonymous: 20 rows differ

| row | before | after |
|---|---|---|
| GET /api/rooms \| nothing | 403 error | 200 array:0 |
| GET /api/rooms \| owner | 403 error | 200 array:0 |
| GET /api/rooms \| reader | 403 error | 200 array:0 |
| GET /api/rooms \| writer | 403 error | 200 array:0 |
| POST /api/binder \| nothing | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| owner | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| reader | 403 error | 200 data[0],ok,text ok=true |
| POST /api/binder \| writer | 403 error | 200 data[0],ok,text ok=true |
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

## Why each difference (the owner's model, CONVENTIONS.md "Access: ONE check")

- Administrators, a key or a folder attached to a member's own conversation (409 -> 200): the sharing ceiling
  ("give it to them first") is gone -- what a conversation's AI reaches through what is attached is out of scope.
- Members, GET /api/rooms and POST /api/binder (403 -> 200, empty here): the same routes now serve a member what it
  was given (owner's decision 2); nothing was given in this fixture, so the answers are empty.
- Writer on family, owner on mine: chat name, health seen, chat on/off, attaching a folder or a key it may use
  (403 -> 200): a conversation's settings and links need w on it, whoever owns it.
- Writer on family, owner on mine: pin, react, split (403 -> 409/400): no longer refused by a role; w on the
  conversation lets them through to the handler, which answers on the (dummy) body.
- API keys: no difference in this fixture (a key's own line, now read through the one component).
