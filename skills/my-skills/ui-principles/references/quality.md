# Attributes

Rate each one that applies, in this order, and give a short reason for each one you exclude. Add any requirement from the brief.
Layout: alignment, symmetry, balance and proportion, spacing and rhythm, white space, positioning, clipping and overlap, layout stability, responsive layout.
Visual: hierarchy, grouping and density, typography, color and contrast, icons, imagery and identity, depth, data presentation, copy.
Task: navigation and discovery, task efficiency, control clarity, forms, feedback and states, error prevention and recovery, touch and pointer, keyboard and focus, assistive technology, localization, motion, perceived speed.
System: design system consistency, library integration, honest choices and privacy, AI output and agent work.

# Checks

Fix the task, data, viewport, text size, inputs and expected result before you score, and keep them for the recheck. Choose the checks from the matching reference files.
An attractive screen needs the same task check as a plain one.
Before you open anything, write what each label promises. Record each wrong first choice and each main destination behind a closed menu, as a prediction until users try it.
Complete a common task twice, and count repeated entry, detours and forced waits.
Leave one field untouched and one half-typed: neither may show an error. Then try autofill, paste, an invalid value and a correction.
List every confirmation on a common path, and justify each by an effect the product cannot take back.
Check labels and wrapping with a long translation, larger text and mixed-direction data.
Check what meaning is lost if an image fails to load.
Measure first useful content, response to input and completion separately, against the product's budget or the limits in `references/states.md`.
Test with the intended assistive technology before you claim that speech or voice control works.

# Score

Give each finding one owner, the attribute whose check names it most directly, or the first in order if several fit. Rate each attribute with the first line that applies.
It owns a Blocker: 2.
It owns a Major: 5.
A check it needs is unclear or was not run: write unverified, give no number and name the missing evidence.
It fails only because of a finding another attribute owns: give no number and point to that finding.
It owns a Minor: 8.
Every applicable check passed: 10.
Use no other values and no overall average. Never raise a score to finish.
List an attribute's Minor findings whatever its score. For each score below 10, state the condition, gap, cost and smallest repair.
An unverified attribute that the task does not depend on does not change the verdict.
The repair limit in `SKILL.md` counts rounds across all attributes. Stop early if the same failures return, and report the conflict.
After a repair, show the before and after scores with the evidence that changed them.
