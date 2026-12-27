const test = require('node:test');
const assert = require('node:assert/strict');
const { overlayInterval, activeOverlays, applyOverlayCutBehavior } = require('../src/renderer/overlay-utils');
const { speechRangesFromFrames, FRAME } = require('../src/analysis');

const speech = [{ start: 2, end: 4 }, { start: 7, end: 9 }];

test('calcula intervalo manual e respetivo tempo de exibição', () => {
  assert.deepEqual(overlayInterval({ start: 1.5, duration: 2, trigger: 'manual' }, [], 20), { start: 1.5, end: 3.5 });
  assert.equal(overlayInterval({ start: 1, duration: 2, trigger: 'manual', enabled: false }, [], 20), null);
});

test('usa o trecho de fala escolhido e não inventa fala ausente', () => {
  assert.deepEqual(overlayInterval({ trigger: 'speech', speechSegment: 1, duration: 1 }, speech, 20), { start: 7, end: 8 });
  assert.equal(overlayInterval({ trigger: 'speech', speechSegment: 4, duration: 1 }, speech, 20), null);
  assert.equal(activeOverlays([{ id: 'a', trigger: 'speech', speechSegment: 0, duration: 1 }], speech, 2.5, 20).length, 1);
  assert.equal(activeOverlays([{ id: 'a', trigger: 'speech', speechSegment: 0, duration: 1 }], speech, 5, 20).length, 0);
});

test('desativa o corte inteiro quando o overlay o sobrepõe', () => {
  const cuts = [{ id: 'a', start: 1, end: 3, enabled: true }, { id: 'b', start: 5, end: 6, enabled: true }];
  const result = applyOverlayCutBehavior(cuts, [{ trigger: 'manual', start: 2, duration: 1, cutBehavior: 'whole' }], [], 10);
  assert.equal(result[0].enabled, false); assert.equal(result[0].heldByOverlay, true);
  assert.equal(result[1].enabled, true);
});

test('divide somente a região do corte quando essa opção é escolhida', () => {
  const cuts = [{ id: 'a', start: 1, end: 5, enabled: true, type: 'silence' }];
  const result = applyOverlayCutBehavior(cuts, [{ trigger: 'manual', start: 2, duration: 1, cutBehavior: 'region' }], [], 10);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(cut => [cut.start, cut.end]), [[1, 2], [3, 5]]);
});

test('agrupa probabilidade de voz em intervalos de fala', () => {
  const frames = Array.from({ length: 50 }, (_, i) => ({ speech: i >= 5 && i < 10 ? .9 : .1 }));
  const ranges = speechRangesFromFrames(frames, 4, .4);
  assert.equal(ranges.length, 1);
  assert.ok(Math.abs(ranges[0].start - 5 * FRAME) < .001);
  assert.ok(Math.abs(ranges[0].end - 10 * FRAME) < .001);
});
