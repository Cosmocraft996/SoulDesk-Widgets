import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCandleQuote,candleGap,confirmedRows,firstMissingCandle,gapHistoryRetryAt,initialHistoryRetryAt,mergeCandle,mergeRows,updateCandleWindow} from './src/chart-candles.js';

const time=1795958760000;
const snapshot={
  time,closeTime:time+59999,open:'59848.30',high:'59856.69',low:'59814.05',close:'59830.82',volume:'1.12'
};
const trade=(price,seconds)=>({price,sourceUtcMs:time+seconds*1000,quality:'fresh'});

test('小图尾段更新保留仍在窗口内的历史并处理回补、裁剪与全量替换',()=>{
  const existing=[{time:1},{time:3},{time:4,close:'100'}];
  const updated=updateCandleWindow(existing,[{time:2},{time:3},{time:4,close:'101'}],2);
  assert.deepEqual(updated,[{time:2},{time:3},{time:4,close:'101'}]);
  assert.deepEqual(updateCandleWindow(updated,[{time:5}],3),[{time:3},{time:4,close:'101'},{time:5}]);
  assert.deepEqual(updateCandleWindow(updated,[],4),[{time:4,close:'101'}]);
  assert.equal(updateCandleWindow(updated,null,null),updated);
  const replacement=[{time:7},{time:8}];
  assert.equal(updateCandleWindow(updated,replacement,null),replacement);
});

test('缺口补齐短重试，已知限流等待遵守服务端建议',()=>{
  const now=1_000;
  assert.equal(gapHistoryRetryAt(new Error('DATA_UNAVAILABLE: 图表请求超时'),301_000,now),11_000);
  assert.equal(gapHistoryRetryAt('上次查询失败',61_000,now),11_000);
  assert.equal(gapHistoryRetryAt('RATE_LIMITED: 币安行情限流，约 130 秒后重试',61_000,now),131_000);
  assert.equal(gapHistoryRetryAt('HTTP 418',61_000,now),121_000);
  assert.equal(gapHistoryRetryAt('HTTP 429',301_000,now),301_000);
});

test('相同 K 线保留序列缓存，字段变化和正式收盘仍替换序列',()=>{
  const live={...snapshot,closed:false};
  const existing=[live];
  assert.equal(mergeRows(existing,[{...live}]),existing);
  const updated=mergeRows(existing,[{...live,volume:'1.13'}]);
  assert.notEqual(updated,existing);
  assert.equal(updated[0].volume,'1.13');
  const settled=mergeRows(updated,[{...updated[0],closed:true}]);
  assert.equal(settled[0].closed,true);
  assert.equal(mergeRows(settled,[live]),settled);
  assert.equal(mergeRows(settled,[{...settled[0]}]),settled);
});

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
  assert.equal(delayed,live);
  const corrected=mergeCandle(delayed,{...stream,low:'59806.10',high:'59863.04'});
  assert.equal(corrected.low,'59806.10');
  assert.equal(corrected.high,'59863.04');
});

test('最新 REST 成交量和收盘价不会被上一次推送覆盖，收盘后仍以最终值为准',()=>{
  const previous={...snapshot,closed:false};
  const latest={...snapshot,high:'59890',close:'59885',volume:'2.50'};
  const rest=mergeCandle(previous,latest);
  assert.equal(mergeCandle(rest,previous),latest);
  const final={...latest,close:'59889',volume:'3',closed:true};
  assert.equal(mergeCandle(rest,final),final);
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

test('冷启动只看到旧缓存和最新页时，识别中间缺失的完整 K 线',()=>{
  const step=60_000;
  const candle=(n,closed=true)=>({...snapshot,time:time+n*step,closeTime:time+(n+1)*step-1,closed});
  assert.deepEqual(candleGap([candle(0),candle(1),candle(102),candle(103,false)],step),{
    start:time+2*step,end:time+102*step
  });
  assert.deepEqual(candleGap([candle(0),candle(1,false),candle(2,false)],step),{
    start:time+step,end:time+step
  });
  assert.equal(candleGap([candle(0),candle(1),candle(2,false)],step),null);
});

test('实时批次即使带着上次收到的旧线，仍识别中间两根和未确认的上一根',()=>{
  const step=60_000;
  const candle=(offset,closed)=>({...snapshot,time:time+offset*step,closeTime:time+(offset+1)*step-1,closed});
  const earlier=candle(-120,true);
  const live=candle(0,true);
  assert.deepEqual(candleGap(mergeRows([earlier,live],[live,candle(3,false)]),step,1),{
    start:time+step,end:time+2*step
  });
  assert.deepEqual(candleGap(mergeRows([earlier,candle(0,false)],[candle(1,false)]),step,1),{
    start:time,end:time
  });
  assert.equal(candleGap([earlier,live,candle(1,false)],step,1),null);
});

test('首屏历史在目录未就绪时提前重试，币安限流时保留正常等待',()=>{
  const due=61_000;
  assert.equal(initialHistoryRetryAt(new Error('DATA_UNAVAILABLE: 目录尚未确认该标的'),due,1000),3000);
  assert.equal(initialHistoryRetryAt('DATA_UNAVAILABLE: 图表请求超时',due,1000),3000);
  assert.equal(initialHistoryRetryAt('RATE_LIMITED: 币安行情限流',due,1000),due);
});
