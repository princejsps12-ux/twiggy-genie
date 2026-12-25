import { expect, it } from "vitest";
import { englishFrom } from "@/server/chat/hinglish";
import { searchPreferences } from "@/server/chat/options";

it.each([
  ["mujhe kadai paneer chahiye", "order kadai paneer"],
  ["do masala dosa order kar do", "order 2 masala dosa"],
  ["biryani mangwa do 2 logon ke liye", "order biryani for 2"],
  ["teen samosa bhej do", "order 3 samosa"],
  ["paneer butter masala dikhao", "find paneer butter masala"],
  ["5 wala", "option 5"],
  ["paanch wala add karo", "option 5"],
  ["isko do kar do", "make it 2"],
  ["mera order kahan hai?", "where is my order"],
  ["order cancel kar do", "cancel my order"],
])("reads %s as %s", (hinglish, english) => {
  expect(englishFrom(hinglish)).toBe(english);
});

it.each(["bhook lagi hai, kuch halka sa batao", "kuch spicy chahiye", "yes", "haan", "nahi", "Find Kadai Paneer",
  "order 10 paneer biryanis for the office", "do you have dosa?", "make it 2"])("leaves %s for the existing rules", (message) => {
  expect(englishFrom(message)).toBe(message);
});

it("keeps Hinglish price and time limits in search filters", () => {
  expect(searchPreferences("kuch spicy khana hai 300 ke andar").filters).toMatchObject({ max_price: 299.99, min_spice_level: 3 });
  expect(searchPreferences("dosa 250 tak, 30 minute mein").filters).toMatchObject({ max_price: 250, max_eta_minutes: 30 });
});
