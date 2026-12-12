(function () {
  const CACHE_KEY = "wps-headline-reactions-v1";
  const CACHE_AGE_MS = 24 * 60 * 60_000;

  function validCachedReaction(entry, now) {
    const published = Date.parse(entry?.publishedAt || "");
    const before = Date.parse(entry?.reaction?.beforeAt || "");
    const after = Date.parse(entry?.reaction?.afterAt || "");
    const savedAt = Number(entry?.savedAt);
    return typeof entry?.url === "string" && Number.isFinite(published)
      && Number.isFinite(savedAt) && savedAt <= now && now - savedAt <= CACHE_AGE_MS
      && Number.isFinite(before) && published - before >= 0 && published - before < 60_000
      && Number.isFinite(after) && after <= savedAt && after - published >= 15 * 60_000 && after - published < 16 * 60_000
      && Number.isFinite(entry?.reaction?.pips) && typeof entry?.reaction?.provider === "string"
      && !!entry.reaction.provider.trim() && !/fallback|synthetic|擬似|参考データ/i.test(entry.reaction.provider);
  }

  function readCache(storage, now) {
    try {
      const rows = JSON.parse(storage?.getItem(CACHE_KEY) || "[]");
      return Array.isArray(rows) ? rows.filter((row) => validCachedReaction(row, now)).slice(-50) : [];
    } catch { return []; }
  }

  function priceReaction(item, frame, now) {
    const published = Date.parse(item?.publishedAt || "");
    const provider = String(frame?.provider || "").trim();
    if (!Number.isFinite(published) || published > now || !provider || /fallback|synthetic|擬似|参考データ/i.test(provider)) return null;
    const captured = Date.parse(item?.availableAt || item?.capturedAt || "");
    if (item.captureLatencyMinutes == null && Number.isFinite(captured) && published === captured) return null;
    const target = published + 15 * 60_000;
    if (target > now || !Array.isArray(frame.candles)) return null;
    const candles = frame.candles.map((candle) => ({
      end: Date.parse(candle?.date || "") + 60_000,
      close: Number(candle?.close)
    })).filter((row) => Number.isFinite(row.end) && row.end <= now && Number.isFinite(row.close) && row.close > 0)
      .sort((a, b) => a.end - b.end);
    const before = candles.filter((row) => row.end <= published).at(-1);
    const after = candles.find((row) => row.end >= target);
    if (!before || !after || published - before.end >= 60_000 || after.end - target >= 60_000) return null;
    const span = candles.filter((row) => row.end >= before.end && row.end <= after.end);
    if (span.some((row, index) => index > 0 && row.end - span[index - 1].end !== 60_000)) return null;
    return { pips: Number(((after.close - before.close) * 10_000).toFixed(1)),
      beforeAt: new Date(before.end).toISOString(), afterAt: new Date(after.end).toISOString(), provider };
  }

  function build(snapshot, now = Date.now(), storage = null) {
    const groups = [
      { items: snapshot?.headlineFeed?.items },
      { items: snapshot?.fundamentalNews?.latest, broad: true },
      { items: snapshot?.importantEurusdItems },
      { items: snapshot?.fxNews }
    ];
    const seen = new Set();
    const rows = [];
    const cache = readCache(storage, now);
    let cacheChanged = false;
    for (const { item, broad } of groups.flatMap((group) =>
      Array.isArray(group.items) ? group.items.map((item) => ({ item, broad: group.broad })) : [])) {
      if (!item || item.sourceType === "source-link" || item.synthetic === true) continue;
      if (broad && (!Number.isFinite(item.analysis?.importance) || item.analysis.importance < 50)) continue;
      let url;
      try { url = new URL(item.url); } catch { continue; }
      if (!["https:", "http:"].includes(url.protocol)) continue;
      if (/(^|\.)reddit\.com$/i.test(url.hostname) || /^reddit:/i.test(item.source || "")) continue;
      url.hash = "";
      const key = url.href;
      const original = String(item.title || "").trim();
      const japanese = String(item.japaneseTitle || "").trim();
      const englishWords = (value) => (value.match(/[A-Za-z]{3,}/g) || []).length;
      const partialTranslation = englishWords(original) >= 3 && englishWords(japanese) >= 3;
      const title = (partialTranslation ? original : japanese || original);
      if (!title || seen.has(key)) continue;
      const published = Date.parse(item.publishedAt || "");
      const captured = Date.parse(item.availableAt || item.capturedAt || "");
      if ((Number.isFinite(published) && published > now) || (Number.isFinite(captured) && captured > now)) continue;
      seen.add(key);
      const liveReaction = priceReaction(item, snapshot?.eurusdPivotChart?.frames?.m1, now);
      const cacheIndex = cache.findIndex((entry) => entry.url === key && Date.parse(entry.publishedAt) === published);
      const publicationCertain = !(item.captureLatencyMinutes == null && Number.isFinite(captured) && published === captured);
      const reaction = liveReaction || (publicationCertain && cacheIndex >= 0 ? { ...cache[cacheIndex].reaction, cached: true } : null);
      if (storage && liveReaction) {
        const updated = { url: key, publishedAt: item.publishedAt, savedAt: now, reaction: liveReaction };
        if (cacheIndex < 0) {
          cache.push(updated);
          cacheChanged = true;
        } else if (JSON.stringify(cache[cacheIndex].reaction) !== JSON.stringify(liveReaction)) {
          cache[cacheIndex] = updated;
          cacheChanged = true;
        }
      }
      rows.push({
        url: key, title, original, source: String(item.source || "取得元不明"),
        publishedAt: Number.isFinite(published) ? item.publishedAt : null, publicationKnown: publicationCertain && Number.isFinite(published),
        capturedAt: Number.isFinite(captured) ? (item.availableAt || item.capturedAt) : null,
        cached: item.sourceType === "cached-live",
        mentionedAuthorities: Array.isArray(item.analysis?.mentionedAuthorities)
          ? item.analysis.mentionedAuthorities.filter((name) => ["Trump", "Putin", "FRB", "ECB"].includes(name)) : [],
        importance: Number(item.importance ?? item.analysis?.importance ?? 0),
        reaction
      });
    }
    if (cacheChanged) {
      try { storage.setItem(CACHE_KEY, JSON.stringify(cache.slice(-50))); } catch { /* Storage may be unavailable. */ }
    }
    rows.sort((a, b) => (Date.parse(b.publishedAt || "") || 0) - (Date.parse(a.publishedAt || "") || 0));
    return { items: rows.slice(0, 6), generatedAt: snapshot?.generatedAt || null };
  }
  function createArrivalTracker(startedAt = Date.now()) {
    const seen = new Set();
    const samples = [];
    return {
      observe(items, observedAt = Date.now()) {
        if (!Number.isFinite(startedAt) || !Number.isFinite(observedAt) || observedAt < startedAt) return;
        for (const item of items || []) {
          const key = typeof item?.url === "string" ? item.url : "";
          const captured = Date.parse(item?.capturedAt || "");
          const published = Date.parse(item?.publishedAt || "");
          if (!key || seen.has(key) || item?.publicationKnown !== true || item?.cached === true
            || !Number.isFinite(published) || published < startedAt || published > captured
            || !Number.isFinite(captured) || captured < startedAt || captured > observedAt) continue;
          seen.add(key);
          if (seen.size > 1000) seen.delete(seen.values().next().value);
          samples.push({ serverSeconds: (captured - published) / 1000,
            deviceSeconds: (observedAt - captured) / 1000,
            totalSeconds: (observedAt - published) / 1000,
            publishedAt: item.publishedAt, capturedAt: item.capturedAt,
            observedAt: new Date(observedAt).toISOString(), source: String(item.source || "取得元不明") });
          if (samples.length > 500) samples.shift();
        }
      },
      summary() {
        const percentile = (key, p) => {
          const sorted = samples.map((sample) => sample[key]).sort((a, b) => a - b);
          return sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null;
        };
        return { samples: samples.length, medianSeconds: percentile("deviceSeconds", 0.5),
          p90Seconds: percentile("deviceSeconds", 0.9), serverMedianSeconds: percentile("serverSeconds", 0.5),
          serverP90Seconds: percentile("serverSeconds", 0.9), totalMedianSeconds: percentile("totalSeconds", 0.5),
          totalP90Seconds: percentile("totalSeconds", 0.9), latest: samples.at(-1) || null };
      }
    };
  }
  globalThis.WpsHeadlineMonitor = { build, priceReaction, createArrivalTracker };
})();
