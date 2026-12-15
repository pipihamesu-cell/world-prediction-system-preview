(function initializeWorldPredictionNativeBridge() {
  const capacitor = globalThis.Capacitor;
  const native = Boolean(capacitor?.isNativePlatform?.());
  const plugins = capacitor?.Plugins || {};
  const preferences = plugins.Preferences;
  const localNotifications = plugins.LocalNotifications;
  const pushNotifications = plugins.PushNotifications;
  const nativeHttp = plugins.CapacitorHttp;
  const keys = {
    snapshot: "wps.mobile.snapshot.v1",
    position: "wps.mobile.position.v1",
    positions: "wps.mobile.positions.v2",
    trade: "wps.mobile.trade.v1",
    initialized: "wps.mobile.trade.initialized.v1",
    pushToken: "wps.mobile.push.token.v1",
    pushApiUrl: "wps.mobile.push.api-url.v1",
    pushAccessPin: "wps.mobile.push.access-pin.v1",
    pushStatus: "wps.mobile.push.status.v1"
  };
  let tradeSyncInFlight = null;

  async function getValue(key) {
    if (!preferences) return localStorage.getItem(key);
    return (await preferences.get({ key })).value;
  }

  async function setValue(key, value) {
    if (!preferences) {
      localStorage.setItem(key, value);
      return;
    }
    await preferences.set({ key, value });
  }

  async function saveSnapshot(snapshot) {
    if (!native || !snapshot) return;
    await setValue(keys.snapshot, JSON.stringify({ savedAt: new Date().toISOString(), snapshot }));
  }

  async function loadSnapshot() {
    if (!native) return null;
    const raw = await getValue(keys.snapshot);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  function notificationId(value) {
    let hash = 0;
    for (const character of String(value || Date.now())) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
    return Math.max(1, Math.abs(hash) % 2_000_000_000);
  }

  async function showTradeNotification(kind, trade) {
    if (!native || !localNotifications || !trade) return false;
    const permission = await localNotifications.checkPermissions();
    const state = permission.display === "granted" ? permission : await localNotifications.requestPermissions();
    if (state.display !== "granted") return false;
    const pair = trade.pairLabel || trade.assetId?.toUpperCase() || "FX";
    const side = trade.side === "long" ? "買い" : trade.side === "short" ? "売り" : "取引";
    const lots = Number(trade.lots || trade.lotCount || 0);
    const price = Number(kind === "start" ? trade.entryPrice : trade.exitPrice);
    const pnl = Number(trade.netPnl || 0);
    const body = kind === "start"
      ? `${pair} ${side} ${lots || "--"}ロット / 開始 ${Number.isFinite(price) ? price : "--"}`
      : `${pair} ${side}終了 / ${Number.isFinite(price) ? price : "--"} / 損益 ${pnl >= 0 ? "+" : ""}${Math.round(pnl).toLocaleString("ja-JP")}円`;
    await localNotifications.schedule({ notifications: [{
      id: notificationId(`${kind}:${trade.assetId || trade.pairLabel || "FX"}:${trade.id || trade.openedAt || trade.closedAt}`),
      title: kind === "start" ? "仮想取引を開始しました" : "仮想取引を終了しました",
      body,
      schedule: { at: new Date(Date.now() + 500) },
      extra: { url: "#paper-trading-panel", kind, tradeId: trade.id || "" }
    }] });
    return true;
  }

  async function ensureNotificationPermission() {
    if (!native || !localNotifications) return "unavailable";
    const permission = await localNotifications.checkPermissions();
    if (permission.display === "granted") return "granted";
    const requested = await localNotifications.requestPermissions();
    return requested.display || "denied";
  }

  async function showNotificationTest() {
    if (!native || !localNotifications) throw new Error("Android端末通知を利用できません");
    const permission = await ensureNotificationPermission();
    if (permission !== "granted") throw new Error("Android設定で通知を許可してください");
    await localNotifications.schedule({ notifications: [{
      id: notificationId(`test:${Date.now()}`),
      title: "世界予測システム 通知テスト",
      body: "端末通知のテストです。取引通知の即時配信にはサーバー側の登録確認も必要です。",
      schedule: { at: new Date(Date.now() + 500) },
      extra: { url: "#paper-trading-panel", kind: "registration-test" }
    }] });
    return true;
  }

  function normalizedApiUrl(value) {
    try {
      const url = new URL(String(value || "").trim());
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) return "";
      return url.origin;
    } catch { return ""; }
  }

  async function pushConnection() {
    const configuredUrl = normalizedApiUrl(await getValue(keys.pushApiUrl));
    const currentOrigin = /^https?:$/i.test(location.protocol) && location.hostname !== "localhost"
      ? normalizedApiUrl(location.origin)
      : "";
    const urlPin = new URLSearchParams(location.search || "").get("pin") || "";
    return {
      apiUrl: configuredUrl || currentOrigin,
      pin: await getValue(keys.pushAccessPin) || urlPin
    };
  }

  async function setPushConnection({ apiUrl, pin } = {}) {
    const normalized = normalizedApiUrl(apiUrl);
    if (apiUrl && !normalized) throw new Error("通知APIはHTTPS URLを指定してください");
    if (normalized) await setValue(keys.pushApiUrl, normalized);
    if (pin !== undefined) await setValue(keys.pushAccessPin, String(pin || ""));
    return ensureRemotePushRegistration();
  }

  async function getConnectionStatus() {
    const connection = await pushConnection();
    return { apiUrl: connection.apiUrl, hasPin: Boolean(connection.pin) };
  }

  async function fetchVoicevox(path, options = {}) {
    const methods = { "/api/voicevox/speakers": "GET", "/api/voicevox/synthesis": "POST" };
    const method = String(options.method || "GET").toUpperCase();
    if (!native || methods[path] !== method) throw new Error("音声APIの指定が不正です");
    const connection = await pushConnection();
    if (!connection.apiUrl || !connection.pin) throw new Error("接続先とPINを設定してください");
    const headers = { ...(options.headers || {}), "x-access-pin": connection.pin };
    return fetch(`${connection.apiUrl}${path}`, { ...options, method, headers, redirect: "error" });
  }

  async function fetchLiveData(kind) {
    const paths = { snapshot: "/api/snapshot?view=compact", "snapshot-refresh": "/api/snapshot?view=compact&refresh=1", live: "/api/live-fx", quotes: "/api/live-fx?view=quotes", "paper-cost-analysis": "/api/paper-trading/cost-analysis", pivot: "/api/pivot-charts/m1", headlines: "/api/headline-news", twelve: "/api/twelve-data-stream", biquote: "/api/biquote-stream", "pair-eurjpy": "/api/additional-pair?pair=eurjpy", "pair-gbpjpy": "/api/additional-pair?pair=gbpjpy", "pair-gbpusd": "/api/additional-pair?pair=gbpusd", "morning-eurjpy": "/api/morning-hold-study?pair=eurjpy", "morning-gbpjpy": "/api/morning-hold-study?pair=gbpjpy", "morning-gbpusd": "/api/morning-hold-study?pair=gbpusd" };
    if (!native || !Object.hasOwn(paths, kind)) throw new Error("取得先の指定が不正です");
    const connection = await pushConnection();
    if (!connection.apiUrl || !connection.pin) throw new Error("接続先とPINを設定してください");
    const timeoutMs = kind === "snapshot-refresh" ? 120_000 : kind === "snapshot" ? 60_000 : 15_000;
    if (nativeHttp?.request) {
      const response = await nativeHttp.request({ url: `${connection.apiUrl}${paths[kind]}`, method: "GET",
        headers: { "x-access-pin": connection.pin }, responseType: "json", disableRedirects: true,
        connectTimeout: 15_000, readTimeout: timeoutMs });
      if (!Number.isInteger(response?.status) || response.status < 200 || response.status >= 300)
        throw new Error(`最新データを取得できません (${response?.status ?? "不明"})`);
      const data = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
      if (!data || typeof data !== "object") throw new Error("最新データの形式が不正です");
      return data;
    }
    const response = await fetch(`${connection.apiUrl}${paths[kind]}`, {
      headers: { "x-access-pin": connection.pin }, cache: "no-store", redirect: "error",
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(timeoutMs) } : {})
    });
    if (!response.ok) throw new Error(`最新データを取得できません (${response.status})`);
    return response.json();
  }

  async function fetchTimeMachine(episodeId) {
    if (!native || typeof episodeId !== "string" || !episodeId || episodeId.length > 256) throw new Error("履歴の指定が不正です");
    const connection = await pushConnection();
    if (!connection.apiUrl || !connection.pin) throw new Error("接続先とPINを設定してください");
    const response = await fetch(`${connection.apiUrl}/api/time-machine?episode=${encodeURIComponent(episodeId)}`, {
      headers: { "x-access-pin": connection.pin }, cache: "no-store", redirect: "error",
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(30_000) } : {})
    });
    if (!response.ok) throw new Error(`履歴を取得できません (${response.status})`);
    return response.json();
  }

  async function registerTokenWithServer(token) {
    const connection = await pushConnection();
    if (!connection.apiUrl || !connection.pin) {
      const status = { state: "local-monitor-ready", remoteState: "waiting-connection", at: new Date().toISOString() };
      await setValue(keys.pushStatus, JSON.stringify(status));
      return status;
    }
    const response = await fetch(`${connection.apiUrl}/api/native-push/register`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-access-pin": connection.pin },
      body: JSON.stringify({ token, platform: "android", appVersion: "0.3.3", deviceLabel: navigator.userAgent || "Android" })
    });
    if (!response.ok) throw new Error(`通知端末登録に失敗しました (${response.status})`);
    const result = await response.json();
    await setValue(keys.pushToken, token);
    await setValue(keys.pushStatus, JSON.stringify({ state: result.configured ? "instant-ready" : "server-waiting-firebase", at: new Date().toISOString(), ...result }));
    return result;
  }

  async function ensureRemotePushRegistration() {
    if (!native || !pushNotifications) return { state: "unavailable" };
    let permission = await pushNotifications.checkPermissions();
    if (permission.receive !== "granted") permission = await pushNotifications.requestPermissions();
    if (permission.receive !== "granted") {
      await setValue(keys.pushStatus, JSON.stringify({ state: "permission-denied", at: new Date().toISOString() }));
      return { state: "permission-denied" };
    }
    await pushNotifications.register();
    return { state: "registering" };
  }

  async function enableTradeNotifications() {
    const permission = await ensureNotificationPermission();
    if (permission !== "granted") {
      const status = { state: "permission-denied", at: new Date().toISOString() };
      await setValue(keys.pushStatus, JSON.stringify(status));
      return status;
    }
    const connection = await pushConnection();
    const localMonitoringConfigured = Boolean(connection.apiUrl && connection.pin);
    const status = {
      state: "local-monitor-ready",
      remoteState: !localMonitoringConfigured ? "waiting-connection" : pushNotifications ? "registering" : "unavailable",
      localMonitoringConfigured,
      monitoringMinutes: 15,
      at: new Date().toISOString()
    };
    await setValue(keys.pushStatus, JSON.stringify(status));
    if (pushNotifications && localMonitoringConfigured) {
      ensureRemotePushRegistration().catch(async (error) => {
        await setValue(keys.pushStatus, JSON.stringify({
          ...status,
          remoteState: "registration-error",
          message: error?.message || "FCM登録失敗"
        }));
      });
    }
    await showNotificationTest();
    return status;
  }

  async function getPushStatus() {
    const raw = await getValue(keys.pushStatus);
    if (!raw) return { state: pushNotifications ? "not-registered" : "unavailable" };
    try { return JSON.parse(raw); } catch { return { state: "unknown" }; }
  }

  async function syncTradeNotifications(snapshot) {
    if (!native || !snapshot?.paperTrading) return;
    const account = snapshot.paperTrading;
    const position = account.position || null;
    const positions = { ...(account.positionsByAsset || {}) };
    if (position) positions[position.assetId || position.pairLabel || "legacy"] = position;
    const positionKey = (item) => item?.id || (item?.assetId && item?.openedAt ? `${item.assetId}:${item.openedAt}` : "");
    const trades = (account.recentTrades || []).filter((trade) => trade?.id);
    const latestTrade = trades[0] || null;
    const previousPositionsRaw = await getValue(keys.positions);
    let previousPositions = [];
    try { previousPositions = JSON.parse(previousPositionsRaw || "[]"); } catch { previousPositions = []; }
    if (!Array.isArray(previousPositions)) previousPositions = [];
    const previousTradeId = await getValue(keys.trade);
    const initialized = await getValue(keys.initialized);
    if (initialized === "1") {
      if (previousPositionsRaw !== null) {
        for (const item of Object.values(positions)) {
          const id = positionKey(item);
          if (id && !previousPositions.includes(id)) await showTradeNotification("start", item);
        }
      }
      const previousIndex = previousTradeId ? trades.findIndex((trade) => trade.id === previousTradeId) : trades.length;
      if (previousIndex >= 0) {
        for (const trade of trades.slice(0, previousIndex).reverse()) await showTradeNotification("end", trade);
      }
    }
    await setValue(keys.position, positionKey(position));
    await setValue(keys.positions, JSON.stringify(Object.values(positions).map(positionKey).filter(Boolean)));
    await setValue(keys.trade, latestTrade?.id || "");
    await setValue(keys.initialized, "1");
  }

  function syncLiveTradeNotifications() {
    if (!native) return Promise.resolve(false);
    if (tradeSyncInFlight) return tradeSyncInFlight;
    tradeSyncInFlight = (async () => {
      const connection = await pushConnection();
      if (!connection.apiUrl || !connection.pin) return false;
      const snapshot = await fetchLiveData("snapshot");
      const generatedAt = Date.parse(snapshot?.generatedAt || "");
      if (!Number.isFinite(generatedAt) || generatedAt > Date.now() || Date.now() - generatedAt > 5 * 60_000) return false;
      await syncTradeNotifications(snapshot);
      return true;
    })().finally(() => { tradeSyncInFlight = null; });
    return tradeSyncInFlight;
  }

  localNotifications?.addListener?.("localNotificationActionPerformed", (action) => {
    const target = action?.notification?.extra?.url;
    if (target) location.hash = target.replace(/^#/, "");
  });

  pushNotifications?.addListener?.("registration", (registration) => {
    registerTokenWithServer(registration?.value || "").catch(async (error) => {
      await setValue(keys.pushStatus, JSON.stringify({ state: "local-monitor-ready", remoteState: "registration-error", message: error?.message || "即時通知登録失敗", monitoringMinutes: 15, at: new Date().toISOString() }));
    });
  });
  pushNotifications?.addListener?.("registrationError", async (error) => {
    await setValue(keys.pushStatus, JSON.stringify({ state: "local-monitor-ready", remoteState: "registration-error", message: error?.error || error?.message || "即時通知登録失敗", monitoringMinutes: 15, at: new Date().toISOString() }));
  });
  pushNotifications?.addListener?.("pushNotificationActionPerformed", (action) => {
    const target = action?.notification?.data?.url || "#paper-trading-panel";
    location.hash = target.replace(/^.*#/, "");
  });

  if (native && typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener("DOMContentLoaded", () => {
      globalThis.setTimeout(() => {
        ensureNotificationPermission().catch(() => {});
        ensureRemotePushRegistration().catch(() => {});
      }, 1200);
    }, { once: true });
  }

  globalThis.WpsNative = Object.freeze({
    isNative: native,
    snapshotUrl: "https://pipihamesu-cell.github.io/world-prediction-system-preview/preview-snapshot.json",
    loadSnapshot,
    saveSnapshot,
    syncTradeNotifications,
    syncLiveTradeNotifications,
    ensureNotificationPermission,
    ensureRemotePushRegistration,
    enableTradeNotifications,
    showNotificationTest,
    setPushConnection,
    getConnectionStatus,
    fetchVoicevox,
    fetchLiveData,
    fetchTimeMachine,
    getPushStatus
  });
}());
