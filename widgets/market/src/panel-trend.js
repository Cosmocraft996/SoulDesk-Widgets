function livePrice(tail, quote) {
  return tail&&quote?.quality==='fresh'&&quote.sourceUtcMs>=tail.time&&quote.sourceUtcMs<=tail.closeTime
    ? quote.price : null;
}

export function trendWindow(rows, now, hours, step, quote, previous) {
  // 将区间边界对齐到对应 K 线。盘中报价只覆盖它实际所属的那根线。
  const through=Math.floor(now/step)*step, start=through-hours*3_600_000;
  const end=through+step;
  if (previous?.history===rows&&previous.start===start&&previous.end===end&&previous.step===step&&
      previous.live===livePrice(previous.tail,quote)) return previous;
  const bars=rows.filter(bar=>bar.time>=start&&bar.time<=through);
  const tail=bars.at(-1);
  const live=livePrice(tail,quote);
  const segments=[];
  let previousBar, points;
  for (const bar of bars) {
    if (!previousBar||bar.time-previousBar.time!==step) {
      points=[{time:bar.time,price:Number(bar.open)}];
      segments.push(points);
    }
    points.push({time:bar.time+step,price:Number(bar===tail?(live??bar.close):bar.close)});
    previousBar=bar;
  }
  const continuous=bars[0]?.time===start&&segments.length===1;
  const complete=continuous&&tail?.time===through;
  const updating=continuous&&tail?.time===through-step;
  const change=complete?(segments[0].at(-1).price/segments[0][0].price-1)*100:NaN;
  return {start,end,segments,complete,updating,change,history:rows,step,tail,live};
}
