/**
 * Types for `@cosyte/script-utils/phi-scan`: the shared machinery of the `@cosyte/*` PHI
 * commit-gate.
 *
 * The engine owns enumeration, the union of the working-tree walk with the bytes git carries,
 * content deduplication, the completeness rule, the refusals and the cross-cutting SSN/email floor.
 * The caller owns the five per-repo axes below and the per-standard field detectors.
 */

/**
 * A reported PHI finding: a POSITION and a RULE, never the token that matched. `path` is the LOCUS
 * the engine chose, never a path the caller invents.
 *
 * 🛑 THE MATCHED VALUE IS NOT PART OF A FINDING. The report goes to stderr, stderr is a CI log, and
 * a diagnostic about a PHI leak that quotes the leak is a second copy of it somewhere worse
 * (`phi-safety` P4). A detector may pass `value`; the engine drops it at the boundary rather than
 * storing it, so no reporting path downstream can print what no record carries.
 */
export interface Hit {
  /** The reported locus: the target's repo-relative path, plus an origin label when it has one. */
  path: string;
  /**
   * A locator inside the target: `(ssn)` or `(email)` from the floor, or a field id from a
   * per-standard detector, followed by ` line <n>` where the line is known. A floor hit in the raw
   * bytes always names its line, counting CR LF, CR and LF each as one line end.
   */
  segment: string;
  /**
   * The offending value, as a detector found it. ACCEPTED AND DISCARDED: the engine neither stores
   * nor prints it, and a hit the engine reports never carries one. It stays in the surface so a
   * detector that has the token in hand can keep saying so at its own call site without the engine
   * becoming the place that publishes it.
   */
  value?: string;
  /** Why it was raised, in a few words. This is what the report prints beside the locator. */
  reason: string;
}

/**
 * The positive declaration that specific identifiers are synthetic, read from the allow-list.
 *
 * A tagged line is `TAG value`. Two untagged forms are DICOM's: `DATE:<value>`, and a line holding
 * `^`, which is a person name. Any other line is skipped. A `PHONE` outside the fictional block and
 * a malformed `EMAIL` refuse the run, naming the line number and never the value.
 */
export interface AllowList {
  /** `NAME`: uppercase synthetic person-name tokens. Consumed by a caller's name detector. */
  names: Set<string>;
  /** `DOB`: synthetic dates of birth, as written. A detector normalises them if it needs to. */
  dobs: Set<string>;
  /** `ID`: synthetic id values (SSN / MRN / member-id shapes), uppercased. Also read by the SSN floor. */
  ids: Set<string>;
  /** `EMAILDOMAIN`: allowed email domains, lowercased. Read by the email floor. */
  emailDomains: Set<string>;
  /** `ADDR` and `ADDRESS`, one declaration under two spellings: address components, lowercased. */
  addresses: Set<string>;
  /** `CITY`: city names, uppercased. */
  cities: Set<string>;
  /** `ZIP`: postal codes, as written. */
  zips: Set<string>;
  /**
   * `PHONE`: phone numbers as their digits. Every one is inside the fictional block 555-0100 to
   * 555-0199, because a line outside it refuses the run.
   */
  phones: Set<string>;
  /** `EMAIL <address>`: an address, lowercased, cleared by the email floor in every file. */
  emails: Set<string>;
  /**
   * `EMAIL <path> <address>`: per repo-relative path, the addresses, lowercased, the email floor
   * clears in that file only.
   */
  fileEmails: Map<string, Set<string>>;
  /** A bare line holding `^` and not ending in it: an exact DICOM person name, case-sensitive. */
  personNames: Set<string>;
  /** A bare line ending in `^`: a DICOM person-name prefix, case-sensitive. */
  personNamePrefixes: Set<string>;
  /** `DATE:<value>`: dates, as written after the colon. */
  dates: Set<string>;
}

/** A stage-0 index entry: the mode git records, and the object it points at. */
export interface IndexEntry {
  mode: string;
  oid: string;
}

/** One thing the scan will read, and where its bytes come from. */
export interface Target {
  /** Repo-relative, forward-slashed. Every filter, exclusion and completeness tier keys on this. */
  path: string;
  read: () => Buffer;
  /**
   * Where these bytes came from, when it is not simply the file at `path`. Set only by the index
   * union, and it decorates the REPORTED LOCUS ONLY.
   *
   * TWO VALUES, BECAUSE THE REMEDY DIFFERS. `git index` is a path whose working-tree copy this run
   * did not read at all; `git index; the working tree differs` is one whose disk copy WAS read and
   * carries other bytes, so the file a developer opens is clean and re-staging is part of the fix.
   */
  origin?: string;
}

