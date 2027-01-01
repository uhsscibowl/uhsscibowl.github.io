# Tutorial

## Welcome to FETA, the Friends' Exchange of Tournament-Quality-SciBowl Assets

Schools take turns writing Science Bowl packets for each other :) This site makes that as easy as possible for students and captains. **Everything in this tutorial is demo only. Exit out to actually write questions. You can always go back to the tutorial by clicking the question mark in the top right.**

## Signing in

You sign in with your own **login token**, a ten-character code. You saw it once, when you joined (or your captain gave it to you). Save it somewhere safe, and don't share it. If you lose it, your captain can give you a new one, or you can reset it in Settings while you're still signed in; the old one stops working.

Your school's **join code**, which starts with `JOIN`, is only for making an account. You've already done that, so don't sign in with it again: use your login token.

You'll also use your login token once on our [Discord server](https://discord.gg/aeyFYfXya2), to verify who you are (more about Discord near the end).

<div data-demo="signin"></div>

## Packets

To start contributing, open a packet on your school's tab, click an empty question, and write it. That's all you need to know.

The four tabs:

* <i class="fa-solid fa-award"></i> **Official**: every school's roundshare packets, by due date.
* <i class="fa-solid fa-school"></i> **Your school**: the packets your school is working on.
* <i class="fa-solid fa-share-nodes"></i> **Shared**: packets other schools have invited you to edit.
* <i class="fa-solid fa-bullhorn"></i> **Published**: finished packets, newest first.

On a card, `12/14` means that 12 of the 14 questions are written.

<details>
<summary>What's an official packet?</summary>

Every two weeks, each school publishes a packet for the others. Those are the official ones, and they're due at 11:59 PM PT. The Official tab lists them by season, then by due date with its number (12/21/26 is #1).

* Everyone sees every official packet in the list, but you can only open the ones shared with you.
* A green <i class="fa-solid fa-circle-check"></i> means that your captain has released the packet to your whole school. A red pill counts the packets not released yet.
* On your own school's packets, the number next to <i class="fa-solid fa-circle-check"></i> is how many schools have released it. Click it to see which.

</details>

<details>
<summary>How do I make a packet?</summary>

Click the <i class="fa-solid fa-plus"></i> card on your school's tab. Your packet is shared with just you and your school's captains until a captain shares it further.

</details>

<details>
<summary>More about tabs and cards</summary>

* The cards for new packets, importing, offline packets, **Dump**, and **Deleted** come first. Below them, packets are grouped by time: today, this week, this month, this year, then earlier school years.
* The buttons at the top right choose which time counts: the last edit by anyone (<i class="fa-solid fa-clock-rotate-left"></i>), your last edit (<i class="fa-solid fa-user-pen"></i>), or when you last opened the packet (<i class="fa-solid fa-eye"></i>).
* Cards also show the packet's difficulty and tags. Click a tag at the top to see only the packets with it.

</details>

<div data-demo="shelf"></div>

## Writing questions

This is the question editor.

<div data-demo="editor" data-q="1"></div>

At the right end of each row:

* <span class="badge major">–</span> means the question isn't finished.
* <span class="badge"></span> means it hasn't been checked by the AI yet.
* <span class="badge verified">✓</span>, <span class="badge minor">!</span>, and <span class="badge major">!!</span> are the AI's verdicts: nothing found, minor issues, and major issues.
  * If you disagree with the AI, click <span class="badge minor">!</span> or <span class="badge major">!!</span> and confirm: the circle turns plain green, <span class="badge verified"></span>.
* <span class="dot"></span> means you have unsaved changes.

All AI use is optional, and it's for when your captain gets really lazy one week. You can still publish packets and do everything without clicking the AI buttons.

Drag rows to reorder them. `Shift`+click selects a range of questions, and `Ctrl`+click picks out several individually. Drag any one of the selected questions and the rest come along. `Esc` clears the selection.

