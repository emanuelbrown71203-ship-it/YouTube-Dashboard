# Autosave: writing saves itself, like a Google Doc

## Why

The owner's words: "regardless of whether or not I save my notes or my script or whatever I'm doing, it
should automatically save like a Google file does ... I'm finding myself typing things in there and
forgetting to hit save and going back into it on like a different device or a different system and it's
no longer there."

Success: anything the owner types into the app is on their other devices a moment later, without a Save
tap, and closing a box, turning a page or switching apps never throws writing away.

Anti-goals: half-finished writing overwriting something newer from another device; a new idea, line or
template appearing before it has what it needs; a status that nags or toasts on every keystroke.

## What the owner sees (approved in chat)

- It saves about a second after they stop typing, and at once when they close the box, turn the page,
  change page or switch apps.
- A small "Saving…" then "Saved" beside what they are writing. With no connection it says "Not saved
  yet" and keeps trying; the words are also kept on that device, so closing the app loses nothing.
- The Save buttons become "Done", which only closes the box. Cancel goes (the device's own undo still
  works while typing).
- A new idea is made as soon as it has a title, then keeps saving. A new line, template, script, goal or
  test is made once it has what it needs (the same things its Save button asked for).
- Only the parts that changed are sent, so a hook typed on the phone never wipes an outline written on
  the laptop. A box opens on the newest saved version.
- A title is never saved empty: clearing it keeps the old title until a new one is typed.
- Unchanged: Settings (switches and keys, not writing) keep their buttons; daily swings keep half-typed
  answers on the device for the day and save the idea when the swing ends.

## Where

Every box the owner writes in that had a Save button: the notebook's parts (`PaperText`: title, other
titles, hook, what happens, outline, thumbnail idea, notes, upload link, and the line pages), the idea
editor, the goal and test editors, the line, template and script editors, and the note on a thumbnail
reference (which saved only when the box lost focus).

## Approaches

1. **One shared autosaver, wired into each editor (chosen).** A small controller (wait for a pause, save
   only what changed, one save at a time, try again on failure, flush on close) plus a hook and a status
   line, used by every editor. One behaviour everywhere, testable without a browser.
2. **A drafts table in the database for everything typed.** Saves keystrokes even before a new idea has a
   title, but it is a second copy of every field to keep in step, and the owner's real rows would still
   need saving.
3. **Keep Save buttons, add a reminder when leaving.** Cheapest, but it is what fails today: the owner
   forgets, and it does nothing for the other device.

## Calls left to the builder (made here)

- The pause is 1 second; a failed save tries again every 5 seconds while the box is open.
- The copy kept on the device (localStorage) remembers what the saved text was when typing started. It is
  put back only if the saved text has not changed since; if it changed on another device, the newer saved
  text wins.
- Quick-add boxes (the board's quick idea, the top "Save line" box) keep their buttons: they are one line
  that becomes a new row, and a new row on every pause would make half lines.
- Errors show in the status line, not as a toast on every retry.
