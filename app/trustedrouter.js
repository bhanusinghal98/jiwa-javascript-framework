const { WhisperGateway } = require("./vercel");
const { routerModels } = require("./providers");

const base = "https://api.trustedrouter.com/v1";

async function trustedRouterModels(request = fetch) {
  const response = await request(base + "/models", {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("TrustedRouter model list unavailable.");
  const data = (await response.json())?.data;
  if (!Array.isArray(data))
    throw Error("TrustedRouter model list unavailable.");
  const eligible = data.filter(
    (model) =>
      typeof model?.id === "string" &&
      /^[~a-zA-Z0-9._:/-]{1,160}$/.test(model.id) &&
      Array.isArray(model.architecture?.input_modalities) &&
      Array.isArray(model.architecture?.output_modalities) &&
      model.architecture.output_modalities.includes("text") &&
      Array.isArray(model.supported_parameters),
  );
  const ids = new Set(routerModels(eligible).map(({ id }) => id));
  return [...ids].sort((a, b) => a.localeCompare(b)).map((id) => ({ id }));
}

class TrustedRouter extends WhisperGateway {
  static stream = true;
  static label = "TrustedRouter";
  static endpoint = base + "/chat/completions";
}

module.exports = { TrustedRouter, trustedRouterModels };
