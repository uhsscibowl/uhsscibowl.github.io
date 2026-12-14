# Welcome Tutorial

Schools take turns writing Science Bowl packets for each other :) This site makes that as easy as possible for students and captains. **Everything in this tutorial is demo only. Exit out to actually write questions. You can always go back to the tutorial by clicking the question mark in the top right.**

## Signing in

Your captain should have given you a ten-character alphanumeric code. Keep the code to yourself. If you lose it, your captain can give you a new one, and the old one stops working.

Your captain may instead give you your school's **join code**, which starts with JOIN. Type it here, pick a username and your grade, and you get your own code. Write that one down: it's the one you sign in with from then on.

<div data-demo="signin"></div>

## Packets

The first tab shows packets in three groups: your school's, packets other schools have shared with you, and published packets (sorted by season). Each card shows the school, the difficulty, any tags, and how many questions have text compared with the number of slots, so `12/14` means two slots are still empty. <i class="fa-solid fa-lock"></i> means published.

<div data-demo="shelf"></div>

## Writing questions

This is the question editor.

<div data-demo="editor" data-q="1"></div>

At the right end of each row:

* <span class="badge major">–</span> means the question isn't finished.
* <span class="badge"></span> means it hasn't been checked by the AI yet.
* <span class="badge verified">✓</span>, <span class="badge minor">!</span> and <span class="badge major">!!</span> are the AI's verdicts: nothing found, minor issues, major issues. If you disagree with the AI, click <span class="badge minor">!</span> or <span class="badge major">!!</span> and confirm: the circle turns plain green, <span class="badge verified"></span>, without the check mark.
* <span class="dot"></span> means you've changed it but haven't saved.

All AI use is optional, and it's for when your captain gets really lazy one week. You can still publish packets and do everything without clicking the AI button.

Drag rows to reorder them. A thin amber line between two rows warns about the order, for example two toss-ups in a row, or a toss-up and bonus on different subjects. `shift`-click selects a range of questions, and `ctrl`-click picks out several individually. Drag any one of the selected questions and the rest come along.

### The question

Along the top of a question are toss-up or bonus, the subject (type into the <i class="fa-solid fa-pen"></i> box for a nonstandard subject), and a subcategory. Below that, pick the kind of question:

* **SA**, short answer
* **MC**, multiple choice
* **Identify**, as in "Identify all of the following three…"
* **Order**, as in "Order the following four…"
* **Visual**, a visual bonus with a picture and parts A, B, C…

For multiple choice, fill in W, X, Y and Z and click the circle next to the right one. Drag a choice by its grip (<i class="fa-solid fa-grip-vertical"></i>) to reorder the choices; the answer moves with it. The pill underneath shows the answer the way it will be printed. If the automatic capitalization goes wrong (say, `RRNA` instead of `rRNA`), click the pill and type it yourself.

<div data-demo="editor" data-q="3"></div>

For Identify and Order, put one item in each box. Enter starts a new item below. For Identify, tick the right items; tick none for `NONE`. For Order, drag the numbered chips underneath into the right order, or type the digits (`231`). The grip on the left of each item (<i class="fa-solid fa-grip-vertical"></i>) moves the item itself, and the answer will update automatically.

<div data-demo="editor" data-q="2"></div>

The small icons under a question hold the extras: <i class="fa-regular fa-note-sticky"></i> a note for the moderator, <i class="fa-regular fa-circle-check"></i> other answers to accept, and <i class="fa-regular fa-circle-xmark"></i> answers not to accept. An icon is filled in when something's there. Type an answer and press Enter, or just click away, to add it.

### Math and chemistry

Math goes between dollar signs as LaTeX, like `$x^2 + 1$`. Typing `$` gives you both signs with the cursor in between. The buttons under the text box help:

* <i class="fa-solid fa-square-root-variable"></i> opens a box where you type LaTeX, such as `\frac{1}{9}`, and see it drawn as you go. Enter puts it in.
* <i class="fa-solid fa-flask"></i> does the same for chemistry. Type it the way you'd write it: `H2SO4`, `Cu^2+`, `Fe2O3 + 3Zn -> 2Fe + 3ZnO`.
* <i class="fa-solid fa-volume-high"></i> adds `(read: …)` after the selected text.

