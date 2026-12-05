# 任务：在 Herdr 中实现 `worktree-pro`（增强版 New worktree 对话框）

你要在一台装有 Herdr 的机器上实现一个个人 mod `worktree-pro`。它是 Herdr 内置 `worktree` 对话框的增强版，重点改造 **New worktree**（新建工作树），保留 Open worktree / Remove worktree 的原有行为。完成后写入本机 `~/.config/herdr-app/mods/worktree-pro/` 并接入轻量入口。

## 前置知识（必须先确认）

- Herdr 的配置目录默认是 `~/.config/herdr-app`（macOS/Linux），Windows 对应安装目录。`AGENTS.md`、`gpui-kit.d.ts`、`herdr.d.ts` 是该版本的权威接口，以实机文件为准；本任务基于 Herdr 0.1.20。
- 内置 mod `worktree` 位于 `mods/worktree/main.js`。**内置 mod 每次启动会被 Herdr 还原**：直接编辑会在下次启动时被移成 `worktree-edited` 并恢复内置版。所以必须 `mod.clone`。
- 内置入口 `new-menu`（+ 菜单）、`sheet-tabs`（打开 new-menu）、`sheet-side`（侧栏空间菜单）、`menu`（终端右键菜单）里写死了 `openOverlay({ mod: "worktree" })`，同样不能持久修改。**本方案不改这些入口**，而是给克隆版加命令面板条目 + 快捷键（轻量入口）。侧栏/+ 菜单仍会打开旧对话框，这是已知边界。
- mod 用 gpui-kit（GPUI 的 JS 描述层），没有 HTML/CSS/DOM；异步用 `cx.spawn`，定时用 `cx.timer`，不要 `setTimeout`；不要跨回调保存 `cx`。
- 所有 git 命令通过 `exec("git", args, { cwd, on, timeout })` 执行；`on` 是 space 的 machine（远程机器也支持），本地为 null/undefined。

## 用户可见的目标行为

**New worktree 对话框**

- 标题 `New worktree of <repo>`。标题行右侧**不要**显示分支数量。
- 一行说明：`A new space on a checkout in <worktrees.directory>/<repo>/. Existing branches are checked out; a remote-only branch tracks its remote.`
- 输入框（占位符 `branch name or filter`）：输入即过滤分支；输入新名字时显示 Create 行。
- 输入框下方左上角显示分支计数：`N branches`；有过滤词时 `M/N branches`；加载中 `Reading branches…`；失败 `Could not read branches`。
- 同一行右侧：
  - 手动 Fetch 按钮 `↻ Fetch`（没有 remote 时隐藏）。点击后变成 `Fetching…` + 原生旋转动画，按钮禁用；失败时按钮行内显示红色错误（取 stderr 第一行）；成功后显示 `Updated`。
  - 自动 fetch 不实现，只手动。
- 分支列表（可滚动，最多渲染 300 行）：
  - 每行高 34，圆角 6，悬停高亮，选中用 `theme().selected`。
  - 左侧分支名（截断），右侧依次是：
    - 远程徽标：**只用远程名**（如 `origin`），实心 `theme().accent` 背景、`accent_foreground` 文字、高 18、左右内边距 6、圆角 4、字号 10.5。不要带 `remote` 前缀。
    - `in use · <space 名>`（已被 worktree 检出；主题 accent 色文字）。
    - 本地分支且配置了 upstream 时显示 `↑N ↓N`（ahead/behind）。
    - 该分支最近提交的相对时间（`m`/`h`/`d`/`mo`，超过 60 天按月；不加 "ago"）。
  - 无精确匹配且输入非空时，列表首行是 Create 行：`+ Create branch "<输入>" from <当前 HEAD 分支>`；HEAD 分离时显示 `HEAD (detached)`。
  - 输入为空时不预选任何行。
- 键盘：
  - `↑`/`↓` 循环移动选中行（用 ScrollHandle 让选中行保持可见）。
  - `Enter` 作用于当前高亮行；**输入为空但已用 ↑↓ 选中时也要生效**。
  - `Esc` 关闭。
