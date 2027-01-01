require("react-native-gesture-handler");

if (typeof Array.prototype.at !== "function") {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value(index) {
      const length = this.length >>> 0;
      const integer = Math.trunc(Number(index)) || 0;
      const position = integer < 0 ? length + integer : integer;
      return position < 0 || position >= length ? undefined : this[position];
    },
  });
}

const quickCrypto = require("react-native-quick-crypto");
quickCrypto.install();

const base64 = require("base-64");
if (typeof global.atob !== "function") global.atob = base64.decode;
if (typeof global.btoa !== "function") global.btoa = base64.encode;

require("fast-text-encoding");
require("./src/notification-task");

// Alerts become dismissible in-app cards (✕, swipe, auto-dismiss) instead of native dialogs.
require("./src/alert-toast-ui").installAlertToasts();

// Record fatal and unhandled JS errors on Sophia's own server (scrubbed, anonymous).
require("./src/crash-report").installGlobalCrashHandler();
// Send any crash reports saved from the previous session.
setTimeout(() => { void require("./src/crash-report").flushCrashReports(); }, 4000);

require("expo").registerRootComponent(require("./App").default);