Try the first two on the charged-particles question below.

<div data-demo="editor" data-q="5"></div>

Little amber pills appear under a question when something doesn't follow the usual conventions: a formula that should be in `\ce`, a unit written as a symbol (write "4 meters per second"), an answer that isn't in capitals, and so on. Click one to jump to it. Pills marked <i class="fa-solid fa-bolt"></i> fix themselves when clicked, like **Write as Identify** on a short answer that lists numbered items. If a pill is wrong, its × hides it on that question for everyone (it comes back if the question changes a lot). You can turn these off in Settings.

<i class="fa-solid fa-eye"></i> shows the question the way the moderator will see it.

### Saving

Nothing is saved until you press **Save** or Ctrl+S. An amber dot in a question's circle means it has unsaved changes; <i class="fa-solid fa-rotate-left"></i> next to **Unsaved changes** lets you throw away the changes to one question, or all of them. If someone else saved the same question after you opened it, the question tells you. **Overwrite** keeps your version and **Reload** takes theirs. Either way, check that nothing important got lost.

## The AI check

On a saved question, <i class="fa-solid fa-wand-magic-sparkles"></i> (or `ctrl+enter`) asks an AI to look it over. It looks for anything that would make the question wrong or open to a challenge, then for formatting problems. It never rewrites your question.

The chitin question below has already been checked. Here's what each piece means:

* **Minor Issues** is the verdict. The paragraph under it says what the AI found.
* <i class="fa-solid fa-bolt"></i> **Cell Biology** is a suggested subcategory. A subject change (like `Bio → Phys`) shows up the same way. Click one to apply it. If your answer is missing or wrong, the AI's answer shows up the same way too, and clicking it fills it in.
* **+ POLY-N-ACETYLGLUCOSAMINE** is another correct answer the AI thinks you should accept. Clicking it adds it to the accepted answers. Answers have to be exact unless the question asks for rounding, so the AI won't suggest accepting a rounded number.
* On the right: <i class="fa-solid fa-brain"></i> shows the AI's reasoning (it streams there while the check runs), <i class="fa-solid fa-copy"></i> copies the result, and the gray pill names the model that answered. Click that pill to see the exact instructions the AI was given, and copy them.
* Any of these suggestions can be hidden with its ×, the same way as the amber pills.
* **0.15**, at the top right, is the **neg-bait** (only for toss-ups): how likely a strong player is to buzz in early and get it wrong because of how the question is worded, from 0 to 1. Around 0.4 or more means something late in the question changes what's being asked. For example, "How many zeros are at the end of 10 factorial plus 14 factorial?" tempts people to buzz after "10 factorial".
* **RR** is the AI's guess at the round this question suits: RR or Early, Mid or Late DE.

<div data-demo="editor" data-q="1"></div>

You can check one question a minute, with a daily allowance. The ring on the button shows how much of today's allowance is left; when it runs out, the button can still try Gemma, a free AI that is often too busy to answer (try again a little later if it fails), and the allowance resets at midnight Pacific time. If you edit a question after checking it, the old result greys out until you check again.

## Moving questions

**Move** under the list opens every other packet you can edit. Drag a saved question out of the list and drop it onto one to move it there; the list opens by itself once you drag out.

<i class="fa-solid fa-box-archive"></i> under the list sends the selected questions to your school's **Dump** packet instead of deleting them. The Dump is a heap of questions in no particular order (toss-ups, then bonuses, by subject) that you can move back into a packet any time. It can't be renamed, published or deleted.

## Importing questions

<i class="fa-solid fa-file-import"></i> in a packet's top bar brings in questions you already have. Paste them in any format (from a Google Doc, an email or a PDF), or drop in CSVs, ZIPs exported from this site, Word documents or text files. You can add several files at once; if you have several things to paste, paste them all into the one box. With more than one, the grips put them in the order they should end up in. Closing the window keeps what you put in; **Discard inputs** starts over. For a PDF or another file the site can't open, <i class="fa-solid fa-robot"></i> **Copy prompt** copies instructions for any AI chat; paste its reply into the box.

