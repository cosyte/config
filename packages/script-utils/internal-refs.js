// packages/script-utils/internal-refs.js
//
// THE SHARED INTERNAL-REFERENCE GATE. One implementation of the rule that keeps our own
// bookkeeping (item identifiers, phase and wave language, ADR numbers, internal repo paths,
// traceability markers) off every surface a consumer reads.
//
// WHY A PACKAGE AND NOT A TEMPLATE. Twelve repositories carry a hand-written copy of this gate.
// Every escape found in one was fixed in one, and the other eleven kept shipping it. A scaffold
// reproduces that; a dependency does not. Here a fix is one pull request and a version bump.
//
// WHAT A CALLER OWNS AND WHAT IT DOES NOT. Detection is configurable: a caller supplies the
// prefix set, the standards designations that must never be flagged, the surface it publishes,
// its tarball accounting, and any extra rule it wants. A caller may WIDEN the scanned surface and
// may ADD detection. A caller may NOT subtract a rule from the canonical set and may NOT disable
// the self-test or any completeness refusal: a configuration that tries is REFUSED, not honoured,
// and an unknown option is refused for the same reason. Exit 0 means the run completed, enumerated
// its configured surface, read every target it enumerated, passed its own self-tests, and found
// nothing. It means nothing else.
//
// IMPORTING THIS FILE DOES NOT LOAD THE PHI SCANNER. The two gates are separately adoptable and
// share no module, so a repo can take this one without taking a position on PHI scanning.
//
// NO ENVIRONMENT IS READ. Nothing here consults `process.env`, so no variable set in a CI job can
// change what this gate looks for or what it concludes.

import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The exit codes this gate assigns, as a caller may redeclare them.
 *
 * `clean` MUST be 0 and the other two MUST NOT be, which is checked rather than documented: a
 * caller that mapped `hits` onto 0 would turn every finding into a green run, and that is the one
 * defect this whole file exists to make impossible.
 */
const DEFAULT_EXIT_CODES = { clean: 0, hits: 1, refuse: 1 };

/** The refusal code used when the configuration is so broken that `exitCodes` cannot be trusted. */
const HARD_REFUSE = 1;

/**
 * THE DOCUMENTED CONFIGURATION SURFACE, in one machine-readable table.
 *
 * This is not decoration and it is not a duplicate of the README. It is the enumeration a grader
 * walks to assert the universal in the contract: over EVERY entry here, no value a caller can
 * supply makes a run that found something exit 0. A table a test can iterate is the only form of
 * that claim which can be checked; prose quantifying over "any flag or setting" cannot be failed.
 *
 * `required: true` means there is deliberately no default, because it is the axis a port gets
 * wrong. `refusesEmpty: true` means an empty value is refused as well as an absent one, because an
 * empty prefix set and an empty surface list each produce a scan that reads nothing and says OK.
 */
export const CONFIG_AXES = Object.freeze([
  Object.freeze({
    name: "projectPrefixes",
    required: true,
    refusesEmpty: true,
    summary:
      "The project and programme prefixes an identifier is keyed on. Keying on known prefixes " +
      "rather than on a WORD-N shape is what keeps MSH-2, PID-3 and OBX-5 out of the hit list.",
  }),
  Object.freeze({
    name: "standardsDesignations",
    required: true,
    refusesEmpty: false,
    summary:
      "Regular-expression sources for the standards designations that must NEVER be flagged, " +
      "even when they collide with a prefix. An explicitly empty list declares no collisions.",
  }),
  Object.freeze({
    name: "surfacePaths",
    required: true,
    refusesEmpty: true,
    summary:
      "The public surface, as repo-relative paths. Every one must be tracked; a widened list is " +
      "always allowed, and a path the repository does not track is refused rather than skipped.",
  }),
  Object.freeze({
    name: "accountedTarballFiles",
    required: true,
    refusesEmpty: false,
    summary:
      "The `package.json` `files` entries this repository has already accounted for, either by " +
      "scanning them or by excluding them deliberately. Anything in `files` that is in neither " +
      "this list nor `surfacePaths` trips the tarball drift tripwire.",
  }),
  Object.freeze({
    name: "sourceDocComments",
    required: false,
    refusesEmpty: false,
    default: "{ enabled: false }",
    summary:
      "Whether the source doc-comment pass runs, over which tracked paths, and with which extra " +
      "rules. `/** */` blocks compile into shipped type declarations, so they are public surface " +
      "in a repository that publishes types.",
  }),
  Object.freeze({
    name: "sourceStringLiterals",
    required: false,
    refusesEmpty: false,
    default: "{ enabled: false }",
    summary:
      "Whether the source string-literal pass runs, over which tracked paths, and with which extra " +
      "rules. A string literal reaches a consumer as error and warning text, so it is public " +
      "surface. This pass never reads a comment: the comment pass does, on every scan.",
  }),
  Object.freeze({
    name: "exitCodes",
    required: false,
    refusesEmpty: false,
    default: "{ clean: 0, hits: 1, refuse: 1 }",
    summary:
      "The three codes this gate returns. `clean` must be 0 and the other two must not be; a " +
      "mapping that breaks that is refused.",
  }),
  Object.freeze({
    name: "extraRules",
    required: false,
    refusesEmpty: false,
    default: "[]",
    summary:
      "Detection this repository adds on top of the canonical set. Each rule carries its own " +
      "positive and negative samples and joins the self-test floor on the same terms.",
  }),
  Object.freeze({
    name: "extraSamples",
    required: false,
    refusesEmpty: false,
    default: "{}",
    summary:
      "Extra positive and negative self-test samples, keyed by rule id. ADDITIVE ONLY: a sample " +
      "here joins the floor, and nothing here can remove a canonical sample from it.",
  }),
  Object.freeze({
    name: "repoRoot",
    required: false,
    refusesEmpty: false,
    default: "process.cwd(), resolved to its git top level",
    summary:
      "Where the repository under test is. The scan always anchors at the git top level, so an " +
      "invocation from a subdirectory covers the whole surface rather than a subtree.",
  }),
  Object.freeze({
    name: "write",
    required: false,
    refusesEmpty: false,
    default: "process.stdout.write / process.stderr.write",
    summary:
      "Where the report goes. Supplied so a test can drive the gate in process; it changes where " +
      "text lands and nothing about what the run concludes.",
  }),
]);

/** Every option name this gate accepts. Anything else is refused, which is how it fails closed. */
const KNOWN_OPTIONS = new Set(CONFIG_AXES.map((axis) => axis.name));

/**
 * Option names that are REFUSED BY NAME, with the reason, because each one is an attempt to
 * subtract something the contract makes non-subtractable.
 *
 * An unknown option is already refused, so this map does not decide anything. What it decides is
 * the MESSAGE: "no such option" sends a reader looking for the right spelling, and the right
 * answer is that there is no spelling, because the thing they are reaching for does not exist.
 */
const REFUSED_OPTIONS = new Map([
  ["rules", "the canonical rule set is not a caller input; ADD detection with `extraRules`"],
  ["ruleSet", "the canonical rule set is not a caller input; ADD detection with `extraRules`"],
  ["excludeRules", "a rule cannot be subtracted from the canonical set"],
  ["omitRules", "a rule cannot be subtracted from the canonical set"],
  ["ignoreRules", "a rule cannot be subtracted from the canonical set"],
  ["disableRules", "a rule cannot be subtracted from the canonical set"],
  ["disableRule", "a rule cannot be subtracted from the canonical set"],
  ["skipRules", "a rule cannot be subtracted from the canonical set"],
  ["only", "a rule cannot be subtracted from the canonical set by selecting a subset"],
  ["selfTest", "the self-test floor is not configurable"],
  ["skipSelfTest", "the self-test floor is not configurable"],
  ["disableSelfTest", "the self-test floor is not configurable"],
  ["noSelfTest", "the self-test floor is not configurable"],
  ["skipCompleteness", "the completeness refusal is not configurable"],
  ["allowUnreadTargets", "the completeness refusal is not configurable"],
  ["allowUntrackedSurfacePaths", "the tracked-surface refusal is not configurable"],
  ["skipTarballCheck", "the tarball drift tripwire is not configurable"],
  ["allowUnaccountedFiles", "the tarball drift tripwire is not configurable"],
  ["disableRefusals", "a refusal is not configurable"],
  ["force", "there is no override that makes a refusal into a pass"],
  ["warnOnly", "there is no mode in which a finding is reported without a non-zero exit"],
]);

// ---------------------------------------------------------------------------
// THE CANONICAL RULE SET
// ---------------------------------------------------------------------------
//
// THE FOUR TRAPS THAT BREAK A NAIVE DETECTOR, carried here from the variant this set was measured
// on rather than rediscovered. Each one shipped a public defect somewhere before it was caught.
//
//   (1) KEY ON KNOWN PROJECT PREFIXES, NEVER ON THE `WORD-N` SHAPE. `HL7-N` and `MLLP-10` are
//       ours; `MSH-2`, `PID-3`, `OBX-5`, `SCH-11`, `TQ1-7` and `NM1-03` are segment-field
//       references and are exactly the reference material a consumer of a parser needs. A shape
//       rule destroys the documentation it was added to protect. The cost is that a new programme
//       means adding its prefix, and nothing catches it until someone does. That is the cheaper of
//       the two mistakes, and it is why `projectPrefixes` is required rather than defaulted.
//   (2) DECAPITATION is a rule for the person REMEDIATING a hit, not for the scanner. Stripping an
//       identifier off the FRONT leaves a fragment behind, which reads worse than the text it
//       replaced. The hit report says so.
//   (3) CASE SENSITIVITY. The identifier rule is case-SENSITIVE and the segment after the hyphen
//       must start uppercase, which is what lets `FHIR-bridge` and `docs-content/` through.
//   (4) PHASE PATTERNS NEED A LETTER SUFFIX (`Phase 5b`) AND A LETTER-ONLY FORM (`Phase W`).
//
// WHAT IS CANONICAL AND WHAT IS CONFIGURED. The clinical guards below (the CSP field names, the
// trial roman numerals, the imaging nouns) are canonical because the collision they avoid is with
// healthcare reference material rather than with one repository's vocabulary. The standards
// designations are NOT canonical: which designations a repository's docs legitimately carry is a
// property of what it parses, so they arrive as configuration and their concrete instances arrive
// as that repository's own self-test samples.

/** Written ordinals plus the numeric forms, for `thirteenth slice` and `2nd wave`. */
const ORDINAL =
  "(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|" +
  "thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|" +
  "twenty-first|twenty-second|twenty-third|twenty-fourth|\\d+(?:st|nd|rd|th))";

/**
 * Lookbehinds that drop the clinical senses of `phase` before the rule ever sees it.
 *
 * `phase` is real clinical vocabulary: the Clinical Study Phase segment's field names are literally
 * `Study Phase Identifier` and `Study Phase Start Date/Time`, and "the acute phase reactant" is
 * ordinary reference material. A rule that flags those tells a remediator to rewrite a field name,
 * which is trap (1) arriving through the phase rule instead of the identifier rule.
 */
const PHASE_NOT_CLINICAL =
  "(?<!study )(?<!clinical )(?<!trial )(?<!acute )(?<!chronic )(?<!luteal )(?<!follicular )" +
  "(?<!liquid )(?<!gas )";

/**
 * Lookbehind that drops `phase` as the second half of a compound word.
 *
 * `connect-phase socket`, `two-phase state` and `read-phase timeout` describe a protocol, not a
 * roadmap: a letter and a hyphen in front of `phase` make it part of an adjective. Only the
 * characters BEFORE the word are read, so `Phase-L` (the hyphen after it) is still a hit, and so is
 * a phase after a digit and a hyphen.
 */
const PHASE_NOT_COMPOUND = "(?<![A-Za-z]-)";

/**
 * Lookahead that drops the clinical-study field-name tails, the trial roman numerals, and the
 * words that make `phase` a noun in a sentence rather than the name of one.
 *
 * `All 5 phases are defined`, `the lifecycle phase where the error occurred`, `the phase was`, `the
 * phases were`, `the phase during which` and `the phase at which` say what a phase is. A roadmap
 * phase is named by what follows the word, and none of these words names one.
 */
const PHASE_NOT_FIELD =
  "(?!of\\b|with\\b|in\\b|out\\b|the\\b|and\\b|is\\b|for\\b|to\\b|identifier\\b|start\\b|end\\b|" +
  "evaluability\\b|number\\b|where\\b|are\\b|was\\b|were\\b|during\\b|at\\b|" +
  "(?:I{1,3}|IV)\\s+(?:trial|stud|clinical|oncolog))";

/**
 * The lowercase words that still name a phase, so the noun excuse below never covers them: every
 * number word (zero to nineteen, the tens and hundred; a hyphenated one such as `twenty-one` is
 * never excused, because a hyphen after the word ends the excuse), every written ordinal, the 24
 * Greek letter names, a roman numeral made of `i v x l c d m` in any count with at most one letter
 * after it (`iv`, `iib`, `xxiii`), and a single letter.
 *
 * The roman numeral form is wide on purpose. It keeps refusing a few ordinary words that are made
 * of those letters, `phase via`, `phase mix`, `phase did`, `phase mild` and `phase civil` among
 * them, exactly as the rule did before the excuse existed: a numeral that names a phase is the
 * mistake that matters, and a remediator can reword one of those sentences.
 */
const NAMES_A_PHASE = new RegExp(
  "^(?:" +
    [
      "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen",
      "fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy",
      "eighty|ninety|hundred",
      "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth",
      "thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth",
      "alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|pi|rho",
      "sigma|tau|upsilon|phi|chi|psi|omega",
      "[ivxlcdm]+[a-z]?",
      "[a-z]",
    ].join("|") +
    ")$",
);

