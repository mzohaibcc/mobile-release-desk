import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createAscToken, verifyAppleSignature, signLikeApple, normalizePem } from '../src/apple/auth.js';
import { parseWebhookEvent, buildWebhookEvent } from '../src/apple/events.js';
import { normalizeFeedback, normalizeBuild, normalizeAppStoreVersion } from '../src/apple/normalize.js';

test("signature matches Apple's documented test vector", () => {
  const header = 'hmacsha256=7f062172b01cb00b53ca068614674a3d982a34062a0f5d37687d5e3377e54657';
  assert.equal(verifyAppleSignature('Hello, World!', header, 'This is my secret'), true);
  assert.equal(verifyAppleSignature('Hello, World?', header, 'This is my secret'), false);
  assert.equal(verifyAppleSignature('Hello, World!', header, 'wrong secret'), false);
  assert.equal(verifyAppleSignature('Hello, World!', undefined, 'This is my secret'), false);
  assert.equal(verifyAppleSignature('Hello, World!', 'sha1=abc', 'This is my secret'), false);
  assert.equal(signLikeApple('Hello, World!', 'This is my secret'), header);
});

test('ES256 token verifies with the public key and has Apple claims', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const token = createAscToken({ keyId: 'ABC123DEFG', issuerId: 'issuer-uuid', privateKey: pem });
  const [h, p, s] = token.split('.');
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  const payload = JSON.parse(Buffer.from(p, 'base64url'));
  assert.deepEqual(header, { alg: 'ES256', kid: 'ABC123DEFG', typ: 'JWT' });
  assert.equal(payload.aud, 'appstoreconnect-v1');
  assert.equal(payload.iss, 'issuer-uuid');
  assert.ok(payload.exp - payload.iat <= 1200);
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  assert.equal(ok, true);
});

test('normalizePem repairs a key pasted on one line', () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const squashed = pem.replace(/\n/g, ' ');
  assert.doesNotThrow(() => crypto.createPrivateKey(normalizePem(squashed)));
});

test('parseWebhookEvent handles each event shape', () => {
  const fb = parseWebhookEvent(JSON.stringify(buildWebhookEvent({
    type: 'betaFeedbackScreenshotSubmissionCreated', eventId: 'e1',
    instanceType: 'betaFeedbackScreenshotSubmissions', instanceId: 'AD8J', attributes: { timestamp: '2025-05-08T01:29:36.16Z' }
  })));
  assert.equal(fb.kind, 'feedback-screenshot');
  assert.equal(fb.instanceId, 'AD8J');

  const version = parseWebhookEvent({ data: { type: 'appStoreVersionAppVersionStateUpdated', id: 'e2', attributes: { newValue: 'REJECTED', oldValue: 'IN_REVIEW' }, relationships: { instance: { data: { type: 'appStoreVersions', id: 'v1' } } } } });
  assert.equal(version.kind, 'app-version');
  assert.equal(version.newState, 'REJECTED');
  assert.equal(version.oldState, 'IN_REVIEW');

  const beta = parseWebhookEvent({ data: { type: 'buildBetaDetailExternalBuildStateUpdated', id: 'e3', attributes: { newExternalBuildState: 'BETA_APPROVED' }, relationships: { instance: { data: { type: 'buildBetaDetails', id: 'b1' } } } } });
  assert.equal(beta.newState, 'BETA_APPROVED');

  const asset = parseWebhookEvent({ data: { type: 'backgroundAssetVersionStateUpdated', id: 'e4', relationships: { instance: { type: 'backgroundAssetVersions', id: 'x' } } } });
  assert.equal(asset.kind, 'ignored');
  assert.equal(asset.instanceId, 'x');

  assert.throws(() => parseWebhookEvent({ hello: 'world' }));
});

test('normalizeFeedback maps Apple attributes and included build/tester', () => {
  const response = {
    data: {
      type: 'betaFeedbackScreenshotSubmissions', id: 'AD8J',
      attributes: {
        createdDate: '2026-12-08T10:00:00Z', comment: ' Crashes on login ', email: 'tess@example.com',
        deviceModel: 'iPhone17,1', osVersion: '26.2', appPlatform: 'IOS', batteryPercentage: 42,
        diskBytesAvailable: 12_340_000_000, screenWidthInPoints: 402, screenHeightInPoints: 874,
        appUptimeInMilliseconds: 61000, buildBundleId: 'com.example.app', connectionType: 'WIFI',
        screenshots: [{ url: 'https://example.com/s.png', width: 1206, height: 2622, expirationDate: '2026-12-09T10:00:00Z' }]
      },
      relationships: { build: { data: { type: 'builds', id: 'B1' } }, tester: { data: { type: 'betaTesters', id: 'T1' } } }
    },
    included: [
      { type: 'builds', id: 'B1', attributes: { version: '214', uploadedDate: '2026-12-07T00:00:00Z' } },
      { type: 'betaTesters', id: 'T1', attributes: { firstName: 'Tess', lastName: 'Tester' } }
    ]
  };
  const f = normalizeFeedback(response);
  assert.equal(f.kind, 'screenshot');
  assert.equal(f.comment, 'Crashes on login');
  assert.equal(f.tester.name, 'Tess Tester');
  assert.equal(f.device.name, 'iPhone 16 Pro');
  assert.equal(f.device.diskFreeGb, 12.3);
  assert.equal(f.device.screen, '402×874 pt');
  assert.equal(f.build.number, '214');
  assert.equal(f.screenshots.length, 1);
});

test('normalizeBuild and normalizeAppStoreVersion', () => {
  const b = normalizeBuild({
    data: { type: 'builds', id: 'B1', attributes: { version: '214', processingState: 'VALID' },
      relationships: { preReleaseVersion: { data: { type: 'preReleaseVersions', id: 'P1' } }, app: { data: { type: 'apps', id: 'A1' } }, buildBetaDetail: { data: { type: 'buildBetaDetails', id: 'D1' } } } },
    included: [
      { type: 'preReleaseVersions', id: 'P1', attributes: { version: '1.4.0', platform: 'IOS' } },
      { type: 'apps', id: 'A1', attributes: { name: 'Habit Garden', bundleId: 'com.example.app' } },
      { type: 'buildBetaDetails', id: 'D1', attributes: { externalBuildState: 'IN_BETA_TESTING' } }
    ]
  });
  assert.equal(b.marketingVersion, '1.4.0');
  assert.equal(b.app.name, 'Habit Garden');
  assert.equal(b.externalBetaState, 'IN_BETA_TESTING');

  const v = normalizeAppStoreVersion({
    data: { type: 'appStoreVersions', id: 'V1', attributes: { versionString: '1.4.0', appVersionState: 'REJECTED' },
      relationships: { app: { data: { type: 'apps', id: 'A1' } }, build: { data: { type: 'builds', id: 'B1' } } } },
    included: [{ type: 'apps', id: 'A1', attributes: { name: 'Habit Garden' } }, { type: 'builds', id: 'B1', attributes: { version: '214' } }]
  });
  assert.equal(v.state, 'REJECTED');
  assert.equal(v.buildNumber, '214');
});
