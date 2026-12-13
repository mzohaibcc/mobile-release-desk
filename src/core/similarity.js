/**
 * Duplicate detection for tester feedback.
 *
 * TestFlight testers often report the same problem in slightly different
 * words ("app crashes on login" vs "crash when I log in"). Instead of filing
 * one Jira bug per report, we compare each new report with the open bugs we
 * already created for the same app and, when they are similar enough, add the
 * new report to the existing bug as a "+1".
 *
 * The comparison is deliberately simple and explainable (judges and users can
 * see *why* two reports were merged):
 * - Crash reports are matched on where the app crashed: the first frame of the
 *   crashed thread that points into the app's own source ("AuthCoordinator.swift:88").
 *   Most crash reports have no comment, so text alone would never group them.
 * - Comments are turned into sets of normalised word stems and compared with
 *   Jaccard similarity, and must share at least one specific word: "screen",
 *   "button" or "crash" alone don't make two reports the same bug.
 */

// Words that carry no meaning for matching bug reports.
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'to', 'of', 'in', 'on', 'at', 'by',
  'for', 'with', 'from', 'up', 'down', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its',
  'this', 'that', 'these', 'those', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she',
  'they', 'them', 'there', 'here', 'when', 'what', 'which', 'who', 'how', 'just', 'also', 'very',
  'really', 'can', 'cant', 'could', 'would', 'should', 'do', 'does', 'did', 'not', 'no', 'yes',
  'have', 'has', 'had', 'get', 'got', 'app', 'please', 'thanks', 'thank', 'hi', 'hello', 'im',
  'any', 'all', 'some', 'after', 'before', 'again', 'still', 'every', 'time', 'them', 'even',
  'too', 'then', 'than', 'into', 'onto', 'over', 'right', 'build', 'version', 'thing', 'small'
]);

// Multi-word actions that must stay distinct: "log in" is not "log out" or "sign up".
const PHRASES = [
  [/\b(?:log(?:ging|ged)?|sign(?:ing|ed)?)[\s-]*in\b|\blogins?\b|\bsignin\b/g, ' login '],
  [/\b(?:log(?:ging|ged)?|sign(?:ing|ed)?)[\s-]*out\b|\blogouts?\b|\bsignout\b/g, ' logout '],
  [/\bsign(?:ing|ed)?[\s-]*up\b|\bsignups?\b|\bregister(?:ing|ed)?\b/g, ' signup ']
];

// A few common synonyms in bug reports, mapped to one canonical word.
const SYNONYMS = {
  crashes: 'crash', crashed: 'crash', crashing: 'crash', closes: 'crash', closed: 'crash',
  quits: 'crash', freezes: 'freeze', frozen: 'freeze', froze: 'freeze', hangs: 'freeze',
  stuck: 'freeze', buttons: 'button', tap: 'tap', tapping: 'tap', tapped: 'tap', press: 'tap',
  pressed: 'tap', click: 'tap', clicked: 'tap', blank: 'empty', white: 'empty', black: 'empty'
};

// Words common to almost every bug report. They count towards similarity but
// can't by themselves make two reports the same bug.
const GENERIC = new Set([
  'crash', 'freeze', 'empty', 'tap', 'button', 'screen', 'work', 'open', 'show', 'page', 'view',
  'load', 'error', 'bug', 'issue', 'problem', 'broken', 'fail', 'go', 'see', 'use', 'try', 'never',
  'nothing', 'phone', 'iphone', 'ipad', 'like', 'make', 'keep', 'start', 'stop', 'doesnt', 'dont',
  'wont', 'isnt'
]);

/**
 * Very small English stemmer: strips the most common suffixes so that
 * "loading", "loads" and "loaded" all become "load".
 */
function stem(word) {
  if (word.length <= 3) return word;
  let out = word;
  for (const suffix of ['ing', 'ed', 'es', 's']) {
    if (out.endsWith(suffix) && out.length - suffix.length >= 3) {
      out = out.slice(0, -suffix.length);
      break;
    }
  }
  // "update", "updates", "updating" -> "updat" so all forms match.
  if (out.length > 4 && out.endsWith('e')) out = out.slice(0, -1);
  return out;
}

/**
 * Converts free text into a sorted, de-duplicated array of meaningful tokens.
 * Returns an array (not a Set) so it can be stored as JSON in Forge storage.
 */
