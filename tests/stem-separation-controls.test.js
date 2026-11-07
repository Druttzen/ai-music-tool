/** @vitest-environment happy-dom */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AudioTrackEditor } from "../app/components/audio-track-editor";

afterEach(cleanup);
const analysis = { fileName: "song.wav", duration: 30, chordProgression: [], instruments: [], genres: [], moods: [] };

it("recommends clean vocals once the backend is ready and preserves an explicit four-stem choice", () => {
  const separate = vi.fn();
  const props = { analysis, onSeparateStems: separate, demucsReady: true };
  const view = render(React.createElement(AudioTrackEditor, props));
  expect(screen.getByRole("combobox", { name: "Stem separation model" }).value).toBe("htdemucs");
  view.rerender(React.createElement(AudioTrackEditor, { ...props, sidecarStemsMelbandAvailable: true }));
  expect(screen.getByRole("combobox", { name: "Stem separation model" }).value).toBe("melband-clean");
  fireEvent.click(screen.getByRole("button", { name: "Separate clean vocals" }));
  expect(separate).toHaveBeenCalledWith("melband-clean");
  fireEvent.change(screen.getByRole("combobox", { name: "Stem separation model" }), { target: { value: "htdemucs" } });
  view.rerender(React.createElement(AudioTrackEditor, { ...props, sidecarStemsMelbandAvailable: false }));
  view.rerender(React.createElement(AudioTrackEditor, { ...props, sidecarStemsMelbandAvailable: true }));
  expect(screen.getByRole("combobox", { name: "Stem separation model" }).value).toBe("htdemucs");
  fireEvent.click(screen.getByRole("button", { name: "Separate stems (Demucs)" }));
  expect(separate).toHaveBeenLastCalledWith("htdemucs");
});

it("sets up a missing standard model without attempting offline inference", () => {
  const separate = vi.fn();
  const install = vi.fn();
  const props = { analysis, onSeparateStems: separate, onInstallStems: install, sidecarStemsMelbandAvailable: true };
  const view = render(React.createElement(AudioTrackEditor, { ...props, melbandModels: { "melband-clean": true, melband: false } }));
  fireEvent.change(screen.getByRole("combobox", { name: "Stem separation model" }), { target: { value: "melband" } });
  fireEvent.click(screen.getByRole("button", { name: "Set up Mel-Band models" }));
  expect(install).toHaveBeenCalledWith("stems-melband");
  expect(separate).not.toHaveBeenCalled();
  view.rerender(React.createElement(AudioTrackEditor, { ...props, melbandModels: { "melband-clean": true, melband: true } }));
  fireEvent.click(screen.getByRole("button", { name: "Separate stems (Mel-Band)" }));
  expect(separate).toHaveBeenCalledWith("melband");
});

it("starts an unchecked engine before offering to install dependencies", () => {
  const start = vi.fn();
  const install = vi.fn();
  render(React.createElement(AudioTrackEditor, { analysis, onSeparateStems: vi.fn(), stemsEngineChecked: false, onStartStems: start, onInstallStems: install }));
  fireEvent.click(screen.getByRole("button", { name: "Start local engines" }));
  expect(start).toHaveBeenCalledOnce();
  expect(install).not.toHaveBeenCalled();
});

it("does not run an unavailable Demucs model", () => {
  const separate = vi.fn();
  const install = vi.fn();
  render(React.createElement(AudioTrackEditor, { analysis, onSeparateStems: separate, onInstallStems: install }));
  fireEvent.click(screen.getByRole("button", { name: "Set up Demucs" }));
  expect(install).toHaveBeenCalledWith("stems");
  expect(separate).not.toHaveBeenCalled();
});

it("blocks model setup while another audio engine job is active", () => {
  const install = vi.fn();
  render(React.createElement(AudioTrackEditor, { analysis, onSeparateStems: vi.fn(), onInstallStems: install, stemSetupBlocked: true }));
  const button = screen.getByRole("button", { name: "Set up Demucs" });
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(install).not.toHaveBeenCalled();
});
