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

export function candleGap(rows,step) {
  for (let index=1;index<rows.length;index++) {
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

export function firstMissingCandle(rows,start,end,step) {
  let expected=start;
  for (const row of rows) {
    if (row.time<expected) continue;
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
