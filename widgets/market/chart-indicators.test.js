import test from 'node:test';
import assert from 'node:assert/strict';
import {emaSeries, indicatorTemplates, rollingBands, chartBands} from './src/chart-indicators.js';

const day = 86400000;
const rows = (...samples) => samples.map(([index, close]) => ({time: index * day, close: String(close)}));

test('EMA 用首个完整周期的均值初始化，再按收盘价递推', () => {
  assert.deepEqual(emaSeries(rows([1, 1], [2, 5], [3, 9], [4, 15], [5, 2]), 3, day),
    [null, null, 5, 10, 6]);
});

test('EMA 在日线缺口后重新累计，补齐缺口后使用完整历史', () => {
  const incomplete = rows([1, 2], [2, 4], [4, 10], [5, 22], [6, 18]);
  assert.deepEqual(emaSeries(incomplete, 2, day), [null, 3, null, 16, 16 + 2 * (2 / 3)]);
  const complete = incomplete.toSpliced(2, 0, ...rows([3, 6]));
  assert.ok(emaSeries(complete, 2, day).slice(1).every(Number.isFinite));
});

test('日线模板包含三组周期，最长 EMA 需要 676 根连续日线', () => {
  const template = indicatorTemplates['ema-three-channels'];
  assert.equal(template.interval, '1d');
  assert.deepEqual(template.channels.map(channel => channel.periods), [[144, 169], [288, 338], [576, 676]]);
  const samples = Array.from({length: 677}, (_, index) => ({time: index * day, close: '8.25'}));
  const values = emaSeries(samples, template.minimumBars, day);
  assert.ok(values.slice(0, 675).every(value => value === null));
  assert.deepEqual(values.slice(675), [8.25, 8.25]);
});

test('均线和布林带在缺口后重新累计，并计入可视范围之前的连续历史', () => {
  const incomplete = Array.from({length: 20}, (_, i) => ({
    time: (i < 10 ? i : i + 1) * day,
    close: i < 10 ? '100' : '200',
  }));
  assert.deepEqual(rollingBands(incomplete, 19, 20, 20, day), [null]);
  assert.deepEqual(rollingBands(incomplete, 19, 20, 20, day, true), [null]);
  const completed = incomplete.toSpliced(10, 0, {time: 10 * day, close: '100'});
  assert.deepEqual(rollingBands(completed, 20, 21, 20, day), [150]);
  assert.deepEqual(rollingBands(completed, 20, 21, 20, day, true), [
    {mean: 150, upper: 250, lower: 50},
  ]);
});

test('均线与布林带复用同一范围，实时收盘价、范围及设置变化后重算', () => {
  const series = Array.from({length: 25}, (_, index) => ({time: index * day, close: '100'}));
  const input = {first: 23, last: 25, interval: day, periods: [5], showBoll: true, close: '100'};
  const original = chartBands(null, series, input);
  assert.strictEqual(chartBands(original, series, {...input}), original);
  assert.deepEqual(original.ma, [[100, 100]]);

  const live = chartBands(original, series, {...input, close: '120'});
  assert.deepEqual(live.ma, [[100, 104]]);
  assert.equal(live.boll.at(-1).mean, 101);
  assert.equal(series.at(-1).close, '100');
  assert.deepEqual(chartBands(live, series, input).ma, original.ma);
  assert.deepEqual(chartBands(live, series, {...input, first: 24}).ma, [[100]]);
  assert.deepEqual(chartBands(live, series, {...input, periods: null, showBoll: false}).boll, []);
  assert.deepEqual(chartBands(live, series, {...input, interval: day * 2}).ma, [[null, null]]);
});

test('同一范围补齐历史缺口后重新计算指标', () => {
  const full = Array.from({length: 25}, (_, index) => ({time: index * day, close: '100'}));
  const missing = full.toSpliced(12, 1);
  const input = {first: 23, last: 24, interval: day, periods: [20], showBoll: true, close: '100'};
  const broken = chartBands(null, missing, input);
  assert.deepEqual(broken.ma, [[null]]);
  assert.deepEqual(broken.boll, [null]);
  const restored = chartBands(broken, full, input);
  assert.deepEqual(restored.ma, [[100]]);
  assert.deepEqual(restored.boll, [{mean: 100, upper: 100, lower: 100}]);
});

test('只有成交量或盘中极值变化时复用指标，范围内的时间或收盘价变化后重算', () => {
  const series = Array.from({length: 25}, (_, index) => ({
    time: index * day, open: '100', close: '100', high: '101', low: '99', volume: '1',
  }));
  const input = {first: 24, last: 25, interval: day, periods: [20], showBoll: true, close: '100'};
  const original = chartBands(null, series, input);
  const updated = series.with(24, {...series[24], high: '105', low: '97', volume: '2'});
  assert.strictEqual(chartBands(original, updated, input), original);
  assert.strictEqual(original.bars, updated);

  const corrections = updated.with(10, {...updated[10], close: '120'});
  const corrected = chartBands(original, corrections, input);
  assert.notStrictEqual(corrected, original);
  assert.deepEqual(corrected.ma, [[101]]);
  assert.equal(corrected.boll[0].mean, 101);
  const revisedTime = corrections.with(10, {...corrections[10], time: 10 * day + 1});
  assert.deepEqual(chartBands(corrected, revisedTime, input).ma, [[null]]);
});
