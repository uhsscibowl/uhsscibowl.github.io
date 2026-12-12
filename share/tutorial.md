# Welcome to Roundshare

Schools in the roundshare take turns writing Science Bowl packets for each other. This site is where that happens: you write questions, your captains put them into packets, and finished packets go out as PDFs.

The examples on this page are the real screens, filled with a sample packet by **ctimothy** (a captain at University) and **yrc** (a student at Wayzata). Click around as much as you like. Anything that would change something (saving, publishing, deleting) just shakes red instead.

This page opens by itself the first time you sign in. To see it again, press <i class="fa-solid fa-circle-question"></i> at the top right.

## Signing in

Your captain gives you a code of ten letters and digits. Type or paste it into the boxes; you're signed in as soon as the last box fills. Keep the code to yourself. If you lose it, your captain can give you a new one, and the old one stops working right away.

<div data-demo="signin"></div>

## Packets

The first tab shows packets in three groups: your school's, packets other schools have shared with you, and published packets (sorted by season). Each card shows the school, the difficulty, any tags, and how many questions have text compared with the number of slots, so `12/14` means two slots are still empty. <i class="fa-solid fa-lock"></i> means published.

The checkbox on a card selects it, so you can do something to several packets at once, like downloading them together.

<div data-demo="shelf"></div>

## Writing questions

This is the editor. The list on the left is the packet in reading order: a purple `TU` for each toss-up, with its bonus `B` indented underneath. Click a question to open it on the right.

<div data-demo="editor" data-q="1"></div>

At the right end of each row:

* <span class="badge major">–</span> means the question isn't finished: it has no text, or its answer isn't complete.
* <span class="badge"></span> means it hasn't been checked by the AI yet, or it changed after its last check.
* <span class="badge verified">✓</span>, <span class="badge minor">!</span> and <span class="badge major">!!</span> are the AI's verdicts: nothing found, minor issues, major issues.
* <span class="dot"></span> means you've changed it but haven't saved.

Drag rows to reorder them. A thin amber line between two rows warns about the order, for example two toss-ups in a row, or a toss-up and bonus on different subjects; hover over it to see which. Under the list, `+TU`, `+B` and `+TU/B` add questions after the one you're on, <i class="fa-solid fa-right-left"></i> moves the selected questions to another packet, and <i class="fa-solid fa-trash"></i> deletes them. Shift-click selects a range of rows, and Ctrl-click picks out several.

### The question

Along the top of a question, pick toss-up or bonus, the subject (type into the <i class="fa-solid fa-pen"></i> box for anything that isn't one of the six), and a subcategory. Below that, pick the kind of question:

* **SA**, short answer
* **MC**, multiple choice
* **Identify**, as in "Identify all of the following three…"
* **Order**, as in "Order the following four…"
* **Visual**, a visual bonus with a picture and parts A, B, C… (bonuses only)

For multiple choice, fill in W, X, Y and Z and click the circle next to the right one. The pill underneath shows the answer the way it will be printed. If the automatic capitals come out wrong (say, `RRNA` instead of `rRNA`), click the pill and type it yourself.

<div data-demo="editor" data-q="3"></div>

For Identify and Order, put one item in each box. Enter starts a new item below. For Identify, tick the right items; tick none for `NONE`. For Order, drag the numbered chips underneath into the right order, or type the digits (`231`). The grip on the left of each item (<i class="fa-solid fa-grip-vertical"></i>) moves the item itself, and the answer follows it.

<div data-demo="editor" data-q="2"></div>

The small icons under a question hold the extras: <i class="fa-regular fa-note-sticky"></i> a note for the moderator, <i class="fa-regular fa-circle-check"></i> other answers to accept, and <i class="fa-regular fa-circle-xmark"></i> answers not to accept. An icon is filled in when something's there. Type an answer and press Enter, or just click away, to add it.

### Math and chemistry

Math goes between dollar signs as LaTeX, like `$x^2 + 1$`. Typing `$` gives you both signs with the cursor in between. The buttons under the text box help:

* <i class="fa-solid fa-square-root-variable"></i> opens a box where you type LaTeX, such as `\frac{1}{9}`, and see it drawn as you go. Enter puts it in. <i class="fa-solid fa-circle-info"></i> links to everything KaTeX can draw.
* <i class="fa-solid fa-flask"></i> does the same for chemistry. Type it the way you'd write it: `H2SO4`, `Cu^2+`, `Fe2O3 + 3Zn -> 2Fe + 3ZnO`. <i class="fa-solid fa-circle-info"></i> links to the mhchem guide.
* <i class="fa-solid fa-volume-high"></i> adds `(read: …)` after the selected text. The moderator reads what's in there instead of the symbols.

Try the first two on the charged-particles question below.

<div data-demo="editor" data-q="5"></div>

Little amber pills appear under a question when something doesn't follow the usual conventions: a formula that should be in `\ce`, a unit written as a symbol (write "4 meters per second"), an answer that isn't in capitals, and so on. Click one to jump to it. Pills marked <i class="fa-solid fa-bolt"></i> fix themselves when clicked. You can turn the pills off in Settings.

<i class="fa-solid fa-eye"></i> shows the question the way the moderator will see it.

### Saving

Nothing is saved until you press **Save** or Ctrl+S. If someone else saved the same question after you opened it, the question tells you. **Overwrite** keeps your version and **Reload** takes theirs. Either way, check that nothing important got lost.

## The AI check

On a saved question, <i class="fa-solid fa-wand-magic-sparkles"></i> (or Ctrl+Enter) asks an AI to look it over. It looks for anything that would make the question wrong or open to a challenge, then for formatting problems. It never rewrites your question. Its answer appears as it's written, and you can keep working on other questions in the meantime.

The chitin question below has already been checked. Here's what each piece means:

* **Minor Issues** is the verdict. The paragraph under it says what the AI found.
* **Cell Biology** is a suggested subcategory. A subject change (like `Bio → Phys`) or a toss-up/bonus change shows up the same way. Click one to apply it.
* **+ POLY-N-ACETYLGLUCOSAMINE** is another correct answer the AI thinks you should accept. Clicking it adds it to the accepted answers. For a calculation, this might be a rounded value such as `+ 2.02`.
* **0.15**, at the top right, is the **neg bait**: how likely a strong player is to buzz in early and get it wrong because of how the question is worded, from 0 to 1. Around 0.4 or more means something late in the question changes what's being asked. For example, "How many zeros are at the end of 10 factorial plus 14 factorial?" tempts people to buzz after "10 factorial". It only applies to toss-ups and doesn't affect the verdict.
* **RR** is the AI's guess at the round this question suits: RR (round robin, most teams know it), Early, Mid or Late DE (double elimination, harder as it goes).

<div data-demo="editor" data-q="1"></div>

You can check one question a minute, with a daily allowance. The ring on the button shows how much of today's allowance is left; it becomes <i class="fa-solid fa-clock"></i> when it runs out, and resets at midnight Pacific time. If you edit a question after checking it, the old result greys out until you check again.

## Moving questions

**Move questions** under the list opens every other packet you can edit. Drag a saved question onto one to move it there.

## Importing questions

<i class="fa-solid fa-file-import"></i> in a packet's top bar brings in questions you already have. Paste them in any format (from a Google Doc, an email or a PDF), or drop in a CSV, a ZIP exported from this site, a Word document, or a text file. Nothing gets added right away. Every question shows up for review first, editable like any other, with red and amber pills on the ones that look like duplicates or didn't come through cleanly. <i class="fa-solid fa-wand-magic-sparkles"></i> hands the messy ones to the AI. Pick the packet at the top right and press **Import**.

## Downloading

<i class="fa-solid fa-download"></i> downloads a packet as a **PDF** for reading, as a **ZIP** you can upload straight to Overleaf (or compile with `pdflatex`), or as a **CSV** spreadsheet. Here's what the first page of a PDF looks like:

![The first page of a PDF](img/tutorial/pdf.png)

Before downloading, the window lists anything that looks off. In the sample packet you'd see <i class="fa-solid fa-file"></i> `2`, meaning two empty slots (they're left out of the PDF), and <span class="badge"></span> `8`, meaning eight questions that haven't been AI-checked, or changed since. Neither stops the download; they're there so you can decide. A heading reading "Invalid packet order" lists questions in the wrong order, like two toss-ups in a row.

