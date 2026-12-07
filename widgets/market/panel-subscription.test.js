import test from 'node:test';
import assert from 'node:assert/strict';
import {createPanelSubscription} from './src/panel-subscription.js';

test('确认超时后按间隔重新申请，成功后只保留一次接收',async()=>{
  const errors=[], snapshots=[];
  let attempts=0, receive;
  const subscription=createPanelSubscription(async(_,callback)=>{
    attempts++;
    if (attempts===1) throw Error('宿主请求超时');
    receive=callback;
    return async()=>{};
  },snapshot=>snapshots.push(snapshot),error=>errors.push(error.message),true);
  await subscription.replace(['BTCUSDT'],10);
  await subscription.refresh(2009);
  assert.equal(attempts,1);
  await subscription.refresh(2010);
  receive({quotes:['100']});
  await subscription.refresh(60_000);
  assert.equal(attempts,2);
  assert.deepEqual(errors,['宿主请求超时']);
  assert.deepEqual(snapshots,[{quotes:['100']}]);
});

test('旧宿主超时后不重复建立无法复用的订阅',async()=>{
  let attempts=0;
  const subscription=createPanelSubscription(async()=>{
    attempts++;
    throw Error('宿主请求超时');
  },()=>{},()=>{},false);
  await subscription.replace(['BTCUSDT'],0);
  await subscription.refresh(40_000);
  assert.equal(attempts,1);
});

test('修改自选期间只串行创建订阅，迟到的回执和快照不能覆盖最新自选',async()=>{
  const old=Promise.withResolvers(), events=[], received=[];
  let previousReceive, activeReceive;
  const subscription=createPanelSubscription(async([symbol],receive)=>{
    events.push(`订阅 ${symbol}`);
    if (symbol==='BTCUSDT') { previousReceive=receive; return old.promise; }
    activeReceive=receive;
    return async()=>{events.push(`释放 ${symbol}`);};
  },snapshot=>received.push(snapshot),()=>{},true);
  const pending=subscription.replace(['BTCUSDT'],0);
  await subscription.replace(['SOLUSDT'],1);
  await subscription.replace(['ETHUSDT'],2);
  previousReceive('旧行情');
  assert.deepEqual(events,['订阅 BTCUSDT']);
  old.resolve(async()=>{events.push('释放 BTCUSDT');});
  await pending;
  previousReceive('迟到行情');
  activeReceive('有效行情');
  assert.deepEqual(received,['有效行情']);
  assert.deepEqual(events,['订阅 BTCUSDT','释放 BTCUSDT','订阅 ETHUSDT']);
  await subscription.replace([],3);
  activeReceive('已移除的行情');
  assert.deepEqual(received,['有效行情']);
  assert.deepEqual(events,['订阅 BTCUSDT','释放 BTCUSDT','订阅 ETHUSDT','释放 ETHUSDT']);
});
