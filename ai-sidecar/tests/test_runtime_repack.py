import importlib.util
import io
from pathlib import Path
import tarfile
import zipfile

import pytest

spec = importlib.util.spec_from_file_location("repack_python", Path(__file__).parents[2] / "scripts/repack-python-runtime.py")
repack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repack)


def test_archive_links_become_regular_app_owned_executables(tmp_path):
    source = tmp_path / "python.tar.gz"
    with tarfile.open(source, "w:gz") as archive:
        info = tarfile.TarInfo("python/bin/python3.12")
        info.size = 4
        info.mode = 0o755
        archive.addfile(info, io.BytesIO(b"code"))
        link = tarfile.TarInfo("python/bin/python")
        link.type = tarfile.SYMTYPE
        link.linkname = "python3.12"
        link.mode = 0o777
        archive.addfile(link)
    output = tmp_path / "runtime.zip"
    repack.repack(source, output)
    with zipfile.ZipFile(output) as archive:
        assert archive.read("bin/python") == b"code"
        assert (archive.getinfo("bin/python").external_attr >> 16) & 0o777 == 0o755
        assert len(archive.namelist()) == 2


@pytest.mark.parametrize("name", ["../escape", "/absolute", "other/python"])
def test_archive_paths_cannot_leave_private_runtime(tmp_path, name):
    source = tmp_path / "bad.tar.gz"
    with tarfile.open(source, "w:gz") as archive:
        entry = tarfile.TarInfo(name)
        entry.size = 1
        archive.addfile(entry, io.BytesIO(b"x"))
    with pytest.raises(ValueError, match="archive path"):
        repack.repack(source, tmp_path / "out.zip")
