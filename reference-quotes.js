(function () {
  function build(rows = [], now = Date.now()) {
    return ["eurusd", "usdjpy"].map((id) => {
      const row = rows.find((item) => item?.id === id) || {};
      const quote = row.quote || row;
      const value = Number(quote.value);
      const timestamp = Date.parse(quote.at || "");
      const valid = Number.isFinite(value) && value > 0 && Number.isFinite(timestamp) && timestamp <= now && quote.synthetic !== true && row.synthetic !== true;
      const age = valid ? Math.max(0, Math.floor((now - timestamp) / 1000)) : null;
      return { id, label: id === "eurusd" ? "EUR/USD" : "USD/JPY", price: valid && now - timestamp <= 30000 && quote.sourceTimestampVerified !== false ? value.toFixed(id === "eurusd" ? 5 : 3) : "----",
        provider: valid ? String(quote.provider || "取得元不明") : "取得待ち", age, stale: !valid || age > 15 };
    });
  }
  function timeliness(diagnostic, now = Date.now()) {
    const at = Date.parse(diagnostic?.lastAt || "");
    if (!Number.isFinite(at) || at > now) return "価格鮮度の測定待ち";
    const parts = [["eurusd", "EUR/USD"], ["usdjpy", "USD/JPY"]].map(([id, label]) => {
      const row = diagnostic?.pairs?.[id];
      if (!Number.isInteger(row?.samples) || row.samples < 1 || !Number.isInteger(row?.fastVerified)
          || row.fastVerified < 0 || row.fastVerified > row.samples) return `${label} 確認待ち`;
      return `${label} ${row.fastVerified}/${row.samples}回`;
    });
    const age = Math.floor((now - at) / 1000);
    return `30秒以内の２提供元照合: ${parts.join(" / ")} ・最終測定 ${age}秒前${age > 120 ? "（更新待ち）" : ""} ・診断値`;
  }
  globalThis.WpsReferenceQuotes = { build, timeliness };
})();
