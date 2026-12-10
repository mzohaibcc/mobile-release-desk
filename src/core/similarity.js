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
 * see *why* two reports were merged): we turn each comment into a set of
 * normalised word stems and measure the overlap with Jaccard similarity.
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

// A few common synonyms in bug reports, mapped to one canonical word.
const SYNONYMS = {
  crashes: 'crash', crashed: 'crash', crashing: 'crash', closes: 'crash', closed: 'crash',
  quits: 'crash', freezes: 'freeze', frozen: 'freeze', froze: 'freeze', hangs: 'freeze',
  stuck: 'freeze', login: 'log', logging: 'log', logged: 'log', signin: 'log', sign: 'log',
  button: 'button', buttons: 'button', tap: 'tap', tapping: 'tap', tapped: 'tap', press: 'tap',
  pressed: 'tap', click: 'tap', clicked: 'tap', blank: 'empty', white: 'empty', black: 'empty'
};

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
    .split(/[^a-z0-9]+/)             // split on anything that is not a letter or digit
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

/**
 * Finds the best matching existing bug for a new report.
 *
 * @param {string[]} tokens   tokens of the new report (from tokenize)
 * @param {Array<{issueKey: string, tokens: string[], kind?: string}>} candidates
 *        open bugs previously created for the same app
 * @param {object} [options]
 * @param {string} [options.kind]       when set, only candidates of the same kind are considered
 * @param {number} [options.threshold]  minimum similarity, defaults to DUPLICATE_THRESHOLD
 * @returns {{issueKey: string, score: number, shared: string[]} | null}
 */
export function findDuplicate(tokens, candidates, options = {}) {
  const threshold = options.threshold ?? DUPLICATE_THRESHOLD;
  // Reports with fewer than 3 meaningful words ("broken", "") are too vague to merge safely.
  if (tokens.length < 3) return null;

  let best = null;
  for (const candidate of candidates) {
    if (options.kind && candidate.kind && candidate.kind !== options.kind) continue;
    const score = similarity(tokens, candidate.tokens || []);
    // Require at least 3 shared words so two short, generic reports do not merge.
    const sharedCount = tokens.filter((t) => (candidate.tokens || []).includes(t)).length;
    if (sharedCount < 3) continue;
    if (score >= threshold && (!best || score > best.score)) {
      const candidateSet = new Set(candidate.tokens);
      best = {
        issueKey: candidate.issueKey,
        score: Math.round(score * 100) / 100,
        shared: tokens.filter((t) => candidateSet.has(t))
      };
    }
  }
  return best;
}
