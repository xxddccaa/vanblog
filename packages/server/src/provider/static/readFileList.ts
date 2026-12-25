import * as fs from 'fs';
import * as path from 'path';

const DEFAULT_STAT_CONCURRENCY = 8;

enum FileType {
  'directory',
  'file',
}

export interface IFile {
  title: string;
  key: string;
  type: 'directory' | 'file';
  parent: string;
  mtime: number;
  isLeaf?: boolean;
  children?: IFile[];
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) {
    return [];
  }
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, Math.trunc(concurrency)), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      }
    }),
  );
  return results;
}

export function dirSort(a: IFile, b: IFile) {
  if (a.type !== b.type) return FileType[a.type] < FileType[b.type] ? -1 : 1;
  if (a.mtime !== b.mtime) return a.mtime > b.mtime ? -1 : 1;
  return 0;
}

export async function readDirs(
  dir: string,
  baseDir = '',
  blacklist: string[] = [],
): Promise<IFile[]> {
  const relativePath = path.relative(baseDir, dir);
  await fs.promises.mkdir(dir, { recursive: true });
  const files = (await fs.promises.readdir(dir)).filter((x) => !blacklist.includes(x));
  const result = await mapWithConcurrency(files, DEFAULT_STAT_CONCURRENCY, async (file) => {
    const subPath = path.join(dir, file);
    const stats = await fs.promises.stat(subPath);
    const key = path.join(relativePath, file);
    if (stats.isDirectory()) {
      return {
        title: file,
        key,
        type: 'directory' as const,
        parent: relativePath,
        mtime: stats.mtime.getTime(),
        children: (await readDirs(subPath, baseDir)).sort(dirSort),
      };
    }
    return {
      title: file,
      type: 'file' as const,
      isLeaf: true,
      key,
      parent: relativePath,
      mtime: stats.mtime.getTime(),
    };
  });
  return result.sort(dirSort);
}

export async function readDir(dir: string, baseDir = '', blacklist: string[] = []) {
  const relativePath = path.relative(baseDir, dir);
  const files = (await fs.promises.readdir(dir)).filter((x) => !blacklist.includes(x));
  return await mapWithConcurrency(files, DEFAULT_STAT_CONCURRENCY, async (file) => {
    const subPath = path.join(dir, file);
    const stats = await fs.promises.stat(subPath);
    const key = path.join(relativePath, file);
    return {
      title: file,
      type: stats.isDirectory() ? 'directory' : 'file',
      key,
      parent: relativePath,
    };
  });
}