- Enter 决策（按当前高亮行，而不是只看输入文字）：
  - Create 行 → 从 `HEAD` 新建分支并创建工作树。
  - 本地分支且已被检出 → 跳转到对应 space（没有 space 就在该路径新建 space）；不要交给 git 报 already checked out。
  - 本地分支未被检出 → 检出该分支创建工作树。
  - 远程独有分支 → 创建本地跟踪分支并检出（见下方命令）。
  - 输入为空且没有选中行 → 只提示 `Type a branch name.`，不做动作。
- 底部提示随状态变化：
  - 输入为空未选中：`Type a branch name · ↑↓ browse · esc close`
  - 输入为空已选中：`↑↓ choose · ↵ check out or open · esc close`
  - 有输入：`↑↓ choose · ↵ create or check out · esc close`
  - busy 时：旋转动画 + `working…`
- 创建时错误显示在对话框内（红色），成功后关闭并 `run("space.new", {folder, machine, tab, argv})`；space 不命名，让它跟随目录并嵌套在仓库下。

**Open worktree / Remove worktree**：完全保留内置 `worktree` 的现有逻辑与渲染。

## 实现步骤

### 1. 克隆

```sh
herdr-app do mod.clone '{"name":"worktree","as":"worktree-pro"}'
```

### 2. `mods/worktree-pro/mod.json`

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

`mod.open` 会读取 `mod.json` 的 `overlay` 尺寸（已实测生效）。`place: none` 表示不自动停靠。

### 3. `keys.json`（全局）

```json
"cmd-shift-n": { "command": "mod.open", "args": { "name": "worktree-pro" } }
```

用对象形式传参；`mod.open` 的必填参数是 `name`。重复运行会关闭已打开的对话框（toggle）。

### 4. `main.js` 改造要点

从克隆的 `mods/worktree/main.js` 开始。保留所有现有 helper（`place`、`root`、`tilde`、`slug`、`ago`、`checkouts`、`spaceOf`、`git`、`modules`、`submodules`、`repoOf`），新增/修改以下部分。

#### 4.1 导入

```js
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
```

#### 4.2 从命令/快捷键打开时推断 props

```js
init(_props, cx) {
  const p = props() ?? {};
  this.action = p.action ?? "new";
  // ...其余状态...
}

space() {
  const p = props() ?? {};
  const found = spaces().find((s) => s.id === p.space);
  if (found) return found;
  if (p.space !== undefined) return undefined; // 指定了但已消失，不能误伤别的 space
  if (p.folder) return { folder: p.folder, machine: p.machine ?? null, name: "" };
  return this.action === "new" ? spaces().find((s) => s.active) : undefined;
}
```

`close()` 要防御 props 为空：

```js
close() {
  const id = props()?.overlay;
  if (id) closeOverlay(id);
}
```

#### 4.3 读取分支

```js
async function readBranches(repo, on) {
  const [refs, remotes, trees, head] = await Promise.all([
    git(repo.main, ["for-each-ref", "--format=%(refname)%09%(committerdate:unix)%09%(symref)%09%(upstream:short)%09%(upstream:track)", "refs/heads", "refs/remotes"], on),
    git(repo.main, ["remote"], on),
    git(repo.main, ["worktree", "list", "--porcelain"], on),
    git(repo.top, ["symbolic-ref", "-q", "--short", "HEAD"], on),
  ]);
  // 解析规则：
  // - %(symref) 非空的行跳过（origin/HEAD 等）
  // - refs/heads/<name> → 本地分支，记录 at、upstream、ahead/behind
  //   ahead  = /ahead (\d+)/ 匹配 %(upstream:track)
  //   behind = /behind (\d+)/ 匹配 %(upstream:track)
  // - refs/remotes/<remote>/<name> → 远程分支；远程名从 `git remote` 的输出里
  //   按最长前缀剥离（远程名可能含斜杠）
  // - 本地已有同名分支时，远程同名行不出现（本地优先）
  // - 多远程同名分支保留多行，key 用 "<remote>/<name>"
  // - worktree list 解析出 branch → path 的 in-use 映射
}
```

行模型：

```js
{ key, name, local?: true, remote?: "origin", at, ahead?, behind?, upstream? }
```

`key` 用于刷新后恢复选中：本地是分支名，远程是 `origin/<name>`，Create 行是 `create:<输入>`。

#### 4.4 模糊过滤与排序

