# 0003: How the shared phi-scan engine settles the eight gaps its first consumer found

- **Status:** Accepted (2026-09-19); N3 added 2026-11-09; N4 added 2026-11-28; decision 5 added
  2026-11-28; decision 2 and N1 amended 2026-11-29 (a tracked file outside every root is read
  from disk, Markdown is read by default, and `--staged` refuses a staged link wherever it sits)
- **Scope:** the `./phi-scan` export of `@cosyte/script-utils`, and every repository that consumes
  it. It does not reach the per-repo axes (`exitCodes`, `scanRoots`, `isStagedReadable`, the
  per-standard `detect`, the allow-list and override-log files), which stay each repository's own.
- **Relates to:** [`packages/script-utils/phi-scan.js`](../../packages/script-utils/phi-scan.js)
  (the engine this decides the behaviour of) ·
  [`packages/script-utils/CHANGELOG.md`](../../packages/script-utils/CHANGELOG.md) (the release that
  carries it) · ADR 0002 (the version line it ships on).

## Context

The engine was written against thirteen copied scanners and then adopted by one of them. Walking
that consumer's committed corpus against the engine produced eight differences. Some are plain
absences in the engine. Some are choices the engine made deliberately, documented in its own source,
that disagree with what the consumer's gate has always done. Every one of them has to end with ONE
settled behaviour, because the whole point of a shared engine is that a repository cannot have its
own.

Two of the eight cannot be settled without giving something up, and this decision records what,
rather than letting the loss arrive as a surprise in a later review. The estate's tie-breaker is
PHI safety before developer convenience, and the compensating control for each narrowing is named
below with the route that still refuses.

## Decision

### 1. A root's KIND is derived from the filesystem, and the per-root observation rule carries the rest (AC-10)

The alternative was a root-kind axis: the caller declares `directory` or `file` per root and a root
that is not the kind it was declared refuses. We do not take it.

- A scope declaration in thirteen callers' hands is thirteen chances to declare the wrong thing, and
  a wrong declaration is exactly the porting mistake the required axes exist to catch. `scanRoots`
  stays a plain `string[]`.
- The state a declaration would have caught and derivation cannot is a root that WAS a directory and
  is now a regular file: it is scanned as one target rather than refused. That is a narrowing for a
  consumer whose own scanner refuses it, and it is recorded under AC-8 below.

All three kinds now have one settled outcome each, and the engine's own suite carries a case per
kind:

| kind                                  | outcome                                                                                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a regular file                        | scanned as ONE target, through the same read filter every other file goes through. A root the filter drops yields nothing, so the per-root rule refuses.                                              |
| a directory that cannot be enumerated | REFUSED at the caller's `refuse` code, naming the path and the errno. It used to escape `readdirSync` uncaught and take node's own exit 1, the code the contract reserves for HITS FOUND.             |
| a symbolic link                       | REFUSED rather than followed, named with its kind. A root is the one place a link could have been followed by construction, because the walk starts there instead of meeting it as a directory entry. |

Above those, the per-root observation rule stands: an `all`-mode sweep refuses unless EVERY scan root
yielded at least one file that was actually READ, and the refusal names every starved root. That is
what makes "whatever its kind" true. A missing root, an unreadable one and a root whose every file
the read filter drops all reach it.

### 2. The index route is not narrowed by `scanRoots` (AC-12)

`scanRoots` is the WALK's scope: it answers what is on disk under the roots a repository declared.
The index answers a different question, what this repository CARRIES, and a root list is not
entitled to narrow that. Measured on the first consumer: three real messages under an undeclared
top-level directory were read by neither route, and a tracked symbolic link outside every root was
reached by neither.

So `all` mode considers every path the index carries. The two READ filters still apply on both
sweeping routes, so a caller's read filter and `excludedPaths` mean one thing rather than two.
The shared default filter used to leave Markdown out; amended 2026-11-29, it reads every file,
because a tracked `.md` (`README.md` and `CHANGELOG.md` ship in a package) was read by neither
sweeping route.

