import request from '@/services/request';
import type { ApiResponse, IdParam, RequestPayload } from '../types';

export async function importAll(): Promise<ApiResponse> {
  return request('/api/admin/backup/import', {
    method: 'POST',
  });
}

export async function getBackupImportStatus(jobId: IdParam): Promise<ApiResponse> {
  return request(`/api/admin/backup/import/status/${jobId}`, {
    method: 'GET',
  });
}

export async function exportAll(): Promise<Blob> {
  return request('/api/admin/backup/export', {
    method: 'GET',
    skipErrorHandler: true,
    responseType: 'blob',
  });
}

export async function clearAllData(): Promise<ApiResponse> {
  return request('/api/admin/backup/clear-all', {
    method: 'POST',
  });
}

export async function getAutoBackupSetting(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/setting', {
    method: 'GET',
  });
}

export async function updateAutoBackupSetting(data: RequestPayload): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/setting', {
    method: 'PUT',
    data,
  });
}

export async function triggerAutoBackup(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/trigger', {
    method: 'POST',
  });
}

export async function getAutoBackupFiles(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/files', {
    method: 'GET',
  });
}

export async function getAliyunpanStatus(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/status', {
    method: 'GET',
  });
}

export async function startAliyunpanLogin(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/login', {
    method: 'POST',
  });
}

export async function completeAliyunpanLogin(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/complete-login', {
    method: 'POST',
  });
}

export async function checkAliyunpanLogin(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/check-login', {
    method: 'POST',
  });
}

export async function logoutAliyunpan(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/logout', {
    method: 'POST',
  });
}

export async function testAliyunpanConnection(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/test', {
    method: 'POST',
  });
}

export async function triggerAliyunpanSync(): Promise<ApiResponse> {
  return request('/api/admin/auto-backup/aliyunpan/sync', {
    method: 'POST',
  });
}
