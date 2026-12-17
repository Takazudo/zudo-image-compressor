"""Validate untrusted handoff data before writing any Worker files. Run in docs/."""
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import tarfile
import zipfile

ROOT = ".cloudflare/output/v1"
CONFIG = ROOT + "/workers/default/worker.config.json"
ARCHIVE = "production.tar.gz"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def tree(data):
    files, seen, total = {}, set(), 0
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for item in tar:
            name = item.name
            require(name == ROOT or name.startswith(ROOT + "/"), "outside build output")
            require(not set(name.split("/")) & {"", ".", ".."} and not set(name) & set("\\\r\n"), "unsafe path")
            require(name not in seen and len(seen) < 5000, "duplicate or excessive members")
            seen.add(name)
            if item.isdir():
                continue
            total += item.size
            require(item.isreg() and not item.issparse() and 0 <= item.size and total <= 64 << 20, "invalid member")
            files[name] = tar.extractfile(item).read()
    require(CONFIG in files and ROOT not in files, "missing configuration or invalid root")
    for name in files:
        require(all(str(parent) not in files for parent in Path(name).parents), "ancestor file")
    return files


def verify(raw, record, revision):
    require("sha256:" + sha(raw) == record["zip"], "ZIP digest")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        require(sorted(z.namelist()) == sorted([ARCHIVE, "SHA256SUMS", "receipt.txt"]), "ZIP contents")
        for info in z.infolist():
            require(info.orig_filename == info.filename and info.file_size <= 32 << 20 and
                    stat.S_IFMT(info.external_attr >> 16) in (0, stat.S_IFREG), "unsafe ZIP member")
        data = z.read(ARCHIVE)
        require(sha(data) == record["digest"], "archive digest")
        files = tree(data)
        manifest = "".join(f"{sha(files[p])}  {p}\n" for p in sorted(files)).encode()
        require(z.read("SHA256SUMS") == manifest, "complete manifest")
        source, root, docs = revision
        receipt = (f"Source {source}\nTree {root}\nDocs {docs}\nRun {record['docs']} attempt 1\n"
                   + "".join(f"{sha(Path(p).read_bytes())}  {p}\n" for p in ("package-lock.json", "cloudflare.config.ts"))
                   + f"{sha(files[CONFIG])}  {CONFIG}\n{len(files)} SHA256SUMS\n{len(data)} {ARCHIVE}\n"
                   + f"{sha(data)}  {ARCHIVE}\n{sha(manifest)}  SHA256SUMS\n")
        require(z.read("receipt.txt") == receipt.encode(), "exact receipt")
    return files, data, manifest


if __name__ == "__main__":
    temp = Path(os.environ["RUNNER_TEMP"])
    archive, = (temp / "retained").iterdir()
    require(archive.is_file() and not archive.is_symlink() and archive.stat().st_size <= 40 << 20, "ZIP size/type")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD", "HEAD^{tree}", "HEAD:docs"], text=True).splitlines()
    files, data, manifest = verify(archive.read_bytes(), json.loads(os.environ["ADMISSION"]), revision)
    if os.environ.get("REBUILD") == "1":
        require(data == (temp / "docs-handoff" / ARCHIVE).read_bytes(), "rebuild mismatch")
        require(manifest == (temp / "docs-handoff/SHA256SUMS").read_bytes(), "manifest mismatch")
    output = temp / "production"
    output.mkdir(mode=0o700)
    for path, content in files.items():
        dest = output / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as stream:
            stream.write(content)
    (temp / ARCHIVE).write_bytes(data)
    print("Verified", len(files), "files and exact receipt for", revision[0])
