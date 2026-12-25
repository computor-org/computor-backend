# Coder Workspace Templates

Each subdirectory is one workspace type. Templates are discovered, built and
pushed automatically — there is no registration list in code.

## Template contract

A template directory must contain:

| File | Purpose |
|---|---|
| `template.json` | Manifest (see below). Its presence makes the directory a template. |
| `*.tf` | Coder Terraform template. Terraform loads every `.tf` in the dir, so it is split by concern: `versions.tf` (providers), `variables.tf`, `main.tf` (data sources/locals/parameter), `agent.tf` (coder_agent + IDE modules), `container.tf` (workspace container + Traefik routing). |
| `startup.sh.tftpl` | Agent startup script, loaded from `agent.tf` via `templatefile()`. Bash/awk vars use the single-`$` form; Terraform interpolation uses `${...}` and the passed vars map. |
| `Dockerfile` | Optional. When present, the image build workflow builds & pushes it to the local registry. Templates that ship code-server MUST build `FROM computor-code-server:latest` (upstream code-server + the webview service-worker patch, built by `computor.sh` from `docker/code-server-base/`), never from `ghcr.io/coder/code-server` directly. |

`template.json` fields:

```json
{
    "coder_template_name": "vscode-workspace",
    "image_name": "computor-workspace-vscode",
    "build_args_env": [],
    "display_name": "VS Code",
    "description": "Shown in the workspace-create UI.",
    "icon": "/icon/code.svg"
}
```

- `coder_template_name` — the name in Coder; what the provision API takes as `template`.
- `image_name` — docker image name, pushed to the local registry as `:latest` + an immutable `:vYYYYMMDD-HHMMSS` tag that the pushed template version pins to.
- `build_args_env` — env var names passed through as docker build args.
- `source_repos` — external git repos the image builds from. Each entry is
  `{"url": ..., "ref": ..., "sha_build_arg": ...}`; before every build the worker resolves `ref`
  to its current commit (`git ls-remote`) and passes it as that build arg.
  **A template that clones a repo must declare it here.** Docker keys a `RUN` layer on its command
  string, so a Dockerfile that checks out a *branch name* is byte-identical on every build: the
  first checkout ever made stays cached and no later commit reaches the image — silently, with the
  build reporting success. The Dockerfile should fetch `${<sha_build_arg>:-${<ref arg>}}` so a bare
  `docker build` still works. An unresolvable repo logs a warning and builds from cache rather than
  failing. The resolved commit is stamped on the image as `computor.extension.revision`, returned by
  the build activity, and shown in the admin panel's progress rows.