A red <i class="fa-solid fa-star"></i> next to a question's number marks a problem with the order, for example two toss-ups in a row, or a toss-up and bonus in different categories. Click it for ways to fix it.

### The question

Along the top of a question are toss-up or bonus, the category (type into the <i class="fa-solid fa-pen"></i> box for a nonstandard category), and a subcategory. Below that, pick the kind of question:

* **SA**, short answer
* **MC**, multiple choice
* **Identify**, as in "Identify all of the following three…"
* **Order**, as in "Order the following four…"
* **Visual**, a visual bonus with a picture and parts A, B, C…

For multiple choice, fill in W, X, Y and Z and click the circle next to the right one. Drag a choice by its grip (<i class="fa-solid fa-grip-vertical"></i>) to reorder it; the answer updates automatically. The pill underneath shows the answer the way it will be printed. If the automatic capitalization goes wrong (say, `RRNA` instead of `rRNA`), click the pill and type it yourself.

<div data-demo="editor" data-q="3"></div>

For Identify and Order, put one item in each box. Enter starts a new item below. For Identify, tick the right items; tick none for `NONE`. For Order, drag the numbered chips underneath into the right order, or type the digits (`231`). The grip on the left of each item (<i class="fa-solid fa-grip-vertical"></i>) moves the item itself, and the answer will update automatically.

<div data-demo="editor" data-q="2"></div>

The small icons under a question hold the extras: <i class="fa-regular fa-note-sticky"></i> a note for the moderator, <i class="fa-regular fa-circle-check"></i> other answers to accept, and <i class="fa-regular fa-circle-xmark"></i> answers not to accept.

### Math and chemistry

Math goes between dollar signs as LaTeX, like `$x^2 + 1$`. The buttons under the text box let you preview it before adding:

* <i class="fa-solid fa-square-root-variable"></i> opens a box where you type LaTeX, such as `\frac{1}{9}`, and see it drawn as you go.
* <i class="fa-solid fa-flask"></i> does the same for chemistry. Type it the way you'd write it: `H2SO4`, `Cu^2+`, `Fe2O3 + 3Zn -> 2Fe + 3ZnO`.
* <i class="fa-solid fa-volume-high"></i> adds `(read: …)` after the selected text.

Try the first two on this question.

<div data-demo="editor" data-q="7"></div>

Little amber pills (called **lints**) appear under a question when something doesn't follow the usual conventions: a formula that should be in `\ce`, a unit written as a symbol (write "4 meters per second"), an answer that isn't in capitals, and so on.

* Click a lint to jump to what it's about.
* Lints marked <i class="fa-solid fa-bolt"></i> fix themselves when clicked, like **Write as Identify** on a short answer that lists numbered items.
* If a lint is wrong, its × hides it on that question for everyone (it comes back if the question changes a lot).

You can turn lints off in Settings.

<i class="fa-solid fa-eye"></i> shows the question the way the moderator will see it.

### Saving

**Nothing is saved until you press Save or `Ctrl+S`.** An amber dot in a question's circle means it has unsaved changes. <i class="fa-solid fa-rotate-left"></i> next to **Unsaved changes** lets you throw away the changes to one question, or all of them.

* `Ctrl+Z` takes back the last change (typing, a click, a <i class="fa-solid fa-bolt"></i> fix, a sort, even closing an AI check), and `Ctrl+Y` puts it back.
* `Ctrl+F` (or `Ctrl+G`) opens the packet's filter, which searches every question. Press it again for your browser's own search, or switch it off in **Settings**.
* `Delete` deletes the selected questions (after asking).
* Right-click a question in the list for its menu. If it's one of several selected questions, the menu works on all of them.
* On a phone, press and hold a question in the list to select several, then tap more, or hold one to drag them.

<details>
<summary>What if someone else edits the same question?</summary>

