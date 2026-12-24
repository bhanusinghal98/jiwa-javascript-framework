// Dashboard only. No recorder, IPC, output speakers or model connection.
function microphoneCheck(button, meter, result) {
  let run;
  const release = (stream) => stream?.getTracks().forEach((t) => t.stop());
  function stop(message = "") {
    if (!run) return;
    const current = run;
    run = null;
    clearTimeout(current.timeout);
    clearInterval(current.sample);
    release(current.stream);
    current.context?.close().catch(() => {});
    button.textContent = "Test microphone";
    meter.hidden = true;
    meter.value = 0;
    result.textContent = message;
  }
  async function start() {
    if (run) return stop();
    const current = (run = {});
    button.textContent = "Stop test";
    result.textContent = "Waiting for microphone access…";
    current.timeout = setTimeout(
      () => stop("Check microphone permissions, then try again."),
      20000,
    );
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (run !== current) return release(stream);
      current.stream = stream;
      const track = stream.getAudioTracks()[0];
      const disconnected = () => {
        if (run === current)
          stop("Microphone disconnected. Reconnect it and test again.");
      };
      if (!track || track.readyState === "ended") return disconnected();
      track.onended = disconnected;
      const context = (current.context = new AudioContext());
      const analyser = context.createAnalyser();
      // Cover the entire 50 ms poll interval, including short syllables
      // that would fall between two 1024-sample reads at 48 kHz.
      analyser.fftSize = (context.sampleRate || 48000) > 81920 ? 8192 : 4096;
      context.createMediaStreamSource(stream).connect(analyser);
      await context.resume();
      if (run !== current) return;
      const buffer = new Float32Array(analyser.fftSize);
      let heard = 0;
      result.textContent =
        "Speak now · " + (track.label || "Default microphone");
      meter.hidden = false;
      current.sample = setInterval(() => {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (const v of buffer) sum += v * v;
        const rms = Math.sqrt(sum / buffer.length);
        meter.value = Math.min(100, Math.round(400 * Math.sqrt(rms)));
        if (rms > 0.0116) heard++;
      }, 50);
      clearTimeout(current.timeout);
      current.timeout = setTimeout(
        () =>
          stop(
            heard >= 4
              ? "Microphone is picking up sound."
              : "No clear signal. Check the default input, mute switch and microphone level.",
          ),
        6000,
      );
    } catch (error) {
      if (run !== current) return;
      stop(
        error.name === "NotAllowedError"
          ? "Allow microphone access for Jiwa in system settings."
          : error.name === "NotFoundError"
            ? "No microphone found. Connect one and try again."
            : "Microphone unavailable. Check the input device or close other audio apps.",
      );
    }
  }
  button.onclick = start;
  return stop;
}
