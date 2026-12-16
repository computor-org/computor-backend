"""The Python workspace images carry the grading venv's student-facing packages.

computor-testing/requirements.lock is the venv a Python submission is graded
in; the vscode and jupyter templates are where students write it. Every
package a submission may import when it is graded (scipy, uncertainties, ...)
must be importable in the workspace at the same version, or an exercise that
grades fine cannot be run while it is written (computor-org/issues#624). The
locks are refreshed separately, so this catches a refresh or a new grading
package that reached only some of them.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
GRADING_REQUIREMENTS = ROOT / "computor-testing" / "requirements.txt"
GRADING_LOCK = ROOT / "computor-testing" / "requirements.lock"
TEMPLATES = [ROOT / "ops" / "coder" / "templates" / name / "requirements.lock" for name in ("vscode", "jupyter")]

# Dependencies of the testing framework itself, not of the code it grades.
FRAMEWORK_ONLY = {"click", "colorama", "pydantic", "pytest-metadata", "pyyaml"}


def _name(requirement: str) -> str:
    return re.split(r"[<>=!~;\[\s]", requirement.strip(), maxsplit=1)[0].lower().replace("_", "-")


def _pins(lock: Path) -> dict[str, str]:
    return {name.lower(): version for name, version in re.findall(r"^([A-Za-z0-9._-]+)==(\S+)", lock.read_text(), re.M)}


def _student_packages() -> set[str]:
    lines = GRADING_REQUIREMENTS.read_text().splitlines()
    names = {_name(line) for line in lines if line.strip() and not line.lstrip().startswith("#")}
    return names - FRAMEWORK_ONLY


def test_student_packages_include_the_issue_624_set():
    assert {"numpy", "scipy", "sympy", "uncertainties", "matplotlib", "pytest"} <= _student_packages()


@pytest.mark.parametrize("template", TEMPLATES, ids=lambda p: p.parent.name)
def test_template_has_the_grading_packages_at_their_versions(template):
    grading, workspace = _pins(GRADING_LOCK), _pins(template)
    for name in sorted(_student_packages()):
        assert name in workspace, f"{name} is graded but missing from {template.parent.name}"
        assert workspace[name] == grading[name], f"{name}: {template.parent.name} {workspace[name]} != grading {grading[name]}"
