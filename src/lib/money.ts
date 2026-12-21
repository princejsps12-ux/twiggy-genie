const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function rupeesFromPaise(paise: number) {
  return paise / 100;
}

export function formatPaise(paise: number) {
  return inr.format(rupeesFromPaise(paise));
}
