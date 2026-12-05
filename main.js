// Worktree dialog: { space, action: "new" | "open" | "remove" } or
// { folder, machine } for a repo without a space; optional { branch, tab, argv }.
// Opened with no props (command palette, a key): the active space and its first
// terminal's folder, action "new".
//
// New lists branches, filtered by typing, with a manual Fetch. A remote-only
// branch is checked out with --track instead of branching from HEAD; a branch
// already checked out somewhere jumps to that space.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, ScrollHandle } from "gpui-base";
import { run, props, closeOverlay, theme, spaces, panes, terminals, exec, home, appHome, readTextFile } from "herdr";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// The mod owns this preference; paths belong to the space's machine, not the app.
async function root(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) throw new Error("worktrees.directory must be a non-empty path.");
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  return path.replace(/\/+$/, "");
}
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  // Hash the original name so symbol-only branches do not share a folder.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};
const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};

// Subsequence match (fzf-like), case-insensitive. Higher is better; null: no match.
function fuzzyScore(query, name) {
  const q = query.toLowerCase();
  const n = name.toLowerCase();
  let qi = 0, score = 0, run = 0, last = -2;
  for (let i = 0; i < n.length && qi < q.length; i++) {
    if (n[i] !== q[qi]) continue;
    score += 1;
    if (i === last + 1) { run += 1; score += run * 2; } else run = 0;
    if (i === 0 || "/-_.".includes(n[i - 1])) score += 4; // word start
    last = i; qi += 1;
  }
  if (qi < q.length) return null;
  return score + (n.startsWith(q) ? 10 : 0) - name.length * 0.01;
}

// Every checkout of a repo (`git worktree list`), the main one first, then
// the most recently committed: { path, branch, main, at }.
async function checkouts(repo, on) {
  const [list, refs] = await Promise.all([
    git(repo.main, ["worktree", "list", "--porcelain"], on),
    git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on),
  ]);
  if (!list.ok) throw new Error(list.err || "git worktree list failed.");
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

// A checkout's branch -> where it lives, for "in use" rows.
async function worktreeList(repo, on) {
  const r = await git(repo.main, ["worktree", "list", "--porcelain"], on);
  if (!r.ok) return [];
  const out = [];
  for (const block of r.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0 });
  }
  return out;
}

// Local branches, remote-only branches, what's checked out, and the branch
// HEAD points at. Remote refs are what the last fetch saw.
async function readBranches(repo, on) {
  const [refs, remotes, trees, head] = await Promise.all([
    git(repo.main, ["for-each-ref", "--format=%(refname)%09%(committerdate:unix)%09%(symref)%09%(upstream:short)%09%(upstream:track)", "refs/heads", "refs/remotes"], on),
    git(repo.main, ["remote"], on),
    worktreeList(repo, on),
    git(repo.top, ["symbolic-ref", "-q", "--short", "HEAD"], on),
  ]);
  if (!refs.ok) throw new Error(refs.err || "git for-each-ref failed.");
  const remoteNames = (remotes.ok ? remotes.out.split("\n") : []).map((s) => s.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const local = [];
  const remote = [];
  for (const line of refs.out.split("\n")) {
    if (!line) continue;
    const [ref, at, symref, upstream, track] = line.split("\t");
    if (symref) continue; // origin/HEAD and other symbolic refs
    const when = Number(at) || 0;
    if (ref.startsWith("refs/heads/")) {
      const name = ref.slice("refs/heads/".length);
      local.push({
        key: name, name, local: true, at: when, upstream: upstream || null,
        ahead: Number(/ahead (\d+)/.exec(track ?? "")?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track ?? "")?.[1] ?? 0),
      });
    } else if (ref.startsWith("refs/remotes/")) {
      const rest = ref.slice("refs/remotes/".length);
      const remoteName = remoteNames.find((n) => rest.startsWith(n + "/"));
      if (!remoteName) continue;
      const name = rest.slice(remoteName.length + 1);
      if (name === "HEAD") continue;
      remote.push({ key: `${remoteName}/${name}`, name, remote: remoteName, at: when });
    }
  }
  // A local branch wins over a remote one with the same name.
  const taken = new Set(local.map((r) => r.name));
  const remoteOnly = remote.filter((r) => !taken.has(r.name));
  const inUse = new Map();
  for (const c of trees) if (c.branch) inUse.set(c.branch, c);
  return { local, remoteOnly, inUse, checkouts: trees, head: head.ok ? head.out : null, hasRemote: remoteNames.length > 0 };
}

