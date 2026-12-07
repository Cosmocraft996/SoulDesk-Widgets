import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasContext, chartRuleRows, chartRuleLevels, sameChartRuleLevels } from './src/market-ui.js';

const ruleEntry = (id, priceKind = 'last', rule = {}, state = {}) => ({
  rule: { id, key: { priceKind }, direction: 'up', threshold: '100.00', enabled: true, revision: 1, ...rule },
  state: { pending: false, completed: false, ...state },
});

test('警报仅更新版本或内部进度时，列表和警报线保持相同', () => {
  const before = [ruleEntry('last'), ruleEntry('mark', 'mark')];
  const after = [ruleEntry('last', 'last', { revision: 2, name: '新名称' }, { lastPrice: '99' }), before[1]];
  assert.deepEqual(chartRuleRows(after), chartRuleRows(before));
  assert.ok(sameChartRuleLevels(chartRuleLevels(before, 'last'), chartRuleLevels(after, 'last')));
  assert.equal(chartRuleLevels(after, 'last')[0].revision, 2);
});

test('警报列表状态、价格来源和图上警报线分别按变化更新', () => {
  const before = [ruleEntry('last'), ruleEntry('mark', 'mark')];
  const levels = chartRuleLevels(before, 'last');
  const cooldown = [ruleEntry('last', 'last', {}, { pending: true }), before[1]];
  assert.equal(chartRuleRows(cooldown)[0].status, '冷却中待复核');
  assert.ok(sameChartRuleLevels(levels, chartRuleLevels(cooldown, 'last')));

  const otherPriceSource = [before[0], ruleEntry('mark', 'mark', { threshold: '101' })];
  assert.equal(chartRuleRows(otherPriceSource)[1].price, '≥ 101');
  assert.ok(sameChartRuleLevels(levels, chartRuleLevels(otherPriceSource, 'last')));
  assert.ok(!sameChartRuleLevels(chartRuleLevels(before, 'mark'), chartRuleLevels(otherPriceSource, 'mark')));

  for (const changed of [
    ruleEntry('last', 'last', { threshold: '101' }),
    ruleEntry('last', 'last', { enabled: false }),
    ruleEntry('last', 'last', {}, { completed: true }),
    ruleEntry('replacement'),
  ]) {
    assert.ok(!sameChartRuleLevels(levels, chartRuleLevels([changed], 'last')));
  }
  assert.ok(!sameChartRuleLevels(levels, chartRuleLevels([], 'last')));
});

test('画布仅在像素尺寸变化时写宽高，每帧从清空状态应用缩放', t => {
  const oldRatio = Object.getOwnPropertyDescriptor(globalThis, 'devicePixelRatio');
  Object.defineProperty(globalThis, 'devicePixelRatio', { configurable: true, writable: true, value: 1 });
  t.after(() => {
    if (oldRatio) Object.defineProperty(globalThis, 'devicePixelRatio', oldRatio);
    else delete globalThis.devicePixelRatio;
  });
  let width = 120, height = 80;
  let pixelWidth = 300, pixelHeight = 150, scale = 1;
  const writes = [];
  const reset = t.mock.fn(() => { scale = 1; });
  const ctx = { reset, scale: ratio => { scale *= ratio; } };
  const canvas = {
    get width() { return pixelWidth; },
    set width(value) { writes.push(['width', value]); pixelWidth = value; scale = 1; },
    get height() { return pixelHeight; },
    set height(value) { writes.push(['height', value]); pixelHeight = value; scale = 1; },
    getBoundingClientRect: () => ({ width, height }),
    getContext: () => ctx,
  };

  assert.deepEqual(canvasContext(canvas), { ctx, width, height });
  assert.deepEqual(writes.splice(0), [['width', 120], ['height', 80]]);
  canvasContext(canvas);
  assert.deepEqual(writes, []);
  assert.equal(reset.mock.callCount(), 1);

  globalThis.devicePixelRatio = 1.5;
  canvasContext(canvas);
  assert.deepEqual(writes.splice(0), [['width', 180], ['height', 120]]);
  canvasContext(canvas);
  assert.equal(scale, 1.5);
  assert.deepEqual(writes, []);

  width = 140;
  canvasContext(canvas);
  assert.deepEqual(writes.splice(0), [['width', 210]]);
  height = 0;
  assert.equal(canvasContext(canvas), null);
  assert.deepEqual(writes, []);
});
