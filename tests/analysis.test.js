const test = require('node:test');
const assert = require('node:assert/strict');
const { FRAME, analyzeFrames, activeCuts, keepSegments, outputDuration, waveformFromFrames } = require('../src/analysis');
const frame = (db = -15, bassDb = -20) => ({ db, bassDb, rms: Math.pow(10, db / 20) });
const frames = (duration, silent = []) => Array.from({length: Math.ceil(duration / FRAME)}, (_, i) => frame(silent.some(([a,b]) => i*FRAME >= a && i*FRAME < b) ? -65 : -15));

test('detecta silêncio com duração mínima e margem', () => {
  const cuts = analyzeFrames(frames(10, [[2,3],[6,6.2]]), 10, { threshold: -35, minSilence: .35, padding: .08 });
  assert.equal(cuts.length, 1); assert.equal(cuts[0].type, 'silence');
  assert.ok(cuts[0].start > 2 && cuts[0].start < 2.2); assert.ok(cuts[0].end > 2.8 && cuts[0].end < 3);
});
test('cortes rápidos detectam pausas menores apenas na seleção', () => {
  const list = frames(10, [[2,2.24],[6,6.24]]);
  const cuts = analyzeFrames(list, 10, { minSilence: .35, padding: 0, fast: true, fastRegions: [{start: 1, end: 3, speed: 1.5}] });
  assert.equal(cuts.length, 1); assert.ok(cuts[0].start >= 1.99 && cuts[0].start < 2.1);
});
test('queda de volume só corta após um nível mais alto', () => {
  const list = Array.from({length: 75}, (_, i) => frame(i < 25 ? -15 : -30, -20));
  const cuts = analyzeFrames(list, 6, { silence: false, fade: true, fadeThreshold: -28, fadeMin: .4, padding: 0 });
  assert.equal(cuts.length, 1); assert.equal(cuts[0].type, 'fade');
});
test('queda de grave exige energia grave anterior', () => {
  const list = Array.from({length: 75}, (_, i) => frame(-15, i < 25 ? -18 : -45));
  const cuts = analyzeFrames(list, 6, { silence: false, bass: true, bassThreshold: -34, bassMin: .4, padding: 0 });
  assert.equal(cuts.length, 1); assert.equal(cuts[0].type, 'bass');
});
test('cortes desativados são restaurados e cortes manuais se somam', () => {
  const ranges = activeCuts([{start: 2, end: 3, enabled: false}, {start: 4, end: 5, enabled: true}], [{start: 6, end: 7, enabled: true}], 10);
  assert.deepEqual(ranges, [{start: 4, end: 5, type: 'silence'}, {start: 6, end: 7, type: 'manual'}]);
});
test('velocidade afeta somente a seleção e respeita cortes', () => {
  const ranges = [{start: 3, end: 4, enabled: true}];
  const segments = keepSegments(10, ranges, [{start: 1, end: 5, speed: 2}], true);
  assert.deepEqual(segments, [{start: 0, end: 1, speed: 1}, {start: 1, end: 3, speed: 2}, {start: 4, end: 5, speed: 2}, {start: 5, end: 10, speed: 1}]);
  assert.equal(outputDuration(10, ranges, [{start: 1, end: 5, speed: 2}], true), 7.5);
});
test('waveform tem tamanho fixo e trata áudio vazio', () => {
  assert.equal(waveformFromFrames(frames(10), 220).length, 220);
  assert.equal(waveformFromFrames([], 220).length, 220);
  assert.equal(waveformFromFrames([{ rms: .1, peak: .8 }], 1)[0], .8);
});
