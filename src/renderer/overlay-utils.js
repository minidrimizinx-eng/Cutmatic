(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OverlayUtils = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
  const overlaps = (a, b) => !!a && !!b && a.start < b.end - .0001 && a.end > b.start + .0001;
  const finite = value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;

  function boundedInterval(start, end, videoDuration) {
    const total = finite(videoDuration);
    const maximum = total === null ? Infinity : Math.max(0, total);
    const a = clamp(start, 0, maximum), b = clamp(end, 0, maximum);
    return b > a + .000001 ? { start: a, end: b } : null;
  }

  function manualInterval(overlay, videoDuration) {
    const start = finite(overlay.start);
    if (start === null) return null;
    const duration = finite(overlay.duration);
    const length = duration === null ? 1 : Math.max(.1, duration);
    return boundedInterval(start, start + length, videoDuration);
  }

  function speechInterval(overlay, speechRanges, videoDuration) {
    const index = Math.max(0, Math.floor(Number(overlay.speechSegment) || 0));
    const range = speechRanges[index];
    if (!range) return null;
    const rangeStart = finite(range.start), rangeEnd = finite(range.end);
    if (rangeStart === null || rangeEnd === null || rangeEnd <= rangeStart) return null;
    const configuredDuration = finite(overlay.speechDuration);
    const legacyDuration = overlay.trigger === 'speech' ? finite(overlay.duration) : null;
    // A detected speech range is a boundary, not a source of extra display time.
    // In combined mode the manual duration remains independent; older speech
    // overlays keep their original duration as a backwards-compatible fallback.
    const duration = configuredDuration !== null ? configuredDuration : legacyDuration;
    const length = duration === null ? rangeEnd - rangeStart : Math.max(.1, duration);
    return boundedInterval(rangeStart, Math.min(rangeEnd, rangeStart + length), videoDuration);
  }

  function mergeIntervals(intervals) {
    const sorted = intervals.filter(Boolean).map(interval => ({ start: interval.start, end: interval.end })).sort((a, b) => a.start - b.start);
    const merged = [];
    for (const interval of sorted) {
      const previous = merged[merged.length - 1];
      if (previous && interval.start <= previous.end + .0001) previous.end = Math.max(previous.end, interval.end);
      else merged.push(interval);
    }
    return merged;
  }

  // `speechAll` replicates the image on every detected speech range; each
  // interval stays bounded by its own range and by the configured duration.
  function allSpeechIntervals(overlay, speechRanges, videoDuration) {
    return (Array.isArray(speechRanges) ? speechRanges : [])
      .map((_, index) => speechInterval({ ...overlay, speechSegment: index }, speechRanges, videoDuration))
      .filter(Boolean);
  }

  // All trigger modes produce intervals in the original video timeline. `both`
  // keeps the two user-selected triggers: the manual phrase time and the chosen
  // detected-speech range(s). No speech is transcribed or inferred here.
  function overlayIntervals(overlay, speechRanges = [], videoDuration = Infinity) {
    if (!overlay || overlay.enabled === false) return [];
    const trigger = ['manual', 'speech', 'both'].includes(overlay.trigger) ? overlay.trigger : 'manual';
    if (trigger === 'manual') {
      const manual = manualInterval(overlay, videoDuration);
      return manual ? [manual] : [];
    }
    const speech = overlay.speechAll ? allSpeechIntervals(overlay, speechRanges, videoDuration) : [speechInterval(overlay, speechRanges, videoDuration)].filter(Boolean);
    if (trigger === 'speech') return mergeIntervals(speech);
    const manual = manualInterval(overlay, videoDuration);
    return mergeIntervals([manual, ...speech].filter(Boolean));
  }

  // Kept as a compatibility helper for callers that need the first interval.
  function overlayInterval(overlay, speechRanges = [], videoDuration = Infinity) {
    return overlayIntervals(overlay, speechRanges, videoDuration)[0] || null;
  }

  function activeOverlays(overlays = [], speechRanges = [], time = 0, videoDuration = Infinity) {
    const at = Number(time) || 0;
    return overlays.filter(overlay => overlay && overlay.enabled !== false).map(overlay => {
      const intervals = overlayIntervals(overlay, speechRanges, videoDuration);
      const interval = intervals.find(item => at >= item.start && at < item.end);
      return interval ? { ...overlay, interval, intervals } : null;
    }).filter(Boolean);
  }

  function applyOverlayCutBehavior(cuts = [], overlays = [], speechRanges = [], videoDuration = Infinity) {
    let result = cuts.map(cut => ({ ...cut }));
    for (const overlay of overlays) {
      if (!overlay || overlay.enabled === false || overlay.cutBehavior === 'keep') continue;
      for (const interval of overlayIntervals(overlay, speechRanges, videoDuration)) {
        if (overlay.cutBehavior === 'whole') {
          result = result.map(cut => overlaps(cut, interval) && cut.enabled !== false
            ? { ...cut, enabled: false, heldByOverlay: true }
            : cut);
        } else if (overlay.cutBehavior === 'region') {
          result = result.flatMap(cut => {
            if (cut.enabled === false || !overlaps(cut, interval)) return [cut];
            const pieces = [];
            if (cut.start < interval.start - .0001) pieces.push({ ...cut, id: `${cut.id}-region-a`, end: Math.min(cut.end, interval.start) });
            if (cut.end > interval.end + .0001) pieces.push({ ...cut, id: `${cut.id}-region-b`, start: Math.max(cut.start, interval.end) });
            return pieces;
          });
        }
      }
    }
    return result;
  }

  // Layer order for preview and export. `tracks` is stored top lane first, so
  // the bottom-to-top compositing order reverses it. Hidden lanes are skipped
  // entirely; overlays without a valid track stay on top so nothing disappears.
  function orderedOverlays(overlays = [], tracks = []) {
    const known = new Set(tracks.map(track => track && track.id));
    const visible = [...tracks].filter(track => track && !track.hidden);
    const bottomToTop = visible.reverse().flatMap(track => overlays.filter(overlay => overlay && overlay.trackId === track.id));
    return bottomToTop.concat(overlays.filter(overlay => overlay && (!overlay.trackId || !known.has(overlay.trackId))));
  }

  // Convert an original-timeline interval to the concatenated output timeline.
  // This is the single source of truth used by the MP4 exporter after cuts and
  // speed changes have been applied.
  function mapIntervalToSegments(interval, segments = []) {
    if (!interval || !Number.isFinite(Number(interval.start)) || !Number.isFinite(Number(interval.end))) return [];
    const start = Math.max(0, Number(interval.start)), end = Math.max(start, Number(interval.end));
    if (end <= start) return [];
    let offset = 0;
    const mapped = [];
    for (const segment of segments) {
      const segmentStart = Math.max(0, Number(segment.start) || 0);
      const segmentEnd = Math.max(segmentStart, Number(segment.end) || 0);
      const speed = Math.max(.5, Math.min(2, Number(segment.speed) || 1));
      const from = Math.max(start, segmentStart), to = Math.min(end, segmentEnd);
      if (to > from + .000001) mapped.push({ start: offset + (from - segmentStart) / speed, end: offset + (to - segmentStart) / speed });
      offset += (segmentEnd - segmentStart) / speed;
    }
    return mapped;
  }

  return { clamp, overlaps, manualInterval, overlayIntervals, overlayInterval, activeOverlays, applyOverlayCutBehavior, mapIntervalToSegments, mergeIntervals, orderedOverlays };
});
