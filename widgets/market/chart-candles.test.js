import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCandleQuote,confirmedRows,firstMissingCandle,mergeCandle} from './src/chart-candles.js';

const time=1795958760000;
const snapshot={
  time,closeTime:time+59999,open:'59848.30',high:'59856.69',low:'59814.05',close:'59830.82',volume:'1.12'
};
const trade=(price,seconds)=>({price,sourceUtcMs:time+seconds*1000,quality:'fresh'});

test('现货初次推送前，后续报价反弹不抬高同一根线已显示的最低价',()=>{
  let candle=applyCandleQuote(snapshot,trade('59811.58',6));
  assert.equal(candle.low,'59811.58');
  candle=applyCandleQuote(candle,trade('59816.69',8));
  const shown=applyCandleQuote(candle,trade('59816.69',8),{previewClose:true});
  assert.equal(shown.low,'59811.58');
  assert.equal(shown.close,'59816.69');
  assert.equal(candle.close,snapshot.close);
  assert.equal(snapshot.low,'59814.05');
});

test('实时推送和较旧快照交错时保留极值，成交量和收盘预览仍来自当前数据',()=>{
  const withHigh=applyCandleQuote(snapshot,trade('59860.10',3));
  const withLow=applyCandleQuote(withHigh,trade('59811.58',6));
  const stream={...snapshot,open:'59848.30000000',closed:false,close:'59816.69',volume:'1.48'};
  const live=mergeCandle(withLow,stream);
  assert.deepEqual(live,{...stream,high:'59860.10',low:'59811.58'});
  assert.equal(applyCandleQuote(live,trade('59809.00',12),{previewClose:true}),live);

  const delayed=mergeCandle(live,snapshot);
  assert.deepEqual(delayed,{...snapshot,high:'59860.10',low:'59811.58'});
  const corrected=mergeCandle(delayed,{...stream,low:'59806.10',high:'59863.04'});
  assert.equal(corrected.low,'59806.10');
  assert.equal(corrected.high,'59863.04');
});

test('收盘值覆盖临时极值，已收盘行忽略后续未收盘数据和报价',()=>{
  const provisional=applyCandleQuote(snapshot,trade('59700.00',6));
  const final={...snapshot,high:'59863.04',low:'59756.67',close:'59773.17',volume:'43.11152000',closed:true};
  assert.equal(mergeCandle(provisional,final),final);
  assert.equal(mergeCandle(final,snapshot),final);
  assert.equal(applyCandleQuote(final,trade('59600.00',9),{previewClose:true}),final);
});

test('仅接受该周期的新鲜有效报价，跨周期和首笔成交改写占位开盘价时重新计算极值',()=>{
  for (const quote of [trade('1',-1),trade('1',60),{...trade('1',8),quality:'stale'},{...trade('1',8),sourceUtcMs:NaN}]) {
    assert.equal(applyCandleQuote(snapshot,quote,{previewClose:true}),snapshot);
  }
  const next={...snapshot,time:time+60000,closeTime:time+119999};
  assert.equal(applyCandleQuote(next,trade('59811.58',6)),next);
  const placeholder={...snapshot,open:'59700.00',high:'59700.00',low:'59700.00',close:'59700.00',volume:'0'};
  assert.equal(mergeCandle(placeholder,{...snapshot,closed:false}).low,snapshot.low);
});

test('收盘前的 REST 缓存保持未收盘，并继续接受同一周期的更新',()=>{
  const [cached]=confirmedRows([snapshot]);
  const updated={...snapshot,closed:false,low:'59790.20',close:'59799.00'};
  assert.equal(mergeCandle(cached,updated).low,updated.low);
  assert.equal(mergeCandle(cached,updated).close,updated.close);
  assert.equal(confirmedRows([{...snapshot,closed:true}])[0].closed,true);
  assert.equal(confirmedRows([snapshot],true)[0].closed,true);
});

test('补齐分段只跳过连续且收盘已确认的 K 线，空页和部分页保留缺口',()=>{
  const step=60_000;
  const candle=(n,closed)=>({...snapshot,time:time+n*step,closeTime:time+(n+1)*step-1,closed});
  assert.equal(firstMissingCandle([],time,time+3*step,step),time);
  assert.equal(firstMissingCandle([candle(0,true),candle(2,true)],time,time+3*step,step),time+step);
  assert.equal(firstMissingCandle([candle(0,true),candle(1,false),candle(2,true)],time,time+3*step,step),time+step);
  assert.equal(firstMissingCandle([candle(0,true),candle(1,true),candle(2,true),candle(3,true)],time,time+3*step,step),null);
});
