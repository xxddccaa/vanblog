const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const DEFAULT_BASE_URL = process.env.VANBLOG_TEST_BASE_URL || 'http://127.0.0.1:18080';

/**
 * Resolve an existing Chromium binary path for Playwright, falling back to
 * downloaded browser revisions in the Playwright cache when the pinned version
 * bundled with `@playwright/test` is absent.
 */
function resolveChromiumExecutablePath(playwrightChromium = chromium) {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    typeof playwrightChromium?.executablePath === 'function'
      ? playwrightChromium.executablePath()
      : '',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const entries = fs
      .readdirSync(cacheRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
      .sort(
        (a, b) =>
          Number(b.name.replace('chromium-', '')) - Number(a.name.replace('chromium-', '')),
      );

    for (const entry of entries) {
      const linux64 = path.join(cacheRoot, entry.name, 'chrome-linux64', 'chrome');
      if (fs.existsSync(linux64)) {
        return linux64;
      }
      const linux = path.join(cacheRoot, entry.name, 'chrome-linux', 'chrome');
      if (fs.existsSync(linux)) {
        return linux;
      }
    }
  }

  return undefined;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  return { response, body };
}

function readDebugSuperSecret() {
  const inlineSecret =
    process.env.VANBLOG_TEST_DEBUG_SUPER_TOKEN || process.env.VAN_BLOG_DEBUG_SUPER_TOKEN || '';
  if (inlineSecret) {
    return inlineSecret.trim();
  }
  const tokenFile = process.env.VANBLOG_TEST_DEBUG_TOKEN_FILE || '';
  if (tokenFile && fs.existsSync(tokenFile)) {
    return fs.readFileSync(tokenFile, 'utf8').trim();
  }
  return '';
}

async function fetchDebugAuth(baseUrl) {
  const secret = readDebugSuperSecret();
  assert.ok(
    secret,
    'Missing VANBLOG_TEST_DEBUG_SUPER_TOKEN (or VAN_BLOG_DEBUG_SUPER_TOKEN / VANBLOG_TEST_DEBUG_TOKEN_FILE).',
  );
  const { response, body } = await fetchJson(`${baseUrl}/api/admin/auth/debug-token`, {
    headers: { 'x-debug-super-token': secret },
  });
  assert.equal(response.status, 200, `debug-token failed: ${JSON.stringify(body)}`);
  assert.equal(body?.statusCode, 200, `debug-token failed: ${JSON.stringify(body)}`);
  assert.ok(body?.data?.token, 'debug-token response did not contain a token');
  return body.data;
}

