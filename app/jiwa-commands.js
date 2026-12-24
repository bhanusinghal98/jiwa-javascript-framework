// "Hey Jiwa, …" typed or heard: drop the wake words before matching.
const { wake } = require("./wake.json");
const names = [...new Set(wake.map((w) => w.split(" ").slice(1).join(" ")))];
const prefix = new RegExp(
  "^(?:(?:hey|hi|hello|okay|ok) )?(?:" + names.join("|") + ")[ ,]+",
  "i",
);
function translateCommand(s, platform = process.platform) {
  const command = s.trimStart().replace(prefix, "");
  if (/^type /i.test(command)) return command;
  const raw = command.trimEnd();
  const exact = {
    "neeche karo": "scroll down",
    "upar karo": "scroll up",
    "agla tab": "next tab",
    "pichla tab": "previous tab",
    "numbers dikhao": "show numbers",
    "नंबर दिखाओ": "show numbers",
    "नीचे करो": "scroll down",
    "ऊपर करो": "scroll up",
    "naya tab": "new tab",
    "left click": "click",
    "left click karo": "click",
    "click karo": "click",
    "right click karo": "right click",
    "double click karo": "double click",
    "neeche scroll karo": "scroll down",
    "niche scroll karo": "scroll down",
    "scroll down karo": "scroll down",
    "upar scroll karo": "scroll up",
    "scroll up karo": "scroll up",
    "नीचे स्क्रॉल करो": "scroll down",
    "ऊपर स्क्रॉल करो": "scroll up",
    "राइट क्लिक करो": "right click",
    "लेफ्ट क्लिक करो": "click",
  };
  const clean = raw.toLowerCase().replace(/[.!?।]+$/u, "");
  if (Object.hasOwn(exact, clean)) return exact[clean];
  // Win+D shows the desktop. Windows only: on a Mac, Cmd+D duplicates files.
  if (
    platform === "win32" &&
    /^(?:(?:windows|window|win)(?: ?\+ ?| )d(?: key| button)? (?:dabao|daba do|daba de|dabado|press karo|press kar do|press kar de)|(?:desktop|डेस्कटॉप) (?:dikhao|dikha do|dikhado|pe jao|par jao|दिखाओ)|(?:sab|sabhi|saari|sari|saare|sare) (?:windows? )?minimi[sz]e (?:karo|kar do|kar de)|show (?:the )?desktop|go to (?:the )?desktop|minimi[sz]e (?:all|everything)(?: windows)?)$/u.test(
      clean,
    )
  )
    return "press meta+d";
  return raw
    .replace(
      /^(?:ab |phir |अब |फिर )?(notepad|(?:google )?chrome|calculator|settings|कैलकुलेटर|(?:गूगल )?क्रोम) (?:ko |को )?(kholo|khol lo|khol do|open karo|open kar do|खोलो|खोल लो|खोल दो)[.!?।]?$/i,
      "open $1",
    )
    .replace(/^open कैलकुलेटर$/, "open calculator")
    .replace(/^open (?:(?:गूगल )?क्रोम|google chrome)$/i, "open chrome")
    .replace(/^(likho|लिखो|type karo) +/i, "type ")
    .replace(/^(\d+) pe click karo$/i, "click $1");
}
function search(s, previous) {
  let text = s
    .trim()
    .replace(prefix, "")
    .replace(/^you tube\b/i, "youtube");
  text = text.replace(/^(?:usmein|usme|ab) (youtube|google) /i, "$1 ");
  if (/^google chrome\b/i.test(text)) return;
  if (/^search (youtube|google)$/i.test(text)) return "query";
  const home =
    /^(?:open |launch )?(youtube|google)(?: (?:ko )?(?:kholo|khol do|open karo|open kar do|खोलो))?[.!?]?$/i.exec(
      text,
    );
  if (home) return "https://www." + home[1].toLowerCase() + ".com/";
  const reversed = /^search (?:for )?(.+?) on (youtube|google)$/i.exec(text);
  if (reversed) text = reversed[2] + " " + reversed[1];
  if (previous && !/^(?:search )?(youtube|google)\b/i.test(text)) {
    const follow =
      /^(?:ab )?(?:usmein |usme |wahan )?(?:search (?:for )?(.+)|(.+?) search (?:karo|kar do))$/i.exec(
        text,
      );
    if (follow) text = previous + " " + (follow[1] || follow[2]);
  }
  const match =
    /^(?:search )?(youtube|google)(?: par| pe| mein| me| for)? (.+)$/i.exec(
      text,
    );
  if (!match) return;
  if (/^(?:search|search karo|search kar do)$/i.test(match[2])) return "query";
  const query = match[2]
    // "YouTube kholo aur lofi music search karo": opening the site is not
    // part of what to search for.
    .replace(
      /^(?:ko )?(?:kholo|khol do|khol ke|kholke|open karo|open kar do|open karke|खोलो|खोल दो|खोलकर)(?: (?:aur|and|then|phir|और|फिर))? /i,
      "",
    )
    .replace(/^search (?:for )?/i, "")
    .replace(/ search (?:karo|kar do)$/i, "")
    .trim();
  const yt = match[1].toLowerCase() === "youtube";
  const what = query
    // "…aur usme X": usme only says where, in the site just opened.
    .replace(
      /^(?:usmein|usme|uspe|us par|us pe|wahan|wahaan|उसमें|उसपे|वहां|वहाँ) /i,
      "",
    )
    // "lofi music chalao": the verb is not part of the search.
    .replace(
      / (?:kholo|khol do|open karo|open kar do|chalao|chala do|play karo|play kar do|lagao|laga do|dikhao|dikha do|dhundo|dhoondo|search karo|search kar do|खोलो|खोल दो|चलाओ|लगाओ|दिखाओ|ढूंढो)$/i,
      "",
    )
    .trim();
  if (!what || what.length > 300) return "query";
  // "yashudeveloper channel kholo": a search for channels only, so the
  // channel is the first result even when its handle is spelled differently.
  const channel = yt
    ? /^(?:open )?(.+?) (?:ka |ki |का |की )?(?:channel|चैनल)$/i.exec(what)
    : null;
  if (channel)
    return (
      "https://www.youtube.com/results?search_query=" +
      encodeURIComponent(channel[1].toWellFormed()) +
      "&sp=EgIQAg%253D%253D"
    );
  return (
    (yt
      ? "https://www.youtube.com/results?search_query="
      : "https://www.google.com/search?q=") +
    encodeURIComponent(what.toWellFormed())
  );
}
// "Notepad kholo aur usme hello likho" → ["Notepad kholo", "usme hello likho"].
// Only the first joining word splits, and the caller checks that the first
// part is a whole command of its own. Text to type is never split.
const joiner =
  /,?\s+(?:aur phir|aur fir|and then|uske baad|iske baad|aur|and|phir|fir|then|और फिर|उसके बाद|और|फिर)\s+/i;
