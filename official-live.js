(function () {
  if (location.hostname.endsWith("github.io") && !globalThis.WpsNative?.isNative) return;
  const node = document.getElementById("official-live-status");
  if (!node) return;
  async function refresh() {
    if (document.hidden) return;
    try {
      const response = await fetch("/api/official-live", { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("unavailable");
      const view = await response.json();
      node.replaceChildren();
      const status = document.createElement("span");
      status.textContent = view.status === "not_configured" ? "公式ライブ: YouTube API未設定・自動検出停止中"
        : "公式ライブ: 各チャンネルを順番に確認（音声取得・自動通訳は未接続）";
      node.append(status);
      for (const source of view.status === "not_configured" ? [] : view.sources || []) {
        const line = document.createElement("div");
        const checked = source.checkedAt ? new Date(source.checkedAt).toLocaleString("ja-JP") : "未確認";
        const elapsed = Date.now() - Date.parse(source.checkedAt || "");
        const stale = !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 15 * 60_000;
        const label = source.status === "ok" ? stale ? "前回結果（現在の配信状態は未確認）" : source.broadcasts.length ? "配信候補あり" : "前回確認時は配信なし" : source.status === "unavailable" ? "取得失敗" : "確認待ち";
        line.textContent = `${source.label}: ${label} / ${checked}`;
        for (const video of source.broadcasts || []) {
          const link = document.createElement("a");
          link.href = video.url; link.target = "_blank"; link.rel = "noopener noreferrer";
          link.textContent = ` ${video.title}`;
          line.append(link);
        }
        node.append(line);
      }
    } catch { node.textContent = "公式ライブ: 接続状態を確認できません（音声取得・自動通訳は未接続）"; }
  }
  refresh();
  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