async function openAdminRoute(page, route, baseUrl) {
  const origin = baseUrl || new URL(page.url()).origin;
  await page.goto(`${origin}/admin${route}`, { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForLoadState('networkidle', { timeout: 5000 });
  } catch {
    await page.waitForTimeout(1500);
  }
}

async function setSiderCollapsed(page, collapsed) {
  await page.waitForSelector('.ant-pro-sider .ant-menu-item', { timeout: 30000 });
  const currentlyCollapsed = await page.evaluate(() => {
    const sider = document.querySelector('.ant-pro-sider');
    return Boolean(
      sider &&
        (sider.classList.contains('ant-pro-sider-collapsed') ||
          sider.classList.contains('ant-layout-sider-collapsed')),
    );
  });

  if (currentlyCollapsed !== collapsed) {
    await page.click('.ant-pro-sider-collapsed-button');
    await page.waitForTimeout(450);
  }
}

/**
 * Verifies expanded and collapsed sidebar geometry, logo centering and aspect
 * ratio preservation, icon opacity through ancestors, and submenu popup rendering.
 */
async function assertCollapsedAndExpandedSiderGeometry(page, baseUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminRoute(page, '/welcome', baseUrl);
  await setSiderCollapsed(page, false);

  const expandedSnapshot = await page.evaluate(() => {
    const sider = document.querySelector('.ant-pro-sider');
    const siderRect = sider.getBoundingClientRect();
    const logoImg = document.querySelector('[data-testid="admin-sider-logo"] img');
    const logoRect = logoImg ? logoImg.getBoundingClientRect() : null;
    const logoCs = logoImg ? getComputedStyle(logoImg) : null;

    const getEffectiveOpacity = (el) => {
      let cur = el;
      let opacity = 1;
      while (cur && cur !== document.body) {
        const cs = getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        opacity *= parseFloat(cs.opacity);
        if (cur === sider) break;
        cur = cur.parentElement;
      }
      return opacity;
    };

    const mainItems = Array.from(document.querySelectorAll('.ant-pro-sider .ant-pro-sider-menu > li')).map(
      (li) => {
        const icon = li.querySelector('.anticon, svg');
        const r = icon ? icon.getBoundingClientRect() : null;
        return {
          width: r ? r.width : 0,
          height: r ? r.height : 0,
          left: r ? r.left : 0,
          right: r ? r.right : 0,
          effectiveOpacity: icon ? getEffectiveOpacity(icon) : 0,
        };
      },
    );

    const footerItems = Array.from(
      document.querySelectorAll('[data-testid="admin-sider-footer-actions"] .ant-menu-item'),
    ).map((li) => {
      const icon = li.querySelector('.anticon');
      const r = icon ? icon.getBoundingClientRect() : null;
      return {
        width: r ? r.width : 0,
        height: r ? r.height : 0,
        left: r ? r.left : 0,
        right: r ? r.right : 0,
        effectiveOpacity: icon ? getEffectiveOpacity(icon) : 0,
      };
    });

    return {
      siderRect: { left: siderRect.left, right: siderRect.right, width: siderRect.width },
      logo: logoImg
        ? {
            width: logoRect.width,
            height: logoRect.height,
            left: logoRect.left,
            right: logoRect.right,
            objectFit: logoCs.objectFit,
            naturalWidth: logoImg.naturalWidth,
            naturalHeight: logoImg.naturalHeight,
          }
        : null,
      mainItems,
      footerItems,
    };
  });

  assert.ok(
    expandedSnapshot.siderRect.width >= 140,
    `expected expanded sider width >= 140, got ${expandedSnapshot.siderRect.width}`,
  );
  assert.ok(expandedSnapshot.logo, 'expanded sider logo image is missing');
  assert.equal(
    expandedSnapshot.logo.objectFit,
    'contain',
    'logo image must use object-fit: contain to preserve SVG aspect ratio',
  );
  assert.ok(
    expandedSnapshot.logo.naturalWidth > 0 && expandedSnapshot.logo.naturalHeight > 0,
    'logo image failed to decode',
  );
  assert.ok(
    expandedSnapshot.mainItems.length >= 5,
    `expected >= 5 main menu items, got ${expandedSnapshot.mainItems.length}`,
  );
  assert.equal(
    expandedSnapshot.footerItems.length,
    4,
    `expected 4 footer menu items, got ${expandedSnapshot.footerItems.length}`,
  );

  for (const [idx, item] of [...expandedSnapshot.mainItems, ...expandedSnapshot.footerItems].entries()) {
    assert.ok(
      item.effectiveOpacity >= 0.99 && item.width >= 14 && item.height >= 14,
      `expanded icon #${idx} not visibly rendered: ${JSON.stringify(item)}`,
    );
  }

  await setSiderCollapsed(page, true);

  const collapsedSnapshot = await page.evaluate(() => {
    const sider = document.querySelector('.ant-pro-sider');
    const siderRect = sider.getBoundingClientRect();
    const siderCs = getComputedStyle(sider);
    const childrenEl = sider.querySelector('.ant-layout-sider-children') || sider;
    const childrenCs = getComputedStyle(childrenEl);
    const innerLeft = siderRect.left + (parseFloat(childrenCs.paddingLeft) || 0);
    const innerRight =
      siderRect.right -
      (parseFloat(childrenCs.paddingRight) || 0) -
      (parseFloat(siderCs.borderRightWidth) || 0);
    const innerCenter = (innerLeft + innerRight) / 2;

    const getEffectiveOpacity = (el) => {
      let cur = el;
      let opacity = 1;
      while (cur && cur !== document.body) {
        const cs = getComputedStyle(cur);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        opacity *= parseFloat(cs.opacity);
        if (cur === sider) break;
        cur = cur.parentElement;
      }
      return opacity;
    };

    const logoImg = document.querySelector('[data-testid="admin-sider-logo"] img');
    const logoRect = logoImg ? logoImg.getBoundingClientRect() : null;
    const logoCs = logoImg ? getComputedStyle(logoImg) : null;
    const collapseBtn = document.querySelector('.ant-pro-sider-collapsed-button');
    const collapseBtnRect = collapseBtn ? collapseBtn.getBoundingClientRect() : null;
    const indicator = document.querySelector('.admin-sider-sliding-indicator.is-visible');
    const indicatorRect = indicator ? indicator.getBoundingClientRect() : null;

    const measureMenuGroup = (selector) =>
      Array.from(document.querySelectorAll(selector)).map((li, index) => {
        const liRect = li.getBoundingClientRect();
        const icon = li.querySelector('.anticon');
        const iconRect = icon ? icon.getBoundingClientRect() : null;
        return {
          index,
          liRect: { left: liRect.left, right: liRect.right, width: liRect.width },
          icon: iconRect
            ? {
                left: iconRect.left,
                right: iconRect.right,
                width: iconRect.width,
                height: iconRect.height,
                center: (iconRect.left + iconRect.right) / 2,
                effectiveOpacity: getEffectiveOpacity(icon),
              }
            : null,
        };
      });

    return {
      isCollapsedClass:
        sider.classList.contains('ant-pro-sider-collapsed') ||
        sider.classList.contains('ant-layout-sider-collapsed'),
      siderRect: {
        left: siderRect.left,
        right: siderRect.right,
        width: siderRect.width,
        innerLeft,
        innerRight,
        innerCenter,
      },
      logo: logoRect
        ? {
            left: logoRect.left,
            right: logoRect.right,
            width: logoRect.width,
            height: logoRect.height,
            center: (logoRect.left + logoRect.right) / 2,
            objectFit: logoCs.objectFit,
          }
        : null,
      collapseBtnRect: collapseBtnRect
        ? { left: collapseBtnRect.left, right: collapseBtnRect.right }
        : null,
      indicatorRect: indicatorRect
        ? { left: indicatorRect.left, right: indicatorRect.right, width: indicatorRect.width }
        : null,
      mainItems: measureMenuGroup('.ant-pro-sider .ant-pro-sider-menu > li'),
      footerItems: measureMenuGroup('[data-testid="admin-sider-footer-actions"] .ant-menu-item'),
    };
  });

  assert.equal(collapsedSnapshot.isCollapsedClass, true, 'sider missing collapsed class');
  assert.ok(
    collapsedSnapshot.siderRect.width >= 48 && collapsedSnapshot.siderRect.width <= 88,
    `unexpected collapsed sider width: ${collapsedSnapshot.siderRect.width}`,
  );

  const { siderRect, logo, collapseBtnRect, indicatorRect } = collapsedSnapshot;
  assert.ok(logo, 'collapsed sider logo image missing');
  assert.equal(logo.objectFit, 'contain', 'collapsed logo must preserve aspect ratio');
  assert.ok(
    logo.width >= 20 && logo.height >= 20,
    `collapsed logo collapsed in size: ${JSON.stringify(logo)}`,
  );
  assert.ok(
    logo.left >= siderRect.left && logo.right <= siderRect.right,
    `collapsed logo overflows sider bounds: logo=${JSON.stringify(logo)}, sider=${JSON.stringify(siderRect)}`,
  );
  assert.ok(
    Math.abs(logo.center - siderRect.innerCenter) <= 3,
    `collapsed logo is off-center (${logo.center} vs ${siderRect.innerCenter})`,
  );
  if (collapseBtnRect) {
    assert.ok(
      logo.right <= collapseBtnRect.left + 1,
      `collapsed logo overlaps collapse button: logoRight=${logo.right}, btnLeft=${collapseBtnRect.left}`,
    );
  }
  if (indicatorRect) {
    assert.ok(
      indicatorRect.left >= siderRect.left - 1 && indicatorRect.right <= siderRect.right + 1,
      `collapsed sliding indicator overflows sider: ${JSON.stringify(indicatorRect)}`,
    );
  }

  assert.ok(
    collapsedSnapshot.mainItems.length >= 5,
    `expected >= 5 collapsed main menu items, got ${collapsedSnapshot.mainItems.length}`,
  );
  for (const item of collapsedSnapshot.mainItems) {
    assert.ok(item.icon, `collapsed main menu item #${item.index} is missing .anticon`);
    assert.ok(
      item.icon.effectiveOpacity >= 0.99 && item.icon.width >= 14 && item.icon.height >= 14,
      `collapsed main menu icon #${item.index} is invisible or zero-sized: ${JSON.stringify(item)}`,
    );
    assert.ok(
      item.icon.left >= item.liRect.left - 1 && item.icon.right <= item.liRect.right + 1,
      `collapsed main menu icon #${item.index} overflows item bounds: ${JSON.stringify(item)}`,
    );
    assert.ok(
      item.icon.left >= siderRect.left && item.icon.right <= siderRect.right,
      `collapsed main menu icon #${item.index} overflows sider bounds: ${JSON.stringify(item)}`,
    );
    assert.ok(
      Math.abs(item.icon.center - siderRect.innerCenter) <= 4,
      `collapsed main menu icon #${item.index} is off-center (${item.icon.center} vs ${siderRect.innerCenter})`,
    );
  }

  assert.equal(
    collapsedSnapshot.footerItems.length,
    4,
    `expected 4 collapsed footer items, got ${collapsedSnapshot.footerItems.length}`,
  );
  for (const item of collapsedSnapshot.footerItems) {
    assert.ok(item.icon, `collapsed footer item #${item.index} is missing .anticon`);
    assert.ok(
      item.icon.effectiveOpacity >= 0.99 && item.icon.width >= 14 && item.icon.height >= 14,
      `collapsed footer icon #${item.index} is invisible or zero-sized: ${JSON.stringify(item)}`,
    );
    assert.ok(
      item.icon.left >= item.liRect.left - 1 && item.icon.right <= item.liRect.right + 1,
      `collapsed footer icon #${item.index} overflows item bounds: ${JSON.stringify(item)}`,
    );
    assert.ok(
      item.icon.left >= siderRect.left && item.icon.right <= siderRect.right,
      `collapsed footer icon #${item.index} overflows sider bounds: ${JSON.stringify(item)}`,
    );
    assert.ok(
      Math.abs(item.icon.center - siderRect.innerCenter) <= 4,
      `collapsed footer icon #${item.index} is off-center (${item.icon.center} vs ${siderRect.innerCenter})`,
    );
  }

  // Clicking a submenu trigger while collapsed should open its floating popup inside viewport.
  const submenuTitle = page.locator('.ant-pro-sider .ant-menu-submenu-title').first();
  if ((await submenuTitle.count()) > 0) {
    await submenuTitle.click();
    const popup = page.locator('.ant-menu-submenu-popup:not(.ant-menu-submenu-hidden)').first();
    await popup.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(350);
    const popupRect = await popup.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
        viewportWidth: window.innerWidth,
      };
    });
    assert.ok(
      popupRect && popupRect.width > 80 && popupRect.height > 30,
      `collapsed submenu popup failed to appear cleanly: ${JSON.stringify(popupRect)}`,
    );
    assert.ok(
      popupRect.right <= popupRect.viewportWidth + 1,
      `collapsed submenu popup overflows viewport: ${JSON.stringify(popupRect)}`,
    );
    await page.mouse.click(siderRect.innerCenter, 12);
    await page.waitForTimeout(250);
  }

  // Expanding back should restore full width and visible text labels.
  await setSiderCollapsed(page, false);
  const reExpanded = await page.evaluate(() => {
    const sider = document.querySelector('.ant-pro-sider');
    const textEl = document.querySelector('.ant-pro-sider .ant-pro-base-menu-inline-item-text');
    const r = textEl ? textEl.getBoundingClientRect() : null;
    const cs = textEl ? getComputedStyle(textEl) : null;
    return {
      siderWidth: sider ? sider.getBoundingClientRect().width : 0,
      textWidth: r ? r.width : 0,
      textOpacity: cs ? parseFloat(cs.opacity) : 0,
    };
  });
  assert.ok(
    reExpanded.siderWidth >= 140,
    `sider failed to expand back: ${JSON.stringify(reExpanded)}`,
  );
  assert.ok(
    reExpanded.textWidth > 20 && reExpanded.textOpacity >= 0.99,
    `menu labels failed to restore after expanding: ${JSON.stringify(reExpanded)}`,
  );
}

