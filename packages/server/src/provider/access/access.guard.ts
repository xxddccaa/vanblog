import { Injectable, CanActivate, ExecutionContext, Logger } from '@nestjs/common';

import {
  pathPermissionMap,
  permissionRoutes,
  publicRoutes,
  relatedPermissionRouteMap,
  superAdminOnlyRoutePrefixes,
} from 'src/types/access/access';
import { isRouteAllowedForApiTokenScopes, normalizeRouteKey } from 'src/types/access/tokenScopes';

@Injectable()
export class AccessGuard implements CanActivate {
  logger = new Logger(AccessGuard.name);
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    return await this.validateRequest(request);
  }
  async validateRequest(request: any) {
    try {
      const path = request.route.path;
      const method = Object.keys(request.route.methods)[0];
      const rawKey = `${method}-${path}`;
      const normalizedKey = normalizeRouteKey(method, path);
      const user = request.user;
      if (!user) {
        // Defer anonymous requests to upstream auth guards.
        return true;
      }
      if (user.tokenType === 'api') {
        return isRouteAllowedForApiTokenScopes(normalizedKey, user.scopes);
      }
      if (user.id == 0) {
        // Session super admin has full route access.
        return true;
      } else {
        if (superAdminOnlyRoutePrefixes.some((prefix) => rawKey.startsWith(prefix))) {
          return false;
        }
        if (publicRoutes.includes(rawKey)) {
          return true;
        }
        // Collaborators follow role permissions below.
        const { permissions } = user || {};
        if (!Array.isArray(permissions) || permissions.length == 0) {
          return false;
        } else {
          if (permissions.includes('all')) {
            return true;
          } else {
            if (permissionRoutes.includes(rawKey)) {
              const p = pathPermissionMap[rawKey];

              return permissions.includes(p);
            } else if (relatedPermissionRouteMap[rawKey]?.length) {
              return relatedPermissionRouteMap[rawKey].some((permission) =>
                permissions.includes(permission),
              );
            } else {
              return false;
            }
          }
        }
      }
    } catch (err) {
      this.logger.warn(`权限校验异常，已拒绝请求: ${err?.message || err}`);
      return false;
    }
  }
}
