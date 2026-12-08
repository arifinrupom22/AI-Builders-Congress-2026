import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/storage/store.js';

async function tempStore(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-binding-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  return createStore({ dataDir, logger: null });
}

test('a second Firebase uid for the same verified address keeps the one account and its library', async (t) => {
  const store = await tempStore(t);

  // Signed in with Google first, and the material belongs to that account.
  const google = await store.upsertFirebaseUser({
    uid: 'uid-google',
    email: 'owner@example.com',
    displayName: 'Owner',
    emailVerified: true,
  });
  await store.createMaterial({
    learnerId: google.id,
    name: 'notes.md',
    sizeBytes: 12,
    kind: 'text',
    ext: '.md',
    hash: 'hash-1',
    status: 'ready',
  });

  // The same person signs in with email/password: Firebase hands out a NEW uid.
  // The database allows one row per address, so this must bind, not insert.
  const passwordish = await store.upsertFirebaseUser({
    uid: 'uid-password',
    email: 'OWNER@example.com',
    emailVerified: true,
  });

  assert.equal(passwordish.id, google.id, 'the account is reused, not duplicated');
  assert.equal(passwordish.firebaseUid, 'uid-password');
  assert.deepEqual(passwordish.firebaseUids, ['uid-google'], 'the earlier uid is remembered');
  assert.equal((await store.users.read()).length, 1, 'no second row for the same address');
  assert.equal((await store.listMaterials(passwordish.id)).length, 1, 'the library is still there');

  // Signing in with either method still resolves to that one account.
  const backToGoogle = await store.upsertFirebaseUser({
    uid: 'uid-google',
    email: 'owner@example.com',
    emailVerified: true,
  });
  assert.equal(backToGoogle.id, google.id);
  assert.deepEqual(backToGoogle.firebaseUids, ['uid-password']);
  assert.equal((await store.users.read()).length, 1);
});

test('a verified sign-in restores the library and history held for its address', async (t) => {
  const store = await tempStore(t);
  const { recoverLegacyData } = await import('../src/middleware/auth.js');
  const email = 'held@example.com';

  // A password-era account and one material that belongs to it.
  const legacy = await store.createUserRecord({
    email,
    emailKey: email,
    displayName: 'Held',
    passwordHash: 'SI_SECRET_PASSWORD_HELD01',
  });
  const material = await store.createMaterial({
    learnerId: legacy.id,
    name: 'held.md',
    sizeBytes: 8,
    kind: 'text',
    ext: '.md',
    hash: 'held-hash',
    status: 'ready',
  });
  await store.savePassages(material.id, [{ text: 'held passage' }]);
  const session = await store.createSession(legacy.id, 'Held session');

  // The migration parks the data in a hold and removes the account row.
  const description = await store.materials.read();
  const heldMaterial = { ...description.find((m) => m.id === material.id), passages: await store.readPassages(material.id) };
  const heldSession = (await store.sessions.read()).find((s) => s.id === session.id);
  await store.legacyHolds.update((list) => {
    list.push({ id: email, emailKey: email, rows: [{ collection: 'materials', data: heldMaterial }, { collection: 'sessions', data: heldSession }] });
  });
  await store.materials.update((list) => {
    for (const row of list) if (row.id === material.id) row.learnerId = 'legacy:none';
  });
  await store.sessions.update((list) => {
    for (const row of list) if (row.id === session.id) row.learnerId = 'legacy:none';
  });
  await store.deleteUserRecord(legacy.id);

  const claims = { uid: 'uid-held', email, emailVerified: true };
  const account = await store.upsertFirebaseUser(claims);
  assert.equal(account.id, 'uid-held');
  assert.deepEqual((await store.listMaterials(account.id)).map((m) => m.name), [], 'nothing yet');

  const recovered = await recoverLegacyData(claims, account, store);
  assert.deepEqual(recovered.sort(), ['materials', 'sessions']);
  assert.deepEqual((await store.listMaterials(account.id)).map((m) => m.name), ['held.md']);
  assert.equal((await store.readPassages(material.id)).length, 1, 'the searchable text is back');
  assert.equal((await store.getSession(session.id, account.id))?.title, 'Held session');
  assert.equal((await store.legacyHolds.read()).length, 0, 'the hold is consumed');

  // A second sign-in has nothing left to move.
  assert.deepEqual(await recoverLegacyData(claims, account, store), []);
});

test('an unverified address never adopts a verified account', async (t) => {
  const store = await tempStore(t);

  const verified = await store.upsertFirebaseUser({ uid: 'uid-verified', email: 'taken@example.com', emailVerified: true });
  const unverified = await store.upsertFirebaseUser({ uid: 'uid-unverified', email: 'taken@example.com', emailVerified: false });

  assert.notEqual(unverified.id, verified.id, 'an unproved address cannot take over the account');
  assert.equal(unverified.emailVerified, false);
  assert.equal((await store.users.read()).find((u) => u.id === verified.id).firebaseUid, 'uid-verified');
});

test('losing a race on the unique uid constraint binds to the winning row', async (t) => {
  // Simulates PostgREST rejecting the insert with 409/23505 because a parallel
  // sign-in for the same uid stored the row first. The retry must read that row
  // and bind it instead of failing the request with a database error.
  const rows = [];
  let conflicted = false;
  const users = {
    async read() {
      return structuredClone(rows);
    },
    async update(mutator) {
      const draft = structuredClone(rows);
      const result = await mutator(draft);
      const grew = draft.length > rows.length;
      if (grew && !conflicted) {
        conflicted = true;
        // The other request committed its row; this one is rejected.
        rows.push(...structuredClone(draft.filter((row) => !rows.some((existing) => existing.id === row.id))));
        throw new Error(
          'Supabase POST /rest/v1/records?on_conflict=collection%2Cid failed (409): {"code":"23505","message":"duplicate key value violates unique constraint"}',
        );
      }
      rows.length = 0;
      rows.push(...draft);
      return result;
    },
  };
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'learnsphere-binding-race-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const store = await createStore({
    dataDir,
    logger: null,
    adapters: { collections: (name) => (name === 'users' ? users : memoryCollection()) },
  });

  // A different account already exists, so the second insert would conflict on
  // the address index as well; the point is that the request still succeeds.
  rows.push({ id: 'someone-else', email: 'other@example.com', emailKey: 'other@example.com', firebaseUid: 'uid-other' });

  const account = await store.upsertFirebaseUser({ uid: 'uid-race', email: 'race@example.com', emailVerified: true });
  assert.ok(account, 'the sign-in still resolves to an account');
  assert.equal(account.id, 'uid-race');
  assert.equal(rows.filter((row) => row.id === 'uid-race').length, 1);
  assert.equal(conflicted, true, 'the conflict path ran');
});

function memoryCollection() {
  let data = [];
  return {
    async read() {
      return structuredClone(data);
    },
    async update(mutator) {
      const draft = structuredClone(data);
      const result = await mutator(draft);
      data = draft;
      return result;
    },
  };
}