async function assertSettingsAndDashboard(page, baseUrl) {
  const desktop = { width: 1440, height: 900 };
  await page.setViewportSize(desktop);
  const tabGaps = [];
  for (const tab of ['token', 'autoBackup']) {
    await openAdminRoute(page, `/site/setting?siteInfoTab=layout&tab=${tab}`, baseUrl);
    const tabs = await page.locator('.ant-page-header .ant-tabs-nav').first().boundingBox();
    const card = await page.locator('.ant-pro-page-container .ant-card').first().boundingBox();
    tabGaps.push(Math.round(card.y - tabs.y - tabs.height));
  }
  assert.equal(tabGaps[0], tabGaps[1], 'consistent settings tab spacing');
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForSelector('.ant-card form.ant-form-vertical');
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `backup overflow at ${width}`,
    );
  }
  await page.setViewportSize(desktop);
  await openAdminRoute(page, '/site/setting?siteInfoTab=layout', baseUrl);
  const settingsForm = await page.locator('.ant-card form').first().boundingBox();
  assert.ok(settingsForm.width <= 760, 'layout form width');

  const typeStyles = [];
  for (const route of ['/article', '/moment']) {
    await openAdminRoute(page, route, baseUrl);
    const title = page.locator('.ant-pro-table-list-toolbar-title').first();
    await title.waitFor();
    typeStyles.push(await title.evaluate((node) => getComputedStyle(node).font));
    assert.equal(await page.locator('.ant-page-header-heading-title:visible').count(), 0);
    const header = await page.locator('thead th').first().boundingBox();
    assert.ok(header.height < 50, `wrapped table header on ${route}`);
  }
  assert.equal(typeStyles[0], typeStyles[1], 'management table typography');

  await openAdminRoute(page, '/welcome', baseUrl);
  const trends = await page.getByTestId('welcome-trends').boundingBox();
  assert.ok(trends.y + trends.height <= desktop.height, 'overview trends above the fold');
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdminRoute(page, '/welcome?tab=viewer', baseUrl);
  await page.waitForSelector('.ant-segmented-item');
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'mobile traffic ranking overflow',
  );
  await page.setViewportSize(desktop);
}