/** A phase hit that is `phase` or `phases`, one space, and a word of lowercase ASCII letters. */
const PHASE_BEFORE_LOWERCASE_WORD = /^[Pp][Hh][Aa][Ss][Ee][Ss]? ([a-z]+)$/;

/** A character that would make the word after `phase` longer than what the hit holds. */
const WORD_GOES_ON = /^[-\p{L}\p{N}\p{M}]$/u;

/**
 * Whether one hit of the phase rule is `phase` used as a noun in a sentence, not a phase's name.
 *
 * The rule's own pattern decides what is a candidate, unchanged; this only excuses some of them,
 * so the rule refuses everything it refused before except what this returns `true` for. A hit is
 * excused only when it is `phase` or `phases`, a single space, and then a word made only of
 * lowercase ASCII letters that ends there and is none of {@link NAMES_A_PHASE}. That is how a
 * standard's own text reads: HL7 table 0003's `CRM - Correct/update phase information` and
 * `MFN/MFK - Clinical study without phases but with schedules master file`, and imaging's `phase
 * encoding`. Any capital, digit, hyphen, other gap or longer word in that position leaves the hit
 * refused, so `Phase Atlas`, `phase 2b`, `phase-by-phase`, `phase iib` and `phase twenty-one`
 * still are. The case of `phase` itself does not matter: only the word after it is read.
 *
 * @param {RegExpExecArray} found One match of the rule's patterns, with its `input` and `index`.
 * @returns {boolean} `true` when the hit is excused.
 */
function excusePhaseNoun(found) {
  const shape = PHASE_BEFORE_LOWERCASE_WORD.exec(found[0]);
  if (shape === null) return false;
  const next = found.input.codePointAt(found.index + found[0].length);
  if (next !== undefined && WORD_GOES_ON.test(String.fromCodePoint(next))) return false;
  return !NAMES_A_PHASE.test(shape[1]);
}

/**
 * Imaging vocabulary that follows `slice` in reference material rather than in our jargon.
 *
 * Grounded in a generated DICOM tag dictionary: SliceThickness, SliceLocation, SpacingBetweenSlices,
 * SliceVector, NumberOfSlices, TimeSliceVector, SliceProgressionDirection, SliceSensitivityFactor.
 */
const IMAGING_NOUNS =
  "thickness|location|spacing|position|interval|order|number|index|gap|count|data|pixel|" +
  "orientation|plane|direction|width|vector|sensitivity|progression|factor";

/**
 * The prefixes of our tracking rows (`CFG-<n>`, `HL7-<n>`): one per repository or area, then a
 * hyphen and a number from 1 to 99 with no leading zero.
 *
 * The number is what keeps standards text out. A table number such as `HL7-0396` has a leading
 * zero, a transaction such as `X12-837` has three digits, and a version such as `HL7-2.5` goes on
 * past the number, and none of those is a row. No prefix here is the name of an HL7, X12 or NCPDP
 * segment, so `PID-5`, `NK1-4` and `CX-1` are never candidates. `ORG` is left out on purpose: it
 * is also HL7's Practitioner Organization Unit segment, so `ORG-1` is a field name, and an `ORG`
 * row is caught only after a word that says it is a row.
 */
const TRACKING_ROW_PREFIXES = [
  "UMB",
  "CFG",
  "GHP",
  "DOCS",
  "WEB",
  "EX",
  "SKILLS",
  "KB",
  "MKT",
  "CREW",
  "IAC",
  "CC",
  "HQ",
  "PW",
  "TFA",
  "TFZ",
  "CLI",
  "ASSETS",
  "CONS",
  "HL7",
  "FHIR",
  "CCDA",
  "DICOM",
  "X12",
  "NCPDP",
  "ASTM",
  "MLLP",
  "TERM",
  "XFORM",
  "DEID",
  "SYNTH",
  "DATES",
  "IHE",
];

/**
 * Our private repositories, by the name a path or a link spells them with.
 *
 * Naming one tells a reader about a place they cannot open. An address that code must call (the
 * value of a `repository:` key, `--repo`, or an API path under `repos/`) is not a reference, so the
 * private-repo rule lets those through.
 */
const PRIVATE_REPOS = [
  "assets",
  "consulting",
  "cosyte",
  "crew",
  "docs",
  "hq",
  "iac",
  "knowledgebase",
  "marketing",
  "website",
];

/**
 * The private repositories whose name is safe to look for after `../`. `docs` and `assets` are
 * left out because `../docs/` and `../assets/` are ordinary folders in a public repository.
 */
const PRIVATE_SIBLING_PATHS = ["consulting", "crew", "hq", "iac", "knowledgebase", "marketing"];

/** The repositories whose roadmap a sentence may cite as `the hl7 roadmap` or `x12 roadmap`. */
const ROADMAP_OWNERS =
  "hl7|fhir|ccda|dicom|x12|ncpdp|astm|mllp|ihe|cli|dates|transform|terminology|synth|deid|" +
  "pathways|docs|website|iac|crew|knowledgebase|config";

/**
 * Whether one hit is a value rather than a reference: the whole text, or wrapped in matching
 * quotes. A fixture's message id `"SYNTH-1"` and a string literal that holds only `SYNTH-1` are
 * data a test passes around; a reference sits in a sentence, so its text goes on around it, and a
 * backtick is not a quote here, because prose quotes an id in backticks.
 *
 * @param {RegExpExecArray} found One match, with its `input` and `index`.
 * @returns {boolean} `true` when the hit is excused.
 */
function excuseQuotedValue(found) {
  const end = found.index + found[0].length;
  if (found.index === 0 && end === found.input.length) return true;
  const before = found.input[found.index - 1];
  return (before === '"' || before === "'") && found.input[end] === before;
}

/** A rule the caller cannot subtract: an id, a reader-facing name, and how it is built. */
const CANONICAL_RULES = Object.freeze([
  Object.freeze({
    id: "internal-identifier",
    name: "internal project identifier",
    /** Built from `projectPrefixes` and `standardsDesignations`, so this one rule is parametric. */
    parametric: true,
  }),
  Object.freeze({ id: "phase-or-wave", name: "phase or wave language", parametric: false }),
  Object.freeze({ id: "adr-reference", name: "ADR reference", parametric: false }),
  Object.freeze({ id: "internal-jargon", name: 'internal jargon ("slice")', parametric: false }),
  Object.freeze({ id: "internal-repo-path", name: "internal repo path", parametric: false }),
  Object.freeze({
    id: "traceability-marker",
    name: "internal traceability marker",
    parametric: false,
  }),
  Object.freeze({ id: "work-item-id", name: "item, decision or standard id", parametric: false }),
  Object.freeze({ id: "tracking-row-id", name: "internal tracking row id", parametric: false }),
  Object.freeze({ id: "plan-citation", name: "plan or roadmap citation", parametric: false }),
  Object.freeze({ id: "decision-number", name: "internal decision number", parametric: false }),
  Object.freeze({
    id: "private-repo",
    name: "private repository name or path",
    parametric: false,
  }),
  Object.freeze({ id: "session-id", name: "session id", parametric: false }),
]);

/**
 * The canonical rule set's identity: a stable id and the name a hit report prints, in run order.
 *
 * Exported so a conformance corpus can key a transcribed rule onto the canonical one it maps to,
 * which is what makes "the shared implementation carries this variant's whole rule set" a claim
 * that can be made per rule rather than in aggregate.
 */
export const CANONICAL_RULE_INDEX = Object.freeze(
  CANONICAL_RULES.map((rule) => Object.freeze({ id: rule.id, name: rule.name })),
);

/**
 * The reader-facing names of the canonical rules, in the order they run.
 *
 * Exported so a caller can state in its own documentation what it has adopted, and so a conformance
 * suite can assert the set has not shrunk without a version bump.
 *
 * @returns {string[]} The canonical rule names.
 */
export function canonicalRuleNames() {
  return CANONICAL_RULES.map((rule) => rule.name);
}

/** A prefix must be a plain uppercase token, so joining them into an alternation is safe. */
const PREFIX_SHAPE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;

/**
 * Compile the canonical rule set against one caller's configuration.
 *
 * Exported because a caller's own documentation and a conformance corpus both need to see exactly
 * what will run, and because the self-test floor below is graded against the compiled form rather
 * than against the sources it was built from.
 *
 * @param {object} resolved A configuration that has already passed validation.
 * @returns {{ id: string, name: string, patterns: RegExp[], positives: string[], negatives: string[] }[]}
 *   The compiled rules, in run order.
 */
