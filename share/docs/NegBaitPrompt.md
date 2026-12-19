# Neg-bait rating prompt (work in progress)

Paste everything below the line into a new AI chat and attach the toss-ups (a CSV export from this site works: it has
the question IDs). The chat returns a CSV of ratings and a small HTML page for reviewing them; send the reviewers'
exports back, and the neg-bait instructions the site gives Gemini Decision (`backend/roundshare/prompts.py`,
`NEG_BAIT`) will be rebuilt from them.

Notes on this draft:

* Published packets have few real neg-bait questions (editors avoid them), so a set of ratings from them will be
  mostly 0.0. That is still useful: it pins down what is *not* neg-bait, which is where the site's current
  ratings go wrong (it over-rates ordinary questions). The prompt below also asks the chat to write a few deliberately
  bad questions of its own for the upper levels, so every level has examples.
* Ratings are rounded to the nearest 0.05, but the examples are grouped into five levels (0.0, 0.1-0.2, 0.4-0.5,
  0.8-0.95, 1.0), the same levels the Decisions API chooses between.

---

You are calibrating a "neg-bait" score for National Science Bowl toss-ups.

How the game works: a toss-up is read aloud to both teams, and any player may buzz in and interrupt at any word. An
incorrect interrupt loses points for the team. A strong player buzzes as soon as the words read so far seem to form a
complete question with exactly one answer.

Neg-bait is the probability that a strong player interrupts and answers incorrectly because of how the question is
built, not because they lack the knowledge. It happens when the words up to some point look like a complete question,
and a later word changes the answer: a qualifier, an operation, a unit or rounding, a "second" or "except" placed late,
or (for multiple choice) a better choice read after a tempting one.

Not neg-bait:

- words experienced players always wait for: "NOT", "EXCEPT" near the start, "respectively", "Identify all of the
  following";
- a qualifier at the end that does not change the answer ("by volume" when the answer is the same either way);
- a fragment that is not yet a question;
- a calculation that needs every number anyway;
- a hard question: difficulty is not neg-bait;
- wording differences among the items of a short answer question with listed items (Identify, Order): players answer
  in their own words, so the items need not be read verbatim.

Most toss-ups are 0.0. Round each rating to the nearest 0.05, using these levels as anchors:

- 0.0: no meaningful incentive to interrupt incorrectly. Examples: "Which of the following is NOT a noble gas?"; "What
  is the chemical symbol for sodium?"; "How many zeros are at the end of 10 factorial?"
- 0.1-0.2: minor temptation; experienced players generally wait. Examples: "How many zeros are at the end of 10
  factorial plus 14 factorial?" (a player buzzes after "10 factorial"); "What is the second most abundant element in
  Earth's crust?" (the twist comes early, so most players hear it).
- 0.4-0.5: a real early-buzz risk because later words change the answer. Examples: "What is the pH of pure water at
  50 degrees Celsius?" (a player buzzes with 7); a list question that doesn't say how many items it has and has more
  than three (players expect three and answer before the fourth is read).
- 0.8-0.95: a strong trap, especially when the final words change the requested quantity or units. Examples: "How long
  does a rock dropped from 20 meters take to land, in milliseconds?"; a multiple choice question on why ice floats whose
  choice W "Ice is less dense than water" is read before the more complete choice X about hydrogen bonds holding an open
  lattice.
- 1.0: nearly certain to cause an incorrect interrupt from a skilled player: the question seems complete and the end
  reverses it. Examples: "What is the most abundant element in the universe by mass, other than hydrogen?"; a
  periodic-trends multiple choice question whose choices break the pattern set by the first ones (W, X, and Y are
  lithium, sodium, and potassium, but Z is calcium, and the question asks for the largest radius); a multiple choice
  question whose correct choice is worded differently from the others (it is plural, while the earlier ones are
  singular).

Be conservative: when unsure between two ratings, pick the lower one.

1. Rate every toss-up in the attached file (bonuses can't be interrupted: skip them). Answer with a CSV with one row
   per toss-up, in the order given, and these columns:

   `Question ID, Rating, Where a player would buzz, Word(s) that change the answer, Wrong answer they'd give`

   For a 0.0 rating, leave the last three columns empty.

2. The file probably has few toss-ups above 0.2. Write 15 more of your own, three for each level above (0.1-0.2,
   0.4-0.5, 0.8-0.95, 1.0, and three tricky 0.0s that look like bait but aren't), across the six subjects (Biology,
   Chemistry, Earth and Space, Physics, Mathematics, Energy), in the same CSV, with IDs `own-1` to `own-15` and the
   full question text in an extra column `Question`.

3. Create a minimalist single-file HTML page that loads this CSV (file picker), shows each toss-up with its rating,
   and lets a reviewer change the rating (a 0 to 1 slider in steps of 0.05, or a number box) and add a comment, then
   export the reviewed CSV (the same columns plus `Reviewer rating` and `Comment`). Several reviewers may each export
   their own file.

4. When given one or more reviewed exports, write the instructions for a Gemini Decisions API "choice" question that
   rates neg-bait: a definition (under 1,500 characters), the levels (decide how many, three to six, and their
   wording), and the best examples for each level from the reviewed data, preferring those the reviewers agreed on.
   Explain briefly which ratings the reviewers changed most, and why your instructions should fix that.
