// @vitest-environment happy-dom
import * as React from "react";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

vi.mock("lucide-react", () => ({
  CheckCircle: () => React.createElement("span", null, "check-icon"),
  Clock: () => React.createElement("span", null, "clock-icon"),
  Download: () => React.createElement("span", null, "download-icon"),
  Globe: () => React.createElement("span", null, "globe-icon"),
  Heart: () => React.createElement("span", null, "heart-icon"),
  Layers: () => React.createElement("span", null, "layers-icon"),
  ListChecks: () => React.createElement("span", null, "list-icon"),
  Loader2: () => React.createElement("span", null, "loader-icon"),
  Lock: () => React.createElement("span", null, "lock-icon"),
  Trash2: () => React.createElement("span", null, "trash-icon"),
}));
import { TemplateCard } from "./template-card";
import type { Template } from "./types";

const baseTemplate: Template = {
  id: "tpl-1",
  name: "Balanced",
  description: "A balanced template.",
  downloads: 1200,
  engagementCount: 8,
  createdAt: "2026-01-02T00:00:00.000Z",
  tags: [],
  proxyGroupCount: 2,
  ruleCount: 3,
};

function renderCard(overrides: Partial<React.ComponentProps<typeof TemplateCard>> = {}) {
  const props: React.ComponentProps<typeof TemplateCard> = {
    template: baseTemplate,
    formatNumber: (value) => `n:${value}`,
    formatDate: (value) => `date:${value}`,
    onEngage: vi.fn(),
    onApply: vi.fn(),
    onDelete: vi.fn(),
    isLoggedIn: true,
    isApplying: false,
    showDelete: true,
    showVisibility: true,
    showEngagement: true,
    ...overrides,
  };
  render(<TemplateCard {...props} />);
  const html = document.body.innerHTML;
  return { html, props };
}

describe("TemplateCard", () => {

  it("renders public engaged templates and wires delete, apply, and engagement actions", async () => {
    const user = userEvent.setup();
    const { html, props } = renderCard({
      template: { ...baseTemplate, isEngaged: true, isPublic: true },
      engagementActionLabel: "取消收藏",
      engagementLoginRequiredLabel: "请先登录",
    });

    expect(html).toContain("Balanced");
    expect(html).toContain("2 代理组");
    expect(html).toContain("3 规则集");
    expect(html).toContain("n:1200");
    expect(html).toContain("date:2026-01-02T00:00:00.000Z");
    expect(html).toContain("公开");
    expect(html).toContain("使用");

    await user.click(screen.getByTitle("删除模板"));
    expect(props.onDelete).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /使用/ }));
    expect(props.onApply).toHaveBeenCalled();

    const engageButton = screen.getByTitle<HTMLButtonElement>("取消收藏");
    expect(engageButton.disabled).toBe(false);
    expect(engageButton.className).toContain("text-red-400");
    engageButton.focus();
    await user.keyboard("{Enter}");
    expect(props.onEngage).toHaveBeenCalled();
  });

  it("renders applying, private, and logged-out fallback states", () => {
    const { html } = renderCard({
      template: {
        ...baseTemplate,
        isEngaged: false,
        isPublic: false,
        proxyGroupCount: undefined,
        ruleCount: null,
      },
      onDelete: undefined,
      isLoggedIn: false,
      isApplying: true,
      showDelete: true,
    });

    expect(html).toContain("— 代理组");
    expect(html).toContain("— 规则集");
    expect(html).toContain("私有");
    expect(html).toContain("应用中");
    expect(html).toContain("loader-icon");
    expect(screen.queryByTitle("删除模板")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /应用中/ }).disabled).toBe(true);

    const engageButton = screen.getByTitle<HTMLButtonElement>("登录后可收藏");
    expect(engageButton.disabled).toBe(true);
    expect(engageButton.className).toContain("cursor-not-allowed");
  });

  it("hides optional controls when the parent disables them", () => {
    const { html } = renderCard({
      showDelete: false,
      showEngagement: false,
      showVisibility: false,
    });

    expect(html).not.toContain("公开");
    expect(html).not.toContain("私有");
    expect(screen.queryByTitle("删除模板")).toBeNull();
    expect(screen.queryByTitle("登录后可收藏")).toBeNull();
  });
});
