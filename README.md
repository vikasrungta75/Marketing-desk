# Marketing desk

One marketing tool for Ravity, RFleet and RLogistics. You pick the company once, top left, and every page follows it.

## Run it on your desktop

You need an internet connection for the first start, and about 1 GB of free space. You do not need Docker, Node.js or a database.

1. Extract the whole zip into a folder you will keep.
2. **Windows:** double-click `start-windows.bat`. If Windows shows a warning, choose More info, then Run anyway.
   **Mac:** open Terminal, type `bash ` with a space after it, drag `start-mac-linux.command` into the window and press Enter.
   **Linux:** run `bash start-mac-linux.command`.
3. The first time, enter your email and choose a password of 12 characters or more. The tool then opens in your browser.
4. Keep the window open while you work. Press Ctrl+C in it to close the tool.

Your data is in the `MarketingDesk` folder in your home folder, not in the app folder. To back it up, close the tool and copy that whole folder. A new version of the tool uses the same data.

On a desktop the tool stays in practice mode. Opt-out links and WhatsApp replies cannot reach your computer, so put it online before you send to real people.

Every company starts in **practice mode**: campaigns run on screen and nothing reaches a real person.

### With Docker instead

Copy `.env.example` to `.env`, fill in `APP_SECRET` (run `openssl rand -hex 32`), `ADMIN_EMAIL` and `ADMIN_PASSWORD`, and run `docker compose up --build`. To look around with invented people, run `docker compose exec app node scripts/demo.js` on an empty database. Never run it on the real one.

Never commit keys, passwords or contact lists here. The tool keeps them in its database.

## Put it online

`render.yaml` sets up one web service and one Postgres database on Render.

1. In Render, choose New, then Blueprint, and pick this repository.
2. Enter `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12 characters or more).
3. If you add your own domain later, set `PUBLIC_URL` to it. Until then the tool uses its Render address.
4. Keep the service at one instance. Sending runs inside it.
5. Save a copy of `APP_SECRET`. It locks the stored keys.

## Go live, one company at a time

1. Settings, People: add your team. Everyone can work in all three companies.
2. Settings, Connections: paste the keys. Each company has its own. Press Test after each one.
3. Settings: check the sender name, postal address and booking link.
4. Contacts: import a CSV, or sync one HubSpot list. If the companies share a HubSpot account, make one list per company and enter its list ID here.
5. Turn on live mode. The tool lists anything still missing.
6. Start with one campaign and a small audience, and read the first ten messages.

## The Microsoft 365 mailbox

Each company connects one Microsoft 365 mailbox. After that:

- **Every new lead arrives there as an email**, whichever source added it. Someone who fills in the form or writes on WhatsApp gets their own email at once. A long import becomes one email with a file. Existing customers you import are not sent as leads.
- **Reply to a lead email in Outlook** and your answer goes to the lead.
- **Replies come back** to Inbox in the tool and stop that person's campaigns. The tool reads the inbox every two minutes, so it needs no public address.
- **Outreach goes out from this mailbox**, within the daily mailbox limit. Customers' email also uses it when Resend is not connected.
- **Mark any email as a lead in Outlook** with the category `Ravity lead` (or `RFleet lead`, `RLogistics lead`), and its sender is added.

Other mail is never opened or stored. Lead emails and reading also work in practice mode. Answers and campaigns do not leave the tool until you go live.

Set it up once in Microsoft Entra. You need a Microsoft 365 administrator for step 3.

1. Open [App registrations](https://entra.microsoft.com), press New registration, and choose accounts in this organisation only.
2. Authentication, Add a platform. On a desktop choose Mobile and desktop applications and enter `http://localhost/oauth/microsoft`. Online choose Web and enter `PUBLIC_URL/oauth/microsoft`, then make a client secret.
3. API permissions, Microsoft Graph, Delegated: `User.Read`, `offline_access`, `Mail.ReadWrite`, `Mail.Send`. For a shared mailbox such as sales@, add `Mail.ReadWrite.Shared` and `Mail.Send.Shared`. Press Grant admin consent.
4. In the tool open Settings, Connections, Microsoft 365 mailbox. Enter the directory ID and application ID, save, and press Sign in with Microsoft.

