import { test, expect, button, openForm } from "./fixture";
import type { Locator } from "@playwright/test";
import { resolve } from "node:path";

async function rect(target: Locator) {
  await expect(target).toBeVisible();
  return target.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
}

async function row(...controls: Locator[]) {
  const boxes = await Promise.all(controls.map(rect));
  for (const [i, box] of boxes.entries()) {
    expect(Math.abs(box.y - boxes[0].y)).toBeLessThan(2);
    if (i) expect(box.x).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
  }
  return boxes;
}

for (const [width, height] of [[1440,900], [1280,800], [1024,768], [390,844], [350,720]]) {
  for (const colorScheme of ["light","dark"] as const) {
    test(`stable form and credential layout at ${width} / ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme });
      const d = await openForm(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      const group = (name: RegExp) => d.getByRole("group", { name });
      const protocols = group(/^协议$/);
      const frame = () => Promise.all([d, protocols, button(d, "添加"), button(d, "取消")].map(rect));
      const initial = await frame();
      await expect(protocols.getByRole("button")).toHaveCount(7);
      for (const name of ["SSH", "SOCKS5", "HTTP(S)", "Snell", "Naive", "WireGuard", "Tailscale"]) {
        await button(protocols, name).click();
        await expect(button(protocols, name)).toHaveAttribute("aria-pressed", "true");
        expect(await frame(), name).toEqual(initial);
        const form = d.locator("form");
        await expect(form).toHaveAttribute("autocomplete", "off");
        expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        const fieldArea = form.locator("..");
        await expect.poll(() => fieldArea.evaluate(el => el.scrollTop)).toBe(0);
        if (width >= 640) expect(await fieldArea.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        if ((name === "Tailscale" && width === 390) || (name === "WireGuard" && width === 1280)) {
          await page.mouse.move(0, 0);
          const file = name + "-" + colorScheme + ".png";
          if (process.platform === "linux") {
            await expect(d).toHaveScreenshot(file, {
              stylePath: resolve("test/e2e/screenshot.css"),
              maxDiffPixelRatio: 0.002,
            });
          } else {
            // Font rasterization is platform-specific. Verify the same view after a round trip.
            const before = await d.screenshot({ animations: "disabled" });
            await button(protocols, "SSH").click();
            await button(protocols, name).click();
            await page.mouse.move(0, 0);
            const after = await d.screenshot({ animations: "disabled" });
            await test.info().attach(file, { body: after, contentType: "image/png" });
            expect(after.equals(before), file).toBe(true);
          }
        }
        if (name === "Tailscale") {
          const top = await row(group(/accept-routes/), group(/exit-node-allow-lan-access/));
          const bottom = await row(group(/ephemeral/), group(/^UDP$/));
          expect(bottom.map(b => b.x)).toEqual(top.map(b => b.x));
          expect(bottom[0].y).toBeGreaterThanOrEqual(top[0].y + top[0].height);
        }
        if (name === "WireGuard") {
          const keys = [d.getByLabel(/私钥 private-key/), d.getByLabel(/公钥 public-key/)];
          const psk = d.getByLabel(/pre-shared-key/);
          if (width >= 640) await row(...keys, psk);
          else {
            const [first] = await row(...keys);
            expect((await rect(psk)).y).toBeGreaterThanOrEqual(first.y + first.height);
          }
        }
        if (name === "Naive") {
          await row(d.getByLabel(/用户名 username/), d.getByLabel(/密码 password/));
          await row(group(/^UDP$/), group(/udp-over-tcp/));
          await button(group(/传输协议/), "QUIC").click();
          await expect(button(d, "QUIC")).toHaveAttribute("aria-pressed", "true");
        }
        if (name === "Snell") {
          const version = group(/版本 version/);
          await expect(version.getByRole("button")).toHaveCount(7);
          await row(...await version.getByRole("button").all());
          await button(version, "6").click();
          await expect(button(version, "6")).toHaveAttribute("aria-pressed", "true");
        }
      }
    });
  }
}

test("discard is reversible until explicitly confirmed", async ({ page }) => {
  const d = await openForm(page);
  await d.getByLabel(/节点名称 name/).fill("draft");
  await button(d, "取消").click();
  await expect(d.getByRole("alert")).toContainText("表单有未应用的修改");
  await button(d, "继续编辑").click();
  await button(d, "关闭").click();
  await button(d, "放弃修改").click();
  await expect(d).toBeHidden();
  await button(page, "添加节点").click();
  await expect(d.getByLabel(/节点名称 name/)).toHaveValue("");
  await button(d, "取消").click();
  await expect(d).toBeHidden();
});

function simulateLoginFill(input: Locator) {
  return input.evaluate(element => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(element, "site-login");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("Chromium autofill cannot overwrite a focused node password", async ({ page, context }) => {
  const d = await openForm(page);
  await button(d, "SOCKS5").click();
  const user = d.getByLabel(/用户名 username/);
  const password = d.getByLabel(/密码 password/);
  await user.click();
  await user.fill("node-account");
  await user.press("Tab");
  await expect(password).toBeFocused();
  await password.fill("node-password");

  // Exercise the browser autofill selector without reading or storing any login.
  const session = await context.newCDPSession(page);
  await session.send("DOM.enable");
  await session.send("CSS.enable");
  const { root } = await session.send("DOM.getDocument");
  const { nodeId } = await session.send("DOM.querySelector", {
    nodeId: root.nodeId, selector: "[role=dialog] input[type=password]:focus",
  });
  await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["autofill"] });
  expect(await password.evaluate(input => input.matches(":autofill"))).toBe(true);
  await simulateLoginFill(password);
  await expect(password).toHaveValue("node-password");
  await session.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  await session.detach();
  await password.fill("updated");
  await expect(password).toHaveValue("updated");
  await expect(user).toHaveValue("node-account");
});

test("node fields ignore background login fills without overwriting manual credentials", async ({ page }) => {
  const d = await openForm(page);
  for (const protocol of ["SSH", "SOCKS5", "HTTP(S)", "Naive"]) {
    await button(d, protocol).click();
    const user = d.getByLabel(/用户名 username/);
    const password = d.getByLabel(/密码 password/);
    for (const input of [user, password]) {
      await expect(input).not.toBeEditable();
      await simulateLoginFill(input);
      await expect(input).toHaveValue("");
    }
    await user.click();
    await user.fill("node-account");
    await password.click();
    await expect(user).not.toBeEditable();
    await password.fill("node-secret");
    await button(d, "显示密码").click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("node-secret");
    await button(d, "隐藏密码").click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(user).toHaveValue("node-account");
  }
});
