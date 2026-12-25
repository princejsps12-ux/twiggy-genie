import type { z } from "zod";
import type { PendingCheckout } from "@/db/schema";
import type { cartOutput } from "@/server/commerce/contracts";
import { CommerceError, reconfirmAtPaise } from "@/server/commerce/rules";
import { formatPaise } from "@/lib/money";
import { englishFrom } from "./hinglish";
import { describeChoices, normalized, searchableChoices, searchPreferences, type DishChoice, type DishSelection } from "./options";
import * as commerce from "./mcp-commerce";

export type ChatCart = z.infer<typeof cartOutput>;
export type ToolActivity = { tool: string; detail: string };
export type ChatTurn = {
  userId: string;
  profileDiet: string;
  message: string;
  pending: PendingCheckout | null;
  selection: DishSelection | null;
  setSelection: (value: DishSelection | null) => void;
  setPending: (value: PendingCheckout | null) => Promise<void>;
  text: (value: string) => void;
  activity: (value: ToolActivity) => void;
  cart: (value: ChatCart) => void;
  readOnlyAnswer: () => Promise<void>;
};

const quantityWords: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const affirmative = /^(?:yes|haan|han|हाँ|confirm|place it)[.!！]?$/iu;
const declined = /^(?:no|nahi|nahin|नहीं|wait|hold on|not now|don't|do not|cancel)[.!！]?$/iu;
// A bare dish request such as "order 10 paneer biryanis for the office". Anything with extra wording stays with the model.
const plainDishRequest = /^(?:please\s+)?(?:(?:order|add|get me|i want)\s+)?(?:(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+)?((?:[a-z]+\s+){0,3}?(?:biryani|dosa|idli|vada|noodles|rice|curry|manchurian|pizza|burger|pasta)s?)(?:\s+for\s+(?:the office|\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten))?(?:\s+please)?[.!]?$/i;
const vagueDishWords = /\b(?:a|an|some|any|something|anything|my|the|that|this|more|another|light|mild|spicy|less|not|non|veg|vegetarian|jain|cheap|good|best)\b/i;
const quantityEdit = /^make\s+(?:it|that)\s+(\d{1,3}|zero|one|two|three|four|five|six|seven|eight|nine|ten)[.!]?$/i;

function mentions(message: string, target: string) {
  return normalized(message).includes(normalized(target));
}

function quantityFrom(message: string, dishName: string) {
  const name = normalized(dishName).trim();
  const text = normalized(message);
  const start = text.indexOf(` ${name} `);
  const prior = start >= 0 ? text.slice(0, start + 1).trim().split(" ").at(-1) ?? "" : "";
  const forQuantity = text.trim().match(/\bfor (\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)$/)?.[1];
  const count = forQuantity ?? prior;
  return quantityWords[count] ?? (/^\d{1,3}$/.test(count) ? Number(count) : 1);
}

async function openPreview(turn: ChatTurn, cart: ChatCart, maxTotal?: number) {
  const preview = await commerce.previewOrder(turn.userId, { cart_id: cart.cart_id ?? undefined, max_total: maxTotal });
  await turn.setPending({
    id: preview.confirmation_id, expiresAt: preview.expires_at, highTotal: preview.requires_reconfirmation,
    secondYes: false, totalPaise: preview.total_paise,
  });
  turn.activity({ tool: "preview_order", detail: `${formatPaise(preview.total_paise)} · estimated ${preview.eta_minutes} min` });
  turn.cart(await commerce.viewCart(turn.userId, {}));
  const lines = preview.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
  turn.text(`Cart preview: ${lines}. Total ${formatPaise(preview.total_paise)}. Estimated delivery ${preview.eta_minutes} min${preview.approximate_location ? " (approximate)" : ""}. Say yes to confirm.`);
}

async function handleConfirmation(turn: ChatTurn, message: string) {
  if (!affirmative.test(message)) {
    if (turn.pending) await turn.setPending(null);
    if (turn.pending && declined.test(message)) {
      turn.text("No order placed. Your items are still in the cart.");
      return true;
    }
    return false;
  }

  const pending = turn.pending;
  if (!pending || Date.parse(pending.expiresAt) <= Date.now()) {
    if (pending) await turn.setPending(null);
    turn.text("There’s no active preview to confirm. Ask me to preview your cart first.");
    return true;
  }

  if (pending.highTotal && !pending.secondYes) {
    await turn.setPending({ ...pending, secondYes: true });
    turn.text(`This total is ${formatPaise(pending.totalPaise)}, above ${formatPaise(reconfirmAtPaise)}. Please say yes again to reconfirm this order.`);
    return true;
  }

  await turn.setPending(null);
  const order = await commerce.placeOrder(turn.userId, { confirmation_id: pending.id, reconfirm_high_total: pending.highTotal && pending.secondYes });
  turn.setSelection(null);
  turn.activity({ tool: "place_order", detail: `${order.status} · ${formatPaise(order.total_paise)}` });
  turn.cart(await commerce.viewCart(turn.userId, {}));
  turn.text(`Order placed for ${formatPaise(order.total_paise)}. Order ID: ${order.order_id}.`);
  return true;
}

async function editQuantity(turn: ChatTurn, quantity: number) {
  if (quantity > 100) {
    turn.text("Please choose a quantity from 0 to 100.");
    return;
  }
  const cart = await commerce.viewCart(turn.userId, {});
  turn.activity({ tool: "view_cart", detail: `${cart.items.length} cart lines` });
  if (turn.selection?.source === "browse" && !turn.selection.cart) {
    if (!quantity) {
      turn.setSelection(null);
      turn.text("I cleared the pending selection.");
    } else {
      turn.setSelection({ ...turn.selection, quantity });
      turn.text("Which numbered option should I add at that quantity?");
    }
    return;
  }
  if (cart.items.length !== 1) {
    turn.text(cart.items.length ? "Which cart item should I change?" : "Your cart is empty. Which dish should I add?");
    return;
  }
  const item = cart.items[0];
  if (quantity && turn.selection?.maxTotal !== undefined && item.unit_price_paise * quantity > Math.round(turn.selection.maxTotal * 100)) {
    turn.text(`That quantity exceeds your ${formatPaise(Math.round(turn.selection.maxTotal * 100))} total limit. What quantity should I use?`);
    return;
  }
  const managed = turn.selection && turn.selection.cart?.id === cart.cart_id && turn.selection.cart?.version === cart.version
    ? turn.selection : null;
  const updated = await commerce.addToCart(turn.userId, { dish_id: item.dish_id, quantity }, managed?.cart);
  turn.activity({ tool: "add_to_cart", detail: `${item.name} · quantity ${quantity}` });
  turn.cart(updated);
  if (managed && quantity && updated.cart_id && updated.version) {
    turn.setSelection({ ...managed, quantity, cart: { id: updated.cart_id, version: updated.version, dishId: item.dish_id } });
  } else turn.setSelection(null);
  if (!quantity) turn.text(`Removed ${item.name} from your cart.`);
  else await openPreview(turn, updated, managed?.maxTotal);
}

async function swap(turn: ChatTurn, target: string) {
  const cart = await commerce.viewCart(turn.userId, {});
  const matched = cart.items.filter((item) => mentions(item.name, target));
  if (matched.length !== 1) {
    turn.text("Which cart item should I swap for something less spicy?");
    return;
  }
  const [item] = matched;
  const menu = await commerce.getMenu(turn.userId, { restaurant_id: cart.restaurant_id! });
  const source = menu.dishes.find((dish) => dish.dish_id === item.dish_id);
  const candidates = source ? menu.dishes.filter((dish) => dish.spice_level < source.spice_level)
    .sort((left, right) => right.spice_level - left.spice_level || right.rating - left.rating || left.dish_id.localeCompare(right.dish_id)) : [];
  if (!source || !candidates.length) {
    turn.text("I couldn’t find a milder dish from this restaurant that meets your profile. Your cart is unchanged.");
    return;
  }
  const replacement = candidates[0];
  const updated = await commerce.swapCartItem(turn.userId, item.dish_id, replacement.dish_id, item.quantity);
  turn.setSelection(null);
  turn.activity({ tool: "add_to_cart", detail: `Removed ${item.name} and added ${replacement.name} (spice ${replacement.spice_level}/5)` });
  turn.cart(updated);
  await openPreview(turn, updated);
}

async function addChoice(turn: ChatTurn, choice: DishChoice, selection: DishSelection, quoteCap = selection.maxTotal) {
  const cart = await commerce.viewCart(turn.userId, {});
  const replacing = selection.cart;
  const previous = cart.items.find((item) => item.dish_id === choice.id);
  const total = (replacing ? 0 : cart.total_paise - (previous?.line_total_paise ?? 0)) + choice.pricePaise * selection.quantity;
  if (quoteCap !== undefined && total > Math.round(quoteCap * 100)) {
    turn.text(`That selection would exceed your ${formatPaise(Math.round(quoteCap * 100))} total limit. Which dish should I try instead?`);
    return;
  }
  const updated = await commerce.addToCart(turn.userId, { dish_id: choice.id, quantity: selection.quantity }, replacing);
  turn.activity({ tool: "add_to_cart", detail: `${choice.name} at ${choice.restaurant} · quantity ${selection.quantity}` });
  turn.cart(updated);
  turn.setSelection({
    ...selection,
    cart: (replacing || cart.items.length === 0) && updated.cart_id && updated.version && updated.items.length === 1
      ? { id: updated.cart_id, version: updated.version, dishId: choice.id } : undefined,
  });
  await openPreview(turn, updated, quoteCap);
}

async function chooseOfferedDish(turn: ChatTurn, message: string) {
  const selection = turn.selection;
  if (!selection) return false;
    const numeric = message.match(/^(?:(?:(?:please\s+)?(?:add|pick|choose)\s+)?(?:option\s+|#))?(\d{1,2})(?:\s+please)?[.!]?$/i)?.[1];
  const pick = normalized(message.replace(/^\s*(?:i(?:'ll| will) take|pick|choose)\s+/i, "").replace(/\s+please[.!]?$/i, ""));
  const direct = selection.choices.filter((choice) => pick === normalized(choice.name) || pick === normalized(choice.id));
  if (!numeric && direct.length > 1) {
    turn.text("Which option number or dish ID should I add?");
    return true;
  }
  let choice: DishChoice | undefined = numeric && selection.source === "browse" ? selection.choices[Number(numeric) - 1] : direct[0];
  if (!choice && selection.source === "order" && selection.filters && /^[\p{L}\p{N} ()-]{3,80}$/u.test(message)) {
    const search = await commerce.searchRestaurants(turn.userId, { ...selection.filters, query: message });
    turn.activity({ tool: "search_restaurants", detail: "Look up the named dish within the previous preferences" });
    choice = searchableChoices(search).find((item) => pick === normalized(item.name) || pick === normalized(item.id));
  }
  if (!choice) {
    if (numeric && selection.source === "browse") {
      turn.text("Which option number from the list should I add?");
      return true;
    }
    return false;
  }
  await addChoice(turn, choice, selection);
  return true;
}

async function handleDiscovery(turn: ChatTurn, message: string) {
  const { filters, maxPrice, totalSpecified } = searchPreferences(message);
  const explicitBrowse = /^(?:please )?(?:show|browse|list|find)\b|^what (?:are|options)\b/i.test(message)
    && /\b(?:options|dishes|spicy|vegetarian|veg|jain|restaurants|food)\b/i.test(message);
  const order = /^(?:please )?(?:order|add|get me)\b/i.test(message) && /\b(?:something|anything)\b/i.test(message);
  const broadMeal = /\b(?:food|lunch|dinner|meal)\b/i.test(message)
    && (/\bjain\b/i.test(message) ? turn.profileDiet === "jain" : filters.veg === true);
  const browse = explicitBrowse || (!order && (broadMeal || (filters.cuisine !== undefined && /\b(?:food|desserts?|cuisine)\b/i.test(message))));
  if (!browse && !order) return false;
  if (order && !Object.values(filters).some((value) => value !== undefined)) return false;
  if (!filters.cuisine && broadMeal && /\blight\b/i.test(message)) filters.cuisine = "Healthy";
  const search = await commerce.searchRestaurants(turn.userId, filters);
  const choices = searchableChoices(search).slice(0, 5);
  turn.activity({ tool: "search_restaurants", detail: `${choices.length} eligible choices` });
  if (!choices.length) {
    turn.setSelection(null);
    turn.text("I couldn’t find a matching dish at an open restaurant that meets your saved diet and allergens. Would you like me to look for an alternative?");
    return true;
  }
  const selection: DishSelection = { source: "browse", choices, quantity: 1, maxTotal: totalSpecified ? maxPrice : undefined };
  if (browse) {
    turn.setSelection(selection);
    turn.text(`Here are matching dishes:
${describeChoices(choices)}
Which option would you like me to add?`);
  } else {
    // Keep preferences for a named replacement, but only offer an index after a browse.
    await addChoice(turn, choices[0], { ...selection, source: "order", choices: [], filters }, maxPrice);
  }
  return true;
}

async function handleDishSearch(turn: ChatTurn, message: string) {
  const request = message.match(/^(?:please\s+)?(?:find|search for)\s+(.+?)[.!?]*$/i)?.[1];
  if (!request || /\b(?:from|without|with|near|in)\b/i.test(request)) return false;
  const query = request
    .replace(/\s+(?:under|up to|within|max(?:imum)?(?: budget)?(?: of)?)\s*(?:₹|rs\.?\s*)?\d+(?:\.\d+)?(?:\s*(?:minutes?|mins?))?/gi, "")
    .replace(/\s+please$/i, "").trim();
  if (!query) return false;
  const { filters, maxPrice, totalSpecified } = searchPreferences(message);
  // A dish name such as "Chicken Biryani" must not also narrow the search by cuisine.
  const search = await commerce.searchRestaurants(turn.userId, { ...filters, cuisine: undefined, query: query.slice(0, 100) });
  const choices = searchableChoices(search)
    .filter((choice) => normalized(choice.name).includes(normalized(query))).slice(0, 5);
  turn.activity({ tool: "search_restaurants", detail: `${choices.length} eligible choices` });
  if (!choices.length) {
    turn.text("I found no eligible dish by that name at an open restaurant. Try another name or budget.");
    return true;
  }
  turn.setSelection({ source: "browse", choices, quantity: 1, maxTotal: totalSpecified ? maxPrice : undefined });
  turn.text(`Here are matching dishes:\n${describeChoices(choices)}\nWhich option would you like me to add?`);
  return true;
}
async function addRequestedDish(turn: ChatTurn, message: string) {
  const catalog = await commerce.chatCatalog(turn.userId);
  const restaurants = new Map(catalog.map((row) => [row.restaurantId, row.restaurantName]));
  const from = message.match(/\bfrom\s+(.+?)(?:[,!?]|\s+(?:under|within|for)\b|$)/i)?.[1];
  const namedRestaurants = [...restaurants].filter(([id, name]) => mentions(message, name)
    || (from !== undefined && (normalized(name).includes(normalized(from)) || normalized(id) === normalized(from))));
  if (from && namedRestaurants.length === 0) {
    turn.text("I couldn’t identify that restaurant in your city. Which restaurant should I check?");
    return true;
  }
  const explicitRestaurant = namedRestaurants.length === 1 ? namedRestaurants[0][0] : undefined;
  const nearby = catalog.filter((row) => !explicitRestaurant || row.restaurantId === explicitRestaurant);
  const ids = nearby.filter((row) => mentions(message, row.dish.id));
  const exact = nearby.filter((row) => mentions(message, row.dish.name));
  // "Kadai Paneer" is inside "Kadai Paneer (Combo)": keep only the most specific name per restaurant.
  // This runs before eligibility, so a restricted dish is never swapped for a shorter-named one.
  const specific = exact.filter((row) => !exact.some((other) => other.restaurantId === row.restaurantId
    && normalized(other.dish.name) !== normalized(row.dish.name)
    && normalized(other.dish.name).includes(normalized(row.dish.name))));
  const requested = normalized(message.replace(/^(?:please\s+)?(?:order|add|get me|i want)\s+/i, "")
    .replace(/\s+(?:for|from|under|please)\b.*$/i, "")).trim();
  const matches = ids.length ? ids : specific.length ? specific : nearby.filter((row) =>
    mentions(message, row.dish.name.replace(/\s+\([^)]+\)$/, ""))
    || (requested.includes(" ") && normalized(row.dish.name.replace(/\s+\([^)]+\)$/, "")).trim().endsWith(` ${requested}`)));
  if (!matches.length && !from) {
    // Say a plainly named dish is missing without waiting on the model. Allergen and diet rows stay in the catalog here.
    const dishName = message.match(plainDishRequest)?.[1];
    if (dishName && !vagueDishWords.test(dishName) && !/\b(?:chinese|indian|street|healthy|seafood|dessert)\b/i.test(dishName)) {
      const words = normalized(dishName).trim().split(" ").map((word) => word.replace(/(?<=dosa|idli|vada|pizza|burger|pasta)s$/, ""));
      if (!catalog.some((row) => words.every((word) => normalized(row.dish.name).includes(` ${word} `)))) {
        turn.setSelection(null);
        turn.activity({ tool: "search_restaurants", detail: "No dish by that name in your city" });
        turn.text(`I couldn’t find ${words.join(" ")} on any menu in your city, so I haven’t changed your cart. Which other dish would you like?`);
        return true;
      }
    }
  }
  const eligible = matches.filter((row) => row.isOpen && !row.restriction);
  if (matches.length && !eligible.length) {
    if (matches.every((row) => row.restriction === "ALLERGEN")) {
      turn.text("The matching dishes contain an allergen in your profile. Would you like an allergen-free alternative?");
    } else if (matches.every((row) => !row.isOpen)) {
      turn.text("The matching restaurants are closed. Would you like an option from an open restaurant?");
    } else {
      turn.text("No matching dish is available that meets your saved diet and allergens. Would you like an alternative?");
    }
    return true;
  }
  if (namedRestaurants.length > 1 || eligible.length > 1) {
    const venueNames = [...new Set(eligible.map((row) => row.restaurantName))].slice(0, 3);
    const choices = eligible.slice(0, 5).map(({ dish, restaurantName }) => ({
      id: dish.id, name: dish.name, restaurant: restaurantName, pricePaise: dish.pricePaise,
    }));
    if (eligible.length) {
      const quantity = quantityFrom(message, eligible[0].dish.name.replace(/\s+\([^)]+\)$/, ""));
      if (quantity < 1 || quantity > 100) {
        turn.text("Please choose a quantity from 1 to 100.");
        return true;
      }
      turn.setSelection({ source: "browse", choices, quantity, maxTotal: searchPreferences(message).maxPrice });
    }
    const question = venueNames.length > 1 ? `Which restaurant would you like: ${venueNames.join(", ")}?` : "Which specific dish would you like me to add?";
    turn.text(choices.length ? `${describeChoices(choices)}\n${question}` : question);
    return true;
  }
  const [match] = eligible;
  if (!match) return false;
  const quantity = quantityFrom(message, mentions(message, match.dish.name)
    ? match.dish.name : match.dish.name.replace(/\s+\([^)]+\)$/, ""));
  if (quantity > 100 || quantity < 1) {
    turn.text("Please choose a quantity from 1 to 100.");
    return true;
  }
  const { maxPrice: maxTotal } = searchPreferences(message);
  const current = await commerce.viewCart(turn.userId, {});
  const prior = current.items.find((item) => item.dish_id === match.dish.id)?.line_total_paise ?? 0;
  if (maxTotal !== undefined && current.total_paise - prior + match.dish.pricePaise * quantity > maxTotal * 100) {
    turn.text(`That selection would exceed your ${formatPaise(maxTotal * 100)} limit. Which dish should I look for instead?`);
    return true;
  }
  const cart = await commerce.addToCart(turn.userId, { dish_id: match.dish.id, quantity });
  turn.activity({ tool: "add_to_cart", detail: `${match.dish.name} · quantity ${quantity}` });
  turn.cart(cart);
  await openPreview(turn, cart, maxTotal);
  return true;
}

export async function runChatTurn(turn: ChatTurn) {
  const message = englishFrom(turn.message);
  try {
    if (await handleConfirmation(turn, message)) return;
    const edit = message.match(quantityEdit);
    if (edit) return await editQuantity(turn, quantityWords[edit[1].toLowerCase()] ?? Number(edit[1]));

    const replacement = message.match(/^swap\s+(?:the\s+)?(.+?)\s+for\s+something\s+(?:less spicy|milder)[.!]?$/i);
    if (replacement) return await swap(turn, replacement[1]);

    const orderId = message.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i)?.[0];
    if (orderId && /^cancel\b/i.test(message)) {
      const order = await commerce.cancelOrder(turn.userId, { order_id: orderId });
      turn.activity({ tool: "cancel_order", detail: order.status });
      turn.cart(await commerce.viewCart(turn.userId, {}));
      turn.text(`Order ${order.order_id} is ${order.status.toLowerCase()}.`);
      return;
    }

    const wantsTrack = /^(?:track|where(?:'s| is)|status of)\b.*\border\b/i.test(message);
    const wantsCancel = /^cancel\b.*\border\b/i.test(message);
    if (!orderId && (wantsTrack || wantsCancel)) {
      const recent = await commerce.recentOrderIds(turn.userId);
      if (!recent.length) return turn.text("You have no orders yet.");
      if (wantsTrack) {
        const order = await commerce.trackOrder(turn.userId, { order_id: recent[0].order_id });
        turn.activity({ tool: "track_order", detail: order.status });
        return turn.text(`Order ${order.order_id} (${formatPaise(order.total_paise)}) is ${order.status.toLowerCase().replaceAll("_", " ")}.`);
      }
      const open = recent.filter((order) => order.status !== "CANCELLED" && order.status !== "DELIVERED");
      if (open.length !== 1) {
        return turn.text(open.length
          ? `You have ${open.length} open orders. Say “cancel” with the order ID: ${open.map((order) => order.order_id).join(", ")}.`
          : "You have no open order to cancel.");
      }
      const order = await commerce.cancelOrder(turn.userId, { order_id: open[0].order_id });
      turn.activity({ tool: "cancel_order", detail: order.status });
      turn.cart(await commerce.viewCart(turn.userId, {}));
      return turn.text(`Order ${order.order_id} is ${order.status.toLowerCase()}.`);
    }
    if (orderId && wantsTrack) {
      const order = await commerce.trackOrder(turn.userId, { order_id: orderId });
      turn.activity({ tool: "track_order", detail: order.status });
      return turn.text(`Order ${order.order_id} (${formatPaise(order.total_paise)}) is ${order.status.toLowerCase().replaceAll("_", " ")}.`);
    }

    if (/^(?:show |preview |checkout(?: my)? |review )(?:my |the )?cart\b|^checkout[.!]?$/i.test(message)) {
      const cart = await commerce.viewCart(turn.userId, {});
      if (!cart.items.length) return turn.text("Your cart is empty. Which dish would you like to add?");
      return await openPreview(turn, cart);
    }
    if (/^(?:place (?:the |my |this )?order|confirm (?:the |my |this )?order)\b/i.test(message)) {
      return turn.text("Review a cart preview and reply yes to that preview before I can place the order.");
    }
    if (/^(?:something nice|surprise me|anything|food)[.!?]?$/i.test(message)) {
      return turn.text("What cuisine would you like?");
    }
    if (await handleDiscovery(turn, message)) return;
    if (await handleDishSearch(turn, message)) return;
    if (await chooseOfferedDish(turn, message)) return;
    if (/\b(?:order|add|get me|please|for (?:one|two|three|\d+))\b/i.test(message) && await addRequestedDish(turn, message)) return;
    if (/^order from\b/i.test(message)) return turn.text("Which specific restaurant and dish should I look for?");
    await turn.readOnlyAnswer();
  } catch (error) {
    if (!(error instanceof CommerceError)) throw error;
    const suffix = error.code === "ALLERGEN" || error.code === "DIET" ? " I can look for an alternative." : "";
    turn.text(error.message + suffix);
  }
}