If someone saved the question after you opened it, a window shows their version next to yours when you save. **Save my changes** keeps yours, and **Discard my changes** takes theirs. Check that nothing important gets lost.

</details>

### Without internet

You can still write questions offline. The site opens without a connection, and the packets you've opened (and your school's newest ones) stay readable, but not editable.

To write, click the <i class="fa-solid fa-plus"></i> card with the crossed-out Wi-Fi sign, which shows up when you're offline. It makes an **offline packet**, which lives only in this browser. Once you're back online, <i class="fa-solid fa-code-merge"></i> merges it into a real packet.

<details>
<summary>More about offline packets</summary>

* They work like any other packet, without AI checks. **Save** keeps them on this device, and <i class="fa-solid fa-download"></i> downloads them as TeX or Markdown.
* When merging, you pick where the questions go: at the end, at the start, or after a question. They can fill the real packet's empty questions of the same type and category first, and be sorted afterwards.
* The real packet then opens with the questions in it. **Save** there makes them real, and then you can keep the offline packet or throw it away. It never merges by itself.
* Click the crossed-out Wi-Fi sign at the top to check for a connection right away.

</details>

## The AI check

On a saved question, <i class="fa-solid fa-wand-magic-sparkles"></i> (or `Ctrl+Enter`) asks an AI to look it over. It looks for anything that would make the question wrong or open to a challenge, then for formatting problems. It never rewrites your question.

The chitin question below has already been checked. Here's what each piece means:

* **Minor Issues** is the verdict. The paragraph under it says what the AI found.
* <i class="fa-solid fa-bolt"></i> **Cell Biology** is a suggested subcategory. A category change (like `Bio → Phys`) shows up the same way. Click one to apply it. If your answer is missing or wrong, the AI's answer shows up the same way too, and clicking it fills it in.
* **+ POLY-N-ACETYLGLUCOSAMINE** is another correct answer the AI thinks you should accept. Clicking it adds it to the accepted answers. Answers have to be exact unless the question asks for rounding, so the AI won't suggest accepting a rounded number.
* On the right: <i class="fa-solid fa-brain"></i> shows the AI's reasoning (it streams there while the check runs), <i class="fa-solid fa-copy"></i> copies the result, and the gray pill names the model that answered. Click that pill to see the exact instructions the AI was given, and copy them.
* Any of these suggestions can be hidden with its ×, the same way as lints.
* **0.15**, at the top right, is the **neg-bait** (only for toss-ups): how likely a strong player is to buzz in early and get it wrong because of how the question is worded, from 0 to 1. Around 0.4 or more means something late in the question changes what's being asked. For example, "How many zeros are at the end of 10 factorial plus 14 factorial?" tempts people to buzz after "10 factorial".
* **RR** is the AI's guess at the round this question suits: RR or Early, Mid or Late DE.

<div data-demo="editor" data-q="1"></div>

