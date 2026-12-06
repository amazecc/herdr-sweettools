# worktree-pro

An enhanced **New worktree** dialog for Herdr. Browse and fuzzy-filter branches, check out a remote-only branch as a tracking branch, jump to a worktree that is already open, and refresh remote refs with a manual Fetch.

![worktree-pro](preview.png)

## What you see

The dialog is a 620 × 520 overlay, opened from the command palette or a key. It is a vertical stack with 16 px padding and 10 px gaps on `theme().popover`, 13 px text.

1. **Title** — `New worktree of <repo>`, semibold, `theme().foreground`. No branch count on this line.
2. **Description** — one muted line: `A new space on a checkout in <worktrees.directory>/<repo>/. Existing branches are checked out; a remote-only branch tracks its remote.` `~` stands for home.
3. **Filter input** — 34 px high, 10 px horizontal padding, 6 px radius, 1 px border (`theme().input`; `theme().accent` while focused), `theme().background`, placeholder `branch name or filter`.
4. **Meta row** — 22 px high, 11 px dim text. Left: `N branches`, or `M/N branches` while filtering; `Reading branches…` while loading; `Could not read branches` on failure. Right: `Updated` after a successful fetch, then `↻ Fetch` (22 px high, 8 px horizontal padding, 5 px radius, hover `theme().hover`) when the repo has at least one remote. While fetching the button shows a 10-frame braille spinner and `Fetching…`, and is disabled.
5. **Branch list** — fills all space between the meta row and the footer, with a vertical scrollbar on the right.
   - Row: 34 px high, 10 px horizontal padding, 8 px gap, 6 px radius; hover `theme().hover`, selected `theme().selected`.
   - Left: the branch name, truncated, `theme().foreground`.
   - Right, in order: a filled remote badge showing **only the remote name** (e.g. `origin`) — 18 px high, 6 px horizontal padding, 4 px radius, `theme().accent` background, `theme().accent_foreground`, 10.5 px; `in use · <space>` in `theme().accent` (11 px); `↑N ↓N` in `theme().dim` (11 px) for a local branch with an upstream.
   - No commit-age text on the right of these rows.
   - Create row, only when the text is not an exact branch name: `+ Create branch "<text>" from <HEAD branch>`, in `theme().accent`; `HEAD (detached)` when HEAD is detached.
   - With an empty input no row is highlighted.
6. **Error lines** — below the list, in `theme().blocked`: branch-read error, fetch error, create/remove error.
7. **Footer** — right-aligned, 11 px dim: `Type a branch name · ↑↓ browse · esc close`; `↑↓ choose · ↵ check out or open · esc close` when a row is selected with an empty input; `↑↓ choose · ↵ create or check out · esc close` when there is text; a braille spinner and `working…` while busy; a hint such as `Type a branch name.` after an empty Enter.

The list reaches the footer. There is no flexible spacer between the list and the footer.

## How it behaves

**Opening.** `mod.open {name: "worktree-pro"}` with no props starts the New flow for the active space and its first terminal's folder. The dialog also accepts the shipped worktree props: `{space, folder?, action: "new" | "open" | "remove"}` and `{branch, tab?, argv?}`. `space()` looks up `props().space`; a named space that is gone yields none; `props().folder` makes a synthetic space; otherwise the active space is used for `new`. All `props()` access tolerates null.

**Reading branches.** After resolving the repo, read in parallel: `git for-each-ref` for `refs/heads` and `refs/remotes` with `%(committerdate:unix)`, `%(symref)`, `%(upstream:short)`, `%(upstream:track)`; `git remote`; `git worktree list --porcelain`; `git symbolic-ref -q --short HEAD` on the repo top. Skip refs with a non-empty symref (for example `origin/HEAD`). Strip the longest matching remote name from remote refs (remote names may contain `/`). A local branch hides a remote branch of the same name; different remotes with the same name stay as separate rows keyed `<remote>/<name>`. Parse ahead/behind from `[ahead N, behind M]`; `[gone]` counts as 0. Build `branch → checkout` from the worktree list for `in use`. Rows are not shown until this read succeeds.

