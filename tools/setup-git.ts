/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Run by `npm install` (the "prepare" script): makes `git pull`, `checkout`, `switch` and `reset` of this clone also
 * check out the MuseScore submodule at the commit the branch records, so that it cannot stay at an older reference
 * version. A repository cannot ship its own git config, therefore it is set here in the clone's .git/config.
 * `git fetch` (and pull) fetches the submodule only when the fetched commits move it (submodule.recurse alone would
 * fetch the large MuseScore repository every time); `git push` does not recurse: nothing to push to upstream MuseScore.
 */
import { execFileSync } from "node:child_process";

function git(...args: string[]): string {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

try {
    git("rev-parse", "--git-dir");
} catch {
    process.exit(0); // not a git checkout (e.g. a source tarball): nothing to configure
}

git("config", "submodule.recurse", "true");
git("config", "fetch.recurseSubmodules", "on-demand");
git("config", "push.recurseSubmodules", "no");