Amended 2026-11-29: a tracked file outside every root is also read from the working tree, and the
union then reads the index copy only when the two differ, as it does under a root. Read from the
index alone, an unstaged edit to such a file was never opened on a local run, so the run reported
clean over a value the next commit would carry. A hit in the file on disk names the bare path, and
a file read this way never credits a scan root. Only a path the filesystem reports missing
(`ENOENT`, or `ENOTDIR` for a component that is a file) falls back to the index copy alone. A path
that is or passes through a symbolic link, one a directory, a FIFO or another kind occupies, and
one whose `lstat` fails otherwise (`EACCES` under an unsearchable directory) refuses, as the same
state under a root does. Every read the walk, this route and a named path take is pinned: the file
is opened without following a final link and its `fstat` must match the device and inode that were
checked, so a link swapped in between the check and the read is refused rather than read.
Amended 2026-12-22: the `fstat` must also say a regular file. A FIFO that took over the checked
inode matched, and with no writer it read as an empty file, which is a clean one.
`--staged` is untouched: it keeps its own scope, which is what a COMMIT is blocked on.

### 3. The remaining absences (AC-11, AC-13, AC-14, AC-15, AC-18)

- A starved root refuses, naming every starved root and how many of how many roots went unobserved.
- A skipped target now qualifies the CLEAN LINE on stdout, not only the report on stderr. A reader
  watching stdout could otherwise take an unqualified OK from a sweep that skipped a file.
- A hit in the bytes git carries is labelled `(git index)` or `(git index; the working tree
differs)`, and a footer counts how many of the reported hits are in those bytes. One label hid
  that re-staging is part of the remedy for the second kind.
- An index-route refusal prints the hits the walk already found BEFORE refusing. Refusing at
  enumeration time discarded them, so a consumer saw a refusal with no indication that PHI had
  already been found. The refusal still wins the exit code.
- "git could not read the index" and "the index holds no entries" carry different sentences, because
  they have different remedies.

### 4. Which tier refuses a bypass is decided by the MODE (AC-17)

`--allow-fixture` still cannot reach a clean run in any mode. What changes is which refusal fires,
and it now follows the run's declared scope rather than the flag:

- In `paths` mode the declared scope is argv, so a bypass naming something argv does not carry
  subtracts nothing and is refused by the UNMATCHED tier, which says so and names it.
- In `all` mode the declared scope is the whole corpus, so a bypass declares a path the run would
  have read: it joins the enumerated set and is refused by the COMPLETENESS tier.

The flag still does not choose the MODE. Letting it made `--allow-fixture X` scan exactly `X`, then
withdraw it, then report a clean whole run over a corpus it never touched.

### 5. A symbolic link on any path the scan reads is refused, never followed

A named path used to be normalised with `resolve()`, which is lexical, and then checked and read
with calls that follow a link. So a named path that is, or passes through, a link was read through
it: a link to a clean file reported clean, and a link out of the repository read a file outside it.
A scan root under a linked directory (`corpus/inner`, with `corpus` a link) was walked on the far
side of the link the same way, because `lstat` asks only about the last component.

Every place the engine opens a path now settles it one way:

| route             | how a link is met                                                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a named path      | every prefix of the spelling AS GIVEN is checked with `lstat` before anything else, so `x/`, `x/.`, `nope/../x`, `linked/../x` and a dangling link all refuse, naming the path and the link. |
| a scan root       | the same check on the root's path, so a root under a link refuses as well as a root that is one.                                                                                             |
| inside the walk   | unchanged: a `Dirent` is an `lstat` answer, so a link to a file or to a directory is listed as unscannable and refused, never descended.                                                     |
| `--staged`, index | unchanged: both read blobs from git by path or object id, never from the working tree, and refuse a mode-120000 entry.                                                                       |