**Filtering and selection.** Empty text: in-use rows first, then by commit time descending, then name. Non-empty text: fzf-like case-insensitive subsequence score (word-start +4, consecutive runs, prefix +10, small length penalty); an exact name adds +1000; if an exact local or remote row exists no Create row is added, otherwise a Create row is first. Typing sets the selection to the first row; clearing the text clears the selection. `↑`/`↓` wrap and stay within the first 300 rows; the selected row is scrolled into view.

**Enter** acts on the highlighted row, not only on the text, so an empty input with a row picked by `↑`/`↓` still works:

- Create row → `git worktree add -b <branch> <path> HEAD`.
- Local branch already checked out → close, then select its space or create a space at that checkout.
- Local branch not checked out → `git worktree add <path> <branch>`.
- Remote-only branch → `git worktree add --track -b <branch> <path> <remote>/<branch>`, which sets the local branch's upstream.
- No row and empty text → only the hint `Type a branch name.`

The path is `<worktrees.directory>/<repo>/<slug(branch)>`; `/` and similar characters become `-`. `worktrees.directory` comes from `$HERDR_HOME/settings.json` (`worktrees.directory`, default `~/.herdr/worktrees`) and refers to the space's machine. A new space is left unnamed so it follows the checkout and nests under the repo.

**Fetch.** `git fetch --all --prune --quiet --no-tags` in the main checkout, 30 s timeout. The button stops propagation so it does not submit the dialog. Branch refs are re-read whether or not the fetch succeeded; the first stderr line is shown inline; a successful refresh sets `Updated`; focus returns to the input.

**Other keys and clicks.** `Esc` closes. Clicking a row selects and submits it. Enter is handled once: by the input's `submit` event while the input has focus, and by the dialog's `on_key_down` only when the input does not have focus.

**Open worktree / Remove worktree.** The shipped flows are kept: `open` filters `git worktree list` and selects or creates a space at the checkout; `remove` refuses the main checkout, checks uncommitted changes and submodule commits that exist nowhere else, closes the space, waits for its terminals to stop, then runs `git worktree remove [--force] <path>`. Open rows may still show a commit age; that is separate from the branch rows.

## Built from

```
worktree-pro/
  mods/worktree-pro/main.js   the view
  mods/worktree-pro/mod.json  overlay size, palette entry
  keys.json                   the key this mod expects (merge it)
  RECIPE.md
  preview.png
```

`mods/worktree-pro/mod.json`:

```json
{
  "place": "none",
  "overlay": { "width": 620, "height": 520 },
  "palette": [
    {
      "title": "New worktree…",
      "command": "mod.open",
      "args": { "name": "worktree-pro" },
      "words": "git branch checkout branches 分支 worktree"
    }
  ],
  "cloned_from": { "name": "worktree", "version": "0.1.20" }
}
```

