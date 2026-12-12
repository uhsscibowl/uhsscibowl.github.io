# Welcome to Roundshare

Roundshare is where schools in the roundshare write Science Bowl packets for each other. Students write questions, captains organize them into packets, and finished packets are published as PDFs for other schools to practice with.

This tutorial opens once, the first time you sign in. You can always open it again with the **?** button at the top right.

Throughout, we'll follow two people: **Timothy**, a captain at **University**, and **Yan-Ru**, a captain at **Wayzata**.

## Signing in

![The sign-in screen](img/tutorial/signin.jpg)

Your captain gives you a **10-character code**. Type it, or paste it, into the ten boxes. The site signs you in as soon as the last box is filled. The code is your only password, so keep it private. If you lose it, your captain can make you a new one, and the old one stops working at once.

Your browser remembers you until you press the sign-out button (top right).

## The packet shelf

![Timothy's packet shelf](img/tutorial/shelf.jpg)

**Packets** is the first tab. The three tabs on the shelf are:

* **your school** (here, *University*): packets your school owns that you can edit;
* **Shared**: packets other schools have shared with you;
* **Published**: finished packets you can read and download, grouped by season (2026–27, and so on).

Each card shows the packet's name, its school, its difficulty and tags, and how many questions have text out of how many slots there are (for example `12/12` or `0/48`). A lock means the packet is published. Click a card to open it.

The small boxes in the corner of each card select packets for a bulk action, such as exporting several packets at once. Click **#practice**-style tags at the top to show only packets with that tag.

## Writing questions

![The packet editor](img/tutorial/editor.jpg)

The editor has the **question list** on the left and the **question card** on the right.

### The question list

Each row is one question, in reading order: `TU` (toss-up, purple) and `B` (bonus, blue, indented under its toss-up), its number, and the first words of its text. On the right of each row:

* a **red dash**: the question isn't finished yet (no text, or no complete answer);
* a **hollow circle**: finished but not checked by the AI yet, or changed since its check;
* **✓ / ! / !!** (green, amber, red): the AI check found nothing, minor issues, or major issues;
* an **amber dot**: you have unsaved changes to it.

Drag rows to reorder them. Thin amber lines between rows warn about pairing problems, such as two toss-ups in a row or a toss-up and bonus on different subjects; hover to see the details. The buttons underneath add a toss-up (`+TU`), a bonus (`+B`) or a pair (`+TU|B`) after the selected question, move the selected questions to another packet (⇄), or delete them (🗑).

Shift-click to select a range of rows, and Ctrl-click to select several.

### The question card

At the top of the card, choose **TU or B**, the **subject** (type in the ✎ box for anything else), and a **subcategory**. Then choose the **kind** of question:

* **SA**: short answer;
* **MC**: multiple choice (W, X, Y, Z);
* **Identify**: "Identify all of the following three…";
* **Order**: "Order the following four…";
* **Visual**: a visual bonus with an image and parts A, B, C…

![A multiple choice question](img/tutorial/mc.jpg)

For **multiple choice**, type the four choices and click the circle next to the correct one. The pill below shows the answer exactly as it will be printed (`W) IO`). Click it if the automatic capitals are wrong, for example for `rRNA`.

![An Order question](img/tutorial/order.jpg)

For **Identify** and **Order**, type one item per box and press **Enter** to start a new item below. For Identify, tick the correct items: ticking none gives `NONE` and ticking all gives `ALL`. For Order, drag the numbered chips into the correct order, or type the digits (`231`). Drag the handles (⋮⋮) to reorder the items themselves; the answer follows them.

Under the question, the small icons open the **notes** for the moderator (📝), extra **accepted answers** (green), and answers **not to accept** (red). They fill in when something is there. Type an answer and press **Enter** (or just click away) to add it.

### Math and chemistry

![Typing a fraction](img/tutorial/math.jpg)

Question text is plain text with LaTeX math inside dollar signs, like `$x^2 + 1$`. Typing `$` gives you a pair with the cursor inside. The three buttons under the text box are:

* **√x**, math: type LaTeX (for example `\frac{1}{9}`) and see it rendered; press Enter to insert it. The ⓘ links to the list of everything KaTeX supports.
* **flask**, chemistry: type a formula naturally, like `H2SO4`, `Cu^2+` or `Fe2O3 + 3Zn -> 2Fe + 3ZnO`, and press Enter. The ⓘ links to the mhchem manual.
* **speaker**, pronunciation: adds `(read: …)` after the selected text, for the moderator to read instead of the symbols.

Write units in words ("4 meters per second"), not as symbols. Small amber pills under the card point out house-style slips as you type, such as a chemical formula outside `\ce`, a unit written as a symbol, or an answer that isn't in capitals. Click one to jump to the spot; pills with ⚡ fix themselves when clicked. You can turn these pills off in Settings.

The 👁 button shows the whole question as the moderator will see it.

### Saving

Nothing is saved until you press **Save** (or Ctrl+S). Unsaved questions have an amber dot, and the site asks before you leave with unsaved work.

If someone else saved the same question after you opened it, your card says so: **Overwrite** saves yours anyway, and **Reload** takes theirs. Merging two versions is up to you.

## The AI check

![The result of an AI check](img/tutorial/check.jpg)

Press the purple ✨ button (or Ctrl+Enter) on a **saved** question to have an AI check it. It reports problems that would make the question wrong or challengeable, then house-style and LaTeX problems, and it never rewrites your question. Answers stream in as the AI writes them, and you can keep editing other questions meanwhile.

The pills show the verdict (**Verified**, **Minor Issues** or **Major Issues**), suggested subject or subcategory changes (click to apply), and extra answers you may want to accept (click to add). In the card's corner, the number is the probability that the wording tricks a strong player into buzzing wrongly (toss-ups only), and the round label is the estimated difficulty.

You can run one check per minute, and there's a daily allowance. The ring on the button shows how much is left, and it turns into a clock when the allowance runs out; it resets at midnight Pacific time. If you change a question after checking it, its old result greys out until you check it again.

## Moving questions

![The move drawer](img/tutorial/drawer.jpg)

**Move questions** (under the list) opens a drawer with every packet you can edit. Drag a saved question from the list onto a packet to move it there. You can also select questions and use ⇄ under the list.

## Importing questions

![Pasting questions](img/tutorial/paste.jpg)

The import button (📥 in the packet's top bar) takes questions you already have:

* paste text in **any format**, for example from a Google Doc, an email or a PDF;
* or drop a file: **CSV**, **TeX**, a **ZIP** exported from this site, a Word document (**.docx**), or plain text.

![Checking imported questions](img/tutorial/staging.jpg)

Nothing is added yet: every question appears in a review list, editable with the normal card, so you can fix anything first. Red and amber pills point out duplicates and questions the site couldn't read cleanly. The purple ✨ button sends those to the AI to sort out. Choose the target packet at the top right and press **Import**.

## Exporting

![The export dialog](img/tutorial/export.jpg)

The download button (⬇) exports a packet as a **PDF**, as **TeX** (a ZIP that compiles anywhere), or as a **CSV** spreadsheet. Select several cards on the shelf to export them together. Before downloading, the dialog lists problems such as questions out of order or unchecked questions. They never stop you from downloading.

The ⚙ button changes the PDF's look just for this download. Your usual choices are in **Settings**.

## Search

![Searching](img/tutorial/search.jpg)

**Search** looks through every question you can see: your packets and published ones. Type words, and narrow the results with keys:

| Key | Example |
|---|---|
| `author:` | `author:timothy` |
| `contributor:` | `contributor:yanru` |
| `sub:` (subject) | `sub:chem` |
| `cat:` (subcategory) | `cat:"organic chemistry"` |
| `type:` | `type:tu` or `type:b` |
| `kind:` | `kind:mc`, `kind:identify`, … |
| `packet:`, `school:`, `tag:` | `school:wayzata` |
| `season:`, `level:` | `season:2026-27` |
| `check:` | `check:verified`, `check:major`, `check:none` |
| `published:` | `published:yes` |

Put a `-` in front of a key to exclude it (`-kind:mc`), and use quotes for phrases. After typing a key, suggestions appear underneath; click one to fill it in. The ⓘ shows this list.

## Leaderboard

![The leaderboard](img/tutorial/board.jpg)

The leaderboard counts the questions each person wrote, by subject, this week, this month or this season. Switch between everyone and your own school.

## Settings

![Settings](img/tutorial/settings.jpg)

**Settings** holds your usual PDF choices: a logo, a line of text printed under the title, the font (each button shows the font itself), the size, the paper color, and whether to show the captains' Discord names, colors, question IDs and the date. **Lint** turns the house-style pills in the editor on or off.

<!-- captains -->

## For captains

Captains see a few more controls. Everything here applies to packets your school owns.

### Creating packets

![Creating a packet](img/tutorial/create.jpg)

The **+** card on your school's shelf creates a packet. Give it a name, optionally a difficulty (and whether to show it on the PDF), and the number of toss-up/bonus **pairs** to prepare. The site then creates that many empty question slots with their subjects already set. **Sequence** cycles through the subjects in the order you arrange them (drag the chips). **Random** picks each pair's subject at random from the ones you select.

The import card next to it imports a CSV or TeX file with several rounds, making one packet per round.

### Sharing a packet

![Sharing a packet](img/tutorial/share.jpg)

**Share** (👥) decides who can **edit** a packet. A new packet starts with your whole school. Remove your school and add individual people to keep a packet private, for example a practice packet your own students shouldn't see yet. You can also add another school or person, so Timothy could invite Yan-Ru to help write a University packet. At least one captain of your school must stay on the list.

### Publishing

![Publishing a packet](img/tutorial/publish.jpg)

**Publish** (📣) makes a finished packet readable by **everyone**, or by the **chosen** schools and people. Publishing locks the packet so nobody can edit it, and the site prepares its PDF right away. To fix something later, **unpublish** it (🔓), edit, and publish again. Your Discord name appears next to published packets, so readers know whom to message about mistakes.

### Packet review

The ☑ button in the top bar asks a stronger AI to read the whole packet at once. It finds duplicates (also against other packets), questions that give away each other's answers, difficulty outliers and serious errors. Results appear in a panel above the editor and as purple pills on the questions involved. Each captain gets one review a day.

### More packet tools

* **#** adds tags, which everyone can filter by.
* The copy button duplicates a packet **as a template**: the same number and kinds of empty questions with the same subjects, ready for next week.
* The difficulty pills and the eye toggle set the packet's difficulty and whether the PDF shows it.
* 🗑 deletes a packet, after offering to export it first. Published packets must be unpublished first.

### Bulk actions

![Bulk actions on the shelf](img/tutorial/bulk.jpg)

Select cards on the shelf to export, publish, unpublish, tag or delete several packets at once.

### Your team

![The People page](img/tutorial/people.jpg)

**People** lists your school. To add students, type their usernames (3–10 lowercase letters, one per line), choose a grade, and press **+**. Each new student's **code is shown once**, so copy it or download the CSV and hand the codes out. From a student's ⋯ menu you can rename them, make them a new code, make them a captain, remove them from your school, or delete them. Deleted students can be brought back from the list at the bottom, with a new code.

Grades move up by one every July 1. The **unc** button removes everyone who has graduated in one go.

<!-- /captains -->

## Questions or problems?

Ask your captain. Captains can reach each other on Discord; their names are on every published packet.