Then choose where they go: an existing packet (at the end, at the start, or after a question you pick), or, for captains, a new packet, or one new packet per round (the AI finds the rounds). <i class="fa-solid fa-arrow-down-wide-short"></i> sorts them into a subject order as they come in, and <i class="fa-solid fa-eraser"></i> leaves out empty questions.

**Differing format?** is asked for each paste and document. Say **No** when it came from this site's downloads or follows the site's format, and it's read exactly. Say **Yes** and an AI splits it up; if the site can't read it at all, it stays on **Yes**. For captains this is the strong review AI, which copies every question word for word (anything it changed gets a red **Text changed** pill). **AI?** then decides whether that AI also gives feedback: under **AI Options** you pick what it may change, the same choices as a packet review. Each of these counts as one of your daily Gemini 4 Hydrogen calls.

Nothing gets added right away. Every question shows up first, editable like any other, with red and amber pills on the ones that look like duplicates or didn't come through cleanly. <i class="fa-solid fa-wand-magic-sparkles"></i> hands the messy ones to the AI. Press **Import** when they look right.

If you'd rather use your own AI chat, <i class="fa-solid fa-robot"></i> copies the instructions this site gives its AI. Paste them into the chat with your questions, then paste the chat's reply here.

The same <i class="fa-solid fa-robot"></i> sits in a question's <i class="fa-solid fa-ellipsis"></i> menu and in the download window: it copies the AI check's instructions together with that question or the whole packet, which helps when you've used up today's checks. The <i class="fa-solid fa-ellipsis"></i> menu also copies a question as LaTeX: **plain** works in any document, and **fancy** uses this site's own LaTeX commands, as in the ZIP download.

## Downloading

<i class="fa-solid fa-download"></i> downloads a packet as a **PDF** for reading, as a **ZIP** you can upload straight to Overleaf (or compile with `pdflatex`), or as a **CSV** spreadsheet. Here's what the first page of a PDF looks like:

![The first page of a PDF](img/tutorial/pdf.png)

Before downloading, the window lists anything that looks off. In the sample packet you'd see <i class="fa-solid fa-file"></i> `2`, meaning two empty slots (they're left out of the PDF), and <span class="badge"></span> `8`, meaning eight questions that haven't been AI-checked, or changed since. Neither stops the download; they're there so you can decide. A heading reading "Invalid packet order" lists questions in the wrong order, like two toss-ups in a row.

<i class="fa-solid fa-gear"></i> changes the PDF's look for one download: the logo, fonts, colors, and what to print (captains' Discord names, question IDs, the date, the packet's difficulty and tags). Turning off **Answers** makes a copy for players, with only the questions. <i class="fa-solid fa-thumbtack"></i> makes those choices your usual ones, and **Reset to default** goes back to the site's. A published packet's PDF is made once, when it's published, so it downloads right away (unless you change a setting for that download).

## Search

Search covers every question you can see. Type some words, and narrow things down with keys:

| Key | Example |
|---|---|
| `author:` | `author:ctimothy` |
| `contributor:` | `contributor:yrc` |
| `sub:` (subject) | `sub:chem` |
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

How many questions each person wrote, by subject, for this week, month or season.

<div data-demo="board"></div>

## Settings

Your usual PDF choices: a logo, a line of text under the title, the font (each button shows it), the size, the paper, the toss-up and bonus colors, and whether to show the captains' Discord names, color, question IDs and the date. <i class="fa-solid fa-arrow-rotate-left"></i> puts everything back the way it started. **Lint** turns the amber pills in the editor on and off.

<div data-demo="settings"></div>

<!-- captains -->

## For captains

These are the extra tools you get as a captain, for packets your school owns.

### New packets