async function assertAdminControlSpacing(page, baseUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminRoute(page, '/site/customPage', baseUrl);
  const firstColumn = page.locator('.card-body-full thead th').first();
  await firstColumn.waitFor({ state: 'visible' });
  const indexColumn = await firstColumn.evaluate((cell) => ({
    width: cell.offsetWidth,
    align: getComputedStyle(cell).textAlign,
  }));

  await openAdminRoute(page, '/nav?tab=tools', baseUrl);
  const tabs = await page.locator('.ant-page-header .ant-tabs-nav').first().boundingBox();
  const addTool = await page
    .getByRole('button', { name: '\u6dfb\u52a0\u5de5\u5177' })
    .boundingBox();
  const table = await page.locator('.ant-table-thead').first().boundingBox();

  await openAdminRoute(page, '/site/setting?siteInfoTab=basic', baseUrl);
  const field = (name) => page.locator(`.ant-input-affix-wrapper:has(> #${name})`);
  const author = await field('author').boundingBox();
  const description = await field('siteDesc').boundingBox();
  const reset = await page
    .getByRole('button', { name: /\u91cd\s*\u7f6e/ })
    .first()
    .boundingBox();
  await page.setViewportSize({ width: 900, height: 900 });
  await page.waitForSelector('body.admin-tablet-shell');
  const tabletAuthor = await field('author').boundingBox();
  const tabletLabel = await page.locator('label[for="author"]').boundingBox();
  assert.ok(tabletLabel?.width > 20 && tabletAuthor.width <= 400, 'tablet author field layout');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('.admin-responsive-tabs');
  const narrowAuthor = await field('author').boundingBox();

  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminRoute(page, '/site/setting?tab=customizing&customTab=animations', baseUrl);
  const switches = page.getByRole('switch');
  await switches.nth(3).waitFor({ state: 'visible' });
  const effectWidth = await switches
    .first()
    .evaluate((control) => control.closest('section, .ant-card').offsetWidth);
  const failures = [];
  if (indexColumn.align !== 'center' || indexColumn.width > 80) failures.push('index column');
  if (addTool.y - tabs.y - tabs.height < 12 || table.y - addTool.y - addTool.height < 12)
    failures.push('toolbar spacing');
  if (
    author.width > 400 ||
    description.width > 640 ||
    author.width >= description.width ||
    Math.abs(reset.x - author.x) > 2 ||
    narrowAuthor.width < 310
  )
    failures.push('basic form widths or actions');
  if (effectWidth > 800) failures.push('animation panel width');
  assert.deepEqual(failures, [], 'admin control geometry');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector('.admin-responsive-tabs');
  for (const toggle of await switches.all()) {
    if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  }
  await page.locator('.ant-slider').first().waitFor({ state: 'visible' });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'mobile effects overflow',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
}

/**
 * Verifies every AdminStyleWorkbench tab fits cleanly at 1440px and 1024px,
 * slider edge marks stay strictly inside their Card body, and live preview
 * selection never leaks unsaved preset changes into localStorage.
 */
async function assertAdminStyleWorkbenchLayout(page, baseUrl) {
  const tabs = ['风格预设', '调色微调', '材质与密度', '写作与预览', 'JSON 导入导出'];
  const viewports = [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await openAdminRoute(page, '/site/setting?tab=adminStyle', baseUrl);
    await page.waitForSelector('[data-testid="admin-preset-card-macos-studio"]', {
      timeout: 15000,
    });

    for (const tabName of tabs) {
      await page.getByRole('tab', { name: tabName }).click();
      await page.waitForTimeout(250);

      const overflowCheck = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert.ok(
        overflowCheck.scrollWidth <= overflowCheck.innerWidth + 1,
        `horizontal overflow on tab "${tabName}" at ${viewport.width}px: ${JSON.stringify(overflowCheck)}`,
      );

      if (tabName === '写作与预览') {
        const sliderGeometry = await page.evaluate(() => {
          const wrap = document.querySelector('[data-testid="admin-editor-width-slider-wrap"]');
          const slider = wrap?.querySelector('.ant-slider');
          const cardBody = slider?.closest('.ant-card-body');
          const marks = Array.from(wrap?.querySelectorAll('.ant-slider-mark-text') || []).map(
            (el) => {
              const r = el.getBoundingClientRect();
              return {
                text: (el.textContent || '').trim(),
                left: r.left,
                right: r.right,
                width: r.width,
              };
            },
          );
          const cb = cardBody ? cardBody.getBoundingClientRect() : null;
          return {
            hasWrap: Boolean(wrap),
            cardBody: cb ? { left: cb.left, right: cb.right, width: cb.width } : null,
            marks,
          };
        });

        assert.equal(sliderGeometry.hasWrap, true, 'missing slider wrapper element');
        assert.ok(sliderGeometry.cardBody, 'slider missing parent .ant-card-body');
        assert.equal(
          sliderGeometry.marks.length,
          4,
          `expected 4 width slider marks, got ${JSON.stringify(sliderGeometry.marks)}`,
        );

        sliderGeometry.marks.sort((a, b) => a.left - b.left);
        for (let i = 0; i < sliderGeometry.marks.length; i += 1) {
          const mark = sliderGeometry.marks[i];
          assert.ok(
            mark.left >= sliderGeometry.cardBody.left - 1,
            `slider mark "${mark.text}" overflows left of card body at ${viewport.width}px: ${JSON.stringify({ mark, cardBody: sliderGeometry.cardBody })}`,
          );
          assert.ok(
            mark.right <= sliderGeometry.cardBody.right + 1,
            `slider mark "${mark.text}" overflows right of card body at ${viewport.width}px: ${JSON.stringify({ mark, cardBody: sliderGeometry.cardBody })}`,
          );
          if (i > 0) {
            const prev = sliderGeometry.marks[i - 1];
            assert.ok(
              prev.right <= mark.left + 1,
              `slider marks "${prev.text}" and "${mark.text}" overlap at ${viewport.width}px`,
            );
          }
        }
      }
    }
  }

  // Verify live preview preset click stays isolated from persisted localStorage until Save.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminRoute(page, '/site/setting?tab=adminStyle', baseUrl);
  await page.waitForSelector('[data-testid="admin-preset-card-macos-studio"]', { timeout: 15000 });
  const beforeStored = await page.evaluate(() =>
    window.localStorage.getItem('vanblog.admin.theme.config.v1'),
  );
  await page.click('[data-testid="admin-preset-card-warm-paper"]');
  await page.waitForTimeout(150);
  const afterPreviewStored = await page.evaluate(() =>
    window.localStorage.getItem('vanblog.admin.theme.config.v1'),
  );
  assert.equal(
    afterPreviewStored,
    beforeStored,
    'live preview preset click modified persisted localStorage before saving',
  );
  const revertBtn = page.getByTestId('admin-style-revert-btn');
  if ((await revertBtn.count()) > 0 && (await revertBtn.isEnabled())) {
    await revertBtn.click();
    await page.waitForTimeout(150);
  }
}

