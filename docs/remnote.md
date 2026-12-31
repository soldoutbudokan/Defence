# One-time import of your RemNote flashcards

Your facts go straight from the export file into the app's private store. The file is
read in your browser; nothing is uploaded anywhere else and nothing goes into this
repository.

## Export from RemNote

1. In RemNote: **Settings → Account → Export / Backup** (or the `…` menu on your
   top-level document for a partial export).
2. Choose **Export all Rem** → format **RemNote (Complete)** → Export. You get a
   `.zip` containing `rem.json` (and usually `cards.json`).

## Import into Defence

Settings → **Import facts from RemNote** → choose the `.zip` (or the `rem.json`
inside it). The import shows how many cards it found before anything is saved.

What comes across:

- Basic cards (`front :: back`, `>>`, `<<`, `<>`), including both directions when a
  card is marked to be practised both ways.
- Cloze deletions, one card per cloze.
- Concept and descriptor cards, with the parent as context ("Paris → Population").
- Your review history, where the export includes it: each card's past answers are
  replayed through the scheduler, so a card you know well is not due tomorrow.
- Tags and the document path, shown small under the card.

What does not: images, audio, occlusion cards, and LaTeX rendering (formulas arrive
as their source text). Cards disabled or deleted in RemNote are skipped.

Importing the same file twice does not duplicate anything.

## No export handy?

Paste text instead, one card per line: `question :: answer`, `question >> answer`, or
a sentence with `{{the hidden part}}` in double braces. RemNote's **Copy as text** on
a selection produces lines in this form.

## Caveat

The parser was written against RemNote's documented export structure and community
examples, not against your actual file, because that file is private. If the count it
reports looks wrong, nothing has been saved yet at that point; cancel and send the
import summary line (it contains no card text).

## Pausing a subject

A subject is the first part of a deck name, before the first ` › `. **Pause** beside it in
the list of facts keeps its facts out of every round on every device, with their schedule
kept for **Resume**. The paused names are in the profile, as `srs.paused`.

## Deleting a fact

**Delete** is on the fact itself, in a round and in the list of facts. A deleted fact never comes
up again on any device, and importing the same export again does not bring it back. It is
marked, not erased: `cut` in `app/srsState.json` holds the time for each deleted id (minus the
time once restored), and **Deleted** at the end of the list of facts puts one back.

## Equations

A fact is `{f, b, k, c}`: front, back, kind and deck, all plain text. A fact with equations
can also hold `fx` and `bx`, the same front and back with LaTeX between `\(` and `\)`, or
between `\[` and `\]` for an equation on its own line. The app typesets those with the copy
of KaTeX in `app/vendor/katex` (only the fonts it needs). Search, text size and the fallback
use the plain `f` and `b`, so keep both versions in step. Dollar signs are ordinary text.
