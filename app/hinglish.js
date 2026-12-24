// Hinglish replies are shown in Latin letters. Spoken Hindi often comes back
// transcribed in Devanagari, so spell it the way people type Hinglish:
// "ठीक है, यूट्यूब खोल दिया" becomes "theek hai, YouTube khol diya".
const nfc = (text) => text.normalize("NFC");

const consonants = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  ङ: "n",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ञ: "n",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  ळ: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
};
// A dot below (nukta) marks sounds borrowed from Urdu and English.
const nukta = {
  क: "q",
  ख: "kh",
  ग: "gh",
  ज: "z",
  ड: "r",
  ढ: "rh",
  फ: "f",
  य: "y",
};
// "A", "I" and "U" are long vowels; their spelling depends on the syllable.
const vowels = {
  अ: "a",
  आ: "A",
  इ: "i",
  ई: "I",
  उ: "u",
  ऊ: "U",
  ऋ: "ri",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
  ऑ: "o",
  ऍ: "e",
  ऎ: "e",
  ऒ: "o",
};
const signs = {
  "ा": "A",
  "ि": "i",
  "ी": "I",
  "ु": "u",
  "ू": "U",
  "ृ": "ri",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "ॉ": "o",
  "ॅ": "e",
  "ॆ": "e",
  "ॊ": "o",
};
const virama = "्",
  dot = "़",
  nasals = new Set(["ं", "ँ"]),
  visarga = "ः";

// Short, common words where letter rules give an unusual spelling, and
// English words people say in Hinglish.
const words = new Map(
  Object.entries({
    है: "hai",
    हैं: "hain",
    मैं: "main",
    में: "mein",
    नहीं: "nahi",
    नही: "nahi",
    हूँ: "hoon",
    हूं: "hoon",
    हाँ: "haan",
    हां: "haan",
    क्या: "kya",
    यह: "yeh",
    वह: "woh",
    ये: "ye",
    वो: "wo",
    और: "aur",
    भी: "bhi",
    ही: "hi",
    तो: "to",
    कि: "ki",
    की: "ki",
    के: "ke",
    का: "ka",
    को: "ko",
    से: "se",
    पर: "par",
    अब: "ab",
    अभी: "abhi",
    सब: "sab",
    कुछ: "kuch",
    ठीक: "theek",
    आप: "aap",
    हम: "hum",
    तुम: "tum",
    मुझे: "mujhe",
    मेरा: "mera",
    मेरी: "meri",
    मेरे: "mere",
    आपका: "aapka",
    आपको: "aapko",
    कर: "kar",
    करो: "karo",
    रहा: "raha",
    रही: "rahi",
    रहे: "rahe",
    गया: "gaya",
    गई: "gayi",
    गयी: "gayi",
    गए: "gaye",
    दिया: "diya",
    किया: "kiya",
    लिया: "liya",
    हो: "ho",
    होगा: "hoga",
    था: "tha",
    थी: "thi",
    थे: "the",
    एक: "ek",
    यहाँ: "yahan",
    वहाँ: "wahan",
    यहां: "yahan",
    वहां: "wahan",
    कहाँ: "kahan",
    कहां: "kahan",
    कैसे: "kaise",
    क्यों: "kyon",
    जी: "ji",
    ना: "na",
    न: "na",
    लेकिन: "lekin",
    क्योंकि: "kyonki",
    अपना: "apna",
    सही: "sahi",
    बहुत: "bahut",
    थोड़ा: "thoda",
    पहले: "pehle",
    फिर: "phir",
    बाद: "baad",
    चलो: "chalo",
    देखो: "dekho",
    बताओ: "batao",
    बोलो: "bolo",
    खोलो: "kholo",
    खोल: "khol",
    दो: "do",
    हुआ: "hua",
    हुई: "hui",
    हुए: "hue",
    वाला: "wala",
    वाली: "wali",
    वाले: "wale",
    समझ: "samajh",
    क्लिक: "click",
    स्क्रीन: "screen",
    यूट्यूब: "YouTube",
    सर्च: "search",
    वीडियो: "video",
    बटन: "button",
    ओपन: "open",
    टाइप: "type",
    ब्राउज़र: "browser",
    ब्राउजर: "browser",
    क्रोम: "Chrome",
    विंडो: "window",
    गूगल: "Google",
    सेटिंग्स: "settings",
    सेटिंग: "setting",
    फ़ाइल: "file",
    फाइल: "file",
    फोल्डर: "folder",
    ऐप: "app",
    लिंक: "link",
    पेज: "page",
    टैब: "tab",
    मैसेज: "message",
    ईमेल: "email",
    ओके: "okay",
    सॉरी: "sorry",
    प्लीज़: "please",
    प्लीज: "please",
    टास्क: "task",
    माउस: "mouse",
    कीबोर्ड: "keyboard",
    डाउनलोड: "download",
    अपलोड: "upload",
    चैनल: "channel",
    ऑप्शन: "option",
    बॉक्स: "box",
    एरर: "error",
    इंटरनेट: "internet",
    वेबसाइट: "website",
    अकाउंट: "account",
  }).map(([hindi, latin]) => [nfc(hindi), latin]),
);