The AI only checks finished questions, since it never writes anything for you: the question, the answer, and every choice or item need text first (otherwise the button shakes and outlines what's empty). You can check one question every 15 seconds, with a daily allowance. The ring on the button shows how much of today's allowance is left; when it runs out, the button can still try Gemma, a free AI that is often too busy to answer (try again a little later if it fails), and the allowance resets at midnight Pacific time. If you edit a question after checking it, the old result greys out until you check again.

## Moving questions

**Move to**, in a question's menu (<i class="fa-solid fa-ellipsis"></i> or right-click), (also <i class="fa-solid fa-right-left"></i> under the list) puts the question, or all the selected ones, into this packet, another packet you can edit, its Dump, or a **New packet** you name right there: at the start, at the end, or with **Middle**, in any gap between two questions (click the line between them). A move within the packet counts as an unsaved change, like dragging; a move to another packet happens at once, so save first.

**Move** under the list opens every other packet you can edit. Click one to move the open question there, or all the selected ones. You can also drag a saved question out of the list and drop it onto one; the list opens by itself once you drag out.

<i class="fa-solid fa-box-archive"></i> under the list sends the selected questions to your school's **Dump** packet instead of deleting them. The Dump is a heap of questions in no particular order (toss-ups, then bonuses, by category) that you can move back into a packet any time. It can't be renamed, published or deleted.

## Importing questions

<i class="fa-solid fa-file-import"></i> in a packet's top bar brings in questions you already have. Drop in CSVs, ZIPs exported from this site, Word documents or text files, or press **Paste** for a box to paste into (from a Google Doc, an email or a PDF). Add as many files and paste boxes as you like; with more than one, the grips put them in the order they should end up in. Closing the window keeps what you put in, and <i class="fa-solid fa-trash-can-arrow-up"></i> starts over.

**Skip AI parsing?** sits under each paste box and document. The site tries to read each one itself as soon as you add it:

* **Yes** means the site reads it exactly as it is, and shows how many questions it found. This works for this site's own downloads, for anything written in the site's format (a marker such as TOSS-UP or BONUS, a number and a category, then the question and ANSWER:), and for the reply of an outside AI chat that used the site's prompt.
* **No** means an AI splits it up. If the site can't read an input at all, it stays on **No**. For captains this is the strong review AI, which copies every question word for word; anything it changed anyway gets a red **Text changed** pill.

While an AI works, a small window shows what it's doing: finding an AI that's free right now (and which ones were busy, with the retries left), generating, then reading its reply. Cancel stops it. If no AI is free, the error offers the way around it: <i class="fa-solid fa-robot"></i> **Copy prompt** copies the site's instructions for any AI chat. Paste them into a chat (ChatGPT, Gemini, Claude...), add or upload your questions, then paste the chat's reply into a paste box with **Skip AI parsing?** on **Yes**. That's also the way to bring in a PDF or a scan the site can't open.

Then choose where the questions go:

* an existing packet: at the end, at the start, or after a question you pick;
* a new packet (captains), with a name and difficulty;
* **Create packet per round (AI)** (captains): one new packet for each round in what you import. The rounds come from the inputs themselves: a CSV's round column, the round of each question in a ZIP, or, for pasted text, the round headings an AI finds ("Round 3", "RR2", a new set's title). Text with no round headings ends up as one packet.

<i class="fa-solid fa-arrow-down-wide-short"></i> sorts the questions into a category order as they come in, and <i class="fa-solid fa-eraser"></i> leaves out empty ones.

**AI?** decides whether the review AI gives feedback after the import: under **AI Options** you pick what it may change, the same choices as a packet review. Each new packet gets its own review, and each review is one of your daily Gemini 4 Hydrogen calls. The same choices also go into **Copy prompt**, so an outside AI chat can suggest the same kinds of changes: its suggestions show up on the questions before you import, to accept or reject, and changes you set to apply are already made.

Nothing gets added right away. Every question shows up first, editable like any other, with red and amber pills on the ones that look like duplicates or didn't come through cleanly. <i class="fa-solid fa-wand-magic-sparkles"></i> hands the messy ones to the AI. Press **Import** when they look right.

Tips for a smooth import:

* Keep each question's parts together and in the usual order: the marker and number, the category and format, the question, the choices W) to Z), then ANSWER:. Accepts and rejects in parentheses after the answer are kept.
* Big documents work, but split very long ones (several full packets) into a few imports, so one problem doesn't hold up the rest.
* Check the amber and red pills before pressing Import: they point at what the site wasn't sure of.
* Captains can bring in authors too: a CSV's author column (as in this site's CSV downloads), or a line like "Author: ctimothy" next to a question, which the AI picks up. Before importing, any name that isn't a username here gets one window to settle them all: an existing person, a new student (several names can become the same new person; the new codes download as a file), or no author.

