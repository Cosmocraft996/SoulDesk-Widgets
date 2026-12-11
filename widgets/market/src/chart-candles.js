import {comparePrice} from './price.js';

function preserveCandleExtremes(candle, high, low) {
  const nextHigh=comparePrice(high,candle.high)>0?high:candle.high;
  const nextLow=comparePrice(low,candle.low)<0?low:candle.low;
  return nextHigh===candle.high&&nextLow===candle.low?candle:{...candle,high:nextHigh,low:nextLow};
}

export function mergeCandle(previous,candle) {
  if (candle.closed===true) return candle;
  if (previous.closed===true) return previous;
  // 成交量在同一根未收盘 K 线上累计，较小的成交量说明该快照更早。
  if (previous.volume!=null&&candle.volume!=null) {
    const oldZero=/^0+(\.0+)?$/.test(previous.volume);
    const newZero=/^0+(\.0+)?$/.test(candle.volume);
    if (!oldZero&&(newZero||comparePrice(previous.volume,candle.volume)>0)) {
      if (comparePrice(previous.open,candle.open)!==0) return previous;
      return preserveCandleExtremes(previous,candle.high,candle.low);
    }
  }
  // 空周期的占位开盘价可能在首笔成交时改变。
  if (comparePrice(previous.open,candle.open)!==0) return candle;
  return preserveCandleExtremes(candle,previous.high,previous.low);
}

export function firstAt(rows,time) {
  let left=0, right=rows.length;
  while (left<right) {
    const mid=Math.floor((left+right)/2);
    if (rows[mid].time<time) left=mid+1; else right=mid;
  }
  return left;
}

export function updateCandleWindow(current, rows, windowStart) {
  if (!rows) return current;
  if (windowStart==null) return rows;
  const begin=firstAt(current,windowStart);
  const end=rows.length?firstAt(current,rows[0].time):current.length;
  if (begin>=end) return rows;
  if (!rows.length&&begin===0) return current;
  return current.slice(begin,end).concat(rows);
}

export function mergeRows(existing,incoming,keepExisting=false) {
  if (!incoming.length) return existing;
  const start=firstAt(existing,incoming[0].time), end=firstAt(existing,incoming.at(-1).time+1);
  const byTime=new Map(existing.slice(start,end).map(row=>[row.time,row]));
  let changed=false;
  for (const row of incoming) {
    const previous=byTime.get(row.time);
    if (previous?.closed===true&&row.closed!==true) continue;
    if (keepExisting&&previous&&(previous.closed===true||row.closed!==true)) continue;
    // 未收盘快照与推送可能交错，同一根线已观测的极值需要保留。
    const next=previous?.open!==undefined&&row.open!==undefined?mergeCandle(previous,row):row;
    if (previous===next) continue;
    const fields=Object.keys(next);
    if (previous&&fields.length===Object.keys(previous).length&&fields.every(key=>Object.hasOwn(previous,key)&&next[key]===previous[key])) continue;
    byTime.set(row.time,next);
    changed=true;
  }
  if (!changed) return existing;
  return existing.slice(0,start).concat([...byTime.values()].sort((a,b)=>a.time-b.time),existing.slice(end));
}

export function candleGap(rows,step,from=0) {
  for (let index=from+1;index<rows.length;index++) {
    const previous=rows[index-1], next=rows[index];
    if (next.time>previous.time+step||previous.closed!==true) {
      return {start:previous.time+(previous.closed===true?step:0),end:rows.at(-1).time-step};
    }
  }
  return null;
}

export function initialHistoryRetryAt(error,due,now=Date.now()) {
  return (error?.message??String(error)).startsWith('DATA_UNAVAILABLE:')?Math.min(due,now+2000):due;
}

export function historyRateLimited(error) {
  return /RATE_LIMITED\b|HTTP\s+(?:429|418)\b/i.test(error?.message??error??'');
}

export function gapHistoryRetryAt(error,due,now=Date.now()) {
  if (!historyRateLimited(error)) return now+10_000;
  const detail=error?.message??String(error);
  const seconds=Number(detail.match(/(\d+)\s*秒后重试/)?.[1]);
  if (Number.isSafeInteger(seconds)&&seconds>0) return now+seconds*1000;
  return Math.max(due,now+(/HTTP\s+418\b/i.test(detail)?120_000:60_000));
}

export function firstMissingCandle(rows,start,end,step) {
  let expected=start;
  for (let index=firstAt(rows,start);index<rows.length;index++) {
    const row=rows[index];
    if (expected>end||row.time!==expected||row.closed!==true) break;
    expected+=step;
  }
  return expected<=end?expected:null;
}

export function confirmedRows(rows,settledCache=false) {
  return rows.map((row,index)=>settledCache||rows[index+1]?.time>row.closeTime
    ? {...row,closed:true}:row);
}

export function applyCandleQuote(candle,quote,{previewClose=false}={}) {
  if (!candle||typeof candle.closed==='boolean'||quote?.quality!=='fresh'
    ||!Number.isFinite(quote.sourceUtcMs)||quote.sourceUtcMs<candle.time||quote.sourceUtcMs>candle.closeTime) return candle;
  const next=preserveCandleExtremes(candle,quote.price,quote.price);
  return previewClose?{...next,close:quote.price}:next;
}