```js
function fuzzyScore(query, name) {
  const q = query.toLowerCase();
  const n = name.toLowerCase();
  let qi = 0, score = 0, run = 0, last = -2;
  for (let i = 0; i < n.length && qi < q.length; i++) {
    if (n[i] !== q[qi]) continue;
    score += 1;
    if (i === last + 1) { run += 1; score += run * 2; } else run = 0;
    if (i === 0 || "/-_.".includes(n[i - 1])) score += 4;
    last = i; qi += 1;
  }
  if (qi < q.length) return null;
  return score + (n.startsWith(q) ? 10 : 0) - name.length * 0.01;
}
```

排序：

- 空查询：`in use` 行置顶，其余按最近提交时间倒序。
- 有查询：精确同名加 1000 分；否则按 fuzzy 分降序，同分按提交时间。
- 有精确同名（本地或远程）时不显示 Create 行；否则 Create 行置顶并默认选中（`at = 0`）。

#### 4.5 Enter 的处理（重要）

- **只在一个地方执行 Enter**：`InputState.on("submit")`。根节点 `on_key_down` 只在输入框未聚焦时处理 Enter，其他情况只管 `escape`/`↑`/`↓`。否则会双触发。
- 输入变化时：`at = text.trim() ? 0 : null`。
- 提交逻辑：

```js
submit(cx) {
  if (this.busy) return;
  if (this.opening) { /* 原逻辑：打开高亮的 checkout */ return; }
  if (this.action === "remove") return this.go(cx);
  if (!this.repo || this.branchState !== "ready") return;

  const row = this.at === null ? null : this.current(); // current() 按 items() 和 at 取行
  if (!row) {
    if (!this.text.trim()) { this.hint = "Type a branch name."; cx.notify(); }
    return;
  }
  if (row.kind === "create") return this.createFrom(cx, row.name);
  if (row.local) {
    const where = this.inUse.get(row.name);
    if (where) return this.jump(where);
    return this.createFrom(cx, row.name, { local: true });
  }
  if (row.remote) return this.createFrom(cx, row.name, { remote: row.remote });
}
```

`jump(where)`：关闭对话框，用现有 `spaceOf(where.path, this.checkouts, this.on, spaces(), panes())` 找到 space 就 `space.select`，否则 `space.new({folder: where.path, machine})`。

#### 4.6 创建命令（核心修复）

```js
async create(target) {
  const branch = (target.name ?? this.text).trim();
  if (!branch) return "Type a branch name.";
  const path = `${this.root}/${this.repo.name}/${slug(branch)}`;
  const add = target.local
    ? ["worktree", "add", path, branch]
    : target.remote
      ? ["worktree", "add", "--track", "-b", branch, path, `${target.remote}/${branch}`]
      : ["worktree", "add", "-b", branch, path, "HEAD"];
  const r = await git(this.repo.top, add, this.on, 600_000);
  if (!r.ok) return r.err || "git worktree add failed.";
  const p = props() ?? {};
  run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
  return "";
}
```

`--track` 已验证会把本地新分支的 upstream 设为 `origin/<branch>`，从而与远程同步。**不能用原来的 `-b <branch> HEAD`** 处理远程独有分支。

#### 4.7 Fetch

```js
git(this.repo.main, ["fetch", "--all", "--prune", "--quiet", "--no-tags"], this.on, 30_000);
```

- 按钮点击时 `cx.stop_propagation()`，避免触发表单提交。
- 无论 fetch 成功与否，都重新 `readBranches`（失败的远程不影响已更新的其他远程）。
- 失败时显示 stderr 第一行；成功后设置 `fetchedAt` 显示 `Updated`。
- fetch 完成后 `this.input.focus()` 把键盘还给输入框。
- 按钮只在存在 remote 时显示。

#### 4.8 渲染

- 根：`v_flex().id("worktree").track_focus(this.handle).on_key_down(...).size_full().p(16).gap(10).bg(theme().popover).text_size(13)`。
- 列表容器：`div().relative().flex_1().min_h(0)`，内部 `v_flex().id("wt-list").size_full().overflow_y_scroll().track_scroll(this.scroll)`，叠加 `Scrollbar.vertical("wt-list").absolute().inset_0()`。
- 行渲染见"目标行为"；Create 行文字用 accent 色，`+` 前缀。
- 错误（分支读取、fetch、创建）用 `theme().blocked` 红色显示在列表下方。
- 输入框样式：高 34，`px(10)`，圆角 6，1px 边框，聚焦时边框 `theme().accent`。
- 底部提示见上。