- `display_name` / `description` / `icon` — display metadata PATCHed into Coder after each push; the web UI renders these. Icons: Coder built-ins under `/icon/*.svg` (see https://github.com/coder/coder/tree/main/site/static/icon) or an absolute URL.
- `cloned_from` / `created_at` — provenance stamped on a template created in the web UI (Templates → New template): the directory it was copied from, and when. Such a template exists only in the deployed templates dir — `computor.sh up` enumerates the repo's template dirs, never the deployed root, so it is never re-seeded — and it is the only kind the UI can delete.

## Lifecycle

1. `computor.sh up` seeds/syncs `ops/coder/templates/*` into `${SYSTEM_DEPLOYMENT_PATH}/coder/templates/`.
   Deployed dirs containing a `.computor-managed` marker are re-synced from the repo on every
   startup; dirs without the marker are left alone (operator-customized) — delete such a dir once
   to adopt syncing. The seed helper prepares readable copies before replacing managed dirs,
   retains the previous dir until publication succeeds, and restores it after an interrupted swap.
2. That directory is bind-mounted into the `coder` server (`/templates`) and the
   `temporal-worker-coder` (`/templates:ro`).
3. `POST /coder/admin/templates/push` (with `build_images: true`) — or backend startup, when Coder
   has no templates yet — runs the Temporal workflow: build image → push to registry →
   `coder templates push` → PATCH TTL + display metadata.
4. `POST /coder/admin/templates/rollout` moves existing workspaces onto the new active version.

VS Code templates expose `COMPUTOR_WORKSPACE_OWNER` and `COMPUTOR_WORKSPACE_NAME`
to the extension. A course launch records a short-lived authenticated navigation
context for that workspace; the extension reads it to select the course and open
its instructions, including when reusing an already-running workspace. This does
not change the template's immutable provisioning `course_id` or grant course access.
Keep the identity in the agent environment, since per-user home files are shared
between workspaces. Existing workspaces need a template rollout to receive it.

## Shared per-user home

All templates mount the **same per-user volume** `coder-home-{owner-uuid}` at `/home/coder`
(every workspace image uses uid 1000, user `coder`). Consequences:

- Files and user-space installs are shared across ALL of a user's workspaces:
  `pip install --user`, virtualenvs/conda in `~`, `npm` prefix in `~`, dotfiles, git config,
  and `~/.ssh` — every image ships `ssh-keygen`, so a key a student generates once is the
  same key in every workspace they open, and one deploy key on their GitLab/GitHub project
  covers all of them.
- **System (apt) packages are NOT shared and NOT persistent** — they live in the image or the
  container's ephemeral rootfs and are gone after a rebuild/update. Use the personalize hook for
  anything that must survive:
- `~/personalize` — if this executable script exists, every workspace runs it at startup
  (output in `/tmp/personalize.log`). Put `sudo apt-get install -y …` or similar setup there
  (only works while the workspace has root — see "Root and internet policy" below).
- The volume is created by the docker engine on first mount and is **not** managed by
  Terraform, so deleting a workspace never deletes the user's home.
- code-server state is scoped per workspace via `--user-data-dir
  /home/coder/.local/share/code-server-{workspace}` so two running workspaces don't corrupt
  each other's editor state.

## Root and internet policy

Both are **configuration, not image properties** — every template's image ships whatever it
ships (six of the seven carry passwordless sudo: `bash`, `pi`, `ubuntu-desktop`, `vscode` and
both MATLAB images; `jupyter` is the only one without, and has no `sudo` binary at all), and the
container decides whether that sudo can actually be used.

| Knob | Off means | Mechanism |
|---|---|---|
| `allow_root` (default **false**) | `sudo`/`su` refused | `security_opts = ["no-new-privileges:true"]` — the kernel refuses the setuid transition, so one image serves both modes |
| `allow_internet` (default **true**) | no egress | the container is attached to `computor-coder-workspaces-offline` (`internal: true`) instead: no NAT, no default route, so external DNS and connects fail immediately rather than hanging |

Policy comes from two places and is ANDed **inside the template** (`locals` in `main.tf`), so
the weaker input always wins:

- the **template** variables `allow_root` / `allow_internet` — the ceiling, set in the
  workspace template settings and applied as `--variable` at push time;
- the **course** parameters of the same name — narrowing only, delivered as rich parameters at
  provision time and immutable for the life of the workspace.

Both take effect on the next template push plus a workspace rebuild (`POST
/coder/admin/templates/rollout`); a course-level change only affects newly provisioned
workspaces until their next rebuild.

Consequence worth knowing: files a workspace created as root stay root-owned in the shared home
volume, and nothing can repair them once that user's workspaces lose root (the MATLAB templates'
`sudo chown -R coder:coder "$HOME"` self-heal silently no-ops). Sweep `coder-home-*` volumes
before turning root off for users who had it.

## What a workspace can reach

Workspaces sit on their own bridge, whose only other members are the Coder
server and `workspace-ingress`. Everything outbound goes through that proxy's
allowlist (`ops/coder/workspace-ingress/`): the Computor API and git, nothing
else. The platform's web UI, Keycloak, `/docs` and the datastores are
unreachable from a workspace whether or not internet is enabled.

Each workspace app also requires a per-user credential that the ingress
injects (`workspace_app_secret`, plus an argon2 hash for the code-server
templates). Without it, one workspace could drive another directly by
container name — the apps bind `0.0.0.0` on a shared bridge and the names are
predictable. This raises the bar but does not make the bridge a boundary:
workspaces can still see each other's ports.

**Dev only:** a workspace can reach the dev machine through the bridge gateway,
so anything you have listening on `0.0.0.0` there is reachable from inside a
workspace. That is how the dev backend is reached (it runs on the host, not in
a container). Compose binds the platform's own ports to `127.0.0.1`, which is
what keeps the datastores out of reach.

## Extension updates

