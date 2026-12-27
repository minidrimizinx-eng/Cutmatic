(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OverlayUtils = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
  const overlaps = (a, b) => !!a && !!b && a.start < b.end - .0001 && a.end > b.start + .0001;

  function overlayInterval(overlay, speechRanges = [], videoDuration = Infinity) {
    if (!overlay || overlay.enabled === false) return null;
    const length = Math.max(.1, Number(overlay.duration) || 1);
    let start = Number(overlay.start);
    if (overlay.trigger === 'speech') {
      const index = Math.max(0, Math.floor(Number(overlay.speechSegment) || 0));
      const range = speechRanges[index];
      if (!range) return null;
      start = Number(range.start);
    }
    if (!Number.isFinite(start)) return null;
    const total = Number.isFinite(Number(videoDuration)) ? Math.max(0, Number(videoDuration)) : Infinity;
    start = clamp(start, 0, total);
    const end = clamp(start + length, 0, total);
    return end > start ? { start, end } : null;
  }

  function activeOverlays(overlays = [], speechRanges = [], time = 0, videoDuration = Infinity) {
    return overlays.filter(overlay => overlay.enabled !== false).map(overlay => ({
      ...overlay,
      interval: overlayInterval(overlay, speechRanges, videoDuration)
    })).filter(overlay => overlay.interval && time >= overlay.interval.start && time < overlay.interval.end);
  }

  function applyOverlayCutBehavior(cuts = [], overlays = [], speechRanges = [], videoDuration = Infinity) {
    let result = cuts.map(cut => ({ ...cut }));
    for (const overlay of overlays) {
      if (overlay.enabled === false || overlay.cutBehavior === 'keep') continue;
      const interval = overlayInterval(overlay, speechRanges, videoDuration);
      if (!interval) continue;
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
    return result;
  }

  return { clamp, overlaps, overlayInterval, activeOverlays, applyOverlayCutBehavior };
});
