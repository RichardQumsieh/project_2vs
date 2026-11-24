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

// React Native's BlobManager rejects ArrayBuffer and ArrayBufferView parts.
// Convert them to binary strings so third-party calls to `new Blob([bytes])` succeed without throwing.
if (typeof global.Blob === "function") {
  const OriginalBlob = global.Blob;
  global.Blob = class Blob extends OriginalBlob {
    constructor(parts = [], options) {
      const convertedParts = (parts || []).map((part) => {
        if (part instanceof ArrayBuffer) {
          const uint8 = new Uint8Array(part);
          let binary = "";
          for (let i = 0; i < uint8.length; i += 8192) {
            binary += String.fromCharCode.apply(null, uint8.subarray(i, i + 8192));
          }
          return binary;
        }
        if (ArrayBuffer.isView(part)) {
          const uint8 = new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
          let binary = "";
          for (let i = 0; i < uint8.length; i += 8192) {
            binary += String.fromCharCode.apply(null, uint8.subarray(i, i + 8192));
          }
          return binary;
        }
        return part;
      });
      super(convertedParts, options);
    }
  };
}

require("fast-text-encoding");

require("expo").registerRootComponent(require("./App").default);