/** An entry the enumeration reached and cannot scan. Both fields are safe to print. */
export interface Unscannable {
  path: string;
  /** A token from the engine's own closed set. Never text off the other side of a link. */
  kind: string;
}

/** What a per-standard field detector is handed for one target. */
export interface DetectContext {
  /**
   * The reported LOCUS, already carrying any origin label. Raise hits against this and nothing else:
   * a hit naming a bare path whose working-tree copy is clean sends a developer to the wrong file.
   */
  path: string;
  /** The target's bytes decoded as UTF-8, without a leading byte order mark. */
  text: string;
  /** The target's bytes, for a byte-strict format. */
  bytes: Buffer;
  /** The parsed allow-list, so a detector can honour a positive synthetic declaration. */
  allow: AllowList;
  /** Raise a hit. The locus is filled in by the engine. */
  hit: (h: Omit<Hit, "path">) => void;
}

/**
 * A per-standard field detector. Throwing REFUSES the scan rather than taking node's exit code.
 *
 * THE THROWN MESSAGE IS NEVER PRINTED. The refusal names the detector (`"detect"`) and the locus,
 * because a parser that interpolates the record it choked on would otherwise put that record in a
 * CI log. Run the detector on the named file outside the gate to see the message.
 *
 * The `segment` and `reason` a hit passes are printed as given. A detector that wants the engine
 * to hold its findings to a place and a rule it can check is a plug-in in `detectors`.
 */
export type DetectFn = (ctx: DetectContext) => void;

/**
 * The rules a plug-in finding may name. The report prints the engine's own sentence for each, never
 * text a detector wrote.
 *
 * - `name`: person name not declared synthetic in the allow-list
 * - `birth-date`: date of birth not declared synthetic in the allow-list
 * - `date`: date not declared synthetic in the allow-list
 * - `identifier`: identifier not declared synthetic in the allow-list
 * - `ssn`: Social Security number not declared synthetic in the allow-list
 * - `address`: address not declared synthetic in the allow-list
 * - `phone`: phone number outside the fictional block 555-0100 to 555-0199
 * - `email`: email address not declared synthetic in the allow-list
 * - `provider-id`: provider identifier that could be a real registration
 * - `phi-field`: PHI-bearing field value not declared synthetic in the allow-list
 */
export type PhiRule =
  | "name"
  | "birth-date"
  | "date"
  | "identifier"
  | "ssn"
  | "address"
  | "phone"
  | "email"
  | "provider-id"
  | "phi-field";

/**
 * One finding a plug-in returns: where in the file, and which rule. It has no field for the value,
 * and a finding with any key other than these four refuses the scan.
 */
export interface PhiFinding {
  /** One of the places the detector declared, exactly: `PID-5`, `(0010,0010)`, `patient/name`. */
  readonly place: string;
  /** A rule from the engine's set. */
  readonly rule: PhiRule;
  /** The one-based line the place is on, for a text format. */
  readonly line?: number;
  /** The zero-based byte offset of the place, for a binary format. */
  readonly offset?: number;
}

/** What a plug-in is handed for one view of one file. */
export interface PhiDetectorInput {
  /** The file's repo-relative path. The report adds any origin label itself. */
  readonly path: string;
  /**
   * The bytes decoded as UTF-8, without a leading byte order mark, so a header at the start of the
   * file is the first character. For a JavaScript or TypeScript source, called again on the decoded
   * view.
   */
  readonly text: string;
  /** The bytes, for a byte-strict or binary format. */
  readonly bytes: Buffer;
  /** The parsed allow-list, so a detector reports only what is not declared synthetic. */
  readonly allow: AllowList;
}

