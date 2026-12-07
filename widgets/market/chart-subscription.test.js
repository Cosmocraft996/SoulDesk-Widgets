import test from 'node:test';
import assert from 'node:assert/strict';
import { maintainChartSubscription, usableMarketQuote } from './src/chart-subscription.js';

test('冷启动目录未就绪时按间隔重试，成功后保留一个报价订阅', async () => {
  const unavailable = new Error('DATA_UNAVAILABLE: 标的不在当前可交易目录，请等待目录刷新');
  const errors = [];
  let attempts = 0, ready = 0;
  const refresh = maintainChartSubscription(async () => {
    attempts++;
    if (attempts < 3) throw unavailable;
  }, error => errors.push(error), () => ready++);

  await refresh(100);
  await refresh(2099);
  assert.equal(attempts, 1);
  await refresh(2100);
  await refresh(4099);
  assert.equal(attempts, 2);
  await refresh(4100);
  await refresh(20_000);
  assert.equal(attempts, 3);
  assert.deepEqual(errors, [unavailable, unavailable]);
  assert.equal(ready, 1);
});

test('宿主请求超时后可重试，成功后停止申请', async () => {
  let attempts = 0;
  const refresh = maintainChartSubscription(async () => {
    if (++attempts===1) throw new Error('宿主请求超时');
  },()=>{},()=>{},true);
  for (const time of [0, 1000, 2000, 20_000]) await refresh(time);
  assert.equal(attempts,2);
});

test('旧宿主无法复用迟到的订阅时，超时后不重复申请', async () => {
  let attempts = 0;
  const refresh = maintainChartSubscription(async () => {
    attempts++;
    throw new Error('宿主请求超时');
  },()=>{},()=>{});
  await refresh(0);
  await refresh(20_000);
  assert.equal(attempts,1);
});

test('宿主快照中断后，报价按快照已有年龄与本地经过时间失效', () => {
  const quote = { quality:'fresh', ageMs:8_000, price:'90' };
  assert.equal(usableMarketQuote(quote,2_000),quote);
  assert.equal(usableMarketQuote(quote,2_001),null);
  assert.equal(usableMarketQuote({...quote,quality:'unavailable'},0),null);
  assert.equal(usableMarketQuote({...quote,ageMs:undefined},0),null);
  assert.equal(usableMarketQuote(undefined,0),null);
});

test('请求仍在等待时合并刷新，永久失败不重复申请订阅', async () => {
  const error = new Error('SESSION_EXPIRED: 请重新加载组件');
  const errors = [];
  const deferred = Promise.withResolvers();
  let attempts = 0, ready = 0;
  const refresh = maintainChartSubscription(() => {
    attempts++;
    return deferred.promise;
  }, failure => errors.push(failure), () => ready++);

  const first = refresh(100);
  await refresh(5_000);
  assert.equal(attempts, 1);
  deferred.reject(error);
  await first;
  await refresh(20_000);
  assert.equal(attempts, 1);
  assert.deepEqual(errors, [error]);
  assert.equal(ready, 0);
});
