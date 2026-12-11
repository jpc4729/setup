# UI quality review

Choose the applicable checks before scoring. Include any additional requirement from the brief. Keep the task, data, viewport, text size, inputs and expected result fixed for the recheck. Use `states.md` for measurement and evidence. Simulate missing content or changes in test data only. The numbers below identify checks, independent of the 22 Laws.

## Layout

1. Alignment. Compare shared starts, ends, baselines and icon centers, including inside a selection. Check the visible shape as well as its box.
2. Symmetry. For centered or mirrored groups, compare opposing insets and paired controls around the intended axis. Exclude safe areas and account for optical corrections.
3. Balance and proportion. Compare the visual weight and usable space of the main content and supporting regions. A wider working pane can be correct. Verify that the most important content has room before equalizing columns.
4. Spacing and rhythm. Compare repeated gaps and insets. A label should stay closer to its field than to the next field after wrapping, hiding a row or showing an error.
5. White space. Compare a view with and without an optional region. Try one row and a short window. Look for empty tracks, fixed heights and double gaps that push useful content away. Retain space that aids reading, grouping, reach or stability.
6. Positioning. Identify the anchor for each action, badge, overlay and sticky bar. Scroll, resize and open the keyboard. Check that each still belongs to the right object and can be reached.
7. Clipping and overlap. Use the longest real label and the last item at every scroll edge. Check text, focus rings, tap areas and dismissal controls. An intentional overlap must leave the task usable.
8. Layout stability. Compare the same landmarks before, during and after fonts, images, validation and data arrive. A control must not move out from under a pointer or finger. Follow [layout shift guidance](https://web.dev/articles/optimize-cls/).
9. Responsive layout. Check both sides of each content breakpoint, narrow and wide containers, short landscape windows and enlarged text. Verify task order, selection, draft and reading position across layout changes.

## Visual communication

10. Hierarchy. From the whole view, identify the subject, the deciding fact and the next action when one exists. Check that a warning or selected state receives the intended priority.
11. Grouping and density. Scan for a specific record in a full list and compare two neighboring records. Headings, proximity and separators should predict membership without unnecessary containers.
12. Typography. Check line length, wrapping, baseline, character distinction and clipping with the actual font, fallback, longest translation and larger text. See `typography.md`.
13. Color and contrast. Measure text and necessary graphics on their rendered backgrounds in each theme and relevant state. Remove color cues and check meaning again. See `color.md`.
14. Icons. Check consistent scale, weight and meaning. Compare icon-only actions with their accessible names. Confirm familiar symbols remain distinguishable at their smallest size.
15. Imagery and identity. Check against the brief and real product content. Inspect the focal subject after each crop, text over the image, missing media and the text equivalent. Check what meaning would be lost if the image failed to load.
16. Depth. Open a menu inside a panel or dialog. The topmost active layer must remain visible and operable. Check the boundary without shadows and verify what can still receive input. See `material.md`.
17. Data presentation. Compare values with the source, including units, precision, zero, missing data, dates and selection scope. Verify that the scale and labels support a fair comparison. See `encodings.md`.
18. Copy. Read the labels and messages in sequence. People should know what changes, where it applies, what went wrong and what to do next. Check a similar pair of choices for ambiguity.

## Task and interaction

19. Navigation and discovery. Find a destination from the entry screen and by direct link where supported. Return without losing context. Test search, filters and no matches when available.
20. Task efficiency. Complete a common task twice. Count repeated entry, detours and forced waits. Remove steps only when understanding, error prevention and recovery still hold. See `apps.md`.
21. Control clarity. Predict which objects respond and what each does before activating it. Verify the result, including the distinction between navigation, actions, selection and immediate changes.
22. Forms. Try autofill, paste, an invalid value and a corrected submission. Keep the label, constraints, valid entries and correction visible and associated with the field.
23. Feedback and states. Exercise slow, empty, partial, stale, offline and successful results as applicable. Verify the user can distinguish pending, saved, failed and unknown outcomes.
24. Error prevention and recovery. Try cancellation, duplicate activation, interruption and retry in test data. Confirm the intended scope of destructive actions and exercise the safe exit or undo.
25. Touch and pointer. Activate edges and neighboring targets. Try scrolling near gestures, using one hand and switching inputs. Provide alternatives to drag, swipe and hover.
26. Keyboard and focus. Complete the path without a pointer. Check visible focus, forward and reverse order, widget keys, dismissal and return after a control disappears.
27. Assistive technology. Check effective names, roles, state, heading order and announcements. Test with the intended assistive technology before claiming that the spoken or voice-control experience works.
28. Localization. Use a long translation and mixed-direction data. Check reading order, mirrored controls, names, local dates, times, quantities and currencies.
29. Motion. Interrupt, reverse and repeat transitions. With reduced motion, verify that every result remains clear and reachable without waiting for animation. See `motion.md`.
30. Perceived speed. With representative load, observe time to first useful content, response to input and completion separately. Check typing and scrolling during refresh. Trace stalls and compare with the product's budget or baseline.
31. Design system consistency. Compare equivalent controls and states on a neighboring screen. Trace unexplained differences in size, type, color, radius and spacing to their owner.
32. Library integration. Exercise the installed component inside its actual form, scroller or overlay. Check handler composition, duplicate activation, theme inheritance and a second consumer of any shared change. See `components.md`.

## Score and recheck

- Rate each applicable attribute separately. Use 0 for unusable, 1–3 for a blocked task, 4–6 for substantial friction, 7–8 for repeated smaller problems, 9 for an isolated minor gap and 10 for all applicable checks passing in the stated scope. The most serious demonstrated issue sets the ceiling.
- Mark a missing test unverified and explain what evidence is missing. A known failure still counts when other checks are missing. Exclude irrelevant checks with a brief reason. Never average away a blocker.
- For each score below 10, state the condition, observed gap, cost and smallest repair. In review mode, stop at the recommendation. When edits are authorized, apply the repair and repeat the same check plus any affected neighboring checks.
- Unless the user specifies another limit, run at most two repair rounds in total across all attributes. Each round covers the outstanding fixes and rechecks affected neighbors. Stop early on success or if the same set of failures returns without improvement. For example, if fixing clipping breaks target size and restoring the targets brings clipping back, report the conflict.
- Leave unavailable checks unverified and continue independent checks within that limit. Show the before and after scores with the evidence that changed them. Group unchanged passes. Keep unresolved scores and gaps visible.

For example, a clipped Save action with no accessible alternative blocks completion. After the repair, repeat the save at the failing width and check the target size and keyboard path. A visible button in a screenshot only establishes that the clipping is gone in that frame. Leave completion unverified until the save succeeds.

## Failure names

Use these as clues. A finding needs a demonstrated cost or a violated requirement. Repeated styling, a particular component or a count alone proves neither.

- Gate. A stock component or decorative fill occupies space without helping the task. Premature removal loses a needed fact.
- Law 1. No spine: nothing to align to. Second spine: competing edges. Ceremonial body: centered text you must compare. Wrong vessel: the form ignores the content.
- Law 2. Island: one contact. Ghost edge: an edge nothing else uses.
- Law 3. Stretched stack: alignment without association. Crowded cell: one long value steals its siblings' edges.
- Law 4. Box in a box: a redundant boundary. Detour: a secondary unit given a page.
- Law 5. Monotone gap: equal gaps, no groups. Cue pileup: three cues, one group. Split allegiance: cues disagree. Orphan inset: siblings spaced twice.
- Law 6. Uniform wall means no landmarks. Confetti means a mark repeats until it distinguishes nothing. A raw enum exposes an internal value people have to translate.
- Law 7. Idle void: space with no role. Decorated hole: filler hiding one.
- Law 8. Two primaries: one decision, two actions. Flat field: nothing dominates, loud or quiet.
- Law 9. Loud default: a routine state dressed as a change. Silent change: a change dressed as a default. Untraced color: an accent no fact drives. Budgeted quiet: an informative fact muted to keep the surface gray. Quieted floor: contrast, visible focus, a label or a usable target lost to the reduction.
- Law 10. Told not shown: prose where a visual the audience already owns would register on sight. Guesswork: meaning only after decoding. Unlabeled: no name at rest or on approach. Costume: appearance misstates behavior. Overexplained: scanning costs more than the explanation saves. Redundant label: a name for what the UI already says. Vague verb: an action named by the click, not its outcome.
- Law 11. Washed text loses contrast. Misused hue suggests the wrong meaning. An inverted theme loses distinctions on a different background.
- Law 12. An undesigned state leaves a gap in the flow. Lost context drops work or position. False success claims an unconfirmed result. A dead end gives no way to recover.
- Law 13. Buried actions take needless steps. An unguarded action risks loss without confirmation or undo. A blind edge hides content without a cue. A modal dump interrupts work with unrelated tasks.
- Law 14. Radius stack: nested corners, no shared arc. Size drift: unequal neighbors. Off-scale: a value off the scale. Peer drift: repeated components, different insets. Second answer: a question the product already solved, answered differently.
- Law 15. Second family: a face with no job the first cannot do. Size-only rank: hierarchy carried by size alone. Runaway line: text past its measure. Ragged figures: compared numbers that do not line up by place value.
- Law 16. Two suns: shadows that disagree about the light. Flat elevation: two heights, one treatment. Empty glass: transparency with nothing behind it.
- Law 17. A mixed family makes peers inconsistent. A nameless icon lacks an equivalent label. Announced decoration repeats information.
- Law 18. Stock copy or imagery could describe any product. Decoration competes with the message.
- Law 19. Movement interrupts a task, obscures a change or makes people wait. Hostage rotation hides an item behind a timer.
- Law 20. Split focus gives unrelated subjects equal priority. Repeated layouts conceal a change in subject.
- Law 21. A device breakpoint ignores the available space. An order break makes navigation illogical. A hover-only action excludes touch. A squeezed vessel obscures data. A lost name leaves a compact control unidentified.
- Law 22. Near-miss: accidental misalignment. Optical lie: centered by math, off by eye. Boxed gap: measured to the box, not the ink.
