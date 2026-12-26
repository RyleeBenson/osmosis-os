# Connect the tools you already use


You don't have to leave the software you run on. If it has an API, an MCP server or tools, OSMOSIS can connect to it, and OSMO and the tools you build can work with it. You decide how far OSMOSIS may go in each one. Lookups happen freely once you allow them. A change in another tool waits for a person to press **Confirm**, unless an owner turns on **Auto-approve** for that tool.

Everything here is on **Connections** (bottom of the left menu, or **More** on a phone). Only an owner links tools; owners and office connect email and import lists.

## Link a tool
1. **Connections** → **Linked tools** → **Link a tool**.
2. **Which tool?** Pick one from the list: Notion, Airtable, Jira and Confluence, Linear, monday.com, ClickUp, Asana, Slack, HubSpot, Stripe, PayPal, Calendly, Webflow, Zapier, Dropbox, Box, Canva, Jobber, Intercom, Google or Microsoft.
3. Sign in on the tool's own page. OSMOSIS never sees your password. Some tools give you a key instead: paste it, and it's stored encrypted and never shown again. A few need an app ID you make in that tool first; OSMOSIS tells you where.
4. Pick how far OSMO may go in that tool:
   - **Look only**: it looks things up. Nothing is added, changed or deleted.
   - **Look and change**: it can also prepare additions and changes, never deletes or money.
   - **Full access**: everything the tool and your sign-in allow, deleting and money included.
   At Look and change or Full access, an owner can also turn on **Auto-approve** for that tool. It is off until an owner turns it on, and only an owner can change it. Then, when someone picks Auto-approve under the box they type in, OSMO carries on in that tool without stopping for each step, shows each step as it happens with a **Stop** button, and does at most 25 steps per question. Deletes, merges, money, messages or comments to people, releases, settings, keys and permissions, and records in OSMOSIS itself always wait for **Confirm**. OSMOSIS keeps a list of every request with who asked and what was sent, and marks each auto-approved step. You can raise or lower the level any time.
5. Under **What OSMOSIS may do**, each action is **Look up freely**, **Ask me first** or **Never**, within the level you picked.
6. Under **Who can use it**, tick the roles. Owners always can. Each role starts at **Look only**; raise it if they should change things too, never past the tool's level. Everyone you tick sees what your sign-in to that tool can see.
7. Turn it on.

**Google** and **Microsoft** link by one sign-in. When you raise the level, they ask you to sign in again so they can show you what OSMOSIS will be allowed to do. Google may warn that it hasn't finished checking OSMOSIS: press **Advanced**, then **Go to Service Road Ops** (the name Google still shows for OSMOSIS), and tick every box. If Microsoft says an admin has to approve it, whoever runs your Microsoft 365 account approves it once.

**GitHub**: **Look only** reads repositories, issues and pull requests. **Look and change** can also open and update issues, make branches, push files and open pull requests. **Full access** adds merging and deleting. The token you give GitHub sets the most it will let through.

**Another tool:** ask OSMO to connect it ("connect our parts supplier" or the service's web address). It looks for the service's own MCP server (the services OSMOSIS already knows, then the official MCP Registry under that service's own web address, then its help pages) and offers it right on the card with the three levels. It only offers a server that belongs to the same company as the service. You can also paste an MCP address yourself. No MCP server? If the service has an API, Ask finds the current setup steps, shows what it costs and walks you through getting the key.

**Turn it off** pauses a tool, and **Unlink it** removes it.

## Where OSMO searches the web
**Connections** → **Web search** (owners only) decides where OSMO and the tools you build may look things up:
- **The whole web**: OSMO looks things up wherever the answer is, and shows the pages it used. This is the default.
- **Only these sites**: list them one a line, like a supplier, a regulator or your own site. A site covers its pages: supplier.com also searches parts.supplier.com/catalog.
- **Ask me first**: OSMO says what it wants to look up, and searches only when someone presses **Search the web**. Built tools stay off the web.
- **Off**: no web searches, in OSMO or in built tools.

A search only ever sends the short question, never your records.

## Your company email
**Connections** → **Company email**: **Agree and sign in with Google** or **with Microsoft**, or get a forwarding address and forward a copy of a shared mailbox to it. OSMOSIS reads incoming mail, sorts it, writes a one-line summary and files it against customers and jobs. It never sends, deletes, moves or changes anything in the mailbox. An owner can turn on replies; a person reads each reply and presses **Send** every time.

## What you use today
**Connections** → **What you already use**: add the software and spreadsheets you run on now (Gmail, QuickBooks, Excel and so on). Each one shows what can stay in sync, what can be brought over once, and what can't connect yet.

## Bring a list over once
**Connections** → **Import a list**: customers, vehicles and equipment, or people, from Excel, CSV, a Google Sheets link or pasted cells. See [Bring in your lists](05-bring-in-your-lists.md).

## Also on Connections and in Settings
- **Online payments**: connect your own Stripe account so customers can pay an invoice by card from a link. See [Work orders to invoices](12-tickets-to-invoices.md).
- **Phone line**: connect a number from your own Twilio account. See [Your phone line](14-phone-line-and-calls.md).

## Need a connection nobody sells?
Ask OSMO. If the service has an API or an MCP server, you can connect it yourself in one of the ways above. If it has neither, OSMO starts the closest thing that works today, like bringing its data in as an export.