Every refusal exits at the refuse code and names the link's own path, never its target. Two limits
are stated rather than left to be found. The repository root and its ancestors are not checked,
because they are where a caller keeps the repository (a temp directory reached through a link is
common) and an absolute spelling of a file inside passes through all of them; a prefix elsewhere
outside the repository, such as `../sibling`, is checked. The command-line form takes the repository root from `process.cwd()`, which
has its links resolved, so there an absolute path spelled through a linked parent directory does not
match that root and is refused rather than read (it fails closed); a relative path or `--staged`
still scans. And the check and the read are two
lookups, so a link swapped in between them is still followed; nothing here closes that window.

The engine's own suite (`packages/script-utils/test/phi-scan-links.test.ts`) pins each spelling,
the dangling link, the link to a directory, the root under a link, and the walk's and the staged
route's existing refusals.

## What this narrows, and what still refuses it (AC-8)

`phi-safety` P1 is blocking, so a settlement that makes a commit gate refuse LESS is recorded here
with its compensating control rather than left in a diff. N1 and N2 below are pinned by a case in
the engine's own suite that names AC-8; N3 by the command-line cases in the root suite
(`test/phi-scan-cli.test.ts`).

### N1. The `--staged` route keys on `isStagedReadable`, not on the root half of scope (AC-16)

The staged route's non-regular and unmerged refusals used to fire for any path under a scan root. A
caller whose staged scope is NARROWER than its roots therefore had commits blocked that its own gate
had always let through: the first consumer admits `src/**.ts` and `test/fixtures/**` on that route,
and a staged `src/notes.txt` symbolic link was refused at the refuse code where that repository's own
scanner exits 0. What a commit is blocked on is a hook decision each repository takes for itself, and
widening it from inside a shared engine takes that decision away.

**What is given up:** nothing for a non-regular entry any more; see the amendment below. For an
unmerged path, a staged one the caller's scope declines is not refused by the pre-commit route;
`git commit` itself refuses to record a tree while any path is unmerged, and `all` mode refuses an
unmerged index entry wherever it sits.

**Amended 2026-11-29: the non-regular half is withdrawn.** As first settled, a staged non-regular
entry that the caller's own staged scope declined was not refused by the pre-commit route, with
`all` mode as the compensating control. That was measured passing a staged symbolic link named
`notes.md` under the shared Markdown exemption, at exit 0, while the sweep refused the same entry. A
link's name is no evidence about what is on the other side of it, and a read filter is a judgement
about bytes the staged route never reads for such an entry. So the staged route now refuses every
staged entry that is not a regular blob and not an excluded path, wherever it sits, which is the
index route's own rule. A commit carrying a link is blocked where CI would refuse it, rather than
after. What a commit is blocked on for a REGULAR file is still `isStagedReadable`'s decision alone.

### N2. A root that is now a regular file is scanned rather than refused (AC-10)

Derivation cannot tell a root that was always a file from one that was a directory yesterday. The
first consumer's own scanner refuses the second state with `could not enumerate`, and the engine
scans the file.

**What is given up:** the corpus that used to live under that root is no longer walked, and the
sweep does not say so as long as the file itself is read.

**What still refuses it:** nothing on the walk side, and this is stated plainly rather than argued
away. What covers the corpus is the index route: every TRACKED file that lived under that root is
still read, from the bytes git carries, because that route is no longer narrowed by `scanRoots`
(decision 2 above). What is lost is UNTRACKED content under the old root, which git carries nothing
for and which no scan of the repository can vouch for anyway.

### N3. The command-line form takes `--allow-list <path>`

The command-line form (`cosyte-phi-scan`, `script-utils phi-scan`, `node phi-scan.js`) used to read
`scripts/phi-allow-list.txt` and nothing else, so a repository that keeps no allow list was refused
at exit 2 for the missing file, every time. A tool that scans such a repository before a push had
two choices, both bad: refuse every push from it, or not scan it. `--allow-list <path>` names the
allow list to use instead, usually an empty file, and the repository is then scanned with no
exceptions. `runPhiScan` is unchanged: its `allowListPath` setting already let a caller script do
this, and the option only exposes it on the command line.

**What is given up:** the missing-list refusal is no longer unconditional on the command line. With
the option, a repository with no list of its own is scanned rather than refused, and the list that
decides what the floor lets through can be a file outside the repository, which no review in that
repository has seen. The named file REPLACES the repository's list rather than adding to it.