async function assertLiveStyleWorkbenchPreview(page, baseUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  if (new URL(page.url()).origin !== new URL(baseUrl).origin) {
    await openAdminRoute(page, '/site/setting?tab=siteInfo', baseUrl);
  }

  const visitorState = async () => ({
    storage: await page.evaluate(() => ({
      theme: localStorage.getItem('theme'),
      preset: localStorage.getItem('vb_visitor_preset'),
      visited: localStorage.getItem('visited'),
      previewVisited: localStorage.getItem('visited-/preview/theme'),
    })),
    cookies: (await page.context().cookies()).filter((cookie) => cookie.name === 'theme'),
  });
  const before = await visitorState();
  const sideEffects = [];
  const matchesGuard = ({ pathname }) =>
    /^\/post(?:\/|$)/.test(pathname) ||
    /^\/api\/public\/(?:article|comment|viewer|visitor|site-stats|verify-admin-token)(?:\/|$)/.test(
      pathname,
    ) ||
    /^\/api\/admin\/(?:setting\/layout|meta\/site)$/.test(pathname);
  const guard = async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/admin/') && request.method() === 'GET') {
      return route.fallback();
    }
    sideEffects.push(`${request.method()} ${pathname}`);
    return route.abort();
  };

  await page.route(matchesGuard, guard);
  try {
    await openAdminRoute(page, '/site/setting?tab=customizing&customTab=mdTheme', baseUrl);
    const iframe = page.getByTestId('style-workbench-live-preview');
    const timeout = 15000;
    await iframe.waitFor({ state: 'visible', timeout });
    const frame = await (await iframe.elementHandle()).contentFrame();
    assert.ok(frame, 'live preview iframe has no browsing context');
    const waitForPreview = (selector) => frame.locator(selector).waitFor({ timeout });
    await waitForPreview('[data-preview-view="home"] [data-vb-home-feed]');
    assert.equal(new URL(frame.url()).pathname, '/preview/theme');
    const selectPreview = (label) =>
      page.locator('.ant-segmented').getByText(label, { exact: true }).click({ timeout });

    await page.getByRole('tab', { name: '\u914d\u8272\u4e0e\u5fae\u8c03', exact: true }).click();
    await selectPreview('\u5141\u8bb8\u6362\u98ce\u683c');
    await waitForPreview('#nav button[aria-haspopup="listbox"]');
    await frame.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });
    assert.equal(await frame.evaluate(() => document.body.style.overflow === 'hidden'), false);
    assert.deepEqual(await visitorState(), before, 'preset preview changed visitor state');

    for (const [label, width] of [
      ['\u684c\u9762', 1440],
      ['\u5e73\u677f', 768],
      ['\u624b\u673a', 390],
      ['\u684c\u9762', 1440],
    ]) {
      await selectPreview(label);
      await frame.waitForFunction((expected) => window.innerWidth === expected, width, { timeout });
    }

    await selectPreview('\u6587\u7ae0\u9875');
    await waitForPreview('[data-preview-view="post"] #post-card');
    const alignment = await frame.evaluate(() => {
      const card = document.querySelector('#post-card').getBoundingClientRect();
      const prose = document.querySelector('.vanblog-prose').getBoundingClientRect();
      const title = document.querySelector('.post-card-title').getBoundingClientRect();
      return {
        insetDifference: Math.abs(prose.left - card.left - (card.right - prose.right)),
        titleOffset: Math.abs(title.left - prose.left),
      };
    });
    assert.ok(alignment.insetDifference < 3, 'standard article has asymmetric margins');
    assert.ok(alignment.titleOffset < 1, 'article title and prose do not align');
    await page.getByRole('tab', { name: '\u9875\u9762\u5e03\u5c40', exact: true }).click();
    await page.getByTestId('layout-post-with-toc').click();
    await waitForPreview('html[data-vb-post-layout="with-toc"] #toc-container');
    await selectPreview('\u9884\u89c8\u4eae\u8272');
    await waitForPreview('html[data-theme="light"]');
    assert.deepEqual(await visitorState(), before, 'light preview changed visitor state');

    const assertFocusDraft = async () => {
      await waitForPreview(
        'html[data-theme="dark"][data-vb-post-layout="focus"] [data-preview-view="post"] #post-card',
      );
      await frame.locator('#toc-container').waitFor({ state: 'detached', timeout });
      assert.equal(await frame.locator('#comments').count(), 0, 'preview mounted live comments');
      assert.deepEqual(await visitorState(), before, 'focus preview changed visitor state');
      assert.deepEqual(sideEffects, [], 'live preview attempted a post, visitor or save request');
    };
    await page.getByTestId('layout-post-focus').click();
    await selectPreview('\u9884\u89c8\u6697\u8272');
    await assertFocusDraft();
    await Promise.all([
      page.waitForEvent('framenavigated', { predicate: (navigated) => navigated === frame, timeout }),
      frame.evaluate(() => window.location.reload()),
    ]);
    await assertFocusDraft();
  } finally {
    await page.unroute(matchesGuard, guard);
  }
}

function parseRgb(value) {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1].split(',').map((piece) => parseFloat(piece.trim()));
  const [r, g, b] = parts;
  const a = parts.length === 4 ? parts[3] : 1;
  return { r, g, b, a };
}

