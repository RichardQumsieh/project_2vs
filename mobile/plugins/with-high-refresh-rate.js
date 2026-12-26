const { createRunOncePlugin, withMainActivity } = require("@expo/config-plugins");

/**
 * Lets Sophia render at the phone's highest refresh rate (90/120 Hz) instead of the 60 Hz
 * default many Android devices pick for apps that never ask.
 *
 * In MainActivity.onCreate (after super.onCreate):
 *  - choose the display mode with the highest refresh rate at the current resolution
 *    (window.attributes.preferredDisplayModeId);
 *  - on Android 15+ (API 35), also ask for a high frame rate on the decor view.
 * The system still honours battery saver and the user's display settings.
 */

const MARKER = "sophiaPreferHighRefreshRate";

const IMPORT_LINE = "import android.view.View";

const ON_CREATE_CALL = "    // Sophia: prefer the display's highest refresh rate.\n    " + MARKER + "()\n";

const METHOD = `
  /** Ask Android for the highest refresh rate this screen supports at the current resolution. */
  private fun ${MARKER}() {
    try {
      val currentDisplay = display
      val currentMode = currentDisplay?.mode
      if (currentDisplay != null && currentMode != null) {
        val fastest = currentDisplay.supportedModes
          .filter { it.physicalWidth == currentMode.physicalWidth && it.physicalHeight == currentMode.physicalHeight }
          .maxByOrNull { it.refreshRate }
        if (fastest != null && fastest.modeId != window.attributes.preferredDisplayModeId) {
          val params = window.attributes
          params.preferredDisplayModeId = fastest.modeId
          window.attributes = params
        }
      }
    } catch (_: Throwable) {
      // A display that cannot switch modes keeps its default rate.
    }
    if (android.os.Build.VERSION.SDK_INT >= 35) {
      try {
        window.decorView.setRequestedFrameRate(View.REQUESTED_FRAME_RATE_CATEGORY_HIGH)
      } catch (_: Throwable) {
        // Optional hint; ignore devices that reject it.
      }
    }
  }
`;

/** Add the high refresh rate request to a Kotlin MainActivity. Idempotent. */
function addHighRefreshRate(contents) {
  if (contents.includes(MARKER)) return contents;
  const onCreate = /super\.onCreate\([^)]*\)[ \t]*;?[^\S\n]*\n/.exec(contents);
  if (!onCreate) {
    throw new Error("Sophia refresh rate plugin could not find super.onCreate in MainActivity.");
  }
  const insertAt = onCreate.index + onCreate[0].length;
  let next = contents.slice(0, insertAt) + ON_CREATE_CALL + contents.slice(insertAt);

  if (!/^import android\.view\.View$/m.test(next)) {
    const pkg = /^package [^\n]*\n/m.exec(next);
    if (pkg) {
      const at = pkg.index + pkg[0].length;
      next = next.slice(0, at) + "\n" + IMPORT_LINE + "\n" + next.slice(at);
    } else {
      next = IMPORT_LINE + "\n" + next;
    }
  }

  const end = next.lastIndexOf("}");
  if (end < 0) throw new Error("Sophia refresh rate plugin could not find the end of MainActivity.");
  next = next.slice(0, end) + METHOD + next.slice(end);
  return next;
}

function withHighRefreshRate(config) {
  return withMainActivity(config, (next) => {
    if (next.modResults.language !== "kt") {
      throw new Error("Sophia refresh rate plugin expects a Kotlin MainActivity.");
    }
    next.modResults.contents = addHighRefreshRate(next.modResults.contents);
    return next;
  });
}

const plugin = createRunOncePlugin(withHighRefreshRate, "sophia-high-refresh-rate");
plugin.addHighRefreshRate = addHighRefreshRate;
module.exports = plugin;