export function compileCanonicalRules(resolved) {
  const prefixAlternation = resolved.projectPrefixes.join("|");
  const designations = resolved.standardsDesignations;
  const exclusion = designations.length === 0 ? "" : `(?!(?:${designations.join("|")})\\b)`;

  const identifier =
    `\\b${exclusion}(?:${prefixAlternation})(?:-[A-Z0-9][A-Z0-9.]*)+\\b` +
    `|\\bP\\d+ (?:safety|documentation)\\b`;

  /**
   * ONE POSITIVE SAMPLE PER CONFIGURED PREFIX, not one per rule.
   *
   * A prefix that is shadowed by a standards designation, or mistyped, contributes nothing and the
   * gate would keep reporting green over the identifiers it was added to catch. The floor therefore
   * proves every prefix is still reachable, which is the same property as "the scanner can still
   * see" applied to the axis a caller is most likely to edit.
   */
  const identifierPositives = resolved.projectPrefixes.map((prefix) => `Item ${prefix}-N7 is done`);
  identifierPositives.push("The P3 safety follow-up is queued");

  const rules = [
    {
      id: "internal-identifier",
      name: "internal project identifier",
      patterns: [
        new RegExp(identifier, "g"),
        // An umbrella spec or work-item id: `S` and four digits, then a lower-case slug
        // (`S0228-github-profile-ci-drift`). The slug is what keeps a HCPCS code such as `S9083`
        // out; dicom's gate carried the rule.
        new RegExp("\\bS\\d{4}-[a-z][a-z0-9]*(?:-[a-z0-9]+)*\\b", "g"),
      ],
      positives: [...identifierPositives, "Tracked as S0228-github-profile-ci-drift"],
      // The WORD-N trap turned into an assertion. Every token here is a segment-field reference or
      // a diagnosis-code range, and a prefix set that starts matching one of them reds HERE rather
      // than deleting it from a parser's documentation on the next sweep.
      negatives: [
        "MSH-2 encoding characters, PID-3 identifier list, OBX-5 value, SCH-11 timing, " +
          "TQ1-7 start, NM1-03 name, ICD-10-CM P00-P96, 835 remittance",
        "HCPCS S9083 and S0630 are billing codes, and S0228 alone is one too",
      ],
    },
    {
      id: "phase-or-wave",
      name: "phase or wave language",
      patterns: [
        new RegExp(
          `\\b(?:roadmap phases?\\b[ ]?[A-Za-z0-9]*|${PHASE_NOT_CLINICAL}${PHASE_NOT_COMPOUND}phases?[ -]` +
            `${PHASE_NOT_FIELD}` +
            `[A-Za-z0-9]+[a-z]?\\b|wave \\d+\\b|the \\w+ and final phase\\b|` +
            `documentation residual\\b|${ORDINAL} (?:slice|wave)\\b)`,
          "gi",
        ),
        // Taken from dicom's gate: the adjective forms (`in subsequent phases`, `a later wave`), a
        // plural wave count, and a citation of the roadmap. `of` after the noun is the clinical
        // sense (`a later phase of the disease`, `the next wave of infections`), so it is let through.
        new RegExp(
          "\\b(?:subsequent|later|earlier|future|upcoming|next|previous|remaining)\\s+" +
            "(?:phases?|waves?)\\b(?!\\s+of\\b)|\\bwaves\\s+\\d+\\b|" +
            "\\b(?:the|this|its|our)\\s+(?:\\w+\\s+)?roadmaps?\\b",
          "gi",
        ),
      ],
      // Only the first pattern's `phase` hits can be excused; the second never starts with `phase`.
      excuse: excusePhaseNoun,
      positives: [
        "Phase 5b closes it (Phase W, Phase-L and the thirteenth slice landed earlier, in wave 2)",
        // The plural, which ten of the eleven per-repository copies matched (`phases?[ -]`).
        "Phases 1 to 6 shipped together",
        // What the two guards must still catch: a phase named next to a compound word, and a
        // phase named before the words that make a bare `phase` a noun.
        "The connect-phase socket shipped in phase 2",
        "Phase 3 was where the error occurred",
        "The helpers are populated in subsequent phases",
        "It arrives in a later wave, after waves 2 and 3",
        "Obsolete codes are tracked by the roadmap",
        // What the noun excuse must still leave refused: a lowercase number word, roman numeral
        // with a letter after it, and Greek letter name, each in the sentences a standard uses.
        "CRM - Correct/update phase one",
        "MFN/MFK - Clinical study without phases two but with schedules",
        "The work ships in phase iib",
        "The master file lands in phase beta",
      ],
      negatives: [
        "CSP-1 Study Phase Identifier, CSP-2 Study Phase Start Date/Time, CSP-3 Study Phase End " +
          "Date/Time, CSP-4 Study Phase Evaluability; a Phase III oncology trial and a Phase II " +
          "study; the acute phase reactant; the adapter stays in phase with the source system " +
          "and is out of phase",
        // The compound-word guard: `phase` as the second half of an adjective.
        "The connect-phase socket, the two-phase state and the read-phase timeout",
        // The sentence guard: `phase` as a noun followed by what it is, not by its name.
        "All 5 phases are defined; Connection lifecycle phase where the error occurred; the " +
          "phase was open, the phases were closed, and a phase during which and a phase at which " +
          "the socket failed",
        // The clinical senses of the adjective forms.
        "A later phase of the disease, the next wave of infections, and the previous phase of " +
          "the trial",
        // The noun excuse: clinical study phase wording in a standard's own data, HL7 table
        // 0003's display texts, and imaging and signal vocabulary after a lowercase `phase`.
        "CRM - Correct/update phase information",
        "MFN/MFK - Clinical study without phases but with schedules master file",
        "The phase encoding direction, phase contrast flow, a phase shift and a phase lag",
      ],
    },
    {
      id: "adr-reference",
      name: "ADR reference",
      // `[ /-]`: ten of the eleven per-repository copies also matched an ADR path segment.
      // The plural, `#` and two-digit forms are dicom's: `ADRs 0015 and 0016`, `ADR #0018`, `ADR 23`.
      patterns: [new RegExp("\\bADRs?[ /#-]?\\d{2,4}\\b", "gi")],
      positives: [
        "Decided in ADR 0015 and restated in ADR-0021",
        "Superseded by ADRs 0015 and ADR #0018, after ADR 23",
        "Recorded in docs/adr/0001-scope.md",
      ],
      negatives: ["ADR is not a segment, and 0015 alone is a value"],
    },
    {
      id: "internal-jargon",
      name: 'internal jargon ("slice")',
      patterns: [
        // `the` and `each` are NOT determiners here. A fixed-width code file's FIELD SLICE is a
        // byte range and a public API parameter (terminology's `FixedWidthFieldSlice`), and with
        // `the` in the class the rule flagged every `the field slice` and `the slice holding the
        // concept code` in that documentation, which a remediator cannot rewrite. What the
        // narrowing costs: a bare `the slice`, `the last slice` and `each slice` are no longer
        // hits. `this`, `that`, `another`, `previous`, `next`, `final` and `current` still are,
        // so `the final slice` and `the next slice` still red, and the ordinal forms
        // (`the thirteenth slice`) are the phase rule's.
        new RegExp(
          "\\b(?:this|that|another|previous|next|final|current)\\s+" +
            "(?:(?!(?:of|in|on|between|per|for|to|with|at)\\s)[\\w-]+\\s+){0,2}slices?\\b" +
            `(?!\\s+(?:${IMAGING_NOUNS}))` +
            // An image slice in its volume is DICOM's word (dicom's own reference sentences).
            "(?!\\s+in\\s+(?:the|this|a|an|each)\\s+(?:volume|series|stack|study|image|frame)\\b)",
          "gi",
        ),
        // Process commentary, taken from dicom's gate: a pull request, changeset or work item named
        // as ours, and work deferred out of scope. `this spec`, `this session` and `this port` are
        // left out: a parser's specification, a TLS session and a TCP port are reader words here.
        new RegExp(
          "\\bthis\\s+(?:work item|changeset|change set|pull request|PR)\\b|" +
            "\\b(?:a|the|another|one)\\s+(?:later|future|separate|follow-up|subsequent)\\s+" +
            "(?:PR|pull request|work item|changeset)\\b|" +
            "\\bout\\s+of\\s+scope\\s+for\\s+(?:this|the)\\s+(?:slice|item|change|pass)\\b",
          "gi",
        ),
      ],
      positives: [
        "This slice adds the helper and the final slice removes it",
        // What the narrowing must still catch: the determiners it kept, after `the`.
        "The next slice moves the parser, and that slice and another slice follow it",
        "Landed by a later PR, and out of scope for this change",
      ],
      negatives: [
        "The slice thickness and the number of slices are DICOM attributes, each slice location " +
          "is too, and the phase of the clinical study, the phase of illness and each phase of " +
          "the trial are the reader words this rule must not touch",
        // A fixed-width field slice is reference material: the byte range a reader passes in.
        "The consumer supplies the field slices, the reader takes the slices as a parameter, a " +
          "line too short to contain the code slice is skipped, the field is empty when the slice " +
          "is entirely past the line's end, and each slice is a start and an end. The slice " +
          "holding the concept code. The field slice.",
        "Slice Thickness and Slice Location describe the next slice in the volume, and this " +
          "specification, this session and this port are the reader's",
      ],
    },
    {
      id: "internal-repo-path",
      name: "internal repo path",
      patterns: [
        new RegExp(
          "\\boperations/(?:BACKLOG\\.md|roadmaps/|plans/)" +
            "|\\bdocumentation/(?:decisions/|ecosystem-map\\.md|conventions\\.md)" +
            "|\\bBACKLOG\\.md\\b",
          "g",
        ),
        // Taken from dicom's gate: the planning files a session writes, the umbrella named as a
        // place, and its work and card directories.
        new RegExp(
          "\\b(?:\\d{2}-)?CONTEXT\\.md\\b|\\bREQUIREMENTS\\.md\\b|\\bPITFALLS\\.md\\b|" +
            "\\b[Mm]eta[- ]repo\\b|\\b[Uu]mbrella repo\\b|" +
            "\\bwork/(?:specs|backlog|inbox|archive)/|\\bcards/[a-z-]+\\.md\\b|" +
            "\\bdecisions?/\\d{4}-[a-z0-9-]+",
          "g",
        ),
      ],
      positives: [
        "Roadmap operations/roadmaps/hl7.md and documentation/decisions/0015-x.md",
        "Locked by CONTEXT.md in the meta-repo, per work/specs/ and cards/hl7.md",
        "Recorded in decisions/0015-scope.md",
      ],
      negatives: [
        "Parser operations are documented in the README, and documentation for the API is generated",
        "The context and the requirements are in docs-content, and a repo's work is its own",
      ],
    },
    {
      id: "traceability-marker",
      name: "internal traceability marker",
      // TWO PATTERNS RATHER THAN ONE WITH AN INLINE MODIFIER. The bracketed tag is case-SENSITIVE
      // (a lower-case `[s-...]` is not one of ours) and the open-question phrasing is not. Splitting
      // them is what lets each half carry the case policy it needs.
      patterns: [
        new RegExp("\\[S-[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)*\\]", "g"),
        new RegExp("\\bopen[- ]question #?\\d+\\b", "gi"),
      ],
      positives: ["Repeating [S-NTE], and Open-question #12 resolves the direction"],
      negatives: [
        "A character range like [S-Z], a value set written [SNOMED], and open questions about the feed",
      ],
    },
    {
      id: "work-item-id",
      name: "item, decision or standard id",
      patterns: [
        // A standard, follow-up or key-decision id on its own: `ST<n>`, `OW<n>`, `KD<n>`. No leading
        // zero, so X12's `ST01` element is not one, and nothing X12 writes next to a segment id
        // (`*`, `~`, `|`, `^`) may touch it, so `ST*837` is not one either.
        new RegExp(
          "(?<![\\w*~|^+./-])(?:ST[1-9]\\d?|OW\\d{1,4}|KD\\d{1,3})(?![\\w*~|^-]|\\.\\d)",
          "g",
        ),
        // A decision id, `D` and two or three digits, only where an id is written: in parentheses,
        // alone or in a list (`(D<n>)`, `(D<n>, <date>)`, `(#<n>, D<n>)`). Bare, `D42` is a code
        // value, `D64.9` a diagnosis code and `U+D800` a code point; X12's `D8` has one digit.
        new RegExp("(?<=\\((?:[^()\\n]{0,80}?[,;] ?)?)(?:D\\d{2,3}|EN\\d{1,3})(?= ?[,;)])", "g"),
        // Any of the forms after a word that says what it is: `decision D<n>`, `standard ST<n>`.
        new RegExp(
          "\\b(?:[Dd]ecisions?|[Rr]ulings?|[Ss]tandards?|[Ii]tems?)\\s+" +
            "(?:D|ST|OW|KD|EN)\\d{1,3}\\b",
          "g",
        ),
        // A plan's decision and threat ids: `D-<n>` and `T-<n>-<n>-<n>`, two digits each.
        new RegExp(
          "(?<![\\w-])D-\\d{2,3}[a-z]?\\b(?![-.]\\d)|(?<![\\w-])T-\\d{2}(?:-\\d{2}){1,3}\\b",
          "g",
        ),
      ],
      positives: [
        "Changesets are patches (D901, 2026-01-02), as the card says (#9001, D902)",
        "Filed as OW9071, see KD97, and ST91 is the title rule",
        "Kept by every caller (ST92), and the dependabot file (EN97) agrees",
        "As decision D903 says, and standard ST93 too",
        "Locked by D-971 and D-972/D-973, with threat T-91-92-93",
      ],
      negatives: [
        "ISO-8601, UTF-8, HL7 v2, RFC-5322, CVE-2024-12345, PID-5, OBX-5, MSH-9, NK1-4 and CX-1",
        "ST*837*0001~ opens the set, ST01 and ST03 are its elements, and DTP*472*D8*20240101 " +
          "uses the D8 qualifier (D8)",
        "Field 407-D7, version D.0 (D0), segment AM07, the code values D42 and D530",
        "Anemia (D64.9), the range D50-D89, U+D800 to U+DFFF, a D-dimer result and vitamin D3",
        "REF*6R*LINE-D-001~ and an account ACCT-T-01-02",
      ],
    },
    {
      id: "tracking-row-id",
      name: "internal tracking row id",
      patterns: [
        new RegExp(
          `(?<![\\w./-])(?:${TRACKING_ROW_PREFIXES.join("|")})-[1-9]\\d?[a-z]?(?![\\w-]|\\.\\d)`,
          "g",
        ),
        new RegExp("\\b(?:[Rr]ows?|[Ii]tems?|[Gg]aps?)\\s+ORG-[1-9]\\d?\\b", "g"),
      ],
      excuse: excuseQuotedValue,
      positives: [
        "Row CFG-91 closes it, and UMB-92, HL7-93, X12-94, DOCS-95 and CFG-96a follow",
        "The gap row ORG-97 is the last",
      ],
      negatives: [
        "ISO-8601, UTF-8, HL7 v2, RFC-5322, CVE-2024-12345, PID-5, OBX-5, MSH-9, NK1-4 and CX-1",
        "HL7-0396, HL7-0003, HL7-396, X12-837, X12-005010, HL7-2.5, DICOM-SR, FHIR-R4 and IHE-PIX",
        "ORG-1 and ORG-3 are organization fields, NM1-03 and CLM-05 are X12 elements, and " +
          "ICD-10-CM, SHA-256 and CC-BY-4.0 are names",
        // A value in a fixture or an example, quoted or a whole string literal: a message id.
        "header: { messageId: \"SYNTH-1\" }, and the literal 'SYNTH-2'",
        "SYNTH-1",
      ],
    },
    {
      id: "plan-citation",
      name: "plan or roadmap citation",
      patterns: [
        new RegExp(
          "\\bplans?\\s+\\d{1,2}(?:-\\d{1,2})?\\b(?!\\.\\d)|\\broadmaps?(?:'s)?\\s?§|" +
            `\\b(?:${ROADMAP_OWNERS})\\s+roadmap(?:'s)?\\b|\\bwaves?-\\d+\\b`,
          "gi",
        ),
      ],
      positives: [
        "Plan 97-98 and Plans 91 to 95 built it, plan 96 tests it",
        "Deferred per roadmap § 4 and the x12 roadmap's next item",
        "Wave-9 left it open",
      ],
      negatives: [
        "The health plan, the plan of care, a planned 2 releases, and the PLAN-0001 identifier",
        "A waveform, the wave-form data, and a roadmap for a reader",
      ],
    },
    {
      id: "decision-number",
      name: "internal decision number",
      patterns: [
        new RegExp(
          "\\b(?:umbrella|operator|conductor)(?:'s)?\\s+decisions?\\s+#?\\d{1,4}\\b|" +
            "\\bdecisions?\\s+#?\\d{1,3}\\b(?!\\.\\d)(?!\\s*(?:of|in|to|per)\\b)",
          "gi",
        ),
      ],
      positives: [
        "Under decision 926, and the operator's decision 911",
        "Decision 923 caps it, and the umbrella decision 9042 agrees",
      ],
      negatives: [
        "Decision record 0006 is this repository's own, and so is Decision 0001",
        "A decision tree, the decision to retry, and 3 decisions of the parser",
      ],
    },
    {
      id: "private-repo",
      name: "private repository name or path",
      patterns: [
        new RegExp(
          "(?<![@\\w.-]|repos/|(?:repository|repo)[\"']?\\s?[:=]\\s?[\"']?|--repo[ =][\"']?)" +
            `cosyte/(?:${PRIVATE_REPOS.join("|")})(?![\\w-]|\\.\\w)`,
          "g",
        ),
        new RegExp(`(?:\\.\\./)+(?:${PRIVATE_SIBLING_PATHS.join("|")})\\b(?![-.]\\w)`, "g"),
        new RegExp(
          `\\b(?:${PRIVATE_REPOS.filter((repo) => repo !== "cosyte").join("|")})\\s+` +
            "repo(?:sitory)?\\b|" +
            "\\b(?:the|our|this)\\s+umbrella(?:'s)?(?!\\w)(?!\\s+(?:term|category|type|" +
            "heading|profile|standard|organi[sz]ation|element|entry|group|code|trial|class|" +
            "concept)s?\\b)|" +
            "\\bumbrella(?:'s)?\\s+(?:repo(?:sitory)?|plans?|conventions?|decisions?|specs?|" +
            "verdicts?|work)\\b",
          "gi",
        ),
        new RegExp(
          "\\bplans/[a-z0-9-]+\\.md\\b|\\bconventions/(?:core|packages|classes)/|" +
            "\\bconventions/README\\.md\\b",
          "g",
        ),
      ],
      positives: [
        "See cosyte/hq and https://github.com/cosyte/knowledgebase, in the cosyte/cosyte checkout",
        "Read from ../crew/bin, in the knowledgebase repo",
        "The umbrella's plans/standards.md and conventions/core/writing.md say so",
        "This is the same bound the umbrella conventions apply",
      ],
      negatives: [
        "@cosyte/hl7, cosyte/config and cosyte/.github are public, and docs.cosyte.com is the site",
        "repository: cosyte/docs, gh api repos/cosyte/hq --jq .visibility, --repo cosyte/iac",
        "Read ../docs/adr/0001.md and ../assets/logo.svg, and cosyte/docs-content",
        "The umbrella term for a group of codes, and an umbrella trial",
      ],
    },
    {
      id: "session-id",
      name: "session id",
      patterns: [
        new RegExp(
          "\\bsessions?(?:[ _-]?ids?)?\\s*[:=#]?\\s*" +
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b",
          "gi",
        ),
        new RegExp(
          "\\bsession_[0-9A-Za-z]{16,}\\b|\\.claude/projects/|/tmp/claude-\\d+/|" +
            "\\bclaude\\.ai/code/session",
          "g",
        ),
      ],
      positives: [
        "Written in session 0f8c2a4e-1b3d-4c5e-9f7a-2b4c6d8e0f1a",
        "Session id: 0f8c2a4e-1b3d-4c5e-9f7a-2b4c6d8e0f1a, from session_01AbCdEfGhIjKlMnOpQr",
        "Saved under ~/.claude/projects/x and /tmp/claude-1000/y",
      ],
      negatives: [
        "A TLS session, an MLLP session that ran 5 times, a message id " +
          "0f8c2a4e-1b3d-4c5e-9f7a-2b4c6d8e0f1a, and .claude/settings.json",
      ],
    },
  ];

  for (const rule of rules) {
    const extra = resolved.extraSamples[rule.id];
    if (extra === undefined) continue;
    rule.positives = [...rule.positives, ...(extra.positives ?? [])];
    rule.negatives = [...rule.negatives, ...(extra.negatives ?? [])];
  }

  return rules;
}

