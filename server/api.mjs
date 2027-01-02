/* THE FEW THINGS THE PAGE ASKS FOR, as JSON.
 *
 *   GET  /api/tools
 *   GET  /api/conversations
 *                                                each with lists: {lists, waiting} (binders.mjs given) or null
 *   POST /api/conversations                 {name, tool, memoryMb?}
 *   POST /api/conversations/<name>/sleep
 *   POST /api/conversations/<name>/restart       a clean stop (by force if it hangs), then a start
 *   GET  /api/conversations/<name>/export[?all=1] its tool's state, or everything of it, one archive (#351)   POST .../import[?replaceWork=1&reminders=1]  put back (same tool)
 *   POST /api/conversations/<name>/machine       {memoryMb?, diskGb?, cpus?}: stopped, set, started again (202);
 *                                                asleep: checked and kept for its wake, as `sizeAtWake` (200)
 *   POST /api/conversations/<name>/machine       {action: start|stop|restart|sleep|force|force-now}: done on its machine,
 *                                                one at a time (force takes the place of any other; force-now: the next
 *                                                step of the one running) -> its state (202), as below
 *   POST /api/conversations/<name>/machine       {escalate: true|false}: a stop that hangs goes on to its qemu by itself (default) or asks
 *   POST /api/conversations/<name>/machine       {watchdog: {on?, delayMin?}}: mute or full that long, its machine is forced off and started, once
 *   GET  /api/conversations/<name>/machine       {action: {kind, since, until, steps: [{id, state, since, s}]} | null, report, limits, escalate, watchdog}
 *   POST /api/conversations/<name>/machine/cancel    the size kept for its wake, given up
 *   GET  /api/conversations/<name>/health        what was last seen of its machine
 *   POST /api/conversations/<name>/health        look now (never wakes a machine)
 *   POST /api/conversations/<name>/health/seen   what it says now no longer calls its owner (Needs you)
 *   POST /api/conversations/<name>/exit-report   why its tool ended: { now (read in its machine, if it runs), last (kept at its end) }
 *   POST /api/conversations/<name>/machine {machineMb}  in a shared machine: that machine's memory, all in it restarted
 *   POST /api/conversations/<name>/archive
 *   POST /api/binder/suggest                {id}: at most three quick actions for that card -> {actions: [{key, label, why, on, ask?}]}
 *   POST /api/mailboxes/<name>/live          {smtp, email?}: that mailbox connected live too (send, move...), its password reused
 *   POST /api/conversations/<name>/erase         {confirm: <its name>}: deleted for good -- its machine and its work files
 *   POST /api/conversations/<name>/into-machine  {machine, machineMb?}: moved into a shared machine (#221), its tool's state along (202);
 *                                                {} (no machine): out of its shared machine, into one of its own (15-11)
 *   POST /api/conversations/<name>/copy          {title?, machine?, machineMb?, reminders?}: a copy -- its work, its tool's state, its accesses (its reminders and wake-ups when asked); it untouched (202)
 *   POST /api/conversations/<name>/rebuild       {reset?, confirm?}: built again; reset (confirm: its name) for a working one too
 *   POST /api/signin-companion                   {companion}: the conversation that signs the others' tools in with its browser ('' none; 15-11); {clicks}: it clicks Authorize itself
 *   POST /api/conversations/<name>/signin-companion  {companion}: its own (a conversation, "none"), or null for the general one; never itself
 *   POST /api/conversations/<name>/signin-link   its sign-in handed to a companion: shown to the person instead
 *   POST /api/conversations/<name>/signin-code   {code}: typed into its tool at its code prompt; kept nowhere (#405)
 *   POST /api/conversations/<name>/ask-first     {on}: its tool asks before acting (true), or acts without asking in its machine (false, the default), from its next start
 *   POST /api/conversations/<name>/own-tools     {on}: its AI uses Clavarium's tools only (true, the default), or its own as well (false), from its next start
 *   POST /api/conversations/<name>/resume        {on}: its tool takes up its last session when it starts (true), or starts fresh
 *   POST /api/conversations/<name>/fresh-start   {weekly: bool} suggested to its AI once a week, or {now: true}: its tool in a new session
 *   POST /api/conversations/<name>/terminal/repair   its terminal does not come though its machine runs: repaired
 *   POST /api/conversations/<name>/talk          {text, answers?, files?, via?, looking?: {tab, path, page?} the file open on the screen: told to the AI (its `about`) only if that folder is given to it}: written in its chat; files from .../talk/file; via 'voice': dictated
 *                                                aloud: true with via 'voice': its answer is read aloud there (the tool is told)
 *                                                converse: true, cut?: {after} (17-12): in a voice conversation; its last answer
 *                                                cut short after these words -> converse: 'ended' | 'on' (its end / start words)
 *   POST /api/conversations/<name>/talk/retag    {to}: a message the AI filed under a topic goes back to "All"; {to, tags: [...]}: the whole set of tags the owner gives it ([] none, 5 at most) (w)
 *   POST /api/conversations/<name>/talk/tags     {on: true|false}: the owner turns the sorting on or off (tags.json, as Parley's `tags on|off`) -> {sorting} (w)
 *   POST /api/conversations/<name>/talk/react    {to, reaction}: the owner's reaction to a message of the tool (null: taken back)
 *   POST /api/conversations/<name>/talk/pin      {to, on}: the owner pins a message of the chat (on: false unpins); 5 at most
 *   GET  /api/conversations/<name>/talk?tag=A&tag=B (or tag=A,B; match=all)   the messages under those tags (any of them, or every one), newest `last`, `before` pages back; each message carries `tags` (an old `topic` reads as one), the answer `sorting` ({on, at?}: tags.json, off unless on) and `tag` ({names, match})
 *   GET  /api/conversations/<name>/talk/tags    the tags in use: {sorting, tags: [{name, count, lastAt}]}, the most recent first
 *   GET  /api/conversations/<name>/talk/topic?name=   the summary its AI wrote for a closed topic: {name, summary: text|null}
 *   POST /api/conversations/<name>/talk/topic    {from}: "new time" -> {name, topics}; {name, close: true} asks its AI for the summary (sujets/<name>/resume.md)
 *   POST /api/conversations/<name>/talk/topic    {name, mission?, close?, open?}: a topic of its chat opened, its mission changed, closed or opened again -> {topics}; a message's own `topic` (POST .../talk) writes in one; GET .../talk says `topics`
 *   POST /api/conversations/<name>/talk/split    {messages: 500..100000} | {days: 0.5..365} | {off: true}: when its thread is
 *                                                archived into volumes (nothing deleted) -> {split}; read back as `split` in GET .../talk
 *   POST /api/conversations/<name>/tool          {tool}: changes its AI, in the same conversation (202: goes on; `toolSwitch`, then `toolSwitchFailed`)
 *   POST /api/conversations/<name>/chat-name     {name}: the name the chat gives its tool ('' : the neutral word of the dictionary)
 *   GET  /api/conversations/<name>/timers        {now, poll, max, timers: [{id, name, type, state, endsAt, remainingMs | elapsedMs, laps}]}: its timers and stopwatch
 *                                                (timers.mjs, #715); its page counts down from endsAt, read again every `poll` ms
 *   POST /api/conversations/<name>/timers/<id>/extend {seconds}: more time (a ringing one starts again) -> the same answer
 *   POST /api/conversations/<name>/timers/<id>/stop   silences a ringing one, ends a running one -> the same answer
 *   POST /api/conversations/<name>/timers/<id>/lap    a lap of a stopwatch -> the same answer
 *   POST /api/conversations/<name>/plan/delay {seconds, step?}  the meal planning (planning.mjs): later (all, or one step); /plan/done {step}; /plan/cancel
 *                                                -> the timers' answer, with `plan` (its steps and their hours) while there is one
 *   GET  /api/conversations/<name>/history       {archive, keep, archives, keeps, possible, bytes, archivedBytes, at, mayChange}: after how long its
 *                                                AI's past sessions are archived and deleted, and what they use (retention.mjs)
 *   POST /api/conversations/<name>/history       {archive?, keep?} | {restore: true}: changed (its owner's), or every archived session put back
 *   POST /api/conversations/<name>/tasks-binder  {binder}: the binder shown beside its chat ('' automatic, '-' none, else an id)
 *   POST /api/conversations/<name>/voice-mark    {on}: what is dictated into its terminal starts with a microphone sign (AI tools only)
 *   POST /api/conversations/<name>/talk/file?name=<file name>   the body IS a file the person attaches -> {path, name, size}
 *   GET  /api/conversations/<name>/talk?last=|days=|before=|from=|since=   a part of its chat: the newest messages, those of the
 *                                                last days, the page before a message, up to a message found, what changed since a cursor
 *   GET  /api/conversations/<name>/talk/search?q=   its whole chat searched: {matches: [{id, at, from, kind, text}], count}
 *   GET  /api/talk/window                        what a tool reads of its chat after a restart: {ai, default, choices}
 *   POST /api/talk/window                        {ai: 'messages:100'|'messages:200'|'messages:500'|'days:1'|'days:3'|'days:7'}
 *   GET  /api/talk/thread                        what a chat shows of each kind of event: {levels, defaults, choices}
 *   POST /api/talk/thread                        {levels: {kind: 'needs-you'|'news'|'trace'}}: the owner's choice, whole or partial
 *   GET  /api/conversations/<name>/guide         what its tool is told about where it is: the exact texts, the owner's lines
 *   POST /api/conversations/<name>/guide         {lines}: the owner's own lines for it (short, plain text)
 *   POST /api/conversations/<name>/guide/tell    its guide written again, and one line typed in its terminal to read it
 *   POST /api/conversations/<name>/group    {group}: its folder in the list ('' none); first in it
 *   POST /api/conversations/<name>/move     {to: up|down}: one place among those of its folder
 *   POST /api/groups/rename                 {from, to}: for all its conversations
 *   POST /api/groups/move                   {group, to: up|down}
 *   POST /api/order                         {order?, groups?}: the whole order, as a drag and drop leaves it
 *   GET  /api/instance                      {name, defaultName, given}: the name of this Clavarium
 *   POST /api/instance                      {name}: '' for the one drawn from its address
 *   GET  /api/resources
 *   POST /api/resources                     {name} | {name, type: 'git', from?, via?: {method, key?, user?, secret?}}
 *   GET  /api/git-keys                      SSH keys made here: the public half only
 *   POST /api/git-keys                      {name} -> a new key; its private half never leaves the server
 *   POST /api/git-keys/<name>/remove        refused while a repository uses it
 *   GET  /api/git-hosts                     host keys recorded at first contact: {host, type, fingerprint}
 *   POST /api/git-hosts/forget              {host}: the next contact trusts the key it is shown
 *   GET  /api/shelf                         the ready-made machine: date, size, tools, rebuild in progress, last refusal
 *   POST /api/shelf/rebuild                 rebuild it now, in the background (refused when the disk is short)
 *   GET  /api/updates                       Settings, Updates: version, channel, mode, window, what is out, history, what to go back to
 *   POST /api/updates/check                 ask the registry now
 *   POST /api/updates/settings              { mode, channel, window }
 *   POST /api/updates/apply                 { version }: update to the version that is out (in the background)
 *   POST /api/updates/back                  { version }: go back to a release that is kept (in the background)
 *   GET  /api/git/<name>/outgoing?target=<branch>&branch=<branch>   what would go from the agent's branch, to that branch of the remote
 *   GET  /api/git/<name>/known              To send at once: what is known here, no remote asked, no repository read
 *   GET  /api/git/<name>/outgoing-all       To send: one fetch, one read, the branches that moved last reviewed
 *   GET  /api/git/<name>/graph              the branch diagram: branches and their last commits
 *   GET  /api/git/<name>/commit?id=<sha>    one commit, as a review shows it (&base=<sha>: the commits from base to it)
 *   POST /api/git/<name>/push               {head, target?, sure?}: exactly that reviewed commit, to exactly that branch
 *   GET  /api/git/<name>/keep               origin kept up to date, checks, automatic sending, log
 *   POST /api/git/<name>/keep               {refreshMinutes?, alert?, checkCommand?, checkSeconds?, runHook?, requireForSend?, fsck?}
 *   GET  /api/conversations/<c>/git/<name>/auto   automatic sending for that conversation (attached for writing)
 *   POST /api/conversations/<c>/git/<name>/auto   {branches?, quietSeconds?, perHour?, create?, checks?, sure?}
 *   POST /api/git/<name>/refresh            fetch the origin into its mirror now
 *   POST /api/git/<name>/check              {head, target?}: run the checks in the machine
 *   GET  /api/binder/people                 who may own a record, or be given a list; and the number of changes so far
 *   POST /api/binder                        {op, args}: the owner's change to the lists (binders.mjs), as Binder's keeper answers it
 *   POST /api/resources/<name>/remove       only when attached nowhere; content is moved aside
 *   POST /api/conversations/<name>/resources {resource, access: read|write|none}
 *   POST /api/conversations/<name>/network  {online}
 *   GET  /api/conversations/<name>/signin   {available, configured, host, user, items}
 *   POST /api/conversations/<name>/signin   {host, port?, user, password}; empty host removes
 *   GET  /api/secrets                       names only: a value never comes back
 *   POST /api/secrets                       {name, value, expires?}  create or replace; expires YYYY-MM-DD
 *   POST /api/secrets/<NAME>/replace        {value?, expires?}: in place, its name and grants kept; '' removes the expiry
 *   POST /api/secrets/<NAME>/remove
 *   POST /api/secrets/<NAME>/rename         {name}: its value and where it is handed go with it
 *   GET  /api/assets/<type>/<name>/access   who has access (#431, ownership.mjs); ?for=<email>: one person's, and why
 *   PUT  /api/assets/<type>/<name>/owner    {owner}: chown, the administrators only ('' : the administrators)
 *   PUT  /api/assets/<type>/<name>/group    {group, level}: its access group, its level by name
 *   PUT  /api/assets/<type>/<name>/access   {subject, level}: a person or a group besides ("none" takes it away)
 *   GET  /api/asset-groups                  the owner's asset groups: [{id, label, members}]
 *   POST /api/asset-groups                  {label}: a new, empty group
 *   POST /api/asset-groups/place            {asset, group}: put an asset in a group (group null to take it out)
 *   POST /api/asset-groups/<id>/rename      {label}
 *   POST /api/asset-groups/<id>/remove
 *   GET  /api/rooms                         the rooms (#268): [{id, name, host, members: [{id, kind, name, ref, host?}], unread, last, thinking: [names]}]
 *   POST /api/rooms                         {name, conversations: [names], boxes: [ids], host?}: a new room
 *   POST /api/rooms/<id>                    {name?, host?, add?: {conversations, boxes}, remove?: [member ids], perHour?: N (0: no limit) or null (the default, 60): hand-overs between its AIs an hour}
 *                                           quiet?: true/false (muted in the list: no dot, at the bottom)
 *   POST /api/rooms/<id>/remove             the room and its thread
 *   POST /api/rooms/<id>/give               {asset, rights, shared?}: the same right given to each AI of it, its own
 *                                           conversation's -> {asset, rights, given: [{conversation, ok, kept?, error?}]}
 *   GET  /api/rooms/<id>/talk?last=         its thread, with the room: {room, messages, ...}
 *   POST /api/rooms/<id>/talk               {text, to?: [AI member ids], files?}: said in it; to its host, or to the AIs named
 *   POST /api/rooms/<id>/talk/file?name=    the body IS a file the person attaches there -> {path, name, size}
 *   GET  /api/rooms/<id>/file?p=<id>/<name> a file attached in it
 *   GET  /api/rooms/<id>/shown?o=ai:<member>:<r>:<p>[&thumb=1]   a file an AI of it showed or cited there, read from ITS conversation
 *   GET  /api/rooms/<id>/mail/open|page?ref=mail:...              a mail an AI of it cited there, opened as its conversation's chat opens it
 *   GET  /api/conversations/<name>/health-react   POST the same {on?, message?, command?}: what it does when its machine is short
 *   GET  /api/machines/places   GET /api/machines/moving   POST /api/machines/move {to}: all the machines to another disk
 *   POST /api/machines/forget-old: the copy a move left behind, removed
 *   POST /api/machines/grow {mount}: room set aside and unused, given to that file system
 *   GET  /api/machines/disks: every disk, whole   POST /api/machines/mount {path}   POST /api/machines/prepare {path, typed}: erased
 *   GET  /api/wifi: this server's Wi-Fi   GET /api/wifi/scan: the networks it sees (looked for again)
 *   POST /api/wifi/join {ssid, password}: the switch started, back by itself if it does not work
 *   POST /api/wifi/forget {ssid}: a kept network deleted (never the one in use)
 *   POST /api/wifi/handover: the network handed over to NetworkManager (back as it was if it does not work)
 *   GET  /api/meshcentral: the remote screen (MeshCentral); POST /api/meshcentral/enable (turned on, in the background) /disable
 *   GET  /api/events?kind=&conversation=&q=&before=&limit=   what happened, newest first
 *   GET  /api/jobs   what it is doing: { running, done } (jobs.mjs), its updates of the day among the done
 *   GET  /api/jobs/log?id=   that job, under way or done today, with its log [{at, text}] (404: unknown)
 *   GET  /api/history?of=server|<name>&span=1h|24h|7d   the curves of memory, CPU and disk (and the reserve, for the server)
 *   GET  /api/history/all?span=1h|24h|7d    Settings, Usage: the server and every machine (asleep too) on one time axis,
 *                                           in GB and cores: {t, capacity, server, itself, machines: [{name, alloc, asleep, ...}]}
 *   POST /api/server/pressure               {way: force|sleep|alert}: memory short, the machine that takes the most forced off (default), put to sleep, or only said
 *   GET  /api/server/machines               {machines: [{name, state, rssMb, sizeMb, since, action}], manager: {ok, downSince, mode, asked, last, reviving}, pressure}
 *   POST /api/server/machines/<name>/force  its machine forced off, as from its conversation (202)
 *   POST /api/server/vm-manager             {mode: night|always|ask}: when it hangs, restarted by itself at night (default), always, or never
 *   POST /api/server/vm-manager/restart     {confirm: true}: restarted now; every machine is suspended and resumed
 *   GET  /api/server/load                    host commands by 5-minute window, event-loop delay
 *   POST /api/server/profile                 {seconds}: this server sampled by its own profiler (2-30 s), what holds it
 *   GET  /api/server/logs?source=&span=    what the server's programs said   POST /api/server/restart   POST /api/server/reboot (the whole server)
 *   GET  /api/operators                     who may sign in   POST /api/operators {email} -> {email, password}: shown once
 *   POST /api/operators/<email>/password -> {email, password}   POST /api/operators/<email>/disable|enable|remove
 *   POST /api/conversations/<name>/secrets  {secret, attached}
 *   GET  /api/shortcuts
 *   POST /api/shortcuts                     {label, text, enter}
 *   POST /api/shortcuts/<id>/remove
 *   GET  /api/features   POST /api/features/dismiss|goals|sharing|welcome   what this Clavarium can do, and its next step
 *                                           (features.mjs, answered before this: main.mjs)
 *   GET  /api/voice                         is dictation available?
 *   POST /api/voice?lang=                   the body IS a WAV recording -> {text}; lang: the device's language
 *   POST /api/voice/speak?part=             {text}: an answer read aloud (aloud.mjs) -> a WAV of its part `part`, header
 *                                           x-parts: how many, x-part-text: its words (URI-encoded, 17-12: where a cut
 *                                           answer stopped); the voice boxes' voice (speech.mjs); SPEAK_PER_MINUTE a person
 *   POST /api/voice/wake?lang=&word=       the body IS the WAV of the wake word's 1.6 s (web/wake-core.js) ->
 *                                           {heard, ok, send}: the voice boxes' rule (wakecheck.mjs); send false: not sent
 *   GET  /api/dictation                     the engine chosen in Settings (never a key: a secret's name)
 *   POST /api/dictation                     {language, main: {provider, url, model, secret}, backup: {...} | {provider: 'none'}}: chosen, at once
 *                                           (a body of before, {provider, url, model, secret, language}, sets the main one)
 *   GET  /api/dictation/models?provider=&secret=   that provider's speech-to-text models [{id, label}] (read with the key, kept 24 h)
 *   GET  /api/dictation/suggestions         {providers: [{id, label, models, keys}], suggestions: [{slot, provider, model, secret}]}
 *   POST /api/dictation/off                 the environment's engine, if any, again
 *   POST /api/dictation/try?provider=&url=&model=&secret=&language=&lang=   a WAV -> {text}, nothing saved
 *   GET  /api/files?c=<conversation>&r=<resource>&p=<path>          a listing
 *   GET  /api/flows                         who gets what: people, conversations, assets, the rights between them, the flows
 *   POST /api/flows/name                    {around, name}: a flow named by the owner ('' gives it back its own)
 *   POST /api/setup/export                  {flow?} -> {name, text}: the configuration as one file, never the data
 *   POST /api/setup/preview                 {text, choices?}: what an import would do, said before anything is done
 *   POST /api/setup/import                  {text, choices?, bundle?}: made in the background; GET says how far it is
 *   GET  /api/setup/bundle?flow=            the flow WITH the files of its folders, a .tar.gz (bundle.mjs)   &stats=1: their sizes only
 *   POST /api/setup/bundle                  the body IS such a file -> {id, text, folders}: then preview and import with {bundle: id}
 *   POST /api/setup/drop                    {id}: something an import waits for, not wanted after all
 *   GET  /api/files/download?c=...&r=...&p=<path>                   one file
 *   GET  /api/mail/open?ref=mail:...&c=   GET /api/mail/page?ref=...   a mail cited by its reference, read now (mailref.mjs)
 *   POST /api/tether/agenda                 {target, from?, to?}: a calendar's events of a window, read now (agenda.mjs)
 *   POST /api/tether/mail-list|mail-read    {target, folder?, text?} | {target, id, folder?}: a mailbox's latest messages, one as text (mailview.mjs)
 *   POST /api/tether/contacts|contact       {target, text?} | {target, id}: an address book's contacts, one (contactview.mjs)
 *   POST /api/tether/files-list             {target, path?}: an online folder (Nextcloud / WebDAV), one level of it (filesview.mjs)
 *   GET  /api/tether/files-download?target=&path=   one file of it, streamed as it comes (filesview.mjs)
 *   POST /api/tether/rename-target          {target, title}: an access's name
 *   POST /api/tether/ssh-add               {title, host, port?, user, key, pin?}: a machine over SSH, opened with a key made
 *                                           here; its host key read and pinned first (sshmachine.mjs)
 *   POST /api/tether/console-journal        {target}: a machine's shared console, its short journal (sshconsole.mjs);
 *                                           the console itself is a WebSocket, /api/tether/console?target=ID
 *   POST /api/files/import?c=...&r=...&p=<folder>&name=<file name>[&dir=<subfolders>&exists=keep|replace|skip&batch=<id>]  the body IS the file
 *   GET  /api/files/thumb|info|text|blocks   POST /api/files/save|blocks|make|rename|move|remove|taken   ?c=...&r=...&p=...   (see files.mjs)
 *
 * A request that changes something must come from this site's own pages: the
 * Origin header is compared, and the body must be JSON, which a form on
 * another site cannot send. */