// The space showing a checkout: its first terminal is in it (the deepest checkout wins).
function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

// The submodule repos git keeps for a checkout (nested ones too, checked out
// or not): { name, dir, pinned }. `config` is the args that read its
// .gitmodules; `pinned` is the commit its parent records ("" if none).
async function modules(gitDir, config, on, out = [], parent = "") {
  const keys = await git(gitDir, ["--git-dir", gitDir, "config", ...config, "-z", "--get-regexp", "^submodule\\..*\\.path$"], on);
  if (!keys.ok) return out; // no .gitmodules, or no submodules in it
  // -z: "key\nvalue" records ended by NUL, so names and paths may hold spaces.
  for (const record of keys.out.split("\0").filter(Boolean)) {
    const at = record.indexOf("\n");
    const name = record.slice("submodule.".length, at - ".path".length);
    const dir = `${gitDir}/modules/${name}`;
    if (!(await git(gitDir, ["--git-dir", dir, "rev-parse", "--git-dir"], on)).ok) continue; // never checked out
    const pinned = await git(gitDir, ["--git-dir", gitDir, "rev-parse", `HEAD:${record.slice(at + 1)}`], on);
    // Names are only unique within their parent: nested ones carry its name.
    out.push({ name: parent + name, dir, pinned: pinned.ok ? pinned.out : "" });
    if ((await git(gitDir, ["--git-dir", dir, "cat-file", "-e", "HEAD:.gitmodules"], on)).ok) await modules(dir, ["--blob", "HEAD:.gitmodules"], on, out, `${parent + name}/`);
  }
  return out;
}

// The worktree's submodules, and the names of those with commits that exist
// nowhere else: not on a remote, and not the commit the parent pins (git
// fetches that by hash, so it is often on no remote branch here).
async function submodules(top, on) {
  const gitDir = await git(top, ["rev-parse", "--absolute-git-dir"], on);
  if (!gitDir.ok) throw new Error(gitDir.err || "git rev-parse failed.");
  const mods = await modules(gitDir.out, ["--file", `${top}/.gitmodules`], on);
  const unpushed = [];
  for (const m of mods) {
    const local = await git(gitDir.out, ["--git-dir", m.dir, "rev-list", "-n1", "--all", "--not", "--remotes", ...(m.pinned ? [m.pinned] : [])], on);
    if (!local.ok) throw new Error(local.err || `Couldn't check submodule ${m.name}.`);
    if (local.out) unpushed.push(m.name);
  }
  return { mods, unpushed };
}

// The repo a folder belongs to: its main checkout and name, and whether
// the folder is itself a linked worktree. null outside git.
async function repoOf(folder, on) {
  const [top, common] = await Promise.all([
    git(folder, ["rev-parse", "--show-toplevel"], on),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
  ]);
  if (!top.ok) {
    if (/^fatal: not a git repository\b/i.test(top.err)) return null;
    throw new Error(top.err || "git rev-parse --show-toplevel failed.");
  }
  if (!common.ok) throw new Error(common.err || "git rev-parse --git-common-dir failed.");
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  // A bare repo hidden beside its worktrees (<project>/.bare) is named after its project.
  const parts = main.split("/"), name = parts.at(-1) === ".bare" ? parts.at(-2) : parts.at(-1);
  return { top: top.out, main, name, linked: main !== top.out };
}

const CAP = 300; // rows drawn; big repos stay smooth

