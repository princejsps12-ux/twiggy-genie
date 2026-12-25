// Rewrites common Hinglish ordering phrases into the English forms the chat policy already handles.
// It never adds a confirmation: "haan" is matched by the confirmation check itself, unchanged.
// English text passes through as it is. Open requests ("kuch halka sa batao") are left for the model.
const numbers: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
};
const count = String.raw`(\d{1,3}|ek|do|teen|chaa?r|paa?nch|chhe|che|saat|aath|nau|das)`;
const asNumber = (word: string) => String(numbers[word.toLowerCase()] ?? word);
const openWords = /\b(?:kuch|kuchh|koi|kya|kaun|kaunsa|accha|achha|acha|halka|badhiya|something|anything)\b/i;
const orderVerb = String.raw`(?:chahiye|chaiye|chahie|mangwa do|mangwado|mangwao|manga do|mangao|order kar do|order kardo|order karo|bhej do|add kar do|add kardo|add karo|dila do|le aao)`;
const findVerb = String.raw`(?:dikhao|dikhaao|dikha do|dhundo|dhoondo|search karo)`;

export function englishFrom(message: string) {
  let text = message.trim().replace(/\s+/g, " ");
  text = text
    .replace(/(?:₹|rs\.?\s*)?(\d{1,6})\s*(?:rupaye|rupaiye|rupees|rs)?\s*(?:ke andar|ke neeche|se kam)\b/gi, "under $1")
    .replace(/(?:₹|rs\.?\s*)?(\d{1,6})\s*(?:rupaye|rupaiye|rupees|rs)?\s*tak\b/gi, "up to $1")
    .replace(/\b(\d{1,3})\s*(?:minutes?|mins?)\s*(?:mein|me|ke andar)\b/gi, "within $1 minutes")
    .replace(new RegExp(String.raw`\b${count}\s*(?:logon|logo|log|jan|jano|people)?\s*(?:ke liye|ke lie|keliye)\b`, "gi"),
      (_, n: string) => `for ${asNumber(n)}`);
  const plain = text.replace(/[.!?।]+$/u, "");

  if (/^(?:mera |meri |my )?order (?:kahan|kaha|kidhar)\b/i.test(plain) || /^(?:mere |mera )?order ka status\b/i.test(plain)) {
    return "where is my order";
  }
  if (/^(?:mera |my )?order cancel (?:kar do|kardo|karo|kar dijiye)$/i.test(plain)) return "cancel my order";
  const edit = plain.match(new RegExp(String.raw`^(?:isko|ise|usko|ye|yeh|quantity)?\s*${count}\s*(?:kar do|kardo|karo)$`, "i"));
  if (edit) return `make it ${asNumber(edit[1])}`;
  const option = plain.match(new RegExp(String.raw`^(?:option\s*)?${count}\s*(?:wala|wali|wale|waala|vala|number)(?:\s+(?:add karo|add kar do|de do|chahiye|le lo))?$`, "i"));
  if (option) return `option ${asNumber(option[1])}`;

  const order = plain.match(new RegExp(String.raw`^(?:mujhe |humein |hume |mere liye )?(.+?)\s+${orderVerb}(?:\s+(for \d{1,3}))?$`, "i"));
  if (order && !openWords.test(order[1])) {
    const dish = order[1].replace(new RegExp(String.raw`^${count}\s+`, "i"), (_, n: string) => `${asNumber(n)} `);
    return ["order", dish, order[2]].filter(Boolean).join(" ");
  }
  const find = plain.match(new RegExp(String.raw`^(?:mujhe )?(.+?)\s+${findVerb}$`, "i"));
  if (find && !openWords.test(find[1])) return `find ${find[1]}`;
  return text;
}