import { memberView } from './access.mjs';
import { memberCreate } from './membercreate.mjs';
import { addMachine } from './sshmachine.mjs';
import { openCodeConfig } from './catalog.mjs';
import { writeFileSync } from 'node:fs';
import { suggest } from './suggest.mjs';
import { sameOrigin } from './bridge.mjs';
import { Refusal, DISK_GB } from './conversations.mjs';
import { WINDOW_VERBS } from './usbwindow.mjs';
import { withUpdates } from './jobs.mjs';
import { readRights, typeOf, nameOf } from './grants.mjs';
import { VmUnknown } from './vm.mjs';
import { list, download, importFile, page, PAGE_HEADERS, changeRoute, IMAGE_HEADERS, mailFile, mailPage } from './files.mjs';
import { annotateScript, annotateWords } from './annotations.mjs';
import { mailRoute } from './mailref.mjs';
import { readAgenda, listCalendars } from './agenda.mjs';
import { consoleJournal } from './sshconsole.mjs';
import { readMailList, readMail } from './mailview.mjs';
import { listFolder, openFile } from './filesview.mjs';
import { folderTitle } from './accounts.mjs';
import { readContacts, readContact } from './contactview.mjs';
import { WORK_TAB } from './resources.mjs';
import { lookingAbout } from './looking.mjs';
import { transcribe, hearBox, AUDIO_MAX } from './voice.mjs';
import { pageVerdict, heardAgain } from './wakecheck.mjs';
import { aloudParts, speakLimiter } from './aloud.mjs';
/* The words a cut answer stopped after (17-12): as Parley keeps them. */
const CUT_AFTER_MAX = 300;
import { wavOf } from './boxes.mjs';
import { FILE_MAX } from './setup.mjs';
import { demandeView } from './demandes.mjs';
import { machineRoom, workRoom } from './proposals.mjs';
import { mcpAdd, mcpImport, mcpRefresh, mcpRights, mcpSeen, mcpNewTools, forgetKey } from './mcpx.mjs';
import { BACK_PATH, backPage } from './mcpoauth.mjs';
import { say as binderSay } from 'clavarium-binder/host';
import { overRoom, roomUsed } from './people.mjs';
import { accessOverview } from './accessmap.mjs';

const BODY_MAX = 16 * 1024;
/* Read aloud: a person's parts a minute, for this server (aloud.mjs). */
const speakAllowed = speakLimiter();
/* A page's wake clip (POST /api/voice/wake): 1.6 s, taken up to 3 s as a box's is (boxes.mjs CLIP_MAX_BYTES), and its header. */
const WAKE_CLIP_MAX = 44 + 16_000 * 2 * 3;
/* A setup file travels inside the JSON of a request: room for it, escaped. */
const SETUP_BODY_MAX = 3 * FILE_MAX;

export function readBody(request, max = BODY_MAX) {
    /* (A member's: read once already, before the gate -- main.mjs.) */
    if (request.readFirst !== undefined) return Promise.resolve(request.readFirst);
    return new Promise((resolve, reject) => {
        let size = 0; const parts = [];
        request.on('data', (d) => { size += d.length; if (size > max) { reject(new Refusal(413, 'Request too large.')); request.destroy(); } else parts.push(d); });
        request.on('end', () => {
            if (parts.length === 0) return resolve({});
            try { const j = JSON.parse(Buffer.concat(parts).toString('utf8')); resolve(j && typeof j === 'object' ? j : {}); }
            catch { reject(new Refusal(400, 'The request is not JSON.')); }
        });
        request.on('error', reject);
    });
}

/* Returns true when the request was an API request (answered here). */
/* This run of the server: a page's count of binder changes is of one run, and starts again with the next. */
const BOOT = Math.random().toString(36).slice(2, 10);
/* The routes of an asset's access (#431): every one of them is the administrators' in this step (none is in the
   members' table, access.mjs; a test holds both lists together). 'new': /api/assets/<type>/<name>/...; 'old':
   the routes before, kept one release. */
export const ASSET_ROUTES = Object.freeze([
    /* (Since #431 step 4, a member's own asset too -- its access group, its entries: access.mjs 'thing-owner'.) */
    ['GET', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/access$/, 'new', 'admin-or-owner'],
    ['PUT', /^\/api\/assets\/([a-z]{2,16})\/([^/]{1,64})\/(owner|group|access)$/, 'new', 'admin-or-owner'],
    ['GET', /^\/api\/(conversations|resources)\/([a-z][a-z0-9-]{0,31})\/access$/, 'old', 'admin'],
    ['GET', /^\/api\/(secrets)\/([A-Z][A-Z0-9_]{0,39})\/access$/, 'old', 'admin'],
    /* (Not /api/conversations/<n>/group: that one moves a conversation into a folder of the list.) */
    ['POST', /^\/api\/(conversations)\/([a-z][a-z0-9-]{0,31})\/(owner|person)$/, 'old', 'admin'],
    ['POST', /^\/api\/(resources)\/([a-z][a-z0-9-]{0,31})\/(owner|group|person)$/, 'old', 'admin'],
    ['POST', /^\/api\/(secrets)\/([A-Z][A-Z0-9_]{0,39})\/(owner|group|person)$/, 'old', 'admin'],
]);


/* THE ONE GIVE TO A CONVERSATION, as its own settings do it: a folder, a repository, a mailbox attached at an access
   (none: taken off). Settings › Access, a room's "give to all its AIs", and a proposal its AI made that a person
   approved (proposals.mjs, #618) call this same one. */
export async function giveResource({ conversations, resources, gitKeeper, guide, health }, conversation, name, access, shared = false) {
    if (!conversations.list().some((c) => c.name === conversation && c.phase === 'ready')) throw new Refusal(404, 'No such conversation, or it is not ready.');
    /* A second writer next to one that sends by itself: confirmed first. */
    if (access === 'write') gitKeeper?.beforeWriter(name, conversation, shared === true);
    /* Its automatic sending goes with the write attachment -- forgotten BEFORE the change, so that a change that fails
       half-way (unmounted, not mounted again) never leaves settings to come back later. */
    if (access !== 'write') gitKeeper?.forgetAttachment(name, conversation);
    await resources.attach(conversation, name, access);
    void guide?.changed(conversation).catch(() => {});
    /* Newly attached: its links looked at (and its mounts), not waited for. */
    if (access !== 'none') void health?.check?.(conversation, { asked: true })?.catch?.(() => {});
}