export default class Worktree extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.action = p.action ?? "new";
    this.on = this.space()?.machine;
    this.userHome = this.on ? null : home();
    this.opening = this.action === "open";
    this.text = p.branch ?? "";
    this.list = undefined; // open: the checkouts, once read
    this.at = this.opening ? 0 : null; // no row highlighted until something is typed
    this.branchState = "loading"; // loading | ready | error
    this.local = [];
    this.remoteOnly = [];
    this.checkouts = [];
    this.inUse = new Map();
    this.hasRemote = false;
    this.head = null;
    this.branchError = "";
    this.fetching = false;
    this.fetchError = "";
    this.fetchedAt = null;
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ value: this.text, placeholder: this.opening ? "filter worktrees" : "branch name or filter" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = ""; this.hint = ""; this.at = this.text.trim() ? 0 : null; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus(); // the root is mounted from the first frame: keep the keyboard here while loading
    if (this.action !== "remove") this.input.focus();
    this.busy = false;
    this.error = "";
    this.hint = "";
    this.repo = undefined; // undefined: looking, null: not in git
    this.dirty = false;
    this.unpushed = [];
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        if (this.action === "new") this.root = await root(this.userHome);
        this.folder = p.folder || place(this.space()) || this.userHome;
        // The repo is set last: Enter does nothing until the warnings it consents to are known.
        const repo = await repoOf(this.folder, this.on);
        if (repo && this.action === "remove") {
          this.dirty = (await git(repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on)).out !== "";
          this.unpushed = (await submodules(repo.top, this.on)).unpushed;
        }
        if (repo && this.opening) this.list = await checkouts(repo, this.on);
        this.repo = repo;
        cx.notify();
        // The list (and with it the filter input) only mounts once loading is
        // done, so the keyboard must move there now — a focus call made while
        // loading lands on nothing and the dialog stays keyboard-dead.
        this.handle.focus();
        if (this.action !== "remove") cx.timer.after(100, () => this.input.focus());
        if (repo && this.action === "new") await this.loadBranches(cx);
        if (p.branch && repo && this.action === "new") await this.workNamed(cx, p.branch);
      } catch (error) { this.repo = null; this.error = String(error); cx.notify(); }
    });
  }

  space() {
    const p = props() ?? {};
    const found = spaces().find((s) => s.id === p.space);
    if (found) return found;
    if (p.space !== undefined) return undefined; // a named space is gone
    if (p.folder) return { folder: p.folder, machine: p.machine ?? null, name: "" };
    // Opened by command or key: follow the shown space.
    return this.action === "new" ? spaces().find((s) => s.active) : undefined;
  }

  close() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  // The rows Enter can act on: matching branches, plus a Create row when the
  // text is not an exact branch name.
  items() {
    if (this.branchState !== "ready") return [];
    const q = this.text.trim();
    const all = [...this.local, ...this.remoteOnly];
    const inUse = (r) => Boolean(this.inUse.get(r.name));
    if (!q) {
      return all.sort((a, b) => (Number(inUse(b)) - Number(inUse(a))) || (b.at - a.at) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }
    const scored = [];
    for (const r of all) {
      const s = fuzzyScore(q, r.name);
      if (s !== null) scored.push({ r, s: r.name === q ? s + 1000 : s });
    }
    scored.sort((a, b) => b.s - a.s || b.r.at - a.r.at || (a.r.name < b.r.name ? -1 : 1));
    const rows = scored.map((x) => x.r);
    if (rows.some((r) => r.name === q)) return rows; // exact local or remote row
    return [{ kind: "create", key: `create:${q}`, name: q }, ...rows];
  }

  current() {
    const rows = this.items();
    if (!rows.length) return null;
    return rows[Math.max(0, Math.min(this.at ?? 0, rows.length - 1))];
  }

  selectedKey() {
    const row = this.items()[this.at ?? -1];
    return row?.key ?? null;
  }

  apply(data) {
    const prev = this.selectedKey();
    this.local = data.local;
    this.remoteOnly = data.remoteOnly;
    this.inUse = data.inUse;
    this.checkouts = data.checkouts;
    this.head = data.head;
    this.hasRemote = data.hasRemote;
    this.branchState = "ready";
    if (prev) {
      const index = this.items().findIndex((row) => row.key === prev);
      this.at = index >= 0 ? index : this.text.trim() ? 0 : null;
    } else if (this.at === null && this.text.trim()) {
      this.at = 0;
    }
  }

  async loadBranches(cx) {
    try {
      this.apply(await readBranches(this.repo, this.on));
      this.branchError = "";
    } catch (error) {
      this.branchState = "error";
      this.branchError = String(error).split("\n")[0];
    }
    cx.notify();
  }

  reveal() {
    const rows = this.items();
    if (!rows.length || this.at === null) return;
    this.scroll.scroll_to_item(Math.min(this.at, CAP - 1));
  }

  submit(cx) {
    if (this.busy) return;
    if (this.opening) {
      const checkout = this.shown()[this.at ?? 0];
      if (checkout) this.open(checkout);
      return;
    }
    if (this.action === "remove") return this.go(cx);
    if (!this.repo || this.branchState !== "ready") return;
    // An empty field can still act on the row picked with ↑↓.
    const row = this.at === null ? null : this.current();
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

  createFrom(cx, name, target = {}) {
    cx.spawn(async (cx) => this.work(cx, { name, ...target }));
  }

  go(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => this.work(cx, { remove: true }));
  }

  async work(cx, target) {
    const remove = target.remove === true;
    if (this.busy || !this.repo || (remove && !this.repo.linked)) return;
    this.busy = true;
    this.error = "";
    this.hint = "";
    cx.notify();
    try { this.error = remove ? await this.remove(cx) : await this.create(target); }
    catch (error) { this.error = String(error); }
    this.busy = false;
    if (!this.error) this.close();
    cx.notify();
  }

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
    // Leave spaces unnamed so they follow the checkout folder and nest under the repo.
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  // A branch name given by a caller, resolved against what exists.
  async workNamed(cx, branch) {
    const q = branch.trim();
    if (!q) return;
    const local = this.local.find((r) => r.name === q);
    const remote = this.remoteOnly.find((r) => r.name === q);
    const where = local ? this.inUse.get(q) : null;
    if (where) return this.jump(where);
    return this.createFrom(cx, q, local ? { local: true } : remote ? { remote: remote.remote } : {});
  }

  jump(where) {
    this.close();
    const s = spaceOf(where.path, this.checkouts, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: where.path, machine: this.on ?? "" });
  }

  fetchNow(cx) {
    if (this.fetching || !this.repo) return;
    this.fetching = true;
    this.fetchError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      let refreshed = false;
      try {
        const r = await git(this.repo.main, ["fetch", "--all", "--prune", "--quiet", "--no-tags"], this.on, 30_000);
        if (!r.ok) this.fetchError = (r.err || "git fetch failed.").split("\n")[0];
      } catch (error) { this.fetchError = String(error).split("\n")[0]; }
      // Even a failed fetch can have updated some remotes.
      try { this.apply(await readBranches(this.repo, this.on)); this.branchError = ""; refreshed = true; }
      catch (error) { if (!this.fetchError) this.fetchError = String(error).split("\n")[0]; }
      if (refreshed) this.fetchedAt = Date.now();
      this.fetching = false;
      this.input.focus();
      cx.notify();
    });
  }

  shown() {
    const f = this.text.trim().toLowerCase();
    return (this.list ?? []).filter((c) => !f || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(f));
  }

  open(c) {
    if (!c) return;
    this.close();
    const s = spaceOf(c.path, this.list, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: c.path, machine: this.on ?? "" });
  }

  async remove(cx) {
    const s = this.space();
    const status = await git(this.repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on);
    if (!status.ok) return status.err || "git status failed.";
    // git refuses a worktree with submodules unless forced, because their
    // history goes with it. The popup already showed what's at risk; only
    // risk that appeared since it opened gets one more warning.
    const { mods, unpushed } = await submodules(this.repo.top, this.on);
    const changed = (status.out && !this.dirty) || unpushed.some((name) => !this.unpushed.includes(name));
    this.dirty ||= status.out !== "";
    this.unpushed = [...new Set([...this.unpushed, ...unpushed])];
    if (changed) return "It changed since this opened. Enter again removes it anyway.";
    const list = await git(this.repo.main, ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], this.on);
    if (!list.ok) return list.err || "git worktree list failed.";
    const checkout = list.out.split(/\n\n+/).map((record) => record.split("\n"))
      .find(([path]) => path === `worktree ${this.repo.top}`);
    const lock = checkout?.find((field) => field === "locked" || field.startsWith("locked "));
    if (lock) return lock === "locked" ? "This worktree is locked." : `This worktree is locked: ${lock.slice(7)}`;

    if (s?.id) {
      const tabs = new Set(s.tabs.map((tab) => tab.id));
      this.closingTerminals = new Set(panes().filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
      run("space.close", { id: s.id, confirmed: true });
    }
    // Closing the space queues the kills. Wait for its programs to stop writing.
    const deadline = Date.now() + 10_000;
    while (this.closingTerminals?.size && terminals().some((t) => t.state === "live" && this.closingTerminals.has(t.address))) {
      if (Date.now() >= deadline) return "The space's terminals haven't stopped yet. Press Enter to check again.";
      await cx.sleep(50);
    }
    const force = this.dirty || mods.length > 0;
    const r = await git(this.repo.main, ["worktree", "remove", ...(force ? ["--force"] : []), this.repo.top], this.on, 600_000);
    if (!r.ok) return r.err || "git worktree remove failed.";
    return "";
  }

  key(e, cx) {
    if (e.key === "escape") return this.close();
    // With the input focused its own submit handles Enter; this covers the
    // keyboard being on the dialog instead (after a click on the list).
    if (e.key === "enter" && !this.inputFocused) {
      cx.stop_propagation();
      return this.submit(cx);
    }
    if (this.opening) {
      const n = this.shown().length;
      if ((e.key === "down" || e.key === "up") && n) {
        const cur = this.at ?? (e.key === "down" ? -1 : 0);
        this.at = e.key === "down" ? (cur + 1) % n : (cur - 1 + n) % n;
      } else return;
      cx.stop_propagation();
      return cx.notify();
    }
    if (this.action === "remove") return;
    if (e.key !== "down" && e.key !== "up") return;
    const n = Math.min(this.items().length, CAP);
    if (!n) return;
    const cur = this.at ?? (e.key === "down" ? -1 : 0);
    this.at = e.key === "down" ? (cur + 1) % n : (cur - 1 + n) % n;
    this.hint = "";
    this.reveal();
    cx.stop_propagation();
    cx.notify();
  }

  row(t, item, i) {
    const active = i === this.at;
    const base = h_flex().id(`wt-${i}`).flex_none().h(34).px(10).gap(8).items_center().rounded(6).cursor_pointer()
      .when(active, (el) => el.bg(t.selected))
      .when(!active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { this.at = i; this.submit(cx); });
    if (item.kind === "create") {
      return base
        .child(div().text_color(t.accent).child("+"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.accent)
          .child(`Create branch "${item.name}" from ${this.head ?? "HEAD (detached)"}`));
    }
    const where = this.inUse.get(item.name);
    const space = where ? spaceOf(where.path, this.checkouts, this.on, spaces(), panes()) : null;
    const ahead = !where && item.local && (item.ahead || item.behind)
      ? `${item.ahead ? `↑${item.ahead}` : ""}${item.behind ? ` ↓${item.behind}` : ""}`.trim()
      : "";
    return base
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(item.name))
      .when(Boolean(item.remote), (el) => el.child(
        h_flex().flex_none().h(18).px(6).items_center().rounded(4).bg(t.accent)
          .child(div().text_size(10.5).text_color(t.accent_foreground).child(item.remote)),
      ))
      .when(Boolean(where), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child(space ? `in use · ${space.name}` : "in use")))
      .when(Boolean(ahead), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ahead)))
      .when(item.at > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(item.at))));
  }

  renderNew(t) {
    const r = this.repo;
    const all = this.items();
    if (this.at !== null && this.at >= Math.min(all.length, CAP)) this.at = all.length ? Math.min(all.length, CAP) - 1 : null;
    const rows = all.slice(0, CAP);
    const ready = this.branchState === "ready";
    const total = this.local.length + this.remoteOnly.length;
    const matched = all.filter((row) => row.kind !== "create").length;
    const count = this.text.trim() && ready ? `${matched}/${total} branches` : `${total} branches`;
    const fetching = this.fetching;
    return v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(`New worktree${r ? ` of ${r.name}` : ""}`))
      .when(r === undefined, (el) => el.child(div().text_color(t.muted).child("\u2026")))
      .when(r === null && !this.error, (el) => el.child(div().text_color(t.muted).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .when(Boolean(r), (el) =>
        el
          .child(div().text_color(t.muted).child(`A new space on a checkout in ${tilde(this.root, this.userHome ?? "")}/${r.name}/. Existing branches are checked out; a remote-only branch tracks its remote.`))
          .child(Input.new(this.input).h(34).px(10).items_center().rounded(6).border(1).border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
          .child(
            h_flex().items_center().gap(8).h(22)
              .child(div().text_size(11).text_color(t.dim).child(this.branchState === "loading" ? "Reading branches\u2026" : this.branchState === "error" ? "Could not read branches" : count))
              .child(div().flex_1())
              .when(this.fetchedAt !== null, (el) => el.child(div().text_size(11).text_color(t.dim).child("Updated")))
              .when(this.hasRemote, (el) => el.child(
                h_flex().id("wt-fetch").h(22).px(8).gap(5).items_center().rounded(5).cursor_pointer()
                  .when(!fetching, (btn) => btn.hover((s) => s.bg(t.hover)))
                  .on_click((_e, cx) => { cx.stop_propagation(); this.fetchNow(cx); })
                  .when(fetching, (btn) => btn.child(div().text_size(11).text_color(t.dim).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
                  .child(div().text_size(11).text_color(fetching ? t.dim : t.muted).child(fetching ? "Fetching\u2026" : "↻ Fetch")),
              )),
          )
          .child(
            div().relative().flex_1().min_h(0)
              .child(
                v_flex().id("wt-list").size_full().overflow_y_scroll().track_scroll(this.scroll)
                  .children(rows.map((item, i) => this.row(t, item, i)))
                  .when(this.branchState === "loading", (el) => el.child(div().p(10).text_color(t.dim).child("\u2026")))
                  .when(ready && rows.length === 0, (el) => el.child(div().p(10).text_color(t.dim).child("No matching branches."))),
              )
              .child(Scrollbar.vertical("wt-list").absolute().inset_0()),
          ),
      )
      .when(Boolean(this.branchError), (el) => el.child(div().text_color(t.blocked).child(this.branchError)))
      .when(Boolean(this.fetchError), (el) => el.child(div().text_color(t.blocked).child(this.fetchError)))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .text_size(11)
          .text_color(t.dim)
          .gap(6)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "working\u2026" : this.hint ? this.hint : !this.text.trim() ? (this.at === null ? "Type a branch name \u00b7 \u2191\u2193 browse \u00b7 esc close" : "\u2191\u2193 choose \u00b7 \u21b5 check out or open \u00b7 esc close") : "\u2191\u2193 choose \u00b7 \u21b5 create or check out \u00b7 esc close"),
      );
  }

  renderOpen(t) {
    const r = this.repo;
    const rows = this.shown();
    const all = this.list ?? [];
    const spaceList = spaces();
    const paneList = panes();
    const row = (c, i) => {
      const on = i === this.at;
      const there = spaceOf(c.path, all, this.on, spaceList, paneList);
      return v_flex()
        .id(`wt-${i}`)
        .flex_none()
        .h(44)
        .px(10)
        .justify_center()
        .rounded(7)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click(() => this.open(c))
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.branch ?? "detached"))
            .when(c.main, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("main checkout")))
            .when(Boolean(there), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("open")))
            .when(!there && c.at > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(c.at)))),
        )
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(tilde(c.path, this.userHome ?? "")));
    };
    const count = rows.length === all.length ? `${all.length} checkouts` : `${rows.length}/${all.length} checkouts`;
    return v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().child(div().flex_1().font_semibold().text_color(t.foreground).child(`Open worktree${r ? ` of ${r.name}` : ""}`)).child(div().text_size(11).text_color(t.dim).child(r ? count : "")))
      .when(r === undefined || (r && this.list === undefined), (el) => el.child(div().text_color(t.muted).child("\u2026")))
      .when(r === null && !this.error, (el) => el.child(div().text_color(t.muted).child(`${this.folder ? tilde(this.folder, this.userHome ?? "") : "This folder"} is not in a git repository.`)))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .when(Boolean(r && this.list), (el) =>
        el
          .child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1).border_color(this.inputFocused ? t.accent : t.input).bg(t.background).text_color(t.foreground))
          .child(
            div()
              .relative()
              .flex_1()
              .min_h(0)
              .child(
                v_flex()
                  .id("wt-list")
                  .size_full()
                  .overflow_y_scroll()
                  .children(rows.map(row))
                  .when(rows.length === 0, (el) => el.child(div().p(10).text_color(t.dim).child("No matching worktrees."))),
              )
              .child(Scrollbar.vertical("wt-list").absolute().inset_0()),
          ),
      )
      .child(h_flex().justify_end().text_size(11).text_color(t.dim).child("\u2191\u2193 choose \u00b7 \u21b5 open \u00b7 esc close"));
  }

  render(cx) {
    const t = theme();
    if (this.opening) return this.renderOpen(t);
    if (this.action === "new") return this.renderNew(t);
    const remove = this.action === "remove";
    const s = this.space();
    const r = this.repo;
    const title = remove ? `Remove worktree ${s?.name ?? ""}?` : `New worktree${r ? ` of ${r.name}` : ""}`;
    const detail =
      r === undefined
        ? "…"
        : r === null
          ? `${this.folder ? tilde(this.folder, this.userHome) : "This folder"} is not in a git repository.`
          : remove
            ? !r.linked
              ? "This is the repository's main checkout, not a worktree."
              : `Closes the space and deletes ${tilde(r.top, this.userHome)}. The branch stays.`
            : `A new space on a checkout in ${tilde(this.root, this.userHome)}/${r.name}/. A branch that exists is checked out; a new one starts from here.`;
    const blocked = !r || (remove && !r.linked);
    return v_flex()
      .id("worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(title))
      .when(r !== null || !this.error, (el) => el.child(div().text_color(t.muted).child(detail)))
      .when(remove && this.dirty, (el) => el.child(div().text_color(t.blocked).child("It has uncommitted changes: they will be lost.")))
      .when(remove && this.unpushed.length > 0, (el) => el.child(div().text_color(t.blocked).child(`Submodule ${this.unpushed.join(", ")} has commits that aren't pushed anywhere: they will be lost.`)))
      .when(!remove && !blocked, (el) =>
        el.child(
          Input.new(this.input)
            .h(32)
            .px(10)
            .items_center()
            .rounded(6)
            .border(1)
            .border_color(this.inputFocused ? t.accent : t.input)
            .bg(t.background)
            .text_color(t.foreground),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .text_size(11)
          .text_color(t.dim)
          .gap(6)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "working…" : blocked ? "esc close" : remove ? "↵ remove · esc cancel" : "↵ create · esc cancel"),
      );
  }
}
