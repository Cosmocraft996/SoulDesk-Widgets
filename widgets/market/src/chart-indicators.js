export const indicatorTemplates = {
  'ema-three-channels': {
    name: 'EMA 三通道',
    interval: '1d',
    minimumBars: 676,
    description: '所有标的均可使用，适合观察日线历史充足的标的，原例为纳斯达克 100 和 QQQ。用于观察长期趋势，以及回撤触及或跌破哪一组 EMA 通道。',
    channels: [
      { periods: [144, 169], color: '#85aaff' },
      { periods: [288, 338], color: '#54cbb7' },
      { periods: [576, 676], color: '#ff827c' },
    ],
  },
};

export function emaSeries(rows, length, interval) {
  const weight = 2 / (length + 1);
  let priorTime, count = 0, sum = 0, average = null;
  return rows.map(row => {
    if (row.time - priorTime !== interval) {
      count = 0;
      sum = 0;
      average = null;
    }
    priorTime = row.time;
    const close = Number(row.close);
    if (count < length) {
      sum += close;
      count++;
      // 用首段完整日线的简单均值初始化，缺口后的日线重新累计。
      if (count === length) average = sum / length;
    } else {
      average += (close - average) * weight;
    }
    return average;
  });
}

export function rollingBands(rows, first, last, length, interval, deviations=false) {
  let runStart=0;
  const values=[];
  for (let i=0;i<last;i++) {
    if (i>0&&rows[i].time-rows[i-1].time!==interval) runStart=i;
    if (i<first) continue;
    if (i-runStart+1<length) {
      values.push(null);
      continue;
    }
    const closes=rows.slice(i-length+1,i+1).map(row=>Number(row.close));
    const mean=closes.reduce((sum,close)=>sum+close,0)/length;
    if (!deviations) values.push(mean);
    else {
      const variance=closes.reduce((sum,close)=>sum+(close-mean)**2,0)/length;
      const spread=2*Math.sqrt(variance);
      values.push({mean,upper:mean+spread,lower:mean-spread});
    }
  }
  return values;
}

function sameBandRows(previous, bars, first, last) {
  for (let index=first;index<last;index++) {
    const before=previous[index], after=bars[index];
    if (before!==after&&(before.time!==after.time||before.close!==after.close)) return false;
  }
  return true;
}

export function chartBands(previous, bars, {first,last,interval,periods,showBoll,close}) {
  const sameRange=previous&&previous.first===first&&previous.last===last&&previous.interval===interval&&
    previous.periods===periods&&previous.showBoll===showBoll&&previous.close===close;
  if (sameRange&&previous.bars===bars) return previous;
  const warmup=Math.max(0,first-Math.max(20,...(periods??[]))+1);
  if (sameRange&&sameBandRows(previous.bars,bars,warmup,last)) {
    // 成交量和盘中极值仍用于绘图。均线与布林带只依赖时间和收盘价。
    previous.bars=bars;
    return previous;
  }
  const data=bars.slice(warmup,last), start=first-warmup, end=data.length;
  if (end&&close!==undefined&&close!==data[end-1].close) data[end-1]={...data[end-1],close};
  const ma=periods?.map(length=>rollingBands(data,start,end,length,interval))??[];
  const boll=showBoll?rollingBands(data,start,end,20,interval,true):[];
  return {bars,first,last,interval,periods,showBoll,close,ma,boll};
}
