"""The installer's staging: which files go where, and that the layout matches the app's."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from irodori_tts.desktop import paths
from scripts import build_desktop

REPO = Path(__file__).resolve().parents[1]
TAURI_CONFIG = REPO.parent / "app/src-tauri/tauri.conf.json"


def write_distribution(site: Path, name: str, files: list[str], requires: list[str] = ()):
    info = site / f"{name}-1.0.dist-info"
    info.mkdir(parents=True)
    metadata = ["Metadata-Version: 2.1", f"Name: {name}", "Version: 1.0"]
    metadata += [f"Requires-Dist: {requirement}" for requirement in requires]
    (info / "METADATA").write_text("\n".join(metadata) + "\n", encoding="utf-8")
    record = [*files, f"{info.name}/METADATA", f"{info.name}/RECORD"]
    (info / "RECORD").write_text("".join(f"{entry},,\n" for entry in record), encoding="utf-8")
    for entry in files:
        path = (site / entry).resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("", encoding="utf-8")


def write_pyproject(path: Path, dependencies, extras):
    lines = ["[project]", 'name = "x"', f"dependencies = {json.dumps(dependencies)}"]
    lines.append("[project.optional-dependencies]")
    lines += [f"{name} = {json.dumps(entries)}" for name, entries in extras.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


class StagingTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def environment(self):
        """A base interpreter, a virtual environment's site-packages, and its pyproject."""
        base, site = self.root / "base", self.root / "venv/Lib/site-packages"
        for relative in (
            "python.exe",
            "python312.dll",
            "Lib/os.py",
            "Lib/__pycache__/os.cpython-312.pyc",
            "Lib/test/test_os.py",
            "Lib/site-packages/pip/__init__.py",
            "Scripts/pip.exe",
            "DLLs/_ssl.pyd",
        ):
            (base / relative).parent.mkdir(parents=True, exist_ok=True)
            (base / relative).write_text("", encoding="utf-8")
        write_distribution(site, "app_dep", ["app_dep/__init__.py"], ["shared[fast]"])
        write_distribution(site, "shared", ["shared/__init__.py"], ['speedup; extra == "fast"'])
        write_distribution(site, "speedup", ["speedup.py"])
        write_distribution(site, "gpu", ["gpu/__init__.py"])
        write_distribution(site, "ruff", ["ruff/__init__.py", "../../Scripts/ruff.exe"])
        (site / "_virtualenv.pth").write_text("import _virtualenv\n", encoding="utf-8")
        (site / "_virtualenv.py").write_text("", encoding="utf-8")
        pyproject = self.root / "pyproject.toml"
        write_pyproject(pyproject, ["app-dep"], {"cu128": ["gpu"], "dev": ["ruff"]})
        return base, site, pyproject

    def test_runtime_requirements_leave_out_the_development_group(self):
        _, _, pyproject = self.environment()
        self.assertEqual(build_desktop.runtime_requirements(pyproject), ["app-dep", "gpu"])

    def test_requirements_are_followed_through_with_their_extras(self):
        import importlib.metadata

        _, site, _ = self.environment()
        installed = {
            build_desktop.normalize(distribution.metadata["Name"]): distribution
            for distribution in importlib.metadata.distributions(path=[str(site)])
        }
        self.assertEqual(
            build_desktop.required_distributions(["app-dep", "gpu"], installed),
            {"app-dep", "shared", "speedup", "gpu"},
        )
        self.assertEqual(build_desktop.required_distributions(["shared"], installed), {"shared"})

    def test_the_staged_python_is_the_base_with_the_runtime_packages(self):
        base, site, pyproject = self.environment()
        stage = self.root / "stage"
        left_out = build_desktop.stage_python(stage, base, site, pyproject)
        python = stage / build_desktop.PYTHON
        self.assertEqual(left_out, ["ruff"])
        for relative in ("python.exe", "python312.dll", "Lib/os.py", "DLLs/_ssl.pyd"):
            self.assertTrue((python / relative).is_file(), relative)
        staged_site = python / "Lib/site-packages"
        for relative in ("app_dep/__init__.py", "shared/__init__.py", "speedup.py", "gpu"):
            self.assertTrue((staged_site / relative).exists(), relative)
        for relative in (
            "Lib/test",
            "Lib/__pycache__",
            "Scripts",
            "Lib/site-packages/pip",
            "Lib/site-packages/ruff",
            "Lib/site-packages/ruff-1.0.dist-info",
            "Lib/site-packages/_virtualenv.pth",
            "Lib/site-packages/_virtualenv.py",
        ):
            self.assertFalse((python / relative).exists(), relative)

    def test_the_staged_python_finds_the_backend_beside_it(self):
        base, site, pyproject = self.environment()
        stage = self.root / "stage"
        build_desktop.stage_python(stage, base, site, pyproject)
        staged_site = stage / "python/Lib/site-packages"
        line = (staged_site / build_desktop.BACKEND_PATH_FILE).read_text(encoding="utf-8")
        # site.py joins each line of a .pth file to the folder that holds it.
        self.assertEqual((staged_site / line.strip()).resolve(), (stage / "backend").resolve())

    def test_pytorch_is_left_for_the_layer_with_its_dependencies_kept(self):
        base, site, pyproject = self.environment()
        write_distribution(site, "torch", ["torch/__init__.py", "torchgen/x.py"], ["filelock"])
        write_distribution(site, "torchaudio", ["torchaudio/__init__.py"], ["torch"])
        write_distribution(site, "filelock", ["filelock.py"])
        write_pyproject(pyproject, ["app-dep"], {"cu128": ["gpu", "torch", "torchaudio"]})
        stage = self.root / "stage"
        left_out = build_desktop.stage_python(stage, base, site, pyproject)
        self.assertEqual(left_out, ["ruff"])
        staged_site = stage / "python/Lib/site-packages"
        self.assertTrue((staged_site / "filelock.py").is_file())
        for relative in ("torch", "torchgen", "torchaudio", "torch-1.0.dist-info"):
            self.assertFalse((staged_site / relative).exists(), relative)
        line = (staged_site / build_desktop.LAYER_PATH_FILE).read_text(encoding="utf-8")
        self.assertEqual(
            (staged_site / line.strip()).resolve(), (stage / "resources/pytorch").resolve()
        )

    def test_the_pytorch_manifest_must_match_the_environment(self):
        from irodori_tts.desktop.pytorch_layer import PINS, parse_requirement

        pins = parse_requirement(json.loads(PINS.read_text(encoding="utf-8")))
        site = self.root / "site"
        for name in ("torch", "torchaudio"):
            info = site / f"{name}-x.dist-info"
            info.mkdir(parents=True)
            version = f"{pins.version}+{pins.tag}"
            (info / "METADATA").write_text(
                f"Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n", encoding="utf-8"
            )
        stage = self.root / "stage"
        (stage / "backend").mkdir(parents=True)
        build_desktop.stage_pytorch_manifest(stage, site)
        written = parse_requirement(
            json.loads((stage / build_desktop.PYTORCH_MANIFEST).read_text(encoding="utf-8"))
        )
        self.assertEqual(written, pins)
        (site / "torch-x.dist-info/METADATA").write_text(
            "Metadata-Version: 2.1\nName: torch\nVersion: 2.0.0+cu118\n", encoding="utf-8"
        )
        with self.assertRaises(RuntimeError):
            build_desktop.stage_pytorch_manifest(stage, site)

    def test_copies_leave_out_caches_and_empty_folders(self):
        source, target = self.root / "source", self.root / "target"
        for relative in ("a/keep.py", "a/__pycache__/keep.pyc", "b/.git/HEAD", "c/x.lock"):
            (source / relative).parent.mkdir(parents=True, exist_ok=True)
            (source / relative).write_text("", encoding="utf-8")
        build_desktop.copy_tree(source, target)
        files = sorted(path.relative_to(target).as_posix() for path in target.rglob("*"))
        self.assertEqual(files, ["a", "a/keep.py"])

    def test_only_a_stage_of_this_script_is_replaced(self):
        stage = self.root / "stage"
        build_desktop.prepare_stage(stage)
        (stage / "python").mkdir()
        build_desktop.prepare_stage(stage)
        self.assertEqual([path.name for path in stage.iterdir()], [build_desktop.STAGE_MARKER])
        foreign = self.root / "foreign"
        foreign.mkdir()
        (foreign / "notes.txt").write_text("", encoding="utf-8")
        with self.assertRaises(ValueError):
            build_desktop.prepare_stage(foreign)
        self.assertTrue((foreign / "notes.txt").is_file())

    def test_every_staged_folder_becomes_a_resource_folder_of_the_same_name(self):
        stage = self.root / "stage"
        build_desktop.prepare_stage(stage)
        for name in ("python", "backend", "runtime", "resources"):
            (stage / name).mkdir()
        resources = build_desktop.tauri_resources(stage)
        self.assertEqual(sorted(resources.values()), ["backend", "python", "resources", "runtime"])
        for source, target in resources.items():
            self.assertEqual(Path(source), (stage / target).resolve())

    def test_the_manifest_leaves_out_user_state_and_bytecode(self):
        stage = self.root / "stage"
        build_desktop.prepare_stage(stage)
        for relative in (
            "backend/irodori_cli.py",
            "backend/__pycache__/irodori_cli.cpython-312.pyc",
            "resources/addons/x/a.py",
            "resources/huggingface/hub/model.bin",
            "resources/pytorch/torch/__init__.py",
            "resources/pytorch-download/torch.whl.part",
            "data/settings.json",
            build_desktop.MANIFEST,
        ):
            (stage / relative).parent.mkdir(parents=True, exist_ok=True)
            (stage / relative).write_text("x", encoding="utf-8")
        self.assertEqual(
            sorted(build_desktop.manifest_files(stage)),
            ["backend/irodori_cli.py", "resources/addons/x/a.py"],
        )


class LayoutTest(unittest.TestCase):
    def test_the_installed_program_is_the_one_the_backend_looks_for(self):
        config = json.loads(TAURI_CONFIG.read_text(encoding="utf-8"))
        self.assertEqual(config["mainBinaryName"] + ".exe", paths.LAUNCHER)
        # Data and downloads are written beside the program, so it installs per user.
        self.assertEqual(config["bundle"]["windows"]["nsis"]["installMode"], "currentUser")
        self.assertEqual(config["bundle"]["targets"], ["nsis"])
        self.assertNotIn("resources", config["bundle"])

    def test_the_stage_folders_are_the_ones_the_app_starts_the_backend_from(self):
        source = (REPO.parent / "app/src-tauri/src/paths.rs").read_text(encoding="utf-8")
        for name in (build_desktop.PYTHON, build_desktop.BACKEND, build_desktop.RESOURCES):
            self.assertIn(f'join("{name}")', source)
        self.assertIn('join("python.exe")', source)


if __name__ == "__main__":
    unittest.main()