**What still refuses:**

- Without the option, nothing changed: a missing `scripts/phi-allow-list.txt` still refuses at exit
  2, and a repository's own commit gate and CI, which do not pass the option, still read its own
  list.
- A path the option names that does not exist, or that exists and cannot be read (a directory, no
  read permission), refuses at exit 2 before anything is scanned, and says which. So do the option
  with no path, an empty path, and the option given twice. The unreadable case is closed for this
  form only: the engine itself still lets an unreadable `allowListPath` escape to node's exit 1, as
  its own source discloses.
- An empty list declares nothing, so the floor is at its strictest: every dashed SSN shape, and an
  email at ANY domain (the reserved ones a repository list usually declares included), is a hit.
  The root suite pins both with an empty list given this way, and pins that the option replaces a
  repository list that declares the same shapes.
- Every other refusal in this record is untouched: the option changes which declarations the floor
  reads and nothing about what is enumerated, read or refused.

**What would reverse it:** removing the option from `runPhiScanCli`. A caller that wants the
unconditional refusal back does not pass it.

### N4. The email floor clears an address an `EMAIL` line declares

The allow-list grammar takes every tag the format libraries' own scanners read, so a library can
hand its field detectors to the engine (`detectors`) while keeping most of its list. It is not
every list unchanged. A `PHONE` line outside the fictional block 555-0100 to 555-0199 now refuses
the run, so a list declaring such numbers (transform's declares six) has to move its fixtures to
block numbers first. And `EMAIL` takes both of the forms the libraries use, where transform's own
scanner takes only the path-scoped one and refuses the other, so for transform the shared grammar
is wider on that line. Most of the new tags only reach a detector. One reaches the floor:
`EMAIL <address>` clears that one address in every file, and `EMAIL <path> <address>` clears it in
that file only, as the libraries' own floors already did. Before, the floor read `EMAILDOMAIN` alone, so an address at an undeclared domain was
a hit whatever the list said.

**What is given up:** an address an `EMAIL` line names is no longer a floor hit, in every file for
the first form, and in the named file (its working-tree copy and the copy git carries at that path)
for the second.

**What still refuses:**

- Every other address at an undeclared domain, the same mailbox's neighbours at the same domain
  included. The match is the whole address, lowercased, never a domain or a pattern. Which
  addresses are found is unchanged: the pattern is the one the floor always used. Only the text
  an `EMAIL` line is compared with reaches further back, over the run of `%`, `+`, `-`, `.` and
  word characters before the match, so a declared address does not also clear one that ends in
  it.
- A path-scoped address in any file but the one it names.
- An `EMAIL` line that is neither form (no `@` in the address, or more than two words) refuses the
  run at the refuse code, naming the line number and not the value, rather than being read as a
  wider clearance than its author wrote.
- The SSN branch of the floor is untouched.
- The engine's own suite (`packages/script-utils/test/phi-scan-detectors.test.ts`) pins each of
  these, with an empty list given back to show the same file is a hit without the line.

**What would reverse it:** removing the `emails` and `fileEmails` checks from `commonShapeMatches`.

The same change makes the engine refuse more in two places, recorded so a reader does not have to
find them: a `PHONE` line outside the fictional block 555-0100 to 555-0199 refuses the run, and a
detector that throws now refuses without printing its message (the refusal and its exit code are
unchanged; only the detector's own words are withheld).

## Consequences

- A consumer whose committed corpus pins any of the behaviours above updates the affected case to
  the settled outcome and cites this decision on it. A case may change its expected outcome; it may
  not vanish, be skipped, or stop asserting.
- A consumer adopting the published engine gets a WIDER `all`-mode sweep (the whole index) and a
  NARROWER `--staged` route (its own scope) than the engine gave before. Both directions are
  deliberate and both are graded here.
- The engine's own suite carries a case per settlement, named for the criterion it grades, so a
  later change that reopens one reds rather than arriving silently.
