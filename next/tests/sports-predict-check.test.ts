import assert from 'node:assert/strict'
import test from 'node:test'
import { Wallet } from 'ethers'
import { identity } from '../sports-arbitrage/predict-check'

test('public addresses cannot be mistaken for signing credentials', () => {
  const account = Wallet.createRandom().address
  const wallet = Wallet.createRandom()
  const env = { PREDICT_FUN_ACCOUNT: account }
  for (const field of ['PREDICT_FUN_PRIVATE_KEY', 'PREDICT_FUN_SIGNER_ADDRESS']) {
    assert.deepEqual(identity({ ...env, [field]: wallet.address }), {
      account,
      signer: wallet.address,
      hasKey: false,
    })
  }
  for (const key of [wallet.privateKey, wallet.privateKey.slice(2)]) {
    assert.deepEqual(identity({ ...env, PREDICT_FUN_PRIVATE_KEY: key }), {
      account,
      signer: wallet.address,
      hasKey: true,
    })
  }
  assert.throws(() => identity({ ...env, PREDICT_FUN_PRIVATE_KEY: 'invalid' }))
})
