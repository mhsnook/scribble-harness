# Versions and Revisions

An experiment. The writer saves Versions of the Draft, writes a Revision apart from the
Draft, and submits it for the Team to read, comment on, and Accept. It is a pull request
for prose, and it is built for articles that state facts and name their sources.
[`context.md`](./context.md) fixes the words.

This file is the contract the modules are built against. Sections marked **Not built** say
what is designed and absent.

## The loop

1. The writer saves a **Version** of the Draft. A Version is the Draft's Blocks and the
   Plan's References as they stood at that moment, with a one-line message.
2. Someone starts a **Revision** from the newest Version. A Revision has its own copy of
   the Draft, so writing in it changes nothing the Draft Panel shows. Starting one saves a
   Version of the Draft first if the Draft has none, or has changed since its newest one,
   because a Revision needs a Version to start from.
3. The author writes in the Revision and saves Versions of it as they go.
4. The author submits the Revision. The Team reads its **Redline** — what it changes,
   paragraph by paragraph — and leaves **Comments** beside the paragraphs.
5. A reader who doubts a claim leaves a **Source request**. The author answers it with a
   Reference from the Plan.
6. The Team Accepts the Revision or Declines it. Accepting writes the Revision's changes
   into the Draft and records a new Version. Declining changes nothing, and the Revision
   stays readable.

## Where each thing lives

| Thing                                     | Home                                                 |
| ----------------------------------------- | ---------------------------------------------------- |
| A Version's content                       | A commit in the Article's Cloudflare Artifacts repo  |
| The Draft                                 | The `block` table, as before                         |
| A Revision's copy of the Draft            | The `revision_block` table in the Article Agent      |
| The `version`, `revision`, `comment` rows | Article Agent SQLite, synced as party-db collections |

Git holds content and history. SQLite holds everything the Team rules on, because a ruling
is a guarded row write and a synced row reaches the other person without a reload
([`sync.md`](./sync.md)). A `version` row repeats a commit's hash, message, author and time,
so that the list of Versions is a live query and no screen waits on git to draw it.
The row of a Version that Accepting wrote names the Revision it merged in
`accepted_revision_id`, so a screen pairs the two by id rather than by the commit message,
which a writer may type too.

One Artifacts repo per Article, named `article-<id>` for the Article id and created when the
first Version is saved. The Draft's Versions are commits on `main`. A Revision's Versions are
commits on a branch named for the Revision id. Accepting a Revision writes a merge commit on
`main` with both heads as parents, and that commit carries the whole merged tree, so reading
it needs neither parent.

A `revision` row stores the Version it started from as `base_oid`, because its branch does
not exist until the Revision saves a first Version, and git cannot say where a branch with no
commit starts. The first Version on the branch takes `base_oid` as its parent.

The Artifacts binding creates repos, mints tokens, and reads commits. It cannot write a
commit, because Artifacts takes writes over the Git protocol alone, so the Article Agent
writes with `isomorphic-git` over an in-memory filesystem. A git commit needs an email, and
the app holds no address for anyone, so every commit carries the placeholder
`writer@scribble.invalid` and the name the person typed.

The Article Agent makes one git write at a time per Article. A Durable Object takes the next
call at every `await`, so two saves would otherwise read one head, and one would lose. Every
call that pushes a commit, moves a Revision, or moves a Comment waits in one queue in memory
(`src/server/revisions/revisions.ts`). The queue dies with the Durable Object, and so do the
calls it holds, so it needs to survive nothing. What a lost call leaves half done is in git:
a push is a compare-and-swap on the branch head, so the next push to that branch fails as
stale, and the Article Agent then records every commit at the head that has no `version` row
before it runs the call again.

The Article Agent caches each Version's files in its SQLite, keyed by commit oid, because
reading a Version from Artifacts costs one binding call per file, which measured 3–4 s for 150 files on the local simulator. A
commit never changes, so the cache cannot go stale; Artifacts stays the source of truth, and
a missing entry is read from there again. A Durable Object refuses a row over 2 MB, so a
large Version is stored in parts. The cache holds each Version whole, so it grows with the
number of Versions times the size of the Article. Keying it by blob hash would share the
paragraphs a Version did not change and would need no parts.

## What a Version holds

```
draft/order.json          the Block ids in reading order, one per line
draft/blocks/<id>.json    one Block's editor JSON
references/<id>.json      one Reference from the Plan
```

One file per Block keeps a commit's change set equal to the paragraphs that changed, which
is the unit the Redline and the merge both work in. The JSON is written with sorted keys
and fixed indentation, so that equal content gives an equal blob hash.

