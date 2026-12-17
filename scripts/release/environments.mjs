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

    // An exact branch restriction is required. Never override a reviewer rule.
    assert(Array.isArray(env.protection_rules));
    assert.equal(env.protection_rules.length, 1);
    assert.equal(env.protection_rules[0].type, "branch_policy");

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
  // No REST bypass flag or local fixture can satisfy this hold.
  throw Error(
    "Deployment blocked: effective protections and durable provider claim unverified",
  );
}