/**
 * A library's field detector, as a plug-in.
 *
 * `detect` is given the file's path and content and returns its findings, each a declared place
 * and a rule. The engine prints the path, the place, an integer line or offset, its own sentence
 * for the rule, and `name`, and nothing else. A result that is not an array of `PhiFinding` (an
 * extra key such as `value`, an undeclared place, a rule outside the set, a line that is not a
 * positive integer) refuses the scan, naming the detector and a fixed reason. So does a promise
 * or any other result with a `then`: `detect` is synchronous, and the engine attaches a handler
 * that discards a rejection before refusing, so a rejection's message is not printed by Node
 * either. A detector that throws refuses the scan, and its message is not printed.
 *
 * `detect` is called with the detector as `this`, so a class method works. Its `allow` is a fresh
 * frozen copy for each call: a write to it changes nothing the engine or another detector reads.
 */
export interface PhiDetector {
  /** A lowercase word of letters, digits and hyphens, at most 64 characters, starting with a letter. */
  readonly name: string;
  /**
   * Every locator a finding may name, declared before any file is read: 1 to 80 printable ASCII
   * characters with no space. A place built from what the detector matched is not one of these.
   */
  readonly places: readonly string[];
  /** Synchronous. Return an empty array for a file with nothing to report. */
  readonly detect: (input: PhiDetectorInput) => readonly PhiFinding[];
}

/** The three codes this repo's own exit contract assigns. All three must differ. */
export interface PhiScanExitCodes {
  /**
   * The scan ran, read every target it enumerated, and found nothing. The ONE subtraction is the
   * enumeration TOCTOU window: an UNTRACKED file the walk listed, in `all` mode, that was gone by
   * read time and is still gone at the end of the run, is reported SKIPPED. Git carries no bytes
   * at such a path, so nothing this repository holds went unread. WHEN THAT HAPPENS THE CLEAN LINE
   * ITSELF SAYS SO on stdout, counting the skipped files, so the subtraction is visible to a reader
   * who never sees stderr; with nothing skipped the line is byte-identical to what it always was.
   */
  clean: number;
  /** This corpus contains something that looks like PHI. */
  hits: number;
  /** Every state the engine RAISES in which the scan cannot account for something. */
  refuse: number;
}

export interface PhiScanConfig {
  /**
   * AXIS 1, REQUIRED. There is deliberately no default: the sibling `@cosyte/*` scanners do not
   * agree on these numbers, and a caller that branches on the code (CI does) must read this repo's
   * own contract rather than an inherited one.
   */
  exitCodes: PhiScanExitCodes;

  /**
   * AXIS 2, REQUIRED: the roots `all` mode walks. `["."]` means the whole repository, which is the
   * only honest setting for a repo that has not yet decided what its corpus is. A ROOT IS A SCOPE
   * DECISION AND IT IS THE AXIS MOST LIKELY TO BE WRONG IN A PORT: measure what a narrowing stops
   * reading, rather than assuming it stops reading nothing.
   *
   * Each entry is normalised the way every other path is, so `src`, `./src`, `src/` and an absolute
   * path to it are one root. That normalization is a fix rather than a convenience: `["./src"]`
   * used to walk correctly while matching no index path, which emptied the union, the index
   * non-blob refusal and the unmerged refusal in silence. A root resolving OUTSIDE the repository
   * is refused for the same reason.
   *
   * A ROOT MAY NAME A REGULAR FILE, AND THE KIND IS DERIVED FROM THE FILESYSTEM RATHER THAN
   * DECLARED. This parameter is a plain `string[]` on purpose. One sibling declares its roots as
   * `{ rel, shape: "directory" | "file" }` and lists a single file among them, and that shape is
   * expressible here without the richer type: such a root is scanned as one target. It is a
   * measured decision rather than a preference, because an earlier draft fed every root to
   * `readdirSync` and a file root threw `ENOTDIR`, uncaught, taking node's exit 1, the code this
   * contract reserves for HITS FOUND.
   *
   * WHAT DERIVING GIVES UP: a declaration can notice that a root is not the KIND it was meant to be
   * and derivation cannot, so a root that changes kind is silently treated as what it now is. That
   * is a recorded narrowing rather than an oversight, with its compensating control named:
   * `documentation/decisions/0003-the-phi-scan-engine-gap-settlements.md`, N2. Every TRACKED file
   * that lived under such a root is still read, because the index half of `all` mode is not narrowed
   * by this parameter at all.
   *
   * ALL THREE KINDS HAVE ONE SETTLED OUTCOME. A REGULAR FILE is scanned as one target. A SYMBOLIC
   * LINK is refused rather than followed, at the root or at any component of its path, and so is
   * anything that is neither a file nor a directory.
   * A DIRECTORY THAT CANNOT BE ENUMERATED is refused at the caller's `refuse` code, naming the path
   * and the errno; it used to escape `readdirSync` uncaught and take node's own exit 1, the code
   * this contract reserves for HITS FOUND. A MISSING root is skipped by the WALK, which is unchanged
   * from the copied scanners, and is then caught by the rule below.
   *
   * 🛑 EVERY ROOT MUST YIELD AT LEAST ONE FILE THE WALK READ, OR `all` MODE REFUSES AND NAMES THE
   * STARVED ROOTS. That is what closes the class the paragraph above used to end with: a root that
   * contributes nothing WITHOUT SAYING SO. All three of the known members are in it - a missing
   * root, an UNREADABLE root (reported the same way a missing one is), and a root whose every file
   * the read filter drops, which is what a `.md` file root does under `exemptsMarkdown`. A root is a scope decision, and a scope decision that silently selected
   * nothing is the sweep reporting on a corpus it never had.
   *
   * THE INDEX HALF NEVER CREDITS A ROOT. A root that is missing or empty on disk is starved even
   * when git tracks files under it: those files are still read from the bytes git carries, and any
   * hit in them is reported before the refusal, but what git carries cannot vouch for a directory
   * on disk.
   */
  scanRoots: readonly string[];