The `vscode` and `matlab-vscode` images build the Computor extension from the
`source_repos` ref at image build time: computor-vscode `main` on backend
`main`, the matching release branch on a backend release branch. On top
of that, each instance approves an extension version, and workspaces move to it
in place: no rebuild, no new workspace, nothing in the home touched.

- **Approved version** = the newest non-yanked release version (`x.y.z`) of
  `computor-org.computor` in the instance's own extension registry
  (`/extensions/computor-org.computor/versions`).
- **The pin**: each backend branch carries
  `computor-backend/src/computor_backend/coder/approved_extension.json`
  (version + sha256 of a computor-vscode GitHub release). An instance follows
  the extension line of the branch it deploys. At startup the
  backend registers the pinned release in its registry if it is missing: it
  downloads the release VSIX once and publishes it only if its sha256 matches
  the pin. A version an admin has yanked stays yanked.
- **Releasing** a new extension version to an instance is one step on that
  branch: `ops/coder/pin-extension.py <version>` (verifies the release VSIX
  against its `SHA256SUMS` and rewrites the pin), commit, merge, deploy the
  backend. CI checks the pin with `ops/coder/pin-extension.py --check`.
  Yanking a version (`PATCH /extensions/computor-org.computor/versions/<version>`,
  `{"yanked": true}`) withdraws it from workspaces that have not installed it.