#### 4.9 状态

- `branchState`: `"loading" | "ready" | "error"`。未 ready 时 `items()` 返回空，防止在远程信息还没读到时误按旧逻辑创建。
- `at` 初始为 `null`（除 Open 对话框保持 0）；`InputState` 在挂载时会触发一次 `change`，所以空文本会自然把 `at` 置回 `null`。
- `ScrollHandle` 在 `init` 创建，`track_scroll` 到列表，`scroll_to_item(at)` 保持选中可见。
- 列表最多渲染 300 行（`CAP`），↑↓ 移动范围也按这一上限裁剪。

## 边界情况

- 仓库没有提交：分支列表可能为空；Create 会由 git 报错并显示。可选改进：提前检测并禁用 Create（本实现未做）。
- detached HEAD：Create 行显示 `from HEAD (detached)`，创建行为不变。
- 已被其他 worktree 检出的分支：显示 `in use · <space>`，Enter 跳转，不让 git 报错。
- 多个 remote 有同名分支：分行显示，各自带远程名徽标，Enter 使用该远程。
- 本地与远程同名：本地行优先，远程行不出现。
- 远程引用只在 fetch 后更新；这正是手动 Fetch 按钮存在的原因。
- `slug` 会把 `/` 等字符替换成 `-`，`a/b` 与 `a-b` 可能落到同一目录；路径被占用时显示 git 错误。
- 远程机器：所有 git 调用带 `on: space.machine`；路径分隔符按现有 `tilde`/`root` 逻辑处理。
- `herdr-app check` 会打印 `a reload stranded script tasks...` 警告，内置 `worktree` 同样有，属正常现象。

## 验收

```sh
herdr-app check ~/.config/herdr-app/mods/worktree-pro
herdr-app do mod.open --name worktree-pro
herdr-app shot /tmp/worktree-pro.png   # 检查布局、徽标、计数
```

人工检查清单：

1. 空白输入：列表显示分支、不预选；按 ↓ 选中后 Enter 能跳转或检出（不再无反应）。
2. 远程独有分支：用 ↑↓ 选中或直接输入精确名，Enter 后新 worktree 的本地分支 upstream 指向远程（`git -C <path> rev-parse --abbrev-ref @{u}`）。
3. 已被检出的分支：Enter 跳到已有 space。
4. 新分支名：首行出现 `Create branch ...`，Enter 从当前 HEAD 创建。
5. Fetch：断网/错误时行内报错；成功后远程列表刷新、显示 `Updated`。
6. 顶部标题右侧没有分支数量；数量只在输入框下方出现一次。
7. Open / Remove 从旧入口打开时行为与内置版一致（本次未改这两个流程）。

## 容易踩的坑

- 不要直接修改 `mods/worktree/`：会被 Herdr 还原。
- `props()` 在 `mod.open` 下可能为 `null`，所有访问都要 `props() ?? {}` 或 `?.`。
- Enter 不要同时在 `InputState.on("submit")` 和根节点 `on_key_down` 处理，否则会执行两次或互相覆盖。
- 输入框失焦时 Enter 走根节点；聚焦时走 submit，两条路径都要调用同一个 `submit()`。
- `mod.open` 的 overlay 尺寸来自 `mod.json` 的 `overlay`；不设的话对话框尺寸不可控。
- 快捷键用对象形式 `{command, args}` 更稳；`mod.open` 的参数名是 `name`。
- 远程名不能简单地用第一个 `/` 切分（远程名本身可能含斜杠），要从 `git remote` 列表按最长前缀匹配。
- `%(upstream:track)` 形如 `[ahead 2, behind 1]`，用正则取数字；`[gone]` 时按 0 处理。
- 不要在渲染里逐次调用 git；过滤只在内存中做。
- 不要用 `setTimeout`/`setInterval`；用 `cx.timer`、`cx.spawn`、`.frames()`、`.spin()`。
- `track_scroll` 与 `ScrollHandle` 只对普通滚动区域/虚拟列表有效，`list`/`uniform_list` 不适用。