  /**
   * AXIS 3, REQUIRED: the READ half of scope for `--staged`. Widening it changes what a COMMIT is
   * blocked on, which is a hook decision each repo takes for itself.
   *
   * IT MUST STAY INSIDE `scanRoots`, AND THE ENGINE ENFORCES THAT RATHER THAN ASSUMING IT. This
   * doc used to say "narrower than the root half by construction", and nothing constructed it:
   * these are two independent keys. A reviewer measured the gap with roots at `["src"]` and this
   * filter at `exemptsMarkdown`: a STAGED symbolic link under `test/fixtures/` was outside every
   * scan root, so the non-regular refusal never saw it, and the route read the link's TARGET PATH
   * as if it were content and reported clean at exit 0. A staged path this admits and no scan root
   * covers is now REFUSED, naming the path.
   *
   * THIS PREDICATE ALSO DECIDES WHICH UNMERGED PATHS THE `--staged` ROUTE REFUSES, and those
   * refusals used to key on the ROOT half of scope, which blocked commits a caller's own gate had
   * always let through. It does NOT decide whether a staged NON-REGULAR entry (a symbolic link, a
   * gitlink) is refused: every such entry that is not in `excludedPaths` is refused wherever it
   * sits, as `all` mode's index route refuses it, because a link's name is no evidence about what
   * is on the other side of it. Recorded as N1 in
   * `documentation/decisions/0003-the-phi-scan-engine-gap-settlements.md`.
   */
  isStagedReadable: (relPath: string) => boolean;

  /**
   * AXIS 2, the subtractive half. Repo-relative paths NO route reads: not the walk, not the index
   * union, not `--staged`.
   *
   * EXCLUDE A LITERAL PATH, NEVER A CLASS. A "skip binary blobs" predicate was measured to drop two
   * of a sibling's hand-written sources, which embed NUL bytes as HMAC domain separators. A literal
   * path is reviewable in a diff; a class quietly grows new members. Each entry is a file the scan
   * has NO verdict about, so each one wants a comment saying why.
   *
   * @default new Set()
   */
  excludedPaths?: ReadonlySet<string>;

  /**
   * AXIS 2, the READ half of scope for the two SWEEPING routes. Defaults to reading every file,
   * Markdown included, and the default is the point: moving that boundary is one change here rather
   * than one edit per repo. It used to default to `exemptsMarkdown`, which kept every tracked `.md`
   * out of both sweeping routes.
   *
   * @default () => true
   */
  isWalkReadable?: (relPath: string) => boolean;

  /**
   * AXIS 4: git's modes for a regular blob. Every other mode names something with no bytes to read
   * at that path, and is refused rather than skipped.
   *
   * @default new Set(["100644", "100755"])
   */
  regularBlobModes?: ReadonlySet<string>;

  /** @default process.cwd() */
  repoRoot?: string;

  /** @default process.argv.slice(2) */
  argv?: string[];

  /** @default <repoRoot>/scripts/phi-allow-list.txt */
  allowListPath?: string;