function relativeLuminance({ r, g, b }) {
  const channel = (value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

async function findSyntaxHighlightArticleId(baseUrl, token) {
  const { response, body } = await fetchJson(
    `${baseUrl}/api/admin/article?page=1&pageSize=50&toListView=true`,
    { headers: { token } },
  );
  assert.equal(response.status, 200, `list articles failed: ${JSON.stringify(body)}`);
  const articles = body?.data?.articles || [];
  for (const article of articles) {
    if (!article?.id) continue;
    const { response: detailRes, body: detailBody } = await fetchJson(
      `${baseUrl}/api/admin/article/${article.id}`,
      { headers: { token } },
    );
    if (detailRes.status === 200 && /```[a-zA-Z]/.test(detailBody?.data?.content || '')) {
      return article.id;
    }
  }
  return null;
}

/**
 * Verifies editor preview mode controls render properly and preview surface /
 * code block language badges maintain WCAG AA readability.
 */
async function assertEditorPreviewAndCodeContrast(page, baseUrl, token) {
  const origin = baseUrl || new URL(page.url()).origin;
  const articleId = token ? await findSyntaxHighlightArticleId(origin, token) : null;
  assert.ok(articleId, 'expected at least one article with a fenced code block for editor test');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => {
    window.localStorage.setItem('vanblog_editor_engine', 'milkdown');
  });
  await openAdminRoute(page, `/editor?type=article&id=${articleId}`, origin);

  const switcher = page.getByTestId('editor-preview-mode-switch');
  await switcher.waitFor({ state: 'visible', timeout: 15000 });

  const previewCheck = await page.evaluate(() => {
    const milkToolbar = document.querySelector('.vb-milkdown-toolbar');
    const milkEditorPane = document.querySelector('.vb-milkdown-editor__pane--editor');
    const previewContainer =
      document.querySelector('.vb-milkdown-editor__pane--preview') ||
      document.querySelector('.bytemd-preview');
    const previewBody =
      document.querySelector('.vb-milkdown-editor__pane--preview .markdown-body') ||
      document.querySelector('.bytemd-preview .markdown-body');
    const rect = previewContainer ? previewContainer.getBoundingClientRect() : null;
    const milkToolbarRect = milkToolbar ? milkToolbar.getBoundingClientRect() : null;
    const milkEditorRect = milkEditorPane ? milkEditorPane.getBoundingClientRect() : null;
    const bodyCs = previewBody ? getComputedStyle(previewBody) : null;
    const containerCs = previewContainer ? getComputedStyle(previewContainer) : null;

    const tagEl = document.querySelector(
      '.vb-milkdown-editor__pane--preview .language-tag, .bytemd-preview .language-tag',
    );
    let tagStyle = null;
    if (tagEl) {
      const cs = getComputedStyle(tagEl);
      const isOpaqueBg = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/);
        if (!match) return false;
        const parts = match[1].split(',').map((p) => parseFloat(p.trim()));
        return parts.length < 4 || parts[3] > 0;
      };
      let bgColor = cs.backgroundColor;
      let walker = tagEl.parentElement;
      while (walker && !isOpaqueBg(bgColor)) {
        bgColor = getComputedStyle(walker).backgroundColor;
        walker = walker.parentElement;
      }
      tagStyle = { color: cs.color, bg: bgColor };
    }

    return {
      hasPreview: Boolean(rect && rect.width > 100 && rect.height >= 200),
      milkToolbarHeight: milkToolbarRect ? milkToolbarRect.height : null,
      milkEditorHeight: milkEditorRect ? milkEditorRect.height : null,
      milkPreviewHeight: rect ? rect.height : null,
      textColor: bodyCs ? bodyCs.color : '',
      bgColor: containerCs ? containerCs.backgroundColor : '',
      tagStyle,
    };
  });

  if (previewCheck.milkToolbarHeight !== null) {
    assert.ok(
      previewCheck.milkToolbarHeight <= 160,
      `Milkdown toolbar stretched abnormally (${previewCheck.milkToolbarHeight}px)`,
    );
    assert.ok(
      previewCheck.milkEditorHeight >= 200 && previewCheck.milkPreviewHeight >= 200,
      `Milkdown split panes collapsed vertically: ${JSON.stringify(previewCheck)}`,
    );
  }
  assert.equal(previewCheck.hasPreview, true, 'editor preview pane failed to lay out');

  if (previewCheck.tagStyle?.color && previewCheck.tagStyle?.bg) {
    const fg = parseRgb(previewCheck.tagStyle.color);
    const bg = parseRgb(previewCheck.tagStyle.bg);
    if (fg && bg && bg.a > 0) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 4.5,
        `.language-tag contrast below 4.5 (${ratio.toFixed(2)}): ${JSON.stringify(previewCheck.tagStyle)}`,
      );
    }
  }

  // Verify the command palette opens via keyboard shortcut and fits inside viewport.
  await page.evaluate(() => {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
  });
  await page.keyboard.press('Control+k');
  const modal = page.locator('.admin-command-palette-modal').first();
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  const modalBox = await modal.boundingBox();
  assert.ok(
    modalBox && modalBox.width >= 320 && modalBox.x >= 0 && modalBox.x + modalBox.width <= 1440,
    `command palette modal out of viewport bounds: ${JSON.stringify(modalBox)}`,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
}

/**
 * Verifies that floating shell pages give the top title/tabs clear breathing room
 * inside the rounded content canvas, clear the sider collapse button, and never
 * pull grid content up over the page header.
 */
async function assertFloatingShellHeaderSpacing(page, baseUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const route of ['/welcome', '/site/setting', '/nav', '/article']) {
    await openAdminRoute(page, route, baseUrl);
    await page.waitForSelector('.ant-pro-layout-content', { timeout: 15000 });
    const previousShell = await page.evaluate(() => {
      const prev = document.documentElement.getAttribute('data-admin-shell');
      document.documentElement.setAttribute('data-admin-shell', 'floating');
      return prev;
    });
    await page.waitForTimeout(100);
    const metrics = await page.evaluate(() => {
      const shell = document.documentElement.getAttribute('data-admin-shell');
      const content = document.querySelector('.ant-pro-layout-content');
      const header = document.querySelector('.ant-pro-page-container-warp-page-header, .ant-page-header');
      const heading =
        document.querySelector('.ant-page-header-heading-title') ||
        document.querySelector('.ant-page-header-heading') ||
        document.querySelector('.ant-pro-page-container-warp-page-header .ant-tabs-nav, .ant-page-header .ant-tabs-nav');
      const grid = document.querySelector('.ant-pro-grid-content');
      const collapseBtn = document.querySelector('.ant-pro-sider-collapsed-button');
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        shell,
        content: box(content),
        header: box(header),
        heading: box(heading),
        grid: box(grid),
        collapseBtn: box(collapseBtn),
      };
    });
    await page.evaluate((prev) => {
      if (prev === null) {
        document.documentElement.removeAttribute('data-admin-shell');
      } else {
        document.documentElement.setAttribute('data-admin-shell', prev);
      }
    }, previousShell);

    assert.equal(metrics.shell, 'floating', `expected floating shell active during spacing check on ${route}`);
    assert.ok(metrics.content && metrics.grid, `missing content/grid boxes on ${route}: ${JSON.stringify(metrics)}`);
    if (!metrics.header) {
      assert.ok(
        metrics.grid.top - metrics.content.top >= 20,
        `floating headerless grid too close to canvas top on ${route}: ${JSON.stringify(metrics)}`,
      );
      continue;
    }
    assert.ok(metrics.heading, `missing heading box on ${route}: ${JSON.stringify(metrics)}`);
    assert.ok(
      metrics.heading.top - metrics.content.top >= 16,
      `floating top text too close to canvas top on ${route}: ${JSON.stringify(metrics)}`,
    );
    assert.ok(
      metrics.grid.top >= metrics.header.bottom - 1,
      `floating grid overlaps page header on ${route}: ${JSON.stringify(metrics)}`,
    );
    if (metrics.collapseBtn) {
      assert.ok(
        metrics.heading.left >= metrics.collapseBtn.right + 4,
        `floating heading too close to sider collapse button on ${route}: ${JSON.stringify(metrics)}`,
      );
    }
  }
}

/**
 * Verify tonal borderless surfaces across Admin floating/tonal modes and the public Website
 * while preserving explicit outlines in bordered, brutal, and flat modes.
 */
async function assertBorderlessSurfaceGeometry(page, baseUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAdminRoute(page, '/site/setting?tab=custom&customTab=theme', baseUrl);
  await page.waitForSelector('.ant-pro-layout-content', { timeout: 15000 });
  await page.waitForSelector('.ant-card', { timeout: 15000 });

  const adminMetrics = await page.evaluate(() => {
    const html = document.documentElement;
    const prevShell = html.getAttribute('data-admin-shell');
    const prevElevation = html.getAttribute('data-admin-elevation');
    const prevCardBorderWidth = html.style.getPropertyValue('--admin-card-border-width');
    const restore = () => {
      if (prevShell === null) html.removeAttribute('data-admin-shell');
      else html.setAttribute('data-admin-shell', prevShell);
      if (prevElevation === null) html.removeAttribute('data-admin-elevation');
      else html.setAttribute('data-admin-elevation', prevElevation);
      if (prevCardBorderWidth) html.style.setProperty('--admin-card-border-width', prevCardBorderWidth);
      else html.style.removeProperty('--admin-card-border-width');
    };

    try {
      html.setAttribute('data-admin-shell', 'floating');
      html.setAttribute('data-admin-elevation', 'elevated');
      const footer = document.querySelector('[data-testid="admin-sider-footer-actions"]');
      const content = document.querySelector('.ant-pro-layout-content');
      const card = document.querySelector('.ant-pro-layout-content .ant-card');
      const submenu = document.querySelector('.ant-pro-sider .ant-menu-inline .ant-menu-sub');
      const tonal = {
        footerBorderTop: footer ? getComputedStyle(footer).borderTopWidth : null,
        contentBorderTop: content ? getComputedStyle(content).borderTopWidth : null,
        cardBorderTop: card ? getComputedStyle(card).borderTopWidth : null,
        cardBorderColor: card ? getComputedStyle(card).borderTopColor : null,
        contentBg: content ? getComputedStyle(content).backgroundColor : null,
        cardBg: card ? getComputedStyle(card).backgroundColor : null,
        submenuBorderLeft: submenu ? getComputedStyle(submenu).borderLeftWidth : null,
      };

      html.setAttribute('data-admin-elevation', 'bordered');
      const borderedCardBorder = card ? getComputedStyle(card).borderTopWidth : null;

      html.setAttribute('data-admin-elevation', 'brutal');
      html.style.setProperty('--admin-card-border-width', '2px');
      const brutalCardBorder = card ? getComputedStyle(card).borderTopWidth : null;

      return { tonal, borderedCardBorder, brutalCardBorder };
    } finally {
      restore();
    }
  });

  assert.equal(adminMetrics.tonal.footerBorderTop, '0px', 'sider footer top divider should be removed');
  assert.equal(adminMetrics.tonal.contentBorderTop, '0px', 'floating shell content border should be removed in tonal mode');
  assert.equal(adminMetrics.tonal.cardBorderTop, '0px', 'tonal admin card border should be 0px');
  assert.notEqual(
    adminMetrics.tonal.cardBg,
    adminMetrics.tonal.contentBg,
    `nested card in floating tonal shell must contrast with canvas: ${JSON.stringify(adminMetrics.tonal)}`,
  );
  if (adminMetrics.tonal.submenuBorderLeft !== null) {
    assert.equal(adminMetrics.tonal.submenuBorderLeft, '0px', 'sider submenu tree guide border should be removed');
  }
  assert.equal(adminMetrics.borderedCardBorder, '1px', 'bordered elevation must restore 1px card border');
  assert.equal(adminMetrics.brutalCardBorder, '2px', 'brutal elevation must keep 2px hard outline');

  for (const route of ['/welcome', '/draft', '/site/setting', '/nav']) {
    await openAdminRoute(page, route, baseUrl);
    await page.waitForSelector('.ant-pro-page-container', { timeout: 15000 });
    const darkBg = await page.evaluate(() => {
      const html = document.documentElement;
      const prevTheme = html.getAttribute('data-theme');
      const prevShell = html.getAttribute('data-admin-shell');
      const prevVars = {
        '--admin-canvas-bg': html.style.getPropertyValue('--admin-canvas-bg'),
        '--admin-surface-bg': html.style.getPropertyValue('--admin-surface-bg'),
        '--admin-modal-bg': html.style.getPropertyValue('--admin-modal-bg'),
      };
      const restore = () => {
        if (prevTheme === null) html.removeAttribute('data-theme');
        else html.setAttribute('data-theme', prevTheme);
        if (prevShell === null) html.removeAttribute('data-admin-shell');
        else html.setAttribute('data-admin-shell', prevShell);
        for (const [k, v] of Object.entries(prevVars)) {
          if (v) html.style.setProperty(k, v);
          else html.style.removeProperty(k);
        }
      };

      try {
        html.setAttribute('data-theme', 'dark');
        html.style.setProperty('--admin-canvas-bg', 'rgb(15, 17, 21)');
        html.style.setProperty('--admin-surface-bg', 'rgb(23, 27, 34)');
        html.style.setProperty('--admin-modal-bg', 'rgb(35, 41, 52)');

        const readWrappers = (shellMode) => {
          html.setAttribute('data-admin-shell', shellMode);
          const pickBg = (sel) => {
            const el = document.querySelector(sel);
            return el ? getComputedStyle(el).backgroundColor : null;
          };
          return {
            pageContainer: pickBg('.ant-pro-page-container'),
            gridContent: pickBg('.ant-pro-grid-content'),
            childrenContainer: pickBg('.ant-pro-page-container-children-container'),
            card: pickBg('.ant-pro-layout-content .ant-card, .ant-pro-layout-content .ant-pro-card'),
            body: getComputedStyle(document.body).backgroundColor,
          };
        };

        return {
          classic: readWrappers('classic'),
          floating: readWrappers('floating'),
        };
      } finally {
        restore();
      }
    });

    for (const shellMode of ['classic', 'floating']) {
      const m = darkBg[shellMode];
      assert.equal(
        m.pageContainer,
        'rgba(0, 0, 0, 0)',
        `dark ${shellMode} .ant-pro-page-container must stay transparent on ${route}: ${JSON.stringify(m)}`,
      );
      assert.equal(
        m.gridContent,
        'rgba(0, 0, 0, 0)',
        `dark ${shellMode} .ant-pro-grid-content must stay transparent on ${route}: ${JSON.stringify(m)}`,
      );
      assert.equal(
        m.childrenContainer,
        'rgba(0, 0, 0, 0)',
        `dark ${shellMode} .ant-pro-page-container-children-container must stay transparent on ${route}: ${JSON.stringify(m)}`,
      );
      if (m.card !== null) {
        assert.notEqual(
          m.card,
          'rgb(35, 41, 52)',
          `dark ${shellMode} card must not use --admin-modal-bg on ${route}: ${JSON.stringify(m)}`,
        );
      }
    }
    if (darkBg.classic.card !== null) {
      assert.notEqual(
        darkBg.classic.card,
        darkBg.classic.body,
        `dark classic card must contrast with canvas on ${route}`,
      );
    }
  }

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('#nav', { timeout: 15000 });
  await page.waitForSelector('.vb-surface-card', { timeout: 15000 });

  const websiteMetrics = await page.evaluate(() => {
    const html = document.documentElement;
    const prevElevation = html.getAttribute('data-vb-elevation');
    const prevNavbar = html.getAttribute('data-vb-navbar-style');
    const restore = () => {
      if (prevElevation === null) html.removeAttribute('data-vb-elevation');
      else html.setAttribute('data-vb-elevation', prevElevation);
      if (prevNavbar === null) html.removeAttribute('data-vb-navbar-style');
      else html.setAttribute('data-vb-navbar-style', prevNavbar);
    };

    try {
      html.setAttribute('data-vb-elevation', 'subtle');
      html.setAttribute('data-vb-navbar-style', 'glass');
      const navRowBorders = Array.from(document.querySelectorAll('#nav > div')).map(
        (el) => getComputedStyle(el).borderBottomWidth,
      );
      const cards = Array.from(document.querySelectorAll('.post-card-wrapper')).map((el) =>
        el.getBoundingClientRect(),
      );
      const cardGap = cards.length >= 2 ? Math.round(cards[1].top - cards[0].bottom) : null;
      const card = document.querySelector('.vb-surface-card');
      const cardBorderSubtle = card ? getComputedStyle(card).borderTopWidth : null;
      const cardShadowSubtle = card ? getComputedStyle(card).boxShadow : null;

      html.setAttribute('data-vb-elevation', 'flat');
      const cardBorderFlat = card ? getComputedStyle(card).borderTopWidth : null;
      const cardShadowFlat = card ? getComputedStyle(card).boxShadow : null;
      return {
        navRowBorders,
        cardGap,
        cardBorderSubtle,
        cardShadowSubtle,
        cardBorderFlat,
        cardShadowFlat,
      };
    } finally {
      restore();
    }
  });

  assert.ok(websiteMetrics.navRowBorders.length > 0, 'expected #nav > div rows on website home page');
  for (const width of websiteMetrics.navRowBorders) {
    assert.equal(width, '0px', `expected borderless website navbar row, got ${width}`);
  }
  assert.ok(
    websiteMetrics.cardGap !== null && websiteMetrics.cardGap >= 20,
    `expected preview card spacing >= 20px on desktop, got ${websiteMetrics.cardGap}`,
  );
  assert.equal(websiteMetrics.cardBorderSubtle, '0px', 'default website card should be borderless');
  assert.notEqual(
    websiteMetrics.cardShadowSubtle,
    'none',
    'default website card must use shadow/ring separation',
  );
  assert.equal(websiteMetrics.cardBorderFlat, '1px', 'flat website card must restore 1px border');
  assert.equal(websiteMetrics.cardShadowFlat, 'none', 'flat website card must disable shadow');
}

async function main() {
  const baseUrl = DEFAULT_BASE_URL;
  const { token, user } = await fetchDebugAuth(baseUrl);
  const executablePath = resolveChromiumExecutablePath(chromium);

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  await context.addInitScript(
    ({ authToken, authUser }) => {
      window.localStorage.setItem('token', authToken);
      if (authUser) {
        window.localStorage.setItem('user', JSON.stringify(authUser));
      }
    },
    { authToken: token, authUser: user },
  );

  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  try {
    await assertCollapsedAndExpandedSiderGeometry(page, baseUrl);
    await assertFloatingShellHeaderSpacing(page, baseUrl);
    await assertBorderlessSurfaceGeometry(page, baseUrl);
    await assertAdminControlSpacing(page, baseUrl);
    await assertSettingsAndDashboard(page, baseUrl);
    await assertAdminStyleWorkbenchLayout(page, baseUrl);
    await assertLiveStyleWorkbenchPreview(page, baseUrl);
    await assertEditorPreviewAndCodeContrast(page, baseUrl, token);
    assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('\n')}`);
    console.log('admin-layout-regression: PASS');
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  resolveChromiumExecutablePath,
  assertCollapsedAndExpandedSiderGeometry,
  assertFloatingShellHeaderSpacing,
  assertBorderlessSurfaceGeometry,
  assertAdminControlSpacing,
  assertAdminStyleWorkbenchLayout,
  assertLiveStyleWorkbenchPreview,
  assertEditorPreviewAndCodeContrast,
};
