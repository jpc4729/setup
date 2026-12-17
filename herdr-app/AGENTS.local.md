# Local setup

`install.sh` of the setup repo copies these files from its `herdr-app/` folder. An edit here goes at the next install: change the file in the setup repo, then run `./install.sh` there.

- `layouts/repos.json`: the shipped `main` layout, with the `repo-spaces` mod in place of the `spaces` part of the `sheet-side` sidebar, and a terminal padding of 4 px, as in Ghostty. Each install makes it again from `layouts/main.json`, so do not edit it. Show it with `herdr-app do layout.switch '{"name":"repos"}'`.
- `mods/repo-spaces/`: the spaces sidebar by repo. A space whose first terminal is in `~/.local/src/<owner>/<repo>/<folder>` goes under a row for its repo, which folds. Each agent of a space shows under it, with its state and its session title. Unnamed spaces that each have a session share one row when they would read the same: by checkout in a repo, else by root folder and branch. A top-level row with sessions folds with its arrow. The `+` of a repo row or top-level row opens `cs --here` there, to pick the profile or tool or resume a saved session of that folder, in a new tab of the row's space. The app's space order follows the list. `model.js` holds the data and `main.js` the UI. Test the mod with `herdr-app check` on a copy of its folder: the check writes type files into the folder that it checks.
- `AGENTS.local.md`: this file.

Herdr writes every other file in this folder.
