import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { repo } from "./policy.mjs";

const targets = ["npm-release"];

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

// Write access to rulesets is required to see bypass_actors. The administrator
// verifies the full list at setup. Never grant Actions that permission.
export function requireDeploymentPolicy(request = read) {
  inspectPolicies(request);
  const root = "repos/" + repo;
  const rules = request(
    root + "/rules/branches/main?per_page=100",
    true,
  ).flat();
  for (const type of ["pull_request", "non_fast_forward", "deletion"])
    assert(
      rules.some((rule) => rule.type === type),
      "Missing main rule " + type,
    );
  assert(
    rules.some(
      ({ type, parameters: p }) =>
        type === "required_status_checks" &&
        p.strict_required_status_checks_policy === true &&
        p.required_status_checks.some(
          (c) => c.context === "package" && c.integration_id === 15368,
        ),
    ),
    "Missing current-base package CI",
  );
  const tags = request(
    root + "/rulesets?includes_parents=false&per_page=100",
    true,
  )
    .flat()
    .filter((r) => r.target === "tag" && r.enforcement === "active")
    .map(({ id }) => {
      assert(Number.isSafeInteger(id) && id > 0);
      const rule = request(root + "/rulesets/" + id);
      assert.equal(rule.id, id);
      assert.equal(rule.target, "tag");
      assert.equal(rule.enforcement, "active");
      return rule;
    });
  for (const pattern of ["refs/tags/release-attempt/*", "refs/tags/v*"])
    assert(
      tags.some((r) => {
        const refs = r.conditions?.ref_name;
        return (
          (Object.hasOwn(r, "bypass_actors") ||
            r.current_user_can_bypass === "never") &&
          refs?.include.includes(pattern) &&
          refs.exclude.length === 0 &&
          (!Object.hasOwn(r, "bypass_actors") ||
            (Array.isArray(r.bypass_actors) && r.bypass_actors.length === 0)) &&
          (!Object.hasOwn(r, "current_user_can_bypass") ||
            r.current_user_can_bypass === "never") &&
          ["update", "deletion"].every((type) =>
            r.rules.some((rule) => rule.type === type),
          )
        );
      }),
      "Missing immutable tag protection: " + pattern,
    );
}
