"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MouseEventHandler, useState } from "react";
import { MenuItem } from "../../api/getAllData";
import { hasActiveChildMenu, isMenuItemActive } from "./navState";

function LinkItemAtom(props: {
  item: MenuItem;
  active?: boolean;
  onMouseEnter?: MouseEventHandler<HTMLLIElement>;
  onMouseLeave?: MouseEventHandler<HTMLLIElement>;
  ariaHaspopup?: "menu" | "listbox" | "true";
  ariaExpanded?: boolean;
  children?: React.ReactNode;
  clsA?: string;
  cls?: string;
}) {
  const { item, active = false } = props;
  const cls =
    "nav-item group relative h-full flex items-center transition-colors duration-150";
  const clsA = `relative h-full flex items-center px-2.5 md:px-3.5 font-medium transition-colors duration-150 ${
    active
      ? "text-blue-600 dark:text-blue-400 font-semibold"
      : "text-gray-600 hover:text-gray-900 dark:text-dark dark:hover:text-dark-hover"
  }`;

  const indicator = !props.cls ? (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-2.5 bottom-0 h-[2px] rounded-full transition-all duration-200 ${
        active
          ? "bg-blue-600 dark:bg-blue-400 opacity-100 scale-x-100"
          : "bg-gray-400 dark:bg-gray-500 opacity-0 scale-x-75 group-hover:opacity-60 group-hover:scale-x-100"
      }`}
    />
  ) : null;

  if (item.value.includes("http")) {
    return (
      <li
        onMouseEnter={props?.onMouseEnter}
        onMouseLeave={props?.onMouseLeave}
        key={item.id}
        className={props.cls ? props.cls : cls}
      >
        <a
          className={props.clsA ? props.clsA : clsA}
          href={item.value}
          target="_blank"
          rel="noopener noreferrer"
          aria-haspopup={props.ariaHaspopup}
          aria-expanded={props.ariaExpanded}
        >
          <span>{item.name}</span>
          {indicator}
        </a>
        {props?.children}
      </li>
    );
  }

  return (
    <li
      onMouseEnter={props?.onMouseEnter}
      onMouseLeave={props?.onMouseLeave}
      key={item.id}
      className={props.cls ? props.cls : cls}
    >
      <Link
        href={item.value}
        aria-current={active ? "page" : undefined}
        aria-haspopup={props.ariaHaspopup}
        aria-expanded={props.ariaExpanded}
        className="h-full flex items-center"
      >
        <div className={props.clsA ? props.clsA : clsA}>
          <span>{item.name}</span>
          {indicator}
        </div>
      </Link>
    </li>
  );
}

function LinkItemWithChildren(props: {
  item: MenuItem;
  pathname: string | null;
}) {
  const { item, pathname } = props;
  const [open, setOpen] = useState(false);
  const parentActive =
    isMenuItemActive(item.value, pathname) || hasActiveChildMenu(item, pathname);

  return (
    <div
      className="h-full relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setOpen(false);
        }
      }}
    >
      <LinkItemAtom
        item={item}
        active={parentActive}
        ariaHaspopup="menu"
        ariaExpanded={open}
      />

      <div
        className={`absolute left-0 top-full pt-1 min-w-[140px] z-[80] transition-all duration-150 ${
          open
            ? "opacity-100 translate-y-0 pointer-events-auto"
            : "opacity-0 -translate-y-1 pointer-events-none"
        }`}
      >
        <ul className="list-none m-0 px-0 py-1 rounded-lg border border-gray-200/80 dark:border-dark-2 card-shadow dark:card-shadow-dark vb-surface-card-subtle dark:text-dark">
          {item.children?.map((child) => {
            const childActive = isMenuItemActive(child.value, pathname);
            return (
              <LinkItemAtom
                item={child}
                active={childActive}
                key={child.id}
                clsA={`w-full flex items-center px-3.5 py-2 text-sm whitespace-nowrap ${
                  childActive
                    ? "text-blue-600 dark:text-blue-400 font-semibold"
                    : "text-gray-700 dark:text-dark"
                }`}
                cls="cursor-pointer flex items-center w-full hover:bg-gray-100 dark:hover:bg-dark-2 transition-colors"
              />
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export default function (props: { item: MenuItem }) {
  const { item } = props;
  const pathname = usePathname();

  if (!item.children || item.children.length === 0) {
    return (
      <LinkItemAtom
        item={item}
        active={isMenuItemActive(item.value, pathname)}
      />
    );
  }

  return <LinkItemWithChildren item={item} pathname={pathname} />;
}