// ---------------------------------------------------------------------------
// Configuration validation. Every failure here is a REFUSAL naming the axis.
// ---------------------------------------------------------------------------

/** Is this a plain object, as opposed to null, an array, or a primitive? */
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Every entry of an array is a non-empty string. */
function isStringList(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string" && v.trim() !== "");
}

/**
 * Resolve and check the exit-code mapping.
 *
 * @param {unknown} supplied The caller's `exitCodes`, if any.
 * @returns {{ codes?: { clean: number, hits: number, refuse: number }, problem?: string }} Either.
 */
function resolveExitCodes(supplied) {
  if (supplied === undefined) return { codes: { ...DEFAULT_EXIT_CODES } };
  if (!isPlainObject(supplied)) {
    return { problem: "axis `exitCodes` is not an object" };
  }
  const codes = { ...DEFAULT_EXIT_CODES, ...supplied };
  for (const key of ["clean", "hits", "refuse"]) {
    if (!Number.isInteger(codes[key])) {
      return { problem: `axis \`exitCodes.${key}\` is not an integer` };
    }
  }
  if (codes.clean !== 0) {
    return {
      problem: "axis `exitCodes.clean` must be 0: a clean run is the only run that exits 0",
    };
  }
  for (const key of ["hits", "refuse"]) {
    if (codes[key] === 0) {
      return {
        problem:
          `axis \`exitCodes.${key}\` is 0, which would report a finding as a clean run. ` +
          "A non-clean outcome exits non-zero; that is not configurable.",
      };
    }
  }
  return { codes };
}

/**
 * Check a caller's configuration and fill in the defaults.
 *
 * @param {unknown} config The caller's configuration.
 * @returns {{ resolved?: object, problems?: string[], codes: { clean: number, hits: number, refuse: number } }}
 *   The resolved configuration, or the problems that stopped it.
 */
export function resolveConfig(config) {
  const problems = [];
  if (!isPlainObject(config)) {
    return {
      problems: ["the configuration is not an object, so no axis could be read from it"],
      codes: { ...DEFAULT_EXIT_CODES },
    };
  }

  // FAIL CLOSED ON AN OPTION THIS GATE DOES NOT KNOW. An ignored option reads, from the caller's
  // side, exactly like an honoured one: they wrote `skipSelfTest: true`, the run went green, and
  // nothing said the setting did nothing. Refusing names it instead.
  for (const key of Object.keys(config)) {
    if (KNOWN_OPTIONS.has(key)) continue;
    const reason = REFUSED_OPTIONS.get(key);
    problems.push(
      reason === undefined
        ? `option \`${key}\` is not one this gate accepts. The accepted axes are: ` +
            `${[...KNOWN_OPTIONS].join(", ")}.`
        : `option \`${key}\` is refused: ${reason}.`,
    );
  }

  const exit = resolveExitCodes(config.exitCodes);
  if (exit.problem !== undefined) problems.push(exit.problem);
  const codes = exit.codes ?? { ...DEFAULT_EXIT_CODES };

  if (config.projectPrefixes === undefined) {
    problems.push("axis `projectPrefixes` is required and was not supplied");
  } else if (!isStringList(config.projectPrefixes)) {
    problems.push("axis `projectPrefixes` is not a list of non-empty strings");
  } else if (config.projectPrefixes.length === 0) {
    problems.push(
      "axis `projectPrefixes` is empty. An empty prefix set matches nothing, so the identifier " +
        "rule would report every surface clean. Refusing rather than substituting a default.",
    );
  } else {
    for (const prefix of config.projectPrefixes) {
      if (!PREFIX_SHAPE.test(prefix)) {
        problems.push(
          `axis \`projectPrefixes\` carries ${JSON.stringify(prefix)}, which is not an uppercase ` +
            "token. A prefix is joined into an alternation, so anything else is refused rather " +
            "than escaped into something that no longer means what was written.",
        );
      }
    }
  }

  if (config.standardsDesignations === undefined) {
    problems.push("axis `standardsDesignations` is required and was not supplied");
  } else if (!Array.isArray(config.standardsDesignations)) {
    problems.push("axis `standardsDesignations` is not a list");
  } else {
    for (const source of config.standardsDesignations) {
      if (typeof source !== "string" || source.trim() === "") {
        problems.push("axis `standardsDesignations` carries an entry that is not a pattern");
        continue;
      }
      try {
        new RegExp(source);
      } catch (cause) {
        problems.push(
          `axis \`standardsDesignations\` carries ${JSON.stringify(source)}, which does not ` +
            `compile: ${String(cause)}`,
        );
      }
    }
  }

  if (config.surfacePaths === undefined) {
    problems.push("axis `surfacePaths` is required and was not supplied");
  } else if (!isStringList(config.surfacePaths)) {
    problems.push("axis `surfacePaths` is not a list of non-empty strings");
  } else if (config.surfacePaths.length === 0) {
    problems.push(
      "axis `surfacePaths` is empty. A scan with no surface reads nothing and would report OK " +
        "over every page a consumer sees. Refusing rather than substituting a default.",
    );
  }

  if (config.accountedTarballFiles === undefined) {
    problems.push("axis `accountedTarballFiles` is required and was not supplied");
  } else if (!Array.isArray(config.accountedTarballFiles)) {
    problems.push("axis `accountedTarballFiles` is not a list");
  } else if (!config.accountedTarballFiles.every((f) => typeof f === "string")) {
    problems.push("axis `accountedTarballFiles` carries an entry that is not a string");
  }

  const source = config.sourceDocComments ?? { enabled: false };
  if (!isPlainObject(source)) {
    problems.push("axis `sourceDocComments` is not an object");
  } else if (source.enabled === true) {
    if (!isStringList(source.paths) || source.paths.length === 0) {
      problems.push(
        "axis `sourceDocComments.paths` is required when the pass is enabled, and must name at " +
          "least one tracked path. An enabled pass with no paths reads nothing.",
      );
    }
    if (source.extraRules !== undefined && !Array.isArray(source.extraRules)) {
      problems.push("axis `sourceDocComments.extraRules` is not a list");
    }
  }

  const literals = config.sourceStringLiterals ?? { enabled: false };
  if (!isPlainObject(literals)) {
    problems.push("axis `sourceStringLiterals` is not an object");
  } else if (literals.enabled === true) {
    if (!isStringList(literals.paths) || literals.paths.length === 0) {
      problems.push(
        "axis `sourceStringLiterals.paths` is required when the pass is enabled, and must name at " +
          "least one tracked path. An enabled pass with no paths reads nothing.",
      );
    }
    if (literals.extraRules !== undefined && !Array.isArray(literals.extraRules)) {
      problems.push("axis `sourceStringLiterals.extraRules` is not a list");
    }
  }

  if (config.extraRules !== undefined && !Array.isArray(config.extraRules)) {
    problems.push("axis `extraRules` is not a list");
  }
  if (config.extraSamples !== undefined && !isPlainObject(config.extraSamples)) {
    problems.push("axis `extraSamples` is not an object");
  }
  if (config.repoRoot !== undefined && typeof config.repoRoot !== "string") {
    problems.push("axis `repoRoot` is not a string");
  }
  if (config.write !== undefined && !isPlainObject(config.write)) {
    problems.push("axis `write` is not an object");
  }

  if (problems.length > 0) return { problems, codes };

  return {
    codes,
    resolved: {
      projectPrefixes: [...config.projectPrefixes],
      standardsDesignations: [...config.standardsDesignations],
      surfacePaths: [...config.surfacePaths],
      accountedTarballFiles: [...config.accountedTarballFiles],
      sourceDocComments: {
        enabled: source.enabled === true,
        paths: source.enabled === true ? [...source.paths] : [],
        extraRules: source.extraRules === undefined ? [] : [...source.extraRules],
      },
      sourceStringLiterals: {
        enabled: literals.enabled === true,
        paths: literals.enabled === true ? [...literals.paths] : [],
        extraRules: literals.extraRules === undefined ? [] : [...literals.extraRules],
      },
      exitCodes: codes,
      extraRules: config.extraRules === undefined ? [] : [...config.extraRules],
      extraSamples: config.extraSamples === undefined ? {} : config.extraSamples,
      repoRoot: config.repoRoot ?? process.cwd(),
      write: config.write ?? {},
    },
  };
}

// ---------------------------------------------------------------------------
// Rules supplied by the caller
// ---------------------------------------------------------------------------

/**
 * Compile one caller-supplied rule, which joins the canonical set on the same terms.
 *
 * A caller's rule must carry its own samples: an added rule with no negative sample is the WORD-N
 * trap with nothing holding it, and an added rule with no positive sample is one that can stop
 * matching without anything noticing.
 *
 * @param {unknown} rule The caller's rule.
 * @param {number} index Its position, for a diagnostic that can be acted on.
 * @returns {{ rule?: object, problems: string[] }} The compiled rule or what stopped it.
 */
function compileExtraRule(rule, index) {
  const problems = [];
  const where = `extra rule ${index}`;
  if (!isPlainObject(rule)) return { problems: [`${where} is not an object`] };
  if (typeof rule.name !== "string" || rule.name.trim() === "") {
    problems.push(`${where} declares no \`name\``);
  }
  if (typeof rule.id !== "string" || rule.id.trim() === "") {
    problems.push(`${where} declares no \`id\``);
  }
  const patterns = [];
  const sources = Array.isArray(rule.patterns) ? rule.patterns : [rule.pattern];
  for (const entry of sources) {
    if (typeof entry === "string") {
      try {
        patterns.push(new RegExp(entry, "g"));
      } catch (cause) {
        problems.push(`${where} carries a pattern that does not compile: ${String(cause)}`);
      }
      continue;
    }
    // `{ source, flags }`: the form a JSON configuration can carry, so a rule read from
    // `scripts/internal-refs.json` can be case-insensitive (`"flags": "i"`). `g` is always added.
    if (isPlainObject(entry) && typeof entry.source === "string") {
      const flags = typeof entry.flags === "string" ? entry.flags : "";
      try {
        patterns.push(new RegExp(entry.source, flags.includes("g") ? flags : `${flags}g`));
      } catch (cause) {
        problems.push(`${where} carries a pattern that does not compile: ${String(cause)}`);
      }
      continue;
    }
    if (entry instanceof RegExp) {
      patterns.push(
        new RegExp(entry.source, entry.flags.includes("g") ? entry.flags : `${entry.flags}g`),
      );
      continue;
    }
    problems.push(
      `${where} carries a pattern that is neither a string, a RegExp nor a { source, flags } object`,
    );
  }
  if (patterns.length === 0) problems.push(`${where} declares no pattern`);
  if (!isStringList(rule.positives) || rule.positives.length === 0) {
    problems.push(`${where} carries no positive sample, so nothing proves it still matches`);
  }
  if (!isStringList(rule.negatives) || rule.negatives.length === 0) {
    problems.push(
      `${where} carries no negative sample, so nothing stops it being widened into the WORD-N shape`,
    );
  }
  if (problems.length > 0) return { problems };
  return {
    problems: [],
    rule: {
      id: rule.id,
      name: rule.name,
      patterns,
      positives: [...rule.positives],
      negatives: [...rule.negatives],
    },
  };
}

/**
 * Every rule a run will execute over the public surface, canonical first.
 *
 * @param {object} resolved The resolved configuration.
 * @returns {{ rules: object[], problems: string[] }} The compiled rule set.
 */
