# herdr-worktree-pro

Personal mods for [Herdr](https://herdr.dev), shared in the layout Herdr's gallery expects: each top-level folder is one installable piece with `mods/<name>/`, `keys.json`, `RECIPE.md` and `preview.png`.

中文：Herdr 的个人 mod 仓库。每个顶层文件夹是一个可安装的 mod，按 herdr.dev/mods 的约定组织。

> **For AI agents:** Read `~/.config/herdr-app/AGENTS.md`, then add the piece from its folder URL. Read its `RECIPE.md` and every file before writing anything. Copy `mods/<name>/` into the Herdr home, merge `keys.json`, and leave `RECIPE.md` and `preview.png` out.

## Mods

### worktree-pro

Enhanced **New worktree** dialog: browse and fuzzy-filter branches, check out remote-only branches as tracking branches, jump to worktrees that are already open, and fetch on demand.

Install (Herdr 0.1.20+):

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/amazecc/herdr-worktree-pro/tree/main/worktree-pro
```

Once the repository is listed on herdr.dev/mods, the same command can use:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/amazecc/herdr-worktree-pro--worktree-pro
```

What it adds:

- A branch list with fuzzy filtering, `↑`/`↓` and `Enter` on the highlighted row — even with an empty input.
- Remote-only branches become local tracking branches (`git worktree add --track …`), so they stay in sync with their remote.
- A branch that is already checked out jumps to its space instead of failing.
- A manual `↻ Fetch` (`git fetch --all --prune --quiet --no-tags`) with inline errors.
- A palette entry “New worktree…” and the `cmd-shift-n` binding in `keys.json` (the installer adapts the chord on Linux/Windows).

Notes:

- Herdr's built-in `+` menu, sidebar space menu and terminal menu still open the original dialog; use the palette or the key for this one.
- The mod runs `git` in the focused space's repo (also on remote spaces), reads `settings.json` for `worktrees.directory`, and runs `git fetch` (network) only when you click Fetch. Mods are trusted code.
- The folder name is the mod name: install it as `mods/worktree-pro`. If that name is taken, rename the folder and update the palette `args.name` and the key.

Files: [`worktree-pro/mods/worktree-pro/main.js`](worktree-pro/mods/worktree-pro/main.js), [`mod.json`](worktree-pro/mods/worktree-pro/mod.json), [`keys.json`](worktree-pro/keys.json), [`RECIPE.md`](worktree-pro/RECIPE.md), [`preview.png`](worktree-pro/preview.png).

## Adding another mod

Add a sibling folder with the same shape:

```
another-mod/
  mods/another-mod/{main.js,mod.json}
  keys.json        # optional
  RECIPE.md
  preview.png
```

Its install command is then:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/amazecc/herdr-worktree-pro/tree/main/another-mod
```

After the repository is listed on herdr.dev/mods, the gallery names pieces `<owner>/<repo>--<folder>`. Keep the GitHub topic `herdr-mod` on this repository so new pieces are picked up.