One app works for all three companies. Each company signs in separately.

## Inbox

Inbox lists everyone who filled in the form or wrote back, best leads first. Each has a score with its reasons. Press "I will handle it" so two people do not answer the same lead, answer from the tool in the same conversation, or ask for a reminder.

## Find new people

Contacts, Find new people has a ready list of who each company should look for.

| Search | Service | What it costs |
| --- | --- | --- |
| By role, industry, size and place | Apollo | Searching is free. 1 credit when you add a person. A phone number uses up to 9. |
| By company | Hunter | Finding companies is free. 1 credit for each 10 people shown. |
| LinkedIn | You search in LinkedIn or Sales Navigator and paste profile links | Apollo fills in the details for 1 credit each. Works without Apollo too, with the name and link only. |
| Phone numbers | EasyLeadz | By file on any plan. The direct connection needs its larger yearly plan. |
| Referrals | Your own customers | Free. |

LinkedIn takes no new partners for its Sales Navigator API, so nothing here signs in to LinkedIn or reads its pages.

The EasyLeadz connection needs the request address it gives you after approval, with `{linkedin}` where the profile link goes. Its exact form is not public, so press Check after you save it.

The search covers the whole world unless you pick a region. Live messages go out in working hours on the reader's own clock. New prospects in countries that want permission before a first email are left out of email steps. The list of countries is in Settings, Sending. It is a careful starting point, not legal advice.

1. Settings, Connections: add an Apollo **master** API key, a Hunter key, or both. Set the most credits to use in a month.
2. Pick a group, search, tick the people you want and press Add.
3. Press "Draft a campaign for them". The draft uses the playbook written for that group.

People added this way are prospects who have not agreed to anything. They are emailed only from the outreach mailbox, within its daily limit, and never on WhatsApp. An address the service could not confirm is kept as a note and is not mailed. Credits are real, also in practice mode. Phone numbers take a few minutes, and need no public address.

Webhooks to paste into the other services:

| Service | Address |
| --- | --- |
| Resend (delivered, bounced, complained, clicked) | `PUBLIC_URL/hooks/ravity/resend`, and the same with `rfleet` |
| WhatsApp (status and replies) | `PUBLIC_URL/hooks/rfleet/whatsapp`, and the same with `ravity` |

The lead form for each company is at `PUBLIC_URL/f/ravity` and `PUBLIC_URL/f/rfleet`.

## How the companies stay separate

- Every company table carries `company_id`, and Postgres row-level security filters it, even if a query forgets to.
- Links between rows include `company_id`, so a campaign in one company cannot point at a contact in another.
- Each company's keys are encrypted separately.
- At start the app checks all of this, and refuses to run if any table is open.

## How sending works

- Customers and people who opted in get email through Resend.
- Prospects who have not asked to hear from you get plain emails from a normal mailbox, up to a daily limit. Resend does not allow cold email.
- WhatsApp goes only to people with recorded permission.
- LinkedIn messages and calls become tasks for a person.
- A reply stops all sequences for that contact. An unsubscribe blocks the address for that company, even if it is imported again.

## For developers

Node 22, Hono, Postgres 16, Preact without a build step.

```
npm install
npm run dev       # needs DATABASE_URL
npm test          # needs TEST_DATABASE_URL, an empty scratch database
```

| Folder | What is in it |
| --- | --- |
| `db/` | Database schema and separation rules |
| `src/engine.js` | Audiences, sequences, limits and sending |
| `src/providers/` | Resend, Microsoft 365, WhatsApp, HubSpot, Buffer, Apollo, Hunter, mailbox and Claude |
| `src/leads.js`, `src/inbox.js` | Lead scores, lead emails, reading the Microsoft mailbox, and the shared inbox |
| `src/find.js`, `src/seed/targets.js` | Finding new people, credit limits, and who to look for |
| `src/seed/companies.js` | The defaults for each company: audiences, messages, campaigns, posts |
| `public/` | The screens |

The tests use stand-ins for every outside service. No live account has been connected yet.
