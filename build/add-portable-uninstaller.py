import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile

source, destination = map(Path, sys.argv[1:3])
prepared_executable = Path(sys.argv[3]) if len(sys.argv) > 3 else None
if source.resolve() == destination.resolve():
    raise SystemExit("Use a different output path.")

with tempfile.TemporaryDirectory(dir=destination.parent) as work:
    staged = Path(work) / destination.name
    shutil.copyfile(source, staged)
    with ZipFile(staged, "a", compression=ZIP_DEFLATED) as archive:
        files = [PurePosixPath(item.filename) for item in archive.infolist() if not item.is_dir()]
        roots = {file.parts[0] for file in files}
        if len(roots) != 1 or any(len(file.parts) < 2 for file in files):
            raise SystemExit("Expected a Portable ZIP with one launcher directory.")
        root = roots.pop()
        paths = {file.relative_to(root).as_posix() for file in files}
        if not {"FDZL.exe", "resources/app.asar"} <= paths or "resources/fdzl-installed" in paths:
            raise SystemExit("Expected a Portable FDZL archive.")
        if {"Uninstall FDZL.exe", "Uninstall FDZL.cmd", "resources/fdzl-portable"} & paths:
            raise SystemExit("This archive already contains an uninstaller.")
        cleanup = Path(__file__).with_name("uninstall-files.nsh").read_text(encoding="utf-8")
        for path in paths:
            relative = path.replace("/", "\\")
            native_prefix = "resources\\app.asar.unpacked\\"
            delete_path = "$0\\" + relative[len(native_prefix):] if relative.startswith(native_prefix) else "$INSTDIR\\" + relative
            if f'Delete "{delete_path}"' not in cleanup:
                raise SystemExit(f"Uninstaller file list is missing {path}.")
        executable = prepared_executable
        if executable is None:
            compiler = shutil.which("makensis") or Path(os.environ["ProgramFiles(x86)"]) / "NSIS/makensis.exe"
            writer = (Path(work) / "write-uninstaller.exe").resolve()
            executable = (Path(work) / "Uninstall FDZL.exe").resolve()
            subprocess.run([
                str(compiler), "/INPUTCHARSET", "UTF8", f"/DFDZL_WRITER={writer}",
                f"/DFDZL_UNINSTALLER={executable}", str(Path(__file__).resolve().with_name("portable-uninstaller.nsi")),
            ], check=True)
            subprocess.run([str(writer), "/S"], check=True)
        with executable.open("rb") as binary:
            if binary.read(2) != b"MZ":
                raise SystemExit("The uninstaller is not a Windows executable.")
        archive.write(executable, f"{root}/Uninstall FDZL.exe")
        archive.writestr(f"{root}/resources/fdzl-portable", b"")
    with ZipFile(staged) as archive:
        if archive.testzip():
            raise SystemExit("The Portable archive failed the ZIP integrity check.")
    staged.replace(destination)