`keys.json` (the installer merges it into the person's file; on Linux/Windows use an unused chord such as `ctrl-shift-n` instead of `cmd-shift-n`, and never replace an existing binding):

```json
{
  "global": {
    "cmd-shift-n": { "command": "mod.open", "args": { "name": "worktree-pro" } }
  }
}
```

The folder name must stay `worktree-pro`: both the palette entry and the key pass that name to `mod.open`.

`main.js` default-exports `Worktree extends View` and uses:

- `View`, `div` from `gpui-kit`.
- `v_flex`, `h_flex`, `InputState`, `Input`, `Scrollbar`, `ScrollHandle` from `gpui-base`.
- `run`, `props`, `closeOverlay`, `theme`, `spaces`, `panes`, `terminals`, `exec`, `home`, `appHome`, `readTextFile` from `herdr`.

Helpers: `place` (a space's live folder), `root` (read `worktrees.directory`), `tilde`, `slug`, `ago` (used by Open rows), `fuzzyScore`, `checkouts`, `worktreeList`, `readBranches`, `spaceOf`, `git`, `modules` / `submodules` (Remove only), `repoOf`.

Git commands used: `rev-parse --show-toplevel`, `rev-parse --path-format=absolute --git-common-dir`, `symbolic-ref -q --short HEAD`, `for-each-ref`, `remote`, `worktree list --porcelain`, `fetch --all --prune --quiet --no-tags`, `worktree add` (three forms above), `worktree remove`, and for Remove also `status --porcelain`, `rev-parse --absolute-git-dir`, `config`, `cat-file`, `rev-list`.

State: `branchState` (`loading | ready | error`), `text`, `at`, `local`, `remoteOnly`, `inUse`, `checkouts`, `head`, `hasRemote`, `fetching`, `fetchedAt`, `busy`, `error`, `hint`, and a `ScrollHandle`. At most 300 rows are rendered (`CAP`); all filtering is in memory, never in `render`.

## Watch out

- **Do not edit the shipped `mods/worktree`.** Herdr restores it on every start. Build this as a personal clone instead.
- **Entry points are limited on purpose.** The shipped `new-menu`, `sheet-tabs`, `sheet-side` and `menu` mods hardcode `openOverlay({mod: "worktree"})`. This piece therefore opens from the palette entry or its key; those built-in menus still open the original dialog. Changing that needs cloned menus/layout, not this mod.
- `props()` is null when opened by `mod.open`; use `props() ?? {}` and `props()?.overlay`.
- **Handle Enter in one place per focus state.** `InputState.on("submit")` fires while the input is focused; the root `on_key_down` must handle Enter only when `!inputFocused`. Handling both double-fires.
- `InputState` emits `change` on mount. With an empty value it resets `at` to null; do not rely on a pre-set selection surviving the mount.
- The input mounts only after the repo is read, so call `handle.focus()` after loading and `input.focus()` on a short timer; a focus call made while loading lands on nothing.
- An empty input plus a row chosen with `↑`/`↓` must still action the row; do not gate Enter on `text`.
- Parse remote names from `git remote` and strip the **longest** matching prefix; a remote name can contain `/`.
- Skip symbolic refs (`%(symref)` non-empty). A local branch suppresses the same remote name. Multiple remotes with the same branch name remain separate rows.
- Remote-only branches must use `git worktree add --track -b <branch> <path> <remote>/<branch>`. The shipped `-b <branch> HEAD` does not track and is the bug this mod fixes.
- A branch already checked out must jump to its space, not be handed to git (which would fail with “already checked out”).
- The list must be `flex_1().min_h(0)` with no flexible sibling below it. A sibling `div().flex_1()` splits the remaining height and makes the scroll area half size; keep the conditional spacer only for the no-repo state.
- Do not add commit-age text to the right of branch rows in this dialog.
- `%(upstream:track)` looks like `[ahead 2, behind 1]`; `[gone]` means 0. Only show ahead/behind for a local branch that is not in use.
- `slug` can map `a/b` and `a-b` to the same folder; a taken path is reported by git. Symbol-only branch names are hashed instead of dropped.
- Remote refs are only as fresh as the last fetch; that is why Fetch is manual.
- No `setTimeout`/`setInterval`: use `cx.timer`, `cx.spawn`, `.frames()`. Never keep a `cx` across callbacks.
- `herdr-app check` prints `a reload stranded script tasks …` for this mod and for the shipped `worktree`; it is expected.
- The mod is trusted code: it runs `git`, reads `settings.json` outside its folder, and runs `git fetch` (network) only when Fetch is clicked. Tell the person before installing.

## Done when

```sh
herdr-app check ~/.config/herdr-app/mods/worktree-pro
herdr-app do mod.open --name worktree-pro
herdr-app shot /tmp/worktree-pro.png
```

The build is done when all of these hold:

1. The dialog opens from the palette entry “New worktree…” and from the merged key; `check` passes.
2. Branches are listed with a count under the input and **no** count in the title.
3. Typing `fbu` finds `feature/user-bug`; an exact branch name shows no Create row; a new name shows the Create row first.
4. Empty input, `↓` to a branch, `Enter` checks out or opens it (no dead keypress).
5. Picking a remote-only branch creates a local tracking branch: `git -C <path> rev-parse --abbrev-ref @{u}` prints `<remote>/<branch>`.
6. Picking a branch already checked out selects its existing space instead of failing.
7. `↻ Fetch` refreshes the list; an error appears inline and does not close the dialog.
8. The branch list extends to the footer, and branch rows show no commit-age text at the right.
9. Open worktree and Remove worktree still behave as in the shipped dialog when opened with their props.
