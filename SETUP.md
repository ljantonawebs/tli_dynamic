# Set up your own dashboard

You get your own copy: your repository, your Long Investor emails, your
Interactive Brokers account, your passphrase. Nothing is shared with the person
who sent you this, and neither of you can see the other's holdings.

## What you need

- A subscription to The Long Investor that sends you emails, in a Gmail account
- An Interactive Brokers account
- A GitHub account (free)
- A Claude plan that includes Claude Code on the web and scheduled tasks

## Steps

1. **Copy the repository.** On GitHub click **Fork** (or **Use this template**,
   if shown). Keep it public if you are on the free GitHub plan, because free
   Pages sites need a public repository. Your holdings are encrypted.
2. **Turn on the site.** In your copy: Settings → Pages → Deploy from a branch →
   `main`, folder `/ (root)`. Your address is
   `https://<your-github-name>.github.io/<repository>/`.
3. **Connect your accounts in Claude.** In claude.ai connector settings, connect
   **Gmail** and **Interactive Brokers (IBKR)**. Connect GitHub when Claude Code
   asks for it, and give it access to your copy.
4. **Let Claude do the rest.** Start a Claude Code session on your copy and say:

   > This is my new copy of the TLI dashboard. Run `init_dashboard.py --yes`,
   > check that the Gmail search in config.json finds my Long Investor emails,
   > commit and push to main, then create a daily scheduled task at 20:00 my
   > time with the prompt in SCHEDULE_PROMPT.md, on this repository, with the
   > Gmail and Interactive Brokers connectors.

5. **Choose your passphrase.** Open the site, go to **Sell side**, create the
   key and commit the file it gives you. Do this after step 4: the reset in
   step 4 removes any key that is already there.
6. **Run the scheduled task once by hand.** The first run reads the last 30 days
   of emails. Then unlock the sell side with your passphrase.

## Settings (`config.json`)

| Setting | Meaning |
|---|---|
| `title` | Heading of the buy side |
| `recencyWeeks` | The buy side hides assets without a TLI email for this long |
| `email.query` | Gmail search that finds the TLI emails |
| `email.processedLabel` | Gmail label put on emails that are done |
| `email.firstRunDays` | How far back the first run reads |
| `sell.targetProximityPct` | SELL when the price is this close (%) to the TLI target |
| `sell.staleWeeks` | Marks a TLI view older than this as old |
| `sell.symbolAliases` | IBKR symbol to dashboard symbol, e.g. `"ABC:EUR": "ABCD"`. Public, so an entry hints that you hold it |

`config.json` is public. Don't put email addresses or account numbers in it.

## If something goes wrong

- **Positions are old, or the task says IBKR is unavailable:** reconnect
  Interactive Brokers in claude.ai connector settings.
- **Lost passphrase:** delete `holdings-key.json` and `holdings.enc.json`, then
  repeat step 5. The next run seals the positions again.
- **The passphrase leaked:** do the same, but old encrypted files stay in the
  Git history and can be opened with the old passphrase and old key.

## Getting updates

Your files are `config.json`, `data.json`, `holdings-key.json` and
`holdings.enc.json`. Everything else is shared code. To update, ask Claude to
copy all other files from the original repository into yours.
