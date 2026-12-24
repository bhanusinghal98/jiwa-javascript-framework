// USD per million tokens. Pricing sources and workload assumptions: docs/costs.md.
const rates = {
  realtime: {
    text: 4,
    image: 5,
    audio: 32,
    output: 24,
    cached: { text: 0.4, image: 0.5, audio: 0.4 },
  },
  mini: {
    text: 0.6,
    image: 0.8,
    audio: 10,
    output: 2.4,
    cached: { text: 0.06, image: 0.08, audio: 0.3 },
  },
  gateway: { input: 5.4, output: 27 },
  // Off-peak, cache miss. Peak hours cost twice as much.
  deepseek: { input: 0.15, output: 0.6 },
  router: { text: 3, image: 3, audio: 3, output: 15 },
  gemini: { text: 0.75, image: 1, audio: 3, output: 4.5, speech: 12 },
};
const scenarios = [
  { name: "Light", requests: 10, seconds: 4, rounds: 1, session: 1 },
  { name: "Regular", requests: 30, seconds: 6, rounds: 2, session: 3 },
  { name: "Heavy", requests: 60, seconds: 8, rounds: 3, session: 5 },
];
// Live includes time between commands. Budget for changed frames, a new
// observation after each tool, and the previous context on every response.
function geminiHourly(
  { requests, rounds, session },
  liveSeconds = 20,
  fps = 0.5,
) {
  const rate = rates.gemini;
  let total = 0,
    text = 1000,
    audio = 0,
    image = 0;
  for (let n = 0; n < session; n++) {
    audio += liveSeconds * 25;
    image += Math.ceil(liveSeconds * fps) * 258;
    for (let i = 0; i < rounds; i++) {
      text += i ? 80 : 20;
      if (i) image += 258;
      total += text * rate.text + audio * rate.audio + image * rate.image;
      const spoken = i === rounds - 1 ? 50 : 0;
      total += 100 * rate.output + spoken * rate.speech;
      text += 100;
      audio += spoken;
    }
  }
  return (total * requests) / session / 1e6;
}
function hourly(
  { requests, seconds, rounds, session },
  cache = 0.75,
  model = rates.realtime,
) {
  let realtime = 0,
    gateway = 0,
    deepseek = 0,
    router = 0;
  // OpenAI accumulates conversation items until a session is stopped.
  const history = { text: 0, image: 0, audio: 0 };
  for (let n = 0; n < session; n++) {
    for (let i = 0; i < rounds; i++) {
      const added = {
        text: (n === 0 && i === 0 ? 1000 : 0) + (i ? 80 : 20),
        image: (i ? 1 : 2) * 1100,
        audio: i ? 0 : Math.ceil((seconds + 0.6) * 10),
      };
      for (const k of Object.keys(history)) {
        realtime +=
          added[k] * model[k] +
          history[k] * ((1 - cache) * model[k] + cache * model.cached[k]);
        history[k] += added[k];
      }
      realtime += 100 * model.output;
      history.text += 100;
      // The gateway receives the Whisper transcript as text and one new screenshot.
      const chatText = 1000 + 20 + Math.min(n, 4) * 120 + i * 180;
      gateway +=
        (chatText + 1100) * rates.gateway.input + 100 * rates.gateway.output;
      deepseek +=
        (chatText + 1100) * rates.deepseek.input + 100 * rates.deepseek.output;
      // OpenRouter resends the audio and tool history but only the newest image.
      router +=
        chatText * rates.router.text +
        1120 * rates.router.image +
        Math.ceil((seconds + 0.6) * 32) * rates.router.audio +
        100 * rates.router.output;
    }
  }
  const scale = requests / session / 1e6;
  return {
    realtime: realtime * scale,
    router: router * scale,
    gateway: gateway * scale,
    deepseek: deepseek * scale,
  };
}
function table() {
  const lines = [
    "| Activity | Connection | 1 hour | 5 hours | 8 hours |",
    "| --- | --- | ---: | ---: | ---: |",
  ];
  for (const s of scenarios) {
    const { realtime, router, gateway, deepseek } = hourly(s);
    for (const [label, price] of [
      ["OpenAI Realtime", realtime],
      ["OpenAI Realtime mini", hourly(s, 0.75, rates.mini).realtime],
      ["OpenRouter · Gemini 4 Neon", router],
      ["Vercel AI Gateway · Gemini 4 Neon Fast", gateway],
      ["DeepSeek · V4.1 Flash off-peak", deepseek],
      ["Gemini Live · 20 s per request", geminiHourly(s)],
    ]) {
      lines.push(
        "| " +
          [
            s.name,
            label,
            ...[1, 5, 8].map((h) => "$" + (price * h).toFixed(2)),
          ].join(" | ") +
          " |",
      );
    }
  }
  const fullHour = geminiHourly(scenarios[1], 120);
  lines.push(
    "| Regular | Gemini Live · 60 min per hour | " +
      [1, 5, 8].map((h) => "$" + (h * fullHour).toFixed(2)).join(" | ") +
      " |",
  );
  return lines.join("\n");
}
if (require.main === module) {
  console.log(table());
  console.log(
    "\nRegular, no Realtime cache hits: $" +
      hourly(scenarios[1], 0).realtime.toFixed(2) +
      "/hour",
  );
}
module.exports = { hourly, geminiHourly, scenarios, table };
