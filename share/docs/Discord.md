# Discord bot text

Everything the Roundshare bot says. Edit freely: each `## key` is one message, and the text under it (up to the next `## `) is what the bot sends, inside an embed. Write each paragraph on one line (Discord wraps it). Words in single braces like {username} are filled in by the bot; keep them as they are. Discord formatting works: **bold**, *italics*, `code`, and "- " bullets. Deployed with the backend (loaded by `backend/roundshare/discordbot.py`). Never write two opening braces in a row in this file.

## verify_message
**Welcome to FETA, the Friends' Exchange of Tournament-Quality-SciBowl Assets!**

Press **Verify** and enter your login token (the ten-character code you sign in with on the website). The bot sets your nickname to your website username and gives you the appropriate roles.

-# **No account yet?** Ask your captain for your school's join code and make an account at [bowl.uhsscienceclub.org/share/](https://bowl.uhsscienceclub.org/share/).

## verify_button
Verify

## verify_title
Verify

## verify_label
Your ten-character login token (from website)

## already
You're already verified as **{username}**.

## bad_code
Login token not recognized. Ask your captain for a new one if you've lost yours.

## throttled
Too many tries. Wait ten minutes, then try again.

## join_code
That's your school's **join code**, not a login token. Make your own account first at [bowl.uhsscienceclub.org/share/](https://bowl.uhsscienceclub.org/share/) (type the join code where it asks for a code), then verify with the login token it gives you.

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
No problem. Press **Verify** again and enter your own login token.

## not_verified
Verify first in {verify}.

## stats_title
Top writers: {timeframe}

## stats_empty
No questions written in that time.

## stats_footer
(non-blank questions authored)

## bad_dates
I couldn't read those dates. Write them like 1/4/27.

## token_confirm
Get a new login token? Your current one stops working right away.

## token_new
Your new login token: `{code}`

It's shown only once: keep it somewhere safe. Your old one no longer works.

## token_cancel
Kept your current login token.

## invite_not_channel
Use this in a packet's discussion channel.

## invite_unlinked
{user} hasn't verified yet, so the bot doesn't know their website account.

## invite_no_access
{user} can't see this packet on the site. Only a captain can add them (with **give_access**).

## invite_done
Added {user}.

## invite_done_access
Added {user}, and they can now see the packet on the site.

## channel_title
Discussion of {packet}

## channel_welcome
Anyone with packet access can join this channel via the website. You can also `/invite` them.

-# {link}

## discuss_made
Created {channel} for **{packet}**.

## discuss_exists
**{packet}** is discussed in {channel}: you're in.

## discuss_none
No published packet like that (or you can't see it).

## discuss_failed
That didn't work. Try again in a minute.

## destroy_set
This channel will be deleted {when} ({left}).

## destroy_cancel
Cancel

## destroy_cancelled
Cancelled: this channel stays.

## destroy_already
This channel is already set to be deleted {when}. Cancel that first.

## destroy_needed
The bot needs this channel, so `/destroy` doesn't work here.

## bad_end
I couldn't read that time (or it has passed). Write it like 7pm, 1/5 7:30pm (Pacific), 30m, or 2h.

## power_only
Only **power** can do that.

## idle_warning
No messages here for a month: this channel will be deleted {when} unless someone posts.

## season_warning
The season has ended: every packet discussion channel will be deleted {when}.

## summary_title
Roundshare #{number} ({date})

## bad_time
I couldn't read that time. Write it like 7pm, 7:30 PM, or 1/5 7pm (Pacific).

## bad_school
No school named "{school}".

## error_alert
Something broke on the site: {what}

## info
**Features**
- **Verification** — members verify with their website login token
- **Roles** — reaction roles and keeping roles in sync with the website
- **Reminders** — tracking packet exchange (<#{roundshare}>) and sending a reminder to each captain that's been slackin'
- **Discussion** — click the Discord button (website or PDF) or use `/discuss` to open a channel to discuss a packet
- **Scrims** — create private scrim or practice voice channels

**Commands**
- `/stats` — question-writing leaderboard!
- `/scrim create` — make a scrim voice channel (`/scrim add`, `/scrim cancel` for one you're in)
- `/discuss` — open a packet's discussion channel
- `/invite` — add someone to a packet discussion channel
- `/token reset` — reset your login token
- `/destroy` — delete a channel at a set time (**power** only)

## roles_message
**Roles**

Pick your subjects to see their channels (click again to remove).

## role_added
Added **{role}**.

## role_removed
Removed **{role}**.

## scrim_title_new
New scrim

## scrim_schools
Schools

## scrim_people
People

## scrim_opens
Opens

## scrim_opens_hint
Now, or e.g., 7pm or 1/5 7:30pm (Pacific)

## scrim_hours
Hours until deleted

## scrim_access
Who can join

## scrim_closed
Invite only

## scrim_open_all
Anyone (Join button)

## scrim_join
Join

## scrim_made
Made **scrim-{id}**: see {channel}.

## scrim_added
Added {who} to **scrim-{id}**.

## scrim_joined
You're in **scrim-{id}**.

## scrim_none
No such scrim (or it's over).

## scrim_not_in
Only people in that scrim can do that.

## scrim_started
It has already opened; it closes on its own.

## scrim_cancelled
Cancelled **scrim-{id}**.

## scrim_embed
**Opens** {opens}
**Closes** {closes}
**Schools** {schools}
**People** {people}
**Who can join** {access}
**Channel** {channel}

## scrim_cancelled_embed
Cancelled.

## scrim_ended
Over: the channel was deleted {closes}.

## scrim_open
This scrim channel opens {opens} and will be deleted {closes}.

## scrim_reminder
This scrim channel will be deleted {closes}.
