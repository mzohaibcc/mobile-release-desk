import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, jaccard, findDuplicate, crashSignature } from '../src/core/similarity.js';

test('tokenize normalises synonyms, stems and stop words', () => {
  assert.deepEqual(tokenize('The app CRASHES when I tap Login!'), ['crash', 'login', 'tap']);
  assert.deepEqual(tokenize("It crashed after tapping the log in button"), ['button', 'crash', 'login', 'tap']);
  assert.deepEqual(tokenize('Signing out fails'), ['fail', 'logout']);
  assert.deepEqual(tokenize('Sign up crashes'), ['crash', 'signup']);
  assert.deepEqual(tokenize('アプリが落ちる'), ['アプリが落ちる']);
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
    { issueKey: 'MRD-1', tokens: tokenize('App crashes when I tap login') },
    { issueKey: 'MRD-2', tokens: tokenize('Dark mode text is unreadable on settings screen') }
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

test('findDuplicate keeps log in, log out and sign up apart', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('Log in button does not work, screen crashes') }];
  assert.equal(findDuplicate(tokenize('Log out button does not work, screen crashes'), candidates), null);
  assert.equal(findDuplicate(tokenize('Sign up button does not work, screen crashes'), candidates), null);
});

test('findDuplicate needs specific shared words, not just "screen", "tap" and "button"', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('Settings screen crashes when I tap the button') }];
  assert.equal(findDuplicate(tokenize('Profile screen crashes when I tap the save button'), candidates), null);
});

test('a short report does not merge into a long one on a few words', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('The whole app freezes on the stats screen when I scroll through the monthly chart on wifi') }];
  assert.equal(findDuplicate(tokenize('Screen goes blank on wifi'), candidates), null);
});

test('crashSignature finds the first app frame of the crashed thread', () => {
  const log = 'Exception Type:  EXC_CRASH (SIGABRT)\n\nThread 0 Crashed:\n0  libsystem_kernel.dylib  __pthread_kill + 8\n'
    + '1  HabitGarden  AuthCoordinator.handleAppleCredential(_:) + 412 (AuthCoordinator.swift:88)\n'
    + '2  HabitGarden  closure #1 in SignInView.body.getter + 96 (SignInView.swift:41)\n\nThread 1:\n0  HabitGarden  x (Other.swift:1)';
  assert.equal(crashSignature(log), 'AuthCoordinator.swift:88');
  assert.equal(crashSignature('Thread 0 Crashed:\n0  libsystem_kernel.dylib  __pthread_kill + 8'), null);
  assert.equal(crashSignature(null), null);
});

test('crashes at the same line merge even with no comment', () => {
  const candidates = [{ issueKey: 'MRD-1', tokens: tokenize('Log in with Apple crashes'), crashSignatures: ['AuthCoordinator.swift:88'] }];
  const match = findDuplicate([], candidates, { crashSignature: 'AuthCoordinator.swift:88' });
  assert.equal(match.issueKey, 'MRD-1');
  assert.equal(match.crashSignature, 'AuthCoordinator.swift:88');
  assert.equal(findDuplicate([], candidates, { crashSignature: 'Other.swift:3' }), null);
});
