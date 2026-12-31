// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AdvancedMode } from "./root";

afterEach(cleanup);

it("starts with six open sections and toggles each independently", () => {
  render(<AdvancedMode />);
  const sections = [
    ["节点导入", () => screen.queryByText("添加订阅/节点源")],
    ["节点管理", () => screen.queryByPlaceholderText("搜索节点...")],
    ["中转代理组", () => screen.queryByText("添加中转组")],
    ["分流代理组", () => screen.queryByLabelText("高级模式")],
    ["规则管理", () => screen.queryByLabelText("调整所有规则顺序")],
    ["基础和DNS配置", () => screen.queryByPlaceholderText(/# DNS 配置/)],
  ] as const;
  const headers = sections.map(([title]) => screen.getByRole("button", { name: new RegExp("^" + title) }));
  const visible = () => sections.map(([, find]) => find() !== null);
  expect(visible()).toEqual(sections.map(() => true));
  headers.forEach((header, index) => {
    fireEvent.click(header);
    expect(visible()).toEqual(sections.map((_, i) => i > index));
  });
  headers.forEach((header, index) => {
    fireEvent.click(header);
    expect(visible()).toEqual(sections.map((_, i) => i <= index));
  });
});
