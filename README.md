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
