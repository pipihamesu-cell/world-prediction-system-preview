(function () {
  const STORAGE_KEY = "wps-speech-analysis-v1";
  function analyze(text) {
    const original = String(text || "").trim();
    const lower = original.toLowerCase();
    const fed = /\bfed(?:eral reserve)?\b|\bfomc\b|\bpowell\b/.test(lower);
    const ecb = /\becb\b|european central bank|\blagarde\b/.test(lower);
    const uncertainty = /\b(?:not|no|never|might|may|could|if|unless|unlikely|rumou?r|speculat\w*)\b/.test(lower);
    const tighten = /\b(?:raise|raising|hike|hiking)\b.{0,24}\b(?:interest )?rates?\b|\brate hikes?\b/.test(lower);
    const ease = /\b(?:cut|cutting|lower|lowering)\b.{0,24}\b(?:interest )?rates?\b|\brate cuts?\b/.test(lower);
    const institution = fed !== ecb ? (fed ? "FRB" : "ECB") : null;
    const direction = institution && !uncertainty && tighten !== ease
      ? ((institution === "FRB") === tighten ? "down" : "up") : null;
    return { original, institution, topic: tighten && !ease ? "利上げ" : ease && !tighten ? "利下げ" : "不明",
      direction, explanation: direction
        ? `${institution}の政策金利表現に基づくEUR/USDの仮説。予想との差や実際の価格反応は未確認。`
        : "発言者・政策内容または文脈が不明なため方向を保留。",
      status: "認識内容・出典・反応は未確認" };
  }
  function save(storage, result, at) {
    if (!result?.original || !Number.isFinite(Date.parse(at || ""))) return false;
    try {
      const current = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
      const rows = Array.isArray(current) ? current : [];
      rows.push({ ...result, recognizedAt: at, source: "マイク音声・出典未確認" });
      storage.setItem(STORAGE_KEY, JSON.stringify(rows.slice(-50)));
      return true;
    } catch { return false; }
  }
  globalThis.WpsSpeechMarketAnalysis = { analyze, save };
})();