The same <i class="fa-solid fa-robot"></i> sits in a question's <i class="fa-solid fa-ellipsis"></i> menu: it copies the AI check's instructions together with that question (or the selected ones), which helps when you've used up today's checks. The <i class="fa-solid fa-ellipsis"></i> menu also copies a question as LaTeX (**plain** works in any document, **fancy** uses this site's own LaTeX commands, as in the ZIP download) or as **Markdown**, for chats and documents: simple math becomes ordinary text (x², H₂O), and an expression with a read guide becomes the guide's words.

## Downloading

<i class="fa-solid fa-download"></i> downloads a packet as:

* a **PDF** for reading,
* a **ZIP** you can upload straight to Overleaf (or compile with `pdflatex`),
* a **CSV** spreadsheet,
* **TeX**: one plain LaTeX document that works in any editor,
* **MD**: Markdown, for chats, notes and documents.

Here's what the first page of a PDF looks like:

![The first page of a PDF](img/tutorial/pdf.png)

Before downloading, the window lists anything that looks off. In the sample packet you'd see <i class="fa-solid fa-file"></i> `2`, meaning two empty slots (they're left out of the PDF), and <span class="badge"></span> `8`, meaning eight questions that haven't been AI-checked, or changed since. Neither stops the download; they're there so you can decide. A heading reading "Invalid packet order" lists questions in the wrong order, like two toss-ups in a row.

<i class="fa-solid fa-gear"></i> changes the PDF's look for one download: the logo, fonts, colors, and what to print (captains' Discord names, question IDs, the date, the packet's difficulty and tags, each question's subcategory, and its author's username or initials). Turning off **Answers** makes a copy for players, with only the questions. <i class="fa-solid fa-thumbtack"></i> makes those choices your usual ones, and **Reset to default** goes back to the site's. A published packet's PDF is made once, when it's published, so it downloads right away (unless you change a setting for that download).

On the shelf, tick packets (or press `Ctrl+A`, or <i class="fa-solid fa-check-double"></i>, to pick every packet shown) to download several at once. Picking a tag first narrows it down: everything tagged **#practice** in one go.

## Search

Search covers every question you can see. Type some words, and narrow things down with keys:

| Key | Example |
|---|---|
| `author:` | `author:ctimothy` |
| `contributor:` | `contributor:yrc` |
| `sub:` (category) | `sub:chemistry` |
| `cat:` (subcategory) | `cat:"organic chemistry"` |
| `type:` | `type:tu`, `type:b` |
| `kind:` | `kind:mc`, `kind:identify` |
| `packet:`, `school:`, `tag:` | `school:wayzata` |
| `season:`, `level:` | `season:2026-27` |
| `check:` | `check:verified`, `check:major`, `check:none` |
| `published:` | `published:yes` |

A `-` in front leaves things out (`-kind:mc`), and quotes keep words together. After you type a key, suggestions show up underneath. <i class="fa-solid fa-circle-info"></i> shows this list.

<div data-demo="search" data-query="sub:bio"></div>

## Leaderboard

How many questions each person or school wrote, by category, for this week, month, or season. Click a heading to sort by it. On a phone, tap a row to see its categories.

<div data-demo="board"></div>

## Settings

Your usual PDF choices: a logo, a line of text under the title, the font (each button shows it), the size, the paper, the toss-up and bonus colors, and whether to show the captains' Discord names, color, question IDs, the date, subcategories (questions without one just show their category), and authors: <i class="fa-solid fa-user-slash"></i> none, <i class="fa-solid fa-user"></i> usernames or <i class="fa-solid fa-signature"></i> initials. <i class="fa-solid fa-arrow-rotate-left"></i> puts everything back the way it started. **Lint** turns the amber pills in the editor on and off.

<div data-demo="settings"></div>

<!-- captains -->

## For captains

These are the extra tools you get as a captain, for packets your school owns.

### New packets

