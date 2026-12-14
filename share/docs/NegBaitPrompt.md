# Neg-bait rating prompt

Paste everything below the line into a new AI chat, then paste the toss-ups after it (any format: copied from a
PDF, a CSV, or the site's Copy Markdown). Check every row it rates above 0.0 by hand; send the corrected table back
in chat and the examples in the site's own neg-bait instructions (`backend/roundshare/prompts.py`, `NEG_BAIT`) will
be rebuilt from it.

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
- words experienced players always wait for: "NOT", "EXCEPT" near the start, "respectively", "Identify all of the following";
- a qualifier at the end that does not change the answer ("by volume" when the answer is the same either way);
- a fragment that is not yet a question;
- a calculation that needs every number anyway;
- a hard question. Difficulty is not neg-bait.

Most toss-ups are 0.0. Use exactly one of these ratings:

- 0.0: no meaningful incentive to interrupt incorrectly. Examples: "Which of the following is NOT a noble gas?";
  "What is the chemical symbol for sodium?"; "How many zeros are at the end of 10 factorial?"
- 0.1-0.2: minor temptation; experienced players generally wait. Examples: "What is the second most abundant element in
  Earth's crust?" (the twist comes early); "Giving your answer in joules, what is the kinetic energy of a 2-kilogram mass
  moving at 3 meters per second?" (units first).
- 0.4-0.5: a real early-buzz risk because later words change the answer. Examples: "How many zeros are at the end of 10
  factorial plus 14 factorial?" (a player buzzes after "10 factorial"); "What is the pH of pure water at 50 degrees
  Celsius?" (a player buzzes with 7); a list question that doesn't say how many items it has and has more than three
  (players expect three and answer before the fourth is read).
- 0.8-0.95: a strong trap, especially when the final words change the requested quantity or units. Examples: "How long
  does a rock dropped from 20 meters take to land, in milliseconds?"; a multiple-choice question on why ice floats whose
  choice W "Ice is less dense than water" is read before the more complete choice X about hydrogen bonds holding an
  open lattice.
- 1.0: nearly certain to cause an incorrect interrupt from a skilled player: the question seems complete and the end
  reverses it. Example: "What is the most abundant element in the universe by mass, other than hydrogen?"

Rate every toss-up I paste after this message. Bonuses can't be interrupted: skip them. Be conservative: when unsure
between two ratings, pick the lower one.

Answer with one Markdown table, one row per toss-up, in the order given, with these columns:

| # | Question (first 12 words) | Rating | Where a player would buzz | Word(s) that change the answer | Wrong answer they'd give |

For a 0.0 rating, leave the last three columns empty. After the table, list the numbers of the toss-ups you rated
above 0.0.