function splitCommand(s) {
  const command = s.trim().replace(prefix, "");
  if (/^(?:type|likho|लिखो|type karo) /i.test(command)) return [command];
  // A spoken "khol ke" joins the launch to the work inside the app.
  // Keep the rest intact, including source code, punctuation and case.
  const linked =
    /^(.{1,85}?)\s+(?:khol ?ke|khol ?kar|open kar ?ke|खोल ?के|खोलकर|ओपन कर ?के)[, ]+(?:aur |फिर |और )?(.+)$/isu.exec(
      command,
    );
  if (linked && !joiner.test(linked[1]))
    return [linked[1] + " kholo", linked[2]];
  const separated =
    /^((?:(?:open|launch|start) [^,।\n]{1,75}?|[^,।\n]{1,75}? (?:kholo|khol (?:do|de|lo)|open karo|खोलो|खोल (?:दो|दे|लो))))(?:[,।]\s*|\.\s+|\s+(?=usme(?:in)? |uske andar |उसमें |उसके अंदर ))(?!(?:and |aur |then |phir |फिर |और ))(.+)$/isu.exec(
      command,
    );
  if (separated && !joiner.test(separated[1]) && !/^\s/.test(separated[2]))
    return [separated[1], separated[2]];
  const at = joiner.exec(command);
  if (!at || !at.index) return [command];
  const rest = command.slice(at.index + at[0].length).trim();
  return rest ? [command.slice(0, at.index), rest] : [command];
}
// A later command that only makes sense after the current one.
const followUp =
  /^(?:phir|fir|then|and then|aur phir|uske baad|iske baad|फिर|उसके बाद) +(.+)$/i;
module.exports = { translateCommand, search, splitCommand, followUp };