- **In the workspace**, `extension-sync.mjs` (copied to
  `/opt/computor/extension-sync.mjs`, run with code-server's bundled node)
  reads the registry through `computor-api` with the workspace token,
  downloads the approved VSIX from the backend, checks its sha256 against the
  registry entry and runs `code-server --install-extension --force` into
  `/opt/code-server/extensions`. It installs only a version **newer** than the
  installed one, so an image built later from a newer commit is never
  shadowed; going back to an older version needs a template push.
- **When**: once in the startup script before code-server starts (a stopped
  workspace gets the approved version on its next start, without a reload), and
  every 30 minutes while it runs. After an install it writes
  `/tmp/computor-extension-update.json`; extension versions that know
  `COMPUTOR_EXTENSION_UPDATE_MARKER` then offer "Reload Window". Nothing
  reloads by force. Deploying a new pin (or publishing a version to the
  registry by hand) is therefore the "update now" for all running workspaces,
  within 30 minutes.
- **Where it lives**: the extensions directory is in the container, not on the
  home volume, so an in-place install lasts until the container is recreated
  (stop/start); the startup run then installs it again. Nothing is written to
  the home.
- **Failures** (backend unreachable, expired token, empty registry, checksum
  mismatch, install error) keep the installed extension and are logged in
  `/tmp/computor-extension-sync.log`; the startup run is capped at 120 s.
  Workspaces without internet are unaffected: the registry is the Computor API.
- Only workspaces built from a template version that contains this mechanism
  check the registry. Workspaces already running on an older template version
  get it at their next start (`auto_update_on_start`).

**Requirement for every template that ships the Computor extension** (its
`source_repos` or `Dockerfile` names computor-vscode): copy `extension-sync.mjs`
unchanged, `COPY extension-sync.mjs /opt/computor/extension-sync.mjs` in the
Dockerfile, export `COMPUTOR_EXTENSION_UPDATE_MARKER`, run the sync before
code-server starts and every 30 minutes after (see the `vscode` startup script).
`test_workspace_extension_sync.py` fails for a template that ships the
extension without this.

## Adding a new workspace type

**From the web UI** — Workspaces → Administration → Templates → **New template** (or
**Clone** on a row). This copies a template dir — Terraform, Dockerfile, payload — and
its settings row into a new dir under the deployed templates dir, with its own Coder
name (`<key>-workspace`) and image name (`computor-workspace-<key>`); **Deploy** then
builds and pushes it. Edit its Dockerfile/Terraform in the Files tab and its display
name / description / icon in the Details tab (applied to Coder without a rebuild).
The dir never gets a `.computor-managed` marker and has no repo counterpart, so
startup leaves it alone.

**By hand** — for a type meant to ship with the repo:

1. Copy an existing template dir (`vscode` for editor-based, `bash` for terminal-based,
   `ubuntu-desktop` for GUI-based types).
2. Adjust `template.json` (unique `coder_template_name` + `image_name`, display metadata).
3. Adjust the `Dockerfile` (keep the uid-1000 `coder` user and `/home/coder` home).
4. Adjust the app the agent starts in `startup.sh.tftpl` and the Traefik
   `loadbalancer.server.port` label in `container.tf` to the app's port. Keep the
   ForwardAuth + stripprefix middleware chain and the shared home mount as-is. Apps must
   work behind a stripped path prefix (relative asset/websocket URLs), like ttyd and
   KasmVNC do; code-server needs `--abs-proxy-base-path`. Alternatively, an app that can
   serve under a base path (e.g. JupyterLab's `--ServerApp.base_url`) can own the full
   `/coder/{owner}/{workspace}` prefix — for that template, drop the stripprefix
   middleware so the prefix reaches the container intact (see `jupyter`).
5. Run `computor.sh up` (or copy the dir into the deployed templates dir) and push via
   `POST /coder/admin/templates/push {"templates": ["<dir-name>"], "build_images": true}`.

## Pi agent workspace

`pi` is an agent-harness workspace: the `bash` template with
Node.js and the [pi coding agent](https://github.com/badlogic/pi-mono) baked in, and ttyd
running `computor-pi` instead of a login shell. `computor-pi` starts pi in `~/workspace` and
restarts it whenever it exits, so the user cannot leave the harness for a plain shell; shell
commands still run *through* pi (its `!command` and bash tool), under the same root/internet
policy as every other template.

- **Version** — pinned by `PI_VERSION` in the Dockerfile and installed globally as root, so a
  workspace without root cannot `pi update --self`. Bump it there and rebuild. The startup
  version check and install telemetry are switched off (`PI_SKIP_VERSION_CHECK`, `PI_TELEMETRY`).
- **Credentials** — none are provisioned. Users run `/login` in pi and either sign in with a
  subscription (OAuth) or paste an API key; pi stores both in `~/.pi/agent/auth.json` in the
  **shared** home, so they follow the user into every workspace, including other templates.
- **Internet** — pi is only useful with egress to its model provider; with `allow_internet`
  off it starts but cannot reach any model.

## Python workspaces

`vscode` and `jupyter` install their Python packages from a hash-locked
`requirements.lock` (see each `requirements.in` for the `uv pip compile`
command). Both include every student-facing package of the grading venv
(`computor-testing/requirements.txt`: numpy, scipy, sympy, uncertainties,
matplotlib, pytest), so students write against what they are graded with.
`test_python_workspace_packages.py` fails when a template lacks one of these
packages or pins a different version than `computor-testing/requirements.lock`.
To add a package for students, add it to `computor-testing/requirements.txt`
and to both `requirements.in`, then refresh all three locks with the same
`--exclude-newer` cutoffs.

## MATLAB workspaces

`matlab-vscode` and `matlab-ui` are based on `mathworks/matlab:r2025b` and are
therefore substantially larger and slower to start than the general-purpose
templates. The VS Code variant installs both the Computor extension and the
official MathWorks MATLAB extension; the UI variant serves MathWorks' native
browser interface through MATLAB Proxy.

The MathWorks image carries MATLAB alone. Both templates add the toolboxes of
the grading image (`docker/matlab/Dockerfile`) with `mpm`: Symbolic Math,
Statistics and Machine Learning, Curve Fitting, Deep Learning, Signal
Processing, DSP System and Wavelet. Students thus write against what they are
graded with. `test_matlab_images_in_sync.py` keeps the release, digest,
product list and `mpm` checksum identical in all three Dockerfiles; change them
together.

The MATLAB license is **not** a workspace parameter — there is no control to
fill in when creating a workspace. It is a deployment-wide Terraform variable
(`matlab_license_file`) fed from `MATLAB_MLM_LICENSE_FILE` when the templates
are pushed, so it is set once by the operator and applies to every MATLAB
workspace:

```bash
# .env
MATLAB_MLM_LICENSE_FILE=27000@licenses.example
```

then push the templates again for it to take effect. The value may be a network
license manager (`port@host`) or a license-file path that already exists inside
the container — a host path is **not** mounted automatically. Leave it unset to
use in-browser MathWorks account sign-in.

Because it is pushed from the deployment environment, the variable is **locked**:
`PUT /coder/admin/templates/{name}/settings` rejects attempts to override it.
Treat it as configuration rather than a secret — it is passed through Terraform
and into the container environment, and is readable from inside the workspace.
