---
name: quote-builder
description: Look up a customer, past quotes, and the price book, then prepare a draft quote in OSMOSIS for human approval.
---

# Quote Builder

1. Confirm the customer exists using `customers` (or prepare `add_customer` first if missing).
2. Look up matching rates with `price_book` (passing the customer name so customer-specific rates are included).
3. Check relevant attached specs or PDFs using `find_files` and `read_files` if the user referenced a document.
4. Prepare the draft quote with `prepare_addition` (`change: "add_quote"`) using exact price book rates and dates.
5. Remind the user to review and press Allow (inline card or `/confirm` link) before the quote is saved.
