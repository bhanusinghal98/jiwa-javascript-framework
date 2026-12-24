const { serviceName } = require("./ai");
const {
  normalizeBaseUrl,
  chatCompletionsPath,
  isLoopback,
} = require("./gateway-url");

// Prove that a key works before replacing the connection someone already has.
// These reads cost nothing and carry no voice, screen or request.
const checks = {
  openai: (model) => ["https://api.openai.com/v1/models/" + model],
  gemini: (model) => [
    "https://generativelanguage.googleapis.com/v1beta/models/" + model,
    "x-goog-api-key",
  ],
  openrouter: () => ["https://openrouter.ai/api/v1/key"],
  vercel: () => ["https://ai-gateway.vercel.sh/v1/credits"],
  deepseek: () => ["https://api.deepseek.com/models"],
};
checks.api = checks.openai;
checks.google = checks.gemini;
checks.routerlive = checks.openrouter;

class Refused extends Error {
  constructor(text, values) {
    super(text.replace(/\{(\w+)\}/g, (match, name) => values?.[name] ?? match));
    Object.assign(this, { text, values });
  }
}
async function checkKey(id, model, key, request = fetch) {
  const service = serviceName(id);
  const values = { service };
  // TrustedRouter lists its models to anyone, so only a real request can tell.
  const [url, header] = checks[id]?.(encodeURIComponent(model)) || [
    "https://api.trustedrouter.com/v1/chat/completions",
  ];
  const init = checks[id]
    ? {}
    : {
        method: "POST",
        body: JSON.stringify({
          model,
          max_tokens: 1,
          messages: [{ role: "user", content: "Hi" }],
        }),
      };
  const response = await request(url, {
    ...init,
    headers: {
      ...(header ? { [header]: key } : { Authorization: "Bearer " + key }),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  }).catch(() => {
    throw new Refused(
      "Couldn’t reach {service}. Check your internet connection, then try again.",
      values,
    );
  });
  response.body?.cancel().catch(() => {});
  const { status } = response;
  if (status === 401 || (header && [400, 403].includes(status)))
    throw new Refused(
      "{service} didn’t accept this key. Copy the whole key and try again.",
      values,
    );
  if (status === 404)
    throw new Refused(
      "This key can’t use that model. Choose another one.",
      values,
    );
  if (status === 402 || status === 429)
    throw new Refused(
      "{service} accepted the key, but the account is out of credit or over its limit.",
      values,
    );
  if (status >= 500)
    throw new Refused("{service} isn’t answering. Try again soon.", values);
}

// Red on the left, blue on the right. Only a model that sees can say so.
const testPicture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAO0lEQVR42u3PMQ0AAAgDMKRMCv5VIAUNHHxNaqA1yav0vCoBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgasFzfqAiJsnL68AAAAASUVORK5CYII=";
const likelySighted = (id) =>
  /vl|vision|llava|gemma|pixtral|mini-?cpm|gpt-|claude|gemini|moondream|internvl|glm.*v|llama-?4|qwen3\.5|omni/i.test(
    id,
  );
const unlikely = (id) =>
  /embed|whisper|tts|rerank|moderation|dall-e|speech|guard/i.test(id);

async function serverRequest(root, path, key, request, data, ms = 8000) {
  const response = await request(root + path, {
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    headers: {
      ...(key ? { Authorization: "Bearer " + key } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal: AbortSignal.timeout(ms),
  });
  if (response.status === 401 || response.status === 403)
    throw new Refused(
      "This server needs a key, or didn’t accept the one you entered.",
    );
  if (!response.ok) throw Error("The server returned " + response.status);
  return response.json();
}
async function sees(root, model, key, request) {
  try {
    const reply = await serverRequest(
      root,
      chatCompletionsPath(root),
      key,
      request,
      {
        model,
        max_tokens: 300,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "This picture has two colors side by side. Name the color on the left, then the color on the right. Answer with two words.",
              },
              { type: "image_url", image_url: { url: testPicture } },
            ],
          },
        ],
      },
      60000,
    );
    const text = reply?.choices?.[0]?.message?.content;
    return typeof text === "string" && /red\b[\s\S]*\bblue/i.test(text);
  } catch (error) {
    if (error instanceof Refused) throw error;
    return false;
  }
}
// Find out what a server has and which models can see. Sends only a tiny test
// picture, one model at a time, since loading one can fill the memory.
async function inspectServer(address, key, request = fetch) {
  const root = normalizeBaseUrl(address);
  const listPath = chatCompletionsPath(root).replace(
    "/chat/completions",
    "/models",
  );
  const list = await serverRequest(root, listPath, key, request).catch(
    (error) => {
      if (error instanceof Refused) throw error;
      throw new Refused("No answer from this address.");
    },
  );
  const ids = (Array.isArray(list?.data) ? list.data : [])
    .map((m) => m?.id)
    .filter((id) => typeof id === "string" && /^[^\p{Cc}]{1,256}$/u.test(id))
    .filter((id) => !unlikely(id));
  if (!ids.length)
    throw new Refused("This server didn’t list any models. Load one first.");
  ids.sort((a, b) => Number(likelySighted(b)) - Number(likelySighted(a)));
  // A hosted catalogue can have hundreds. Test a few and leave the rest open.
  const test = ids.slice(0, 4);
  const models = [];
  for (const id of test)
    models.push({ id, sees: await sees(root, id, key, request) });
  for (const id of ids.slice(4, 200)) models.push({ id, sees: null });
  models.sort(
    (a, b) =>
      Number(b.sees ?? 0.5) - Number(a.sees ?? 0.5) || a.id.localeCompare(b.id),
  );
  return {
    root,
    models,
    open: root.startsWith("http:") && !isLoopback(new URL(root).hostname),
  };
}
module.exports = { checkKey, inspectServer, Refused, testPicture };
