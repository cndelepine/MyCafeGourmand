import {
  closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync,
  mkdtempSync, readSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync, type BigIntStats
} from "node:fs";
import path from "node:path";
import { pathMatchesFileDescriptor, sameFileSystemIdentity } from "../../src/content/file-system-identity";

export function preparePrivateDirectory(input: string, repository: string) {
  const directory = path.resolve(input);
  if (!path.isAbsolute(input) || directory !== input
    || directory === repository || directory.startsWith(`${repository}${path.sep}`)
    || repository.startsWith(`${directory}${path.sep}`) || directory === path.parse(directory).root) {
    throw new Error("Use one exact absolute private directory outside Git and public application directories.");
  }
  const parts = directory.slice(path.parse(directory).root.length).split(path.sep);
  let current = path.parse(directory).root;
  for (const [position, part] of parts.entries()) {
    current = path.join(current, part);
    if (!existsSync(current)) {
      if (position !== parts.length - 1) {
        throw new Error("The explicitly selected private parent directory must already exist.");
      }
      mkdirSync(current, { mode: 0o700 });
    }
    const stats = lstatSync(current);
    if (stats.isSymbolicLink() || !stats.isDirectory() || existsSync(path.join(current, ".git"))) {
      throw new Error("Private storage rejects symbolic links, Git directories and non-directory ancestors.");
    }
  }
  const stats = lstatSync(directory);
  if (realpathSync(directory) !== directory || (stats.mode & 0o077) !== 0
    || (process.getuid !== undefined && stats.uid !== process.getuid())) {
    throw new Error("The private directory must be owned by this user, with permissions 0700 and no symbolic links.");
  }
  assertPrivateFiles(directory);
  return directory;
}

export function assertPrivateFiles(directory: string) {
  const allowed = new Set(["store.sqlite", "store.sqlite-journal"]);
  for (const name of readdirSync(directory)) {
    const filename = path.join(directory, name);
    const stats = lstatSync(filename);
    if (!allowed.has(name) || stats.isSymbolicLink() || !stats.isFile()
      || stats.nlink !== 1 || (stats.mode & 0o077) !== 0
      || stats.size > 67_108_864
      || (process.getuid !== undefined && stats.uid !== process.getuid())) {
      throw new Error("Private state contains an unexpected, shared, oversized or readable file; nothing was overwritten.");
    }
  }
}

export function prepareDatabaseFile(directory: string) {
  assertPrivateFiles(directory);
  const filename = path.join(directory, "store.sqlite");
  let descriptor: number | undefined;
  try {
    descriptor = openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if (error === null || typeof error !== "object" || !("code" in error) || error.code !== "EEXIST") {
      throw error;
    }
  }
  if (descriptor !== undefined) {
    try {
      if ((fstatSync(descriptor).mode & 0o077) !== 0) {
        throw new Error("Cannot establish private database permissions.");
      }
    } finally {
      closeSync(descriptor);
    }
  }
  assertPrivateFiles(directory);
  return filename;
}

export function readBoundedAsset(filename: string, maximum: number) {
  const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.nlink !== 1 || stats.size > maximum) {
      throw new Error("Only bounded regular local proof assets are allowed.");
    }
    const bytes = Buffer.alloc(maximum + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (count === 0) {
        return bytes.subarray(0, offset);
      }
      offset += count;
    }
    throw new Error("Local proof asset exceeds its size limit.");
  } finally {
    closeSync(descriptor);
  }
}

export function withPrivateRecoveryCopy<T>(
  databasePath: string,
  validateCopy: (copyPath: string) => void,
  recoverOriginal: () => T
): T {
  const directory = path.dirname(databasePath);
  assertPrivateFiles(directory);
  const directoryIdentity = lstatSync(directory, { bigint: true });
  const assertDirectory = (unchanged = true) => {
    const current = lstatSync(directory, { bigint: true });
    if (!current.isDirectory() || current.isSymbolicLink() || realpathSync(directory) !== directory
      || (unchanged ? !sameFileSystemIdentity(current, directoryIdentity)
        : current.dev !== directoryIdentity.dev || current.ino !== directoryIdentity.ino || current.mode !== directoryIdentity.mode)) {
      throw new Error("Private recovery source directory changed; no recovery was admitted.");
    }
  };
  const sources: Array<{
    filename: string;
    descriptor: number;
    identity: BigIntStats;
    bytes: Buffer;
  }> = [];
  let copyDirectory: string | undefined;
  const readBytes = (descriptor: number, size: bigint) => {
    const bytes = Buffer.alloc(Number(size));
    let offset = 0;
    while (offset < bytes.byteLength) {
      const read = readSync(descriptor, bytes, offset, bytes.byteLength - offset, offset);
      if (read === 0) {
        throw new Error("Private recovery source was truncated during reading.");
      }
      offset += read;
    }
    return bytes;
  };
  try {
    for (const filename of [databasePath, `${databasePath}-journal`]) {
      const descriptor = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
      const identity = fstatSync(descriptor, { bigint: true });
      sources.push({ filename, descriptor, identity, bytes: Buffer.alloc(0) });
      if (!identity.isFile() || identity.nlink !== 1n || (identity.mode & 0o077n) !== 0n
        || identity.size > 67_108_864n
        || process.getuid !== undefined && identity.uid !== BigInt(process.getuid())
        || !pathMatchesFileDescriptor(lstatSync(filename, { bigint: true }), identity)) {
        throw new Error("Private recovery requires bounded, owner-only, unchanged regular source files.");
      }
      sources.at(-1)!.bytes = readBytes(descriptor, identity.size);
    }
    const assertSources = () => {
      assertDirectory();
      assertPrivateFiles(directory);
      for (const source of sources) {
        if (!sameFileSystemIdentity(fstatSync(source.descriptor, { bigint: true }), source.identity)
          || !pathMatchesFileDescriptor(lstatSync(source.filename, { bigint: true }), source.identity)
          || !readBytes(source.descriptor, source.identity.size).equals(source.bytes)) {
          throw new Error("Private recovery database/journal bytes or identities changed; nothing was admitted.");
        }
      }
    };
    assertSources();
    copyDirectory = mkdtempSync(path.join(path.dirname(directory), "editor-recovery-copy-"));
    if ((lstatSync(copyDirectory).mode & 0o077) !== 0 || realpathSync(copyDirectory) !== copyDirectory) {
      throw new Error("Cannot establish an isolated owner-only recovery copy.");
    }
    for (const source of sources) {
      writeFileSync(path.join(copyDirectory, path.basename(source.filename)), source.bytes, { flag: "wx", mode: 0o600 });
    }
    validateCopy(path.join(copyDirectory, "store.sqlite"));
    assertSources();
    const result = recoverOriginal();
    const current = lstatSync(databasePath, { bigint: true });
    if (current.dev !== sources[0]!.identity.dev || current.ino !== sources[0]!.identity.ino
      || current.isSymbolicLink()) {
      throw new Error("Private recovery source identity changed during admitted rollback.");
    }
    assertDirectory(false);
    return result;
  } finally {
    for (const source of sources) {
      closeSync(source.descriptor);
    }
    if (copyDirectory !== undefined) {
      assertPrivateFiles(copyDirectory);
      for (const name of ["store.sqlite-journal", "store.sqlite"]) {
        rmSync(path.join(copyDirectory, name), { force: true });
      }
      rmdirSync(copyDirectory);
    }
  }
}
