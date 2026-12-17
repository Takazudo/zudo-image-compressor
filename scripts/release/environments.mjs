import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { repo } from "./policy.mjs";

const targets = ["npm-release", "release-recovery"];

function read(path, paginate = false) {
  return JSON.parse(
    execFileSync(
      "gh",
      [
        "api",
        "-H",
        "X-GitHub-Api-Version: 2026-03-10",
        ...(paginate ? ["--paginate", "--slurp"] : []),
        path,
      ],
      { encoding: "utf8" },
    ),
  );
}

// Validate the documented settings separately from the unresolved bypass check.
export function inspectPolicies(request = read) {
  return targets.map((name) => {
    const path = "repos/" + repo + "/environments/" + name;
    const env = request(path);
    assert.equal(env.name, name);
    assert(Number.isSafeInteger(env.id) && env.id > 0);
    assert.equal(env.deployment_branch_policy.custom_branch_policies, true);
    assert.equal(env.deployment_branch_policy.protected_branches, false);

    const rules = env.protection_rules.filter(
      (r) => r.type === "required_reviewers",
    );
    assert.equal(rules.length, 1);
    const [rule] = rules;
    assert.equal(rule.prevent_self_review, true);
    assert(Array.isArray(rule.reviewers) && rule.reviewers.length > 0);
    for (const { type, reviewer } of rule.reviewers) {
      assert(["User", "Team"].includes(type));
      assert(Number.isSafeInteger(reviewer.id) && reviewer.id > 0);
      if (type === "User") assert.equal(reviewer.type, "User");
    }

    const pages = request(
      path + "/deployment-branch-policies?per_page=100",
      true,
    );
    // Exactly one record fits on one page. Extra pages, incomplete responses,
    // missing types and inconsistent counts are all ambiguous.
    assert(Array.isArray(pages) && pages.length === 1);
    const [{ total_count, branch_policies }] = pages;
    assert.equal(total_count, 1);
    assert(Array.isArray(branch_policies) && branch_policies.length === 1);
    const [policy] = branch_policies;
    assert.equal(policy.type, "branch");
    assert.equal(policy.name, "main");
    return env.id;
  });
}

export function requireDeploymentPolicy(request = read) {
  const ids = inspectPolicies(request);
  assert.notEqual(ids[0], ids[1]);
  // Neither the 2026-03-10 environment schema nor GraphQL exposes the
  // administrator-bypass switch. No undocumented response key, dispatch
  // input or repository variable is evidence that bypass is disabled.
  throw Error(
    "Deployment blocked: GitHub cannot attest disabled administrator bypass for both environments. See RELEASE.md.",
  );
}