export async function handleApi(request, response, conversations, headers, resources, originOk = sameOrigin, shortcuts, voice, sharing, secrets, network, signin, mailboxes, gitReview, platform, answerer, wakeups, alerts, talk, gitAccess, gitKeeper, shelf, health, setup, repair, guide, capacity, updates, instance, certificate, team, reacting, machinesMove, serverLogs, history, events, bundles, wifi, binders, meshcentral, tethers, accounts, groups, catalogue, rooms, machineList, annotations, theOwnership = null, speaker = null, timers = null) {
    const { pathname } = new URL(request.url ?? '/', 'http://local');
    if (!pathname.startsWith('/api/')) return false;
    let send = (status, body) => {
        response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
    };
    /* Files are reached THROUGH a conversation: only a folder attached to it,
       and writing only where the attachment says "write". */
    const query = new URL(request.url ?? '/', 'http://local').searchParams;
    /* Who asks (behind the edge; '' on this machine alone): see gate.mjs. */
    const identity = String(request.headers['x-forwarded-email'] ?? '').trim().toLowerCase();
    /* A sign-in, said once in a while for the same person (events.mjs). */
    events?.seen(identity);
    /* WHO OWNS WHAT (#431): the one registry (ownership.mjs). A list shows its owner from there, not the old field. */
    const ownership = team?.ownership ?? null;
    /* The Access page (#506) reads the one component even with no accounts (one person alone: every thing the administrators'). */
    const accessOwnership = ownership ?? theOwnership;
    const own = (asset) => (ownership ? ownership.ownerOf(asset) : undefined);
    const withOwner = (thing, type) => {
        if (!ownership) return thing;
        const { owner: _old, accessGroup: _group, ...rest } = thing;
        const rec = ownership.record(`${type}:${thing.name}`);
        return { ...rest, ...(rec?.owner ? { owner: rec.owner } : {}), ...(rec?.group ? { accessGroup: rec.group } : {}) };
    };
    /* THE ACCESS OF ONE ASSET, ONE ROUTE FOR EVERY TYPE (#431, ownership.mjs):
         GET /api/assets/<type>/<name>/access[?for=<email>]   the block; or one person's access and why
         PUT /api/assets/<type>/<name>/owner   {owner}           chown ('' : the administrators)
         PUT /api/assets/<type>/<name>/group   {group, level}    chgrp, its level by name
         PUT /api/assets/<type>/<name>/access  {subject, level}   an entry besides ("none" takes it away)
       and, for one release, the old ones (/api/conversations|resources|secrets/<name>/access|owner|group|person).
       The administrators' only, in this step: refused to a member here too, whatever the members' table says. */
    const assetHit = () => {
        for (const [method, route, kind] of ASSET_ROUTES) {
            if (method !== request.method) continue;
            const m = route.exec(pathname);
            if (m) return { kind, type: kind === 'new' ? m[1] : ownership?.typeOfRoute(m[1]), name: m[2], what: m[3] ?? 'access' };
        }
        return null;
    };
    const assetRoute = () => Boolean(assetHit());
    const accessRoute = async (body = {}) => {
        const hit = assetHit();
        if (request.member) return memberAccess(hit, body);
        const asset = ownership.assetOf(hit.type, hit.name);
        if (!asset) throw new Refusal(404, hit.type ? (ownership.type(hit.type)?.missing ?? 'No such thing.') : 'No such kind of thing.');
        const actor = identity;
        if (request.method === 'GET') {
            const who = query.get('for');
            if (who !== null) { if (!ownership.thing(asset)) throw new Refusal(404, ownership.type(hit.type).missing); return send(200, { email: who.trim().toLowerCase(), ...ownership.effectiveAccess(who, asset) }); }
            return send(200, ownership.answer(asset, { admin: true }));
        }
        if (!team?.people) throw new Refusal(409, 'Owners and groups need accounts: this server has none.');
        if (hit.kind === 'new') {
            if (hit.what === 'owner') { if (!ownership.mayChown(actor)) throw new Refusal(403, 'Only an administrator changes an owner.'); return send(200, await ownership.setOwner(asset, String(body.owner ?? ''), { actor })); }
            if (hit.what === 'group') return send(200, await ownership.setGroup(asset, String(body.group ?? ''), body.level === undefined ? undefined : String(body.level), { actor }));
            const subject = typeof body.subject === 'string' ? body.subject.trim() : body.email ? `person:${body.email}` : '';
            const clean = subject.startsWith('person:') ? `person:${subject.slice(7).trim().toLowerCase()}` : subject;
            return send(200, await ownership.setEntry(asset, clean, String(body.level ?? ''), { actor }));
        }
        /* THE OLD ROUTES, as they were answered: their bodies said in their own words, turned into a level by name. */
        const letters = hit.type === 'conversation' ? `${body.chat === 'write' ? 'rw' : body.chat === 'read' ? 'r' : ''}${body.terminal === true ? 'x' : ''}`
            : hit.type === 'secret' ? (body.use === true ? 'x' : '') : (body.access === 'write' ? 'rw' : body.access === 'read' ? 'r' : '');
        const level = ownership.levelOfLetters(hit.type, letters)?.id ?? 'none';
        if (hit.what === 'owner') { const done = await ownership.setOwner(asset, String(body.owner ?? ''), { actor }); return send(200, { ok: true, owner: done.owner ?? null }); }
        if (hit.what === 'group') { const done = await ownership.setGroup(asset, String(body.group ?? ''), level, { actor }); return send(200, { ok: true, group: done.group, rights: done.rights }); }
        const email = String(body.email ?? '').trim().toLowerCase();
        if (!team.list().some((o) => o.email === email)) throw new Refusal(404, 'No such account.');
        await ownership.setEntry(asset, `person:${email}`, level, { actor });
        return send(200, { ok: true });
    };
    /* A MEMBER'S OWN ASSET (#431 step 4): its block -- the subjects already on it, its own groups to choose an access
       group from; its access group (one of its groups), its entries (accounts and groups there are, its type's levels).
       Never its owner, never another person's view of it, never a conversation's in this step. */
    const memberAccess = async (hit, body) => {
        /* (The gate checked it: its owner; any person or group named, one it may name -- access.mjs.) */
        const m = request.member;
        const asset = ownership.assetOf(hit.type, hit.name);
        if (request.method === 'GET') {
            if (query.get('for') !== null) throw new Refusal(403, 'This is for administrators.');
            const got = ownership.answer(asset, { admin: false });
            /* Through a conversation: only those it may read itself, and never who else reaches them. */
            const through = got.through.filter((x) => m.mayRead(`conversation:${x.conversation}`)).map((x) => ({ conversation: x.conversation, title: x.title, level: x.level, chat: [], terminal: [] }));
            const ownGroups = (team?.people?.groups?.() ?? []).map((g) => g.name).filter((g) => ownership.mayName(m.email, `group:${g}`));
            const peers = (team?.list?.() ?? []).map((a) => String(a.email ?? '').toLowerCase()).filter((e) => ownership.mayName(m.email, `person:${e}`));
            /* Whom it may name: its own groups and the people in them; its access group shown even if not its own. */
            return send(200, { ...got, through, groups: [...new Set([...ownGroups, ...(got.group ? [got.group] : [])])], ownGroups, accounts: peers.map((email) => ({ email, role: 'member' })) });
        }
        if (hit.what === 'group') return send(200, await ownership.setGroup(asset, String(body.group ?? ''), body.level === undefined ? undefined : String(body.level), { actor: m.email }));
        const subject = typeof body.subject === 'string' ? body.subject.trim() : body.email ? `person:${body.email}` : '';
        return send(200, await ownership.setEntry(asset, subject.startsWith('person:') ? `person:${subject.slice(7).trim().toLowerCase()}` : subject, String(body.level ?? ''), { actor: m.email }));
    };
    /* The old ways to give a conversation to a member or a group: the same entries, through the same code. */
    const giveEntry = async (asset, subject, letters) => {
        if (!ownership) { if (letters) team.grants.give(subject, asset, letters); else team.grants.take(subject, asset); team.people.changed?.(); return; }
        const level = ownership.levelOfLetters(asset.split(':')[0], letters)?.id ?? 'none';
        if (subject.startsWith('group:') && ownership.groupOf(asset) === subject.slice(6)) { await ownership.setGroup(asset, subject.slice(6), level, { actor: identity }); return; }
        await ownership.setEntry(asset, subject, level, { actor: identity });
    };
    /* WHAT A MEMBER HAS OF CONVERSATIONS, for the Members page: its lines, and its own conversations (marked `owned`)
       at what it has of them -- never left out, so never offered again as one to share. */
    /* A member's room as its administrator sees it (#509): what its own conversations take, and what is past it. */
    const roomOf = (email) => {
        const used = roomUsed(conversations.list().filter((c) => ownership?.ownerAtUse?.(`conversation:${c.name}`) === email), (c) => conversations.workGb?.(c) ?? 0);
        return { used, over: overRoom(team?.people?.quotaOf?.(email), used) };
    };
    const givenTo = (email) => {
        const by = new Map((team?.grants?.of(`person:${email}`, 'conversation') ?? []).map((g) => [g.name, { name: g.name, rights: g.rights }]));
        for (const name of ownership?.ownedBy(email, 'conversation') ?? []) by.set(name, { name, rights: ownership.rightsOf(email, `conversation:${name}`), owned: true });
        return [...by.values()];
    };
    /* WHO WILL REACH IT through a conversation, said where it is attached (an administrator's page only). */
    const reachOf = (conversation) => {
        if (!ownership || request.member) return undefined;
        const { chat, terminal } = ownership.reachOf(conversation);
        const say = (w) => (w.kind === 'group' ? `group ${w.name}` : w.kind === 'device' ? 'a device' : w.kind === 'apikey' ? 'an API key' : w.name);
        return { chat: chat.map(say), terminal: terminal.map(say) };
    };
    /* ATTACHING, ONE CHECK FOR EVERY TYPE (#431): the member's own right on the asset for that level (its type says
       which letter: a key's "use" is x, a folder's "read" r, its "write" w); the conversation's side is the members'
       table (its owner). An administrator: always. */
    /* A room as a member is told of it: an AI of a conversation it may not read, by its name only (no conversation). */
    const roomTold = (r) => (r && request.member ? { ...r, members: (r.members ?? []).map((m) => (m.kind === 'ai' && !request.member.mayRead(`conversation:${m.ref}`) ? { ...m, ref: undefined } : m)) } : r);
    /* One change at a time on an asset (owner, group, entries, attaching). */
    const attachTurn = async (asset, work) => {
        if (!ownership || !ownership.assetOf(...asset.split(/:(.*)/s).slice(0, 2))) { await work(); return; }
        await ownership.serial(asset, work);
    };
    const attached = (need) => {
        /* The conversation's own work folder, when the server keeps it. */
        if (query.get('r') === WORK_TAB && resources) {
            const c = conversations.list().find((x) => x.name === query.get('c'));
            if (c?.work !== 'kept') throw new Refusal(404, 'This conversation works on the disk of its machine: its files are not kept here.');
            return resources.workFolder(c.name);
        }
        /* THE OWNER MAY DO EVERYTHING, ALWAYS: this is the owner's side, so any
           folder, repository or mailbox is reachable, attached to the
           conversation shown or not. (A mailbox is never written by hand: it
           is a copy that the next reading of the mail would undo.) */
        const any = resources?.get(query.get('r') ?? '');
        if (!any) throw new Refusal(404, 'No such folder.');
        if (need === 'write' && any.type === 'mailbox') throw new Refusal(403, 'A mailbox is a copy of the mail: nothing can be added to it here.');
        /* Shown through a conversation that has it READ-ONLY, it is read-only here too: the page says so, and offers nothing that writes. */
        if (need === 'write' && resources.of(query.get('c') ?? '').some((r) => r.name === any.name && r.access === 'read')) throw new Refusal(403, 'This folder is attached read-only to this conversation: nothing is changed in it from here.');
        return resources.folder(any.name);
    };
    try {
        /* ITS KEPT WORK FOLDER'S SIZE (#509): read; changed below (POST). Its owner's, as its machine's size (access.mjs). */
        const workSizeOf = /^\/api\/conversations\/([^/]+)\/work-size$/.exec(pathname);
        if (workSizeOf && request.method === 'GET') return send(200, await conversations.workSize(decodeURIComponent(workSizeOf[1]))), true;
        /* ITS TIMERS (timers.mjs, #715): read by who reads it; more time, or stopped, by who writes in it (access.mjs). */
        const timersAt = /^\/api\/conversations\/([^/]+)\/timers(?:\/(\d{1,9})\/(extend|stop|lap))?$/.exec(pathname);
        const planAt = /^\/api\/conversations\/([^/]+)\/plan\/(delay|done|cancel)$/.exec(pathname);
        if (timersAt && timers && request.method === 'GET' && !timersAt[2]) {
            const name = decodeURIComponent(timersAt[1]);
            if (!conversations.list().some((c) => c.name === name)) return send(404, { error: 'No such conversation.' }), true;
            return send(200, timers.view(name)), true;
        }
        /* ITS HISTORY (retention.mjs): read by who reads it; changed or restored below (POST), its owner's (access.mjs). */
        const historyAt = /^\/api\/conversations\/([^/]+)\/history$/.exec(pathname);
        if (historyAt && request.method === 'GET') {
            const name = decodeURIComponent(historyAt[1]);
            /* Whether this one may change it: the gate's own answer, said to its page (its choices shown, not offered). */
            return send(200, { ...(await conversations.historyOf(name)), mayChange: request.member ? request.member.may(`conversation:${name}`, 'own') : true }), true;
        }
        if (request.method === 'GET' && pathname === '/api/voice') return send(200, { available: voice?.current() !== undefined, engine: voice?.model ?? null }), true;
        if (request.method === 'GET' && pathname === '/api/dictation' && voice) return send(200, voice.about()), true;
        if (request.method === 'GET' && pathname === '/api/dictation/models' && voice) return send(200, await voice.models(query.get('provider') ?? '', query.get('secret') ?? '')), true;
        if (request.method === 'GET' && pathname === '/api/dictation/suggestions' && voice) return send(200, await voice.suggestions()), true;
        /* THE PAGE'S WAKE WORD HEARD AGAIN (16-12): its clip dictated as a box's is (hearBox), judged by the same rule. */
        if (request.method === 'POST' && pathname === '/api/voice/wake') {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'audio/wav') {
                return send(403, { error: 'This request does not come from this site.' }), true;
            }
            const parts = []; let size = 0;
            for await (const chunk of request) { size += chunk.length; if (size > WAKE_CLIP_MAX) throw new Refusal(413, 'The wake clip is too long.'); parts.push(chunk); }
            const audio = Buffer.concat(parts);
            /* Under a quarter of a second of sound: no word could be in it (a box's check is skipped there too). */
            const word = query.get('word') ?? undefined;   /* the one it woke on (#540): read in what is heard */
            if (audio.length < 44 + 8_000) return send(200, pageVerdict('', word)), true;
            const hear = (wav, lang) => (voice ? hearBox(voice, wav, lang) : transcribe(undefined, wav));
            const { heard } = await heardAgain(hear, audio, query.get('lang') ?? undefined);
            return send(200, pageVerdict(heard, word)), true;
        }
        if (request.method === 'POST' && (pathname === '/api/voice' || (pathname === '/api/dictation/try' && voice))) {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'audio/wav') {
                return send(403, { error: 'This request does not come from this site.' }), true;
            }
            const parts = []; let size = 0;
            for await (const chunk of request) { size += chunk.length; if (size > AUDIO_MAX) throw new Refusal(413, 'The recording is too long.'); parts.push(chunk); }
            const audio = Buffer.concat(parts);
            /* "Try it": the choice in the form, in the address's parameters (no key in it: a secret's name). */
            /* `lang`: the language of the device that dictates (voice.mjs, languageOf). */
            if (pathname === '/api/dictation/try') return send(200, { text: await voice.try(Object.fromEntries(query), audio, query.get('lang') ?? undefined) }), true;
            return send(200, { text: voice ? await voice.transcribe(audio, query.get('lang') ?? undefined) : await transcribe(undefined, audio) }), true;
        }
        if (request.method === 'GET' && pathname === '/api/files') return send(200, await list(attached(), query.get('p') ?? '')), true;
        if (request.method === 'GET' && pathname === '/api/files/machine') {
            const file = await conversations.machineFile(query.get('c') ?? '', query.get('p') ?? '');
            response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': file.bytes.length,
                'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` });
            response.end(file.bytes);
            return true;
        }
        if (request.method === 'GET' && pathname === '/api/files/page') {
            /* A conversation whose network was cut does not get a way out through the reader's browser. */
            if (conversations.list().find((x) => x.name === query.get('c'))?.offline === true) throw new Refusal(403, 'This conversation is offline: its pages are shown as text, not run.');
            const file = await page(attached(), query.get('p') ?? '');
            response.writeHead(200, { ...PAGE_HEADERS, 'content-length': file.size });
            file.stream.pipe(response);
            return true;
        }
        if (request.method === 'GET' && pathname === '/api/files/mail') {
            /* A mail with its remote pictures (asked for, never on opening): as a page is, not for a conversation that is offline. */
            if (conversations.list().find((x) => x.name === query.get('c'))?.offline === true) throw new Refusal(403, 'This conversation is offline: remote pictures stay blocked.');
            const shown = mailPage(await mailFile(attached(), query.get('p') ?? ''));
            response.writeHead(200, shown.headers);
            response.end(shown.body);
            return true;
        }
        if (request.method === 'GET' && (pathname === '/api/mail/open' || pathname === '/api/mail/page')) {
            /* A mail cited by its reference (mailref.mjs), read now through Tether: the owner may read every mailbox. */
            const c = query.get('c') ?? '';
            /* A member (16-12): a mailbox it may use, or one given to a conversation it reads -- as its panel (access.mjs). */
            const m = request.member;
            const may = !m ? () => true : (t) => {
                const asset = ownership?.assetOf('access', t.id) ?? '';
                if (asset && m.may(asset, 'x')) return true;
                return Object.entries(t.grants ?? {}).some(([k, g]) => k.startsWith('conversation:') && g?.level && g.level !== 'none' && m.may(k, 'r'));
            };
            return await mailRoute(pathname.slice('/api'.length), query, response, { tethers, headers, who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' }, may, offline: conversations.list().find((x) => x.name === c)?.offline === true, of: c });
        }
        if (request.method === 'GET' && pathname === '/api/tether/files-download' && tethers) {
            /* A page of another site cannot make this browser fetch a file: the browser says where the request comes from. */
            const site = request.headers['sec-fetch-site'];
            if (site && !['same-origin', 'none'].includes(site)) return send(403, { error: 'This request does not come from this site.' }), true;
            const file = await openFile(tethers, { target: query.get('target'), path: query.get('path') }, { who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' } });
            response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', ...(file.length !== null ? { 'content-length': file.length } : {}),
                'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` });
            /* The person leaves: what is not read yet is not asked of the server any more. */
            response.on('close', () => { if (!response.writableFinished) file.stream.destroy(); });
            file.stream.on('error', () => response.destroy());
            file.stream.pipe(response);
            return true;
        }
        if (request.method === 'GET' && pathname === '/api/files/download') {
            const file = await download(attached(), query.get('p') ?? '');
            response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': file.size,
                'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` });
            file.stream.pipe(response);
            return true;
        }
        if (request.method === 'POST' && pathname === '/api/files/import') {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'application/octet-stream') {
                return send(403, { error: 'This request does not come from this site.' }), true;
            }
            return send(201, await importFile(attached('write'), query.get('p') ?? '', query.get('name') ?? '', request, { exists: query.get('exists') ?? 'keep', dir: query.get('dir') ?? '', batch: query.get('batch') ?? undefined,
                /* Looked at again once the file has come (audit 11-12): one whose right went meanwhile writes nothing. */
                ok: () => { if (request.stillAllowed && !request.stillAllowed()) throw new Refusal(403, 'Your account changed: sign in again.'); } })), true;
        }
        /* A CONVERSATION CARRIED ELSEWHERE (#351): its tool's state as one archive, streamed from its machine;
           put back into a conversation of the same tool. Downloaded and sent by the person, from the page. */
        const carry = /^\/api\/conversations\/([^/]+)\/(export|import)$/.exec(pathname);
        if (carry && request.method === 'GET' && carry[2] === 'export') {
            /* ?all=1: everything of it -- its home, its work, what it was given (conversations.exportWhole). */
            const n = decodeURIComponent(carry[1]);
            const out = query.get('all') === '1' ? await conversations.exportWhole(n) : await conversations.exportState(n);
            response.writeHead(200, { ...headers, 'content-type': 'application/gzip', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}` });
            out.stream.pipe(response);
            response.on('close', () => { try { out.child?.kill(); } catch { /* ended */ } });
            return true;
        }
        if (carry && request.method === 'POST' && carry[2] === 'import') {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'application/octet-stream') return send(403, { error: 'This request does not come from this site.' }), true;
            /* ?replaceWork=1: a whole export may replace the work folder that holds files (asked first, on the page). */
            return send(200, await conversations.importState(decodeURIComponent(carry[1]), request, { replaceWork: query.get('replaceWork') === '1', reminders: query.get('reminders') === '1' })), true;
        }
        /* REQUESTS TO THE AI ON A PAGE, BY ANNOTEPAGE (#453, annotations.mjs): its client and the frame script, from
           the installed package; a conversation's project (its key: only for whoever may use that conversation, behind
           the sign-in); Annotepage's own api for it; its anonymous statistics, the owner's switch. A member: not yet
           (Page mode is not its own either: access.mjs refuses these routes to it). */
        if (annotations && request.method === 'GET' && (pathname === '/api/annotepage/client.js' || pathname === '/api/annotepage/frame.js')) {
            const bytes = annotateScript(pathname.endsWith('frame.js') ? 'frame' : 'client');
            response.writeHead(200, { ...headers, 'content-type': 'text/javascript; charset=utf-8', 'content-length': bytes.length, 'cache-control': 'no-cache' });
            response.end(bytes);
            return true;
        }
        if (annotations && request.method === 'GET' && pathname === '/api/annotepage/labels') return send(200, annotateWords(query.get('lang') ?? 'en')), true;
        if (annotations && pathname === '/api/annotepage/settings') {
            if (request.member) return send(403, { error: 'This setting is the owner\'s.' }), true;
            if (request.method === 'GET') return send(200, { statistics: annotations.statistics() }), true;
            if (request.method === 'POST') {
                if (!originOk(request.headers)) return send(403, { error: 'This request does not come from this site.' }), true;
                const body = await readBody(request);
                if (typeof body?.statistics !== 'boolean') return send(400, { error: 'statistics: true or false.' }), true;
                return send(200, annotations.setStatistics(body.statistics)), true;
            }
        }
        const annotating = /^\/api\/conversations\/([^/]+)\/annotepage(?:\/(key|seq|api\/?.*))?$/.exec(pathname);
        if (annotations && annotating) {
            const name = decodeURIComponent(annotating[1]);
            if (request.member || !conversations.list().some((c) => c.name === name)) return send(404, { error: 'No such conversation.' }), true;
            if (request.method === 'GET' && annotating[2] === 'key') return send(200, { key: annotations.key(name) }), true;
            /* its AI answered or closed a request (06-12): the page's panel reads them again (Annotepage refresh()) */
            if (request.method === 'GET' && annotating[2] === 'seq') return send(200, { seq: annotations.seq(name) }), true;
            if (annotating[2]?.startsWith('api') && (request.method === 'GET' || request.method === 'POST')) {
                if (request.method === 'POST' && !originOk(request.headers)) return send(403, { error: 'This request does not come from this site.' }), true;
                let body;
                if (request.method === 'POST') {
                    const parts = []; let size = 0;
                    for await (const chunk of request) { size += chunk.length; if (size > 256 * 1024) return send(413, { error: 'Too long.' }), true; parts.push(chunk); }
                    body = Buffer.concat(parts);
                }
                const answer = await annotations.fetch(name, request, { rest: annotating[2].slice(3).replace(/^\//, ''), search: new URL(request.url ?? '/', 'http://local').search, body });
                const bytes = Buffer.from(await answer.arrayBuffer());
                response.writeHead(answer.status, { ...headers, 'content-type': answer.headers.get('content-type') ?? 'application/json; charset=utf-8', 'content-length': bytes.length, 'cache-control': 'no-store' });
                response.end(bytes);
                return true;
            }
            return send(405, { error: 'Not here.' }), true;
        }
        if (pathname.startsWith('/api/files/')) {
            if (request.method === 'POST' && !originOk(request.headers)) return send(403, { error: 'This request does not come from this site.' }), true;
            const answer = await changeRoute(request.method, pathname.slice('/api'.length), query, request, attached, undefined, { offline: conversations.list().find((x) => x.name === query.get('c'))?.offline === true });
            if (answer?.picture) {
                response.writeHead(200, { ...headers, ...IMAGE_HEADERS, 'content-type': answer.picture.type, 'content-length': answer.picture.bytes.length, etag: `"${answer.picture.version}"` });
                response.end(answer.picture.bytes);
                return true;
            }
            if (answer?.page) { response.writeHead(200, answer.page.headers); response.end(answer.page.body); return true; }
            if (answer) return send(answer[0], answer[1]), true;
        }
        if (request.method === 'GET') {
            if (pathname === '/api/tools') return send(200, conversations.tools()), true;
            if (pathname === '/api/conversations' && request.member) {
                /* A member (#431): those it was given and those it made, as the list draws them, nothing of the server's. */
                const m = request.member;
                /* (What it may do of each: asked of the gate, letter by letter.) */
                const lettersOf = (name) => ['r', 'w', 'x'].filter((l) => m.may(`conversation:${name}`, l)).join('');
                /* Its lists (16-12): those given to it that this member may read -- the conversation's Lists button. */
                const given = binders?.givenIds?.() ?? {};
                /* Its folders, repositories and mailboxes (16-12, the owner's rule: a conversation's assets are its
                   people's): those this member may read, at its own level -- never more than the conversation was given. */
                const kindOf = new Map((resources?.list?.() ?? []).map((r) => [r.name, r.type === 'git' || r.type === 'mailbox' ? r.type : 'folder']));
                const resourcesOf = (name) => (resources?.of?.(name) ?? []).filter((r) => m.mayRead(`${kindOf.get(r.name) ?? 'folder'}:${r.name}`))
                    .map((r) => ({ name: r.name, access: r.access === 'write' && m.may(`${kindOf.get(r.name) ?? 'folder'}:${r.name}`, 'w') ? 'write' : 'read' }));
                const listsOf = (name) => { const ids = (given[name] ?? []).filter((id) => m.may(`list:${id}`, 'r')); return ids.length ? { lists: ids.length, waiting: 0 } : null; };
                return send(200, conversations.list().filter((c) => lettersOf(c.name)).map((c) => {
                    const rights = lettersOf(c.name);
                    /* An autonomy running in it (#515): its banner, and its Stop -- decided by the gate when tapped. */
                    return { ...memberView({ ...c, owner: own(`conversation:${c.name}`) ?? undefined }, rights, m.email), ...(listsOf(c.name) ? { lists: listsOf(c.name) } : {}), work: c.work, resources: resourcesOf(c.name), talk: rights.includes('r') ? (talk?.brief(c.name) ?? null) : null, lease: rights.includes('r') ? (tethers?.leaseOf(c.name) ?? null) : null };
                })), true;
            }
            /* THE ACCESS PAGE (#506): who owns what, who reaches what, what is linked -- from the one component; a
               member's, kept to what it may read (accessmap.mjs). */
            if (pathname === '/api/access/overview' && accessOwnership) {
                const title = (type, thing, name) => (type === 'conversation' ? thing.title || name : type === 'box' ? thing.name : type === 'access' || type === 'list' || type === 'page' ? thing.title : name);
                return send(200, accessOverview({ ownership: accessOwnership, accounts: () => team?.list?.() ?? [], people: team?.people ?? null, title,
                    member: request.member ? { email: request.member.email, may: (asset, letter) => request.member.may(asset, letter) } : null })), true;
            }
            if (pathname === '/api/conversations') {
                const lists = binders?.given() ?? {};
                return send(200, conversations.list().map((c) => ({ ...withOwner(c, 'conversation'), lists: lists[c.name] ?? null, resources: resources?.of(c.name) ?? [], secrets: secrets?.of(c.name) ?? [], ephemeralSecrets: secrets?.liveFor(c.name) ?? [], answerer: answerer?.of(c.name) ?? null, wakeups: wakeups?.of(c.name) ?? null, health: health?.of(c.name) ?? null, talk: talk?.brief(c.name) ?? null, lease: tethers?.leaseOf(c.name) ?? null }))), true;
            }
            /* A member's (#431 step 2): its own folders, and to which of ITS conversations each is given -- never
               the administrators' conversations' names. */
            if (pathname === '/api/resources' && resources && request.member) {
                const m = request.member;
                const kind = (r) => (r.type === 'git' || r.type === 'mailbox' ? r.type : 'folder');
                const ownsIt = (r) => own(`${kind(r)}:${r.name}`) === m.email;
                return send(200, resources.list().filter((r) => m.mayRead(`${kind(r)}:${r.name}`)).map((r) => ({ ...withOwner(r, kind(r)), mine: ownsIt(r), access: m.may(`${kind(r)}:${r.name}`, 'w') ? 'write' : 'read', attachments: Object.fromEntries(Object.entries(r.attachments ?? {}).filter(([c]) => m.mayRead(`conversation:${c}`))) }))), true;
            }
            if (pathname === '/api/resources' && resources) return send(200, resources.list().map((r) => withOwner(r, 'folder'))), true;
            if (pathname === '/api/shortcuts' && shortcuts) return send(200, shortcuts.list()), true;
            /* A member's (#431 step 2): its own keys' names, and which of ITS conversations has each. */
            if (pathname === '/api/secrets' && secrets && request.member) {
                const m = request.member;
                const ownsIt = (x) => own(`secret:${x.name}`) === m.email;
                return send(200, secrets.list().filter((x) => !x.hostOnly && m.may(`secret:${x.name}`, 'x')).map((x) => ({ ...withOwner(x, 'secret'), mine: ownsIt(x), conversations: (x.conversations ?? []).filter((c) => m.mayRead(`conversation:${typeof c === 'string' ? c : c?.name}`)) }))), true;
            }
            if (pathname === '/api/secrets' && secrets) return send(200, secrets.list().map((x) => (x.hostOnly ? x : withOwner(x, 'secret')))), true;
            /* The providers and models OpenCode knows (models.dev), for a conversation made with it (03-11). */
            if (pathname === '/api/catalog/models' && catalogue) return send(200, { providers: await catalogue.providers() }), true;
            /* The owner's asset groups (groups.mjs): a label and the asset ids each
               holds. Distinct from /api/groups/* above, which are the conversation
               list's folders. */
            if (pathname === '/api/asset-groups' && groups) return send(200, groups.list()), true;
            /* Rooms (#268, rooms.mjs): a thread shared by several AIs, the person and boxes. */
            /* A member: the rooms it may read (#431 step 4). */
            if (pathname === '/api/rooms' && rooms && request.member) return send(200, rooms.list().filter((r) => request.member.mayRead(`room:${r.id}`)).map((r) => ({ ...roomTold(r), unread: 0, mayPost: request.member.may(`room:${r.id}`, 'w') && (r.members ?? []).filter((m) => m.kind === 'ai' && m.host).every((m) => request.member.may(`conversation:${m.ref}`, 'w')) }))), true;
            if (pathname === '/api/rooms' && rooms) return send(200, rooms.list()), true;
            const roomTalk = /^\/api\/rooms\/([0-9a-f-]{36})\/talk$/.exec(pathname);
            /* A file attached in a room, opened from its thread. */
            const roomFile = /^\/api\/rooms\/([0-9a-f-]{36})\/file$/.exec(pathname);
            if (roomFile && rooms) {
                const file = await download(rooms.filesOf(roomFile[1]), query.get('p') ?? '');
                response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': file.size,
                    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` });
                file.stream.pipe(response);
                return true;
            }
            /* WHAT AN AI SHOWED IN A ROOM (06-11): read from its own conversation, with that conversation's rights --
               its work folder, a folder attached to it -- only when it showed or cited it in this room (rooms.shownFile). */
            const roomShown = /^\/api\/rooms\/([0-9a-f-]{36})\/shown$/.exec(pathname);
            if (roomShown && rooms) {
                const { conversation, tab, inner } = rooms.shownFile(roomShown[1], query.get('o') ?? '');
                const folder = (need) => {
                    if (need === 'write') throw new Refusal(403, 'Read only, from a room.');
                    if (tab === WORK_TAB) {
                        if (conversations.list().find((x) => x.name === conversation)?.work !== 'kept' || !resources) throw new Refusal(404, 'This conversation works on the disk of its machine: its files are not kept here.');
                        return resources.workFolder(conversation);
                    }
                    if (!resources?.of(conversation).some((r) => r.name === tab)) throw new Refusal(404, 'No such folder.');
                    return resources.folder(tab);
                };
                if (query.get('thumb') === '1') {
                    const answer = await changeRoute('GET', '/files/thumb', new URLSearchParams({ p: inner }), request, folder);
                    response.writeHead(200, { ...headers, ...IMAGE_HEADERS, 'content-type': answer.picture.type, 'content-length': answer.picture.bytes.length, etag: `"${answer.picture.version}"` });
                    response.end(answer.picture.bytes);
                    return true;
                }
                const file = await download(folder(), inner);
                response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': file.size,
                    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'x-shown-by': encodeURIComponent(conversation) });
                file.stream.pipe(response);
                return true;
            }
            /* A mail an AI of a room cited there: opened as in its conversation's chat (Reply goes to that chat, x-mail-of). */
            const roomMail = /^\/api\/rooms\/([0-9a-f-]{36})(\/mail\/open|\/mail\/page)$/.exec(pathname);
            if (roomMail && rooms) {
                const c = rooms.mailFrom(roomMail[1], query.get('ref') ?? '');
                return await mailRoute(roomMail[2], query, response, { tethers, headers: { ...headers, 'x-mail-of': encodeURIComponent(c) }, who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' }, may: () => true, offline: conversations.list().find((x) => x.name === c)?.offline === true, of: c });
            }
            /* (A member reading it: the room stays unread for its owner -- the read mark is the owner's.) */
            if (roomTalk && rooms && request.member) { const last = Number(query.get('last')); const got = rooms.read(roomTalk[1], { ...(Number.isInteger(last) && last > 0 ? { last } : {}), seen: false }); return send(200, { ...got, room: roomTold(got.room) }), true; }
            if (roomTalk && rooms) { const last = Number(query.get('last')); return send(200, rooms.read(roomTalk[1], { ...(Number.isInteger(last) && last > 0 ? { last } : {}), ...(request.member ? { seen: false } : {}) })), true; }
            /* A member (16-12): the mailboxes it may read (through a conversation it has), as its Assets tab counts them --
               never where they are fetched from nor as whom. */
            if (pathname === '/api/mailboxes' && mailboxes && request.member) return send(200, mailboxes.list().filter((m) => request.member.mayRead(`mailbox:${m.name}`)).map((m) => ({ name: m.name, messages: m.messages, syncedAt: m.syncedAt, ...(m.failure ? { failure: m.failure } : {}) }))), true;
            if (pathname === '/api/mailboxes' && mailboxes) return send(200, mailboxes.list()), true;
            /* Which providers and kinds an account can be connected for here. */
            /* The USB authorization window of whoever asks, and the trace of what was done in it (usbwindow.mjs). */
            if (pathname === '/api/usb-window' && tethers?.usbWindow) { const who = request.member?.email ?? 'owner'; return send(200, { ...tethers.usbWindow.state(who), admin: !request.member, audit: tethers.usbWindow.audit(who, 12) }), true; }
            if (pathname === '/api/accounts' && accounts) return send(200, { supported: accounts.supported() }), true;
            /* Assets > Access: the targets, who was given each at which level, the
               calls waiting, and the recent journal -- all the page needs to read. */
            /* Each call waiting carries `view`: the card Parley draws for it (demandes.mjs), the same as in the thread. */
            /* A member: the accesses it may use or owns, given to conversations it may read -- nothing else of Tether's. */
            if (pathname === '/api/tether' && tethers && request.member) {
                const m = request.member;
                const data = (await tethers.act('state', {}, ''))?.data ?? {};
                const assetOf = (t) => (t.kind === 'voicebox' ? (t.config?.box ? `box:${t.config.box}` : '') : t.kind === 'device' || t.connector === 'annotepage' || t.connector === 'timers' || t.connector === 'page' ? '' : ownership?.assetOf('access', t.id) ?? '');
                /* (16-12, the owner's rule) An access given to a conversation it reads: shown, to be read there (its mail,
                   its calendars, its contacts -- access.mjs) -- as who has it says, not where it lives. */
                const readThere = (t) => Object.entries(t.grants ?? {}).some(([who, g]) => who.startsWith('conversation:') && g?.level && g.level !== 'none' && m.mayRead(who));
                const uses = (t) => { const a = assetOf(t); return m.may(a, 'own') || m.may(a, a.startsWith('box:') ? 'r' : 'x'); };
                const sees = (t) => { const a = assetOf(t); return Boolean(a) && (uses(t) || (!a.startsWith('box:') && readThere(t))); };
                const targets = (Array.isArray(data.targets) ? data.targets : []).filter(sees).map((t) => ({ ...(uses(t) ? t : { id: t.id, title: t.title, kind: t.kind, connector: t.connector, ...(t.createdAt ? { createdAt: t.createdAt } : {}), config: { provider: t.config?.provider, user: t.config?.user } }), mine: m.may(assetOf(t), 'own'), grants: Object.fromEntries(Object.entries(t.grants ?? {}).filter(([who]) => who.startsWith('conversation:') && m.mayRead(who))) }));
                const ids = new Set(targets.map((t) => t.id));
                const given = Object.fromEntries(Object.entries(tethers.given() ?? {}).filter(([c]) => m.mayRead(`conversation:${c}`)).map(([c, v]) => [c, Array.isArray(v) ? v.filter((x) => ids.has(x?.id ?? x?.target ?? x)) : v]));
                /* Its calls waiting (13-12): those it may decide, as POST /api/tether/decide says (access.mjs) -- it owns
                   the conversation that asks, or the access it uses. Were never shown: a member's AI asked in vain. */
                const byId = new Map((Array.isArray(data.targets) ? data.targets : []).map((t) => [t.id, t]));
                /* The access's own asset, as the list above names it (a voice box: box:<id>, not access:<id>). */
                const decides = (q) => { const agent = String(q?.agent?.id ?? ''); const t = q?.target?.id ? byId.get(q.target.id) : undefined; const a = t ? assetOf(t) : q?.target?.id ? (ownership?.assetOf('access', q.target.id) ?? '') : '';
                    return (agent.startsWith('conversation:') && m.may(agent, 'own')) || (Boolean(a) && m.may(a, 'own')); };
                /* Its conversation named on the card only when the member reads it. */
                const convOf = (q) => { const a = String(q?.agent?.id ?? ''); if (!a.startsWith('conversation:') || !m.mayRead(a)) return ''; const c = conversations.list().find((x) => x.name === a.slice(13)); return c?.title || c?.name || ''; };
                const approvals = (Array.isArray(data.approvals) ? data.approvals : []).filter(decides).map((q) => { try { return { ...q, view: demandeView(q, { conv: convOf(q) }) }; } catch { return q; } });
                return send(200, { given, changes: 0, targets, approvals }), true;
            }
            if (pathname === '/api/tether' && tethers) {
                const r = await tethers.act('state', { agent: query.get('agent') ?? undefined }, '');
                const data = r.data ?? {};
                /* An administrator sees every conversation: the card names the one that asks. */
                const convOf = (q) => { const a = String(q?.agent?.id ?? ''); if (!a.startsWith('conversation:')) return ''; const c = conversations.list().find((x) => x.name === a.slice(13)); return c?.title || c?.name || ''; };
                const approvals = Array.isArray(data.approvals) ? data.approvals.map((q) => { try { return { ...q, view: demandeView(q, { conv: convOf(q) }) }; } catch { return q; } }) : data.approvals;
                /* Each paired browser: connected or not, and the tabs its person granted (browsers.mjs). Never a token. */
                const browsersNow = tethers.browsers ? { browsers: tethers.browsers.all(), browsersWaiting: tethers.browsers.waiting() } : {};
                /* Each MCP server's kept sign-in client, as the page shows it: its id, a secret kept or not -- never the secret. */
                /* requests to the AI (06-12): given with every conversation, never shown as an access of its own */
                if (Array.isArray(data.targets)) data.targets = data.targets.filter((x) => x.connector !== 'annotepage' && x.connector !== 'settings' && x.connector !== 'timers' && x.connector !== 'page');
                const targets = Array.isArray(data.targets) && tethers.oauth?.shown ? data.targets.map((x) => { if (x.kind !== 'mcp') return x; const client = tethers.oauth.shown(x.id); return client ? { ...x, client } : x; }) : data.targets;
                return send(200, { given: tethers.given(), changes: tethers.changes(), ...data, ...(targets ? { targets } : {}), ...(approvals ? { approvals } : {}), ...browsersNow }), true;
            }
            if (pathname === '/api/git-keys' && gitAccess) return send(200, gitAccess.keys()), true;
            if (pathname === '/api/git-hosts' && gitAccess) return send(200, gitAccess.hosts()), true;
            if (pathname === '/api/platform' && platform) return send(200, platform), true;
            if (pathname === '/api/instance' && instance) return send(200, instance.about()), true;
            /* The sign-in companions (signinhelp.mjs, 15-11): the general one, each conversation's own, their browsers. */
            if (pathname === '/api/signin-companion' && conversations.signinHelp) return send(200, conversations.signinHelp.view()), true;
            if (pathname === '/api/shelf' && shelf) return send(200, shelf.about()), true;
            /* Settings, Updates (updates.mjs): what runs, what is out, the mode, what happened. */
            if (pathname === '/api/updates' && updates) return send(200, updates.about()), true;
            /* Who may sign in (operators.mjs): none in local mode. */
            const reactOf = /^\/api\/conversations\/([^/]+)\/health-react$/.exec(pathname);
            if (reactOf && reacting) return send(200, reacting.settings(decodeURIComponent(reactOf[1]))), true;
            if (pathname === '/api/jobs' && conversations.jobs) {
                return send(200, withUpdates(conversations.jobs, conversations.list?.() ?? [], updates?.about().history ?? [])), true;
            }
            /* A job's log (jobs.mjs): read when its line is opened, never with the list, which stays light. */
            if (pathname === '/api/jobs/log' && conversations.jobs) {
                const job = conversations.jobs.log(query.get('id') ?? '');
                if (!job) throw new Refusal(404, 'No such job.');
                return send(200, job), true;
            }
            if (pathname === '/api/events' && events) {
                const ask = { kind: query.get('kind') ?? '', conversation: query.get('conversation') ?? '', q: query.get('q') ?? '', before: query.get('before') ?? '', limit: Math.min(1000, Number(query.get('limit')) || 200) };
                const said = events.list(ask);
                /* What the updater did is in its own history (updates.mjs): said here too, as it said it. */
                const words = { done: 'done', failed: 'failed', 'rolled-back': 'did not work: went back' };
                const updated = !ask.conversation && (!ask.kind || ask.kind === 'update') ? (updates?.about().history ?? []).map((h) => ({ at: h.at, kind: 'update', text: `${h.action === 'rollback' ? 'Back' : 'Update'} ${h.from ?? '?'} → ${h.to ?? '?'}: ${words[h.result] ?? h.result ?? ''}${h.why ? ` (${h.why})` : ''}` }))
                    .filter((e) => e.at && (!ask.before || e.at < ask.before) && (!ask.q || e.text.toLowerCase().includes(ask.q.toLowerCase()))) : [];
                return send(200, [...said, ...updated].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, ask.limit)), true;
            }
            if (pathname === '/api/history' && history) {
                const of = query.get('of') ?? 'server';
                if (of !== 'server' && !conversations.list().some((c) => c.name === of)) throw new Refusal(404, 'No such conversation.');
                const curves = history.series(of, query.get('span') ?? '1h');
                /* The reserve as a level of the curve: where what is used meets what must stay free. */
                if (of === 'server' && capacity) {
                    const a = await capacity.about().catch(() => null);
                    const disk = a?.disk ?? a?.disks?.find?.((d) => d.holds?.includes('machines'));
                    curves.reserve = {
                        memory: a?.memory?.totalMb ? Math.max(0, 100 - (a.reserve.memoryMb / a.memory.totalMb) * 100) : null,
                        disk: disk?.sizeMb ? Math.max(0, 100 - (a.reserve.diskMb / disk.sizeMb) * 100) : null,
                    };
                }
                return send(200, curves), true;
            }
            if (pathname === '/api/history/all' && history) {
                const a = capacity ? await capacity.about().catch(() => null) : null;
                const room = capacity ? await capacity.room().catch(() => null) : null;
                /* What each machine's disk takes on this server, measured now and then (known asleep too). */
                const held = new Map((a?.usage?.machines?.each ?? []).map((x) => [x.name, x.mb]));
                const machines = conversations.list().filter((c) => ['ready', 'restarting', 'moving'].includes(c.phase)).map((c) => ({
                    name: c.name, memoryMb: c.memoryMb, cores: c.cpus ?? 1, asleep: c.asleep === true,
                    /* Its disk as its machine sees it when known, else the size it was given. */
                    diskMb: health?.of(c.name)?.disks?.['/']?.sizeMb ?? (c.diskGb ?? DISK_GB) * 1024, hostDiskMb: held.get(c.name),
                }));
                return send(200, history.together(query.get('span') ?? '1h', machines, { memoryMb: a?.memory?.totalMb, cores: room?.cpu?.cores, diskMb: a?.disk?.sizeMb })), true;
            }
            /* What this server asked of the host, by 5-minute window, and its own event loop (vm.mjs HostTally). */
            if (pathname === '/api/server/load' && serverLogs) return send(200, serverLogs.load()), true;
            if (pathname === '/api/server/logs' && serverLogs) { const r = await serverLogs.start(query.get('source') ?? 'clavarium', query.get('span') ?? '10m', undefined, { from: query.get('from') || undefined, until: query.get('until') || undefined, lines: query.get('lines') || undefined }); return send(r.pending ? 202 : 200, r), true; }
            if (pathname === '/api/machines/disks' && machinesMove) return send(200, await machinesMove.disks()), true;
            if (pathname === '/api/machines/places' && machinesMove) return send(200, await machinesMove.places()), true;
            if (pathname === '/api/machines/moving' && machinesMove) return send(200, await machinesMove.moving()), true;
            if (pathname === '/api/wifi' && wifi) return send(200, await wifi.status()), true;
            if (pathname === '/api/wifi/scan' && wifi) return send(200, await wifi.scan()), true;
            if (pathname === '/api/meshcentral' && meshcentral) return send(200, await meshcentral.status()), true;
            /* Each account with its role and, for a member, the conversations it was given (#419). */
            /* WHO HAS ACCESS TO ONE THING (#431): one route for every type (and the old ones, one release), ownership.mjs. */
            if (ownership && assetRoute()) return await accessRoute(), true;
            if (pathname === '/api/groups' && team?.people) return send(200, { groups: team.people.groups().map((g) => ({ ...g, given: team.grants?.of(`group:${g.name}`, 'conversation').map((x) => ({ name: x.name, rights: x.rights })) ?? [] })) }), true;
            if (pathname === '/api/operators') return send(200, team ? { operators: team.list().map((o) => ({ ...o, role: team.people?.roleOf(o.email) ?? 'admin', ...(team.people?.roleOf(o.email) === 'member' ? { given: givenTo(o.email), quota: team.people?.quotaOf?.(o.email) ?? null, proposals: team.people?.proposalsOn?.(o.email) !== false, ...roomOf(o.email) } : {}) })), me: identity, defaultRole: team.people?.defaultRole?.() ?? 'admin', ...(ownership && ownership.mode !== 'registry' ? { accessMode: ownership.mode } : {}) } : { local: true }), true;
            if (pathname === '/api/binder/people' && binders) return send(200, { people: binders.people(identity), changes: `${BOOT}:${binders.changes()}` }), true;
            if (pathname === '/api/certificate' && certificate) return send(200, await certificate.about({ fresh: query.get('fresh') === '1' })), true;
            /* This server's disk and memory (capacity.mjs): everything for Settings; only whether it is high for the list. */
            if (pathname === '/api/server' && capacity) return send(200, await capacity.about()), true;
            /* Settings, Machines: each machine, the VM manager, this server's two choices (machinelist.mjs). */
            if (pathname === '/api/server/machines' && machineList) return send(200, await machineList.list()), true;
            if (pathname === '/api/server/brief' && capacity) return send(200, { ...(await capacity.brief()), machines: platform?.machines ?? true }), true;
            if (pathname === '/api/alerts' && alerts) return send(200, alerts.about()), true;
            if (pathname === '/api/flows' && setup) return send(200, setup.graph()), true;
            if (pathname === '/api/setup/import' && setup) return send(200, setup.job()), true;
            if (pathname === '/api/setup/bundle' && setup && bundles) {
                const flow = query.get('flow') || undefined;
                const made = setup.exportText({ flow });
                const folders = JSON.parse(made.text).nodes.filter((n) => n.kind === 'folder').map((n) => n.name);
                if (query.get('stats') === '1') return send(200, { name: made.name, folders: bundles.folderStats(folders) }), true;
                const file = `${(made.name || 'setup').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'setup'}.clavarium.tar.gz`;
                response.writeHead(200, { ...headers, 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${file}"` });
                await bundles.pack(made.text, folders, response).catch((error) => { console.error(`bundle: ${error.message}`); response.destroy(); });
                return true;
            }
            const looked = /^\/api\/conversations\/([^/]+)\/health$/.exec(pathname);
            if (looked && health) return send(200, health.of(decodeURIComponent(looked[1]))), true;
            /* The words of the chat screen, for a screen whose language is `lang`; and the owner's choice of them. */
            if (pathname === '/api/talk/words' && talk) return send(200, talk.words(query.get('lang') ?? 'en', team?.langOf?.(identity) ?? null)), true;
            /* Its own page's language (#515): what this account chose, and the server's. */
            /* Who looks (16-12): its own address, for its chat to name the others and never itself. */
            /* A member's page (19-12, first-glance audit item 4): what it may use, to show nothing else -- whether it
               may make conversations (room given), and whether it owns something whose access it manages. */
            if (pathname === '/api/me') {
                const m = request.member;
                const owns = () => { try { return (accessOwnership?.types() ?? []).some((type) => accessOwnership.ownedBy(m.email, type).length > 0); } catch { return false; } };
                return send(200, { email: identity || null, ...(m ? { makes: (m.quota?.()?.mb ?? 0) > 0, owns: owns() } : {}) }), true;
            }
            if (pathname === '/api/me/lang') return send(200, { lang: team?.langOf?.(identity) ?? null, server: talk?.settings().lang ?? 'device', accounts: Boolean(team) }), true;
            if (pathname === '/api/talk/settings' && talk) return send(200, talk.settings()), true;
            if (pathname === '/api/talk/thread' && talk) return send(200, talk.thread()), true;
            if (pathname === '/api/talk/window' && talk) return send(200, talk.window()), true;
            const searched = /^\/api\/conversations\/([^/]+)\/talk\/search$/.exec(pathname);
            if (searched && talk) return send(200, talk.search(decodeURIComponent(searched[1]), query.get('q') ?? '')), true;
            const guided = /^\/api\/conversations\/([^/]+)\/guide$/.exec(pathname);
            if (guided && guide) return send(200, guide.about(decodeURIComponent(guided[1]))), true;
            const tagged = /^\/api\/conversations\/([^/]+)\/talk\/tags$/.exec(pathname);
            if (tagged && talk) return send(200, talk.tags(decodeURIComponent(tagged[1]))), true;
            const summed = /^\/api\/conversations\/([^/]+)\/talk\/topic$/.exec(pathname);
            if (summed && talk) return send(200, { name: query.get('name'), summary: talk.topicSummary(decodeURIComponent(summed[1]), query.get('name')) }), true;
            const talked = /^\/api\/conversations\/([^/]+)\/talk$/.exec(pathname);
            if (talked && talk) return send(200, talk.of(decodeURIComponent(talked[1]), query)), true;
            /* Its docket: the reminders its tool set, the newest events (dockets.mjs). */
            const docketRead = /^\/api\/conversations\/([^/]+)\/docket$/.exec(pathname);
            if (docketRead && wakeups) return send(200, wakeups.docketOf(decodeURIComponent(docketRead[1]))), true;
            const answered = /^\/api\/conversations\/([^/]+)\/answerer\/log$/.exec(pathname);
            if (answered && answerer) return send(200, answerer.log(decodeURIComponent(answered[1]))), true;
            /* A repository: where its commits go, and what would go now. */
            const repo = /^\/api\/git\/([a-z0-9-]{1,32})(\/outgoing|\/outgoing-all|\/known|\/keep)?$/.exec(pathname);
            const drawn = /^\/api\/git\/([a-z0-9-]{1,32})\/(graph|commit)$/.exec(pathname);
            if (drawn && gitReview) return send(200, drawn[2] === 'graph' ? await gitReview.graph(drawn[1]) : await gitReview.commit(drawn[1], query.get('id'), query.get('base'))), true;
            if (repo && repo[2] === '/keep' && gitKeeper) return send(200, gitKeeper.about(repo[1])), true;
            /* With what is being sent now (gitkeeper.mjs): a page that left and came back says it, and joins it. */
            const inFlight = (x) => (x && typeof x === 'object' && !Array.isArray(x) && gitKeeper?.sending ? { ...x, sending: gitKeeper.sending(repo[1]) } : x);
            if (repo && repo[2] === '/known' && gitReview) return send(200, inFlight(await gitReview.known(repo[1]))), true;
            if (repo && repo[2] === '/outgoing-all' && gitReview) return send(200, inFlight(await gitReview.outgoingAll(repo[1]))), true;
            if (repo && repo[2] === '/outgoing' && gitReview) return send(200, inFlight(await gitReview.outgoing(repo[1], { target: query.get('target') ?? undefined, branch: query.get('branch') ?? undefined }))), true;
            if (repo && gitReview) return send(200, repo[2] ? await gitReview.outgoing(repo[1], { target: query.get('target') ?? undefined, branch: query.get('branch') ?? undefined }) : gitReview.settings(repo[1])), true;
            const watched = /^\/api\/conversations\/([^/]+)\/signin$/.exec(pathname);
            if (watched && signin) {
                const conversation = decodeURIComponent(watched[1]);
                const settings = signin.settings(conversation);
                /* A mailbox that cannot be read just now is not an error of the page. */
                const items = settings.configured ? await signin.recent(conversation).catch((e) => ({ failure: e.message })) : [];
                return send(200, { ...settings, items: Array.isArray(items) ? items : [], failure: items.failure ?? null }), true;
            }
            /* Its machine: the action running, step by step, and the last report (conversations.mjs, machineState). */
            const machineOf = /^\/api\/conversations\/([^/]+)\/machine$/.exec(pathname);
            if (machineOf) return send(200, conversations.machineState(decodeURIComponent(machineOf[1]))), true;
            const sending = /^\/api\/conversations\/([^/]+)\/git\/([a-z0-9-]{1,32})\/auto$/.exec(pathname);
            if (sending && gitKeeper) return send(200, gitKeeper.auto(sending[2], decodeURIComponent(sending[1]))), true;
            /* Back from signing in to an external MCP server (mcpoauth.mjs): the owner's browser, sent here by the
               provider. A page, not JSON; its state is the proof it was started from this page. */
            if (pathname === BACK_PATH && tethers?.oauth) {
                let page;
                /* Said in the language of the page that started it; one never started here, in the browser's. */
                const lang = String(request.headers['accept-language'] ?? '').slice(0, 2);
                try { const done = await tethers.oauth.finish({ tethers }, { code: query.get('code'), state: query.get('state'), error: query.get('error') }); page = backPage({ ok: true, title: done.title, lang: done.lang, back: done.back, sameTab: done.sameTab }); }
                catch (error) { page = backPage({ ok: false, message: error instanceof Refusal ? error.message : '', why: error?.why ?? 'failed', lang: error?.lang ?? lang, back: error?.back }); }
                response.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(page);
                return true;
            }
            return send(404, { error: 'Not found.' }), true;
        }
        if (request.method !== 'POST' && !(request.method === 'PUT' && pathname.startsWith('/api/assets/'))) return send(405, { error: 'Method not allowed.' }), true;
        /* A file the person attaches to a message of the chat: the body is the file. */
        const attaching = /^\/api\/conversations\/([^/]+)\/talk\/file$/.exec(pathname);
        if (attaching && talk) {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'application/octet-stream') return send(403, { error: 'This request does not come from this site.' }), true;
            const attached = await talk.attach(decodeURIComponent(attaching[1]), query.get('name') ?? '', request);
            /* A member whose right went while its file came: not given back to it (#431, audit 10 of the door). */
            if (request.member && !request.member.still()) return send(403, { error: 'This conversation is not shared with you any more.' }), true;
            return send(201, attached), true;
        }
        /* A file the person attaches in a room (06-11): the same as in a chat, kept in the room. */
        const roomAttaching = /^\/api\/rooms\/([0-9a-f-]{36})\/talk\/file$/.exec(pathname);
        if (roomAttaching && rooms) {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'application/octet-stream') return send(403, { error: 'This request does not come from this site.' }), true;
            return send(201, await rooms.attach(roomAttaching[1], query.get('name') ?? '', request)), true;
        }
        /* A flow with its files, sent from the page: the body is the .tar.gz. */
        if (pathname === '/api/setup/bundle' && setup && bundles) {
            if (!originOk(request.headers) || request.headers['content-type'] !== 'application/octet-stream') return send(403, { error: 'This request does not come from this site.' }), true;
            const got = await bundles.receive(request);
            try { return send(200, { id: got.id, bytes: got.bytes, ...bundles.open(got.id) }), true; } catch (error) { bundles.forget(got.id); throw error; }
        }
        if (!originOk(request.headers) || !String(request.headers['content-type'] ?? '').startsWith('application/json')) {
            return send(403, { error: 'This request does not come from this site.' }), true;
        }
        const body = await readBody(request, pathname === '/api/setup/preview' || pathname === '/api/setup/import' ? SETUP_BODY_MAX : BODY_MAX);
        if (request.stillAllowed && !request.stillAllowed()) throw new Refusal(403, 'Your account changed: sign in again.');
        /* A SIGN-IN CODE (#405): answered before anything below can see this body (the journal, say). */
        const codeOf = /^\/api\/conversations\/([^/]+)\/signin-code$/.exec(pathname);
        if (codeOf && conversations.signinHelp) return send(200, await conversations.signinHelp.enterCode(decodeURIComponent(codeOf[1]), body?.code)), true;
        /* READ ALOUD (16-12): one part of an answer, in the voice the boxes speak with; the next asked while it plays. */
        if (request.method === 'POST' && pathname === '/api/voice/speak') {
            if (!speaker) throw new Refusal(503, 'Nothing can speak here.');
            const parts = aloudParts(typeof body?.text === 'string' ? body.text : '');
            const part = Number(query.get('part') ?? 0);
            if (!parts.length) throw new Refusal(400, 'Nothing to read aloud.');
            if (!Number.isInteger(part) || part < 0 || part >= parts.length) throw new Refusal(400, `A part from 0 to ${parts.length - 1}.`);
            if (!speakAllowed(identity || 'owner')) throw new Refusal(429, 'Too much read aloud this minute: wait a little.');
            const pcm = await speaker(parts[part]);   /* 16 kHz 16-bit mono, as a box is given */
            const wav = wavOf(Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
            response.writeHead(200, { ...headers, 'content-type': 'audio/wav', 'content-length': wav.length, 'x-parts': String(parts.length), 'x-part-text': encodeURIComponent(parts[part].slice(0, CUT_AFTER_MAX)), 'cache-control': 'no-store' });
            response.end(wav);
            return true;
        }
        /* What was done, once it was done: said in What happened (events.mjs), for those worth saying. */
        if (events) { const answer = send; send = (status, out) => { if (status < 300) { try { events.fromRequest(pathname, body, identity, out); } catch { /* never in the way */ } } answer(status, out); }; }
        if (rooms && pathname.startsWith('/api/rooms')) {
            /* A member's words in a room (the gate checked the room and each AI they go to): in its own name. */
            if (request.member) { const got = await rooms.say(/^\/api\/rooms\/([0-9a-f-]{36})\/talk$/.exec(pathname)[1], String(body?.text ?? ''), { to: body?.to, member: request.member.email }); return send(201, { ...got, room: roomTold(got.room) }), true; }
            if (pathname === '/api/rooms') return send(201, rooms.create(body ?? {})), true;
            const r = /^\/api\/rooms\/([0-9a-f-]{36})(\/remove|\/talk)?$/.exec(pathname);
            if (r && !r[2]) return send(200, rooms.change(r[1], body ?? {})), true;
            if (r && r[2] === '/remove') { rooms.remove(r[1]); return send(200, { removed: r[1] }), true; }
            if (r && r[2] === '/talk') return send(201, await rooms.say(r[1], body?.text, { to: body?.to, files: body?.files })), true;
        }
        /* (The name held by an archive and a damaged registry are checked inside memberCreate, for every way in.) */
        if (pathname === '/api/conversations' && request.member) return send(201, await memberCreate({ conversations, talk, person: request.member, body: body ?? {} })), true;
        if (pathname === '/api/conversations') {
            await conversations.admit?.(body);
            const made = conversations.create(body);
            /* Its chat on from the start (02-11), unless asked otherwise ("More": Chat off); a work folder on the
               machine's disk has no place for it. */
            /* Made with OpenCode and its settings (03-11): its key given to it, and its model written where OpenCode
               reads it (its work folder's opencode.json), once its machine is built. */
            const oc = made.tool === 'opencode' && body?.opencode ? openCodeConfig(body.opencode) : null;
            if (oc) {
                const name = made.name; const until = Date.now() + 30 * 60_000;
                const setUp = async () => {
                    const c = conversations.list().find((x) => x.name === name);
                    if (!c || Date.now() > until) return;
                    if (c.phase !== 'ready') { setTimeout(() => { void setUp(); }, 2000).unref?.(); return; }
                    try { secrets?.attach(name, String(body.opencode.secret), true); await secrets?.deliver(name).catch(() => {}); } catch { /* given from its settings */ }
                    try { const dir = resources.workFolder(name); writeFileSync(`${dir}/opencode.json`, `${JSON.stringify(oc, null, 2)}\n`, { flag: 'wx', mode: 0o644 }); } catch { /* one there already is kept */ }
                };
                void setUp();
            }
            if (body?.chat !== false && talk) {
                /* Its work folder exists once it is built: the chat is put in then (a few minutes at most). */
                const name = made.name; const until = Date.now() + 30 * 60_000;
                const tryOn = async () => {
                    const c = conversations.list().find((x) => x.name === name);
                    if (!c || Date.now() > until) return;
                    if (c.phase === 'ready') { try { await talk.set(name, true); void guide?.changed(name).catch(() => {}); } catch { /* left off: its settings turn it on */ } return; }
                    setTimeout(() => { void tryOn(); }, 2000).unref?.();
                };
                void tryOn();
            }
            return send(201, made), true;
        }
        /* The lists: every answer is 200, a refusal said in it ({ ok: false, text }), as the keeper says it to a tool. */
        if (pathname === '/api/binder' && binders && request.member) {
            /* A MEMBER (the gate checked the list it acts on, and every conversation a card's owners name): the list
               handed on as the gate found it; never told who else holds a list, nor a conversation it may not read. */
            const m = request.member; const a = body?.args ?? {}; const op = String(body?.op ?? '');
            const may = (asset, letter) => m.may(asset, letter);
            /* (A list's grants never: who else holds it is not said. In their place `given`: the conversations it is given
               to that this member may read, from which a conversation's Lists tab is drawn (16-12).) */
            const givenShown = (g) => (g && typeof g === 'object' && !Array.isArray(g) ? Object.keys(g).filter((k) => k.startsWith('conversation:') && may(k, 'r')).map((k) => k.slice(13)) : []);
            const shown = (x) => (Array.isArray(x) ? x.map(shown) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).flatMap(([k, v]) => (k === 'grants' ? [['given', givenShown(v)]] : [[k, k === 'owners' && Array.isArray(v) ? v.filter((o) => !String(o).startsWith('conversation:') || may(o, 'r')) : shown(v)]]))) : x);
            /* Its own level on a list (the store sees a person as having all of it) -- and, writing in it, it approves its
               cards as their owner does (the owner's word, 16-12): Binder's page shows the tick by `canApprove`. */
            const level = (l) => { if (!(l && typeof l === 'object' && typeof l.id === 'string' && 'access' in l)) return l; const w = may(`list:${l.id}`, 'w'); return { ...l, access: w ? 'write' : 'read', canApprove: w }; };
            /* (Its text too: a conversation it may not read is not named there.) */
            const hide = (text) => (typeof text === 'string' ? text.replace(/conversation:([a-z][a-z0-9-]{0,31})/g, (whole) => (may(whole, 'r') ? whole : 'conversation:…')) : text);
            /* Its lists: their text made again from what it may see (the keeper's own names every list, as a person's). */
            const told = (r) => { const b = shown(r); if (b && typeof b.text === 'string') b.text = hide(b.text); if (Array.isArray(b?.data)) { b.data = b.data.filter((l) => may(`list:${l.id}`, 'r')).map(level); if (op === 'lists') b.text = binderSay('lists', b.data); } else if (b?.data?.list) b.data.list = level(b.data.list); return b; };
            const args = ['show', 'add'].includes(op) ? { ...a, list: m.listId(a.list) } : a;
            return send(200, told(binders.memberAct(op, args, m.email))), true;
        }
        if (pathname === '/api/binder' && binders) {
            const before = body?.op === 'delete-list' ? binders.lists().map((l) => l.id) : [];
            const done = binders.act(body.op, body.args, identity);
            /* A list deleted: what was given of it, and its owner, go with it -- the one that is gone, whatever named it. */
            if (body?.op === 'delete-list') { const now = new Set(binders.lists().map((l) => l.id)); for (const id of before) if (!now.has(id)) ownership?.removed(`list:${id}`); }
            return send(200, done), true;
        }
        /* REPORTS (13-12): the list where AIs note the bugs they meet -- on or off, or back to its default (on for the
           beta and development channels). {} reads it. Its line in each conversation's guide follows. */
        if (pathname === '/api/binder/reports' && binders) {
            if (body?.on !== undefined) {
                let now;
                try { now = binders.setReports(body.on); } catch (error) { throw new Refusal(400, error.message); }
                for (const c of conversations.list()) void guide?.changed?.(c.name).catch?.(() => {});
                return send(200, now), true;
            }
            return send(200, binders.reportsSetting()), true;
        }
        /* Quick actions on a card: suggested from its content (suggest.mjs), done by the page. */
        if (pathname === '/api/binder/suggest' && binders) {
            const got = binders.act('get', { id: String(body?.id ?? '') }, identity);
            if (!got?.ok || !got.data?.record) return send(404, { error: 'No such card.' }), true;
            return send(200, { actions: await suggest(got.data.record, got.data.list, { chat: voice?.chat?.() ?? null }) }), true;
        }
        /* Who gets what, and a whole setup in one file: see setup.mjs. */
        if (pathname.startsWith('/api/setup/') || pathname === '/api/flows/name') {
            if (!setup) return send(404, { error: 'Not found.' }), true;
            const choices = body.choices && typeof body.choices === 'object' ? body.choices : {};
            if (pathname === '/api/flows/name') return send(200, setup.rename(body.around, body.name)), true;
            if (pathname === '/api/setup/export') return send(200, setup.exportText({ flow: typeof body.flow === 'string' ? body.flow : undefined })), true;
            if (pathname === '/api/setup/preview') return send(200, setup.preview(body.text, choices)), true;
            if (pathname === '/api/setup/import') {
                /* With the files of a flow sent before: each new folder gets its own, then the file sent goes. */
                const id = typeof body.bundle === 'string' ? body.bundle : null;
                const fill = id && bundles && resources ? (fileName, name) => bundles.fill(id, fileName, resources.folder(name)) : null;
                const started = setup.start(body.text, choices, { fill });
                if (id) void setup.done?.finally(() => bundles.forget(id));
                return send(202, started), true;
            }
            if (pathname === '/api/setup/drop') { setup.drop(body.id); return send(200, { ok: true }), true; }
            return send(404, { error: 'Not found.' }), true;
        }
        /* A folder, or a git repository (empty, or cloned from `from`). A mailbox has its own way in. */
        /* A member's own folder (#431 step 2): a folder only, its own -- no repository, nothing cloned. */
        if (pathname === '/api/resources' && resources && request.member) { const made = await resources.create({ name: body.name, type: 'folder', owner: request.member.email }); ownership?.adopt(`folder:${made.name}`, request.member.email); return send(201, made), true; }
        if (pathname === '/api/resources' && resources) {
            const made = await resources.create({ name: body.name, type: body.type === 'git' ? 'git' : 'folder', from: body.from, via: body.via });
            /* One an import was waiting for: attached where the file said. */
            void setup?.assetAdded(made.name).catch(() => {});
            return send(201, made), true;
        }
        if (pathname === '/api/git-keys' && gitAccess) return send(201, gitAccess.makeKey(body)), true;
        if (pathname === '/api/shelf/rebuild' && shelf) return send(202, await shelf.rebuild()), true;
        if (pathname === '/api/updates/check' && updates) return send(200, await updates.check()), true;
        if (pathname === '/api/updates/settings' && updates) return send(200, await updates.settings({ mode: body.mode, channel: body.channel, window: body.window })), true;
        if (pathname === '/api/updates/apply' && updates) return send(202, await updates.apply(body.version)), true;
        if (pathname === '/api/updates/back' && updates) return send(202, await updates.back(body.version)), true;
        /* Memory short: the machine that takes the most forced off (default), put to sleep, or only said. */
        if (pathname === '/api/server/pressure' && capacity) { capacity.setPressureWay(body.way); return send(200, await capacity.about()), true; }
        /* Settings, Machines: Force stop from the list; the VM manager restarted (confirmed: every machine is resumed); what is done when it hangs. */
        const forcedOf = /^\/api\/server\/machines\/([^/]+)\/force$/.exec(pathname);
        if (forcedOf && machineList) return send(202, await machineList.force(decodeURIComponent(forcedOf[1]))), true;
        if (pathname === '/api/server/vm-manager/restart' && machineList) {
            if (body?.confirm !== true) throw new Refusal(400, 'Restarting the machine manager resumes every machine: confirm it.');
            return send(200, await machineList.revive()), true;
        }
        if (pathname === '/api/server/vm-manager' && machineList) return send(200, await machineList.setManagerMode(body?.mode)), true;
        if (pathname === '/api/server/reserve' && capacity) { capacity.setReserve({ diskMb: body.diskMb, diskPercent: body.diskPercent, memoryMb: body.memoryMb, memoryPercent: body.memoryPercent }); return send(200, await capacity.about()), true; }
        if (pathname === '/api/git-hosts/forget' && gitAccess) return send(200, gitAccess.forgetHost(body.host)), true;
        const unkeyed = /^\/api\/git-keys\/([a-z0-9-]{1,32})\/remove$/.exec(pathname);
        if (unkeyed && gitAccess) { gitAccess.removeKey(unkeyed[1]); return send(200, { ok: true }), true; }
        const unlisted = /^\/api\/resources\/([a-z0-9-]{1,32})\/remove$/.exec(pathname);
        if (unlisted && resources) {
            const gone = resources.get(unlisted[1]);
            await resources.remove(unlisted[1]); mailboxes?.forget(unlisted[1]); gitReview?.forget(unlisted[1]);
            /* What people and groups were given of it goes with it (#431): a folder made again by that name is nobody's but its maker's. */
            /* Under its own type's name (a repository, a mailbox, a folder). */
            const asset = gone ? resources.assetOf(gone) : `folder:${unlisted[1]}`;
            if (ownership) ownership.removed(asset); else team?.grants?.forgetAsset(asset);
            return send(200, { ok: true }), true;
        }
        if (pathname === '/api/mailboxes' && mailboxes) { const made = await mailboxes.add(body); void setup?.assetAdded(made.name).catch(() => {}); return send(201, made), true; }
        if (pathname === '/api/mailboxes/consent' && mailboxes) return send(200, mailboxes.consent(body)), true;
        if (pathname === '/api/mailboxes/connect' && mailboxes) { const made = await mailboxes.connect(body); void setup?.assetAdded(made.name).catch(() => {}); return send(201, made), true; }
        const fetched = /^\/api\/mailboxes\/([a-z0-9-]{1,32})\/sync$/.exec(pathname);
        if (fetched && mailboxes) return send(200, await mailboxes.sync(fetched[1])), true;
        /* Connecting an account by token (consent in the owner's browser, the token
           kept host-only, a Tether target made): see accounts.mjs. */
        if (pathname === '/api/accounts/consent' && accounts) return send(200, accounts.consent(body)), true;
        if (pathname === '/api/accounts/connect' && accounts) { const made = await accounts.connect(body); return send(201, made), true; }
        if (pathname === '/api/accounts/lookup' && accounts) return send(200, await accounts.lookup(body)), true;
        if (pathname === '/api/accounts/classic' && accounts) { const made = await accounts.classic(body); return send(201, made), true; }
        /* A Nextcloud account (#521): files, calendar and contacts in one sign-in -- Login Flow v2 (start, then polled
           by the page until the Nextcloud hands its app password to this server), or an app password typed. */
        if (pathname === '/api/accounts/nextcloud/start' && accounts) return send(200, await accounts.nextcloudStart(body)), true;
        if (pathname === '/api/accounts/nextcloud/poll' && accounts) { const r = await accounts.nextcloudPoll(body); return send(r.state === 'done' ? 201 : 200, r), true; }
        if (pathname === '/api/accounts/nextcloud' && accounts) { const made = await accounts.nextcloud(body); return send(201, made), true; }
        /* Microsoft files (#521): after a sign-in that allowed them, the drives it reaches, then those ticked made targets. */
        if (pathname === '/api/accounts/files-of' && accounts) return send(200, await accounts.filesOf(body)), true;
        if (/^\/api\/accounts\/(microsoft|google)\/drives$/.test(pathname) && accounts) return send(200, await accounts.drives(body)), true;
        if (/^\/api\/accounts\/(microsoft|google)\/files$/.test(pathname) && accounts) { const made = await accounts.pickDrives(body); return send(201, made), true; }
        /* A mailbox of Assets, connected live too (send, move...): its address and password reused, server side. */
        const live = /^\/api\/mailboxes\/([a-z0-9-]{1,32})\/live$/.exec(pathname);
        if (live && accounts && mailboxes) {
            const c = mailboxes.credentials(live[1]);
            const user = String(body?.email ?? c.user).trim();
            const made = await accounts.classic({ user, password: c.password, imap: `${c.host}:${c.port}`, smtp: String(body?.smtp ?? ''), kinds: ['mail'] });
            return send(201, made), true;
        }
        if (pathname === '/api/accounts/verify' && accounts) { const r = await accounts.verify(body); return send(200, r), true; }
        /* Assets > Access: the owner sets a conversation's level and rules on a
           target, decides a call that waited, or removes a target. Each is an op the
           keeper runs as the owner (person), never as an agent. */
        /* External MCP servers (mcpx.mjs): added with their key (kept host-only in the vault, Tether given its name),
           imported from a pasted mcpServers block, listed again, a conversation's rights on their tools, new tools seen. */
        /* Signing in to one with OAuth: the link the owner opens ({ url }), or { need: 'client' } for a client id to paste. */
        if (pathname === '/api/tether/ssh-add' && tethers && gitAccess) return send(201, await addMachine({ tethers, keys: gitAccess, ...(tethers.sshProbe ? { probe: tethers.sshProbe } : {}) }, body ?? {})), true;
        if (pathname === '/api/tether/mcp-oauth' && tethers?.oauth) return send(200, await tethers.oauth.start({ tethers }, body ?? {}, sharing?.origin?.(request.headers) ?? `http://${request.headers.host}`)), true;
        const mcpOp = /^\/api\/tether\/mcp-(add|import|refresh|rights|seen|new-tools)$/.exec(pathname);
        if (mcpOp && tethers) {
            const ctx = { tethers, secrets };
            const done = await { add: mcpAdd, import: mcpImport, refresh: mcpRefresh, rights: mcpRights, seen: mcpSeen, 'new-tools': mcpNewTools }[mcpOp[1]](ctx, body ?? {});
            return send(mcpOp[1] === 'add' || mcpOp[1] === 'import' ? 201 : 200, done), true;
        }
        /* A browser paired through the Tether extension (browsers.mjs): the code its popup shows, and its name; or paired
           again ({ code, target }). The token it is handed is never in the answer. */
        /* The sites a conversation acts on without asking, at frame: { target, agent, sites: [host | *.host] }. */
        if (pathname === '/api/tether/browser-sites' && tethers?.browsers) return send(200, await tethers.browsers.setSites(tethers, body ?? {})), true;
        /* A configuration to paste in the extension ({ name?, target? } -> { offer, key, expires }: the key said this once,
           kept only as its hash), and where it is ({ offer } -> waiting | claimed (its target) | expired). */
        if (pathname === '/api/tether/browser-offer' && tethers?.browsers) return send(201, tethers.browsers.offer({ name: body?.name, target: body?.target })), true;
        if (pathname === '/api/tether/browser-offer-state' && tethers?.browsers) return send(200, tethers.browsers.offerState(body?.offer)), true;
        if (pathname === '/api/tether/browser-pair' && tethers?.browsers) return send(201, tethers.browsers.pair({ code: body?.code, name: body?.name, target: body?.target })), true;
        /* A server taken away: the key kept for it goes too. */
        const mcpGone = pathname === '/api/tether/remove-target' && tethers ? tethers.store().target(String(body?.target ?? '')) : null;
        /* THE USB AUTHORIZATION WINDOW (usbwindow.mjs): each person's own; inside it the page says yes for them to the AI's calls for the box's cable. */
        const usbw = /^\/api\/usb-window(?:\/(stop|audit|decide))?$/.exec(pathname);
        if (usbw && tethers?.usbWindow) {
            const win = tethers.usbWindow; const who = request.member?.email ?? 'owner'; const admin = !request.member;
            const reply = (extra = {}) => ({ ...win.state(who), admin, audit: win.audit(who, 12), ...extra });
            try {
                if (request.method !== 'POST') return send(405, { error: 'POST' }), true;
                if (!usbw[1]) { win.start(who, body?.minutes ?? 15, { admin }); return send(200, reply()), true; }
                if (usbw[1] === 'stop') { win.stop(who); return send(200, reply()), true; }
                if (usbw[1] === 'audit') { win.record(who, body ?? {}); return send(200, reply()), true; }
                /* decide: only a call of the cable's verbs, only inside the window; the owner's right to decide it was checked by the gate. */
                const q = tethers.waiting(String(body?.id ?? ''));
                if (!q) throw new Refusal(404, 'This request is no longer waiting.');
                if (!WINDOW_VERBS.includes(q.verb)) throw new Refusal(403, 'This is not a call for the box\'s cable.');
                if (!win.covers(who)) throw new Refusal(403, 'No USB authorization is on: tap the card.');
                const r = await tethers.act('decide', { id: q.id, decision: 'yes' }, request.member?.email ?? '');
                if (!r.ok) throw new Refusal(400, r.text);
                win.record(who, { what: q.verb, conversation: String(q.agent?.id ?? '').replace(/^conversation:/, ''), verb: 'allowed in the window' });
                return send(200, reply()), true;
            } catch (error) { if (error instanceof Refusal) throw error; throw new Refusal(error.status ?? 400, error.message); }
        }
        const tetherOp = /^\/api\/tether\/(level|allow|unallow|decide|remove-target|stop|resume|job-done|job-file|lease-stop)$/.exec(pathname);
        /* An access removed (#431 step 2b): what was given of it, and its owner, go with it. */
        const accessGone = () => { if (mcpGone && !['device', 'voicebox'].includes(mcpGone.kind) && mcpGone.connector !== 'annotepage' && mcpGone.connector !== 'timers' && mcpGone.connector !== 'page') ownership?.removed(`access:${mcpGone.id}`); };
        if (tetherOp && tethers && mcpGone?.kind === 'mcp') { const r = await tethers.act('remove-target', body, ''); if (!r.ok) throw new Refusal(400, r.text); forgetKey(secrets, mcpGone); accessGone(); return send(200, r.data ?? { ok: true }), true; }
        /* A browser taken away: its tokens and its socket go too. */
        if (tetherOp && tethers && mcpGone?.kind === 'browser') { const r = await tethers.act('remove-target', body, ''); if (!r.ok) throw new Refusal(400, r.text); tethers.browsers?.forget(mcpGone.id); accessGone(); return send(200, r.data ?? { ok: true }), true; }
        /* A SETTING ITS AI PROPOSED (#618), said yes to: a member within the room an administrator gave it, as Settings
           checks it (the gate checked its rights before); refused here, nothing is decided. */
        const proposed = tetherOp?.[1] === 'decide' && tethers && talk?.proposals ? tethers.waiting?.(String(body?.id ?? '')) : null;
        const proposer = proposed?.verb === 'propose' && String(proposed.agent?.id ?? '').startsWith('conversation:') ? String(proposed.agent.id).slice('conversation:'.length) : '';
        if (proposer && body?.decision === 'yes') await talk.proposals.room(proposer, proposed.card, request.member ?? null);
        if (tetherOp && tethers) { const r = await tethers.act(tetherOp[1], body, request.member?.email ?? ''); if (!r.ok) throw new Refusal(400, r.text);
            /* Said no (#618): the same setting waits 7 days, unless the server measures new pressure. */
            if (proposer && body?.decision === 'no') talk.proposals.refused(proposer, proposed.card, proposed); if (tetherOp[1] === 'remove-target') accessGone(); return send(200, r.data ?? { ok: true }), true; }
        /* AN ONLINE FOLDER, BROWSED (filesview.mjs): one level, and a file streamed to the person's browser. Who may is the one access check, before. */
        const reader = { id: `person:${identity || 'owner'}`, name: identity || 'Owner' };
        if (pathname === '/api/tether/files-list' && tethers) return send(200, await listFolder(tethers, body ?? {}, { who: reader })), true;
        if (pathname === '/api/tether/rename-target' && tethers) {
            const t = tethers.store().target(String(body?.target ?? ''));
            if (!t || t.kind !== 'files') throw new Refusal(404, 'No such folder.');
            const title = folderTitle(body?.title);
            if (!title) throw new Refusal(400, 'Give it a name.');
            tethers.store().putTarget({ ...t, title });
            return send(200, { target: t.id, title }), true;
        }
        /* A calendar's agenda, read now through Tether as the owner's own read (agenda.mjs, 16-11): seen in its asset
           panel, so the calendar need not stay open elsewhere. A POST, for this site's own pages only (checked above). */
        if (pathname === '/api/tether/agenda' && tethers) return send(200, await readAgenda(tethers, body ?? {}, { who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' } })), true;
        /* The calendars of its account, to choose which one the agenda shows (29-11). */
        if (pathname === '/api/tether/calendars' && tethers) return send(200, await listCalendars(tethers, body ?? {}, { who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' } })), true;
        /* A mailbox's latest messages and one as text, an address book's contacts and one, read the same way (16-11:
           mailview.mjs, contactview.mjs): never marked read, nothing changed. */
        const peek = { '/api/tether/mail-list': readMailList, '/api/tether/mail-read': readMail, '/api/tether/contacts': readContacts, '/api/tether/contact': readContact }[pathname];
        if (pathname === '/api/tether/console-journal' && tethers) return send(200, await consoleJournal(tethers, body ?? {})), true;
        if (peek && tethers) return send(200, await peek(tethers, body ?? {}, { who: { id: `person:${identity || 'owner'}`, name: identity || 'Owner' } })), true;
        /* A mailbox's signature (Markdown), added under what the agent sends from it. */
        if (pathname === '/api/tether/signature' && tethers) {
            const t = tethers.store().target(String(body.target ?? ''));
            if (!t || t.kind !== 'mail') throw new Refusal(404, 'No such mailbox.');
            const signature = String(body.signature ?? '').replace(/\r\n?/g, '\n').trim();
            if (signature.length > 2000) throw new Refusal(400, 'A signature is 2000 characters at most.');
            const { signature: _old, ...config } = t.config ?? {};
            tethers.store().putTarget({ ...t, config: signature ? { ...config, signature } : config });
            return send(200, { ok: true, signature }), true;
        }
        if (pathname === '/api/shortcuts' && shortcuts) return send(201, shortcuts.add(body)), true;
        if (pathname === '/api/secrets' && secrets && request.member) { const made = secrets.set({ name: body.name, value: body.value, expires: body.expires, owner: request.member.email }); ownership?.adopt(`secret:${made.name}`, request.member.email); return send(201, made), true; }
        if (pathname === '/api/secrets' && secrets) { const made = secrets.set(body); if (typeof body.owner === 'string' && body.owner) ownership?.adopt(`secret:${made.name}`, body.owner); setup?.secretAdded(made.name); return send(201, made), true; }
        /* Asset groups (groups.mjs): a folder-style tidy-up, not a right. */
        if (pathname === '/api/asset-groups' && groups) return send(201, groups.create(body.label)), true;
        if (pathname === '/api/asset-groups/place' && groups) return send(200, groups.place(body.asset, body.group ?? null)), true;
        const groupOp = /^\/api\/asset-groups\/([0-9a-f]{12})\/(rename|remove)$/.exec(pathname);
        if (groupOp && groups) {
            if (groupOp[2] === 'rename') return send(200, groups.rename(groupOp[1], body.label)), true;
            return groups.remove(groupOp[1]), send(200, { ok: true }), true;
        }
        const reactSet = /^\/api\/conversations\/([^/]+)\/health-react$/.exec(pathname);
        if (reactSet && reacting) { const n = decodeURIComponent(reactSet[1]); if (!conversations.list().some((c) => c.name === n)) throw new Refusal(404, 'No such conversation.'); return send(200, reacting.set(n, body)), true; }
        if (pathname === '/api/machines/move' && machinesMove) return send(202, await machinesMove.move(String(body.to ?? ''))), true;
        if (pathname === '/api/server/profile' && serverLogs) return send(200, await serverLogs.profile(body?.seconds ?? 10)), true;
        if (pathname === '/api/server/restart' && serverLogs) return send(202, await serverLogs.restart()), true;
        if (pathname === '/api/server/reboot' && serverLogs) return send(202, await serverLogs.reboot()), true;
        if (pathname === '/api/machines/grow' && machinesMove) return send(200, await machinesMove.grow(String(body.mount ?? ''))), true;
        if (pathname === '/api/machines/mount' && machinesMove) return send(200, await machinesMove.mount(String(body.path ?? ''))), true;
        if (pathname === '/api/machines/prepare' && machinesMove) return send(200, await machinesMove.prepare(String(body.path ?? ''), body.typed)), true;
        if (pathname === '/api/machines/forget-old' && machinesMove) return send(200, await machinesMove.forgetOld()), true;
        /* The password goes on to the host program and nowhere else: not in an answer, not in What happened. */
        if (pathname === '/api/wifi/join' && wifi) return send(202, await wifi.join(body.ssid, body.password ?? '')), true;
        if (pathname === '/api/wifi/forget' && wifi) return send(200, await wifi.forget(body.ssid)), true;
        if (pathname === '/api/wifi/handover' && wifi) return send(202, await wifi.handover()), true;
        if (pathname === '/api/meshcentral/enable' && meshcentral) return send(202, await meshcentral.enable()), true;
        if (pathname === '/api/meshcentral/disable' && meshcentral) return send(200, await meshcentral.disable()), true;
        if (pathname === '/api/operators' && team) {
            /* Its role said at once (#419): an account removed and added again does not come back as it was. */
            const role = body.role === 'member' ? 'member' : body.role === 'admin' ? 'admin' : (team.people?.defaultRole?.() ?? 'admin');
            const adding = String(body.email ?? '').trim().toLowerCase();
            /* An account there already keeps its role: changed by its own way, with its checks (audit 6, 24-11). */
            if (team.list().some((o) => o.email === adding)) throw new Refusal(409, 'This account exists already.');
            /* Nothing of a past account of that address comes back with the new one: its lines, and anything still
               naming it as owner (an older release may have removed the account without clearing them). */
            team.grants?.forgetSubject(`person:${adding}`);
            await ownership?.accountRemoved(adding);
            const undo = team.people?.adding(adding, role);
            let made;
            try { made = await team.add(body.email); } catch (error) { undo?.(); throw error; }
            return send(201, { ...made, role: team.people?.roleOf(made.email) ?? 'admin' }), true;
        }
        /* ITS PAGE'S LANGUAGE (#515): its own, by anyone signed in; any account's, by an administrator (Accounts). */
        if (pathname === '/api/me/lang' && team) return send(200, team.setLang(identity, String(body.lang ?? ''))), true;
        const langOf = /^\/api\/operators\/([^/]{3,200})\/lang$/.exec(pathname);
        if (langOf && team) return send(200, team.setLang(decodeURIComponent(langOf[1]), String(body.lang ?? ''))), true;
        /* An account made an administrator or a member (#419): never oneself, never the last administrator. */
        const roleOf = /^\/api\/operators\/([^/]{3,200})\/role$/.exec(pathname);
        if (roleOf && team?.people) {
            const email = decodeURIComponent(roleOf[1]).trim().toLowerCase();
            if (email === identity) throw new Refusal(409, 'You cannot change your own role: ask another administrator.');
            const changed = team.people.setRole(email, String(body.role ?? ''));
            /* Made an administrator: what it was given as a member is forgotten, not given back if it is a member again (audit 13). */
            if (team.people.roleOf(email) === 'admin') team.grants?.forgetSubject(`person:${email}`);
            /* Either way, its own conversations brought in line (folders and keys: the ceiling). */
            await ownership?.reconcileAll();
            return send(200, { operators: changed }), true;
        }
        /* A conversation given to a member, or taken back: its chat (read or write) and/or its terminal (#419). */
        const giving = /^\/api\/operators\/([^/]{3,200})\/(give|take)$/.exec(pathname);
        if (giving && team?.people && team.grants) {
            const email = decodeURIComponent(giving[1]).trim().toLowerCase();
            if (!team.list().some((o) => o.email === email)) throw new Refusal(404, 'No such account.');
            if (team.people.roleOf(email) !== 'member') throw new Refusal(409, 'Only a member is given conversations: an administrator has them all.');
            const name = String(body.conversation ?? '');
            if (!conversations.list().some((c) => c.name === name)) throw new Refusal(404, 'No such conversation.');
            const rights = giving[2] === 'take' ? '' : `${body.chat === 'write' ? 'rw' : body.chat === 'read' ? 'r' : ''}${body.terminal === true ? 'x' : ''}`;
            await giveEntry(`conversation:${name}`, `person:${email}`, rights);
            return send(200, { given: givenTo(email) }), true;
        }
        /* CHOWN, CHGRP, ENTRIES (#431): one route for every type, and the old ones as aliases (ownership.mjs). */
        if (ownership && assetRoute()) return await accessRoute(body), true;
        /* GROUPS OF PEOPLE (#431 step 3): made, changed (their people), removed -- what was given to one goes with it;
           given a conversation (its chat and/or terminal) or taken back, as a member is. */
        if (pathname === '/api/groups' && team?.people) {
            const gname = String(body.name ?? '');
            const exists = team.people.groups().some((g) => g.name === gname);
            /* A new group by a name in use: refused, never emptied (audit 29-11); a new one starts with no right left from before. */
            if (body.create === true && exists) throw new Refusal(409, 'A group already has this name.');
            const groups = team.people.setGroup(gname, body.people ?? []);
            if (!exists) team.grants?.forgetSubject(`group:${gname}`);
            /* Somebody in or out: what each one's own conversations hold follows (ownership.mjs, reconcile). */
            await ownership?.reconcileAll();
            return send(200, { groups }), true;
        }
        const grouped = /^\/api\/groups\/([a-z][a-z0-9-]{0,31})\/(remove|give|take)$/.exec(pathname);
        if (grouped && team?.people && team.grants) {
            const g = grouped[1];
            if (!team.people.groups().some((x) => x.name === g)) throw new Refusal(404, 'No such group.');
            if (grouped[2] === 'remove') {
                const groups = team.people.removeGroup(g);
                /* Its lines go, and its name from the things whose access group it was: no phantom group (audit 29-11). */
                if (ownership) await ownership.groupRemoved(g); else team.grants.forgetSubject(`group:${g}`);
                return send(200, { groups }), true;
            }
            const name = String(body.conversation ?? '');
            if (!conversations.list().some((c) => c.name === name)) throw new Refusal(404, 'No such conversation.');
            const rights = grouped[2] === 'take' ? '' : `${body.chat === 'write' ? 'rw' : body.chat === 'read' ? 'r' : ''}${body.terminal === true ? 'x' : ''}`;
            /* An alias of the entries (ownership.mjs, setEntry): one code for every way a right is given. */
            await giveEntry(`conversation:${name}`, `group:${g}`, rights);
            return send(200, { given: team.grants.of(`group:${g}`, 'conversation').map((x) => ({ name: x.name, rights: x.rights })) }), true;
        }
        /* The memory a member's own conversations may take together (29-11): 0, it makes none. */
        const quota = /^\/api\/operators\/([^/]{3,200})\/quota$/.exec(pathname);
        if (quota && team?.people) {
            const email = decodeURIComponent(quota[1]).trim().toLowerCase();
            if (!team.list().some((o) => o.email === email)) throw new Refusal(404, 'No such account.');
            team.people.setQuota(email, { mb: body.mb, diskGb: body.diskGb, cpus: body.cpus });
            return send(200, { operators: team.people.list() }), true;
        }
        /* AI proposals for a member's conversations (#618): on or off, an administrator's choice. */
        const proposalsOf = /^\/api\/operators\/([^/]{3,200})\/proposals$/.exec(pathname);
        if (proposalsOf && team?.people) {
            const email = decodeURIComponent(proposalsOf[1]).trim().toLowerCase();
            if (!team.list().some((o) => o.email === email)) throw new Refusal(404, 'No such account.');
            team.people.setProposals(email, body?.on);
            return send(200, { operators: team.people.list() }), true;
        }
        const op = /^\/api\/operators\/([^/]{3,200})\/(password|disable|enable|remove)$/.exec(pathname);
        if (op && team) {
            const email = decodeURIComponent(op[1]).trim().toLowerCase();
            /* Not oneself out: another operator does it, or nobody would see it was a mistake. */
            if (op[2] !== 'password' && op[2] !== 'enable' && email.toLowerCase() === identity) throw new Refusal(409, 'You cannot do that to your own account: ask another operator.');
            const done = op[2] === 'password' ? await team.password(email) : { operators: await team[op[2]](email) };
            /* Removed: its role and what it was given go with it (#419). */
            /* What it owned goes to the administrators, its lines go, and everything is brought in line (#431). */
            if (op[2] === 'remove') { team.people?.removed(email); team.grants?.forgetSubject(`person:${email.toLowerCase()}`); await ownership?.accountRemoved(email); }
            team.people?.changed?.();
            return send(200, done), true;
        }
        const renaming = /^\/api\/secrets\/([A-Z][A-Z0-9_]{0,39})\/rename$/.exec(pathname);
        /* Its machines that run get the new name or value now, as a secret given to them does. */
        const redeliver = async (name) => { for (const c of conversations.list()) if (c.phase === 'ready' && !c.asleep && secrets.of(c.name).includes(name)) await secrets.deliver(c.name).catch(() => {}); };
        if (renaming && secrets) { const done = secrets.rename(renaming[1], String(body.name ?? '').trim()); ownership?.renamed(`secret:${renaming[1]}`, `secret:${done.name}`); await redeliver(String(body.name ?? '').trim()); return send(200, done), true; }
        /* A new value (never sent back) and/or a new expiry, in place. */
        const replacing = /^\/api\/secrets\/([A-Z][A-Z0-9_]{0,39})\/replace$/.exec(pathname);
        if (replacing && secrets) {
            const done = secrets.replace(replacing[1], { value: body.value, expires: body.expires });
            await redeliver(replacing[1]);
            /* Its new value is in each machine's /run/secrets now; their tools are told again what that means (guide.mjs). */
            for (const c of conversations.list()) if (secrets.of(c.name).includes(replacing[1])) void guide?.changed(c.name).catch(() => {});
            return send(200, done), true;
        }
        const dropped = /^\/api\/secrets\/([A-Z][A-Z0-9_]{0,39})\/remove$/.exec(pathname);
        if (dropped && secrets) { secrets.remove(dropped[1]); return send(200, { ok: true }), true; }
        if (pathname === '/api/alerts' && alerts) return send(201, alerts.add(body.subscription, body.label)), true;
        if (pathname === '/api/alerts/remove' && alerts) return send(200, alerts.remove(String(body.endpoint ?? ''))), true;
        if (pathname === '/api/alerts/test' && alerts) return send(200, { reached: await alerts.tell({ title: instance?.name() ?? 'Clavarium', body: 'This is what an alert looks like.', url: '/' }) }), true;
        if (pathname === '/api/talk/settings' && talk) return send(200, talk.setWords({ lang: body.lang, own: body.own })), true;
        if (pathname === '/api/talk/thread' && talk) return send(200, talk.setThread({ levels: body.levels })), true;
        if (pathname === '/api/talk/window' && talk) return send(200, talk.setWindow({ ai: body.ai })), true;
        const guiding = /^\/api\/conversations\/([^/]+)\/guide(\/tell)?$/.exec(pathname);
        if (guiding && guide) {
            const conversation = decodeURIComponent(guiding[1]);
            if (guiding[2]) return send(200, await guide.tellAgain(conversation)), true;
            return send(200, await guide.setLines(conversation, body.lines)), true;
        }
        /* A setting its tool is told about changed: its guide follows (never waking a machine). */
        const retell = (conversation) => { void guide?.changed(conversation).catch(() => {}); };
        /* THE ONE GIVE TO A CONVERSATION, as its own settings do it: a folder, a repository, a mailbox attached at
           an access; a secret handed or taken back. A room's "give to all its AIs" calls the same, once for each. */
        const attachResource = (conversation, name, access, shared) => giveResource({ conversations, resources, gitKeeper, guide, health }, conversation, name, access, shared);
        const handSecret = async (conversation, name, attached) => {
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            secrets.attach(conversation, name, attached);
            /* A machine that runs gets it (or loses it) now, in /run/secrets -- not only at the next
               opening of a terminal; its tool's variables still wait for the tool's next start. */
            const c = conversations.list().find((x) => x.name === conversation);
            if (c?.phase === 'ready' && !c.asleep) await secrets.deliver(conversation).catch(() => {});
            retell(conversation);
        };
        /* GIVE ONE ASSET TO EVERY AI OF A ROOM (06-11): there is no room asset -- each AI of the room gets the same
           ordinary right of its own conversation, taken back one by one. A box or the person gets nothing; a secret
           goes to conversations only. Checked once before any is given (the asset, its rights as for one
           conversation); then each gets it whole or not at all, and the answer says which: {asset, rights, given:
           [{conversation, ok, kept?, error?}]}. A right already wider is kept, never lowered. */
        const roomGive = /^\/api\/rooms\/([0-9a-f-]{36})\/give$/.exec(pathname);
        if (roomGive && rooms) {
            const asset = String(body.asset ?? ''); const rights = readRights(asset, body.rights);
            const type = typeOf(asset); const name = nameOf(asset);
            if (type === 'secret') { if (!secrets?.list({ held: true }).some((x) => x.name === name)) throw new Refusal(404, 'No such secret.'); }
            else if (['folder', 'git', 'mailbox'].includes(type)) { if (!resources?.list().some((r) => resources.assetOf(r) === asset)) throw new Refusal(404, 'No such asset.'); }
            else throw new Refusal(400, 'A folder, a repository, a mailbox or a secret is given to the AIs of a room.');
            const ais = rooms.ais(roomGive[1]);
            if (!ais.length) throw new Refusal(409, 'This room has no AI.');
            const given = [];
            for (const conversation of ais) {
                try {
                    if (type === 'secret') await handSecret(conversation, name, true);
                    else {
                        const access = rights.includes('w') ? 'write' : 'read';
                        const had = resources.of(conversation).find((r) => r.name === name)?.access;
                        if (had === 'write' && access === 'read') { given.push({ conversation, ok: true, kept: 'write' }); continue; }
                        await attachResource(conversation, name, access, body.shared === true);
                    }
                    given.push({ conversation, ok: true });
                } catch (error) { given.push({ conversation, ok: false, error: error.message, ...(error.kind ? { kind: error.kind } : {}) }); }
            }
            return send(200, { asset, rights, given }), true;
        }
        const talking = /^\/api\/conversations\/([^/]+)\/talk(\/invite|\/remind|\/react|\/pin|\/split|\/topic|\/retag|\/tags)?$/.exec(pathname);
        if (talking && talk) {
            const conversation = decodeURIComponent(talking[1]);
            /* A member's words (the gate checked w on it, as for every action of its chat): marked as a member's. */
            if (request.member && talking[2] === undefined && typeof body.on !== 'boolean') {
                /* A sign-in code pasted while its sign-in waits: typed into its tool, never in the thread (#405) -- the
                   gate asked its terminal for that (access.mjs). */
                if (request.member.may(`conversation:${conversation}`, 'x') && conversations.signinHelp?.codeInChat(conversation, body.text, body.files)) return send(201, { ...(await conversations.signinHelp.enterCode(conversation, body.text)), told: 'signin' }), true;
                const mark = `[${request.member.email}, a member]`;
                const clean = (t) => String(t ?? '').replace(/[\u200B-\u200F\u2060\uFEFF]/g, '').replace(/[[\uFF3B]/g, '(');
                const files = Array.isArray(body.files) ? body.files.map((f) => (f && typeof f === 'object' ? { ...f, note: `${mark} ${clean(f.note)}`.trim() } : f)) : body.files;
                return send(201, await talk.say(conversation, `${mark} ${clean(body.text)}`.trim(), undefined, files, undefined, { quick: false, topic: body.topic, writer: { id: request.member.email, name: request.member.email } })), true;
            }
            if (talking[2] === '/invite') return send(200, await talk.invite(conversation, typeof body.lang === 'string' ? body.lang : 'en')), true;
            if (talking[2] === '/remind') return send(200, await talk.remind(conversation, { urgent: body?.urgent === true })), true;
            if (talking[2] === '/react') return send(200, await talk.react(conversation, body.to, body.reaction ?? null)), true;
            if (talking[2] === '/retag') return send(200, await talk.untag(conversation, body.to, body.tags)), true;
            if (talking[2] === '/tags') return send(200, talk.sorting(conversation, body.on)), true;
            if (talking[2] === '/pin') return send(200, await talk.pin(conversation, body.to, body.on !== false)), true;
            if (talking[2] === '/topic') {
                if (typeof body.from === 'string') return send(200, await talk.topicAgain(conversation, { from: body.from })), true;
                if (body.close === true) return send(200, { topics: await talk.closeTopic(conversation, body.name) }), true;
                return send(200, { topics: talk.topic(conversation, { name: body.name, mission: body.mission, open: body.open === true }) }), true;
            }
            if (talking[2] === '/split') return send(200, talk.setSplit(conversation, { messages: body.messages, days: body.days, off: body.off })), true;
            if (typeof body.on === 'boolean') { const now = await talk.set(conversation, body.on); retell(conversation); return send(200, now), true; }
            /* A sign-in code pasted in the chat while its sign-in waits: typed into its tool, never in the thread (#405). */
            if (conversations.signinHelp?.codeInChat(conversation, body.text, body.files)) return send(201, { ...(await conversations.signinHelp.enterCode(conversation, body.text)), told: 'signin' }), true;
            /* What the chat may add to an answer: the choices ticked, the answers of a group, the zone of a picture it is about (Parley checks each). */
            /* Who typed it (16-12): each viewer sees the others' names above their words, never its own (Parley's writer). */
            return send(201, await talk.say(conversation, body.text, body.answers, body.files, body.via, { picked: body.picked, replies: body.replies, about: body.about ?? lookingAbout(body.looking, { conversation, resources, workKept: conversations.list().find((x) => x.name === conversation)?.work === 'kept' }), topic: body.topic, quick: body.quick === true, aloud: body.aloud === true, converse: body.converse === true, ...(body.cut && typeof body.cut === 'object' ? { cut: { after: typeof body.cut.after === 'string' ? body.cut.after.slice(0, CUT_AFTER_MAX) : '' } } : {}), ...(identity ? { writer: { id: identity, name: identity } } : {}) })), true;
        }
        const docketed = /^\/api\/conversations\/([^/]+)\/docket(\/cancel)?$/.exec(pathname);
        if (docketed && wakeups) {
            const conversation = decodeURIComponent(docketed[1]);
            if (docketed[2]) return send(200, wakeups.cancelReminder(conversation, body.plan)), true;
        }
        const woken = /^\/api\/conversations\/([^/]+)\/wakeups(?:\/([0-9a-f-]{36})(\/remove)?)?$/.exec(pathname);
        if (woken && wakeups) {
            const conversation = decodeURIComponent(woken[1]);
            if (woken[3]) return send(200, wakeups.remove(conversation, woken[2])), true;
            if (woken[2]) return send(200, wakeups.turn(conversation, woken[2], body.on === true)), true;
            if (body.kind === undefined) return send(200, wakeups.setLimit(conversation, body.perHour)), true;
            return send(201, wakeups.add(conversation, body)), true;
        }
        const mandate = /^\/api\/conversations\/([^/]+)\/answerer(\/resume)?$/.exec(pathname);
        if (mandate && answerer) {
            const conversation = decodeURIComponent(mandate[1]);
            if (mandate[2]) { answerer.resume(conversation); return send(200, answerer.of(conversation)), true; }
            return send(200, answerer.set(conversation, body)), true;
        }
        const wired = /^\/api\/conversations\/([^/]+)\/network$/.exec(pathname);
        if (wired && network) {
            conversations.setOffline(decodeURIComponent(wired[1]), body.online !== true);
            if (!(await network.apply())) throw new Refusal(502, 'The network rules could not be applied on the host.');
            retell(decodeURIComponent(wired[1]));
            return send(200, { ok: true, online: body.online === true }), true;
        }
        const mailbox = /^\/api\/conversations\/([^/]+)\/signin$/.exec(pathname);
        if (mailbox && signin) {
            const conversation = decodeURIComponent(mailbox[1]);
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            return send(200, await signin.set(conversation, body)), true;
        }
        const handed = /^\/api\/conversations\/([^/]+)\/secrets$/.exec(pathname);
        if (handed && secrets) {
            const conversation = decodeURIComponent(handed[1]);
            /* (A member: the gate checked w on the conversation, and the key's use to give it.) */
            const key = String(body.secret ?? '');
            await attachTurn(`secret:${key}`, async () => { await handSecret(conversation, key, body.attached === true); });
            return send(200, { ok: true, secrets: secrets.of(conversation), ...(body.attached === true && reachOf(conversation) ? { reach: reachOf(conversation) } : {}) }), true;
        }
        /* Forget an ephemeral secret now (its stars in the chat have a button): gone from the vault and the machine. */
        const forgetSecret = /^\/api\/conversations\/([^/]+)\/secrets\/([^/]+)\/forget$/.exec(pathname);
        if (forgetSecret && secrets) {
            const conversation = decodeURIComponent(forgetSecret[1]);
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            await secrets.drop(conversation, decodeURIComponent(forgetSecret[2]));
            return send(200, { ok: true }), true;
        }
        const kept = /^\/api\/git\/([a-z0-9-]{1,32})\/(keep|refresh|check)$/.exec(pathname);
        if (kept && gitKeeper) {
            if (kept[2] === 'keep') return send(200, gitKeeper.set(kept[1], body)), true;
            if (kept[2] === 'refresh') return send(200, await gitKeeper.refresh(kept[1])), true;
            return send(200, body?.again === true ? await gitKeeper.checkAgain(kept[1], body) : await gitKeeper.check(kept[1], body)), true;
        }
        /* Automatic sending belongs to the attachment: set in the conversation's panel. */
        const sending = /^\/api\/conversations\/([^/]+)\/git\/([a-z0-9-]{1,32})\/auto$/.exec(pathname);
        if (sending && gitKeeper) return send(200, gitKeeper.setAuto(sending[2], decodeURIComponent(sending[1]), body)), true;
        const pushed = /^\/api\/git\/([a-z0-9-]{1,32})\/(remote|push)$/.exec(pathname);
        if (pushed && gitReview) return send(200, pushed[2] === 'remote' ? gitReview.setRemote(pushed[1], body) : gitKeeper ? await gitKeeper.send(pushed[1], body) : await gitReview.push(pushed[1], body)), true;
        const unwanted = /^\/api\/shortcuts\/([0-9a-f-]{36})\/remove$/.exec(pathname);
        if (unwanted && shortcuts) { shortcuts.remove(unwanted[1]); return send(200, { ok: true }), true; }
        const attach = /^\/api\/conversations\/([^/]+)\/resources$/.exec(pathname);
        if (attach && resources) {
            const conversation = decodeURIComponent(attach[1]);
            /* (A member: the gate checked w on the conversation, and the folder's letter for that level.) */
            const folder = String(body.resource ?? '');
            await attachTurn(`folder:${folder}`, async () => { await attachResource(conversation, folder, String(body.access ?? ''), body.shared === true); });
            return send(200, { ok: true, resources: resources.of(conversation), ...(['read', 'write'].includes(String(body.access ?? '')) && reachOf(conversation) ? { reach: reachOf(conversation) } : {}) }), true;
        }
        if (workSizeOf) {
            const conversation = decodeURIComponent(workSizeOf[1]);
            const c = conversations.list().find((x) => x.name === conversation);
            if (!c) throw new Refusal(404, 'No such conversation.');
            const sizeMb = body?.sizeMb;
            /* A member grows it within the disk room an administrator gave it (people.mjs, roomOver -- the one rule
               of its machine's size): what it takes beyond the host's own size is counted there. Smaller: always. */
            if (request.member && Number.isInteger(sizeMb)) {
                const r = workRoom(request.member, conversations.workGb(c), conversations.workGb({ ...c, workMb: sizeMb }));
                if (r) return send(r.status, { error: r.error }), true;
            }
            return send(200, await conversations.resizeWork(conversation, sizeMb)), true;
        }
        const moved = /^\/api\/conversations\/([^/]+)\/work$/.exec(pathname);
        if (moved) return send(202, await conversations.moveWork(decodeURIComponent(moved[1]), body.to)), true;
        /* Why its tool ended: read now in its machine when it runs, else the last kept at its end. */
        const exitOf = /^\/api\/conversations\/([^/]+)\/exit-report$/.exec(pathname);
        if (exitOf) {
            const conversation = decodeURIComponent(exitOf[1]);
            const c = conversations.list().find((x) => x.name === conversation);
            if (!c) throw new Refusal(404, 'No such conversation.');
            const now = await conversations.exitReport(conversation).catch(() => null);
            return send(200, { now, last: c.lastExit ?? null }), true;
        }
        /* "Seen": what its machine says now no longer calls its owner (health.mjs). */
        const seenOf = /^\/api\/conversations\/([^/]+)\/health\/seen$/.exec(pathname);
        if (seenOf && health) {
            const conversation = decodeURIComponent(seenOf[1]);
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            return send(200, health.markSeen(conversation)), true;
        }
        /* "Check shared folders": each mounted and readable (put back when loose), each link the share cannot serve (health.mjs). */
        const foldersOf = /^\/api\/conversations\/([^/]+)\/folders\/check$/.exec(pathname);
        if (foldersOf && health) {
            const conversation = decodeURIComponent(foldersOf[1]);
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            return send(200, await health.checkFolders(conversation)), true;
        }
        /* A no undone (#618): the same proposal asked again, a few minutes after it was refused (the gate checked the
           rights of saying yes to it). */
        const undoOf = /^\/api\/conversations\/([^/]+)\/proposals\/undo$/.exec(pathname);
        if (undoOf && talk?.proposals) return send(200, await talk.proposals.undo(decodeURIComponent(undoOf[1]), String(body?.token ?? ''))), true;
        const machine = /^\/api\/conversations\/([^/]+)\/(restart|machine|health)$/.exec(pathname);
        if (machine) {
            const conversation = decodeURIComponent(machine[1]);
            if (machine[2] === 'health') {
                if (!health || !conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
                await health.check(conversation, { asked: true }); return send(200, health.of(conversation)), true;
            }
            if (machine[2] === 'restart') return send(202, await conversations.restart(conversation)), true;
            /* A member, its own conversation (#431): start, stop or cut off (force) its machine -- not its size (that is counted
               against its room: later), its watchdog nor its way down. */
            /* Its size (#431): memory, disk, cores, within the room an administrator gave it for all its own together. */
            if (request.member && typeof body?.action !== 'string') {
                const m = request.member; const c = conversations.list().find((x) => x.name === conversation);
                if (!c) return send(404, { error: 'No such conversation.' }), true;
                /* Its room (people.mjs, growOver -- one rule with a new conversation and a proposal its AI made,
                   proposals.mjs): none, never grown; past it, nothing grows (smaller always passes); else within it.
                   Its work folder counts with its disk, unchanged here. */
                const r = machineRoom(m, c, { memoryMb: body.memoryMb, diskGb: body.diskGb, cpus: body.cpus }, conversations.workGb?.(c) ?? 0);
                if (r) return send(r.status, { error: r.error }), true;
            }
            /* One action on its machine, or the owner's choice for its way down (conversations.mjs, machineAction). */
            if (typeof body?.action === 'string') return send(202, await conversations.machineAction(conversation, body.action)), true;
            if (typeof body?.escalate === 'boolean') return send(200, conversations.setStopEscalate(conversation, body.escalate)), true;
            /* Its watchdog (watchdog.mjs): on or off, and how long it waits. */
            if (body?.watchdog && typeof body.watchdog === 'object') return send(200, conversations.setWatchdog(conversation, { on: typeof body.watchdog.on === 'boolean' ? body.watchdog.on : undefined, delayMin: body.watchdog.delayMin })), true;
            /* Its shared machine's own memory, cores and disk (#221; 28-11): the whole machine restarted, every conversation in it. */
            if (body?.machineMb !== undefined || body?.machineDiskGb !== undefined || body?.machineCpus !== undefined) return send(200, await conversations.resizeShared(conversation, { machineMb: body.machineMb, diskGb: body.machineDiskGb, cpus: body.machineCpus })), true;
            const resized = await conversations.resize(conversation, { memoryMb: body.memoryMb, diskGb: body.diskGb, cpus: body.cpus });
            /* Asleep, nothing was started: the choice is only kept, for its wake. */
            return send(resized.phase === 'restarting' ? 202 : 200, resized), true;
        }
        const later = /^\/api\/conversations\/([^/]+)\/machine\/cancel$/.exec(pathname);
        if (later) return send(200, conversations.cancelResize(decodeURIComponent(later[1]))), true;
        /* DELEGATED SIGN-IN (signinhelp.mjs, 15-11): the companion of all, of one conversation, and the link shown to the person instead. */
        if (pathname === '/api/signin-companion' && conversations.signinHelp) return send(200, body.clicks !== undefined ? conversations.signinHelp.setClicks(body.clicks) : conversations.signinHelp.setGeneral(body.companion)), true;
        const companionOf = /^\/api\/conversations\/([^/]+)\/signin-companion$/.exec(pathname);
        if (companionOf && conversations.signinHelp) return send(200, conversations.signinHelp.setFor(decodeURIComponent(companionOf[1]), body.companion ?? null)), true;
        const linkOf = /^\/api\/conversations\/([^/]+)\/signin-link$/.exec(pathname);
        if (linkOf && conversations.signinHelp) return send(200, conversations.signinHelp.showLink(decodeURIComponent(linkOf[1]))), true;
        const asking = /^\/api\/conversations\/([^/]+)\/ask-first$/.exec(pathname);
        if (asking) return send(200, conversations.setAskFirst(decodeURIComponent(asking[1]), body.on)), true;
        const owning = /^\/api\/conversations\/([^/]+)\/own-tools$/.exec(pathname);
        if (owning) return send(200, conversations.setOwnTools(decodeURIComponent(owning[1]), body.on)), true;
        const changingAi = /^\/api\/conversations\/([^/]+)\/tool$/.exec(pathname);
        if (changingAi) return send(202, await conversations.switchTool(decodeURIComponent(changingAi[1]), body.tool)), true;
        if (timersAt && timers && timersAt[2]) {
            const name = decodeURIComponent(timersAt[1]);
            if (!conversations.list().some((c) => c.name === name)) return send(404, { error: 'No such conversation.' }), true;
            if (timersAt[3] === 'extend') timers.extend(name, timersAt[2], Math.min(3600, Math.max(1, Math.round(Number(body?.seconds) || 60))));
            else if (timersAt[3] === 'lap') timers.lap(name, timersAt[2]);
            else timers.stop(name, timersAt[2]);
            return send(200, timers.view(name)), true;
        }
        if (planAt && timers?.planner) {
            const name = decodeURIComponent(planAt[1]);
            if (!conversations.list().some((c) => c.name === name)) return send(404, { error: 'No such conversation.' }), true;
            if (planAt[2] === 'delay') timers.planner.delay(name, { seconds: Math.min(3600, Math.max(-3600, Math.round(Number(body?.seconds) || 300))), step: body?.step });
            else if (planAt[2] === 'done') timers.planner.done(name, body?.step);
            else timers.planner.cancel(name);
            return send(200, timers.view(name)), true;
        }
        const naming = /^\/api\/conversations\/([^/]+)\/chat-name$/.exec(pathname);
        if (naming) return send(200, conversations.setChatName(decodeURIComponent(naming[1]), body.name)), true;
        if (historyAt) {
            const conversation = decodeURIComponent(historyAt[1]);
            if (body?.restore === true) return send(200, await conversations.restoreHistory(conversation)), true;
            return send(200, conversations.setHistory(conversation, { archive: body?.archive, keep: body?.keep })), true;
        }
        const beside = /^\/api\/conversations\/([^/]+)\/tasks-binder$/.exec(pathname);
        if (beside) return send(200, conversations.setTasksBinder(decodeURIComponent(beside[1]), body.binder)), true;
        /* The list: folders and order, the same on every device (conversations.mjs). */
        if (pathname === '/api/instance' && instance) return send(200, instance.setName(body.name)), true;
        if (pathname === '/api/dictation' && voice) return send(200, voice.set(body)), true;
        if (pathname === '/api/dictation/off' && voice) return send(200, voice.off()), true;
        if (pathname === '/api/order') return send(200, conversations.setOrder({ order: body.order, groups: body.groups })), true;
        if (pathname === '/api/groups/rename') return send(200, conversations.renameGroup(body.from, body.to)), true;
        if (pathname === '/api/groups/move') return send(200, conversations.moveGroup(body.group, body.to)), true;
        const grouping = /^\/api\/conversations\/([^/]+)\/(group|move)$/.exec(pathname);
        if (grouping) return send(200, grouping[2] === 'group' ? conversations.setGroup(decodeURIComponent(grouping[1]), body.group) : conversations.move(decodeURIComponent(grouping[1]), body.to)), true;
        const titling = /^\/api\/conversations\/([^/]+)\/title$/.exec(pathname);
        if (titling) return send(200, conversations.setTitle(decodeURIComponent(titling[1]), body.title)), true;
        const hiding = /^\/api\/conversations\/([^/]+)\/hidden$/.exec(pathname);
        if (hiding) return send(200, conversations.setHidden(decodeURIComponent(hiding[1]), body.on)), true;
        const marking = /^\/api\/conversations\/([^/]+)\/voice-mark$/.exec(pathname);
        if (marking) return send(200, conversations.setVoiceMark(decodeURIComponent(marking[1]), body.on)), true;
        const resuming = /^\/api\/conversations\/([^/]+)\/resume$/.exec(pathname);
        if (resuming) return send(200, conversations.setResume(decodeURIComponent(resuming[1]), body.on)), true;
        /* ITS FRESH START (freshstart.mjs): {weekly}: suggested to its AI once a week or not; {now: true}: done at once. Its owner's (access.mjs). */
        const freshening = /^\/api\/conversations\/([^/]+)\/fresh-start$/.exec(pathname);
        if (freshening) {
            const conversation = decodeURIComponent(freshening[1]);
            if (body.now === true) return send(200, await conversations.startFresh(conversation)), true;
            if (body.weekly !== undefined) return send(200, conversations.setWeeklyFresh(conversation, body.weekly)), true;
            throw new Refusal(400, 'Say {weekly: true|false} or {now: true}.');
        }
        const repairing = /^\/api\/conversations\/([^/]+)\/terminal\/repair$/.exec(pathname);
        if (repairing && repair) {
            const conversation = decodeURIComponent(repairing[1]);
            if (!conversations.list().some((c) => c.name === conversation)) throw new Refusal(404, 'No such conversation.');
            return send(200, await repair(conversation)), true;
        }
        /* Moved into a shared machine (#221): one there already, or a new one of the size given. */
        const moving = /^\/api\/conversations\/([^/]+)\/into-machine$/.exec(pathname);
        if (moving) {
            if (body?.machine === undefined) return send(202, await conversations.moveToOwn(decodeURIComponent(moving[1]))), true;
            const machineMb = body?.machineMb === undefined ? undefined : Number(body.machineMb);
            return send(202, await conversations.moveToShared(decodeURIComponent(moving[1]), { machine: body?.machine, machineMb })), true;
        }
        /* A copy of it (#221): a new conversation with its work, its tool's memory and its accesses; it untouched. */
        const copying = /^\/api\/conversations\/([^/]+)\/copy$/.exec(pathname);
        if (copying) {
            const machineMb = body?.machineMb === undefined ? undefined : Number(body.machineMb);
            const machine = typeof body?.machine === 'string' && body.machine ? body.machine : undefined;
            return send(202, await conversations.copy(decodeURIComponent(copying[1]), { title: body?.title, machine, machineMb, reminders: body?.reminders === true })), true;
        }
        const again = /^\/api\/conversations\/([^/]+)\/rebuild$/.exec(pathname);
        if (again) {
            const reset = body?.reset === true;
            if (reset && String(body?.confirm ?? '') !== decodeURIComponent(again[1])) throw new Refusal(400, 'Type the name of the conversation to reset it.');
            return send(202, await conversations.rebuild(decodeURIComponent(again[1]), { reset })), true;
        }
        const action = /^\/api\/conversations\/([^/]+)\/(sleep|archive|erase)$/.exec(pathname);
        if (action?.[2] === 'erase' && String(body?.confirm ?? '') !== decodeURIComponent(action[1])) throw new Refusal(400, 'Type the name of the conversation to delete it for good.');
        if (!action) return send(404, { error: 'Not found.' }), true;
        /* The cleaning once its record is gone, even when the deleting failed half-way (audit 29-11): what it was
           given never waits for a new conversation of the same name. */
        const forget = () => {
            if (conversations.list().some((c) => c.name === decodeURIComponent(action[1]))) return;
            if (action[2] === 'erase') action[2] = 'archive';   /* what it leaves behind is forgotten as for an archive */
            if (action[2] === 'archive') resources?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') gitKeeper?.forgetConversation(decodeURIComponent(action[1]));
            if (action[2] === 'archive') rooms?.dropConversation?.(decodeURIComponent(action[1]));
            if (action[2] === 'archive') secrets?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') signin?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') answerer?.forget(decodeURIComponent(action[1]));
            /* What a member was given of it goes with it: a new conversation of that name is nobody's but its maker's (29-11). */
            /* Archived, it may come back: its owner, group and gifts are kept, marked (ownership.mjs, gone); a new
               conversation of that name has nothing of them (created). Deleted for good: they go now. */
            /* Archived: what was given of it goes, as before (in every mode: nothing carries over to a new one of that
               name); only its owner and group stay, marked, in the registry (ownership.mjs, gone). Deleted for good:
               those go too. */
            if (action[2] === 'archive') { if (ownership && erased) ownership.removed(`conversation:${decodeURIComponent(action[1])}`); else team?.grants?.forgetAsset(`conversation:${decodeURIComponent(action[1])}`); }
            if (action[2] === 'archive') wakeups?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') talk?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') guide?.forget(decodeURIComponent(action[1]));
            if (action[2] === 'archive') health?.forget(decodeURIComponent(action[1]));
            /* Its accesses to accounts and its lists: kept by an archive (it may come back), gone with a delete (its
               owner's choice, 29-11). A member's new conversation never takes a name that still has some (membercreate.mjs). */
            if (erased) { tethers?.forgetConversation?.(decodeURIComponent(action[1])); binders?.forgetConversation?.(decodeURIComponent(action[1])); annotations?.forget(decodeURIComponent(action[1])); timers?.forget(decodeURIComponent(action[1])); }
        };
        const erased = action[2] === 'erase';
        /* Its name held while it goes (memberCreate): nothing of it -- its thread, its wake-ups -- passes to a new one. */
        const going = action[2] !== 'sleep' ? decodeURIComponent(action[1]) : null;
        if (going) (conversations.leaving ??= new Set()).add(going);
        try { await conversations[action[2]](decodeURIComponent(action[1])); } finally { if (action[2] !== 'sleep') { action[2] = 'archive'; try { forget(); } finally { conversations.leaving?.delete(going); } } }
        return send(200, { ok: true }), true;
    } catch (error) {
        /* A git failure also says which (`kind`), and an fsck id the owner may waive (`offer`). */
        if (error instanceof Refusal || error instanceof VmUnknown) return send(error.status, { error: error.message, ...(error.kind ? { kind: error.kind } : {}), ...(error.offer ? { offer: error.offer } : {}), ...(error.retry ? { retry: true } : {}), ...(Number.isFinite(error.free) ? { free: error.free } : {}) }), true;
        return send(500, { error: 'Something failed on the server.' }), true;
    }
}
