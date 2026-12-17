"""Inspect without extracting. Commit the reviewed path list with the release PR."""
import json
import re
import sys
import tarfile
from pathlib import Path


def inventory(path):
    paths = set()
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            name = member.name
            if (not member.isfile() or not re.fullmatch(r"package/[a-zA-Z0-9_./@+-]+", name)
                    or any(p in ("", ".", "..") or p.startswith(".") for p in name.split("/"))
                    or name in paths):
                raise ValueError(f"Unsafe or duplicate member {name!r}")
            paths.add(name)
        if "package/package.json" not in paths:
            raise ValueError("Missing package.json")
        pkg = json.load(archive.extractfile("package/package.json"))
        if pkg != json.loads(Path("package.json").read_text()):
            raise ValueError("Archive metadata differs from source")
    return sorted(paths)


if __name__ == "__main__":
    files = inventory(sys.argv[1])
    if sys.argv[2:] == ["--list"]:
        print(json.dumps(files, indent=2))
    elif files != json.loads(Path("scripts/release/files.json").read_text()):
        raise ValueError("Archive differs from reviewed inventory")