function buildRules(resolved) {
  const problems = [];
  const rules = compileCanonicalRules(resolved);
  const canonicalIds = new Set(rules.map((rule) => rule.id));
  resolved.extraRules.forEach((rule, index) => {
    const compiled = compileExtraRule(rule, index);
    problems.push(...compiled.problems);
    if (compiled.rule === undefined) return;
    if (canonicalIds.has(compiled.rule.id)) {
      problems.push(
        `extra rule ${index} reuses the canonical id \`${compiled.rule.id}\`. A caller may add ` +
          "detection and may not replace a canonical rule; give it an id of its own.",
      );
      return;
    }
    rules.push(compiled.rule);
  });
  return { rules, problems };
}

// ---------------------------------------------------------------------------
// The self-test floor
// ---------------------------------------------------------------------------

/**
 * The first match of one pattern in this text that the rule does not excuse, or `null`.
 *
 * After an excused match the search starts again one character on, not after the match, so a hit
 * that starts inside an excused one is still found: in `phases phase 2` the excused `phases phase`
 * would otherwise hide `phase 2`. A rule with no excuse reads exactly as `exec` does.
 *
 * @param {{ excuse?: (found: RegExpExecArray) => boolean }} rule The rule the pattern belongs to.
 * @param {RegExp} pattern One of its patterns, global.
 * @param {string} text The text.
 * @param {number} from Where to start.
 * @returns {RegExpExecArray | null} The match.
 */
function nextUnexcused(rule, pattern, text, from) {
  pattern.lastIndex = from;
  for (;;) {
    const found = pattern.exec(text);
    if (found === null || rule.excuse === undefined || !rule.excuse(found)) return found;
    pattern.lastIndex = found.index + 1;
  }
}

/** Does any of a rule's patterns match this text, once its excuse is applied? */
function matches(rule, text) {
  return rule.patterns.some((pattern) => nextUnexcused(rule, pattern, text, 0) !== null);
}

/** The first thing one of a rule's patterns matched in this text and the rule kept, or `null`. */
function firstMatch(rule, text) {
  for (const pattern of rule.patterns) {
    const found = nextUnexcused(rule, pattern, text, 0);
    if (found !== null) return found[0];
  }
  return null;
}

/**
 * Every hit one compiled rule reports in a text, pattern by pattern, with the rule's excuse applied.
 *
 * Exported so a caller or a test reads a rule the way the gate does: a rule's `patterns` alone
 * can name a candidate that its `excuse` lets through.
 *
 * @param {{ patterns: RegExp[], excuse?: (found: RegExpExecArray) => boolean }} rule The rule.
 * @param {string} text The text.
 * @returns {string[]} The matched text of each hit, in pattern order and then text order.
 */
export function ruleHits(rule, text) {
  const hits = [];
  for (const pattern of rule.patterns) {
    let found = nextUnexcused(rule, pattern, text, 0);
    while (found !== null) {
      hits.push(found[0]);
      const end = found.index + found[0].length;
      found = nextUnexcused(rule, pattern, text, end > found.index ? end : end + 1);
    }
  }
  return hits;
}

/**
 * Prove, in process and before anything is reported, that every rule can still see.
 *
 * TWO HALVES, and the second is the one that is unusual. Positive samples prove each rule still
 * matches what it bans, which is the refusal to report a clean tree from a scanner that cannot see.
 * Negative samples prove each rule still lets through the reference material it was most likely to
 * destroy: if someone widens the identifier rule into a `WORD-N` shape, this reds here instead of
 * silently deleting `MSH-2` from a parser's documentation on the next sweep.
 *
 * @param {object[]} rules The compiled rules.
 * @returns {string[]} One line per failure. Empty means the floor holds.
 */
export function runSelfTests(rules) {
  const failures = [];
  for (const rule of rules) {
    for (const positive of rule.positives) {
      if (!matches(rule, positive)) {
        failures.push(
          `rule '${rule.name}' no longer matches its own positive sample: ` +
            `${JSON.stringify(positive)}`,
        );
      }
    }
    for (const negative of rule.negatives) {
      const hit = firstMatch(rule, negative);
      if (hit !== null) {
        failures.push(
          `rule '${rule.name}' now matches legitimate reference material (matched: ` +
            `${JSON.stringify(hit)}). This is the WORD-N trap: it destroys the segment-field ` +
            "references a parser's documentation exists to provide.",
        );
      }
    }
  }
  return failures;
}

// ---------------------------------------------------------------------------
// Git, and the surface it names
// ---------------------------------------------------------------------------

/** Run git and return stdout, or `null` when it failed. */
function gitOrNull(root, args, encoding = "utf8") {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding,
      stdio: ["ignore", "pipe", "pipe"],
      // Node's own limit is 1 MiB, which the listing of a whole index can pass.
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/** The exclude pathspecs among a caller's paths: `:(exclude)...`, `:!...` and `:^...`. */
function excludePathspecs(paths) {
  return paths.filter((path) => /^:(?:\([^)]*\bexclude\b[^)]*\)|!|\^)/.test(path));
}

/** Git's modes for an entry that has bytes at its path. A gitlink and anything else do not. */
const GITLINK_MODE = "160000";
const READABLE_MODES = new Set(["100644", "100755", "120000"]);

/**
 * What the scan may do with one tracked entry, decided from the mode git recorded for it.
 *
 * Three answers and no fourth. `skip` is a gitlink, which names a commit rather than bytes and is
 * the ONLY entry the scan is allowed to pass over. `read` is a regular blob or a symbolic link,
 * whose content is then decided by opening it rather than by predicting it. `refuse` is everything
 * else, including a mode this version has never seen: an entry the scan cannot account for is a
 * refusal naming it, never an entry quietly dropped from the enumeration.
 *
 * Exported because it is the one branch of the read path that the real enumerator cannot produce.
 * Git emits four modes, so a case driving the scan can never reach the third answer, and a branch
 * no case can reach is a branch no evidence covers. Grading it directly is the honest alternative
 * to a defensive line nobody can fail.
 *
 * @param {string} mode - The six-character mode from `git ls-files -s`.
 * @returns {"skip" | "read" | "refuse"} What to do with the entry.
 */
export function classifyTrackedMode(mode) {
  if (mode === GITLINK_MODE) return "skip";
  if (READABLE_MODES.has(mode)) return "read";
  return "refuse";
}

/**
 * The tracked entries under one or more pathspecs, each with the MODE git recorded for it.
 *
 * THE KIND OF AN ENTRY COMES FROM THE INDEX, NOT FROM A STAT ON THE WORKING TREE, and that is a
 * correctness decision rather than a performance one. Asking the filesystem what an enumerated path
 * is and then reading that path is two questions about a tree that can change between them, and the
 * branch taken on the first answer is one the second has no way to check. The concrete loss is
 * silent: a tracked file replaced by a directory after enumeration looks exactly like a gitlink to a
 * stat, gitlinks are skipped, the skip is accounted for, and the run reports a clean tree having
 * never opened the file. Git's index already says which entries are gitlinks, which are symbolic
 * links and which are regular blobs, and it says so AS PART OF the enumeration.
 *
 * NUL-separated, so a name git would quote cannot be lost.
 *
 * @param {string} root - Repository top level.
 * @param {string[]} paths - Pathspecs. None lists the whole index.
 * @returns {{ mode: string, path: string }[] | null} The entries, or `null` when git failed.
 */
function trackedEntriesUnder(root, paths) {
  const out = gitOrNull(root, ["ls-files", "-s", "-z", "--", ...paths], "utf8");
  if (out === null) return null;
  const entries = [];
  for (const record of out.split("\0")) {
    if (record === "") continue;
    const tab = record.indexOf("\t");
    // A record git wrote in a shape this cannot parse is a refusal, never an entry dropped from the
    // list: a dropped entry is a target the scan never reads and never mentions.
    if (tab === -1 || record.length < 7) return null;
    entries.push({ mode: record.slice(0, 6), path: record.slice(tab + 1) });
  }
  return entries;
}

/**
 * The path patterns whose meaning to git is settled without asking it: ASCII letters, digits, a few
 * marks and `*`, in non-empty segments with no `.` or `..` among them. Anything else (`?`, `[`, a
 * backslash, a trailing slash, another kind of magic) is git's to read.
 */
const SIMPLE_PATTERN = /^(?!(?:.*\/)?\.{1,2}(?:\/|$))[\w@+,=. *-]+(?:\/[\w@+,=. *-]+)*$/;

/** The one `:(glob)` shape this reads: {@link DEFAULT_SOURCE_PATHSPECS}. */
const SIMPLE_GLOB = /^:\(glob\)(\w+)\/\*\*\/\*\.(\w+)$/;

/** An exclude pathspec. After `:!` and `:^` git reads some marks as more magic, so only a letter,
 * a digit or a dot may follow. */
const SIMPLE_EXCLUDE = /^(?::\(exclude\)|:[!^](?=[A-Za-z0-9.]))/;

/**
 * One pathspec as a test of a tracked path, or `null` when it is not simple enough to read here.
 *
 * A pattern matches the path it spells, everything under it, and, `*` standing for any run of
 * characters with slashes among them, every path it fits whole. In the `:(glob)` form a lone `*`
 * stops at a slash.
 *
 * @param {string} spec
 * @returns {{ exclude: boolean, pattern: string, test: (path: string) => boolean } | null}
 */
function readPathspec(spec) {
  const glob = SIMPLE_GLOB.exec(spec);
  if (glob !== null) {
    const fits = new RegExp(`^${glob[1]}/(?:.*/)?[^/]*\\.${glob[2]}$`, "s");
    return {
      exclude: false,
      pattern: spec.slice(":(glob)".length),
      test: (path) => fits.test(path),
    };
  }
  const pattern = spec.replace(SIMPLE_EXCLUDE, "");
  if (!SIMPLE_PATTERN.test(pattern)) return null;
  const escaped = pattern.replace(/[\\^$.|?+()[\]{}]/g, "\\$&").replace(/\*+/g, ".*");
  const fits = new RegExp(`^${escaped}$`, "s");
  return {
    exclude: pattern !== spec,
    pattern,
    test: (path) => path === pattern || path.startsWith(`${pattern}/`) || fits.test(path),
  };
}

/**
 * `trackedEntriesUnder` for one run, answered from a single listing of the index.
 *
 * ONE GIT PROCESS RATHER THAN ONE PER QUESTION. A run asks what is tracked under each surface path
 * and under each source pass's paths, about ten questions, and starting a process is most of what
 * the gate costs on Windows. The whole index is listed once and the pathspecs are read here.
 *
 * GIT STAYS THE AUTHORITY ON WHAT A PATHSPEC MEANS. A question is answered here only when every
 * pathspec in it is one {@link readPathspec} reads exactly as git does. Any other, one that points
 * inside a submodule (which git refuses), and every question after a failed listing goes to git.
 *
 * @param {string} root - Repository top level.
 * @returns {(paths: string[]) => { mode: string, path: string }[] | null}
 */
function trackedIndex(root) {
  const all = trackedEntriesUnder(root, []);
  if (all === null) return (paths) => trackedEntriesUnder(root, paths);
  const submodules = all.filter((entry) => entry.mode === GITLINK_MODE).map(({ path }) => path);
  return (paths) => {
    const specs = paths.map(readPathspec);
    if (
      specs.some(
        (spec) => spec === null || submodules.some((path) => spec.pattern.startsWith(`${path}/`)),
      )
    ) {
      return trackedEntriesUnder(root, paths);
    }
    const included = specs.filter((spec) => !spec.exclude);
    const excluded = specs.filter((spec) => spec.exclude);
    return all.filter(
      ({ path }) =>
        // Exclude pathspecs alone are taken from everything, as git takes them.
        (included.length === 0 || included.some((spec) => spec.test(path))) &&
        !excluded.some((spec) => spec.test(path)),
    );
  };
}

/**
 * Read one target with ONE open, deriving every verdict from that open and its own descriptor.
 *
 * NO CHECK-THEN-READ, ANYWHERE ON THIS PATH. A guard that stats a path and then reads the same path
 * decides on state that the read is not holding: between the two, the target can be removed,
 * replaced by a directory, or swapped for a link somewhere else, and the guard has already chosen
 * the branch. So the file is opened first and every question is asked of the DESCRIPTOR, which
 * names one file for as long as it is held: `fstat` on the fd cannot describe a different object
 * from the one the subsequent read drains. What the path was at some earlier instant never enters
 * into it.
 *
 * A failure is therefore classified from the error the operation actually raised rather than from a
 * prediction made before it, which is also the only classification the contract can be held to: an
 * enumerated target that could not be read is a refusal naming that target, whatever became of it.
 *
 * @param {string} absolute - The target's absolute path.
 * @returns {{ bytes?: Buffer, error?: string }} The bytes, or why there are none.
 */
function readTarget(absolute) {
  let fd;
  try {
    // O_NONBLOCK, so that opening cannot BLOCK on something that is not a regular file. A tracked
    // symbolic link may point at a named pipe, and a plain read-only open of one waits for a writer
    // that may never come: a gate that hangs is a gate whose verdict never arrives, which is worse
    // than either answer. With this flag the open returns, `fstat` sees what it really is, and the
    // refusal below names it. The flag has no effect on a regular file.
    fd = openSync(absolute, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0));
  } catch (cause) {
    const code = cause?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return { error: `disappeared between enumeration and reading (${String(cause)})` };
    }
    return { error: `could not be opened (${String(cause)})` };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      return {
        error: stat.isDirectory()
          ? "is a tracked entry that is not a regular file: it resolves to a directory, which has " +
            "no bytes to scan"
          : "is a tracked entry that is not a regular file",
      };
    }
    return { bytes: readFileSync(fd) };
  } catch (cause) {
    return { error: `could not be read (${String(cause)})` };
  } finally {
    // `readFileSync` does not close a descriptor it was handed, so this owns the whole lifetime.
    closeSync(fd);
  }
}

