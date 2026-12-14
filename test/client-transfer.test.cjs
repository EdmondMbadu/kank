const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {Firestore} = require('../functions/node_modules/@google-cloud/firestore');
const {sendClientTransfer, transferSettingsPath} = require('../functions/client-transfer');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Firestore emulator required');
const db = new Firestore({projectId: 'demo-kank-transfer'});
const auth = {uid: 'from', token: {email_verified: true}};
const input = {sourceUserId: 'from', sourceClientId: 'abc', targetUserId: 'to', adminWord: ' Test '};
const source = db.doc('users/from/clients/abc');
const target = db.collection('users/to/clients');
const original = {uid: 'abc', debtLeft: '140', agent: 'a', employee: {}, locationName: 'Old',
  payments: {today: '10'}, globalClientId: 'root'};
before(async () => {
  const batch = db.batch();
  batch.set(db.doc(transferSettingsPath), {destinations: {from: ['to']}});
  batch.set(db.doc('management/CWGXCLYchpm95b3KjoDJ'), {rolePasswords: {admin: 'test'}});
  for (const id of ['from', 'to', 'unlisted']) batch.set(db.doc('users/' + id), {mode: 'production'});
  batch.set(source, original);
  await batch.commit();
});
after(() => db.terminate());

test('requires verified source, approved route and correct administrator word', async () => {
  for (const who of [null, {...auth, uid: 'to'}, {...auth, token: {}},
    {...auth, token: {...auth.token, portalClient: true}}]) {
    await assert.rejects(sendClientTransfer(db, who, input), /requis/);
  }
  for (const change of [{adminWord: 'wrong'}, {sourceUserId: 'to'}, {targetUserId: 'unlisted'},
    {targetUserId: 'from'}, {sourceClientId: '../bad'}, {sourceClientId: 'missing'}]) {
    await assert.rejects(sendClientTransfer(db, auth, {...input, ...change}));
  }
  await assert.rejects(sendClientTransfer(db, {...auth, uid: 'to'},
    {...input, sourceUserId: 'to', targetUserId: 'from'}), {code: 'permission-denied'});
  assert.equal((await target.get()).size, 0);
});

test('creates one pending copy, retains source and ignores retries', async () => {
  const result = await sendClientTransfer(db, auth, input);
  assert.equal(result.created, true);
  assert.deepEqual(await sendClientTransfer(db, auth, input), {uid: result.uid, created: false});
  assert.deepEqual((await source.get()).data(), original);
  const copies = await target.get();
  assert.equal(copies.size, 1);
  assert.deepEqual(copies.docs[0].data(), {uid: result.uid, globalClientId: 'root',
    transferSourceClientId: 'abc', transferSourceUserId: 'from', transferStatus: 'pending',
    payments: original.payments, debtLeft: '140'});
  await copies.docs[0].ref.update({transferStatus: 'accepted'});
  await assert.rejects(sendClientTransfer(db, auth, input), {code: 'already-exists'});
});

test('does not forward a pending copy or overwrite a returning client', async () => {
  const item = db.doc('users/from/clients/xyz');
  const next = {...input, sourceClientId: 'xyz'};
  await item.set({uid: 'xyz', transferStatus: 'pending'});
  await assert.rejects(sendClientTransfer(db, auth, next), {code: 'failed-precondition'});
  await item.set({uid: 'xyz'});
  await target.doc('xyz').set({uid: 'xyz', debtLeft: '10'});
  await assert.rejects(sendClientTransfer(db, auth, next), {code: 'already-exists'});
  assert.equal((await target.doc('xyz').get()).get('debtLeft'), '10');
});
