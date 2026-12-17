import io
from pathlib import Path
import tarfile
import unittest
import zipfile

from verify_archive import ARCHIVE, CONFIG, ROOT, sha, tree, verify


def pack(names):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as out:
        for name, kind in names:
            info = tarfile.TarInfo(name)
            info.type = kind
            out.addfile(info)
    return buf.getvalue()


class TestArchive(unittest.TestCase):
    def test_members(self):
        for name, kind in [(CONFIG, b"0"), (ROOT + "/../escape", b"0"), ("/root", b"0"),
                           (ROOT + "/bad", b"2"), (ROOT + "/bad", b"1"), (ROOT + "/bad", b"6")]:
            with self.assertRaises(ValueError):
                tree(pack([(CONFIG, b"0"), (name, kind)]))

    def test_exact(self):
        data = pack([(CONFIG, b"0")])
        manifest = f"{sha(b'')}  {CONFIG}\n".encode()
        receipt = ("Source s\nTree t\nDocs d\nRun 42 attempt 1\n"
                   + "".join(f"{sha(Path(p).read_bytes())}  {p}\n" for p in ("package-lock.json", "cloudflare.config.ts"))
                   + f"{sha(b'')}  {CONFIG}\n1 SHA256SUMS\n{len(data)} {ARCHIVE}\n"
                   + f"{sha(data)}  {ARCHIVE}\n{sha(manifest)}  SHA256SUMS\n").encode()
        for changed in [None, "receipt.txt", "SHA256SUMS", ARCHIVE, "extra"]:
            parts = {ARCHIVE: data, "SHA256SUMS": manifest, "receipt.txt": receipt}
            if changed:
                parts[changed] = parts.get(changed, b"") + b"Run 43 attempt 1\n"
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as out:
                for name, content in parts.items():
                    out.writestr(name, content)
            raw = buf.getvalue()
            record = dict(zip="sha256:" + sha(raw), digest=sha(data), docs=42)
            if changed:
                with self.assertRaises(ValueError):
                    verify(raw, record, "std")
            else:
                verify(raw, record, "std")


if __name__ == "__main__":
    unittest.main()