// ---------------------------------------------------------------------------
// Text passes
// ---------------------------------------------------------------------------

/**
 * Join a document the way markdown renders it: a paragraph becomes one line, blank lines stay.
 *
 * WHY THIS PASS EXISTS, and it is the route that made hand-written copies of this gate print OK
 * over a live violation. Every rule except the bare identifier is MULTI-TOKEN, a line matcher
 * matches within a line, and these repositories hard-wrap their markdown, so a violation that
 * happens to straddle a wrap is invisible to the line scan.
 *
 * WHITESPACE IS SQUEEZED, and that is the difference between this pass working and this pass
 * looking as though it works: an indented continuation otherwise produces `phase   may`, and every
 * rule here is written with single spaces. Squeezing is also what markdown itself does.
 *
 * @param {string} text The document.
 * @returns {string[]} One entry per paragraph, in document order.
 */
export function reflowParagraphs(text) {
  const paragraphs = [];
  let current = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === "") {
      if (current.length > 0) paragraphs.push(current.join(" "));
      current = [];
      continue;
    }
    current.push(raw.replace(/\s+/g, " ").trim());
  }
  if (current.length > 0) paragraphs.push(current.join(" "));
  return paragraphs;
}

/**
 * Extract the `/** *​/` doc comments from one source file, with each line's location beside it.
 *
 * THE TERMINATOR IS TESTED BEFORE THE LEADER IS STRIPPED, and that ordering is the whole
 * correctness of this extractor. Stripping first turns a closing `*​/` into `/`, the block never
 * closes, and every line comment and line of CODE after it is scanned as doc text.
 *
 * Only `/** *​/` blocks are extracted: a doc comment is what a declaration build copies into the
 * shipped types. Every other comment is read by the comment pass ({@link extractComments}), which
 * runs on every scan, because a public repository's source is public too.
 *
 * @param {string} text The source file.
 * @param {string} file Its repo-relative path, for the location map.
 * @returns {{ lines: { text: string, where: string }[], paragraphs: { text: string, where: string }[] }}
 *   The doc text, line by line and paragraph by paragraph.
 */
export function extractDocComments(text, file) {
  const lines = [];
  const paragraphs = [];
  let inDoc = false;
  let blockStart = 0;
  let joined = [];

  const flushParagraph = () => {
    if (joined.length === 0) return;
    const merged = joined.join(" ").replace(/\s+/g, " ").trim();
    if (merged !== "") paragraphs.push({ text: merged, where: `${file}:${blockStart}` });
    joined = [];
  };

  const source = text.split(/\r?\n/);
  for (let i = 0; i < source.length; i += 1) {
    let line = source[i];
    if (!inDoc) {
      if (!/^\s*\/\*\*/.test(line)) continue;
      inDoc = true;
      blockStart = i + 1;
      joined = [];
      line = line.replace(/^\s*\/\*\*/, "");
    }
    let closed = false;
    if (line.includes("*/")) {
      closed = true;
      line = line.replace(/\*\/[\s\S]*$/, "");
    }
    // Exactly ONE leading asterisk, never a greedy run: a greedy leader would swallow the opening
    // `**` of markdown bold and alter the text that is scanned.
    line = line.replace(/^\s*\*\s?/, "").replace(/^\s+/, "");
    lines.push({ text: line, where: `${file}:${i + 1}` });
    if (line.trim() === "") flushParagraph();
    else joined.push(line);
    if (closed) {
      flushParagraph();
      inDoc = false;
    }
  }
  if (inDoc) flushParagraph();
  return { lines, paragraphs };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * THE SURFACE EVERY RUN READS, whatever the caller configures. A caller may not subtract from it.
 *
 * In a public repository every tracked file is public, and these are the files that carry prose
 * whether or not a consumer installs them: the changesets (copied into the changelog and the
 * release notes), the agent card and `AGENTS.md`, and the workflows. Each is read whole, as
 * `surfacePaths` entries are, when it is tracked. One that is not tracked is not an error: a
 * repository with no changesets has nothing there to scan.
 */
export const DEFAULT_SURFACE_PATHS = Object.freeze([
  ".changeset",
  "CLAUDE.md",
  "AGENTS.md",
  ".github/workflows",
]);

/** The folders whose JavaScript and TypeScript every run reads for comments and string literals. */
export const DEFAULT_SOURCE_ROOTS = Object.freeze(["src", "test", "tests"]);

/** The extensions of the source the default passes read. */
const SOURCE_EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];

/** {@link DEFAULT_SOURCE_ROOTS} and {@link SOURCE_EXTENSIONS} as git pathspecs. */
const DEFAULT_SOURCE_PATHSPECS = DEFAULT_SOURCE_ROOTS.flatMap((root) =>
  SOURCE_EXTENSIONS.map((extension) => `:(glob)${root}/**/*.${extension}`),
);

/** NUL bytes read as spaces in source text, counted so the clean line can say so. */
let sourceNulBytes = 0;

/**
 * A source file's text for the two source passes. A NUL byte is legitimate in source (a raw
 * separator inside a string literal, as deid's HMAC keys and dicom's charset table carry), and it
 * reads as a SPACE rather than refusing the file or vanishing: a space keeps the word boundary on
 * either side, so `x<NUL>DEID-77` is still an identifier where deleting the byte would glue it to
 * the `x`. The public-surface pass still refuses a NUL-bearing target.
 */
function sourceText(bytes) {
  let text = bytes.toString("utf8");
  if (text.includes("\0")) {
    sourceNulBytes += text.split("\0").length - 1;
    text = text.replaceAll("\0", " ");
  }
  return text;
}

/** A NUL byte is how every text matcher decides a file is not text. Refuse rather than skip it. */
function looksBinary(bytes) {
  return bytes.includes(0);
}

/** Keywords after which a `/` starts a regular expression rather than a division. */
const REGEX_AFTER_WORDS = new Set([
  "return",
  "typeof",
  "instanceof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
]);

/** Punctuation after which a `/` starts a regular expression rather than a division. */
const REGEX_AFTER_PUNCTUATION = new Set([..."(,=:[!&|?{};+-*%<>~^"]);

/** The escapes a string literal decodes, so a hit spelled with them is still seen. */
function decodeLiteral(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\" || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === "u" && raw[i + 2] === "{") {
      const end = raw.indexOf("}", i + 3);
      const body = end < 0 ? "" : raw.slice(i + 3, end);
      if (/^[0-9a-fA-F]{1,6}$/.test(body) && Number.parseInt(body, 16) <= 0x10ffff) {
        out += String.fromCodePoint(Number.parseInt(body, 16));
        i = end;
        continue;
      }
    }
    if (next === "u" && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 2, i + 6), 16));
      i += 5;
      continue;
    }
    if (next === "x" && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 2, i + 4))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 2, i + 4), 16));
      i += 3;
      continue;
    }
    // `\n`, `\t` and the rest of the single-character escapes read as a space: they separate
    // words in the message a consumer sees. An escaped quote or backslash is itself.
    out += /[nrtbfv0]/.test(next) ? " " : next === "\n" ? "" : next;
    i += 1;
  }
  return out;
}

/**
 * Extract the string literals of JavaScript or TypeScript source: double-quoted, single-quoted and
 * template literals, each decoded. A string literal reaches a consumer as error and warning text,
 * so it is public surface. A COMMENT IS NEVER READ HERE: a `//` line comment, a trailing one, and a
 * `/* *\/` block are skipped whole, because the comment pass reads them ({@link extractComments}),
 * and a hit there is labelled as a comment. A template literal's `${...}` reads as a
 * space and any literal inside it is extracted on its own; a regular-expression literal is
 * skipped, so a quote inside one is not mistaken for a string.
 *
 * IT IS A SCANNER, NOT A PARSER. A `/` after a value is division and after an operator, an opening
 * bracket or a keyword such as `return` starts a regular expression, which is the rule every
 * JavaScript tokenizer uses; a source that defeats it is not one this estate writes.
 *
 * @param {string} text The source.
 * @param {string} file Its repo-relative path, for the report.
 * @returns {{ literals: { text: string, where: string }[], lines: { text: string, where: string }[] }}
 *   One entry per non-empty literal, and one per source line holding two or more literals, joined
 *   with a space, so a phrase split across adjacent literals is still seen.
 */
export function extractStringLiterals(text, file) {
  const { literals, lines } = lexSource(text, file);
  return { literals, lines };
}

/**
 * Lex JavaScript or TypeScript source once, keeping its string literals and its comments apart.
 *
 * @param {string} text The source.
 * @param {string} file Its repo-relative path, for the report.
 * @returns {{ literals: { text: string, where: string }[], lines: { text: string, where: string }[],
 *   comments: { block: boolean, doc: boolean, text: string, line: number }[] }} The literals as
 *   {@link extractStringLiterals} returns them, and every comment with its delimiters removed and
 *   the line it starts on.
 */
function lexSource(text, file) {
  const literals = [];
  const comments = [];
  const byLine = new Map();
  let line = 1;
  let i = 0;

  const record = (raw, startLine) => {
    const value = decodeLiteral(raw).replace(/\s+/g, " ").trim();
    if (value === "") return;
    literals.push({ text: value, where: `${file}:${startLine}` });
    const onLine = byLine.get(startLine) ?? [];
    onLine.push(value);
    byLine.set(startLine, onLine);
  };

  /** Lex from `i` until the end, or until the `}` closing a template expression when `inBraces`. */
  const lex = (inBraces) => {
    let depth = 0;
    let prev = "";
    let prevWord = "";
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\n") {
        line += 1;
        i += 1;
        continue;
      }
      if (ch === "/" && text[i + 1] === "/") {
        const start = i + 2;
        while (i < text.length && text[i] !== "\n") i += 1;
        comments.push({ block: false, doc: false, text: text.slice(start, i), line });
        continue;
      }
      if (ch === "/" && text[i + 1] === "*") {
        const startLine = line;
        // `/**/` is an empty block, not the opening of a doc comment.
        const doc = text[i + 2] === "*" && text[i + 3] !== "/";
        i += 2;
        const start = i;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
          if (text[i] === "\n") line += 1;
          i += 1;
        }
        comments.push({ block: true, doc, text: text.slice(start, i), line: startLine });
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const start = line;
        let raw = "";
        i += 1;
        while (i < text.length && text[i] !== ch && text[i] !== "\n") {
          if (text[i] === "\\" && i + 1 < text.length) {
            if (text[i + 1] === "\n") line += 1;
            raw += text[i] + text[i + 1];
            i += 2;
            continue;
          }
          raw += text[i];
          i += 1;
        }
        i += 1;
        record(raw, start);
        prev = "v";
        prevWord = "";
        continue;
      }
      if (ch === "`") {
        const start = line;
        let raw = "";
        i += 1;
        while (i < text.length && text[i] !== "`") {
          if (text[i] === "\\" && i + 1 < text.length) {
            if (text[i + 1] === "\n") line += 1;
            raw += text[i] + text[i + 1];
            i += 2;
            continue;
          }
          if (text[i] === "$" && text[i + 1] === "{") {
            i += 2;
            lex(true);
            raw += " ";
            continue;
          }
          if (text[i] === "\n") line += 1;
          raw += text[i];
          i += 1;
        }
        i += 1;
        record(raw, start);
        prev = "v";
        prevWord = "";
        continue;
      }
      if (
        ch === "/" &&
        (prev === "" || REGEX_AFTER_PUNCTUATION.has(prev) || REGEX_AFTER_WORDS.has(prevWord))
      ) {
        // A regular-expression literal: up to the unescaped `/` outside a character class.
        let inClass = false;
        i += 1;
        while (i < text.length && text[i] !== "\n") {
          if (text[i] === "\\") {
            i += 2;
            continue;
          }
          if (text[i] === "[") inClass = true;
          else if (text[i] === "]") inClass = false;
          else if (text[i] === "/" && !inClass) break;
          i += 1;
        }
        i += 1;
        while (i < text.length && /[A-Za-z]/.test(text[i])) i += 1;
        prev = "v";
        prevWord = "";
        continue;
      }
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let word = "";
        while (i < text.length && /[\w$]/.test(text[i])) {
          word += text[i];
          i += 1;
        }
        prev = "v";
        prevWord = word;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        while (i < text.length && /[\w.]/.test(text[i])) i += 1;
        prev = "v";
        prevWord = "";
        continue;
      }
      if (inBraces) {
        if (ch === "{") depth += 1;
        if (ch === "}") {
          if (depth === 0) {
            i += 1;
            return;
          }
          depth -= 1;
        }
      }
      prev = ch === ")" || ch === "]" || ch === "}" ? "v" : ch;
      prevWord = "";
      i += 1;
    }
  };

  lex(false);
  const lines = [];
  for (const [startLine, values] of byLine) {
    if (values.length > 1) lines.push({ text: values.join(" "), where: `${file}:${startLine}` });
  }
  return { literals, lines, comments };
}

/**
 * Extract every comment of JavaScript or TypeScript source, `//` and `/* *\/` alike, with each
 * line's location beside it.
 *
 * A comment is public surface in a public repository: anyone can read the source, and a test's
 * comments are as public as the code's. Consecutive `//` lines are one paragraph, as a wrapped
 * sentence in them is one sentence, and a blank comment line ends it. In a block, exactly one
 * leading asterisk is taken off each line, as {@link extractDocComments} does.
 *
 * @param {string} text The source.
 * @param {string} file Its repo-relative path, for the report.
 * @param {{ skipDocComments?: boolean }} [options] `skipDocComments` leaves out `/** *\/` blocks,
 *   for a file the doc-comment pass has already read.
 * @returns {{ lines: { text: string, where: string }[], paragraphs: { text: string, where: string }[] }}
 *   The comment text, line by line and paragraph by paragraph.
 */
