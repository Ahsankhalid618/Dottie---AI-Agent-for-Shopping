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
