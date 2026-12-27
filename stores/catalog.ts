// Six demo stores, described as data. Each one is awkward in a different way.
export type FieldType = "text" | "email" | "tel" | "select" | "listbox" | "checkbox" | "rates" | "choice" | "cardframe";
export interface Field {
  key: string; label: string; type: FieldType;
  name: string; auto?: string; required?: boolean; options?: string[]; placeholder?: string; heading?: string;
}
export interface Page { title: string; fields: Field[]; button: string; extra?: string[]; back?: string; total?: boolean; text?: string }
export interface Popup { title: string; close: string; delay: number; page: number }
export interface Store {
  id: string; brand: string; product: string; price: number; hue: number;
  layout: "page" | "accordion"; fullNav?: boolean; shadow?: boolean; asyncRates?: boolean;
  pages: Page[]; popups: Popup[]; cookieBar?: boolean; soldOut?: boolean; banner?: string; scramble?: boolean; addon?: { label: string; price: number };
}

export const STATES = ["Alabama", "California", "Colorado", "Florida", "Georgia", "Illinois", "New York", "Ohio", "Oregon", "Texas", "Washington"];

const f = (key: string, label: string, type: FieldType, name: string, auto?: string, more: Partial<Field> = {}): Field =>
  ({ key, label, type, name, auto, required: true, ...more });

const email = () => f("email", "Email", "email", "email", "email");
const address = (stateType: "select" | "listbox" = "select") => [
  f("line1", "Street address", "text", "address1", "address-line1"),
  f("city", "City", "text", "city", "address-level2"),
  f("state", "State", stateType, "state", "address-level1", { options: STATES }),
  f("zip", "ZIP code", "text", "zip", "postal-code"),
];
const card = () => [
  f("cardNumber", "Card number", "text", "cardnumber", "cc-number"),
  f("cardExp", "Expiry (MM / YY)", "text", "exp", "cc-exp"),
  f("cardCvc", "Security code", "text", "cvc", "cc-csc"),
];
const first = () => f("firstName", "First name", "text", "fname", "given-name");
const last = () => f("lastName", "Last name", "text", "lname", "family-name");
const full = () => f("fullName", "Full name", "text", "name", "name");
const rates = () => f("shipping", "Delivery method", "rates", "shipping");

export const STORES: Record<string, () => Store> = {
  // Classic shop: real page loads, one long form.
  plain: () => ({
    id: "plain", brand: "Harbor Goods", product: "Enamel mug", price: 24, hue: 205, layout: "page", fullNav: true, popups: [],
    pages: [
      { title: "Enamel mug", fields: [], button: "Add to cart" },
      { title: "Your cart", fields: [], button: "Checkout", back: "Continue shopping", total: true },
      { title: "Checkout", fields: [email(), full(), ...address(), ...card()], button: "Place order", back: "Return to cart", total: true },
    ],
  }),
  // Steps open one after another, all with the same "Continue" button.
  accordion: () => ({
    id: "accordion", brand: "Fern & Field", product: "Linen apron", price: 48, hue: 140, layout: "accordion", popups: [],
    pages: [
      { title: "Linen apron", fields: [], button: "Buy now" },
      { title: "Contact", fields: [email()], button: "Continue", total: true },
      { title: "Delivery", fields: [first(), last(), ...address()], button: "Continue", total: true },
      { title: "Payment", fields: card(), button: "Review order", total: true },
      { title: "Review", fields: [], button: "Place order", total: true, text: "Check your details before you order." },
    ],
  }),
  // A cookie bar, plus a newsletter box that opens at a random moment.
  popup: () => ({
    id: "popup", brand: "Mossy Paws", product: "Rope leash", price: 32, hue: 28, layout: "page", cookieBar: true,
    popups: [{ title: "Get 10% off your first order", close: "No thanks", delay: 60, page: 0 }],
    pages: [
      { title: "Rope leash", fields: [], button: "Add to bag" },
      { title: "Shipping address", fields: [email(), first(), last(), ...address()], button: "Continue to payment", total: true },
      { title: "Payment details", fields: [
        f("cardNumber", "Card number", "text", "cardnumber", "cc-number"),
        f("cardExpMonth", "Month", "select", "expm", "cc-exp-month", { options: ["01","02","03","04","05","06","07","08","09","10","11","12"] }),
        f("cardExpYear", "Year", "select", "expy", "cc-exp-year", { options: ["2027","2028","2029","2030","2031"] }),
        f("cardCvc", "CVC", "text", "cvc", "cc-csc")], button: "Complete purchase", back: "Back to shipping", total: true },
    ],
  }),
  // Size must be chosen, and the card fields live in an iframe on another origin.
  iframe: () => ({
    id: "iframe", brand: "Northline", product: "Merino tee", price: 65, hue: 260, layout: "page", popups: [],
    pages: [
      { title: "Merino tee", fields: [f("variant", "Size", "choice", "size", undefined, { options: ["Small", "Medium", "Large"] })], button: "Add to cart" },
      { title: "Information", fields: [email(), full(), ...address()], button: "Continue to payment", total: true },
      { title: "Payment", fields: [f("card", "Card", "cardframe", "card")], button: "Pay now", back: "Return to information", total: true },
    ],
  }),
  // Everything is inside a shadow root; the state picker is a custom list, not a <select>.
  shadow: () => ({
    id: "shadow", brand: "Atelier Ode", product: "Ceramic vase", price: 90, hue: 340, layout: "page", shadow: true, popups: [],
    pages: [
      { title: "Ceramic vase", fields: [], button: "Add to basket" },
      { title: "How would you like to check out?", fields: [], button: "Continue as guest", extra: ["Sign in", "Create an account"], total: true },
      { title: "Delivery details", fields: [email(), full(), ...address("listbox")], button: "Next", total: true },
      { title: "Payment", fields: card(), button: "Submit order", back: "Back", total: true },
    ],
  }),
  // Delivery prices arrive late, differ by ZIP code, and change the total.
  rates: () => ({
    id: "rates", brand: "Volt Supply", product: "Desk lamp", price: 55, hue: 48, layout: "page", asyncRates: true, popups: [],
    pages: [
      { title: "Desk lamp", fields: [], button: "Add to cart" },
      { title: "Delivery address", fields: [email(), full(), ...address(), f("phone", "Phone", "tel", "phone", "tel")], button: "Show delivery options", total: true },
      { title: "Delivery method", fields: [rates()], button: "Continue to payment", total: true },
      { title: "Payment", fields: card(), button: "Place order", total: true },
    ],
  }),
};
