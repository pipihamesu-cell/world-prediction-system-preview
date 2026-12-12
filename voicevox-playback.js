(function () {
  function createPlayer({ fetchImpl = fetch, makeAudio = () => new Audio(), makeUrl = (blob) => URL.createObjectURL(blob),
    revokeUrl = (url) => URL.revokeObjectURL(url), onStatus = () => {} } = {}) {
    let generation = 0;
    let busy = false;
    let controller = null;
    let audio = null;
    let url = null;
    let finish = null;

    function cleanup() {
      if (url) revokeUrl(url);
      url = null;
      audio = null;
      finish = null;
      controller = null;
    }
    function stop() {
      generation += 1;
      controller?.abort();
      audio?.pause();
      finish?.();
      cleanup();
      busy = false;
    }
    async function play(chunks, speaker, { onChunkStart = () => {} } = {}) {
      stop();
      const run = generation;
      busy = true;
      try {
        for (const [index, text] of chunks.entries()) {
          if (run !== generation) return;
          controller = new AbortController();
          onStatus("VOICEVOX音声を準備中");
          const response = await fetchImpl("/api/voicevox/synthesis", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ text, speaker }), signal: controller.signal
          });
          if (!response.ok) throw new Error("音声生成に失敗しました");
          const blob = await response.blob();
          if (run !== generation) return;
          url = makeUrl(blob);
          audio = makeAudio();
          audio.src = url;
          await new Promise((resolve, reject) => {
            finish = resolve;
            audio.onended = resolve;
            audio.onerror = () => reject(new Error("音声再生に失敗しました"));
            Promise.resolve(audio.play()).then(() => { if (run === generation) { onStatus("VOICEVOX読み上げ中"); onChunkStart(index, text); } }, reject);
          });
          if (run !== generation) return;
          cleanup();
        }
        if (run === generation) onStatus("報告中");
      } catch (error) {
        if (run === generation) throw error;
      } finally {
        if (run === generation) { cleanup(); busy = false; }
      }
    }
    return { play, stop, isPlaying: () => busy };
  }
  globalThis.WpsVoicevoxPlayback = { createPlayer };
})();
