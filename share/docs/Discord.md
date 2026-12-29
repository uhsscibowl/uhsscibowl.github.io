# Discord bot text

Everything the Roundshare bot says. Edit freely: each `## key` is one message, and the text under it (up to the next `## `) is what the bot sends, inside an embed. Write each paragraph on one line (Discord wraps it). Words in single braces like {username} are filled in by the bot; keep them as they are. Discord formatting works: **bold**, *italics*, `code`, and "- " bullets. Deployed with the backend (loaded by `backend/roundshare/discordbot.py`). Never write two opening braces in a row in this file.

## verify_message
**Welcome to the Roundshare server!**
Press **Verify** below and enter your Roundshare login code (the ten-character code you sign in with on the website). The bot sets your nickname to your Roundshare username and gives you your school's and grade's roles.
No account yet? Ask your school's captain for your school's join code, make an account at {site}, then come back.

## verify_button
Verify

## verify_title
Verify

## verify_label
Your ten-character login code (from website)

## already
You're already verified as **{username}**.

## bad_code
Code not recognized. Ask your captain for a new one if you've lost yours.

## throttled
Too many tries. Wait ten minutes, then try again.

## join_code
That's your school's **join code**, not a login code. Make your own account first at {site} (type the join code where it asks for a code), then come back and verify with the login code it gives you.

## taken_person
That Roundshare account is already linked to another Discord account. Ask {admin} for help.

## taken_discord
Your Discord account is already linked to **{username}**. Ask {admin} if that's wrong.

## confirm
You're **{who}**?

## yes
Yes

## no
No

## done
Done! Welcome, **{username}**.

## not_you
No problem. Press **Verify** again and enter your own login code.

## not_verified
Verify first in {verify}.

## stats_title
Top writers: {timeframe}

## stats_empty
No questions written in that time.

## stats_footer
Non-blank questions authored

## bad_dates
I couldn't read those dates. Write them like 1/4/27.

## token_confirm
Get a new login code? Your current code stops working right away.

## token_new
Your new login code: `{code}`
It's shown only once: keep it somewhere safe. Your old code no longer works.

## token_cancel
Kept your current code.

## invite_not_channel
Use this in a packet's discussion channel.

## invite_unlinked
{user} hasn't verified yet, so the bot doesn't know their Roundshare account.

## invite_no_access
{user} can't see this packet on the site. Only a captain can add them (with **give_access**).

## invite_done
Added {user}.

## invite_done_access
Added {user}, and they can now see the packet on the site.

## channel_welcome
Discussion of **{packet}** ({school}).
Web version: {link}
Anyone who can see the packet can join from the site; `/invite` adds someone here.

## idle_warning
No messages here for a month: this channel will be deleted {when} unless someone posts.

## season_warning
The season has ended: every packet discussion channel will be deleted {when}.

## ping
**Roundshare #{number} is due {when}.** Still to publish an official packet:
{list}

## summary_title
Roundshare #{number} ({date})

## summary_footer
Official packets: {link}

## scrim_made
Scrim channel: opens {opens}, deleted {closes}. For {who}.

## scrim_open
This scrim channel is open. It will be deleted {closes}.

## scrim_reminder
This scrim channel will be deleted {closes}.

## bad_time
I couldn't read that time. Write it like 7pm, 7:30 PM, or 1/5 7pm (Pacific).

## bad_school
No school named "{school}".

## error_alert
Something broke on the site: {what}

## info
**What the Roundshare bot does**
- **Verification**: new members verify in #verify with their Roundshare login code; the bot sets their nickname and roles (school, grade, captain). Roles follow changes on the site.
- **Reminders**: two days before each roundshare is due (every two weeks, 11:59 PM PT), the bot pings the captains of schools that haven't published an official packet yet, here in #roundshare, and crosses schools off as they publish. The day after, it posts a summary of who published.
- **Packet discussions**: the Discord button on a published packet (on the site, or "(discuss on Discord)" in its PDF) opens a channel to discuss it. Channels quiet for a month are deleted a month after a warning; all of them a month after the season ends.

**Commands**
- `/stats`: top question writers this week, month, season, all time, or between two dates; optionally one category or school.
- `/scrim`: a temporary voice channel for a scrimmage, for the schools and people you choose; it opens when you say (default now) and is deleted after a number of hours (default 48).
- `/invite @someone`: adds someone to a packet's discussion channel (captains can also give them access to the packet).
- `/token reset`: a new login code for the website (your old one stops working).