  /** @default <repoRoot>/phi-scan-overrides.md */
  overrideLogPath?: string;

  /**
   * The per-standard, field-level detection this engine deliberately does not own: names, DOB,
   * MRN / member id, address, phone. Parse the wire format properly rather than bolting a blind text
   * regex onto it; coded values produce false confidence.
   */
  detect?: DetectFn;

  /**
   * A library's field detectors as plug-ins, run in order after `detect` over every file the scan
   * reads. Each returns findings as a declared place and a rule from the engine's set, so a finding
   * cannot carry the matched text into the report. Checked before any scan begins: a malformed
   * detector, or two of one name, throws a `TypeError`.
   *
   * @default []
   */
  detectors?: readonly PhiDetector[];
}

/**
 * Run the PHI scan and return an exit code drawn from `config.exitCodes`. Nothing here calls
 * `process.exit`, so a test can drive the engine in-process.
 *
 * @throws {TypeError} When a required axis is missing or malformed. That is a misconfigured scanner
 *   rather than a scan result, it lands on the author's first run, and it must not be reportable as
 *   a clean pass.
 * @example
 *   process.exit(
 *     runPhiScan({
 *       exitCodes: { clean: 0, hits: 1, refuse: 2 },
 *       scanRoots: ["."],
 *       isStagedReadable: (p) => p.startsWith("test/fixtures/"),
 *     }),
 *   );
 */
export declare function runPhiScan(config: PhiScanConfig): number;

/**
 * A read filter that leaves Markdown out, for a caller that passes it as `isWalkReadable` or
 * `isStagedReadable`. It is no longer the default: as the default it kept every tracked `.md`,
 * `README.md` and `CHANGELOG.md` among them, out of both sweeping routes, while a `.md` named on
 * argv was scanned.
 */
export declare function exemptsMarkdown(relPath: string): boolean;

/** Where the command-line form reads what a repository leaves out: `scripts/phi-scan.exclude`. */
export declare const PHI_EXCLUDE_PATH: "scripts/phi-scan.exclude";

/**
 * Read an exclusions file (one literal tracked path per line, `#` lines are comments) against the
 * repository's tracked paths. A directory, a pattern, a repeat or a path git does not track is a
 * problem, never a silent skip.
 */
export declare function readPhiExclusions(
  text: string,
  tracked: ReadonlySet<string>,
): { paths: Set<string>; problems: string[] };

/**
 * The command-line form: the engine over the repository in the working directory, with exit codes
 * 0 clean, 1 hits, 2 refuse, the whole repository as the scan root, every route reading every file,
 * Markdown included, and `scripts/phi-scan.exclude`. The cross-cutting floor only: a
 * repository that needs field-level detectors keeps a caller passing `detectors` or `detect`.
 * `--allow-list <path>` names the allow list to use instead of `scripts/phi-allow-list.txt`
 * (resolved against the working directory, replacing the repository's list); a path that does not
 * exist or cannot be read refuses at 2.
 * `node node_modules/@cosyte/script-utils/phi-scan.js [--allow-list <path>] [--staged | <path>...]`.
 */
export declare function runPhiScanCli(argv: string[]): number;

/** Whether a repo-relative path is a JavaScript or TypeScript source, a container of literals. */
export declare function isSourceLiteralContainer(relPath: string): boolean;

/**
 * Decode JavaScript and TypeScript string-literal escapes over a whole source (`\u002D`, `\u{2D}`,
 * `\x2D`, `\n` and the rest), an escaped backslash first, so the document a literal spells can be
 * scanned. A view, not a parser: it also decodes a `String.raw` template and a comment quoting an
 * escape.
 */
export declare function decodeSourceLiterals(text: string): string;

/**
 * Whether a phone number is inside the fictional block 555-0100 to 555-0199. The number is read as
 * its digits: seven, ten (with an area code, any area code), or eleven starting with 1. A detector
 * reports a phone this returns `false` for under the rule `phone`.
 */
export declare function isFictionalPhone(value: string): boolean;

/**
 * The email matches the PHI scan's floor reads in `content`: the same matches, at the same offsets,
 * as `content.matchAll` finds with its pattern, found in time linear in the length of `content`.
 * Each match's `[1]` is the domain.
 */
export declare function emailMatches(content: string): Generator<RegExpExecArray>;
