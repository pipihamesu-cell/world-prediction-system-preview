(function () {
  const KEY = "wps-headline-translations-v1";
  const DAY_MS = 86_400_000;
  const MAX_DAILY_BYTES = 2500;
  const MAX_AGE_MS = 7 * DAY_MS;

  function missingNumbers(source, translation) {
    const tokens = (value) => (String(value || "").normalize("NFKC").replace(/\u2212/g, "-").match(/[+-]?\d+(?:[.,]\d+)*/g) || [])
      .map((number) => number.replace(/,/g, "").replace(/^\+/, ""));
    const target = new Set(tokens(translation));
    return tokens(source).some((number) => !target.has(number));
  }

  function unsupportedCurrency(source, translation) {
    const original = String(source || "").normalize("NFKC");
    const result = String(translation || "").normalize("NFKC");
    const currencies = [
      [/\b(?:dollars?|usd)\b|\$/i, /ドル|\bUSD\b|\$/i],
      [/\b(?:yen|jpy)\b|[¥￥]/i, /円|\bJPY\b|[¥￥]/i],
      [/\b(?:euros?|eur)\b|€/i, /ユーロ|\bEUR\b|€/i],
      [/\b(?:pounds?|sterling|gbp)\b|£/i, /ポンド|\bGBP\b|£/i]
    ];
    return currencies.some(([sourcePattern, translatedPattern]) => translatedPattern.test(result) && !sourcePattern.test(original));
  }

  function unsupportedNumbers(source, translation) {
    return missingNumbers(translation, source);
  }

  function createTranslator({ fetchImpl = fetch, storage = null, now = () => Date.now() } = {}) {
    let state = { day: 0, bytes: 0, entries: {} };
    try {
      const saved = JSON.parse(storage?.getItem(KEY) || "null");
      if (saved && typeof saved.entries === "object" && saved.entries) state = saved;
    } catch { /* Keep the in-memory cache. */ }
    const pending = new Map();
    const failed = new Map();
    let queue = Promise.resolve();
    function save() {
      try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* Storage is optional. */ }
    }
    function cached(text) {
      const entry = state.entries[text];
      return entry && typeof entry.text === "string" && Number.isFinite(entry.at) && now() >= entry.at && now() - entry.at < MAX_AGE_MS ? entry.text : null;
    }
    function translate(text) {
      const source = String(text || "").trim();
      if (!source || /[\u3040-\u30ff\u3400-\u9fff]/u.test(source) || !/[A-Za-z]/.test(source)) return Promise.resolve(null);
      const existing = cached(source);
      if (existing) return Promise.resolve(existing);
      if (pending.has(source)) return pending.get(source);
      if (now() - (failed.get(source) || 0) < 10 * 60_000) return Promise.resolve(null);
      const work = queue.then(async () => {
        const bytes = new TextEncoder().encode(source).length;
        const day = Math.floor(now() / DAY_MS);
        if (state.day !== day) { state.day = day; state.bytes = 0; }
        if (bytes > 500 || state.bytes + bytes > MAX_DAILY_BYTES) return null;
        state.bytes += bytes;
        save();
        const url = new URL("https://api.mymemory.translated.net/get");
        url.searchParams.set("q", source);
        url.searchParams.set("langpair", "en|ja");
        try {
          const response = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(12_000), credentials: "omit", referrerPolicy: "no-referrer" });
          const data = await response.json();
          const result = String(data?.responseData?.translatedText || "").trim();
          if (!response.ok || Number(data?.responseStatus) !== 200 || !/[\u3040-\u30ff\u3400-\u9fff]/u.test(result)) throw new Error("translation unavailable");
          state.entries[source] = { text: result, at: now() };
          state.entries = Object.fromEntries(Object.entries(state.entries).filter(([, entry]) => now() - entry.at < MAX_AGE_MS).slice(-100));
          save();
          return result;
        } catch { failed.set(source, now()); return null; }
      });
      queue = work.catch(() => null);
      pending.set(source, work);
      work.finally(() => pending.delete(source));
      return work;
    }
    return { translate, cached };
  }
  globalThis.WpsHeadlineTranslator = { createTranslator, missingNumbers, unsupportedNumbers, unsupportedCurrency };
})();
