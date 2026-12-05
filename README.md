# herdr-worktree-pro

Enhanced **New worktree** dialog for [Herdr](https://herdr.dev): browse and fuzzy-filter branches, check out remote-only branches as tracking branches, jump to worktrees that are already open, and fetch on demand.

中文简介：Herdr 内置 worktree 对话框的加强版。新建 worktree 时可直接浏览/模糊搜索分支；远程独有分支会以跟踪分支检出；已检出的分支回车直接跳转；支持手动 Fetch。内置菜单入口仍打开原版对话框，本 mod 通过快捷键或命令面板打开。

> **For AI agents:** this README is the install contract. Follow the steps in order. Do not edit Herdr's shipped mods, and do not report success unless `herdr-app check` passes.

## What it does

- **New worktree** lists local and remote-only branches; typing fuzzy-filters them (`fbu` matches `feature/user-bug`), `↑`/`↓` moves, `Enter` acts on the highlighted row.
- **Remote-only branch** → creates a local branch that tracks it:
  `git worktree add --track -b <branch> <path> <remote>/<branch>`.
- **Branch already checked out** → jumps to that worktree's space instead of failing with “already checked out”.
- **Manual Fetch** button (`git fetch --all --prune --quiet --no-tags`) refreshes remote refs; errors stay inline.
- **Badges** show the remote name, `in use · <space>`, `↑N ↓N` ahead/behind, and the branch's last commit age.
- **Open worktree / Remove worktree** keep the shipped dialog's behavior.
- **Entry points:** command palette entry “New worktree…” and an optional key binding. Herdr's built-in `+` menu, sidebar space menu and terminal menu still open the original dialog — this is intentional (the lightweight install).

## Requirements

- Herdr **0.1.20** or a compatible build. The mod was built against 0.1.20; see [Compatibility](#compatibility).
- `herdr-app` on `PATH`.
- `git` installed (the mod runs git in the focused space's repo, including on remote spaces).
- Herdr home directory: `~/.config/herdr-app` on macOS/Linux; on Windows, the folder that contains `AGENTS.md` and `mods/`.

## Install (for AI agents)

### 0. Locate the Herdr home

```sh
HERDR_HOME="$HOME/.config/herdr-app"
test -d "$HERDR_HOME/mods" && test -f "$HERDR_HOME/AGENTS.md" \
  || echo "Adjust HERDR_HOME to the folder containing AGENTS.md and mods/"
```

If neither path is right, ask the person for the Herdr home. On WSL, the app home stays on Windows.

### 1. Download this repository

```sh
rm -rf /tmp/herdr-worktree-pro
git clone --depth 1 https://github.com/amazecc/herdr-worktree-pro.git /tmp/herdr-worktree-pro
```

If the machine has no network, copy the repository folder over instead.

### 2. Copy the mod into place

```sh
mkdir -p "$HERDR_HOME/mods/worktree-pro"
cp /tmp/herdr-worktree-pro/main.js /tmp/herdr-worktree-pro/mod.json \
   "$HERDR_HOME/mods/worktree-pro/"
```

Copy **only** `main.js` and `mod.json`. Do **not** install `README.md`, `RECIPE.md`, `gpui-kit.d.ts`, `jsconfig.json`, or `.git`: the type files are tied to Herdr 0.1.20 and the target machine already has its own in `$HERDR_HOME`.

The folder name **is** the mod name: it must be `worktree-pro`, because both the palette entry in `mod.json` and the key binding refer to that name.

If `mods/worktree-pro` already exists:

- If it is this mod (its `mod.json` has `cloned_from.name: "worktree"` and palette `args.name: "worktree-pro"`), replace `main.js` and `mod.json` to upgrade.
- Otherwise do **not** overwrite it. Either stop and ask the person, or install under another folder name (e.g. `worktree-pro-2`) and update the palette `args.name` and the key binding to match.

Herdr hot-reloads the mod folder; no restart is needed.

### 3. Add the key binding (recommended, optional)

Read `$HERDR_HOME/keys.json`.

- If the file does not exist, start Herdr once so it writes the default keys, then edit. Do **not** create a minimal `keys.json`: it would replace all the defaults.
- Add this under `global`, keeping every existing entry and the file's formatting:

```json
"cmd-shift-n": { "command": "mod.open", "args": { "name": "worktree-pro" } }
```

On macOS `cmd-shift-n` is the intended chord. On Linux/Windows use `ctrl-shift-n` (or whatever the platform modifier is called in this Herdr version) instead.

Rules:

- Do not overwrite an existing binding. If the chord is taken, pick another free chord and report it; the palette entry works without any key.
- Validate the JSON afterwards (`python3 -m json.tool "$HERDR_HOME/keys.json" >/dev/null`). Herdr writes `keys.error` if the file is invalid; key changes apply live.

### 4. Verify — do not skip

```sh
herdr-app check "$HERDR_HOME/mods/worktree-pro"
```

Only continue if it prints `check passed`.

If a Herdr window is running:

```sh
herdr-app status
herdr-app do mod.open --name worktree-pro
herdr-app shot /tmp/herdr-worktree-pro.png
```

Read the screenshot if your environment supports images. Expected: a dialog titled `New worktree of <repo>`, an input at the top, a count such as `N branches`, and a branch list. Close it with the same command (`mod.open` toggles) or `Esc`.

If no window is running, report that `check` passed and ask the person to launch Herdr.

### 5. Report

Tell the person:

- the installed path (`$HERDR_HOME/mods/worktree-pro`),
- the key chord you bound (or that only the palette entry is available),
- the palette title “New worktree…”,
- that Herdr's built-in `+` / sidebar / terminal menu entries still open the original dialog.

## Manual install (human, macOS)

```sh
git clone --depth 1 https://github.com/amazecc/herdr-worktree-pro.git /tmp/herdr-worktree-pro
mkdir -p ~/.config/herdr-app/mods/worktree-pro
cp /tmp/herdr-worktree-pro/main.js /tmp/herdr-worktree-pro/mod.json \
   ~/.config/herdr-app/mods/worktree-pro/
# then add the cmd-shift-n line to ~/.config/herdr-app/keys.json under "global"
herdr-app check ~/.config/herdr-app/mods/worktree-pro
```

## Usage

- Open with the bound key, or `Cmd+Shift+P` → type `worktree` → “New worktree…”.
- Type to filter; `↑`/`↓` choose; `Enter` acts on the highlighted row.
- With an empty input, `↑`/`↓` still select a row and `Enter` checks out / opens it.
- Remote branches carry a highlighted badge with the remote name (e.g. `origin`). Picking one creates a tracking local branch.
- A branch marked `in use · <space>` already has a worktree; `Enter` jumps there.
- `↻ Fetch` refreshes remote refs from all remotes and prunes deleted ones. Remote refs are only as fresh as the last fetch, which is why this is manual.
- The new worktree is created under `worktrees.directory` from `$HERDR_HOME/settings.json` (default `~/.herdr/worktrees`), as `<repo>/<branch>`. The branch's `/` characters become `-` in the folder name.

## Compatibility

The mod was built against Herdr 0.1.20. `herdr-app check` is the authority.

- If check passes, the install is fine even on a newer build.
- If check fails (missing API, renamed import), do not patch blindly. Instead rebuild the mod for that Herdr version using `RECIPE.md` as the specification: read the target machine's `$HERDR_HOME/gpui-kit.d.ts` and `herdr.d.ts`, start from that machine's shipped `mods/worktree/main.js` (clone it with `herdr-app do mod.clone '{"name":"worktree","as":"worktree-pro"}'`), and port the behaviors described in this README and `RECIPE.md`.
- Never install this repository's `gpui-kit.d.ts` or `jsconfig.json`; they are development references for 0.1.20 only.

## What the mod touches

Mods are trusted code. This one:

- runs `git` (read-only ref/worktree queries) when the dialog opens, in the focused space's repo and on that space's machine;
- reads `$HERDR_HOME/settings.json` for `worktrees.directory`;
- creates a worktree and opens a space only when you confirm a branch with `Enter`;
- runs `git fetch --all --prune --quiet --no-tags` only when you click **Fetch** (network);
- writes no files outside git's own worktree creation.

It does nothing at install time and nothing until the dialog is opened.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `herdr-app check` fails | Herdr version mismatch — see [Compatibility](#compatibility), rebuild from `RECIPE.md`. |
| Key does nothing | Chord already taken or `keys.json` invalid. Check `$HERDR_HOME/keys.error`, use the palette instead, pick another chord. |
| “This folder is not in a git repository.” | The shown space's first terminal is not inside a repo. Focus a pane that is. |
| “Could not read branches” | `git for-each-ref` failed; check the repo's permissions and run it in a terminal. |
| Fetch shows an error | Network/credentials issue; fetch manually in a terminal, then reopen the dialog. |
| Dialog is tiny or clipped | `mod.json` was not copied or its `overlay` block was lost; reinstall `mod.json`. |
| `+` menu still opens the old dialog | Expected: the built-in entry points are read-only. Use the key or the palette. |
| Remote branch is stale | Click **Fetch**; the list only knows what the last fetch saw. |

## Files in this repository

- `main.js` — the mod (required).
- `mod.json` — placement, overlay size, palette entry (required).
- `RECIPE.md` — full behavior specification, for rebuilding on a different Herdr version.
- `README.md` — this file.
- `gpui-kit.d.ts`, `jsconfig.json` — Herdr 0.1.20 development references only; **do not install**.

## Uninstall

```sh
rm -rf "$HERDR_HOME/mods/worktree-pro"
```

Then remove the `cmd-shift-n` line from `keys.json`. Worktrees and spaces you created stay untouched.

## Development

Edit `main.js` in `$HERDR_HOME/mods/worktree-pro/`; saving reloads every copy in place. After each change:

```sh
herdr-app check "$HERDR_HOME/mods/worktree-pro"
herdr-app do mod.open --name worktree-pro
herdr-app shot /tmp/herdr-worktree-pro.png
```

`herdr-app status` lists mod errors and the open overlays.