export function extractComments(text, file, options = {}) {
  const lines = [];
  const paragraphs = [];
  let joined = [];
  let joinedStart = 0;
  let lastLine = -1;

  const flush = () => {
    const merged = joined.join(" ").replace(/\s+/g, " ").trim();
    if (merged !== "") paragraphs.push({ text: merged, where: `${file}:${joinedStart}` });
    joined = [];
  };
  const add = (body, at) => {
    lines.push({ text: body, where: `${file}:${at}` });
    if (body.trim() === "") {
      flush();
      return;
    }
    if (joined.length === 0) joinedStart = at;
    joined.push(body);
  };

  for (const comment of lexSource(text, file).comments) {
    if (comment.doc && options.skipDocComments === true) continue;
    if (!comment.block) {
      if (comment.line !== lastLine + 1) flush();
      add(comment.text.replace(/^\/+/, "").trim(), comment.line);
      lastLine = comment.line;
      continue;
    }
    flush();
    const body = comment.doc ? comment.text.slice(1) : comment.text;
    body.split("\n").forEach((raw, k) => {
      add(raw.replace(/^\s*\*(?!\*)\s?/, "").trim(), comment.line + k);
    });
    flush();
    lastLine = -1;
  }
  flush();
  return { lines, paragraphs };
}

/**
 * Run the internal-reference gate and return an exit code drawn from `config.exitCodes`.
 *
 * Nothing here calls `process.exit`, so a test can drive the gate in process and a caller decides
 * what to do with the answer.
 *
 * @param {object} config The caller's configuration. See {@link CONFIG_AXES}.
 * @returns {number} `exitCodes.clean`, `exitCodes.hits` or `exitCodes.refuse`.
 */
export function runInternalRefsScan(config) {
  sourceNulBytes = 0;
  const writeOut = config?.write?.out ?? ((s) => process.stdout.write(s));
  const writeErr = config?.write?.err ?? ((s) => process.stderr.write(s));

  const { resolved, problems, codes } = resolveConfig(config);
  if (resolved === undefined) {
    writeErr(
      `ERROR: internal-refs - the configuration was refused, so no scan ran:\n` +
        problems.map((p) => `       ${p}\n`).join("") +
        "       Refusing to report on a surface this configuration does not describe.\n",
    );
    // A configuration that could not be read cannot be trusted to have declared a sane refusal
    // code either, so this one path uses the hard-coded non-zero rather than a caller's number.
    return codes.refuse === 0 ? HARD_REFUSE : codes.refuse;
  }

  const refuse = (message) => {
    writeErr(`ERROR: internal-refs - ${message}\n`);
    return resolved.exitCodes.refuse;
  };

  // The scan always anchors at the git top level. `git ls-files` is relative to the working
  // directory, so from a subdirectory the scan would cover a subtree and still print OK.
  const topLevel = gitOrNull(resolved.repoRoot, ["rev-parse", "--show-toplevel"]);
  if (topLevel === null) {
    return refuse(
      `${resolved.repoRoot} is not inside a git repository, so the tracked surface cannot be ` +
        "enumerated. Refusing to report on a surface that cannot be derived.",
    );
  }
  const root = topLevel.trim();

  const built = buildRules(resolved);
  if (built.problems.length > 0) {
    return refuse(
      "the rule set was refused:\n" +
        built.problems
          .map((p) => `       ${p}\n`)
          .join("")
          .trimEnd(),
    );
  }
  const rules = built.rules;

  const selfTestFailures = runSelfTests(rules);
  if (selfTestFailures.length > 0) {
    return refuse(
      "SELF-TEST FAILED:\n" +
        selfTestFailures.map((f) => `       ${f}\n`).join("") +
        "       The scanner is not behaving as specified, so no result from it can be believed.",
    );
  }

  const trackedUnder = trackedIndex(root);

  // Every named surface path must still be tracked. Without this, renaming or removing a page
  // makes the gate scan less and still print OK.
  for (const path of resolved.surfacePaths) {
    const tracked = trackedUnder([path]);
    if (tracked === null) {
      return refuse(`git could not enumerate the surface path '${path}'.`);
    }
    if (tracked.length === 0) {
      return refuse(
        `the public surface path '${path}' is not tracked. Either it was renamed or removed ` +
          "(update `surfacePaths`, deliberately), or the scan is about to cover less than it " +
          "claims. Refusing to report green from a shrunken surface.",
      );
    }
  }

  // DRIFT TRIPWIRE ON THE NPM TARBALL. `files` decides what a consumer actually receives, so
  // anything added there is new public surface this gate would not know about. EVERY entry is
  // checked, not just the prose-looking ones: a filter that discarded the build directory first
  // would structurally miss the tarball's largest prose payload.
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch (cause) {
    return refuse(
      `package.json could not be read at ${root}: ${String(cause)}. The npm metadata is part of ` +
        "the public surface, so this is a refusal rather than a pass over the rest.",
    );
  }
  const accounted = new Set([...resolved.surfacePaths, ...resolved.accountedTarballFiles]);
  const unaccounted = (Array.isArray(manifest.files) ? manifest.files : []).filter(
    (entry) => !accounted.has(entry),
  );
  if (unaccounted.length > 0) {
    return refuse(
      `package.json 'files' ships something this configuration does not cover: ` +
        `${unaccounted.join(" ")}\n` +
        "       That is public surface a consumer receives in the tarball. Add it to " +
        "`surfacePaths`, or record it in `accountedTarballFiles` as a deliberate exclusion.",
    );
  }

  const enumerated = trackedUnder(resolved.surfacePaths);
  if (enumerated === null) return refuse("git could not enumerate the public surface.");
  if (enumerated.length === 0) {
    return refuse(
      "no tracked public-surface files to scan. Refusing to report green from a scan that read " +
        "nothing.",
    );
  }

  // The default surface joins what the caller named. A path both name is read once, and a path
  // the caller's own `surfacePaths` leaves out with an exclude pathspec is left out here too.
  const defaultEntries = trackedUnder([
    ...DEFAULT_SURFACE_PATHS,
    ...excludePathspecs(resolved.surfacePaths),
  ]);
  /* v8 ignore next -- every caller pathspec was listed above; only a git failing mid-run lands here */
  if (defaultEntries === null) return refuse("git could not enumerate the default surface.");
  const named = new Set(enumerated.map((entry) => entry.path));
  let defaultTargets = 0;
  for (const entry of defaultEntries) {
    if (named.has(entry.path)) continue;
    named.add(entry.path);
    enumerated.push(entry);
    defaultTargets += 1;
  }

  // ENUMERATE, THEN READ, THEN PROVE THE TWO AGREE. A target that was listed and never read is
  // the silent-green shape this gate exists to close: a file that vanished between the two steps,
  // an unreadable one, and one a matcher classifies as binary all land here rather than in the
  // hit list, and each of them is a refusal naming the target.
  //
  // THE ONLY ENTRY THIS LOOP MAY PASS OVER IS A GITLINK, AND THAT IS DECIDED FROM THE INDEX. Git
  // records a submodule as mode 160000, which names a commit rather than bytes at that path. Every
  // other tracked mode is opened, and whether it can be read is answered by the open rather than
  // predicted before it. Deciding the skip from the working tree instead is how a file replaced by
  // a directory after enumeration gets counted as a submodule and never read.
  const documents = [];
  const unread = [];
  let gitlinks = 0;
  for (const entry of enumerated) {
    const rel = entry.path;
    const verdict = classifyTrackedMode(entry.mode);
    if (verdict === "skip") {
      gitlinks += 1;
      continue;
    }
    if (verdict === "refuse") {
      unread.push({
        path: rel,
        why: `is tracked with mode ${entry.mode}, which names nothing this scan can read`,
      });
      continue;
    }
    const read = readTarget(join(root, rel));
    if (read.error !== undefined) {
      unread.push({ path: rel, why: read.error });
      continue;
    }
    if (looksBinary(read.bytes)) {
      unread.push({
        path: rel,
        why:
          "holds a NUL byte, so a text matcher classifies it as binary and any match in it would " +
          "carry no line number. Treat it as a real violation and repair the encoding",
      });
      continue;
    }
    documents.push({ path: rel, text: read.bytes.toString("utf8") });
  }

  if (unread.length > 0) {
    return refuse(
      "the scan enumerated targets it could not read, so it did not read all of its input:\n" +
        unread.map((u) => `       ${u.path} ${u.why}\n`).join("") +
        "       Refusing to report green from an incomplete scan.",
    );
  }
  if (documents.length + gitlinks !== enumerated.length) {
    return refuse(
      `the scan enumerated ${enumerated.length} target(s) and accounted for ` +
        `${documents.length + gitlinks}. Refusing to report green from an incomplete scan.`,
    );
  }
  if (documents.length === 0) {
    return refuse(
      "no public-surface files survived list building. Refusing to report green from a scan that " +
        "read nothing.",
    );
  }

  // The npm metadata is public surface that is not a file of its own. It is ALWAYS scanned and no
  // axis removes it, which is what makes the universal above checkable: there is at least one
  // target every configuration reads.
  documents.push({
    path: "package.json (npm metadata)",
    text:
      `description: ${manifest.description ?? ""}\n` +
      `keywords: ${(manifest.keywords ?? []).join(", ")}\n`,
  });

  const hits = [];
  for (const document of documents) {
    scanDocument(document, rules, hits);
  }

  // The source doc-comment pass, when the caller has enabled it.
  let sourceFiles = 0;
  const docCommentFiles = new Set();
  if (resolved.sourceDocComments.enabled) {
    const sourceRules = [...rules];
    let index = 0;
    for (const rule of resolved.sourceDocComments.extraRules) {
      const compiled = compileExtraRule(rule, index);
      index += 1;
      if (compiled.rule === undefined) {
        return refuse(
          "a source doc-comment rule was refused:\n" +
            compiled.problems
              .map((p) => `       ${p}\n`)
              .join("")
              .trimEnd(),
        );
      }
      sourceRules.push(compiled.rule);
    }
    const sourceSelfTest = runSelfTests(sourceRules);
    if (sourceSelfTest.length > 0) {
      return refuse(
        "SELF-TEST FAILED for the source doc-comment pass:\n" +
          sourceSelfTest
            .map((f) => `       ${f}\n`)
            .join("")
            .trimEnd(),
      );
    }

    const sourceTracked = trackedUnder(resolved.sourceDocComments.paths);
    if (sourceTracked === null || sourceTracked.length === 0) {
      return refuse(
        `no tracked source files under ${resolved.sourceDocComments.paths.join(", ")} to scan for ` +
          "doc comments. Either the source moved (update `sourceDocComments.paths`, " +
          "deliberately) or the scan is about to cover less than it claims.",
      );
    }
    const docLines = [];
    const docParagraphs = [];
    // Same discipline as the public surface: the kind comes from the index, the bytes come from one
    // open, and nothing here predicts a read before performing it.
    for (const entry of sourceTracked) {
      const rel = entry.path;
      const verdict = classifyTrackedMode(entry.mode);
      if (verdict === "skip") continue;
      if (verdict === "refuse") {
        return refuse(
          `tracked source entry ${rel} has mode ${entry.mode}, which names nothing this scan can ` +
            "read. Refusing to report green from a scan that skipped one of its inputs.",
        );
      }
      const read = readTarget(join(root, rel));
      if (read.error !== undefined) {
        return refuse(
          `tracked source file ${rel} ${read.error}. Refusing to report green from a scan that ` +
            "could not open its input.",
        );
      }
      sourceFiles += 1;
      docCommentFiles.add(rel);
      const extracted = extractDocComments(sourceText(read.bytes), rel);
      docLines.push(...extracted.lines);
      docParagraphs.push(...extracted.paragraphs);
    }
    if (docLines.length === 0) {
      return refuse(
        `extracted no doc-comment text from ${sourceFiles} tracked source file(s). An empty ` +
          "extraction means the extractor is broken, not that the source is clean.",
      );
    }
    scanDocComments(docLines, docParagraphs, sourceRules, hits);
  }

  // The source string-literal pass, when the caller has enabled it.
  let literalFiles = 0;
  const literalFilesRead = new Set();
  if (resolved.sourceStringLiterals.enabled) {
    const literalRules = [...rules];
    let index = 0;
    for (const rule of resolved.sourceStringLiterals.extraRules) {
      const compiled = compileExtraRule(rule, index);
      index += 1;
      if (compiled.rule === undefined) {
        return refuse(
          "a source string-literal rule was refused:\n" +
            compiled.problems
              .map((p) => `       ${p}\n`)
              .join("")
              .trimEnd(),
        );
      }
      literalRules.push(compiled.rule);
    }
    const literalSelfTest = runSelfTests(literalRules);
    if (literalSelfTest.length > 0) {
      return refuse(
        "SELF-TEST FAILED for the source string-literal pass:\n" +
          literalSelfTest
            .map((f) => `       ${f}\n`)
            .join("")
            .trimEnd(),
      );
    }

    const literalTracked = trackedUnder(resolved.sourceStringLiterals.paths);
    if (literalTracked === null || literalTracked.length === 0) {
      return refuse(
        `no tracked source files under ${resolved.sourceStringLiterals.paths.join(", ")} to scan ` +
          "for string literals. Either the source moved (update `sourceStringLiterals.paths`, " +
          "deliberately) or the scan is about to cover less than it claims.",
      );
    }
    const literalEntries = [];
    const joinedEntries = [];
    for (const entry of literalTracked) {
      const rel = entry.path;
      const verdict = classifyTrackedMode(entry.mode);
      if (verdict === "skip") continue;
      if (verdict === "refuse") {
        return refuse(
          `tracked source entry ${rel} has mode ${entry.mode}, which names nothing this scan can ` +
            "read. Refusing to report green from a scan that skipped one of its inputs.",
        );
      }
      const read = readTarget(join(root, rel));
      if (read.error !== undefined) {
        return refuse(
          `tracked source file ${rel} ${read.error}. Refusing to report green from a scan that ` +
            "could not open its input.",
        );
      }
      literalFiles += 1;
      literalFilesRead.add(rel);
      const extracted = extractStringLiterals(sourceText(read.bytes), rel);
      literalEntries.push(...extracted.literals);
      joinedEntries.push(...extracted.lines);
    }
    if (literalEntries.length === 0) {
      return refuse(
        `extracted no string literals from ${literalFiles} tracked source file(s). A source tree ` +
          "with no string literal at all is not one this estate writes, so an empty extraction " +
          "means the extractor is broken, not that the source is clean.",
      );
    }
    scanStringLiterals(literalEntries, joinedEntries, literalRules, hits);
  }

  // THE DEFAULT SOURCE PASSES, on every run: every comment, and every string literal the caller's
  // own literal pass did not already read, in the JavaScript and TypeScript under the source and
  // test folders. A repository with none of those folders has nothing here to read, which is not
  // a refusal; a tracked file this cannot open is.
  //
  // An exclude pathspec the caller wrote for one of its own source passes (dicom leaves its
  // generated dictionary out of the literal pass) holds for the matching default pass as well, so
  // an exclusion stays one reviewed line in the repository's configuration.
  const defaultSource = trackedUnder(DEFAULT_SOURCE_PATHSPECS);
  const commentSource = trackedUnder([
    ...DEFAULT_SOURCE_PATHSPECS,
    ...excludePathspecs(resolved.sourceDocComments.paths),
  ]);
  const literalSource = trackedUnder([
    ...DEFAULT_SOURCE_PATHSPECS,
    ...excludePathspecs(resolved.sourceStringLiterals.paths),
  ]);
  /* v8 ignore start -- every caller pathspec was listed above; only a git failing mid-run lands here */
  if (defaultSource === null || commentSource === null || literalSource === null) {
    return refuse("git could not enumerate the source and test files.");
  }
  /* v8 ignore stop */
  const commentPaths = new Set(commentSource.map((entry) => entry.path));
  const literalPaths = new Set(literalSource.map((entry) => entry.path));
  const commentLines = [];
  const commentParagraphs = [];
  const defaultLiterals = [];
  const defaultJoined = [];
  let defaultSourceFiles = 0;
  for (const entry of defaultSource) {
    const rel = entry.path;
    const verdict = classifyTrackedMode(entry.mode);
    if (verdict === "skip") continue;
    /* v8 ignore start -- git emits no mode classifyTrackedMode refuses; its own tests grade that */
    if (verdict === "refuse") {
      return refuse(
        `tracked source entry ${rel} has mode ${entry.mode}, which names nothing this scan can ` +
          "read. Refusing to report green from a scan that skipped one of its inputs.",
      );
    }
    /* v8 ignore stop */
    const read = readTarget(join(root, rel));
    if (read.error !== undefined) {
      return refuse(
        `tracked source file ${rel} ${read.error}. Refusing to report green from a scan that ` +
          "could not open its input.",
      );
    }
    defaultSourceFiles += 1;
    const text = sourceText(read.bytes);
    if (commentPaths.has(rel)) {
      const comments = extractComments(text, rel, { skipDocComments: docCommentFiles.has(rel) });
      commentLines.push(...comments.lines);
      commentParagraphs.push(...comments.paragraphs);
    }
    if (literalPaths.has(rel) && !literalFilesRead.has(rel)) {
      const extracted = extractStringLiterals(text, rel);
      defaultLiterals.push(...extracted.literals);
      defaultJoined.push(...extracted.lines);
    }
  }
  scanDocComments(commentLines, commentParagraphs, rules, hits, "comment");
  scanStringLiterals(defaultLiterals, defaultJoined, rules, hits);

  if (hits.length > 0) {
    writeErr(report(hits));
    return resolved.exitCodes.hits;
  }

  writeOut(
    `internal-refs: OK (${documents.length} target(s) scanned against ${rules.length} rule(s), ` +
      `line by line and paragraph-joined, ${defaultTargets} of them from the default surface` +
      (resolved.sourceDocComments.enabled
        ? `; ${sourceFiles} source file(s) scanned for doc-comment bookkeeping`
        : "") +
      (resolved.sourceStringLiterals.enabled
        ? `; ${literalFiles} source file(s) scanned for string-literal bookkeeping`
        : "") +
      `; ${defaultSourceFiles} source and test file(s) scanned for comments and string literals` +
      (sourceNulBytes > 0 ? `; ${sourceNulBytes} NUL byte(s) in source read as spaces` : "") +
      `; ${gitlinks} gitlink(s) skipped)\n`,
  );
  return resolved.exitCodes.clean;
}