`src/shared/version/` owns this shape. A **snapshot** is the in-memory value — the ordered
Block ids, each Block's JSON, and the References — and the module turns a snapshot into
files and back. Nothing else names a path.

## The Redline

A Redline compares two snapshots and answers with one entry per Block, in reading order:
unchanged, added, removed, or changed. A changed Block carries a word-level comparison of
its text. Formatting-only changes count as changed and say so, because a Block's JSON
differs even where its words do not.

The comparison is a pure function in `src/shared/version/`, so the server, the client, and
a test all get the same answer from the same two snapshots.

A Revision's Redline has two bases: the Version the Revision started from, which shows what
the author did, and the Draft as it stands, which shows what Accepting would do.

## Accepting

Accepting is a three-way merge of snapshots: the Version the Revision started from, the
Draft now, and the Revision's newest Version. It runs per Block.

- A Block changed on one side takes that side.
- A Block changed the same way on both sides takes either.
- A Block changed differently on both sides, or changed on one and removed on the other,
  is a **conflict**. The person Accepting picks a side for each one.
- A Block added in the Revision lands after the nearest Block before it that the Draft
  still holds.
- If one side reordered the Blocks both hold, the merged order follows that side, and the
  other side's added Blocks land by the rule above. If both reordered them, the merged
  order follows the Draft. This is a limit and not a Conflict: nothing asks the person
  Accepting which order they meant.

The merge is a pure function too. It answers with the merged snapshot or the list of
conflicts, and takes the picks as an argument on the second call.

Accepting runs in this order, and stops at the first step that fails:

1. Save a Version of the Draft if it has changed since its newest Version, so the merge
   reads a commit and nothing typed since is lost.
2. Merge. Refuse if a conflict has no pick, or a Source request is open.
3. Push the merge commit to `main`.
4. Land the merge on the `block` table as it stands, keeping every Block id, so a Note
   anchored to a paragraph still points at it.
5. Mark the Revision `accepted`, in one commit with the merge's `version` row, so a
   subscriber that sees the Revision Accepted already holds its merge.

Steps 1 and 2 read the same Draft, so the Article Agent checks the refusals of step 2
before it runs step 1, and a refused Accept saves no Version.

A push in step 1 or 3 that meets a moved head records the commits that moved it and runs
Accepting again from step 1, at most three more times. If the call is lost after step 3,
`main` ends on a merge whose second parent is the Revision's head and that has no
`version` row. The next push to `main` meets it as a moved head, and the Article Agent
then runs steps 4 and 5 for that merge. So a retried Accept finds the Revision Accepted
and writes no second merge.

Step 4 records the merge's oid in the `landed_merge` table, in the transaction that writes
the Blocks. Recovery skips step 4 for a merge already recorded there and runs step 5 alone,
because the writer may have deleted a paragraph the merge added since, and landing it again
would bring the paragraph back. `openDraft` answers the Blocks and those oids in one read,
so a Draft Panel can tell whether the Blocks it opened include an Accept.

The Article Agent writes the Draft in step 4, which the client alone does everywhere else
([`draft.md`](./draft.md)). The writer may type while the merge is pushed, because an
autosave does not wait on git, and a recovered Accept may land an hour after its push. So
step 4 never replaces the Draft with the merge. It runs a second three-way merge, with the
Draft the merge was built from as the base, the `block` table as it stands, and the merge.
Where the writer and the merge both changed a paragraph, the writer's text wins, because it
is newer and the merged text stays in the merge Version. The Draft then differs from its
newest Version, which the Versions list says.

Step 4 reads and writes the `block` table in one transaction, with no `await` between, and
writes only the Blocks that changed. The longest run of Blocks still in their old order
keeps its `ord` values, and every added or moved Block takes an `ord` between its
neighbours', so moving one paragraph renumbers that paragraph alone. A Draft Panel open in
another tab then saves a paragraph back into its place. Its next save still writes the paragraphs the writer touched
there over the merged ones, because the Draft is last-write-wins per Block. Syncing the
Draft as a collection removes that.

The References in a Revision's Versions are a record and take no part in the merge. A
Revision cannot add, change, or remove a Reference; the Plan Panel does that, for the whole
Article.

## Comments

A person writes a Comment. The Guide writes a Note, and the two stay separate records so
that neither needs the other's rules: a Note is ruled Accepted or Declined, and a Comment is
open or resolved.

A Comment belongs to one Revision and points at a run of Blocks or at the whole Revision,
with the anchor shape a Note uses. It is stored outside the prose, in the `comment` table,
so writing one changes no Block and needs no new mark in the editor's schema.

