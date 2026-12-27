import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export const names = [
  "l-release",
  "l-release-audit",
  "l-release-recover",
  "l-zudo-bump",
  "l-deps-bump",
];
export function check(root = ".", write = false) {
  function read(file, generated) {
    let path = root;
    for (const part of file.split("/")) {
      path = join(path, part);
      assert(
        !lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(),
        path,
      );
    }
    if (generated && write) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, generated);
    }
    assert(lstatSync(path).isFile(), path);
    const body = readFileSync(path, "utf8");
    if (generated) assert.equal(body, generated, path);
    return body;
  }
  function scope(dir) {
    const children = readdirSync(join(root, dir), { withFileTypes: true });
    if (!dir || children.some((e) => /^(agents|claude)\.md$/i.test(e.name))) {
      const prefix = dir ? dir + "/" : "";
      const common = read(prefix + "AGENTS.md");
      assert(common.trim() && !/CLAUDE\.md|^@.*AGENTS\.md/im.test(common));
      assert.equal(read(prefix + "CLAUDE.md"), "@AGENTS.md\n");
      if (!dir) for (const name of names) assert(common.includes(name));
    }
    for (const e of children) {
      if (
        !e.isDirectory() ||
        e.name.startsWith(".") ||
        [
          "node_modules",
          "dist",
          "fixtures",
          "examples",
          "templates",
          "vendor",
          "build",
        ].includes(e.name)
      )
        continue;
      const path = dir ? dir + "/" + e.name : e.name;
      if (!existsSync(join(root, path, ".git"))) scope(path);
    }
  }
  scope("");
  const registered = [...names, "l-make-release"];
  for (const client of [".agents", ".claude", ".grok", ".codex"]) {
    const dir = join(root, client, "skills");
    for (const part of [join(root, client), dir])
      assert(
        !lstatSync(part, { throwIfNoEntry: false })?.isSymbolicLink(),
        part,
      );
    if (!existsSync(dir)) continue;
    for (const folder of readdirSync(dir)) {
      const path = join(dir, folder, "SKILL.md");
      assert(!lstatSync(join(dir, folder)).isSymbolicLink(), path);
      if (!lstatSync(path, { throwIfNoEntry: false })) continue;
      // Accept a small, unambiguous frontmatter subset without a YAML dependency.
      // Never guess a registration from escapes, aliases or multiline scalars.
      const body = read(client + "/skills/" + folder + "/SKILL.md");
      const front = body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      assert(front, "missing frontmatter " + path);
      let id;
      for (const line of front[1].split(/\r?\n/)) {
        if (/^\s*(?:#.*)?$/.test(line)) continue;
        const field = line.match(/^([a-zA-Z][\w-]*):[ \t]+(.+)$/);
        assert(field, "ambiguous field " + path);
        if (field[1] !== "name") continue;
        const scalar = field[2].match(
          /^(["']?)([\w-]+)\1(?:[ \t]+#.*)?[ \t]*$/,
        );
        assert(!id && scalar, "ambiguous name " + path);
        id = scalar[2];
      }
      assert(id, "missing name " + path);
      if (registered.includes(id))
        assert(
          folder === id && client !== ".codex",
          "duplicate " + id + " in " + path,
        );
    }
  }
  for (const name of [...names, "l-make-release"]) {
    const alias = name === "l-make-release";
    const target = alias ? "l-release" : name;
    const file = ".agents/skills/" + target + "/SKILL.md";
    const body = read(file);
    const [, header, description] =
      body.match(/^---\nname: (\S+)\ndescription: (.+)\n---\n\n\S/) || [];
    assert.equal(header, target, file);
    assert(body.length > 350 && !body.includes("Forward every"), file);
    assert(
      !lstatSync(join(root, ".codex/skills", name), { throwIfNoEntry: false }),
      "duplicate " + name,
    );
    for (const client of alias
      ? [".agents", ".claude", ".grok"]
      : [".claude", ".grok"]) {
      const relative =
        client === ".agents" ? "../l-release/SKILL.md" : "../../../" + file;
      read(
        client + "/skills/" + name + "/SKILL.md",
        `---
name: ${name}
description: ${alias ? "Legacy alias. " : ""}${description}
---

Read [the canonical skill](${relative}) at repository path \`${file}\`. Stop if missing or unreadable. Forward every argument unchanged, including flags, order and quoted values. Follow it in full. Require explicit invocation for writes.
`,
      );
    }
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(
    process.argv.length === 2 ||
      (process.argv.length === 3 && process.argv[2] === "--write"),
  );
  check(".", process.argv[2] === "--write");
}
