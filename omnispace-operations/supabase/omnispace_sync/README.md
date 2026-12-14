# OmniSpace sync package

Use only the contents of [`v1.3-rev2`](v1.3-rev2/). The package archive SHA-256 is `676F176A1ACC83F071ACE3F64D18FA326E8D33D51D8C55C23121F95C57BE67CA`, and every listed file matches the package's `VERSIONS.md`.

The loose SQL files beside this README are older local drafts and are superseded. Do not run them. Follow `v1.3-rev2/INSTALL.md` on a separate `progear-staging` project restored from the Dec 14 schema export. Do not install these scripts in production until staging preflight, setup, and acceptance checks pass.

The package's test report and outputs are the Super Admin's supplied results. They were not rerun in this repository because the archive does not include the PostgreSQL fixture directories referenced by its runner. Staging query outputs are still required.
