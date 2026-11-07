/** @vitest-environment happy-dom */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocalCoverRemixControls } from "../app/components/local-cover-remix-controls";

afterEach(cleanup);
const analysis = { fileName: "song.wav", duration: 12 };

it("starts a sleeping engine and enables remix after its readiness check", () => {
  const start = vi.fn();
  const generate = vi.fn();
  const props = { analysis, onGenerate: generate, onStartEngine: start };
  const view = render(React.createElement(LocalCoverRemixControls, { ...props, sidecarStatus: "standby" }));
  fireEvent.click(screen.getByRole("button", { name: "Remix", exact: true }));
  expect(screen.getByText("not checked")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start local engines" }));
  expect(start).toHaveBeenCalledOnce();
  expect(generate).not.toHaveBeenCalled();
  view.rerender(React.createElement(LocalCoverRemixControls, { ...props, sidecarStatus: "ready", vocalTransformAvailable: true }));
  fireEvent.click(screen.getByRole("button", { name: "Generate remix", exact: true }));
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ mode: "remix" }));
});

it("offers setup only when a running engine reports missing stem models", () => {
  const install = vi.fn();
  render(React.createElement(LocalCoverRemixControls, { analysis, onGenerate: vi.fn(), onInstallStems: install, sidecarStatus: "ready" }));
  fireEvent.click(screen.getByRole("button", { name: "Remix", exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Set up stem separation" }));
  expect(install).toHaveBeenCalledOnce();
  expect(screen.queryByText(/npm run/)).toBeNull();
});
