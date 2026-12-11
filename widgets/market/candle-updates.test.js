import assert from 'node:assert/strict';
import test from 'node:test';
import {createCandleUpdates} from './src/candle-updates.js';

test('切换视图后忽略旧结果，隐藏时取消等待且恢复时重新取图',async()=>{
  const pending=new Map(), cancelled=[], received=[];
  const host={request(method,args){
    if (method==='market.cancelCandles') {
      cancelled.push(args);
      return Promise.resolve(null);
    }
    assert.equal(method,'market.nextCandles');
    const response=Promise.withResolvers();
    pending.set(args.id,{...response,views:args.views});
    return response.promise;
  }};
  let views=[{interval:'1m'}];
  const feed=createCandleUpdates(host,{
    read:()=>views,
    apply:(snapshots,requested)=>received.push([snapshots,requested]),
    fail:error=>assert.fail(String(error)),
  });
  feed.restart();
  views=[{interval:'5m'}];
  feed.restart();
  assert.deepEqual(cancelled,[1]);
  pending.get(1).resolve(['old']);
  await Promise.resolve();
  assert.deepEqual(received,[]);
  pending.get(2).resolve(['new']);
  await Promise.resolve();
  assert.deepEqual(received,[[['new'],views]]);
  assert.deepEqual(pending.get(3).views,views);
  views=[];
  feed.stop();
  assert.deepEqual(cancelled,[1,3]);
  pending.get(3).resolve(['hidden']);
  await Promise.resolve();
  assert.equal(pending.size,3);
  assert.equal(received.length,1);
  views=[{interval:'15m'}];
  feed.restart();
  assert.deepEqual(pending.get(4).views,views);
  feed.stop();
  pending.get(4).resolve(null);
});
