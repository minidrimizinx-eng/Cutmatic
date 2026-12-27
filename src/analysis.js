const FRAME = 0.08;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const db = value => value > 0 ? 20 * Math.log10(value) : -100;

function defaults(overrides = {}) {
  return {
    silence: true, speech: true, speechThreshold: .4, threshold: -35, minSilence: .5, padding: .08,
    fade: false, fadeThreshold: -28, fadeMin: .4,
    bass: false, bassThreshold: -34, bassMin: .4,
    fast: false, fastSpeed: 1.5, fastMin: .15, fastRegions: [],
    ...overrides
  };
}

function inRegions(t, regions = []) {
  return regions.some(r => t >= r.start && t < r.end);
}

function speechRangesFromFrames(frames = [], duration = Infinity, threshold = .4) {
  const ranges = [], total = Number.isFinite(Number(duration)) ? Math.max(0, Number(duration)) : Infinity;
  let start = null;
  for (let i = 0; i <= frames.length; i++) {
    const frame = frames[i], time = i * FRAME;
    const active = !!frame && time < total && Number(frame.speech) >= Number(threshold);
    if (active && start === null) start = time;
    if (!active && start !== null) {
      const end = Math.min(time, total);
      if (end - start >= .12) ranges.push({ start, end });
      start = null;
    }
  }
  return ranges;
}

function analyzeFrames(frames, duration, options = {}) {
  const opt = defaults(options);
  const total = Math.max(0, Number(duration) || 0);
  const runs = [];
  const push = (start, end, type) => {
    if (end - start >= .08) runs.push({ start, end, type });
  };
  const detect = (test, minimum, type) => {
    let start = null;
    for (let i = 0; i <= frames.length; i++) {
      const time = i * FRAME;
      const f = frames[i];
      const active = !!f && time < total && test(f, i, time);
      if (active && start === null) start = time;
      if (!active && start !== null) {
        const end = Math.min(time, total);
        if (end - start + .0001 >= minimum(start, end)) push(start, end, type);
        start = null;
      }
    }
  };
  if (opt.silence) detect((f, i, t) => f.db <= opt.threshold || (opt.speech && f.speech !== undefined && f.speech < opt.speechThreshold), (s, e) => {
    const fast = opt.fast && inRegions((s + e) / 2, opt.fastRegions);
    return fast ? Math.min(opt.minSilence, opt.fastMin) : opt.minSilence;
  }, 'silence');
  if (opt.fade) detect((f, i) => {
    let peak = -100;
    for (let j = Math.max(0, i - 10); j < Math.max(0, i - 2); j++) peak = Math.max(peak, frames[j].db);
    return f.db <= opt.fadeThreshold && f.db > opt.threshold && peak >= opt.fadeThreshold + 6;
  }, () => opt.fadeMin, 'fade');
  if (opt.bass) detect((f, i) => {
    let peak = -100;
    for (let j = Math.max(0, i - 13); j < Math.max(0, i - 3); j++) peak = Math.max(peak, frames[j].bassDb);
    return f.db > opt.threshold && f.bassDb <= opt.bassThreshold && peak >= opt.bassThreshold + 9;
  }, () => opt.bassMin, 'bass');
  for (const r of runs) r.padding = opt.fast && inRegions((r.start + r.end) / 2, opt.fastRegions) ? 0 : opt.padding;
  const merged = mergeIntervals(runs, opt.padding, total);
  return merged.map((r, i) => ({ ...r, id: `cut-${i + 1}`, enabled: true }));
}

function mergeIntervals(runs, padding = 0, duration = Infinity) {
  const sorted = runs.map(r => { const pad = Math.min(Math.max(0, r.padding ?? padding), Math.max(0, (r.end - r.start - .08) / 2)); return { ...r, start: clamp(r.start + pad, 0, duration), end: clamp(r.end - pad, 0, duration) }; }).sort((a, b) => a.start - b.start);
  const merged = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + .001) {
      prev.end = Math.max(prev.end, r.end);
      if (prev.type !== r.type) prev.type = prev.type === 'manual' ? 'manual' : 'silence';
    } else merged.push({ ...r });
  }
  return merged.filter(r => r.end - r.start >= .08);
}

function activeCuts(cuts, manual = [], duration = Infinity) {
  const ranges = cuts.filter(c => c.enabled !== false).map(c => ({ start: c.start, end: c.end, type: c.type || 'silence' }));
  for (const m of manual) if (m.enabled !== false) ranges.push({ start: m.start, end: m.end, type: 'manual' });
  return mergeIntervals(ranges, 0, duration);
}

function keepSegments(duration, cuts, fastRegions = [], fast = false) {
  const end = Math.max(0, duration || 0);
  const ranges = activeCuts(cuts, [], end);
  const kept = [];
  let pos = 0;
  for (const r of ranges) {
    if (r.start > pos + .01) kept.push({ start: pos, end: r.start, speed: 1 });
    pos = Math.max(pos, r.end);
  }
  if (pos < end - .01) kept.push({ start: pos, end, speed: 1 });
  if (!fast || !fastRegions.length) return kept;
  const split = [];
  for (const segment of kept) {
    let current = segment.start;
    const points = [segment.start, segment.end];
    for (const region of fastRegions) {
      if (region.start > segment.start && region.start < segment.end) points.push(region.start);
      if (region.end > segment.start && region.end < segment.end) points.push(region.end);
    }
    const sorted = [...new Set(points)].sort((a,b) => a-b);
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i], b = sorted[i + 1];
      const region = fastRegions.find(r => (a + b) / 2 >= r.start && (a + b) / 2 < r.end);
      if (b - a > .01) split.push({ start: a, end: b, speed: region ? (region.speed || 1.5) : 1 });
      current = b;
    }
    if (current < segment.end - .01) split.push({ start: current, end: segment.end, speed: 1 });
  }
  return split;
}

function outputDuration(duration, cuts, fastRegions = [], fast = false) {
  return keepSegments(duration, cuts, fastRegions, fast).reduce((n, s) => n + (s.end - s.start) / s.speed, 0);
}

function waveformFromFrames(frames, count = 220) {
  if (!frames.length) return Array.from({length: count}, () => .04);
  return Array.from({length: count}, (_, i) => {
    const a = Math.min(frames.length - 1, Math.floor(i * frames.length / count));
    const b = Math.min(frames.length, Math.max(a + 1, Math.floor((i + 1) * frames.length / count)));
    let peak = 0;
    for (let j = a; j < b; j++) peak = Math.max(peak, frames[j].peak ?? frames[j].rms ?? 0);
    return peak;
  });
}

module.exports = { FRAME, db, clamp, defaults, inRegions, speechRangesFromFrames, analyzeFrames, mergeIntervals, activeCuts, keepSegments, outputDuration, waveformFromFrames };
