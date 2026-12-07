import test from 'node:test';
import assert from 'node:assert/strict';
import {trendWindow} from './src/panel-trend.js';

const step=300_000, hours=4, through=12*3_600_000;
const start=through-hours*3_600_000;
const bar=(index, close='120')=>({
  time:start+index*step, closeTime:start+(index+1)*step-1, open:'100', close,
});
const rows=Array.from({length:49},(_,i)=>bar(i));

test('数据不足时不生成四小时涨跌，小图仍按实际时间定位',()=>{
  const trend=trendWindow(rows.slice(-2),through+1000,hours,step);
  assert.equal(trend.complete,false);
  assert.equal(trend.updating,false);
  assert.ok(Number.isNaN(trend.change));
  assert.equal(trend.start,start);
  assert.equal(trend.segments[0][0].time,through-step);
});

test('区间中间缺线时分段绘制，补齐后显示连续走势和区间涨跌',()=>{
  const broken=trendWindow(rows.toSpliced(20,1),through,hours,step);
  assert.equal(broken.complete,false);
  assert.equal(broken.updating,false);
  assert.equal(broken.segments.length,2);
  assert.equal(broken.segments[1][0].time-broken.segments[0].at(-1).time,step);
  assert.equal(trendWindow(rows.slice(0,-1),through,hours,step).complete,false);
  const full=trendWindow(rows,through,hours,step);
  assert.equal(full.complete,true);
  assert.equal(full.segments.length,1);
  assert.equal(full.change.toFixed(2),'20.00');
});

test('未落在最后一根 K 线的报价不会作为区间终点',()=>{
  const quote=sourceUtcMs=>({quality:'fresh',price:'125',sourceUtcMs});
  assert.equal(trendWindow(rows,through+1000,hours,step,quote(through-1)).change.toFixed(2),'20.00');
  assert.equal(trendWindow(rows,through+1000,hours,step,quote(through+1)).change,25);
});

test('换线时只有当前根缺席，显示更新中并保留连续走势',()=>{
  const closed=rows.slice(0,-1);
  const quote={quality:'fresh',price:'130',sourceUtcMs:through+200};
  const pending=trendWindow(closed,through+300,hours,step,quote);
  assert.equal(pending.updating,true);
  assert.equal(pending.complete,false);
  assert.ok(Number.isNaN(pending.change));
  assert.equal(pending.segments[0].at(-1).price,120);
  const live=trendWindow(rows,through+300,hours,step,quote);
  assert.equal(live.updating,false);
  assert.equal(live.complete,true);
  assert.equal(live.change.toFixed(2),'30.00');
  assert.equal(trendWindow(closed,through+step,hours,step,quote).updating,false);
});

test('只变报价时间时复用走势，变价、失效和换线立即更新',()=>{
  const quote={quality:'fresh',price:'125',sourceUtcMs:through+100};
  const current=trendWindow(rows,through+100,hours,step,quote);
  assert.strictEqual(trendWindow(rows,through+200,hours,step,{...quote,sourceUtcMs:through+200},current),current);
  assert.equal(trendWindow(rows,through,hours,step,{...quote,price:'130'},current).change.toFixed(2),'30.00');
  assert.equal(trendWindow(rows,through,hours,step,{...quote,quality:'stale'},current).change.toFixed(2),'20.00');
  assert.equal(trendWindow(rows,through,hours,step,{...quote,sourceUtcMs:through+step},current).change.toFixed(2),'20.00');
  assert.equal(trendWindow(rows,through+step,hours,step,quote,current).updating,true);
});

test('走势图按尾根的实际收盘时间及补齐后的历史重新计算',()=>{
  const shortTail={...rows.at(-1),closeTime:through+500};
  const broken=[...rows.toSpliced(20,1).slice(0,-1),shortTail];
  const quote={quality:'fresh',price:'125',sourceUtcMs:through+300};
  const segmented=trendWindow(broken,through+300,hours,step,quote);
  const outOfCandle=trendWindow(broken,through+600,hours,step,{...quote,sourceUtcMs:through+600},segmented);
  assert.notStrictEqual(outOfCandle,segmented);
  assert.equal(outOfCandle.segments.at(-1).at(-1).price,120);
  assert.equal(trendWindow(rows,through+300,hours,step,quote,segmented).change,25);
});
