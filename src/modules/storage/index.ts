/**
 * Object storage. Two buckets: "public" (product images) and "private"
 * (digital products, charity documents). Every key starts with "<storeId>/".
 * Local-disk driver for development and tests; an S3/R2 driver implements the same interface.
 */
import { mkdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

export type Bucket = "public" | "private";

export interface ObjectStorage {
  put(bucket: Bucket, key: string, data: Buffer, contentType: string): Promise<void>;
  get(bucket: Bucket, key: string): Promise<Buffer>;
  exists(bucket: Bucket, key: string): Promise<boolean>;
  /** Removes an object; missing objects are not an error. */
  delete(bucket: Bucket, key: string): Promise<void>;
}

function safePath(bucket: Bucket, key: string) {
  if (key.includes("..") || key.startsWith("/")) throw new Error("invalid storage key");
  return path.join(path.resolve(env().STORAGE_DIR), bucket, key);
}

export const localStorage: ObjectStorage = {
  async put(bucket, key, data) {
    const p = safePath(bucket, key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data);
  },
  async get(bucket, key) {
    return readFile(safePath(bucket, key));
  },
  async exists(bucket, key) {
    return stat(safePath(bucket, key)).then(
      () => true,
      () => false,
    );
  },
  async delete(bucket, key) {
    await rm(safePath(bucket, key), { force: true });
  },
};

export const storage = (): ObjectStorage => localStorage;

export function storeKey(storeId: string, ...parts: string[]) {
  return [storeId, ...parts].join("/");
}

/** Refuses any key outside the store's prefix. */
export function assertKeyInStore(key: string, storeId: string) {
  if (!key.startsWith(`${storeId}/`)) throw new Error("storage key does not belong to store");
}
