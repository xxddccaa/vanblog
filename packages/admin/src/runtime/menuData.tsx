import {
  ApartmentOutlined,
  CompassOutlined,
  ContainerOutlined,
  FolderOutlined,
  FormOutlined,
  MessageOutlined,
  PictureOutlined,
  ReadOutlined,
  SmileOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';

export interface AdminMenuItem {
  path?: string;
  name?: string;
  icon?: ReactNode;
  [key: string]: any;
}

export interface AdminLayoutMenuConfigItem {
  key: string;
  name?: string;
  icon?: string;
  visible?: boolean;
  order: number;
}

export interface AdminLayoutConfig {
  menuItems?: AdminLayoutMenuConfigItem[];
  [key: string]: any;
}

const MENU_PATH_TO_KEY: Record<string, string> = {
  '/welcome': 'welcome',
  '/article': 'article',
  '/moment': 'moment',
  '/nav': 'nav',
  '/draft': 'draft',
  '/document': 'document',
  '/mindmap': 'mindmap',
  '/static/img': 'static',
  '/site': 'site',
};

export const ADMIN_MENU_ICON_MAPPING: Record<string, ReactNode> = {
  smile: <SmileOutlined />,
  form: <FormOutlined />,
  message: <MessageOutlined />,
  compass: <CompassOutlined />,
  container: <ContainerOutlined />,
  apartment: <ApartmentOutlined />,
  picture: <PictureOutlined />,
  read: <ReadOutlined />,
  tool: <ToolOutlined />,
  folder: <FolderOutlined />,
};

export function buildConfiguredAdminMenus(
  menuList: AdminMenuItem[],
  adminLayoutConfig?: AdminLayoutConfig | null,
): AdminMenuItem[] {
  if (!adminLayoutConfig || !adminLayoutConfig.menuItems) {
    return menuList;
  }

  const menuMapping: Record<string, AdminMenuItem> = {};
  menuList.forEach((menu) => {
    const key = menu.path ? MENU_PATH_TO_KEY[menu.path] : undefined;
    if (key) {
      menuMapping[key] = menu;
    }
  });

  return adminLayoutConfig.menuItems
    .filter((item) => item.visible)
    .sort((a, b) => a.order - b.order)
    .map((item): AdminMenuItem | null => {
      const originalMenu = menuMapping[item.key];
      if (!originalMenu) {
        return null;
      }
      return {
        ...originalMenu,
        name: item.name,
        icon: (item.icon ? ADMIN_MENU_ICON_MAPPING[item.icon] : undefined) || originalMenu.icon,
      };
    })
    .filter((item): item is AdminMenuItem => item !== null);
}