The <i class="fa-solid fa-plus"></i> card on your school's shelf makes packets. Give each a name and maybe a difficulty (**Add packet** adds another row, to make several at once), add tags (type to find an existing one, or a new one and Enter), and choose how many toss-up/bonus pairs to set up. Every packet gets that many empty slots with their categories already filled in. <i class="fa-solid fa-arrow-right-long"></i> goes through the categories in the order you drag them into; <i class="fa-solid fa-shuffle"></i> picks a category at random for each pair, separately for each packet. The <i class="fa-solid fa-file-import"></i> card next to it imports a file with several rounds as one packet per round.

### Sharing

<i class="fa-solid fa-user-group"></i> chooses who can **edit** a packet. A new packet starts with your whole school. Take your school off and add people one at a time to keep a packet private, like a practice your own team shouldn't see yet. You can add other schools and people too: ctimothy could invite yrc to help with a University packet. The list always needs at least one of your captains. Open it in the sample packet below to see the real list of schools and people.

Besides schools and people, the list offers your school's **groups** (made on the People page) and every school's **Captains** group. The picker lists your school first (the school, its groups, its captains, then everyone else), then each other school the same way, then people without a school.

To give a packet to another school, share it with that school (or one of its captains) first, then click its pill in the same window. The other school's captains then manage it (sharing, publishing, renaming); your school stays on the list and can still edit the questions. If you close the window with changes you haven't saved, it asks once by shaking <i class="fa-solid fa-check"></i>.

<div data-demo="editor" data-q="4"></div>

### Publishing

<i class="fa-solid fa-bullhorn"></i> publishes a finished packet to **everyone**, to **captains** only (every captain of every school, including captains added later, and your own students), or to the schools, groups, and people you pick. A published packet is locked. To fix something later, press <i class="fa-solid fa-bullhorn"></i> again and unpublish it (<i class="fa-solid fa-lock-open"></i>), make the change, and publish again.

* **PDF**: the same window sets up the PDF that everyone downloads. It starts from the preset of one of the packet's tags, or your school's, and the dropdown under the settings puts another preset in (or keeps these settings as one). Leave **Download?** checked to get the PDF right away.
* **Web version** (<i class="fa-solid fa-globe"></i>, and <i class="fa-solid fa-link"></i> copies its link): the same packet as a page, where each question has a copy button and details, and answers show or hide with a click.
* **Corrections**: your Discord name shows on your published packets so readers can tell you about mistakes.

### Official packets

Click a packet's name to open its name window, and turn on <i class="fa-solid fa-award"></i> **Official** before publishing. Its name becomes your school, an optional detail in parentheses, and the roundshare date. It can only be published to every school's captains, with no blank questions or errors.

When another school publishes one, click its mark on the Official tab to release it to your whole school, or to some of it. On your own packets, the number next to <i class="fa-solid fa-circle-check"></i> is how many schools have released it; click it to see which. Any other published packet can be released with <i class="fa-solid fa-share-from-square"></i>.

### Voice mode

<i class="fa-solid fa-microphone"></i> (on a phone, the big round button at the bottom) lets you write a question by talking. The question fills the screen and fills in as you speak: say the type, category and format ("toss-up, physics, multiple choice"), then the question, the choices ("W, ..., X, ...") or items ("one, ..., two, ..."), and the answer, in any order. Correct yourself as you go ("no, make it seventeen", "switch two and three"), and type or tap anything at any time; the outline shows which part it's listening to. Say **Finish** when you're done: it saves, outlines anything still missing, may suggest small fixes (say **Accept** or tap it), and stops listening after three seconds unless you say **New question**. **Feed to AI** runs the usual AI check. The pills at the bottom move between questions. The voice AI only writes down what you say; it doesn't judge the science.

### Packet review

<i class="fa-solid fa-list-check"></i> has a much stronger AI go through the whole packet, for weeks when there isn't time to check every question yourself. It never writes new questions or new content, and it never touches pictures, but it can do nearly everything else. You decide what it may do. Each row is one kind of change, from fixing typos and formatting to rewording a giveaway, correcting answers, reordering answer choices, or setting aside questions that can't be saved:

* <i class="fa-solid fa-ban"></i> it leaves that alone,
* <i class="fa-solid fa-lightbulb"></i> it suggests the change and someone accepts or rejects it,
* <i class="fa-solid fa-bolt"></i> it makes the change itself, without asking. **Download original** keeps the questions as they were.

You can also give it your own instructions, like "make the physics bonuses harder" or "split this into two packets of ten rounds". Questions it can't fix are listed at the top of the packet, with what's wrong written under each one: move it to the end (<i class="fa-solid fa-arrow-down"></i>), delete it (<i class="fa-solid fa-trash"></i>), clear it (<i class="fa-solid fa-arrows-rotate"></i>), or ignore the feedback (<i class="fa-solid fa-xmark"></i>).

While it runs, the panel shows how far through the packet it has got; if it fails, <i class="fa-solid fa-circle-info"></i> shows what happened (which AIs were busy, and an error code to send the admin). Suggestions appear on each question with the current and new text side by side. Anyone who can edit the packet can accept (<i class="fa-solid fa-check"></i>) or reject (<i class="fa-solid fa-xmark"></i>) them; to take only part of one (say, the answer but not the rewording), click the rows you don't want first. A suggestion you've already made by hand disappears when you save, and <i class="fa-solid fa-copy"></i> copies one as text. `Ctrl+Z` takes back an accept or a reject. What the AI changed by itself shows as a purple <i class="fa-solid fa-bolt"></i> pill under the question while you go through the suggestions: click it to see the change and undo it. <i class="fa-solid fa-forward"></i> goes through all of them one after another: it jumps to the next question with a suggestion each time you accept or reject one. Try it on the sample review below. Each captain gets twenty reviews a day while the site is being tested (AI imports count too).

<div data-demo="editor" data-q="4" data-review="1"></div>

### Other tools