function parse(word) {
  const units = [];
  for (const ch of word) {
    const last = units.at(-1);
    if (consonants[ch]) units.push({ raw: ch, c: consonants[ch], v: "a*" });
    else if (vowels[ch]) units.push({ c: "", v: vowels[ch], initial: true });
    else if (ch === dot && last?.raw && nukta[last.raw])
      last.c = nukta[last.raw];
    else if (signs[ch] && last?.c) last.v = signs[ch];
    else if (ch === virama && last?.c) last.v = "";
    else if (nasals.has(ch) && last) {
      last.nasal = true;
      last.anusvara = ch === "ं";
    } else if (ch === visarga && last) last.visarga = true;
  }
  return units;
}
// Hindi drops the "a" at the end of a word and between two pronounced
// syllables: करना is "karna", not "karana".
function dropSchwa(units) {
  const n = units.length;
  const last = units[n - 1];
  if (n > 1 && last.v === "a*" && !last.nasal) last.v = "";
  for (let i = n - 2; i > 0; i--) {
    const u = units[i];
    if (u.v !== "a*" || u.nasal || !u.c) continue;
    if (units[i - 1].v !== "" && units[i + 1].c && units[i + 1].v !== "")
      u.v = "";
  }
}
const labial = /^(?:p|ph|b|bh|m|f)$/;
function spell(units) {
  let out = "";
  units.forEach((u, i) => {
    const next = units[i + 1];
    const end = i === units.length - 1;
    // A syllable closed by a silent consonant keeps its long vowel: "naam".
    const closed = next && next.v === "";
    let c = u.c;
    if (c === "v" && !["i", "I", "u", "U", "ri"].includes(u.v)) c = "w";
    let v = u.v === "a*" ? "a" : u.v;
    if (v === "A") v = u.initial || closed || (u.nasal && end) ? "aa" : "a";
    else if (v === "I") v = closed ? "ee" : "i";
    else if (v === "U") v = closed || (u.nasal && end) ? "oo" : "u";
    let nasal = "";
    if (u.nasal) {
      if (v === "e" && end) v = "ei";
      nasal = u.anusvara && next && labial.test(next.c) ? "m" : "n";
    }
    // चाहिए is "chahiye": a glide joins "i" to a following vowel.
    const glide =
      /i$/.test(v) && next?.initial && ["e", "A", "a"].includes(next.v)
        ? "y"
        : "";
    out += c + v + nasal + (u.visarga ? "h" : "") + glide;
  });
  return out;
}
function romanizeWord(word) {
  const known = words.get(word);
  if (known) return known;
  const units = parse(word);
  if (!units.length) return "";
  dropSchwa(units);
  return spell(units);
}
function romanize(text) {
  if (typeof text !== "string" || !/[ऀ-ॿ]/.test(text)) return text;
  return nfc(text)
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/।|॥/g, ".")
    .replace(/[ऀ-ॿ‌‍]+/g, (word) => romanizeWord(word.replace(/[‌‍]/g, "")));
}
module.exports = { romanize };
