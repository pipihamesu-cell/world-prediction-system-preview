(function () {
  const WINDOW_MS = 5 * 60_000;
  const MAX_SOURCE_AGE_MS = 90_000;
  const THRESHOLD_PCT = 0.08;

  function validQuote(row, now) {
    if (!["eurusd", "usdjpy"].includes(row?.id) || row.synthetic === true || row.consensusVerified !== true) return false;
    const at = Date.parse(row.at || "");
    const median = Number(row.consensusMedian);
    if (!Number.isFinite(at) || at > now || now - at > MAX_SOURCE_AGE_MS || !Number.isFinite(median) || median <= 0
      || row.marketSession?.isOpen === false || row.quality?.isOpen === false) return false;
    const sources = (Array.isArray(row.sources) ? row.sources : []).filter((source) => {
      const sourceAt = Date.parse(source?.at || "");
      const value = Number(source?.value);
      return source?.accepted === true && source.sourceTimestampVerified === true && source.marketPrice !== false
        && typeof source.provider === "string" && source.provider.trim()
        && Number.isFinite(value) && value > 0 && Number.isFinite(sourceAt) && sourceAt <= now && now - sourceAt <= MAX_SOURCE_AGE_MS;
    });
    return sources.some((source, index) => sources.slice(index + 1).some((other) => {
      const low = Math.min(Number(source.value), Number(other.value));
      const high = Math.max(Number(source.value), Number(other.value));
      return source.provider !== other.provider && (high - low) / median * 100 <= 0.08
        && Math.abs(median - low) / median * 100 <= 0.08 && Math.abs(high - median) / median * 100 <= 0.08;
    }));
  }

  function importantNews(snapshot, now) {
    return (snapshot?.fundamentalNews?.latest || []).flatMap((item) => {
      const published = Date.parse(item?.publishedAt || "");
      const captured = Date.parse(item?.capturedAt || "");
      if (item?.synthetic === true || item?.sourceType === "source-link" || !Number.isFinite(published) || !Number.isFinite(captured) || published > captured || captured > now
        || now - published > WINDOW_MS || item.captureLatencyMinutes === null || Number(item.analysis?.importance) < 85
        || !Number.isFinite(Number(item.analysis?.importance)) || !item.title) return [];
      let url;
      try { url = new URL(item.url); } catch { return []; }
      if (!["https:", "http:"].includes(url.protocol)) return [];
      return [{ id: `news:${url.href}:${published}`, type: "news", title: item.title,
        source: String(item.source || "取得元不明"), at: item.publishedAt, capturedAt: item.capturedAt, url: url.href }];
    }).slice(0, 3);
  }

  function nearbyNews(snapshot, event, now) {
    const eventAt = Date.parse(event?.at || "");
    if (!Number.isFinite(eventAt)) return [];
    const rows = [...(snapshot?.fundamentalNews?.latest || []), ...(snapshot?.headlineFeed?.items || [])];
    const seen = new Set();
    return rows.flatMap((item) => {
      const published = Date.parse(item?.publishedAt || ""), captured = Date.parse(item?.availableAt || item?.capturedAt || "");
      const title = String(item?.japaneseTitle || item?.title || "").trim();
      const text = `${item?.title || ""} ${item?.japaneseTitle || ""}`;
      const relevant = event.assetId === "eurusd" ? /eur|euro|ユーロ|ecb|欧州|米国|ドル|fed|frb|fomc|金利|国債|原油/i
        : /usd|jpy|dollar|yen|ドル|円|米国|日銀|日本|fed|frb|fomc|金利|国債|原油/i;
      if (item?.synthetic === true || item?.sourceType === "source-link" || !title || !relevant.test(text)
        || !Number.isFinite(published) || !Number.isFinite(captured) || captured < published || captured > now
        || Math.abs(published - eventAt) > 30 * 60_000 || item.captureLatencyMinutes === null) return [];
      let url;
      try { url = new URL(item.url); } catch { return []; }
      if (!["https:", "http:"].includes(url.protocol) || seen.has(url.href)) return [];
      seen.add(url.href);
      return [{ title, url: url.href, source: String(item.source || "取得元不明"), publishedAt: item.publishedAt,
        capturedAt: item.availableAt || item.capturedAt, timing: captured <= eventAt ? "変動前に取得" : "変動後に取得" }];
    }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 3);
  }

  function createMonitor() {
    const history = new Map();
    const latestQuotes = new Map();
    const active = new Map();
    const lastNotice = new Map();
    function updateQuotes(quotes, now = Date.now()) {
      const added = [];
      for (const row of Array.isArray(quotes) ? quotes : []) {
        if (!validQuote(row, now)) continue;
        const at = Date.parse(row.at);
        const value = Number(row.consensusMedian);
        const points = (history.get(row.id) || []).filter((point) => now - point.observedAt <= WINDOW_MS);
        if (points.length && at < points[points.length - 1].at) continue;
        latestQuotes.set(row.id, row);
        if (points.length && at === points[points.length - 1].at) continue;
        const previous = points.find((point) => at - point.at >= 60_000 && at - point.at <= WINDOW_MS);
        if (previous) {
          const change = (value / previous.value - 1) * 100;
          if (Math.abs(change) >= THRESHOLD_PCT && now - (lastNotice.get(row.id) || 0) >= WINDOW_MS) {
            const event = { id: `move:${row.id}:${at}`, type: "move", assetId: row.id,
              label: row.id === "eurusd" ? "EUR/USD" : "USD/JPY", changePct: Number(change.toFixed(3)),
              minutes: Number(((at - previous.at) / 60_000).toFixed(1)), at: row.at, expiresAt: now + 2 * 60_000 };
            active.set(row.id, event);
            lastNotice.set(row.id, now);
            added.push(event);
          }
        }
        points.push({ at, value, observedAt: now });
        history.set(row.id, points.slice(-30));
      }
      return added;
    }
    function current(snapshot, now = Date.now()) {
      for (const [id, event] of active) if (event.expiresAt <= now) active.delete(id);
      return [...[...active.values()].map((event) => ({ ...event, nearbyNews: nearbyNews(snapshot, event, now) })), ...importantNews(snapshot, now)].slice(0, 3);
    }
    function coverage(now = Date.now()) {
      return ["eurusd", "usdjpy"].map((id) => {
        const row = latestQuotes.get(id);
        if (!row || !validQuote(row, now)) return { id, state: "価格確認待ち" };
        const points = (history.get(id) || []).filter((point) => now - point.observedAt <= WINDOW_MS);
        const ready = points.length >= 2 && points[points.length - 1].at - points[0].at >= 60_000;
        return { id, state: ready ? "監視中" : "観測蓄積中" };
      });
    }
    return { updateQuotes, current, coverage };
  }
  globalThis.WpsBreakingMonitor = { createMonitor, validQuote, importantNews, nearbyNews };
})();
