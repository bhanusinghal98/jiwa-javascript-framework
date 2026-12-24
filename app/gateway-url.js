const isLoopback = (host) => ["localhost", "127.0.0.1", "[::1]"].includes(host);
// Addresses that only exist inside a home or office network. Names ending in
// .local are answered by a device on the same network, never by public DNS.
function isPrivateHost(host) {
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return (
      a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    );
  }
  // fc00::/7 and fe80::/10. URL drops leading zeros, so a shorter first group
  // like fd:: is 00fd:: and belongs to the internet.
  return (
    /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host) ||
    /^[a-z0-9-]+\.local$/.test(host)
  );
}
// Use the same URL for the settings preview, credential lookup and requests.
function normalizeBaseUrl(value) {
  const input = typeof value === "string" ? value.trim() : "";
  const url = URL.parse(input);
  if (
    !url ||
    !/^https?:\/\/[^/]/i.test(input) ||
    /[\s\\?#]/.test(input) ||
    url.username ||
    url.password
  )
    throw Error(
      "Enter a base URL like https://gateway.example.com/v1 without credentials, a query or a fragment.",
    );
  if (
    url.protocol === "http:" &&
    !isLoopback(url.hostname) &&
    !isPrivateHost(url.hostname)
  )
    throw Error(
      "Use an address that starts with https://. Without it, only servers on your own network are allowed.",
    );

  // Accept a pasted Chat Completions URL without duplicating the route.
  const path = url.pathname
    .replace(/\/+$/, "")
    .replace(/\/+chat\/completions$/, "");
  if (path.endsWith("/chat/completions"))
    throw Error("Enter the base URL without repeated /chat/completions paths.");
  return url.origin + path;
}

// Keep the configured root unchanged for credential binding.
function chatCompletionsPath(root) {
  return /^https:\/\/[a-z0-9-]+\.openai\.azure\.com$/.test(root)
    ? "/openai/v1/chat/completions"
    : "/chat/completions";
}

if (typeof module !== "undefined")
  module.exports = {
    normalizeBaseUrl,
    chatCompletionsPath,
    isLoopback,
    isPrivateHost,
  };