* <i class="fa-solid fa-hashtag"></i> adds tags, which everyone can filter by.
* <i class="fa-solid fa-arrow-down-wide-short"></i> sorts a packet into a category order, a toss-up and a bonus of each category in turn, and shows the result before anything changes (and saves it as soon as you confirm), with how many questions of each category there will be (and how many are empty). <i class="fa-solid fa-puzzle-piece"></i> gives a toss-up or bonus without its partner an empty one, <i class="fa-solid fa-square-plus"></i> adds empty pairs where a category has run out so the order holds (with **Random**, the pairs, empty ones included, come in random order), and it can leave empty questions out, add empty pairs up to a number of pairs (outlined red if that's fewer than the packet has), and shuffle the questions within each category, keeping toss-ups with their bonuses if you like (<i class="fa-solid fa-dice"></i> draws again). The counts show, for each category, how many empty questions the sort makes or removes.
* <i class="fa-solid fa-chart-simple"></i> shows the packet in numbers: how many questions of each category and subcategory (and how many are empty), the top three writers, and when it was made.
* <i class="fa-solid fa-paste"></i> (captains) takes a packet review done in any AI chat: copy the prompt with <i class="fa-solid fa-robot"></i>, paste the chat's reply back, and its changes show up as suggestions, as if the site's own review had made them.
* <i class="fa-solid fa-clone"></i> opens the new-packet window set to this packet: the same layout (slots and categories, but empty), difficulty and tags, so you can change just the difficulty, or make several copies at once.
* A red <i class="fa-solid fa-star"></i> next to a question's number marks a problem with the packet's order: a toss-up with no bonus after it, a bonus with no toss-up before it, or a pair whose categories differ. Click it to fix it in one step (add the missing question, or make the pair's categories match), or to ignore it, once or for the whole packet.
* <i class="fa-solid fa-hand"></i> rates every toss-up's neg-bait at once, without a full AI check.
* <i class="fa-solid fa-xmark"></i> on a question's AI check, or on a packet review, closes it for everyone (anyone can run it again), handy once it's out of date.
* Deleted questions wait in your school's **Deleted** packet (captains only), newest first with how long ago they were deleted (hover for the exact time); empty questions aren't kept. Move one back into a packet to restore it, or delete it there for good.
* <i class="fa-solid fa-trash"></i> deletes a packet after offering a download first. Unpublish it before deleting.
* Select cards on the shelf to download, publish, unpublish, tag or delete several packets at once.

### Your team

**People** lists your school. Students join with the school's **join code** at the top (click it to copy it; <i class="fa-solid fa-arrows-rotate"></i> replaces it if it gets passed around too far), so you never see their codes. The icons on each student's row rename them, give them a new code, make them a captain, remove them from your school, or delete them; tick several students to do it to all of them at once. Deleted students can be brought back from the bottom of the page with a new code, or erased for good with <i class="fa-solid fa-eraser"></i>. Captains also set everyone's **initials** (one to three letters, accents allowed), which PDFs can print instead of usernames; anyone without initials shows as NA. **Groups** work like tags: type a name in a person's group box to add them (a new name makes a new group), and use groups when sharing or publishing. Changes save as you make them; one "Saved" appears once you stop for a few seconds.

Each summer, <i class="fa-solid fa-sun"></i> starts the **new school year** for your school (the People tab pulses from July 1 until a captain does): grades go up by one (and then you choose whether graduates stay or leave the school), a graduating captain can pass the captaincy to a student, unpublished packets' questions can go to the Dump, empty packets can be deleted, and the join code can be replaced. Tick what you want.

<div data-demo="people"></div>

<!-- /captains -->

## Discord

The site has a Discord server ([join here](https://discord.gg/aeyFYfXya2), or click the <i class="fa-brands fa-discord"></i> next to <i class="fa-solid fa-circle-question"></i> at the top). New members only see **#verify** at first: press **Verify** and enter your login token (the code you sign in with here). The bot sets your nickname to your username and gives you your school's, grade's and (for captains) captain roles, and keeps them in step when anything changes here. Your Discord name then shows in your school's People tab.

* **#roundshare**: for each roundshare, the list of schools and the official packets each has published (✅ links to them, ❌ for nothing yet), updated as schools publish; two days before it's due, the bot replies to it pinging the captains of every school still missing.
* **Packet discussions**: <i class="fa-brands fa-discord"></i> on a published packet (its card, web version, editor, the Official tab, or "(discuss on Discord)" in its PDF) opens a channel about it, made the first time anyone asks. So does `/discuss` on Discord. The captains of the school that wrote it are in it from the start; anyone else who can see the packet joins by clicking, so nobody gets discussions they didn't ask for. A channel with no messages for a month is deleted a month after a warning, and all of them a month after the season ends.
* **School channels**: every school has a private channel under **SCHOOLS**, which only its own people (and the admin) see.
* **Subject roles**: the buttons in **#info** add or remove biology, chemistry, energy, ess, math and physics, each with its own channel.
* **Commands**: `/stats` (the question-writing leaderboard for any dates, by people or schools, one category or school), `/scrim create` (a private voice channel for a scrim: pick schools and people in the popup, when it opens and how long it lasts, and whether anyone can join from its post in **#scrims**; `/scrim add` and `/scrim cancel` for one you're in), `/discuss` (open a packet's discussion channel), `/invite` (add someone to a packet's discussion channel) and `/token reset` (a new login token).

## Questions?

Ask your captain. Captains can reach each other on Discord; their names are on every published packet.

For technical problems (something on the site doesn't work, an error, a bug), message the site's admin, <b data-admin-discord></b>, on Discord. Errors show a short error code: include it, since it points straight to what happened.

Join the site's Discord server: [discord.gg/aeyFYfXya2](https://discord.gg/aeyFYfXya2)
