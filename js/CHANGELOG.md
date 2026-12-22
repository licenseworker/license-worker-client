# Changelog

Changes to the npm package `license-worker-client` (this folder). The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
package follows [Semantic Versioning](https://semver.org/).

## [0.2.1] - 2026-12-22

### Fixed

- **Activating over a held licence no longer takes a second seat.**
  `activate()` stored the new licence but never released the instance this
  device already held, so re-activating the same key, or entering another one,
  left the old activation counting against its key's seats. Now, once the new
  licence is verified and saved, the old instance is deactivated with its own
  key, best-effort: a failed release does not fail the activation, a refused
  activation leaves the old licence alone, and nothing is released when the
  server returns the same instance. The latest time the device has seen also
  survives a new activation. Copied from License Worker's client.

## [0.2.0] - 2026-12-21

### Added

- `startTrial(email, productId?)`: asks the server to mail a trial key
  (`POST /v1/trials`, License Worker 1.12).
- `status.trial`: `true` when the signed licence is a trial.

## [0.1.0] - 2026-12-21

### Added

- `LicenseClient`: `activate`, `check`, `checkOffline`, `deactivate`, the same
  client as License Worker's TypeScript client, which this folder copies.
- `verifyLicence` and `keyHash`, the verifier alone.
- `fileStorage` and `memoryStorage` from `license-worker-client/node`.
- Ed25519 through WebCrypto, and through Node's own `crypto` where WebCrypto
  has none (older Electron and Node). No dependencies.
- Tests against License Worker's 16 shared vectors, with and without
  WebCrypto's Ed25519, and the client against a server in memory.
