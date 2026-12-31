// @vitest-environment happy-dom
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);


import { TemplateUploadDialog } from "./template-upload-dialog";

function renderDialog(overrides: Partial<React.ComponentProps<typeof TemplateUploadDialog>> = {}) {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    userIsAdmin: true,
    name: "Template",
    onNameChange: vi.fn(),
    description: "Description",
    onDescriptionChange: vi.fn(),
    isPublic: false,
    onPublicChange: vi.fn(),
    asDefault: false,
    onDefaultChange: vi.fn(),
    isUploading: false,
    mode: "config" as const,
    onModeChange: vi.fn(),
    yamlContent: "",
    onYamlContentChange: vi.fn(),
    onUpload: vi.fn(),
    ...overrides,
  };
  render(<TemplateUploadDialog {...props} />);
  const html = document.body.innerHTML;
  return { html, props };
}

describe("TemplateUploadDialog", () => {

  it("renders config upload controls and forwards visibility changes", () => {
    const { html, props } = renderDialog();

    expect(html).toContain("上传模板");
    expect(html).toContain("配置模板");
    expect(html).toContain("私有模板");
    expect(html).toContain("仅自己可见和使用");

    fireEvent.change(screen.getByDisplayValue("Template"), { target: { value: "New template" } });
    fireEvent.change(screen.getByDisplayValue("Description"), { target: { value: "New description" } });
    fireEvent.click(screen.getByText("配置模板"));
    fireEvent.click(screen.getByText("YAML（开发中）"));
    fireEvent.click(screen.getByRole("switch", { name: /作为默认/ }));
    fireEvent.click(screen.getByRole("switch", { name: /私有模板/ }));
    fireEvent.click(screen.getByText("取消"));
    fireEvent.click(screen.getByText("上传"));

    expect(props.onNameChange).toHaveBeenCalledWith("New template");
    expect(props.onDescriptionChange).toHaveBeenCalledWith("New description");
    expect(props.onModeChange).toHaveBeenCalledWith("config");
    expect(props.onModeChange).not.toHaveBeenCalledWith("yaml");
    expect(props.onDefaultChange).toHaveBeenCalledWith(true);
    expect(props.onPublicChange).toHaveBeenCalledWith(true);
    expect(props.onYamlContentChange).toHaveBeenCalledWith("");
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onUpload).toHaveBeenCalled();
  });

  it("renders yaml/uploading and default-public states", () => {
    const { html, props } = renderDialog({
      mode: "yaml",
      yamlContent: "",
      isUploading: true,
      asDefault: true,
      isPublic: true,
      showVisibilityControls: false,
    });

    expect(html).toContain("YAML 模板上传开发中。");
    expect(html).toContain("配置内容（YAML）");
    expect(html).not.toContain("公开模板");
    fireEvent.change(screen.getByPlaceholderText(/粘贴您的 YAML/), { target: { value: "mixed-port: 7890" } });
    expect(props.onYamlContentChange).toHaveBeenCalledWith("mixed-port: 7890");
    expect(screen.getByText("上传").closest("button")?.disabled).toBe(true);

    cleanup();
    renderDialog({
      mode: "yaml",
      yamlContent: "mixed-port: 7890",
      isUploading: false,
    });
    expect(screen.getByText("上传").closest("button")?.disabled).toBe(false);
  });

  it("renders non-admin public visibility without default controls", () => {
    const { html, props } = renderDialog({
      userIsAdmin: false,
      isPublic: true,
      asDefault: false,
    });

    expect(html).toContain("公开模板");
    expect(html).toContain("其他用户可以搜索和使用此模板");
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(screen.getByRole("switch"));
    expect(props.onPublicChange).toHaveBeenCalledWith(false);
  });

  it("keeps default templates public and locks the visibility toggle", () => {
    const { html, props } = renderDialog({
      asDefault: true,
      isPublic: true,
    });

    expect(html).toContain("默认模板");
    expect(html).toContain("将展示在默认模板中");
    fireEvent.click(screen.getByRole("switch", { name: /^默认模板/ }));
    fireEvent.click(screen.getByRole("switch", { name: /作为默认/ }));
    expect(props.onDefaultChange).toHaveBeenCalledWith(false);
    expect(props.onPublicChange).not.toHaveBeenCalled();
  });
});
