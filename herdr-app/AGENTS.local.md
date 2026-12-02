# Local setup

`install.sh` of the setup repo copies these files from its `herdr-app/` folder. An edit here goes at the next install: change the file in the setup repo, then run `./install.sh` there.

- `layouts/repos.json`: the shipped `main` layout, with the `repo-spaces` mod in place of `spaces`. Each install makes it again from `layouts/main.json`, so do not edit it. Show it with `herdr-app do layout.switch '{"name":"repos"}'`.
- `mods/repo-spaces/`: the spaces sidebar by repo. A space whose first terminal is in `~/.local/src/<owner>/<repo>/<folder>` goes under a row for its repo, which folds. Each agent of a space shows under it, with its state and its session title. The app's space order follows the list. `model.js` holds the data and `main.js` the UI. Test the mod with `herdr-app check` on a copy of its folder: the check writes type files into the folder that it checks.
- `AGENTS.local.md`: this file.

Herdr writes every other file in this folder.
