<div align="center">

# Dottie

**An AI shopping agent where the model picks, code handles the prices, and only you can pay.**

Type what you want. Dottie searches shops across the web, compares what you would really pay, and fills in the checkout.<br>You press Buy, and you pay on the shop's own page.

Made by **[Ahsan Khalid](https://ahsankhalid.dev)** · [Website](https://ahsankhalid.dev) · [GitHub](https://github.com/Ahsankhalid618) · [LinkedIn](https://www.linkedin.com/in/ahsankhalid22)

[Run it](#run-it) · [Five real searches](#five-real-searches) · [Architecture](#architecture) · [Try to rob it](#try-to-rob-it) · [Checkout engine](#the-checkout-engine) · [What does not work](#what-does-not-work-yet)

<img src="docs/images/suitcase.jpg" alt="Dottie recommends a carry-on suitcase in the UAE, with the price in dirhams and a Buy button" width="100%">

</div>

## Why it is interesting

- **The model picks. Code does the money.** The model only passes offer ids. Prices, delivery, sorting and warnings come from plain code, so a price cannot be hallucinated into an offer. The short text above the offers is written by the model.
- **It learns a checkout once, then replays it without a model.** Learning took 17 seconds and $0.04. Replaying took 0.2 seconds and $0. When the page changes, the model fixes only the step that broke. This runs on six demo shops in this repo.
- **You can attack it.** A fake shop tries nine tricks to steal the card or sneak in a charge, live on screen. Two of them still win, and they are listed below.
- **It is small.** About 1,700 lines of TypeScript for the agent and the engine, run directly by Node with no build step, and 77 tests that need no AI account.

## Run it

You need Node 24.2 or later, and Google Chrome for the two test sections.

```bash
git clone https://github.com/Ahsankhalid618/Dottie---AI-Agent-for-Shopping.git dottie
cd dottie
npm install
npm start        # http://127.0.0.1:4200
```

Press **Connect AI** at the top left and use your own account:

| | How | Who pays |
|---|---|---|
| ChatGPT plan, also used by Codex | **Continue with ChatGPT** | Counts towards your plan |
| OpenAI | [API key](https://platform.openai.com/api-keys) | Your OpenAI account |
| Claude | [API key](https://platform.claude.com/settings/keys) | Your Claude Console account. Max, Ultra and Team plans include [monthly API credit](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) for it |

The key or sign-in is kept in a file only your user can read, and goes only to the company it belongs to. **Disconnect** deletes it. There is no sign-in with a Claude plan, because [Anthropic does not allow it](https://code.claude.com/docs/en/legal-and-compliance) in other people's apps.

## Five real searches

Five people, five countries, all searching at the same moment on 28 December 2026. These are the real answers, not mock-ups.

| Asked for | Where | Offers checked | Time | Model cost |
|---|---|---|---|---|
| Sony WH-1000XM5 headphones | United States, USD | 19 | 39 s | $0.04 |
| A gift for someone who loves coffee, under £40 | United Kingdom, GBP | 22 | 55 s | $0.06 |
| Black running shoes, size 10, under Rs 15,000 | Pakistan, PKR | 21 | 58 s | $0.06 |
| Carry-on suitcase for a 7 day trip | UAE, AED | 36 | 70 s | $0.10 |
| Mechanical keyboard for a quiet office | Germany, EUR | 46 | 75 s | $0.11 |

This was with Claude Opus 5.6. The cost leaves out the web searches, which are billed on top.

<table>
<tr>
<td width="50%"><img src="docs/images/running-shoes.jpg" alt="Running shoes in Pakistan, priced in rupees"><br><b>Pakistan.</b> It points out that size 10 means EU 44 or 45, depending on the shop.</td>
<td width="50%"><img src="docs/images/keyboard.jpg" alt="A quiet mechanical keyboard in Germany, priced in euros"><br><b>Germany.</b> It picks silent switches and a German key layout.</td>
</tr>
<tr>
<td><img src="docs/images/coffee-gift.jpg" alt="A coffee gift box in the United Kingdom, priced in pounds"><br><b>United Kingdom.</b> An open wish with a budget.</td>
<td><img src="docs/images/compare.jpg" alt="Headphone offers sorted by lowest total price, with used ones marked"><br><b>United States.</b> Sorted by the delivered price. Used items are marked.</td>
</tr>
</table>

**It remembers the conversation.** The next message was "Only brand new ones in black". Dottie left out "new" pairs at $55 to $68, and said that prices that low suggest fakes.

<img src="docs/images/follow-up.jpg" alt="The answer to a follow-up question, warning about suspiciously cheap listings" width="100%">

<details>
<summary><b>More screens: home, searching, an answer, connecting an AI, phone</b></summary>
<br>
<table>
<tr>
<td width="50%"><img src="docs/images/home.jpg" alt="The home page with a search bar in the middle"></td>
<td width="50%"><img src="docs/images/searching.jpg" alt="Dottie while it is searching"></td>
</tr>
<tr>
<td><img src="docs/images/headphones.jpg" alt="The full answer for the headphone search in the United States"></td>
<td><img src="docs/images/connect.jpg" alt="The box for connecting ChatGPT, OpenAI or Claude"></td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/phone.jpg" alt="Three phone screens: home, answer and product"></td>
</tr>
</table>
</details>

## Architecture

```mermaid
flowchart TB
  subgraph browser["Your browser"]
    page["Dottie's page<br/>chats and address stay here"]
  end
  subgraph local["Your computer, 127.0.0.1 only"]
    server["server.ts<br/>checks every request"]
    brain["brain.ts<br/>the model's two tools:<br/>search and show"]
    code["offers.ts + money.ts<br/>prices, delivery, sorting, warnings"]
    buy["real.ts<br/>builds the order and checks it"]
    engine["src/checkout.ts<br/>learn, replay, repair"]
    demo["Practice shops<br/>and the fake shop"]
  end
  subgraph out["The internet"]
    ai["Your AI account<br/>Claude or OpenAI"]
    catalog["Shopify catalog"]
    shops["Shop pages"]
    checkout["The shop's checkout"]
  end
  page <--> server
  server --> brain
  brain <--> ai
  brain --> code
  brain --> catalog
  brain --> shops
  server -- "only after you press Buy" --> buy
  buy --> checkout
  server --> engine
  engine --> demo
```

The line that matters is **"only after you press Buy"**. The model has no tool for buying, so no web page or prompt can make it buy.

### How a search works

```mermaid
sequenceDiagram
  actor You
  participant S as Dottie's server
  participant M as Model
  participant C as Shopify catalog
  participant W as The web
  You->>S: Black running shoes, under Rs 15,000
  S->>M: message, country, currency
  M->>S: search_products
  par at the same time
    S->>C: product search, up to 3 pages
  and
    S->>W: up to 4 web searches
    S->>W: open the best 20 pages, nearby shops first
    W-->>S: the price in each shop's own page data
  end
  S-->>M: offers, each with an id
  M->>S: show_offers with ids, a reason and one pick
  Note over S: code converts currency, adds delivery,<br/>sorts, and flags prices that look wrong
  S-->>You: offers and a short answer
```

Dottie says who it is when it opens a page, and does not get around bot protection. Shops that block it appear under "Also sold here", with a link and no price.

### How buying works

```mermaid
sequenceDiagram
  actor You
  participant S as Dottie's server
  participant Shop
  You->>S: press Buy
  S->>Shop: create an unpaid order with your address
  Shop-->>S: order, delivery options, consent boxes
  S->>Shop: cheapest delivery, optional tracking and promos off
  Shop-->>S: updated order
  Note over S: is it the same item, one of it, the same price,<br/>the same currency, and no added fee?
  S-->>You: the bill, with anything odd shown first
  alt you go and pay
    You->>Shop: pay on the shop's own page
    S->>Shop: check until the order is complete
  else you close the window
    S->>Shop: cancel the unpaid order
  end
```

This path works at Shopify shops that accept orders from agents, through Shopify's [Universal Commerce Protocol](https://shopify.dev/docs/agents). At other shops, the button opens the product page.

### Decisions worth knowing

| Decision | Why |
|---|---|
| Price means **delivered** price | A shop that hides its delivery cost can never be "Best price" |
| Very low prices are a **warning**, not a win | In my first test, a $55 "Sony WH-1000XM5" sat among others at $180 and up. Below half the usual price, an offer goes last |
| The shop's answer is **checked** | An extra item, a second unit, a higher price or a fee is shown before you pay |
| Colour never changes **silently** | If black is not made in size 10, it says so and does not swap in blue |
| The AI never sees your **name or address** | They go from your browser, through the local server, to the shop you buy from |
| Saved offers are **not trusted** | Chats live in the browser, so the server checks every offer it gets back like any other input |
