"""Build-time only: convert a verified standalone TAR into a portable regular-file ZIP."""
import argparse
import posixpath
from pathlib import PurePosixPath
import stat
import tarfile
import zipfile


def repack(source, destination):
    with tarfile.open(source, "r:gz") as archive, zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as output:
        for member in sorted(archive.getmembers(), key=lambda item: item.name):
            path = PurePosixPath(member.name)
            if path.is_absolute() or ".." in path.parts or not path.parts or path.parts[0] != "python":
                raise ValueError("Unexpected standalone Python archive path")
            relative = PurePosixPath(*path.parts[1:])
            if member.isdir() or str(relative) == ".":
                continue
            if not (member.isfile() or member.issym() or member.islnk()):
                raise ValueError("Unsupported standalone Python archive entry")
            if member.issym() or member.islnk():
                target = member.linkname if member.islnk() else posixpath.join(str(path.parent), member.linkname)
                normalized = PurePosixPath(posixpath.normpath(target))
                if normalized.is_absolute() or not normalized.parts or normalized.parts[0] != "python" or ".." in normalized.parts:
                    raise ValueError("Standalone Python link escapes its archive")
            # extractfile resolves archive-local links without writing or following filesystem links.
            stream = archive.extractfile(member)
            if stream is None:
                raise ValueError("Standalone Python file has no data")
            info = zipfile.ZipInfo(str(relative), date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            mode = 0o755 if member.mode & 0o111 else 0o644
            info.external_attr = (stat.S_IFREG | mode) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with stream:
                output.writestr(info, stream.read())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source")
    parser.add_argument("destination")
    args = parser.parse_args()
    repack(args.source, args.destination)
