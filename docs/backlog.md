# Backlog: ideas for playing and editing

Proposed on 2026-12-25, checked against what was built then. Sizes are rough guesses.
How things work today is in [architecture.md](architecture.md); when an idea is built,
describe it there and mark it here as done.

## Playing

| Idea | Why it helps | Size | State |
|---|---|---|---|
| **Checkpoints**: after death, offer to go back to before the fight or to the last safe place | Dying means starting over, which hurts most in long stories | small to medium | done |
| **Endings found**: "You found 2 of 5 endings" on the title page | A reason to play again; shows off the author's branches | small | done |
| **Journey log**: reread the pages and choices so far | Helps when returning after a few days, or after missing a clue | medium | done |
| **Reading comfort**: text size, an easy-to-read font, "read aloud" with the browser's own voices | Helps younger and dyslexic readers; Czech voices depend on the device | small to medium | done |
| **Bag in sight**: a panel beside the page, a strip of items on phones | No opening and closing the bag to check what you carry | medium | done |
| **Sound and music** (architecture, section 6) | Adds the most atmosphere; the engine already reports the needed events | large | |

## Editing

| Idea | Why it helps | Size | State |
|---|---|---|---|
| **Backup reminder** | Clearing browser data deletes everything, the biggest risk to an author's work | small | done |
| **Find**: search page names, texts and choices, plus "where is this item used?" | Large maps get hard to navigate | small to medium | done |
| **"New item…" inside the blocks** (and "New counter…") | No need to leave a rule to create the key it needs | small to medium | done |
| **Tidy up the map** | Rescues tangled maps with one undoable click | medium | done |
| **Robot play-test**: play the story hundreds of times and report "Won 12%, most deaths at Wolf, nobody reached Tower" | Finds unfair fights and hidden dead ends; the tests already do random play-throughs | medium | done |

## New things stories could do

Each of these extends the story format, which must stay backward compatible.

- **Values in text** (done): write `You have {Gold} coins` and the player sees the number.
- **Hero's name** (done): the player types it at the start, and the story can use it.
- **Dice checks** (done): "Roll a die + attack, you need 8", with a visible roll. Feels more like a
  gamebook than the hidden "chance" block.
- **Shops** (done): a simple form for item, price and counter, instead of building each purchase
  from blocks.

## Suggested order

1. Checkpoints and the backup reminder: they prevent the most frustration.
2. Values in text and endings found: cheap, and authors will notice them.
3. Find and the robot play-test, once stories grow past about 20 pages.
4. Sound, as a project of its own.

Before the larger items:

- Watch one or two kids make a story without helping them. Where they get stuck may change
  this order.
- Try the player and the editor on real phones, Safari and Firefox (not done yet).