The <i class="fa-solid fa-plus"></i> card on your school's shelf makes a packet. Give it a name, maybe a difficulty (**Show difficulty** in the PDF settings prints it), and how many toss-up/bonus pairs to set up. You get that many empty slots with their subjects already filled in. <i class="fa-solid fa-arrow-right-long"></i> goes through the subjects in the order you drag them into; <i class="fa-solid fa-shuffle"></i> picks a subject at random for each pair. The <i class="fa-solid fa-file-import"></i> card next to it imports a file with several rounds as one packet per round.

### Sharing

<i class="fa-solid fa-user-group"></i> chooses who can **edit** a packet. A new packet starts with your whole school. Take your school off and add people one at a time to keep a packet private, like a practice your own team shouldn't see yet. You can add other schools and people too: ctimothy could invite yrc to help with a University packet. The list always needs at least one of your captains. Open it in the sample packet below to see the real list of schools and people.

<div data-demo="editor" data-q="4"></div>

### Publishing

<i class="fa-solid fa-bullhorn"></i> publishes a finished packet to **everyone**, or to the schools and people you pick. A published packet is locked; its PDF is made straight away with your PDF settings, and that's the PDF everyone downloads. To fix something later, press <i class="fa-solid fa-bullhorn"></i> again and unpublish it (<i class="fa-solid fa-lock-open"></i>), make the change, and publish again. On the **Published** tab, **Download** on a packet's card gets that PDF without opening the packet. Your Discord name shows next to your published packets so readers can tell you about mistakes.

### Packet review

<i class="fa-solid fa-list-check"></i> has a much stronger AI go through the whole packet, for weeks when there isn't time to check every question yourself. It never writes new questions or new content, and it never touches pictures, but it can do nearly everything else. You decide what it may do. Each row is one kind of change, from fixing typos and formatting to rewording a giveaway, correcting answers, reordering answer choices, or setting aside questions that can't be saved:

* <i class="fa-solid fa-ban"></i> it leaves that alone,
* <i class="fa-solid fa-lightbulb"></i> it suggests the change and someone accepts or rejects it,
* <i class="fa-solid fa-bolt"></i> it makes the change itself, without asking. **Download original** keeps the questions as they were.

You can also give it your own instructions, like "make the physics bonuses harder" or "split this into two packets of ten rounds". Whatever it can't do, it says so.

Suggestions appear on each question with the old and new text side by side. Anyone who can edit the packet can accept (<i class="fa-solid fa-check"></i>) or reject (<i class="fa-solid fa-xmark"></i>) them, and <i class="fa-solid fa-forward"></i> goes through all of them one after another: it jumps to the next question with a suggestion each time you accept or reject one. Try it on the sample review below. Each captain gets ten reviews a day (AI imports count too).

<div data-demo="editor" data-q="4" data-review="1"></div>

### Other tools

* <i class="fa-solid fa-hashtag"></i> adds tags, which everyone can filter by.
* <i class="fa-solid fa-arrow-down-wide-short"></i> sorts a packet into a subject order, a toss-up and a bonus of each subject in turn. It can fill gaps with empty questions, or leave them out.
* <i class="fa-solid fa-clone"></i> copies a packet's layout (the same slots and subjects, but empty), handy for a weekly practice.
* <i class="fa-solid fa-trash"></i> deletes a packet after offering a download first. Unpublish it before deleting.
* Select cards on the shelf to download, publish, unpublish, tag or delete several packets at once.

### Your team

**People** lists your school. To add students, type their usernames (3–10 lowercase letters, one per line), pick a grade, and press <i class="fa-solid fa-plus"></i>. Each new code is shown only once, so copy it or download the CSV before closing. The icons on each student's row rename them, give them a new code, make them a captain, remove them from your school, or delete them; tick several students to do it to all of them at once. Deleted students can be brought back from the bottom of the page with a new code, or erased for good with <i class="fa-solid fa-eraser"></i>. The **join code** at the top lets students make their own accounts: share it with your team, and <i class="fa-solid fa-arrows-rotate"></i> replaces it if it gets passed around too far. Grades go up by one every July 1, and **unc** removes everyone who has graduated.

<div data-demo="people"></div>

<!-- /captains -->

## Questions?

Ask your captain. Captains can reach each other on Discord; their names are on every published packet.
