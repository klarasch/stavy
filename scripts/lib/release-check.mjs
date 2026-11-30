// Release integrity helpers (used by release.mjs; not shipped to adopters).
import { createHash } from "node:crypto"
import { lstatSync, readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"

/** Paths (relative to `root`) of every symlink under it. A release must contain none. */
export function findSymlinks(root) {
  const out = []
  const go = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      if (st.isSymbolicLink()) out.push(relative(root, p))
      else if (st.isDirectory()) go(p)
    }
  }
  go(root)
  return out.sort()
}

/** `<sha256>  <name>\n`, the format `shasum -a 256 -c` reads. */
export const checksumLine = (file, name) => `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${name}\n`

/** Release notes ending with how to verify the download. */
export function verifyBlock({ version, hash, nightly, repo = "klarasch/stavy" }) {
  const tag = nightly ? "nightly" : `v${version.replace(/^v/, "")}`
  const base = `https://github.com/${repo}/releases/download/${tag}`
  return [
    "",
    "## Verify the download",
    "",
    `SHA-256 of \`stavy.tgz\`: \`${hash}\``,
    "",
    "```bash",
    "# run these in the folder that holds your repo, not inside the repo",
    `curl -fLO ${base}/stavy.tgz`,
    `curl -fLO ${base}/stavy.tgz.sha256`,
    "shasum -a 256 -c stavy.tgz.sha256   # must print: stavy.tgz: OK",
    "tar -tzf stavy.tgz | grep -E '(^/|\\.\\./)' && echo 'UNSAFE ARCHIVE' || echo 'paths ok'",
    "mkdir stavy-x && tar -xzf stavy.tgz -C stavy-x --no-same-owner",
    "```",
    "",
    nightly ? "A nightly is for testing only and is replaced every night: compare the hash with the one on this page, not with a copy you got earlier." : "Compare the hash above with one you got another way (this page in a browser, or a message from the maintainer).",
    "",
  ].join("\n")
}
