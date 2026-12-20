# Changelog

Changes to the npm package `license-worker-client` (this folder). The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
package follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - unreleased

### Added

- `LicenseClient`: `activate`, `check`, `checkOffline`, `deactivate`, the same
  client as License Worker's TypeScript client, which this folder copies.
- `verifyLicence` and `keyHash`, the verifier alone.
- `fileStorage` and `memoryStorage` from `license-worker-client/node`.
- Ed25519 through WebCrypto, and through Node's own `crypto` where WebCrypto
  has none (older Electron and Node). No dependencies.
- Tests against License Worker's 16 shared vectors, with and without
  WebCrypto's Ed25519, and the client against a server in memory.
