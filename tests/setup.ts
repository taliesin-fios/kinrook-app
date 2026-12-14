import '@testing-library/jest-dom';

// ── IndexedDB mock ────────────────────────────────────────────────────────────
// jsdom does not ship IndexedDB. fake-indexeddb (a dev dependency) fills the
// gap, and the idb package uses it in tests.

// Vitest runs in jsdom; fake-indexeddb patches the global IDBFactory.
import 'fake-indexeddb/auto';

// ── Web Crypto mock ───────────────────────────────────────────────────────────
// jsdom provides a WebCrypto stub. No additional setup needed for SHA-256.