/** Scan one document line by line, then paragraph-joined for what a wrap hid. */
function scanDocument(document, rules, hits) {
  const lines = document.text.split(/\r?\n/);
  for (const rule of rules) {
    const seen = new Set();
    for (let i = 0; i < lines.length; i += 1) {
      const found = firstMatch(rule, lines[i]);
      if (found === null) continue;
      seen.add(found);
      hits.push({ rule: rule.name, file: document.path, line: i + 1, text: lines[i].trim() });
    }
    for (const paragraph of reflowParagraphs(document.text)) {
      const found = firstMatch(rule, paragraph);
      if (found === null || seen.has(found)) continue;
      seen.add(found);
      // A wrapped hit has no line number by construction: the match exists only in the joined
      // paragraph. It reports the file and the matched text, which is what a remediator searches
      // for, and it is reported only when the line pass could not already see it.
      hits.push({ rule: rule.name, file: document.path, line: null, text: found, wrapped: true });
    }
  }
}

/**
 * Scan extracted comment text, line by line and then paragraph-reflowed.
 *
 * @param {{ text: string, where: string }[]} docLines The text, line by line.
 * @param {{ text: string, where: string }[]} docParagraphs The text, paragraph by paragraph.
 * @param {object[]} rules The rules.
 * @param {object[]} hits Where a hit goes.
 * @param {"source" | "comment"} [kind] `source` for the doc-comment pass, `comment` for the
 *   comment pass, which labels the hit.
 */
function scanDocComments(docLines, docParagraphs, rules, hits, kind = "source") {
  for (const rule of rules) {
    const located = new Set();
    for (const entry of docLines) {
      const found = firstMatch(rule, entry.text);
      if (found === null) continue;
      located.add(entry.where);
      hits.push({ rule: rule.name, file: entry.where, line: null, text: entry.text, [kind]: true });
    }
    for (const entry of docParagraphs) {
      const found = firstMatch(rule, entry.text);
      if (found === null || located.has(entry.where)) continue;
      located.add(entry.where);
      hits.push({
        rule: rule.name,
        file: entry.where,
        line: null,
        text: found,
        [kind]: true,
        wrapped: true,
      });
    }
  }
}

/** Scan extracted string literals, one by one and then joined per source line. */
function scanStringLiterals(literals, joined, rules, hits) {
  for (const rule of rules) {
    const located = new Set();
    for (const entry of literals) {
      const found = firstMatch(rule, entry.text);
      if (found === null) continue;
      located.add(entry.where);
      hits.push({
        rule: rule.name,
        file: entry.where,
        line: null,
        text: entry.text,
        literal: true,
      });
    }
    for (const entry of joined) {
      const found = firstMatch(rule, entry.text);
      if (found === null || located.has(entry.where)) continue;
      located.add(entry.where);
      hits.push({ rule: rule.name, file: entry.where, line: null, text: found, literal: true });
    }
  }
}

/** The hit report: every finding names its file, its line where it has one, and its rule. */
function report(hits) {
  const lines = [];
  for (const hit of hits) {
    const where = hit.line === null ? hit.file : `${hit.file}:${hit.line}`;
    const label =
      `[${hit.rule}` +
      (hit.source ? " / src doc comment" : "") +
      (hit.comment ? " / comment" : "") +
      (hit.literal ? " / src string literal" : "") +
      (hit.wrapped ? " / wrapped across lines" : "") +
      "]";
    lines.push(`${label} ${where}: ${hit.text}`);
  }
  lines.push("");
  lines.push("ERROR: internal-refs - internal project bookkeeping found on a public surface.");
  lines.push(
    "       Anyone can read this surface. Item, decision and standard ids, tracking rows,",
  );
  lines.push("       phase, plan and wave names, decision numbers, private repository names and");
  lines.push(
    "       session ids point at records a reader cannot open. Translate at the boundary:",
  );
  lines.push("       say what the software does and what changed, in words a reader can check.");
  lines.push("       When you strip an identifier off the FRONT of a line, repair the head too:");
  lines.push(
    "       drop a leading orphan parenthetical, strip leading punctuation, recapitalise.",
  );
  return `${lines.join("\n")}\n`;
}

/** Re-exported for a caller that wants to state, in its own docs, what it cannot turn off. */
export { DEFAULT_EXIT_CODES, REFUSED_OPTIONS };

// ---- The command-line form (ST34) --------------------------------------------
//
// `node node_modules/@cosyte/script-utils/internal-refs.js` runs this gate over the repository in
// the working directory with no caller script: the axes a caller would pass are read from
// `scripts/internal-refs.json`, the one file a repository keeps for this gate. Keys starting with
// `$` are notes and are ignored. The exit codes are the house contract, 0 clean, 1 hits, 2 the gate
// could not run, and the file may not set them, the repository root or the output sinks: the
// command-line form owns those, and a file that names one is refused rather than half-honoured.

/** Where the command-line form reads the repository's axes. */
export const INTERNAL_REFS_CONFIG_PATH = "scripts/internal-refs.json";

/** The exit codes of the command-line form. */
const CLI_EXIT_CODES = Object.freeze({ clean: 0, hits: 1, refuse: 2 });

/** Keys a configuration file may not set, because the command-line form sets them. */
const CLI_OWNED_KEYS = ["exitCodes", "repoRoot", "write"];

/**
 * Run the gate from the command line over the repository in the working directory.
 *
 * @param {string[]} argv Only `--config <path>` is accepted (default `scripts/internal-refs.json`).
 * @returns {number} 0 clean, 1 hits, 2 the gate could not run.
 */
export function runInternalRefsCli(argv) {
  let path = INTERNAL_REFS_CONFIG_PATH;
  const args = argv.filter((arg) => arg !== "--");
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--config" && typeof args[i + 1] === "string") {
      path = args[i + 1];
      i += 1;
    } else {
      process.stderr.write(
        `internal-refs: ${JSON.stringify(args[i])} is not an argument this gate accepts (only ` +
          `--config <path>). Nothing was checked.\n`,
      );
      return CLI_EXIT_CODES.refuse;
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(join(process.cwd(), path), "utf8"));
  } catch (err) {
    process.stderr.write(
      `internal-refs: could not read ${path}: ${err.message} Nothing was checked.\n`,
    );
    return CLI_EXIT_CODES.refuse;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    process.stderr.write(`internal-refs: ${path} is not a JSON object. Nothing was checked.\n`);
    return CLI_EXIT_CODES.refuse;
  }
  const owned = CLI_OWNED_KEYS.filter((key) => key in parsed);
  if (owned.length > 0) {
    process.stderr.write(
      `internal-refs: ${path} sets ${owned.join(", ")}, which the command-line form sets ` +
        `itself. Remove ${owned.length === 1 ? "it" : "them"}. Nothing was checked.\n`,
    );
    return CLI_EXIT_CODES.refuse;
  }
  const config = Object.fromEntries(Object.entries(parsed).filter(([key]) => !key.startsWith("$")));
  return runInternalRefsScan({ ...config, exitCodes: CLI_EXIT_CODES, repoRoot: process.cwd() });
}

/**
 * Whether node was pointed at this file, which is the command-line form.
 *
 * SELF-CONTAINED ON PURPOSE: this module is also vendored and copied as a single file, so it may not
 * import a sibling at load. A file whose name differs from the one node was pointed at cannot be the
 * entry point, and that is settled without loading anything; only a matching name asks `index.js`'s
 * `isCliEntrypoint`, and a copy with no `index.js` beside it compares real paths instead. Unsure is
 * yes, so a gate that cannot tell runs loudly rather than skipping.
 *
 * @param {string} moduleUrl This module's `import.meta.url`.
 * @returns {Promise<boolean>}
 */
async function invokedAsCommand(moduleUrl) {
  const entry = process.argv[1];
  if (typeof entry !== "string" || entry === "") return false;
  const own = fileURLToPath(moduleUrl);
  const stem = (path) => basename(path).replace(/\.[cm]?[jt]s$/, "");
  if (stem(entry) !== stem(own)) return false;
  try {
    const { isCliEntrypoint } = await import("./index.js");
    return isCliEntrypoint(moduleUrl);
  } catch {
    try {
      return realpathSync(entry) === realpathSync(own);
    } catch {
      return true;
    }
  }
}

void invokedAsCommand(import.meta.url).then((command) => {
  if (command) process.exitCode = runInternalRefsCli(process.argv.slice(2));
});