A **Source request** is a Comment of type `source_request`. It holds the Revision open:
Accepting is refused while one is unresolved. The author answers it by naming a Reference
from the Plan, which resolves it and keeps the Reference id on the row. Only the person who
asked may withdraw it, which resolves it with no Reference. Names are not verified, so this
rule keeps a courtesy rather than a lock.

A reply is a Comment that names the Comment it answers. Replies go one level deep, and a
reply is resolved with the Comment it answers, never by itself.

Comments are refused on an Accepted Revision and taken in every other state, so the Team
can still say why a Revision was Declined.

## Who wrote it

The app holds no identity yet ([`architecture.md`](./architecture.md) §4.8). Until it does,
each person types a name once, the browser keeps it in `localStorage`, and every Version,
Revision and Comment carries the name it was written under. Nothing verifies it. Both people
may read and write everything, so the name says who to ask and guards nothing.

## States

A Revision is `drafting`, `submitted`, `accepted`, or `declined`.

- `drafting` to `submitted`: the author submits. It needs at least one Version.
- `submitted` to `drafting`: the author withdraws it to keep writing. A Revision takes
  writing and new Versions while it is `drafting` and at no other time, so that the Redline
  the Team is reading does not move under them.
- `submitted` to `accepted`: the steps above.
- `drafting` or `submitted` to `declined`. A Declined Revision restores to `drafting`.

An Accepted Revision is final. Its Versions stay in the repo and its Redline stays readable.

## The screens

Two routes under the Article, reached by the "Versions and Revisions" link on the Article
bar. `/a/:articleId` is a layout that holds the Article's one socket and its Plan, and the
Article screen is its index, so moving between the three screens opens no second
connection.

- `/a/:articleId/revisions` lists the Draft's Versions and the Article's Revisions, saves a
  Version of the Draft, and starts a Revision. Any two Versions open as a Redline, and one
  opens read-only. `?picked=` holds the one or two Versions picked, so a Redline between
  two Versions has a link.
- `/a/:articleId/revisions/:revisionId` is one Revision. It holds three views: writing,
  the Redline with its Comments, and the conversation — the description, the Versions
  saved, the Comments in order, and the box that Accepts or Declines. `?views=` holds the
  views open. Without it, a Revision being written opens on writing and the conversation,
  and any other opens on the Redline and the conversation. Submitting, withdrawing and
  restoring move the views to match.

The screens read the `version`, `revision` and `comment` collections live, the References
from the Plan, and write through the Article Agent's RPC. A write the server refuses shows
the server's sentence in place.

Submit waits for the writing view's last change to save, and says so. The Article Agent
then saves a Version of what was typed since the Revision's newest Version, under the
Revision's author, before it marks the Revision submitted, because the Redline and
Accepting read that Version and not the Revision's Blocks. A save that lands while the
submit is running goes into one more Version, so when submit answers, the head holds
every save the Article Agent took.

A Draft Panel reads its Blocks with `openDraft`, so it knows which Accepts they include.
When the `version` collection holds a merge Version whose oid is not among them, the Panel
stops taking typing, sends what it owes, waits for that save, and then stops saving. The
late save is safe, because it writes only the paragraphs typed there, and step 4 lets the
writer's text win where both sides changed one. Once it has stopped, a Notice says the
Revision was Accepted, that what was typed is saved, and offers to read the Draft again to
keep writing. If that last save fails, the Notice says the words are not in the Draft and
to copy them first, and the text stays selectable. A merge already among the oids the
Panel read leaves it writing, whichever socket brought the row first.

## Not built

- **The Guide reading a Revision.** A Review scoped to a Revision's changed paragraphs,
  asked to flag a claim no Reference supports, would be this feature's automated check. A
  Review reads the Draft's own Blocks today.
- **Citations in the prose.** Nothing links a sentence to a Reference inside the Draft, so
  a Source request is answered beside the paragraph. A citation mark would change the
  editor's schema for the Draft Panel as well ([ADR 0003](./adr/0003-the-draft-editor.md)).
- **References that change with a Revision.** See Accepting.
- **Bringing the Draft's newer changes into a Revision.** A conflict is settled at Accept
  time, by picking a side.
- **A Revision's full history on its timeline.** The conversation shows when the Revision
  was started, its Versions, when it was submitted, and how it was ruled on, from the
  timestamps the `revision` row keeps. A row keeps only the newest of each, so a Revision
  withdrawn and submitted again, or Declined and restored, shows its latest submit and
  ruling and not the ones before.
