import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, jaccard, findDuplicate } from '../src/core/similarity.js';

test('tokenize normalises synonyms, stems and stop words', () => {
  assert.deepEqual(tokenize('The app CRASHES when I tap Login!'), ['crash', 'log', 'tap']);
  assert.deepEqual(tokenize("It crashed after tapping the log in button"), ['button', 'crash', 'log', 'tap']);
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize(null), []);
});

test('jaccard similarity', () => {
  assert.equal(jaccard(['a', 'b'], ['a', 'b']), 1);
  assert.equal(jaccard(['a', 'b'], ['c']), 0);
  assert.equal(jaccard(['a', 'b'], ['b', 'c']), 1 / 3);
  assert.equal(jaccard([], []), 0);
});

test('findDuplicate merges reworded reports of the same bug', () => {
  const candidates = [
    { issueKey: 'MRD-1', tokens: tokenize('App crashes when I tap login'), kind: 'screenshot' },
    { issueKey: 'MRD-2', tokens: tokenize('Dark mode text is unreadable on settings screen'), kind: 'screenshot' }
  ];
  const match = findDuplicate(tokenize('crashed after tapping the login button'), candidates);
  assert.equal(match.issueKey, 'MRD-1');
  assert.ok(match.score >= 0.5);
  assert.ok(match.shared.includes('crash'));
});

test('findDuplicate keeps unrelated reports separate', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('App crashes when I tap login') }];
  assert.equal(findDuplicate(tokenize('Profile photo upload is very slow'), candidates), null);
});

test('findDuplicate ignores vague one-word reports', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('crash') }];
  assert.equal(findDuplicate(tokenize('crash'), candidates), null);
});

test('findDuplicate does not merge crashes with screenshot feedback', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('crash on login screen'), kind: 'screenshot' }];
  assert.equal(findDuplicate(tokenize('crash on login screen'), candidates, { kind: 'crash' }), null);
});