export function tokenize(text) {
  if (!text) return [];
  const words = String(text)
    .toLowerCase()
    .replace(/[’']/g, '')            // "can't" -> "cant"
    .replace(PHRASES[0][0], PHRASES[0][1])
    .replace(PHRASES[1][0], PHRASES[1][1])
    .replace(PHRASES[2][0], PHRASES[2][1])
    .split(/[^\p{L}\p{N}]+/u)       // split on anything that is not a letter or digit, in any language
    .filter(Boolean)
    .map((w) => SYNONYMS[w] || w)
    .filter((w) => !STOP_WORDS.has(w))
    .map(stem)
    .map((w) => SYNONYMS[w] || w)
    .filter((w) => w.length > 1 && !/^\d+$/.test(w)); // drop bare numbers such as build numbers
  return [...new Set(words)].sort();
}

/** Jaccard similarity of two token arrays: |A ∩ B| / |A ∪ B|, from 0 to 1. */
export function jaccard(a, b) {
  if (!a.length && !b.length) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const token of a) if (setB.has(token)) shared += 1;
  const union = a.length + b.length - shared;
  return union === 0 ? 0 : shared / union;
}

/**
 * Overlap coefficient: |A ∩ B| / min(|A|, |B|). Short reports ("login crashes
 * for me too") fully contained in a longer one score high here even though
 * their Jaccard score is low.
 */
export function overlap(a, b) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const token of a) if (setB.has(token)) shared += 1;
  return shared / Math.min(a.length, b.length);
}

/** Final similarity: the average of Jaccard and overlap, from 0 to 1. */
export function similarity(a, b) {
  return (jaccard(a, b) + overlap(a, b)) / 2;
}

/** Default similarity threshold above which two reports count as duplicates. */
export const DUPLICATE_THRESHOLD = 0.5;
/** Minimum Jaccard score, so a short report can't merge into a long one on a few common words. */
export const MIN_JACCARD = 0.3;

/**
 * Where the app crashed: "File.swift:line" of the first frame in the crashed
 * thread that points into source code (Apple's frameworks have no file names).
 * Returns null when the log is not symbolicated.
 */
export function crashSignature(log) {
  if (!log) return null;
  const lines = String(log).split('\n');
  const crashed = lines.findIndex((l) => /^Thread \d+( name:.*)? Crashed/.test(l.trim()));
  const frames = crashed >= 0 ? lines.slice(crashed + 1) : lines;
  for (const line of frames) {
    if (crashed >= 0 && (!line.trim() || /^Thread \d+/.test(line.trim()))) break;
    const m = line.match(/\(([\w.+-]+\.(?:swift|m|mm|c|cc|cpp|h)):(\d+)(?::\d+)?\)/);
    if (m) return `${m[1]}:${m[2]}`;
  }
  return null;
}

/**
 * Finds the best matching existing bug for a new report.
 *
 * @param {string[]} tokens   tokens of the new report (from tokenize)
 * @param {Array<{issueKey: string, tokens: string[], crashSignatures?: string[]}>} candidates
 *        open bugs previously created for the same app
 * @param {object} [options]
 * @param {string} [options.crashSignature]  where the new report crashed, if it is a crash
 * @param {number} [options.threshold]  minimum similarity, defaults to DUPLICATE_THRESHOLD
 * @param {number} [options.minJaccard]  minimum Jaccard score, defaults to MIN_JACCARD
 * @returns {{issueKey: string, score: number, shared: string[], crashSignature?: string} | null}
 */
export function findDuplicate(tokens, candidates, options = {}) {
  const threshold = options.threshold ?? DUPLICATE_THRESHOLD;
  const minJaccard = options.minJaccard ?? MIN_JACCARD;

  // Same crashing line of code: the same bug, whatever the testers wrote.
  if (options.crashSignature) {
    const same = candidates.find((c) => (c.crashSignatures || []).includes(options.crashSignature));
    if (same) return { issueKey: same.issueKey, score: 1, shared: [], crashSignature: options.crashSignature };
  }

  // Reports with fewer than 3 meaningful words ("broken", "") are too vague to merge safely.
  if (tokens.length < 3) return null;

  let best = null;
  for (const candidate of candidates) {
    const candidateTokens = candidate.tokens || [];
    const candidateSet = new Set(candidateTokens);
    const shared = tokens.filter((t) => candidateSet.has(t));
    // At least 3 shared words, one of them specific to this bug ("login", "widget", not "screen").
    if (shared.length < 3 || !shared.some((t) => !GENERIC.has(t))) continue;
    if (jaccard(tokens, candidateTokens) < minJaccard) continue;
    const score = similarity(tokens, candidateTokens);
    if (score >= threshold && (!best || score > best.score)) {
      best = { issueKey: candidate.issueKey, score: Math.round(score * 100) / 100, shared };
    }
  }
  return best;
}
