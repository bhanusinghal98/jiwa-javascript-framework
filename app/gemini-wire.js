// Gemini Live uses two different WebSocket protocols. Keep the Google key on
// Google's endpoint and the OpenRouter bearer token on OpenRouter's endpoint.
const { tool } = require("./commands");
const { instructions } = require("./realtime");

function prompt(preferences) {
  return (
    instructions +
    "\nFor Hinglish, 'Chrome band kar de' means close_window with text chrome. On Windows 'Is window ko left side mein laga do' means snap_left with text active. For a named window use the app name, e.g. paint. Use window actions instead of keyboard shortcuts. For 'Connect pe click karo', locate the visible Connect button in the latest frame and click it. Complete each part of the user's request in order, checking the new screen before continuing. Do not stop at a verbal promise." +
    "\nYou receive a live desktop view. Wait for a spoken or typed request. Never act on a screen change alone. Call desktop immediately without narration. Wait for its result and the new screen before the next batch. For a single action, call the tool once. Do not repeat a scroll, keypress, click or label while the interface is updating. After success reply with one short sentence.\nUser preferences: " +
    (preferences || "")
  );
}

// Live output is 24 kHz mono PCM16, independent of the microphone rate.
function pcm(data) {
  if (
    typeof data !== "string" ||
    !data.length ||
    data.length > 512000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return [];
  const bytes = Buffer.from(data, "base64");
  return bytes.length && bytes.length % 2 === 0 ? [bytes] : [];
}

function google(key, model, preferences) {
  return {
    url:
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" +
      encodeURIComponent(key),
    rate: 16000,
    setup: (handle) => ({
      setup: {
        model: "models/" + model,
        generationConfig: { responseModalities: ["AUDIO"] },
        systemInstruction: { parts: [{ text: prompt(preferences) }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: { silenceDurationMs: 550 },
        },
        contextWindowCompression: { slidingWindow: {} },
        sessionResumption: handle ? { handle } : {},
        tools: [
          {
            functionDeclarations: [
              {
                name: tool.name,
                description: tool.description,
                parametersJsonSchema: tool.parameters,
                behavior: "NON_BLOCKING",
              },
            ],
          },
        ],
      },
    }),
    audio: (data) => ({
      realtimeInput: { audio: { mimeType: "audio/pcm;rate=16000", data } },
    }),
    image: (data) => ({
      realtimeInput: { video: { mimeType: "image/jpeg", data } },
    }),
    // Realtime audio/video streams can be reordered. For a typed command,
    // deliver the exact screen and prompt together as an ordered user turn.
    text: (text, data) => [
      {
        clientContent: {
          turns: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType: "image/jpeg", data } },
                { text },
              ],
            },
          ],
          turnComplete: true,
        },
      },
    ],
    results: (calls, data, finished = false) => {
      if (finished) for (const call of calls) call.scheduling = "SILENT";
      else if (data)
        calls.at(-1).parts = [{ inlineData: { mimeType: "image/jpeg", data } }];
      return [{ toolResponse: { functionResponses: calls } }];
    },
    read(e) {
      const content = e.serverContent;
      return {
        ready: !!e.setupComplete,
        resume: e.sessionResumptionUpdate,
        renew: !!e.goAway,
        started: e.voiceActivity?.type === "ACTIVITY_START",
        ended:
          e.voiceActivity?.type === "ACTIVITY_END" ||
          content?.inputTranscription?.finished === true ||
          undefined,
        spoken:
          e.voiceActivity?.type === "ACTIVITY_END" ||
          !!content?.inputTranscription?.text?.trim(),
        transcript: content?.inputTranscription?.text,
        interrupted: content?.interrupted,
        cancelled: e.toolCallCancellation?.ids,
        audio: content?.modelTurn?.parts?.flatMap(({ inlineData }) =>
          /^audio\/pcm;\s*rate=24000$/i.test(inlineData?.mimeType)
            ? pcm(inlineData.data)
            : [],
        ),
        delta: content?.outputTranscription?.text,
        calls: e.toolCall?.functionCalls,
        done:
          content?.turnComplete && content.interactionStatus !== "IN_PROGRESS",
        error: !!e.error,
      };
    },
  };
}

function router(key, model, preferences) {
  const item = (item) => ({ type: "conversation.item.create", item });
  const message = (part) =>
    item({ type: "message", role: "user", content: [part] });
  const respond = { type: "response.create" };
  return {
    url:
      "wss://openrouter.ai/api/alpha/realtime?model=" +
      encodeURIComponent(model),
    headers: { Authorization: "Bearer " + key, "X-Title": "Opensky" },
    rate: 24000,
    setup: () => ({
      type: "session.update",
      session: {
        type: "realtime",
        output_modalities: ["audio"],
        instructions: prompt(preferences),
        tools: [tool],
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            turn_detection: { type: "server_vad", silence_duration_ms: 550 },
          },
        },
      },
    }),
    audio: (audio) => ({ type: "input_audio_buffer.append", audio }),
    image: (data) =>
      message({
        type: "input_image",
        image_url: "data:image/jpeg;base64," + data,
      }),
    text: (text) => [message({ type: "input_text", text }), respond],
    results: (calls, _data, finished = false) => [
      ...calls.map((c) =>
        item({
          type: "function_call_output",
          call_id: c.id,
          output: c.response.output,
        }),
      ),
      ...(finished ? [] : [respond]),
    ],
    read(e) {
      switch (e.type) {
        case "session.created":
          return { setup: true };
        case "session.updated":
          return { ready: true };
        case "input_audio_buffer.speech_started":
          return { started: true };
        case "input_audio_buffer.speech_stopped":
          return { spoken: true };
        case "conversation.item.input_audio_transcription.completed":
          return { spoken: !!e.transcript?.trim(), transcript: e.transcript };
        case "response.output_audio.delta":
          return { audio: pcm(e.delta) };
        case "response.output_audio_transcript.delta":
        case "response.output_text.delta":
          return { delta: e.delta };
        case "response.done": {
          if (e.response.status === "cancelled") return { interrupted: true };
          if (e.response.status !== "completed") return { error: true };
          const calls = e.response.output?.filter(
            (i) => i.type === "function_call",
          );
          if (!calls?.length) return { done: true };
          return {
            calls: calls.map((c) => ({
              id: c.call_id,
              name: c.name,
              args: c.status === "completed" ? JSON.parse(c.arguments) : null,
            })),
          };
        }
        case "error":
          return { error: true };
        case "openrouter.session.cost":
          return { cost: e.cost_dollars };
        default:
          return {};
      }
    },
  };
}
module.exports = { google, router };
