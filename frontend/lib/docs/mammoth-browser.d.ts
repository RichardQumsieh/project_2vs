declare module "mammoth/mammoth.browser" {
  type Image = { contentType: string; read(encoding: "base64"): Promise<string> };
  type ConvertOptions = {
    convertImage?: unknown;
    includeDefaultStyleMap?: boolean;
    ignoreEmptyParagraphs?: boolean;
  };
  const mammoth: {
    convertToHtml(input: { arrayBuffer: ArrayBuffer }, options?: ConvertOptions): Promise<{ value: string; messages: { type: string; message: string }[] }>;
    images: { imgElement(handler: (image: Image) => Promise<{ src: string; alt?: string }>): unknown };
  };
  export default mammoth;
}
