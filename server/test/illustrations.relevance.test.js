/**
 * Illustration relevance.
 *
 * The reported bug: asking "What is an actuator?" could show an unrelated place
 * or object. The Commons search returned its top hit even when no result title
 * contained the topic word. These tests pin the relevance gate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createIllustrationService } from '../src/illustrations/service.js';

function tempConfig(dir) {
  return { dataDir: dir, illustrations: { enabled: true, searchTimeoutMs: 1000 } };
}

function commonsPage(title, { mime = 'image/jpeg', thumburl = 'https://images.test/x.jpg' } = {}) {
  return new Response(
    JSON.stringify({
      query: {
        pages: {
          1: {
            title,
            imageinfo: [
              {
                mime,
                thumburl,
                width: 900,
                height: 600,
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Example',
                extmetadata: {
                  Artist: { value: 'A contributor' },
                  LicenseShortName: { value: 'CC BY-SA 4.0' },
                },
              },
            ],
          },
        },
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

test('an unrelated Commons hit is not shown as an explanation', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ls-illus-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const service = createIllustrationService({
    config: tempConfig(dir),
    logger: { info() {}, warn() {} },
    provider: null,
    fetchImpl: async () => commonsPage('File:A quiet place in the hills.jpg'),
  });

  const result = await service.illustrate({ question: 'What is an actuator?', answer: 'An actuator makes motion.' });
  assert.equal(result.illustration, null, 'no unrelated picture may be returned');
  assert.match(result.note, /No picture/i);
});

test('a Commons hit whose title matches the topic is kept', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ls-illus-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const fetchImpl = async (url) => {
    const href = String(url);
    if (href.includes('commons.wikimedia.org/w/api.php')) {
      return commonsPage('File:Pneumatic actuator diagram.svg', {
        mime: 'image/svg+xml',
        thumburl: 'https://images.test/actuator.svg',
      });
    }
    return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
    });
  };

  const service = createIllustrationService({
    config: tempConfig(dir),
    logger: { info() {}, warn() {} },
    provider: null,
    fetchImpl,
  });

  const result = await service.illustrate({ question: 'What is an actuator?', answer: 'An actuator makes motion.' });
  assert.ok(result.illustration, 'a matching picture is returned');
  assert.equal(result.illustration.kind, 'reference');
  assert.match(result.illustration.title, /actuator/i);
});
