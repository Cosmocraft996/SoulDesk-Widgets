import {comparePrice} from './price.js';

function preserveCandleExtremes(candle, high, low) {
  const nextHigh=comparePrice(high,candle.high)>0?high:candle.high;
  const nextLow=comparePrice(low,candle.low)<0?low:candle.low;
  return nextHigh===candle.high&&nextLow===candle.low?candle:{...candle,high:nextHigh,low:nextLow};
}

export function mergeCandle(previous,candle) {
  if (candle.closed===true) return candle;
  if (previous.closed===true) return previous;
  // 空周期的占位开盘价可能在首笔成交时改变。
  if (comparePrice(previous.open,candle.open)!==0) return candle;
  return preserveCandleExtremes(candle,previous.high,previous.low);
}

export function applyCandleQuote(candle,quote,{previewClose=false}={}) {
  if (!candle||typeof candle.closed==='boolean'||quote?.quality!=='fresh'
    ||!Number.isFinite(quote.sourceUtcMs)||quote.sourceUtcMs<candle.time||quote.sourceUtcMs>candle.closeTime) return candle;
  const next=preserveCandleExtremes(candle,quote.price,quote.price);
  return previewClose?{...next,close:quote.price}:next;
}
