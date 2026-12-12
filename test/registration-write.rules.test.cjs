const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {initializeTestEnvironment, assertFails} = require('@firebase/rules-unit-testing');
const {doc, setDoc, getDoc, writeBatch} = require('firebase/firestore');
let env;
before(async () => {
  env = await initializeTestEnvironment({projectId: 'demo-kank-registration', firestore: {
    rules: fs.readFileSync('firestore.rules', 'utf8'),
  }});
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users/owner'), {uid:'owner', firstName:'Test site', admin:'false'});
    for (const id of ['success','denied']) {
      await setDoc(doc(db, `users/owner/clients/${id}`), {
        uid:id, savings:'20000', debtCycle:'1', savingsPayments:{old:'20000'}, previousPayments:{old:'5000'},
      });
    }
  });
});
after(async () => { await env?.cleanup(); });

test('cycle merge and complete savings-map replacement commit together under production rules', async () => {
  const db=env.authenticatedContext('owner').firestore();
  const ref=doc(db,'users/owner/clients/success');
  const batch=writeBatch(db);
  batch.set(ref,{debtCycle:'2', savings:'35000', requestStatus:'pending'},{merge:true});
  batch.update(ref,{savingsPayments:{today:'15000'}});
  await batch.commit();
  const saved=(await getDoc(ref)).data();
  assert.equal(saved.debtCycle,'2');
  assert.equal(saved.savings,'35000');
  assert.deepEqual(saved.savingsPayments,{today:'15000'});
  assert.deepEqual(saved.previousPayments,{old:'5000'});
});

test('a denied companion write leaves the original client unchanged', async () => {
  const db=env.authenticatedContext('owner').firestore();
  const ref=doc(db,'users/owner/clients/denied');
  const batch=writeBatch(db);
  batch.set(ref,{debtCycle:'2', savings:'35000'},{merge:true});
  batch.update(ref,{savingsPayments:{today:'15000'}});
  batch.set(doc(db,'users/owner/firestoreV2Months/forbidden'),{forged:true});
  await assertFails(batch.commit());
  const saved=(await getDoc(ref)).data();
  assert.equal(saved.debtCycle,'1');
  assert.equal(saved.savings,'20000');
  assert.deepEqual(saved.savingsPayments,{old:'20000'});
});
