"""The grading image and both MATLAB workspace templates carry the same MATLAB.

docker/matlab grades submissions; matlab-ui and matlab-vscode are where
students write them. They must agree on the base image (release and digest)
and on the toolboxes mpm adds, or code that runs in the workspace fails when it
is graded (or the other way round). Dependabot bumps each digest separately, so
this catches a bump that reached only some of them.
"""

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
GRADING = ROOT / "docker" / "matlab" / "Dockerfile"
TEMPLATES = [ROOT / "ops" / "coder" / "templates" / name / "Dockerfile" for name in ("matlab-ui", "matlab-vscode")]


def _arg(text: str, name: str) -> str:
    match = re.search(rf'^ARG {name}="?([^"\n]*)"?$', text, re.M)
    assert match, f"ARG {name} missing"
    return match.group(1)


def _base(text: str) -> tuple[str, str]:
    match = re.search(r"^FROM mathworks/matlab:(\S+)@(sha256:[0-9a-f]{64})$", text, re.M)
    if match:
        return match.group(1), match.group(2)
    return _arg(text, "MATLAB_RELEASE"), _arg(text, "MATLAB_BASE_DIGEST")


@pytest.mark.parametrize("template", TEMPLATES, ids=lambda p: p.parent.name)
def test_template_matches_the_grading_image(template):
    grading, workspace = GRADING.read_text(), template.read_text()
    assert _base(workspace) == _base(grading)
    for name in ("MATLAB_RELEASE", "ADDITIONAL_PRODUCTS", "MPM_URL", "MPM_SHA256"):
        assert _arg(workspace, name) == _arg(grading, name), name
    assert "./mpm install" in workspace
    assert "Curve_Fitting_Toolbox" in _arg(workspace, "ADDITIONAL_PRODUCTS")
