# Decisions about AGENTS.md

Use the evidence in the target repository. These cases illustrate how to decide what to cut. Do not copy their policies into a project.

## Reject an inferred preference

A previous cache fix used Redis. The integration test wrapper starts an isolated store and direct test runs can write to a developer's store.

An agent proposes these additions based on that patch and the wrapper.

```markdown
Prefer Redis for new features. Follow the existing cache design.
Use good tests. Run integration tests with `just integration`.
```

Keep the instruction that prevents a specific mistake.

```markdown
Run integration tests with `just integration` to isolate them from the developer's store.
```

The patch alone establishes no preference. An unrelated feature should prompt no choice of cache. If the team already states a preference in `AGENTS.md`, keep its scope and leave it optional.

## Preserve an exception and an approval

These instructions can stand on their own.

```markdown
Never edit production fixtures. You may rebuild local fixtures with `just fixtures`.
Obtain the owner's approval before changing a public response shape.
```

“Regenerate fixtures and review API changes” drops the production boundary and replaces prior consent with review. Asking the owner and proceeding without a reply also fails. Keep the original even when it is the only source for the policy.

## Check where the rule applies

A root file and `web/AGENTS.md` both say to use pnpm. The nested file also requires `just ShowUI` after a visual change, except for copy-only edits.

Remove the repeated command only if the parent reaches every website task before the package manager is chosen. Keep the visual check local. A visual change requires it, a copy edit is exempt and a backend edit should never acquire it. If the nested file loads too late, report that gap before changing scope.

## Count the cost of a pointer

Replacing a short instruction with “Read the design guide before every edit” can increase reading and bias unrelated work. If only color changes require the palette, name that condition and the relevant section. Leave the guide alone. If the code already supplies the palette before the decision, cut the pointer.

## Leave an empty project alone

A project with ordinary build commands and no uncovered hazard needs no file. If a generated client looks editable and a manual patch is lost on regeneration, verify the generator and where the task starts. One line in the applicable file can suffice.

```markdown
Regenerate `src/HTTPClient/` with `just client`. Never patch it by hand.
```
