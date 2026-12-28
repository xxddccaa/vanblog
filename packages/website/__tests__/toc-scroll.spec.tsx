// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavItem } from "../components/MarkdownTocBar/dom";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const scrollToMock = vi.fn();

vi.mock("../utils/scroll", () => ({
  scrollTo: (...args: unknown[]) => scrollToMock(...args),
}));

const sampleItems: NavItem[] = [
  { index: 0, level: 2, listNo: "1", text: "Introduction" },
  { index: 1, level: 3, listNo: "1.1", text: "Architecture" },
];

describe("MarkdownTocBar keyboard accessibility and scroll behavior", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    scrollToMock.mockReset();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: "(min-width: 1024px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as any;

    document.body.innerHTML = "";
    const article = document.createElement("div");
    article.id = "write";
    article.className = "markdown-body";

    const h2 = document.createElement("h2");
    h2.setAttribute("data-id", "Introduction");
    h2.textContent = "Introduction";
    Object.defineProperty(h2, "offsetTop", { value: 240, configurable: true });

    const h3 = document.createElement("h3");
    h3.setAttribute("data-id", "Architecture");
    h3.textContent = "Architecture";
    Object.defineProperty(h3, "offsetTop", { value: 640, configurable: true });

    article.append(h2, h3);
    document.body.appendChild(article);

    container = document.createElement("div");
    container.id = "toc-container";
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    document.body.innerHTML = "";
  });

  it("renders semantic buttons for the desktop TOC header and items and scrolls on activation", async () => {
    const { default: Core } = await import("../components/MarkdownTocBar/core");

    await act(async () => {
      root.render(
        React.createElement(Core, {
          items: sampleItems,
          headingOffset: 56,
        }),
      );
    });

    const backToTopBtn = container.querySelector(
      'button[aria-label="目录，点击返回顶部"]',
    ) as HTMLButtonElement | null;
    expect(backToTopBtn).toBeTruthy();
    expect(backToTopBtn?.type).toBe("button");

    const itemButtons = Array.from(
      container.querySelectorAll(".markdown-navigation button.title-anchor"),
    ) as HTMLButtonElement[];
    expect(itemButtons).toHaveLength(2);
    expect(itemButtons.every((btn) => btn.type === "button")).toBe(true);
    expect(itemButtons[0].getAttribute("aria-current")).toBe("location");
    expect(itemButtons[1].getAttribute("aria-current")).toBeNull();

    scrollToMock.mockClear();

    await act(async () => {
      itemButtons[1].click();
    });
    expect(scrollToMock).toHaveBeenCalledWith(window, {
      top: 584,
      easing: "ease-in-out",
      duration: 800,
    });

    scrollToMock.mockClear();

    await act(async () => {
      backToTopBtn!.click();
    });
    expect(scrollToMock).toHaveBeenCalledWith(window, {
      top: 0,
      easing: "ease-in-out",
      duration: 800,
    });
  });

  it("collapses the mobile TOC into a semantic details summary while keeping item buttons accessible", async () => {
    const { default: Core } = await import("../components/MarkdownTocBar/core");

    await act(async () => {
      root.render(
        React.createElement(Core, {
          items: sampleItems,
          headingOffset: 56,
          mobile: true,
        }),
      );
    });

    const details = container.querySelector("details.toc-mobile-details") as HTMLDetailsElement | null;
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
    expect(details?.hasAttribute("open")).toBe(false);
    const summary = details?.querySelector("summary");
    expect(summary?.textContent).toContain("\u6587\u7ae0\u76ee\u5f55 \u00b7 2 \u8282");
    expect(container.querySelector("h2")).toBeNull();

    const itemButtons = Array.from(
      container.querySelectorAll(".markdown-navigation button.title-anchor"),
    ) as HTMLButtonElement[];
    expect(itemButtons).toHaveLength(2);
    expect(itemButtons[0].type).toBe("button");
    expect(itemButtons[0].closest("details")).toBe(details);

    await act(async () => {
      details!.open = true;
    });
    expect(details?.open).toBe(true);
  });
});
