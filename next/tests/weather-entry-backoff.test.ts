import test from 'node:test'
import assert from 'node:assert/strict'
import {requestBackoffUntil} from '../weather-entry/request-backoff'

test('price, bid and spread rejections add no delay before an immediately recovered quote',()=>{
 for(const reason of ['ask_above_cap','bid_at_or_below_60','spread_above_cap','history_no_longer_qualified'])
  assert.equal(requestBackoffUntil('pre_submit',{reason},100),undefined)
 assert.equal(requestBackoffUntil('first_touch',{reason:'qualified'},101),undefined)
 assert.equal(requestBackoffUntil('execution_skipped',{stage:'pre_submit',retryablePreSubmit:true,retryNotBefore:100},100),undefined)
 assert.equal(requestBackoffUntil('order_not_sent',{stage:'submit',errorCategory:'market_stream_changed'},100),undefined)
})
test('only transient request failure waits; explicit retry-after wins over minimum backoff',()=>{
 assert.equal(requestBackoffUntil('execution_skipped',{stage:'gamma_read',retryablePreSubmit:true},100),1100)
 assert.equal(requestBackoffUntil('execution_skipped',{stage:'final_book_read',retryablePreSubmit:true,httpStatus:429,retryNotBefore:6100},100),6100)
 assert.equal(requestBackoffUntil('execution_skipped',{stage:'gamma_read',retryablePreSubmit:false},100),undefined)
 assert.equal(requestBackoffUntil('execution_skipped',{stage:'execution_warm',retryablePreSubmit:true,retryNotBefore:NaN},100),1100)
})
