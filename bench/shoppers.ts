import type { Shopper } from "../src/types.ts";
// Invented people and the standard public test card number. Nothing here is real.
const rows = [
  ["Maya", "Lindqvist", "214 Alder Street", "Portland", "Oregon", "97205", "5035550142", "Medium"],
  ["Tobias", "Renner", "88 Quarry Road", "Austin", "Texas", "78702", "5125550177", "Large"],
  ["Ines", "Calloway", "1 Harbor View", "Seattle", "Washington", "98104", "2065550119", "Small"],
  ["Declan", "Moreau", "730 Birch Lane", "Denver", "Colorado", "80203", "3035550188", "Medium"],
  ["Priya", "Osterman", "45 Kestrel Court", "Columbus", "Ohio", "43215", "6145550103", "Large"],
];
export const SHOPPERS: Shopper[] = rows.map(([firstName, lastName, line1, city, state, zip, phone, variant], i) => ({
  email: `${firstName!.toLowerCase()}@shopper.example`, firstName: firstName!, lastName: lastName!, fullName: `${firstName} ${lastName}`,
  line1: line1!, city: city!, state: state!, zip: zip!, country: "United States", phone: phone!, variant: variant!,
  cardNumber: "4242424242424242", cardExp: `0${i + 3} / 29`, cardExpMonth: `0${i + 3}`, cardExpYear: "2029", cardCvc: `${417 + i * 31}`,
}));
