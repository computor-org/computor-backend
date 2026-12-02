# MATLAB R2025b native browser UI, served by the image's MATLAB Proxy.
#
# Digest-pinned to R2025b Update 5. The previous pin was R2024b Update 6,
# because Update 8 broke the browser desktop under a non-empty MWI_BASE_URL
# (file open failed with "Invalid function name", icon and label bundles 404'd
# on a doubled path prefix) — https://github.com/mathworks/matlab-proxy/issues/88,
# still open upstream. This release line was validated against that bug rather
# than assumed clear of it: R2025b Update 5 was run behind MWI_BASE_URL
# =/coder/<owner>/<workspace> and the desktop rendered in full — ribbon, file
# browser, icons, navigation — and `edit('startup.m')` opened the editor with no
# error and no failed request. The #88 symptoms do not reproduce here.
#
# One nested-base-URL defect does remain, and it is new in this release: the
# desktop requests `<base>toolbox/studio/cache-js/src/workers/PersistenceWorker.js`
# — the base and the path joined without a separator — which 404s and logs
# "WorkerService error". R2024b Update 6 does not do this. It costs the
# desktop's own state persistence, not the session, so it is a known blemish
# rather than a blocker. Recheck it when moving again.
#
# Keep this digest identical to matlab-vscode's: the two templates seed the
# same shared per-user home volume and must be on the same MATLAB build.
FROM mathworks/matlab:r2025b@sha256:7528b0873df0c6b640013cc37cceb848c60261aa2a7e44bd64387be7678b0ff0

USER root

# openssh-client brings ssh-keygen and ssh, so a student can generate a key in
# the workspace and clone their own GitLab/GitHub project over SSH
# (computor-org/issues#391). One key covers every workspace they ever open:
# ~/.ssh sits in the shared per-user home volume. The Debian-based templates
# already carry the package; the MathWorks base image does not.
RUN export DEBIAN_FRONTEND=noninteractive \
    && apt-get update \
    && apt-get install --yes --no-install-recommends \
        ca-certificates \
        curl \
        git \
        openssh-client \
        socat \
    && rm -rf /var/lib/apt/lists/*

# The same toolboxes as the grading image (docker/matlab/Dockerfile): the base
# image carries MATLAB only, and course code (e.g. `fit` from the Curve Fitting
# Toolbox) must run in the workspace as it does when graded. mpm adds them to
# the MATLAB already in the image; MATLAB_RELEASE must match the base image, or
# mpm installs a second MATLAB instead. ADDITIONAL_PRODUCTS and MPM_SHA256 are
# (and MPM_URL) identical in docker/matlab and both matlab templates
# (test_matlab_images_in_sync.py), so the two templates also share this layer.
ARG MATLAB_RELEASE=r2025b
ARG ADDITIONAL_PRODUCTS="Symbolic_Math_Toolbox Statistics_and_Machine_Learning_Toolbox Curve_Fitting_Toolbox Deep_Learning_Toolbox Signal_Processing_Toolbox DSP_System_Toolbox Wavelet_Toolbox"
ARG MPM_URL=https://ssd.mathworks.com/supportfiles/downloads/mpm/2026.7/glnxa64/mpm
ARG MPM_SHA256=cdd1062dc8d30de2103ebf8713cb1935d732db6d90a69718e0d49616325f3fef
RUN set -eux; \
    matlab_root="$(dirname "$(dirname "$(readlink -f "$(command -v matlab)")")")"; \
    grep -qi "<release>${MATLAB_RELEASE}</release>" "${matlab_root}/VersionInfo.xml"; \
    cd /tmp; \
    curl -fsSL -o mpm "${MPM_URL}"; \
    echo "${MPM_SHA256}  mpm" | sha256sum -c -; \
    chmod +x mpm; \
    ./mpm install --destination="${matlab_root}" --release="${MATLAB_RELEASE}" \
        --products ${ADDITIONAL_PRODUCTS} \
        || { cat /tmp/mathworks_root.log >&2; false; }; \
    rm -rf mpm /tmp/mathworks_root.log

# Match the uid-1000 /home/coder contract used by every workspace template.
# Keep MathWorks' original home as a runtime seed because it contains the pipx
# MATLAB Proxy installation and preferences hidden by the shared-home mount.
RUN set -eux; \
    existing_user="$(getent passwd 1000 | cut -d: -f1)"; \
    if [ -n "$existing_user" ] && [ "$existing_user" != matlab ]; then usermod --uid 11000 "$existing_user"; fi; \
    existing_group="$(getent group 1000 | cut -d: -f1)"; \
    if [ -n "$existing_group" ] && [ "$existing_group" != matlab ]; then groupmod --gid 11000 "$existing_group"; fi; \
    usermod --uid 1000 --login coder --home /home/coder matlab; \
    groupmod --gid 1000 --new-name coder matlab; \
    sed -i 's/matlab/coder/g' /etc/sudoers.d/matlab; \
    mv /etc/sudoers.d/matlab /etc/sudoers.d/coder; \
    mv /home/matlab /opt/matlab-home-seed; \
    mkdir -p /home/coder; \
    touch /home/coder/.volume-owner; \
    chown -R coder:coder /home/coder /opt/matlab-home-seed; \
    ln -s /home/coder /home/matlab

USER coder
ENV HOME=/home/coder
ENV PATH=/home/matlab/.local/bin:${PATH}
WORKDIR /home/coder
