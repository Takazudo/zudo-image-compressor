import assert from "node:assert/strict";
import { metadata, repo, workflow, greater } from "./policy.mjs";

export function versionOnly(before, after, v) {
  metadata(before, before.version);
  metadata(after, v);
  assert(greater(v, before.version), "Version must advance from source");
  // Preserve conditional export order along with every other field.
  assert.equal(
    JSON.stringify(after),
    JSON.stringify({ ...before, version: v }),
    "Only package.version may change",
  );
}

export function acceptedTree(api, git, pr, sha, v) {
  const pull = api("/pulls/" + pr);
  assert(
    pull.number === Number(pr) &&
      pull.merged &&
      pull.base.ref === "main" &&
      pull.base.repo.full_name === repo &&
      pull.head.repo.full_name === repo &&
      pull.head.ref === "release/v" + v,
  );
  assert.equal(pull.merge_commit_sha, sha);
  const base = git("rev-parse", sha + "^1");
  assert.equal(
    pull.base.sha,
    base,
    "Release must integrate from the tested base",
  );
  const head = api("/commits/" + pull.head.sha);
  assert.equal(head.sha, pull.head.sha);
  assert.equal(
    head.commit.tree.sha,
    git("rev-parse", sha + "^{tree}"),
    "PR head differs from integration",
  );
  const changed = git("diff", "--no-renames", "--name-only", base, sha).split(
    "\n",
  );
  assert(changed.includes("package.json") && changed.includes("CHANGELOG.md"));
  for (const file of changed) {
    assert(
      ["package.json", "CHANGELOG.md", "scripts/release/files.json"].includes(
        file,
      ),
    );
    assert(git("ls-tree", sha, "--", file).startsWith("100644 blob "));
  }
  const at = (commit, path) => git("show", commit + ":" + path);
  versionOnly(
    JSON.parse(at(base, "package.json")),
    JSON.parse(at(sha, "package.json")),
    v,
  );
  const previous = git("ls-tree", base, "--", "CHANGELOG.md")
    ? at(base, "CHANGELOG.md")
    : "# Changelog";
  const changelog = at(sha, "CHANGELOG.md");
  const prefix = "# Changelog\n\n## " + v + "\n\n";
  assert(changelog.startsWith(prefix));
  const history = previous.slice("# Changelog".length).trim();
  assert(previous.startsWith("# Changelog") && changelog.endsWith(history));
  const notes = changelog
    .slice(prefix.length, changelog.length - history.length)
    .trim();
  assert(notes && !/^## /m.test(notes), "Only prepend this release");
  return pull;
}

export function ci(run, event, pull, sha) {
  const push = event === "push";
  assert(
    run &&
      run.event === event &&
      run.path === ".github/workflows/ci.yml" &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      run.head_sha === (push ? sha : pull.head.sha) &&
      run.head_branch === (push ? "main" : pull.head.ref) &&
      run.head_repository.full_name === repo,
    "Missing successful " + event + " CI",
  );
  if (!push) {
    assert(
      run.pull_requests.some(
        (entry) =>
          entry.number === pull.number &&
          ["base", "head"].every(
            (side) =>
              entry[side].ref === pull[side].ref &&
              entry[side].sha === pull[side].sha &&
              entry[side].repo.id === pull[side].repo.id,
          ),
      ),
      "CI must belong to this PR, base and head",
    );
  }
}

// Authenticate a dispatch on a trusted runner. This cannot consume a release.
export function authority(api, id, inputs, sha, event) {
  assert.match(id, /^[1-9]\d*$/);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert(["publish", "resume"].includes(inputs.mode));
  assert.equal(inputs.control, sha);
  if (inputs.mode === "publish") assert.equal(inputs.source, sha);
  assert.deepEqual(event.inputs, inputs);
  assert(["main", "refs/heads/main"].includes(event.ref));
  const run = dispatch(api, id, sha);
  assert.equal(event.repository.id, run.repository.id);
  assert.equal(event.repository.full_name, repo);
  assert.equal(event.repository.owner.id, 128233);
  assert.equal(event.sender.id, run.actor.id);
  assert.equal(event.sender.login, run.actor.login);
  assert.equal(event.sender.type, "User");
}
export function dispatch(api, id, sha) {
  const run = api("/actions/runs/" + id);
  assert.equal(String(run.id), id);
  assert(
    run.head_sha === sha &&
      run.head_branch === "main" &&
      run.event === "workflow_dispatch" &&
      run.path === workflow &&
      run.run_attempt === 1,
  );
  for (const repository of [run.repository, run.head_repository]) {
    assert.equal(repository.id, 1500327437);
    assert.equal(repository.full_name, repo);
    assert.equal(repository.owner.id, 128233);
  }
  for (const user of [run.actor, run.triggering_actor]) {
    assert.equal(user.type, "User");
    assert.equal(user.login, "Takazudo");
    assert.equal(user.id, 128233);
  }
  return run;
}
