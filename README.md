# קריאה בקטנה

A phone-first library of short Hebrew reading books. Free accounts read the sample books; early-bird and regular accounts pay once for all of them.

- `index.html`, `app.js`, `config.js`: the site (GitHub Pages). It holds no books.
- `terms.html`, `privacy.html`: drafts. Fill in the highlighted business details before selling.
- `supabase/migrations`: accounts, plans, orders, and the rule that decides who gets which book.
- `supabase/functions`: `checkout` opens a Morning payment page, `payment-webhook` confirms the payment.
- `tools/build_books.py`: turns the library artifact into SQL. **Its output contains the paid books, so never commit it.**

Prices, early-bird places and whether sales are open are one row: `private.offer`.

Function secrets: `SITE_URL`, `WEBHOOK_SECRET` (long random text), `MORNING_API_ID`, `MORNING_API_SECRET`, `MORNING_ENV` (`live` when ready, otherwise sandbox), `MORNING_DOC_TYPE` (400 receipt, 320 tax invoice and receipt), `MORNING_VAT_TYPE`. Deploy `payment-webhook` without JWT verification: Morning cannot send one, and the function checks its own signature.

Personal links: `private.users.registration` is `open` (first family to open it registers), `done`, or `none` (the code alone opens the library). To let a new family take over a link, use a new row and code.

Test: load `tests/base.sql`, the migrations in order and the built books into an empty Postgres database, then
`TEST_DB=postgres://... node tests/run.mjs [screenshot dir]` (needs Playwright).
