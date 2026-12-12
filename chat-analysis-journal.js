(function () {
  const KEY = "wps-chat-analysis-journal-v1";
  const HORIZONS = { "10m": "10分", "1h": "1時間", "4h": "4時間", "1d": "1日", "1w": "1週間", other: "その他・不明" };
  const DIRECTIONS = { up: "上方向", down: "下方向", neutral: "中立・方向不明" };
  const MAX_RECORDS = 100;

  function createRecord(input, snapshot, now = Date.now()) {
    const at = Date.parse(input?.analysisAt || "");
    const text = String(input?.text || "").trim();
    if (!Number.isFinite(at) || at > now + 120_000) throw new Error("分析日時を正しく入力してください。未来の日時は保存できません。");
    if (!Object.hasOwn(HORIZONS, input?.horizon)) throw new Error("分析の対象期間を選んでください。");
    if (!Object.hasOwn(DIRECTIONS, input?.direction)) throw new Error("分析の方向を選んでください。");
    if (!text || text.length > 12000) throw new Error("分析本文を1〜12000文字で入力してください。");
    const generatedAt = Date.parse(snapshot?.generatedAt || "");
    const fresh = Number.isFinite(generatedAt) && generatedAt <= now && now - generatedAt <= 5 * 60_000;
    const simulation = snapshot?.probabilitySimulation;
    const final = simulation?.finalDecision;
    const finalDirection = final?.version === "eurusd-display-decision-v1" ? final.directionLabel : null;
    const fallbackDirection = simulation?.direction === "up" ? "上方向" : simulation?.direction === "down" ? "下方向" : "方向不明";
    const displayedDirection = finalDirection || fallbackDirection;
    const accepted = simulation?.qualityGate?.currentAccepted;
    const fallbackDecision = accepted === false || (accepted === true && displayedDirection === "方向不明") ? "見送り"
      : accepted === true ? "品質条件を通過" : "品質判定待ち";
    const model = fresh && simulation ? {
      horizon: "10m", generatedAt: new Date(generatedAt).toISOString(),
      direction: displayedDirection,
      decision: final?.version === "eurusd-display-decision-v1" ? final.qualityDecision : fallbackDecision
    } : null;
    return { version: 1, id: `${now}-${Math.random().toString(36).slice(2, 10)}`, source: "EUR/USD Outlook Change Watch",
      analysisAt: new Date(at).toISOString(), receivedAt: new Date(now).toISOString(),
      horizon: input.horizon, direction: input.direction, text, model };
  }

  function read(storage) {
    const raw = storage.getItem(KEY);
    if (!raw) return [];
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error("保存済みの分析を読み込めません。データは変更していません。");
    return rows;
  }

  function save(storage, record) {
    const rows = read(storage);
    if (rows.length >= MAX_RECORDS) throw new Error("保存上限の100件です。既存の分析は消していません。");
    storage.setItem(KEY, JSON.stringify([...rows, record]));
    return rows.length + 1;
  }

  function mount({ root, storage, getSnapshot }) {
    if (!root) return null;
    const form = root.querySelector("form");
    const result = root.querySelector("[data-journal-result]");
    const notice = root.querySelector("[data-journal-notice]");
    const history = root.querySelector("[data-journal-history]");
    const historyLabel = root.querySelector("[data-journal-history-label]");
    const date = form.elements.analysisAt;
    function render() {
      try {
        const rows = read(storage);
        result.replaceChildren();
        if (!rows.length) { historyLabel.hidden = true; result.textContent = "保存された分析はありません"; return; }
        const selectedId = history.value;
        history.replaceChildren(...[...rows].reverse().map((entry) => {
          const option = document.createElement("option");
          option.value = entry.id;
          option.textContent = `${new Date(entry.analysisAt).toLocaleString("ja-JP")} / ${HORIZONS[entry.horizon] || "不明"}`;
          return option;
        }));
        if (rows.some((entry) => entry.id === selectedId)) history.value = selectedId;
        historyLabel.hidden = false;
        const row = rows.find((entry) => entry.id === history.value) || rows[rows.length - 1];
        const heading = document.createElement("strong");
        heading.textContent = `最新 ${DIRECTIONS[row.direction] || "不明"} / ${HORIZONS[row.horizon] || "不明"}`;
        const times = document.createElement("small");
        times.textContent = `分析 ${new Date(row.analysisAt).toLocaleString("ja-JP")} / 保存 ${new Date(row.receivedAt).toLocaleString("ja-JP")} / ${rows.length}件`;
        const comparison = document.createElement("small");
        comparison.textContent = !row.model ? "保存時の予測は鮮度未確認のため比較しません"
          : row.horizon !== "10m" ? `保存時のシステム10分予測: ${row.model.direction}・${row.model.decision} / 分析の対象期間が異なるため一致・不一致は判定しません`
          : `保存時のシステム10分予測: ${row.model.direction}・${row.model.decision}（予測時刻 ${new Date(row.model.generatedAt).toLocaleString("ja-JP")}）`;
        const body = document.createElement("p");
        body.textContent = row.text;
        result.append(heading, times, comparison, body);
      } catch { result.textContent = "端末の保存データを読み込めません。"; }
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        const record = createRecord({ analysisAt: date.value, horizon: form.elements.horizon.value,
          direction: form.elements.direction.value, text: form.elements.analysisText.value }, getSnapshot());
        const count = save(storage, record);
        notice.textContent = `この端末に保存しました（${count}件）。予測・仮想取引には反映しません。`;
        form.elements.analysisText.value = "";
        history.replaceChildren();
        render();
      } catch (error) { notice.textContent = error?.message || "保存できませんでした。"; }
    });
    history.addEventListener("change", render);
    render();
    return { render };
  }

  globalThis.WpsChatAnalysisJournal = { createRecord, read, save, mount };
})();
