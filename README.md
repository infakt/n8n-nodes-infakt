# @infakt/n8n-nodes-infakt

An [n8n](https://n8n.io/) community node for the [inFakt](https://www.infakt.pl/) API v3.

[Polska wersja / Polish version →](https://github.com/infakt/n8n-nodes-infakt/blob/master/docs/README.pl.md)

## Installation

### Self-hosted n8n

The first public npm release is pending. Until then, build a package from this repository
with Node.js 24 and install it on your n8n instance.

```bash
git clone https://github.com/infakt/n8n-nodes-infakt.git
cd n8n-nodes-infakt
npm ci --ignore-scripts
npm run build
npm pack
```

Copy the resulting `infakt-n8n-nodes-infakt-0.14.0.tgz` to the machine or container running n8n.
As the user who runs n8n, install it in the community nodes directory:

```bash
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install /absolute/path/to/infakt-n8n-nodes-infakt-0.14.0.tgz
```

Restart n8n and search for **inFakt** in the node panel. For queue mode, make the package available on
the main instance and all workers. See [manual installation in n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/manual-installation).

Once the package is available on npm, an owner or admin can open **Settings → Community Nodes → Install**
and enter `@infakt/n8n-nodes-infakt`. See [GUI installation in n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/gui-installation).
n8n Cloud installation requires [verification by n8n](https://docs.n8n.io/integrations/community-nodes/installation-and-management/install-verified-community-nodes).

**Migrating an existing workflow.** If your exported workflow uses the unscoped package
`n8n-nodes-infakt`, replace the `n8n-nodes-infakt.` prefix in its node types with
`@infakt/n8n-nodes-infakt.` before importing it. Credential type names stay the same.
After importing a webhook workflow, register and verify its new Production URL in inFakt.
A reimported polling workflow may start from its first activation, so check for invoices created
during the migration.

### First workflow

Create an [inFakt API key](https://pomoc.infakt.pl/hc/pl/articles/20640677983506-Dodawanie-nowego-klucza-API) with `api:account:read` and `api:invoices:read`.
Add **inFakt** to a workflow, choose **Client → Get Many**, select or create your **inFakt API**
credential and execute the node to list clients.

## Credentials

Create an **inFakt API** credential with:

| Field | Description |
|---|---|
| API Key | Generated in the inFakt panel under *Settings → API* |
| Environment | `Production` (`api.infakt.pl`) or `Sandbox` (`api.sandbox-infakt.pl`) |

The key is sent as the `X-inFakt-ApiKey` header. The credential test calls
`GET /account/details.json`.

**Scopes.** When creating the key, tick the scopes for what your workflows do. These are all the
scopes inFakt offers:

| Scope | Covers in this node |
|---|---|
| `api:account:read` | The credential test (`/account/details.json`) - tick it, or the credential will not save as tested |
| `api:invoices:read` / `write` | Every sales document (VAT, corrective, advance, final, margin, internal, OSS, fiscal report, internal evidence), clients, products, VAT and OSS rates, dictionaries, KSeF |
| `api:costs:read` / `write` | Cost documents |
| `api:accounting:read` / `write` | JPK V7 files, income tax, insurance fees |
| `api:sensitive:bank_accounts:read` / `write` | Bank accounts |

`api:ksef:integration:write` is legacy (KSeF 1.0); no operation here needs it. inFakt answers a
request made without the needed scope with **401**, the same as an invalid key, so the 401 message
names the scopes of the operation too.

## Resources

**Dates.** Every date field is a date picker. inFakt takes calendar days, so the node sends the
day the value names, as `YYYY-MM-DD`, whatever the picker or an expression gives: `2026-11-19`,
an ISO timestamp, `{{ $today }}` or `{{ $now }}`. A value it cannot read as a date is sent as it
is, and the field's own check or inFakt says what is wrong with it.

### Client (`/clients`)

| Operation | Description |
|---|---|
| Create | Creates a client |
| Get | Fetches a single client by numeric ID |
| Get Many | Searches by NIP, e-mail or company name; supports paging or *return all* |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes a client |

**Business activity kinds.** The required fields depend on the kind:

| Kind | Required |
|---|---|
| `self_employed` | first name, last name, company name, NIP |
| `private_person` | first name, last name |
| `other_business` | company name, NIP |

City is required for every kind. E-mail, phone, street and postal code are optional - a private
person can be created with a name and a city. When given, a Polish postal code must use the
`XX-XXX` format, and a Polish NIP is checked with the standard weighted checksum before the
request is sent (other countries use different formats, so they are not checked).

Website, Note, Default Payment Method and Default Days To Payment are optional too. The last two
are what inFakt suggests on new invoices for the client; days must be a whole number.

### Invoice (`/invoices`)

Invoices are created asynchronously: `Create` posts to `/async/invoices.json` and returns an
`invoice_task_reference_number`. Feed that reference to `Get Async Status` to retrieve the
finished invoice - or tick *Wait for Completion* on `Create` and the node polls for you.

**Buyer typed in instead of a Client ID.** inFakt attaches the invoice to the client that already
has that NIP and creates a client only for a NIP it does not know, so repeated invoices do not
duplicate a company buyer. The typed-in name and address go on the invoice only - the client
record keeps its own. To have one place that holds the buyer's current data, look the client up
first (`Client` > `Get Many` by NIP, or the *Client upsert by NIP* example) and pass its `id` as
`Client ID`.

| Operation | Description |
|---|---|
| Create | Creates a VAT or proforma invoice (async) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single invoice by UUID |
| Get Many | Searches by number, client tax code, status, issue date range or paid status |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes an invoice |
| Get PDF | Downloads the invoice PDF (marks it printed) |
| Send Email | Delivers the invoice by email (marks it sent); returns `{ sent: true, <type>Uuid }` |
| Mark Paid | Records payment (async); *Wait For Completion* returns the paid invoice, or Get Paid Status resolves the reference |
| Mark Accounted | Includes the invoice in the accounting draft |
| Get Next Number | Returns the next free number in the series |
| Send to KSeF | Submits the invoice to KSeF (async); the KSeF number arrives later |
| Download KSeF XML | Downloads the invoice as the structured XML inFakt submits to KSeF |
| Cancel in KSeF | Withdraws an invoice already sent to KSeF: inFakt issues a correction that zeroes it and sends that |
| Share Link | Create, get, prolong or delete a link letting the client view and pay |
| Quick Payment | Create, get or delete the quick payment for an invoice |
| Attachments | Get many attachments, or get one with a 10-minute download link |

**Update refuses a sent or paid invoice.** inFakt turns such an invoice back into a draft on any
update, even of the notes alone, and clears the paid date of a paid one (sandbox, 2026-11-05). The
node reads the invoice first and stops with an error naming its state. Issue a correction instead,
or turn on *Allow Update of Sent or Paid Invoice* when going back to a draft is what you want. The
same applies to the corrective, advance, final and margin invoice.

**Mark Paid is asynchronous too** and `allow_correction` on it is an accounting flag - it does
not create a corrective invoice. Without *Wait For Completion* a `Get` straight after Mark Paid
can still read the invoice as unpaid, because the task has not run yet.

On the corrective, advance, final and margin invoice Mark Paid answers at once. inFakt refuses
with HTTP 200 and `status: "failure"` (for example for an unknown UUID), and the node fails the
item then, so the refusal goes to the error output. **Allow Correction** is offered on Mark
Accounted as well: without it inFakt refuses a change in a closed accounting period with 422.

**Allow Correction on Update, Delete, Get PDF and Send Email.** When the account has already filed
a declaration the document counts in, inFakt refuses these too ("Wprowadzenie/zmiana dokumentu
może spowodować wygenerowanie korekt złożonych deklaracji..."). Get PDF and Send Email count
because they issue a draft. Turn on **Allow Correction** to let inFakt go ahead and correct the
declaration. It is offered where inFakt documents it: on all four for the VAT, corrective,
advance, final and margin invoice, on Update and Delete of a fiscal report, on Delete of an OSS
invoice, on Update, Delete and Mark Accounted of an internal invoice and on Update, Delete and
Get PDF of an internal evidence.

**The async status names the invoice `invoice_uuid`, not `uuid`.** That is the API's own
wording and the node passes it through untouched, so a workflow that chains `Create` into
`Get` has to read `invoice_uuid` - while `Get` and `Get Many` answer with `uuid`. Mapping the
wrong one yields `Cannot read properties of undefined`, which does not point at the cause.

**`payment_method: transfer` needs a bank account on the company profile.** The API rejects a
transfer invoice when the account issuing it has none; `cash` works without any setup.

**Accounts on the flat rate (ryczałt) give each line a Flat Rate Tax Symbol.** It is a symbol from
Dictionary > Flat Rates, offered on the lines of every invoice type and on the internal evidence.
Without it inFakt refuses a corrective, margin, OSS, fiscal report or internal document dated in a
flat-rate period ("Proszę podać stawki ryczałtu..."), and a VAT, advance or final invoice takes the
account's default rate on every line. A correction line without one keeps the original line's
symbol. Leave it empty on an account that is not on the flat rate - inFakt refuses a VAT invoice
that carries one then ("Proszę usunąć stawki ryczałtu...").

**Bank Name and Bank Account pick one of your own accounts - they do not define a new one.** Both
fields have to match an account already saved in the inFakt company profile; anything else is
refused with `bank_name: Proszę podać nazwę banku` / `bank_account: Proszę podać poprawny numer
konta`, which reads like a formatting complaint but is not one. They are there for accounts with
several bank accounts, to issue an invoice against one other than the default. Leave both empty and
inFakt uses the default account.

**A foreign buyer needs Sale Type, and Client Country only when typed in.** With a `Client ID`,
leave *Client Country* empty: inFakt takes the country from the client record. A country given
there overrides it and decides how inFakt checks the buyer's tax number - `PL` beside a German
client gets every invoice refused with `client_tax_code: Podany NIP jest nieprawidłowy`. For a
buyer outside Poland inFakt also wants *Sale Type* (`service` or `merchandise`, shown as Goods) and
refuses the invoice with `sale_type: Proszę określić rodzaj sprzedaży` without it. A buyer typed in
without a country is treated as Polish.

**A `zw` line needs the legal basis of the exemption.** inFakt refuses it with `vat_exemption_reason:
Proszę podać podstawę zwolnienia z VAT.` unless the invoice names one, so the node stops first.
Set *VAT Exemption Reason ID* to an `id` from *Dictionary > VAT Exemption Reasons* - for example
`1`, the subject exemption under art. 113 ust. 1 i 9. The reason belongs to the invoice, not to a
line.

**Line items.** Provide them either through the *Services* collection in the UI or as raw JSON
in *Services JSON*. Each item needs a `name` and either `unit_net_price` or `gross_price`.

**Money is in groszy.** 1 PLN = 100 groszy, so `unit_net_price: 10000` means 100,00 zł. A price
that is not a whole number (e.g. `"123.45"`) stops the node before anything is sent - inFakt does
not refuse it but issues the document for 1,23 zł. On
`Update` the API will not derive gross from net, so the node computes each line's
`gross_price` from `tax_symbol` when only the net price is given.

**Get Many is scoped to the invoice type you picked.** `/invoices` holds every kind - corrections,
advances and final invoices included - so each type narrows its own listing. Under Invoice VAT,
*Search By: All* answers with VAT invoices only. Proformas are the other kind this type issues;
list them with *Search By: Kind* and the query `proforma`, which overrides the filter.

**Number is optional.** Left empty, inFakt assigns the next number in the series. Given, it is
kept as typed; with *Check Duplicate Number* on, inFakt refuses a number already in use
(`duplicated_number`), and without it a taken number is replaced by the next free one. Only
Invoice VAT offers the field, and only on Create.

**Quick Payment is refused by the account, not by the node.** `Create Quick Payment` answers
`invalid_resource: Nie można aktywować płatności dla tej faktury.` on a sandbox invoice. The API
reference documents the endpoint and this very refusal, but not the conditions an invoice has to
meet, so the rules for activation are inFakt's; `Get` and `Delete` work on the same invoice, so
only activation is blocked.

**Mark Accounted works until the invoice is paid.** inFakt accepts it on an unpaid VAT invoice,
proforma, advance or margin invoice, and refuses it once the invoice is marked paid - even when
it was accounted before. A proforma or margin invoice is also refused a second time; an unpaid VAT
invoice takes it again (sandbox, 2026-11-05). The refusal never says why: the VAT family answers
`Translation missing: pl.document_action.invoice.one.mark_as_accounted.alert` - inFakt reaches
for a Polish message its translation file does not contain - and the margin invoice answers
`success: false`. The node sets no `Accept-Language` header, so inFakt answers in Polish by
default.

**KSeF.** Send to KSeF and Download KSeF XML are offered on the five types KSeF accepts: VAT,
corrective, advance, final and margin. Send to KSeF goes through `/invoices/{uuid}/send_to_ksef.json`
for the first four - `/final_invoices/.../send_to_ksef.json` answers 404 - and through
`/margin_invoices/{uuid}/...` for the margin invoice. The XML comes from each type's own
collection: `/advance_invoices`, `/final_invoices` and `/margin_invoices` serve it for their
documents, and `/invoices` for VAT and corrective invoices. Sending is asynchronous: the answer
says `status: sent` with no `ksef_number` yet; read it later from the invoice's `ksef_data`, from
*Get Document Status* of the KSeF resource, or from a webhook. *Inform Recipient via Email* also
e-mails the invoice to the buyer, the way Send Email does. Until the account is integrated with
KSeF - which is done in the inFakt app, not through the API - inFakt refuses with `422 Integracja z
KSeF nie jest aktywna.`, and the node passes that on. Download KSeF XML works without the
integration.

**Cancel in KSeF** goes through `/invoices/{uuid}/cancel_ksef.json` and is offered on the VAT,
advance and final invoices - the types that go to KSeF through `/invoices`. inFakt does not delete
the invoice: it issues a correction that zeroes it and sends that to KSeF, and the answer
describes that correction (`invoice_kind: correction`, `status`, `ksef_number` once KSeF accepts
it). An invoice that was never sent is refused with `422 Faktura nie została wysłana do KSeF.`
(production test account, 2026-11-16); a cancellation of a sent invoice was not run, as that
account has no KSeF integration.

### Corrective Invoice VAT (`/corrective_invoices`)

A correction amends an invoice already issued. It lives in a collection of its own and is numbered
in the KOR series. (Sent to `/invoices` with `kind: vat_correction`, inFakt does not refuse it - it
issues an ordinary VAT invoice instead.) inFakt links a correction to the original through the
original's uuid, so the node reads the original and fills in `corrected_invoice_uuid`,
`corrected_invoice_number`, `corrected_invoice_date` and, when you leave it out, the client.

Give the line items **as they should be** after the correction. inFakt takes every line twice -
as it was and as it should be - and the node pairs your lines with the original's by position: a
line you leave out goes out with quantity 0, a line you add is paired with an empty one. The
correction is issued for the difference. Update pairs new lines the same way. To control the
pairing yourself, pass `group` and `correction` on each line in Services JSON.

Mark Paid is synchronous. There is no Mark Accounted: inFakt answers 404 on both collections.

| Field | Notes |
|---|---|
| Original Invoice ID | Required. The numeric `id` of the invoice being corrected, not its UUID. |
| Correction Reason | Required. `mistake` or `other` - the API accepts nothing else, and answers an unknown value with a generic validation failure, so the node names the two up front. |
| Confirmation Received | Whether the buyer has confirmed the correction. Create only: inFakt ignores it on Update and has no way to record it later. |
| Confirmation Date | Required once Confirmation Received is on. |

The line items you send are the corrected state of the invoice, not the difference.

| Operation | Description |
|---|---|
| Create | Creates a correction of an existing invoice (async) |
| Get Async Status | Resolves an async task reference into the finished correction |
| Get | Fetches a single correction by UUID |
| Get Many | Searches by number, client tax code, status or issue date range |
| Update | Partial update - new lines are paired with the original's the same way |
| Delete | Removes a correction |
| Get PDF | Downloads the PDF (marks it printed) |
| Send Email | Delivers the correction by email (marks it sent) |
| Mark Paid | Marks the correction paid, at once |
| Get Next Number | Returns the next free number in the KOR series |
| Send to KSeF | Submits the correction to KSeF through `/corrective_invoices` (async) |
| Download KSeF XML | Downloads the correction as the XML inFakt submits to KSeF |

### Advance Invoice (`/advance_invoices`, ZAL series)

An advance invoice records money taken before the sale is complete. The line items describe the
whole order; **Advance Price** (required, groszy) is the part paid up front. Advances have a
collection of their own, so Get Many needs no filter.

**Advance Date** is the day the advance came in, and an advance has it instead of a Sale Date:
inFakt ignores `sale_date` on an advance and prints `advance_date` in its place. Left empty, it is
the issue date.

The node sends every operation that changes the document to `/advance_invoices`, because the
shared `/invoices` collection mishandles advances (checked on a production account): create
through it drops `advance_price` and issues an advance for 0 PLN, and an update through it resets
the amount of an existing advance to 0 whatever is sent. Send Email, Mark Accounted and Send to
KSeF exist only under `/invoices` and stay there - `/advance_invoices` answers 404 for the last
two. inFakt resets the amount on any update that leaves it out, even through
`/advance_invoices`, so on Update an Advance Price left at 0 makes the node read the current
amount and send it back.

| Operation | Description |
|---|---|
| Create | Creates an advance invoice (async) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single advance invoice by UUID |
| Get Many | Searches by number, client tax code, status or issue date range |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes an advance invoice |
| Get PDF | Downloads the PDF (marks it printed) |
| Send Email | Delivers the invoice by email (marks it sent); returns `{ sent: true, <type>Uuid }` |
| Mark Accounted | Includes the invoice in the accounting draft |
| Mark Paid | Marks the advance paid, at once |
| Mark Unpaid | Clears the payment, at once |
| Get Next Number | Returns the next free number in the ZAL series |
| Send to KSeF | Submits the invoice to KSeF (async); the KSeF number arrives later |
| Download KSeF XML | Downloads the invoice as the structured XML inFakt submits to KSeF |
| Cancel in KSeF | Withdraws an invoice already sent to KSeF (see the VAT invoice) |

**Mark Paid is synchronous for an advance.** The async route answers 404 for one;
`/advance_invoices/{uuid}/paid.json` marks it at once and answers `{ uuid, number, status }`.
There is no task reference, so Get Paid Status is not offered.

**Mark Unpaid** undoes it through `/advance_invoices/{uuid}/unpaid.json` - offered on advance,
final and margin invoices, the ones inFakt documents it for. The payment and paid date are gone at
once, but the invoice stays `sent` rather than going back to a draft (production test account,
2026-11-16). *Allow Correction* works as on Mark Paid. inFakt reports a refusal as HTTP 200 with
`status: failure`; the node turns it into an error naming the invoice.

The other fields are those of a VAT invoice. Share links, quick payments and attachments are missing on
purpose: inFakt exposes those for the base invoice only.

**Get Next Number** is answered by `/advance_invoices/next_number.json`, the ZAL series' own route.
Corrective and final invoices are numbered the same way, each on its own collection. Those routes
take no kind - the route already says which series is meant - which is why the Kind dropdown shows
only for the VAT invoice, where `vat` and `proforma` share one series.

### Final Invoice (`/final_invoices`, RZL series)

A final invoice settles an advance already issued: it bills the remainder and closes the
transaction. It has a collection of its own and the fields of a VAT invoice, plus one that is
required:

- **Previous Advance Invoice ID** - the numeric `id` of the advance being settled, not its UUID.
  Read it from a Get or Get Many on the advance invoice. The advance has to exist in inFakt first.

**Line items are optional, and each continues a line of the advance.** inFakt keeps the lines of a
final invoice only when at least one names the advance line it continues (`related_id`); when none
does, it drops them all without a word and copies the advance's lines instead. So:

- leave the lines empty to take the advance's lines as they are;
- give lines, and the node reads the advance and links them by position - the first line continues
  the advance's first line, and so on. Lines past the advance's are added as new ones;
- to link differently, give each line its `related_id` (the `id` of a line in the advance's Get) in
  Services JSON; lines that carry one are sent as they are.

inFakt links the two: the final invoice comes back with `parent_id` and `previous_advances`, and
its `left_to_pay` is the order total less the advance. *Search By: Previous Advance Invoice ID*
sends `q[previous_advance_id_eq]`, so a workflow can list every final invoice raised against one
advance.
The operations are the advance invoice's, Mark Unpaid and Cancel in KSeF included: Mark Paid is
synchronous through `/final_invoices/{uuid}/paid.json`, and Send Email, Mark Accounted and Send to
KSeF go through `/invoices`.

| Operation | Description |
|---|---|
| Create | Creates a final invoice settling an advance (async) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single final invoice by UUID |
| Get Many | Searches by number, client tax code, status, issue date range or previous advance |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes a final invoice |
| Get PDF | Downloads the PDF (marks it printed) |
| Send Email | Delivers the invoice by email (marks it sent); returns `{ sent: true, <type>Uuid }` |
| Mark Accounted | Includes the invoice in the accounting draft |
| Mark Paid | Marks the final invoice paid, at once |
| Mark Unpaid | Clears the payment, at once |
| Send Reminder | E-mails the client a reminder to pay |
| Get Next Number | Returns the next free number in the RZL series |
| Send to KSeF | Submits the invoice to KSeF (async); the KSeF number arrives later |
| Download KSeF XML | Downloads the invoice as the structured XML inFakt submits to KSeF |
| Cancel in KSeF | Withdraws an invoice already sent to KSeF (see the VAT invoice) |

**Send Reminder** e-mails the client a reminder to pay, through `/final_invoices/{uuid}/reminder.json`
(the margin invoice has the same, under `/margin_invoices`). Recipient - several addresses separated
by commas -, Content and Send Copy are optional; left empty, inFakt writes to the client's address
with its own text. inFakt documents it for an invoice already sent to the client. A refusal arrives
as HTTP 200 with `status: failure`, and the node turns it into an error.

Earlier versions sent final invoices through `/async/invoices.json` with `kind: final`; inFakt
refuses every one sent that way with `previous_advance_id: Proszę podać poprawny ID ostatniej
zaliczki`, whatever the id. Through `/async/final_invoices.json` the same id is accepted - checked
on a production account.

### Margin Invoice (`/margin_invoices`, MAR series)

A margin invoice is issued under the VAT margin scheme: the tax is charged on the margin, not on
the sale price. Unlike the types above it has a collection of its own, so Get Many needs no filter -
everything under `/margin_invoices` is already a margin invoice.

The scheme shows in two places:

- **Margin Kind** (required) - the procedure the sale falls under: second-hand goods, travel
  agencies, works of art, or collectables and antiques. inFakt rejects anything else, and the node
  names the allowed values rather than passing on a bare validation failure.
- **Line items** - each line gives its **Sell Price Including Margin**
  (`gross_with_margin_amount_price`) and its **Margin Amount Price** (`margin_amount_price`), both
  in groszy. VAT is computed from the margin, and inFakt sums the lines into the invoice's
  `margin_amount_price`. A line priced like a VAT invoice (`unit_net_price`, `gross_price`) makes
  inFakt fail with an internal server error, so the node refuses it before sending.

The document goes to inFakt in a `{ margin_invoice: ... }` envelope. With `{ invoice }` inFakt
drops the buyer and refuses every margin invoice with `client_id: Proszę wybrać klienta`, and
silently ignores updates. Get returns the procedure twice: `margin_kind` is inFakt's Polish label,
`margin_kind_symbol` the value you sent. There is no search by procedure: inFakt ignores
`q[margin_kind_eq]`.

Everything else is a VAT invoice: the same buyer fields and the same dates. The operations are the
standard set plus **Mark Unpaid** and **Send Reminder** (as on the final invoice) and
**Get Next Number**, which the MAR series answers through the shared
`/invoices/next_number.json?kind=margin`. **Mark Paid** uses `/margin_invoices/{uuid}/paid.json`,
which marks the invoice at once and answers `{ uuid, number, status }`; the async route is a 404
for margin invoices, so Get Paid Status is not offered. Share links, quick payments and
attachments stay on the base VAT invoice.

| Operation | Description |
|---|---|
| Create | Creates a margin invoice (async) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single margin invoice by UUID |
| Get Many | Searches by number, client tax code, status or issue date range |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes a margin invoice |
| Get PDF | Downloads the PDF (marks it printed) |
| Send Email | Delivers the invoice by email (marks it sent); returns `{ sent: true, <type>Uuid }` |
| Mark Accounted | Includes the invoice in the accounting draft |
| Mark Paid | Marks the margin invoice paid, at once |
| Mark Unpaid | Clears the payment, at once |
| Send Reminder | E-mails the client a reminder to pay |
| Get Next Number | Returns the next free number in the MAR series |
| Send to KSeF | Submits the invoice to KSeF through `/margin_invoices` (async) |
| Download KSeF XML | Downloads the invoice as the structured XML inFakt submits to KSeF |

Create, Get, Get Many, Update, Mark Paid, Mark Unpaid, Send Reminder and Delete were checked on a
production account. There is no Cancel in KSeF: inFakt documents it under `/invoices` only. Mark
Accounted is refused on a paid or already accounted margin invoice, and the node reports the
refusal as an error (see below).

### Invoice OSS (`/oss_invoices`, OSS series)

An OSS invoice settles a cross-border sale to a consumer in another EU country under the One Stop
Shop scheme. It has its own collection, its own envelope (`oss_invoice`) and its own field set - it
shares almost nothing with a domestic invoice beyond the line items.

What the scheme requires, and what the node checks before the API does:

- **Country** - the destination EU country, as a 2-letter code. There is no client record to take
  it from: the buyer is a consumer named inline on the document.
- **Client First Name** and **Client Last Name** - B2C only, there is no company here.
- **Sale Type** - only `service`. Goods are settled elsewhere, and the node says so instead of
  letting the API answer with a generic refusal.
- **Service Type** - `broadcasting`, `electronic` or `telecommunications`.
- **Service Place Primary** - how the place of supply was established (billing address, IP address,
  SIM card, and so on). A secondary method is optional.
- **Tax Rate** - the destination country's rate as a number (19 for DE, 20 for FR, 21 for ES). Not
  a Polish tax symbol - `zw` would be meaningless here. inFakt applies the rate stated on each
  **line**, not the one on the document, so the node copies the document rate onto any line that
  leaves its own empty. Without that, an invoice created with a rate of 19 comes back with VAT of
  zero and gross equal to net.

**Service Date** is the OSS tax point and goes to inFakt as `service_date`; left empty, inFakt
dates the service today. It cannot be in the future - the node checks that, because the API
reports it as a bare validation error. The payment date may not be later than the service date;
inFakt checks that itself.

| Operation | Description |
|---|---|
| Create | Creates an OSS invoice (async) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single OSS invoice by UUID |
| Get Many | Searches by number, currency, service type or issue date range |
| Delete | Removes an OSS invoice |
| Get PDF | Downloads the PDF (marks it printed) |
| Send Email | Delivers the invoice by email (marks it sent); returns `{ sent: true, <type>Uuid }` |
| Get Next Number | Returns the next free number in the OSS series (`/oss_invoices/next_number.json`) |

**There is no search by destination country.** `q[country_eq]` is a key inFakt recognises and
answers nothing to, for the ISO code, the Polish name and the English name alike, while
`q[country_code_eq]` and its variants are unknown keys - and an unknown key is ignored, so the
answer is the whole collection. Rather than offer a filter that silently lies in one direction or
the other, the node leaves it out: list the invoices and filter on the `country` field in the
workflow.

**Searching by service type takes the name, as everywhere else in the form.** It is worth knowing
why that needs saying: on this one collection `q[service_type_eq]` is keyed by the enum's position
rather than by the value the document reports, so `electronic` matches nothing while `1` matches
the electronic invoices. The node translates the three names, so the search behaves like the
others; a value it does not recognise is passed through untouched.

**There is no Update, Mark Paid or Mark Accounted.** inFakt answers 404 on all three for this
collection, so they are not offered - the way to change an OSS invoice is to delete it and issue a
new one. Corrections are not offered yet: inFakt documents them as a separate collection,
`/corrective_oss_invoices`, which the node does not cover. `parent_id` sent to `/oss_invoices.json`
does not make a correction - it is silently dropped.

**Languages.** Send Email offers Polish and English only: inFakt documents those two for an OSS
e-mail and refuses Polish + English. Get PDF still offers Polish + English, because inFakt documents
it for the OSS PDF, but inFakt currently refuses it with `Nieprawidłowy język dokumentu`.

### Fiscal Report (`/fiscal_reports`, RO series)

A fiscal report records a cash register's takings for a period as one accounting document. It has
no buyer and no payment - the sale was settled at the till - so the form is short: the issue date,
optional notes, and the lines being summed. There is no sale date or currency: inFakt drops both
from a fiscal report without a word, and the same goes for internal invoices and evidences.

The line items are where the substance is: one per VAT rate, each with a name, a tax symbol and a
**gross** amount in groszy. Gross, not net - the endpoint prices a report by its gross value and
computes net and VAT from it, and refuses a line that carries only a net unit price with
`Cena netto musi być różna od zera`, an error that names neither the line nor the field. The node
checks this first and says which line is missing its gross price.

| Operation | Description |
|---|---|
| Create | Creates a fiscal report (async) |
| Get Async Status | Resolves an async task reference into the finished report |
| Get | Fetches a single report by UUID |
| Get Many | Searches by number, status or issue date range - inFakt ignores a sale date filter here |
| Update | Changes the issue date or the notes |
| Delete | Removes a report |
| Mark Accounted | Includes the report in the accounting draft |
| Get Next Number | Returns the next free number in the RO series (`/fiscal_reports/next_number.json`) |

PDF, email and payment are absent by design rather than by omission: there is nobody to send a
cash-register summary to.

**Update changes the date and the notes, not the lines.** inFakt documents lines on an update too,
but refuses every line sent there with `Stawka VAT nie może być pusta. Cena netto musi być różna od
zera.` - whether the line carries the gross amount alone, net, VAT and gross, or the ids of the
lines already on the report (production test account, 2026-11-16). A report whose lines are wrong
is deleted and reissued. Mark Accounted refuses with HTTP 200 and `success: false`, which the node
turns into an error, as for invoices.

Three things about the report inFakt hands back are worth knowing before a workflow reads it. The
document header carries `net_price: 0` and `tax_price: 0` even when `gross_price` is right and the
lines add up - the totals are simply not aggregated, so sum the lines instead. Line names come back
as `BRAK` whatever was sent, because a fiscal report does not store them. And VAT sits on a line
under `vat_price`, not the `tax_price` the other invoice types use.

### Daily Takings - in preparation

inFakt documents `/daily_revenues.json` (create, get, list, update, delete, PDF, next number), but
the node does not cover it yet. The type appears in the selector and says so in the form, so
workflows that already chose it keep their value.

### Internal Invoice (`/internal_invoices`, FW series)

An internal invoice is issued by the business to itself: there is no buyer and no payment, so the
form has no client, no payment method and no bank account. It is a separate resource rather than an
invoice type because it lives on its own collection and answers to its own operations.

**Transaction Kind** is required and comes from a closed list of five: free transfer of goods,
non-accounting sales, inventory for VAT, refund of the cash-register tax relief and a new means of
transport bought in another EU country. The node lists them and refuses anything else before the request is sent.

**A line carries a VAT rate and the value of the line - nothing else.** It is priced by
**Net Price** or **Gross Price**, and either is the value of the *whole* line: inFakt computes the
other from the rate. There is deliberately no unit price and no quantity. The endpoint refuses a
line priced by unit net price with `Cena netto musi być różna od zera`, and quantity does not
multiply anything - a line of quantity 2 with a net price of 100.00 is a line of 100.00. A name,
unit, PKWiU, GTU or discount is dropped as well; the line comes back named `BRAK` whatever was
sent. The node sends only the rate and the value, so the form cannot suggest otherwise, and tells
you which line is missing what.

| Operation | Description |
|---|---|
| Create | Creates an internal invoice (async; *Wait For Completion* returns the finished invoice) |
| Get Async Status | Resolves an async task reference into the finished invoice |
| Get | Fetches a single internal invoice by UUID |
| Get Many | Searches by number, status or issue date range |
| Update | Changes an existing internal invoice; the lines stay as they are |
| Delete | Removes an internal invoice |
| Get Next Number | Returns the next number in the FW series |
| Mark Accounted | Includes the invoice in the accounting draft |

**There is no search by transaction kind.** `q[transaction_kind_symbol_eq]` is ignored like an
unknown key - it returns the whole collection even for a kind no document has - and none of the
variants tried behaves differently. List the invoices and filter on `transaction_kind_symbol` in the
workflow.

The document inFakt returns has the same shape as a fiscal report: `net_price` and `tax_price` on
the header are `0` even when `gross_price` is right, so sum the lines; VAT on a line sits under
`vat_price`. PDF, e-mail and payment do not exist for this collection - there is nobody to send the
document to and nothing to pay.

### Internal Evidence (`/internal_evidences`, DW series)

An internal evidence records revenue in the tax ledger (KPiR) where there is no invoice to record
it from. It has no line items: one description, one category and one amount.

**Classification Symbol** is required and defaults to `sold` (a sale). inFakt publishes no list of
categories, and `sold` is the only value it has been seen to accept - two dozen other spellings,
English and Polish, came back with `Proszę wybrać kategorię dowodu wewnętrznego`. **Service Name**
(the description) is required too.

**The amount is Quantity x Unit Price, with the result in Total Price** - the three figures the
document is stored with. inFakt keeps them exactly as given and derives neither price from the
other, so an evidence sent with a unit price alone has a total of zero. On Create the node fills in
whichever price is missing from the one you gave and the quantity. On Update it does not, because
the quantity already on the document is unknown to it: send both prices when changing the amount.
Gross and net price are not offered - inFakt accepts them and discards them, which also leaves an
evidence of zero.

| Operation | Description |
|---|---|
| Create | Creates an internal evidence (async; *Wait For Completion* returns the finished evidence) |
| Get Async Status | Resolves an async task reference into the finished evidence |
| Get | Fetches a single evidence by UUID |
| Get Many | Searches by number, category or issue date range |
| Update | Changes an existing evidence |
| Delete | Removes an evidence |
| Get PDF | Downloads the evidence as a PDF file |
| Get Next Number | Returns the next number in the DW series |

**Searching by category takes the symbol.** Like the OSS service type, `q[classification_symbol_eq]`
is keyed by the category's position rather than its name: `sold` matches nothing, `7` matches the
sold evidences. The node translates `sold`; any other value is passed through, so a known number
still works. **There is no search by status** - `q[status_eq]` matched nothing for `draft` even
when every evidence was a draft, and no number did better.

There is no e-mail, payment or Mark Accounted: inFakt exposes none of them for this collection.

### Product (`/products`)

A product is a reusable catalog entry - a good or a service you invoice often - so its name,
unit, VAT rate and price can be filled in once and reached for later. CRUD here is synchronous:
no task reference, no polling.

| Operation | Description |
|---|---|
| Create | Creates a product; only `name` is required |
| Get | Fetches a single product by UUID |
| Get Many | Searches by name or VAT rate; supports paging or *return all* |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes a product |

**Products are keyed by UUID**, unlike clients, which use a numeric ID. Take the `uuid` from a
Create or Get Many response. The `id` next to it turns out to work as well - `/products/:id` resolves
either - but `uuid` is the documented key and the one to build a workflow on.

**Prices are in groszy** and follow the invoice line: `unit_net_price` is what you sell at,
`purchase_unit_net_price` what you bought at. `discount` is a percentage.

**VAT Exemption Reason ID** takes the `id` of an entry from *Dictionary > VAT Exemption Reasons*,
not the legal basis written out. inFakt stores text there as `0` - no reason at all - without a
word, so the node refuses anything but a number.

**Get Many matches a name loosely and a VAT rate exactly** - `q[name_cont]` against the name,
`q[tax_symbol_eq]` against the rate - so *Search By: Name* with `konsult` finds "Konsultacje"
while *Search By: Tax Symbol* wants the symbol itself, such as `23` or `zw`.

**Searching by tax symbol takes the symbol, not the number inFakt stores.** Like the OSS service
type, `q[tax_symbol_eq]` is keyed by the rate's position in inFakt's enum: `23` matches nothing,
`7` matches the 23% products. The node translates the symbols it has mapped - `22`, `7`, `3`, `0`,
`np`, `zw`, `23`, `8`, `5` - and passes anything else through, so a known number still works.
`oo` (reverse charge) answers to no number at all, so searching for it is refused with a message
rather than answered with an empty result.

### VAT Rate (`/vat_rates`)

The VAT rates inFakt recognises, as reference data. The collection is maintained by inFakt and
read-only - there is nothing here to create, change or remove.

| Operation | Description |
|---|---|
| Get Many | Returns the VAT rates; supports paging or *return all* |

Each entry carries `symbol` (`23`, `8`, `zw`, ...), `name`, `rate` as a string such as `"23.0"`,
and the `valid_from` / `valid_until` dates that bound it. The symbol is what invoice and product
lines expect in their `tax_symbol`, so this is the list to read when a rate has to be chosen in a
workflow rather than typed in by hand. Rates that expired are still listed, with `valid_until`
set - filter on it if you only want what applies today.

### VAT Rate OSS/MOSS (`/moss_vat_rates`)

The rates an OSS invoice may charge, one entry per country and rate, around eighty in all across
the EU. Read-only, like the domestic list.

| Operation | Description |
|---|---|
| Get Many | Returns the OSS/MOSS rates; supports paging or *return all* |

Each entry carries `country`, `value` as a number, and `reduced` telling a reduced rate from the
standard one. An OSS invoice takes its `tax_rate` as a number rather than a symbol, so a value
from here goes straight onto the invoice - which is the point, since the node cannot know what
Ireland charges this year and neither can the person building the workflow.

This collection reads under the `api:invoices:read` scope, not a scope of its own.

### Bank Account (`/bank_accounts`)

The bank accounts on the company profile - the ones an invoice paid by transfer points the buyer
at. CRUD here is synchronous: no task reference, no polling. The key needs the separate scopes
`api:sensitive:bank_accounts:read` / `write`.

| Operation | Description |
|---|---|
| Create | Adds an account; `account_number` and `bank_name` are required |
| Get | Fetches a single account by ID |
| Get Many | Lists accounts, or searches by bank name or currency; supports paging or *return all* |
| Update | Partial update - only the fields you fill in are sent |
| Delete | Removes an account |

**Bank accounts are keyed by a numeric ID**, like clients. Take `id` from a Create or Get Many
response; an expression that hands it over as a number is accepted as it is.

**Optional fields** are `swift`, `currency` (ISO 4217, such as `PLN` or `EUR`), `custom_name` as
a label of your own, and `default`. **Set as Default is only ever sent as `true`** - leaving it
off on an Update does not demote an account that is already the default.

**Get Many matches a bank name loosely and a currency exactly** - `q[bank_name_cont]` and
`q[currency_eq]` - and takes an optional **Order** such as `bank_name asc`.

This is the account an invoice with `payment_method: transfer` needs: without one on the profile,
inFakt refuses the transfer invoice.

### Dictionary (GTU codes, countries, flat rates, VAT exemptions)

Read-only reference lists maintained by inFakt. Choose the **Dictionary** first, then the
operation.

| Dictionary | Operations | Endpoint |
|---|---|---|
| GTU Codes | Get Many, Get Selected | `/gtus.json`, `/gtus/selected.json` |
| Countries | Get Many | `/countries.json` |
| Flat Rates | Get Many | `/flat_rates.json` |
| VAT Exemption Reasons | Get Many | `/vat_exemptions.json` |

**Get Many** returns every entry and supports paging or *return all*. **Get Selected** exists only
for GTU codes and returns the ones enabled on this account - the short list a JPK_V7 line is
actually expected to carry, rather than the full classification.

Countries come with their two-letter ISO 3166-1 codes, the form every `country` field in this
node expects. Flat rates are the symbols available to a taxpayer on the flat-rate income tax. VAT exemption
reasons are the legal bases (`id`, `description`, `legal_basis_rule`, `legal_basis_source`) an
invoice with `zw` lines names by `id`.

All four read under the `api:invoices:read` scope.

### Cost (`/documents/costs`)

The first resource outside revenue: choose **Resource: Cost**. The
collection holds everything on the cost side - uploaded files (`kind: document_scan`), booked
costs and cost-side internal evidences - and Get Many returns all of them.

| Operation | Description |
|---|---|
| Upload | Sends a file from an incoming binary field; returns the new document with its `uuid` |
| Get | Fetches a single cost by UUID, including its `attachments` |
| Get Many | Lists the collection, narrowed by **Filters** and sorted by **Order**; supports paging or *return all* |
| Download File | Returns the files attached to a cost as binary data |

**Upload creates a file, not a booked cost.** The document it makes is a `document_scan` - an
attachment waiting to be read and booked in inFakt. Point **Input Binary Field** at the property
that holds it (`data` after *Read/Write Files from Disk* or an *HTTP Request* download); it goes
out under its own name, or under **File Name** if you set one. The result carries `uuid`, ready for
Get or Download File.

**An upload inFakt did not take fails the node.** inFakt answers `201` even when it received no
file, with nothing but an empty list - so the node checks that list and stops with a message
rather than reporting a document that does not exist.

**Download File** reads the cost and fetches each attached file: the first lands in the binary
field `data`, further ones in `data_1`, `data_2`. A cost without a file fails by name. The files
come from pre-signed storage links, so the inFakt API key is never sent along with them.

**Filters on Get Many** are the ones inFakt documents for the collection: a search across seller,
tax code, number and description; seller name, seller tax code, number, description and category
fragments; date ranges for issue, receipt, due date, creation and accounting; net and gross amount
limits in groszy; currencies (a list separated by commas) and one category; payment and accounting
status; whether the cost has notes; and that it has attachments. Payment Status and Accounting
Status together return a cost that matches both - inFakt documents either one, but combines them
with AND. inFakt answers a filter value it cannot read with the whole list, so the node refuses a
date that is not `YYYY-MM-DD` instead of sending it. For the same reason it refuses With Attachments
= No, which inFakt ignores, and more than one category, which inFakt answers with a server error. A
filter set by an expression is read for what it means: an amount as a number or as digits in text
(`"5000"`), a status as a list, as one status or as several separated by commas, With Notes and
With Attachments as `true`/`false` or the same as text. A status is matched to the form's value
whatever its case (`UNPAID` is `unpaid`). Any other value is refused, not dropped.
Kind, document type and source are not offered: inFakt documents the filters, but not the values
they take.

Costs need their own scopes: `api:costs:read` for Get, Get Many and Download File, and
`api:costs:write` for Upload.

### Accounting (JPK V7, PIT, ZUS)

Choose **Resource: Accounting**, then the **Accounting Type**. These
are the documents inFakt's accounting produces for the account - the node reads them and can mark
them paid, but cannot generate them: inFakt makes them on its own schedule.

| Accounting Type | Endpoint |
|---|---|
| JPK V7 | `/saf_v7_files` |
| PIT (Income Tax) | `/income_taxes` |
| ZUS (Insurance Fee) | `/insurance_fees` |

| Operation | Description |
|---|---|
| Get Many | Lists the documents of the chosen type, newest period first, or in the **Order** given (e.g. `period asc`); supports paging or *return all* |
| Get | Fetches one document by its numeric **Record ID** |
| Mark Paid | Marks a document as paid |

**Mark Paid changes a real payment state** - a PIT advance or a ZUS contribution shows as settled
afterwards - so wire it to a payment that actually happened, not to a test run.

**ZUS is marked paid in full.** The node sends no amounts - the API reference names no field for
them - and inFakt marks every contribution of the month paid in full.
Marking a part of it paid is not possible from the node. A month that is paid already is refused,
with *Składka nie może zostać oznaczona jako opłacona.* and *Proszę podać kwotę przynajmniej jednej
składki.* JPK V7 is accepted without a body, also when the file is paid already. Both answers are
empty, so the node returns `{ recordId, markedPaid: true }`.

**The section has to be set up first.** Until the account's accounting data is filled in, inFakt
refuses all three types with `403` and *Uzupełnij dane księgowe aby zobaczyć zawartość tej
sekcji.* The node passes that reason on rather than blaming the API key; complete the data in
inFakt and the same workflow starts working.

Scopes: `api:accounting:read` for Get Many and Get, `api:accounting:write` for Mark Paid.

### KSeF

Choose **Resource: KSeF**. These operations cover the account's KSeF 2.0
integration as a whole; sending a single invoice and downloading its XML stay on the Invoice
resource. The KSeF 1.0 routes under `/ksef` are switched off - they answer `410` - so the node uses
`/ksef2` throughout.

| Operation | Endpoint | Description |
|---|---|---|
| Check Integration | `GET /ksef2/integration.json` | Whether the account is integrated with KSeF, and when invoices were last fetched: `{ active, incomes_last_fetched_at, costs_last_fetched_at, last_check_at }` |
| Import Incomes | `GET /ksef2/import/incomes.json` | Lists the invoices KSeF holds with the account as the seller |
| Import Costs | `GET /ksef2/import/costs.json` | Lists the invoices KSeF holds with the account as the buyer |
| Import by KSeF Number | `GET /ksef2/import/{ksefNumber}.json` | One invoice by its KSeF number, as XML or HTML text, or PDF binary |
| Get Document Status | `GET /ksef2/documents/{uuid}/status.json` | Transmission status of an inFakt invoice sent to KSeF: `pending`, `sent`, `success` (with `ksef_number`) or `error` |
| Send Batch | `POST /ksef2/documents/send.json` | Sends several inFakt invoices in one request |

**The account has to be integrated with KSeF first** - with a certificate, in the inFakt app; the
API cannot do it. Until then every operation but Check Integration is refused with *Brak aktywnej
integracji z KSeF na koncie użytkownika.* or *Integracja z KSeF nie jest aktywna.*, and the node
passes that on.

**Import lists, it does not import.** Despite the name, Import Incomes and Import Costs only list
what KSeF holds - metadata such as `ksef_number`, number, parties and amounts - and create nothing
in inFakt. The invoice itself comes from *Import by KSeF Number*, and it does not have to exist in
inFakt. Note that the amounts here are decimal strings (`"3745.00"`), not groszy.

**The import listings need a date range and an order.** inFakt refuses a listing without
*Invoice Date From*, *Invoice Date To* and an order, although its reference calls them optional,
so the node requires all three. Dates are `YYYY-MM-DD`; an ISO timestamp from an expression works
too.

**Six import requests an hour.** inFakt allows six requests an hour for Import Incomes and Import
Costs together. *Return All* fetches 250 invoices a request to spend as few as possible. The node
counts its own requests and, past the limit, fails at once saying how long until a slot frees up -
rather than waiting, which could take an hour. The count is per n8n instance; inFakt counts every
client using the account, so its refusal can still come first. Import by KSeF Number does not count
against the six, but each call fetches the file from KSeF, which has its own limits (8 a second,
16 a minute, 64 an hour).

**Send Batch answers per document.** The response is `207` with an `entities` list, one entry per
invoice, each with its own `status` - a document KSeF will not take is reported as `rejected` and
does not fail the node. Branch on the entries to handle them.

**Cancel Export is not offered.** `POST /ksef2/cancel_export.json` exists but is missing from
inFakt's reference and refuses API keys with `403 Nie masz uprawnień do wykonania tej operacji.`

**Import by KSeF Number reports a missing integration oddly.** Where the other routes give a plain
message, this one answers with a one-element array holding the error as a Ruby hash printout. The
node shows it as it comes; the reason - *Brak aktywnej integracji z KSeF* - is at its start.

Scopes: `api:invoices:read` for Check Integration, the imports and Get Document Status,
`api:invoices:write` for Send Batch.

## Triggers

Trigger nodes come with the package, next to the `inFakt` action node.

### inFakt Trigger (webhook)

Starts a workflow when inFakt sends a webhook event. inFakt has no API for registering webhooks,
so the URL is entered by hand:

1. Add **inFakt Trigger** to a workflow and activate the workflow. n8n shows the Production URL.
2. In inFakt open *Ustawienia - Inne opcje - Webhooki* (`app.infakt.pl/app/webhooki`), add a
   webhook with that URL and pick the events.
3. Click **Zweryfikuj**. inFakt sends a random `verification_code` and activates the webhook once
   the same code comes back - the node answers this itself, without starting the workflow.

The URL holds while the workflow is edited and saved in the editor. Deleting and re-adding the
node, copying it or importing the workflow gives it a new URL, and the one in inFakt then answers
404 - enter the new one there.

| Event | When |
|---|---|
| `draft_invoice_created` | An invoice was created (draft) |
| `invoice_paid` | An invoice was marked paid |
| `invoice_deleted` | An invoice was deleted |
| `async_invoice_creation_success` | An invoice ordered through the async API was created |
| `async_invoice_paid_success` | Mark Paid through the async API went through - sent by inFakt, though not in its list |
| `async_invoice_creation_error` | The async API failed to create an invoice |
| `send_to_ksef_success` | An invoice reached KSeF |
| `send_to_ksef_error` | Sending an invoice to KSeF failed |

**Events** narrows what starts the workflow, by exact name; empty accepts everything inFakt sends.
An event left out is still answered with 200 - inFakt retries a delivery until it gets 200 or 201,
e-mails the account after 6 failed attempts and disables the webhook after 11.

Each event becomes one item, as inFakt sends it: `event` (`name`, `uuid`, `created_at`,
`retry_counter`) and `resource`. With *bez danych poufnych* chosen in inFakt, `resource` holds only
the document's `uuid` - fetch the rest with the action node.

**Signing secret** (required for events): the secret key from the webhook's details in inFakt -
copy it once the webhook exists there into an **inFakt Webhook API** credential and choose that
credential on the node. n8n encrypts it like any credential. inFakt signs every delivery with
`X-Infakt-Signature`, a hex HMAC-SHA256 of the raw body
([inFakt help](https://pomoc.infakt.pl/hc/pl/articles/14603458812818-Jak-aktywowa%C4%87-dodany-webhook)). Until the credential is
set, every event is refused with 401 and starts nothing, while the Zweryfikuj handshake is still
answered so the webhook can be set up; a request whose signature does not match is refused the
same way. Spaces or a newline pasted around the secret are ignored. An event whose
`event.uuid` was already accepted in the last 7 days - a replayed delivery - is answered 200 and
starts nothing; so is an event whose `event.created_at` is older than that, since the node can no
longer tell whether it ran. Should an event come without `event.uuid`, the node recognises its
retries by the body instead. The list holds the last 1000 events; on an account with more in 7
days, a replay of an older one would start the workflow again. n8n keeps the list in memory; a
restart may forget events accepted shortly before it, and with several webhook processes (queue
mode) each keeps its own. Where a repeated event would do
harm - a second e-mail, a second booking - make the step after the trigger check `event.uuid`
too.

**Upgrading from version 1.** The first version of the node kept the secret in a **Signing
Secret** field on the node, which n8n stores unencrypted with the workflow and includes in every
export. Workflows built with it keep working and show a notice. To move: create the inFakt Webhook
API credential with the same secret, add a new inFakt Trigger node, choose the credential, connect
it in place of the old one and delete the old node. The new node has a new URL, so enter it in
inFakt and click Zweryfikuj again. Consider generating a new secret in inFakt if old exports may
have been shared. inFakt also
publishes the IP addresses its webhooks come from, for filtering at the network level.

### inFakt Polling Trigger

Polls `/invoices.json` on the schedule set in n8n and emits each invoice created since the last
poll, oldest first. It sorts by `id`, not by the default issue date: an invoice can be issued with
a past date, but ids only grow.

- **First activation** records the newest invoice as the starting point and emits nothing - history
  is not replayed.
- **Each page starts after the last invoice read** (`q[id_gt]`, oldest first), so an invoice
  created while the trigger pages is neither emitted twice nor skipped. One poll reads up to
  2,000 invoices; a larger backlog is emitted over the next polls, and the starting point moves
  only past what was emitted.
- **New invoices only.** inFakt offers no `updated_at` filter, so payment, deletion or a KSeF result
  on an existing invoice is not seen - use the webhook trigger for those.
- A manual run in the editor shows the newest invoice as a sample and leaves the starting point alone.

Scope: `api:invoices:read`.

## Example Workflows

Ready-to-import workflows live in [`n8n_example/`](https://github.com/infakt/n8n-nodes-infakt/tree/master/n8n_example) (n8n → *Import from File*). Each
opens with a sticky note on what it does and what to change; pick your **inFakt API** credential
in every inFakt node after importing. They were run against the inFakt sandbox with fictional data.

| Workflow | What it does |
|---|---|
| VAT invoice with PDF by email | Issues a VAT invoice and has inFakt e-mail it to the client, with error branches for issuing and for delivery |
| Client upsert by NIP | Finds a client by NIP and updates the record, or creates one when there is none |
| New invoice notification (webhook) | Starts on the `draft_invoice_created` webhook, fetches the invoice and builds a notification |
| Advance invoice issued and sent | Issues an advance invoice and has inFakt e-mail it |
| Mark invoice paid by number | Finds a VAT invoice by the number from a bank statement and marks it paid; Mark Paid returns the invoice with status `paid` |
| Send to KSeF with integration check | Sends an invoice to KSeF when the account has an active integration, and ends with a clear message when it does not |
| Cost document upload | Uploads a cost document as a file and reads the cost back |
| Invoice with items from Services JSON | Builds line items in a Code node, creates the invoice and compares the net total with what inFakt stored |

Two paths have not been run on the sandbox. The KSeF send branch needs an active KSeF
integration: inFakt's documentation says the sandbox sends invoices to the test KSeF, but the
sandbox account these workflows ran on reports `active: false` from Check Integration
(2026-11-16). Payment by transfer needs a bank account on the company profile.

## Security

What the node guarantees, and the two settings it cannot make for you.

- **The API key travels only in the `X-inFakt-ApiKey` header**, never in a URL or a query string,
  and the credential field is masked in the n8n UI.
- **Only two hosts ever get the key**: `https://api.infakt.pl` and `https://api.sandbox-infakt.pl`,
  chosen by the credential's Environment. Every request the node sends is checked against them
  before the credential is attached; anything else - another host, plain `http`, a look-alike
  name - is refused. Cost files are fetched from their pre-signed links without the key, and only
  from a public `https` host - never an IP address or a local name.
- **An id cannot change which endpoint is called.** Ids, UUIDs, KSeF numbers and task references
  may hold only letters, digits, `-` and `_`; anything else (`../clients/1`, `abc/paid`) is
  refused before the request is sent. This matters most when an AI agent fills the fields.
- **Error messages carry no personal data the node can recognise.** E-mail addresses, NIP and EU
  VAT IDs, PESEL, phone and bank account numbers (foreign IBANs too) are masked; when the node
  shows inFakt's raw answer, the values of personal-data fields are dropped and only their names
  stay. A value the node quotes back from your input is masked and cut to 20 characters. Names and
  street addresses inside inFakt's free-text messages have no pattern to find them by and are not
  masked. The API response is not attached to the failed node. The only log lines the node writes are the Polling Trigger's,
  about a backlog left for the next poll or an id filter inFakt did not apply, with no data.
- **The webhook trigger starts only on signed events.** Until the inFakt Webhook API credential is set, every
  event is refused with 401; only the Zweryfikuj handshake is answered.
- **The package has no runtime dependencies.**

**Set on your n8n instance:**

1. **Allowed HTTP Request Domains** on the inFakt API credential. n8n adds a *Custom API Call*
   operation that opens its own HTTP Request node with this credential - that request does not
   go through the node's code, so the host check above cannot stop it, and it will send the key
   to any URL typed there. Set the credential to **Specific Domains:
   `api.infakt.pl, api.sandbox-infakt.pl`**, or **None** if nobody needs Custom API Call.
2. **Execution data retention.** n8n stores each execution's input and output - invoices,
   clients, addresses. How long it keeps them is set on the instance (`EXECUTIONS_DATA_PRUNE`,
   `EXECUTIONS_DATA_MAX_AGE`) and per workflow (*Save successful production executions*).
   Keep only what your data-protection policy allows.

## Known Limitations

What the node cannot do, gathered in one place. Most points are explained in the section of the
resource they belong to; this list is for checking before a workflow is built around an operation.

**Not offered by the inFakt API** - the node leaves these out rather than offering an operation
that cannot succeed:

| Resource | Missing | Instead |
|---|---|---|
| Invoice OSS | Update, Mark Paid, Mark Accounted | Delete and issue again |
| Fiscal Report | PDF, e-mail, payment, corrections | Delete and issue again |
| Internal Invoice | PDF, e-mail, payment, corrections | Delete and issue again |
| Internal Evidence | E-mail, payment, Mark Accounted | - |
| Accounting | Generating JPK V7, PIT and ZUS | inFakt produces them on its own schedule |
| KSeF | Cancel Export - undocumented and refused for API keys | - |

**Documented by inFakt, not covered by the node yet:**

| Resource | Missing | Instead |
|---|---|---|
| Invoice OSS | Corrections (`/corrective_oss_invoices`) | Delete and issue again |
| Daily Takings | Every operation (`/daily_revenues`) | *Custom API Call* with the inFakt API credential |
| Account | Account details (`GET /account/details.json`) - the node calls it only to test the credential | *Custom API Call* with the inFakt API credential |

**Out of scope** - documented by inFakt and left out on purpose; reach them with *Custom API Call*
or in the inFakt app:

| Area | Operations |
|---|---|
| Margin advance, margin final and corrective margin invoices | Every operation of `/margin_advance_invoices`, `/margin_final_invoices` and `/corrective_margin_invoices` - the basic margin invoice is covered |
| Taxes | VAT, EU VAT and unified VAT taxes, the tax book (KPiR), marking a JPK V7 file sent |
| Cost bulk operations | Paid, unpaid and delete for many costs, notes, category for many, file name, download many |
| Smaller ones | Bulk PDF, confirming receipt of a correction, attachments of final and margin invoices, the transaction kinds and income markings dictionaries, single dictionary entries (a country, GTU code or VAT exemption by ID), and the VAT rates and VAT exemptions selected on the account |

**Offered, but refused by inFakt:**

- **Mark Accounted** is refused on a paid invoice, and on a proforma or margin invoice that is
  already accounted. The margin invoice answers with HTTP 200 and `success: false`, which the node
  turns into an error naming the document; the VAT family answers with an inFakt translation error
  that hides the reason.
- **Quick Payment Create** on the VAT invoice is refused by the account.
- **Fiscal report Update** with lines: inFakt refuses every line sent, so the node changes only the
  date and the notes.
- **Mark Paid** on a proforma: inFakt answers 404, as if the invoice did not exist. The node
  checks the document and says that a proforma is not marked paid.
- **ZUS Mark Paid** marks the whole month paid in full; the API reference describes no field
  for a part payment. A month that is paid already is refused. JPK V7 Mark Paid works.

**Conditions on the account:**

- **Accounting** answers `403` until the account's accounting data is filled in.
- **KSeF** needs an active KSeF integration on the account; without one, sending is refused with
  inFakt's own reason. Downloading the KSeF XML works regardless.
- **KSeF imports** are limited to six requests an hour; past that the node fails at once with the
  minutes left instead of waiting.
- **Send Email** goes out through inFakt, which sends at most 3000 e-mails a day on a paid account
  and 20 on a free one. A workflow that e-mails invoices in bulk should stay under that.

## Error Handling

| HTTP Status | Message                                                                        |
| ----------- | ------------------------------------------------------------------------------ |
| 400         | Bad request, with the detail the API returned.                                  |
| 401         | The scope the key lacks, when inFakt names it; otherwise invalid API key or missing scope. |
| 402         | The inFakt account plan does not cover this request.                            |
| 403         | inFakt's own reason when it gives one; otherwise API key missing required scope. |
| 404         | `<Resource>` not found (Client, Invoice, Attachment).                           |
| 406         | inFakt rejected the requested response format.                                  |
| 422         | Validation error, with the detail the API returned.                             |
| 423         | `<Resource>` is locked and cannot be changed.                                   |
| 429         | Rate limit exceeded - the node already retried, so wait before running again.   |
| 5xx         | inFakt API error. Please try again later.                                       |

**Retries.** 429 is retried up to four times and 500/502/503/504 up to twice, with exponential
backoff and full jitter, honouring `Retry-After` (seconds or a date) when the API sends one. A
`Retry-After` longer than 30 s is not waited out: the node fails at once with the 429 message. One
node run spends at most 10 retries across all its items. 400 and 422 are never retried - the data
is wrong and sending it again will not change that. A 429 therefore only reaches the workflow
once the retries have been spent, which is why its message says so.

A request that creates or sends something (POST: Create, Mark Paid, Send Email, Upload, Send to
KSeF) is retried only after a 429 or when the connection was never made. After a 5xx, a timeout
or a dropped connection inFakt may already have done the work, and a second request would issue
a second invoice. Every request times out after 30 s (2 min for a file upload or download).

**Return All** stops with an error when inFakt serves the same page twice, and after 50,000
records. The Polling Trigger reads at most 2,000 invoices per poll; the rest follow on the next
polls.

**Do not turn on Retry On Fail for a node that creates documents.** n8n retries the whole node
with every item, not only the one that failed. With two items, one accepted and one refused,
three tries issued the accepted invoice three times (sandbox, 2026-11-05). The node already
retries what can pass on a second attempt. To handle refusals per item, use On Error ->
Continue (using error output): accepted items go on, each refused one leaves with its `error`.

**Async operations.** A task accepted by `POST /async/...` reports its outcome inside the payload,
not in the HTTP status - every request in the exchange succeeds even when the document is refused.
With `Wait For Completion` on, a terminal status carrying `invoice_errors` or a `processing_code`
of 400 or more therefore fails the node, quoting the API, rather than returning a successful item
for an invoice that was never created. The node waits up to 60 seconds. Running out of time is
not a failure: the task may still succeed, so the node returns the last status with
`completed: false` and a `message` saying not to run the create again - that would issue a second
document. The same goes for a status that cannot be read - inFakt down or the connection lost
after it accepted the task: the node keeps checking until the 60 seconds are up, then returns the
reference with `completed: false` and `status_unknown: true` instead of failing, so a re-run
cannot issue the document twice. The reference is still good for `Get Async Status`, which
reports state and never fails on content. Once the task succeeds the node reads the new document back and returns it - number,
amounts and buyer included - with the task fields (`invoice_uuid`, `processing_code`, ...) kept on
top, so no separate `Get` is needed. Should that read fail, the node still returns the status, with
a `message` pointing to `Get`. Internal invoices and internal evidences offer the same option; with
it a refused evidence (an unknown classification symbol, say) stops the node instead of reporting
an accepted task.

**What a message may contain.** Messages are built from the API's own reply, so they go through a
masking pass first: e-mail addresses, NIP and EU VAT IDs, PESEL, phone and bank account numbers
(foreign IBANs too) are replaced. The same goes for the message an item carries on with Continue On
Fail, and for a value of yours the node quotes back - which is also cut to 20 characters.
When inFakt answers in a shape the node does not recognise, it prints the body instead - and
there the values of personal-data fields (`first_name`, `email`, `street`, `bank_account`, ...)
are dropped while the field names stay, so the message still says which field was at fault. The
API response itself is not attached to the failed node's output.

## Development

Use Node.js 24 (`.nvmrc`). Install the locked dependencies with `npm ci --ignore-scripts`.
This skips the pnpm-only install script of an upstream lint dependency.

```bash
npm run dev      # Run a local n8n instance with the node
npm run lint     # ESLint via @n8n/node-cli
npm run build    # TypeScript → dist/ (n8n loads from dist/)
npm test         # Jest unit tests
npm run scan     # n8n's community package scan, the check n8n runs on a node it verifies
```

Integration tests run against the inFakt sandbox and need a sandbox API key. Without it every
suite is skipped, so `npm test` never reaches the network.

```bash
INFAKT_KEY=your-sandbox-key npm run test:integration             # Linux / macOS
$env:INFAKT_KEY="your-sandbox-key"; npm run test:integration     # PowerShell
```

## License

[MIT](LICENSE.md). Copyright 2026, inFakt Sp. z o.o., ul. Szlak 49, 31-153 Kraków, Poland.

inFakt and the inFakt logo are registered trademarks. While the code is available under the MIT
license, this does not grant you the right to use the inFakt trademarks in derived projects. See
[NOTICE](NOTICE).
