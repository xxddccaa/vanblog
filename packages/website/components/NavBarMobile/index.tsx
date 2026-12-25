"use client";

import { slide as Menu } from "react-burger-menu";
import Link from "../Link";
import { useCallback, useEffect, useLayoutEffect, useMemo } from "react";
import { MenuItem } from "../../api/getAllData";
import { useNavPathname } from '../NavBar/useNavPathname';
import { isMenuItemActive, normalizeDisplayMenus } from "../NavBar/navState";
import { acquireBodyScrollLock } from "../../utils/bodyScrollLock";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export default function (props: {
  isOpen: boolean;
  setIsOpen: (i: boolean) => void;
  showFriends: "true" | "false";
  showAdminButton: "true" | "false";
  menus: MenuItem[];
}) {
  const pathname = useNavPathname();
  
  const displayMenus = useMemo(
    () => normalizeDisplayMenus(props.menus, pathname),
    [props.menus, pathname],
  );

  useIsomorphicLayoutEffect(() => {
    if (!props.isOpen) {
      return;
    }
    return acquireBodyScrollLock();
  }, [props.isOpen]);

  const renderItem = useCallback((item: MenuItem, isSub?: boolean) => {
    const active = isMenuItemActive(item.value, pathname);
    if (item.value.includes("http")) {
      return (
        <li
          className="side-bar-item dark:border-dark-2 dark:hover:bg-dark-2"
          key={item.id}
        >
          <a
            className={`w-full inline-block  ${isSub ? "px-6" : "px-4"}`}
            target="_blank"
            rel="noopener noreferrer"
            href={item.value}
          >
            {item.name}
          </a>
        </li>
      );
    } else {
      return (
        <li
          className={`side-bar-item dark:border-dark-2 dark:hover:bg-dark-2 ${
            active ? "text-blue-600 dark:text-blue-400 font-semibold" : ""
          }`}
          key={item.id}
        >
          <Link href={item.value} aria-current={active ? "page" : undefined}>
            <div className={`w-full inline-block  ${isSub ? "px-8" : "px-4"}`}>
              {item.name}
            </div>
          </Link>
        </li>
      );
    }
  }, [pathname]);
  
  const renderLinks = useCallback(() => {
    const arr: any[] = [];
    displayMenus.forEach((item) => {
      arr.push(renderItem(item));
      if (item.children && item.children.length > 0) {
        item.children.forEach((i) => {
          arr.push(renderItem(i, true));
        });
      }
    });
    return arr;
  }, [displayMenus, renderItem]);

  return (
    <>
      <div>
        <Menu
          id="nav-mobile"
          disableAutoFocus={true}
          customCrossIcon={false}
          customBurgerIcon={false}
          styles={{}}
          itemListElement="nav"
          isOpen={props.isOpen}
          onStateChange={(state) => {
            props.setIsOpen(state.isOpen);
          }}
        >
          <ul
            onClick={() => {
              props.setIsOpen(false);
            }}
            className="list-none m-0 p-0 sm:flex h-full items-center text-sm text-gray-600 hidden divide-y divide-dashed dark:text-dark"
          >
            {renderLinks()}
            {props.showAdminButton == "true" && (
              <li
                className="side-bar-item dark:border-dark-2 dark:hover:bg-dark-2"
                key={"rss-phone-nav-btn"}
              >
                <a
                  className="w-full inline-block px-4 "
                  target="_blank"
                  rel="noopener noreferrer"
                  href={"/admin"}
                >
                  {"后台"}
                </a>
              </li>
            )}
          </ul>
        </Menu>
      </div>
    </>
  );
}
