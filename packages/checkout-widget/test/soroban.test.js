import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { Account, Keypair, Networks, StrKey } from '@stellar/stellar-sdk';
import { PendingTransactionError, buildAtomicPlanTransaction, pollTransaction, preflightPlan, signAndSubmit, submitSponsoredTransaction } from '../src/soroban.js';

const keypair = Keypair.random();
const address = keypair.publicKey();
const networkPassphrase = Networks.TESTNET;
const build = (extra) => buildAtomicPlanTransaction({
  account: new Account(address, '1'), address, merchantAddress: Keypair.random().publicKey(), amount: '100', intervalSeconds: 2592000,
  orbitContractId: StrKey.encodeContract(Buffer.alloc(32, 1)), tokenContractId: StrKey.encodeContract(Buffer.alloc(32, 2)),
  networkPassphrase, ledgerSequence: 1000, ...extra,
});
const wallet = { signTransaction: async (xdr) => ({ signedTxXdr: xdr }) };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('bundles approval and vault creation, with an optional trustline', () => {
  assert.equal(build().operations.length, 2);
  const withTrustline = build({ includeTrustline: true, assetIssuer: Keypair.random().publicKey() });
  assert.deepEqual(withTrustline.operations.map((op) => op.type), ['changeTrust', 'invokeHostFunction', 'invokeHostFunction']);
});

test('polls to success, failure or a pending error carrying the hash', async () => {
  const server = (status) => ({ getTransaction: async () => ({ status }) });
  assert.equal((await pollTransaction(server('SUCCESS'), 'h')).status, 'SUCCESS');
  await assert.rejects(pollTransaction(server('FAILED'), 'h'), /rejected/);
  await assert.rejects(pollTransaction(server('NOT_FOUND'), 'h', { timeoutMs: 0 }),
    (error) => error instanceof PendingTransactionError && error.hash === 'h');
});

test('signs, submits and reports the hash, or rejects a refused submission', async () => {
  const submit = (status, seen = []) => signAndSubmit({
    server: { prepareTransaction: async (tx) => tx, sendTransaction: async () => ({ status, hash: 'h' }) },
    transaction: build(), wallet, address, networkPassphrase, stage: 'vault', onSubmitted: (event) => seen.push(event),
  });
  const seen = [];
  assert.equal(await submit('SUCCESS', seen), 'h');
  assert.deepEqual(seen, [{ stage: 'vault', hash: 'h' }]);
  await assert.rejects(submit('ERROR'), /ERROR/);
});

test('uses the sponsor and falls back to direct submission when it refuses', async () => {
  const server = { sendTransaction: async () => ({ status: 'PENDING', hash: 'direct' }) };
  const submit = () => submitSponsoredTransaction({ server, transaction: build(), apiUrl: 'https://api.test', networkPassphrase });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tx_hash: 'sponsored' }) });
  assert.deepEqual(await submit(), { hash: 'sponsored', sponsored: true });
  globalThis.fetch = async () => ({ ok: false });
  assert.deepEqual(await submit(), { hash: 'direct', sponsored: false });
});

test('preflight requires contract configuration', async () => {
  await assert.rejects(preflightPlan({}), /contract configuration/);
});
