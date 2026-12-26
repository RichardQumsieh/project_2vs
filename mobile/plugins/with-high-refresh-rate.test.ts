import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { addHighRefreshRate } = require("./with-high-refresh-rate.js");

const MAIN_ACTIVITY = `package com.sophia.messenger

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

describe("with-high-refresh-rate config plugin", () => {
  it("asks for the fastest display mode at the current resolution in onCreate", () => {
    const out = addHighRefreshRate(MAIN_ACTIVITY);
    const onCreate = out.indexOf("super.onCreate(null)");
    const call = out.indexOf("sophiaPreferHighRefreshRate()", onCreate);
    const endOfOnCreate = out.indexOf("}", onCreate);
    expect(call).toBeGreaterThan(onCreate);
    expect(call).toBeLessThan(endOfOnCreate);
    expect(out).toContain("params.preferredDisplayModeId = fastest.modeId");
    expect(out).toContain("it.physicalWidth == currentMode.physicalWidth && it.physicalHeight == currentMode.physicalHeight");
    expect(out).toContain("maxByOrNull { it.refreshRate }");
  });

  it("requests a high frame rate only on API 35+", () => {
    const out = addHighRefreshRate(MAIN_ACTIVITY);
    expect(out).toContain("import android.view.View");
    const guard = out.indexOf("android.os.Build.VERSION.SDK_INT >= 35");
    const request = out.indexOf("window.decorView.setRequestedFrameRate(View.REQUESTED_FRAME_RATE_CATEGORY_HIGH)");
    expect(guard).toBeGreaterThan(-1);
    expect(request).toBeGreaterThan(guard);
  });

  it("is idempotent", () => {
    const once = addHighRefreshRate(MAIN_ACTIVITY);
    const twice = addHighRefreshRate(once);
    expect(twice).toBe(once);
    expect(once.split("private fun sophiaPreferHighRefreshRate").length - 1).toBe(1);
    expect(once.split("import android.view.View").length - 1).toBe(1);
  });

  it("keeps balanced braces", () => {
    const out = addHighRefreshRate(MAIN_ACTIVITY);
    expect(out.split("{").length).toBe(out.split("}").length);
  });

  it("fails loudly when onCreate is missing", () => {
    expect(() => addHighRefreshRate("class MainActivity")).toThrow(/super\.onCreate/);
  });
});
