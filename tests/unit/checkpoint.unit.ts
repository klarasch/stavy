import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { run } from "../../scripts/checkpoint.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { compareStates, label, readCheckpoints, readSnapshots, screenOf } from "../../scripts/lib/checkpoint.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { listPages, readyMap } from "../../scripts/ls.mjs"

const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim()

let repo: string
const snaps = () => join(repo, ".stavy/snapshots")
const content = () => join(repo, "public/stavy-content")
const shot = (key: string, file: string, bytes: string) => {
  mkdirSync(snaps(), { recursive: true })
  writeFileSync(join(snaps(), file), bytes)
  const f = join(snaps(), "index.json")
  const idx = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}
  idx[key] = { file, width: 10, height: 10 }
  writeFileSync(f, JSON.stringify(idx))
}
const cp = (...a: string[]) => run(a, repo)
const commit = (msg: string) => {
  git(repo, "add", "-A")
  git(repo, "commit", "-qm", msg)
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "stavy-cp-"))
  git(repo, "init", "-q")
  git(repo, "config", "user.email", "t@example.com")
  git(repo, "config", "user.name", "T")
  git(repo, "config", "commit.gpgsign", "false")
  git(repo, "config", "tag.gpgsign", "false")
  writeFileSync(join(repo, ".gitignore"), ".stavy/\n")
  mkdirSync(join(repo, "public"), { recursive: true })
  writeFileSync(join(repo, "public/stavy.json"), '{"product":{"name":"T"},"pages":[]}')
  commit("init")
  shot("roles?_state=default", "roles__state=default.webp", "one")
  shot("members?_state=default", "members__state=default.webp", "two")
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe("stavy:checkpoint", () => {
  it("tags the commit, keeps every picture of the first version, and writes the note and facts", () => {
    const out = cp("v1")
    expect(out).toMatch(/2 new/)
    expect(git(repo, "tag", "-l", "stavy/v1")).toBe("stavy/v1")
    const files = readdirNames(content() + "/changes")
    const json = files.find((f) => f.endsWith("-v1.json"))!
    const c = JSON.parse(readFileSync(join(content(), "changes", json), "utf8"))
    expect(c.new).toEqual(["members?_state=default", "roles?_state=default"])
    expect(c.since).toBeNull()
    expect(c.commit).toBe(git(repo, "rev-parse", "HEAD"))
    expect(existsSync(join(content(), "changes", c.states["roles?_state=default"].image))).toBe(true)
    expect(readFileSync(join(content(), "changes", c.note), "utf8")).toContain("## Open questions")
  })

  it("sorts changed / new / removed / same by bytes and keeps only new pictures", () => {
    cp("v1")
    commit("note")
    shot("roles?_state=default", "roles__state=default.webp", "one, edited")
    shot("roles?_state=empty", "roles__state=empty.webp", "three")
    const idx = JSON.parse(readFileSync(join(snaps(), "index.json"), "utf8"))
    delete idx["members?_state=default"]
    writeFileSync(join(snaps(), "index.json"), JSON.stringify(idx))
    shot("keys?_state=default", "keys__state=default.webp", "four")
    const print = cp("--print")
    expect(print).toMatch(/1 changed, 2 new, 1 removed, 0 same/)
    expect(print).toContain("changed: roles/default")
    cp("v2")
    const c = readCheckpoints(content()).list.find((x: { name: string }) => x.name === "v2")
    expect(c.changed).toEqual(["roles?_state=default"])
    expect(c.new).toEqual(["keys?_state=default", "roles?_state=empty"])
    expect(c.removed).toEqual(["members?_state=default"])
    expect(c.since).toBe("v1")
    expect(c.states["roles?_state=default"].image).toContain("-v2/")
  })

  it("an unchanged state points at the version that first kept its picture", () => {
    cp("v1")
    commit("note")
    shot("roles?_state=default", "roles__state=default.webp", "changed")
    cp("v2")
    const { list } = readCheckpoints(content())
    const [v1, v2] = list
    expect(v2.same).toEqual(["members?_state=default"])
    expect(v2.states["members?_state=default"].image).toBe(v1.states["members?_state=default"].image)
  })

  it("lists the log lines since the last checkpoint, and faked ones separately", () => {
    mkdirSync(join(content(), "log"), { recursive: true })
    const day = new Date().toLocaleDateString("sv")
    writeFileSync(join(content(), "log", `${day}.md`), "# Log\n\n- 10:00 / roles / Added list / why: a\n- 10:01 \u00b7 roles \u00b7 Faked: counts \u00b7 why: static\n") // the old separator still reads
    commit("log")
    cp("v1")
    commit("note")
    const f = join(content(), "log", `${day}.md`)
    writeFileSync(f, readFileSync(f, "utf8") + "- 11:00 / roles / Decided: wording / why: b\n")
    expect(cp("--print")).toMatch(/1 log line since/)
    commit("log2")
    shot("roles?_state=default", "roles__state=default.webp", "x")
    cp("v2")
    const note = readFileSync(join(content(), "changes", `${day}-v2.md`), "utf8")
    expect(note).toContain("Decided: wording")
    expect(note).not.toContain("Added list")
    const first = readFileSync(join(content(), "changes", `${day}-v1.md`), "utf8")
    expect(first).toMatch(/## Not real yet\n\n- .*Faked: counts/)
  })

  it("refuses a dirty tree unless --allow-dirty, an existing tag, an existing name, and an unknown ready screen", () => {
    writeFileSync(join(repo, "x.txt"), "x")
    expect(() => cp("v1")).toThrow(/uncommitted/)
    expect(git(repo, "tag", "-l")).toBe("")
    expect(cp("v1", "--allow-dirty")).toMatch(/uncommitted changes are not in the tag/)
    commit("all")
    expect(() => cp("v1")).toThrow(/tag stavy\/v1 already exists/)
    git(repo, "tag", "-d", "stavy/v1")
    expect(() => cp("v1")).toThrow(/already exists/)
    expect(() => cp("v3", "--ready", "nope")).toThrow(/not a screen/)
    expect(git(repo, "tag", "-l", "stavy/v3")).toBe("")
  })

  it("never overwrites a note the designer edited", () => {
    cp("v1")
    const day = new Date().toLocaleDateString("sv")
    const md = join(content(), "changes", `${day}-v1.md`)
    writeFileSync(md, "mine")
    git(repo, "tag", "-d", "stavy/v1")
    rmSync(join(content(), "changes", `${day}-v1.json`))
    expect(() => cp("v1", "--allow-dirty")).toThrow(/never overwrites/)
    expect(readFileSync(md, "utf8")).toBe("mine")
  })

  it("records ready screens in the checkpoint's own file only", () => {
    cp("v1", "--ready", "roles")
    commit("note")
    const day = new Date().toLocaleDateString("sv")
    const md = join(content(), "changes", `${day}-v1.md`)
    const before = readFileSync(md, "utf8")
    cp("--mark-ready", "v1", "members")
    expect(readCheckpoints(content()).list[0].ready).toEqual(["members", "roles"])
    expect(readFileSync(md, "utf8")).toBe(before)
  })

  it("--print --since compares with a named checkpoint and writes nothing", () => {
    cp("v1")
    commit("note")
    shot("roles?_state=default", "roles__state=default.webp", "x")
    const before = readdirNames(join(content(), "changes")).length
    expect(cp("--print", "--since", "v1")).toMatch(/Since v1 .*1 changed/)
    expect(() => cp("--print", "--since", "zzz")).toThrow(/no checkpoint named/)
    expect(readdirNames(join(content(), "changes")).length).toBe(before)
  })

  it("stavy:ls shows ready since, and whether it changed", () => {
    cp("v1", "--ready", "roles")
    const manifest = join(repo, "public/stavy.json")
    const raw = { product: { name: "T" }, pages: [{ id: "roles", url: "/roles" }, { id: "members", url: "/m" }] }
    let rows = listPages(raw, readyMap(manifest, repo))
    expect(rows[0].ready).toEqual({ since: "v1", changed: false })
    expect(rows[1].ready).toBeUndefined()
    shot("roles?_state=default", "roles__state=default.webp", "different")
    rows = listPages(raw, readyMap(manifest, repo))
    expect(rows[0].ready).toEqual({ since: "v1", changed: true })
    expect(listPages(raw)[0]).not.toHaveProperty("ready")
  })
})

describe("helpers", () => {
  it("compares, labels and names screens", () => {
    const r = compareStates({ a: { hash: "1" }, b: { hash: "2" } }, { a: { hash: "1" }, b: { hash: "3" }, c: { hash: "4" } })
    expect(r).toEqual({ changed: ["b"], new: ["c"], removed: [], same: ["a"] })
    expect(label("roles?_state=empty")).toBe("roles/empty")
    expect(screenOf("roles?a=1#v")).toBe("roles")
    expect(readSnapshots).toBeTypeOf("function")
  })
})

function readdirNames(d: string) {
  return execFileSync("ls", [d], { encoding: "utf8" }).split("\n").filter(Boolean)
}

describe("snapshot file names from an index", () => {
  it("only plain .webp/.png names are read; a path in the index is treated as a missing picture", () => {
    const dir = mkdtempSync(join(tmpdir(), "stavy-snapidx-"))
    try {
      const secret = join(dir, "secret.png")
      writeFileSync(secret, "outside")
      mkdirSync(join(dir, "snaps"))
      writeFileSync(join(dir, "snaps/ok.webp"), "pic")
      writeFileSync(join(dir, "snaps/note.txt"), "text")
      writeFileSync(
        join(dir, "snaps/index.json"),
        JSON.stringify({ "a/ok": { file: "ok.webp" }, "b/up": { file: "../secret.png" }, "c/abs": { file: secret }, "d/txt": { file: "note.txt" }, "e/odd": { file: "x y.png" } })
      )
      const { states, missing } = readSnapshots(join(dir, "snaps"))
      expect(Object.keys(states)).toEqual(["a/ok"])
      expect(missing.sort()).toEqual(["b/up", "c/abs", "d/txt", "e/odd"])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
