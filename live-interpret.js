(function () {
  const start = document.getElementById("live-interpret-start");
  const stop = document.getElementById("live-interpret-stop");
  const status = document.getElementById("live-interpret-status");
  const original = document.getElementById("live-interpret-original");
  const translated = document.getElementById("live-interpret-translation");
  const analysis = document.getElementById("live-interpret-analysis");
  if (!start || !stop || !status || !original || !translated) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const translator = globalThis.WpsHeadlineTranslator?.createTranslator();
  if (!Recognition || !translator || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    status.textContent = "このブラウザでは利用できません";
    start.disabled = true;
    return;
  }
  const recognition = new Recognition();
  recognition.lang = "en-US";
  recognition.continuous = false;
  recognition.interimResults = false;
  let active = false;
  let busy = false;
  let generation = 0;
  let retry = null;
  let recognizing = false;
  let failures = 0;
  let captionOwned = false;
  function captionState(value) {
    const node = document.getElementById("voice-live-caption-state");
    if (captionOwned && node) node.textContent = value;
  }
  function scheduleListen(delay = 300) {
    clearTimeout(retry);
    if (active && !busy && !recognizing) retry = setTimeout(listen, delay);
  }
  function listen() {
    if (!active || busy || recognizing) return;
    try { recognizing = true; recognition.start(); status.textContent = "英語を聞き取り中"; }
    catch { recognizing = false; status.textContent = "音声認識を開始できません"; active = false; start.disabled = false; stop.disabled = true; }
  }
  recognition.onresult = async (event) => {
    const text = String(event.results?.[event.resultIndex]?.[0]?.transcript || "").trim();
    if (!active || !text || busy) return;
    busy = true;
    failures = 0;
    const run = generation;
    const recognizedAt = new Date().toISOString();
    original.textContent = `原文: ${text}`;
    if (analysis && globalThis.WpsSpeechMarketAnalysis) {
      const candidate = globalThis.WpsSpeechMarketAnalysis.analyze(text);
      let saved = false;
      try { saved = globalThis.WpsSpeechMarketAnalysis.save(window.localStorage, candidate, recognizedAt); } catch { /* Storage may be unavailable. */ }
      const direction = candidate.direction === "up" ? "上方向候補" : candidate.direction === "down" ? "下方向候補" : "方向保留";
      analysis.textContent = `${direction}: ${candidate.explanation} ${candidate.status}。${saved ? "この端末に保存" : "端末への保存は未確認"}`;
    }
    status.textContent = "翻訳中";
    let result = null;
    try { result = await translator.translate(text); } catch { /* Display the failure and continue listening. */ }
    if (!active || run !== generation) return;
    if (!result) { translated.textContent = "翻訳できませんでした。原文をご確認ください。"; busy = false; scheduleListen(); return; }
    if (globalThis.WpsHeadlineTranslator.missingNumbers(text, result)
      || globalThis.WpsHeadlineTranslator.unsupportedNumbers?.(text, result)
      || globalThis.WpsHeadlineTranslator.unsupportedCurrency?.(text, result)) {
      translated.textContent = `機械翻訳: ${result}（数値または通貨名が原文と異なる可能性があるため読み上げを保留。原文を確認）`;
      busy = false;
      scheduleListen();
      return;
    }
    translated.textContent = `機械翻訳: ${result}（原文確認が必要）`;
    const utterance = new SpeechSynthesisUtterance(result);
    utterance.lang = "ja-JP";
    utterance.onstart = () => {
      if (!active || run !== generation) return;
      status.textContent = "日本語を読み上げ中";
      if (typeof globalThis.showVoiceCaption === "function") {
        globalThis.showVoiceCaption({ text: result, source: "マイク音声・出典未確認（機械翻訳）", at: recognizedAt, timeLabel: "認識時刻" });
        captionOwned = true;
      }
    };
    utterance.onend = () => { if (active && run === generation) { captionState("読み上げ完了"); captionOwned = false; busy = false; scheduleListen(); } };
    utterance.onerror = () => { if (active && run === generation) { captionState("読み上げ停止"); captionOwned = false; busy = false; scheduleListen(); } };
    window.speechSynthesis.speak(utterance);
  };
  recognition.onend = () => { recognizing = false; scheduleListen(failures ? Math.min(30000, 1000 * 2 ** Math.min(failures, 5)) : 300); };
  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture") {
      active = false; start.disabled = false; stop.disabled = true;
      status.textContent = "マイクの許可・接続を確認してください";
    } else if (event.error !== "no-speech" && event.error !== "aborted") {
      failures += 1;
      status.textContent = "音声認識に失敗しました。再試行します";
    }
  };
  start.addEventListener("click", () => { generation++; active = true; busy = false; failures = 0; start.disabled = true; stop.disabled = false; if (!recognizing) listen(); });
  stop.addEventListener("click", () => { generation++; active = false; busy = false; clearTimeout(retry); recognition.abort(); window.speechSynthesis.cancel(); captionState("読み上げ停止"); captionOwned = false; start.disabled = false; stop.disabled = true; status.textContent = "停止中"; });
})();
