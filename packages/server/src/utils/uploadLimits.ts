import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';

const MB = 1024 * 1024;

export const ADMIN_UPLOAD_LIMITS = {
  img: {
    fileSize: 20 * MB,
    files: 1,
    fields: 10,
    parts: 12,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
    headerPairs: 40,
  },
  init: {
    fileSize: 10 * MB,
    files: 1,
    fields: 10,
    parts: 12,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
    headerPairs: 40,
  },
  font: {
    fileSize: 25 * MB,
    files: 1,
    fields: 10,
    parts: 12,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
    headerPairs: 40,
  },
  customPage: {
    fileSize: 20 * MB,
    files: 1,
    fields: 10,
    parts: 12,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
    headerPairs: 40,
  },
  music: {
    fileSize: 50 * MB,
    files: 1,
    fields: 10,
    parts: 12,
    fieldNameSize: 64,
    fieldSize: 16 * 1024,
    headerPairs: 40,
  },
  backup: {
    fileSize: 50 * MB,
    files: 1,
    fields: 20,
    parts: 24,
    fieldNameSize: 64,
    fieldSize: 64 * 1024,
    headerPairs: 40,
  },
} as const;

export type AdminUploadKind = keyof typeof ADMIN_UPLOAD_LIMITS;

export function createAdminUploadMulterOptions(kind: AdminUploadKind): MulterOptions {
  return {
    limits: {
      ...ADMIN_UPLOAD_LIMITS[kind],
    },
  };
}