<i class="fa-solid fa-gear"></i> changes the PDF's look for one download, and <i class="fa-solid fa-thumbtack"></i> makes those choices your usual ones.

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

The <i class="fa-solid fa-plus"></i> card on your school's shelf makes a packet. Give it a name, maybe a difficulty (<i class="fa-solid fa-eye"></i> decides whether the PDF shows it), and how many toss-up/bonus pairs to set up. You get that many empty slots with their subjects already filled in. <i class="fa-solid fa-arrow-right-long"></i> goes through the subjects in the order you drag them into; <i class="fa-solid fa-shuffle"></i> picks a subject at random for each pair. The <i class="fa-solid fa-file-import"></i> card next to it imports a file with several rounds as one packet per round.

### Sharing

<i class="fa-solid fa-user-group"></i> chooses who can **edit** a packet. A new packet starts with your whole school. Take your school off and add people one at a time to keep a packet private, like a practice your own team shouldn't see yet. You can add other schools and people too: ctimothy could invite yrc to help with a University packet. The list always needs at least one of your captains. Open it in the sample packet below to see the real list of schools and people.

<div data-demo="editor" data-q="4"></div>

### Publishing

<i class="fa-solid fa-bullhorn"></i> publishes a finished packet to **everyone**, or to the schools and people you pick. A published packet is locked; the PDF is made straight away, and the download window opens. To fix something later, unpublish it (<i class="fa-solid fa-lock-open"></i>), make the change, and publish again. Your Discord name shows next to your published packets so readers can tell you about mistakes.

### Packet review

<i class="fa-solid fa-list-check"></i> has a stronger AI read the whole packet at once. It looks for duplicates (including against other packets), questions that give away each other's answers, questions much harder or easier than the rest, and serious mistakes. The results show up above the editor and as purple pills on the questions involved. Each captain gets one review a day.

### Other tools

* <i class="fa-solid fa-hashtag"></i> adds tags, which everyone can filter by.
* <i class="fa-solid fa-clone"></i> copies a packet's layout (the same slots and subjects, but empty), handy for a weekly practice.
* <i class="fa-solid fa-trash"></i> deletes a packet after offering a download first. Unpublish it before deleting.
* Select cards on the shelf to download, publish, unpublish, tag or delete several packets at once.

### Your team

**People** lists your school. To add students, type their usernames (3–10 lowercase letters, one per line), pick a grade, and press <i class="fa-solid fa-plus"></i>. Each new code is shown only once, so copy it or download the CSV before closing. Each student's <i class="fa-solid fa-ellipsis"></i> menu renames them, gives them a new code, makes them a captain, removes them from your school, or deletes them. Deleted students can be brought back from the bottom of the page with a new code. Grades go up by one every July 1, and **unc** removes everyone who has graduated.

<div data-demo="people"></div>

<!-- /captains -->

## Questions?

Ask your captain. Captains can reach each other on Discord; their names are on every published packet.
