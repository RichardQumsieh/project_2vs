/**
 * Optional PDF export via LibreOffice headless.
 * If LibreOffice is not installed in the runtime environment, returns null gracefully.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

let cachedBinary: string | null | undefined;

async function findLibreOffice(): Promise<string | null> {
  if (cachedBinary !== undefined) return cachedBinary;
  for (const bin of ["soffice", "libreoffice"]) {
    try {
      await execFileAsync(bin, ["--version"], { timeout: 4000 });
      cachedBinary = bin;
      return bin;
    } catch {
      // try next
    }
  }
  cachedBinary = null;
  return null;
}

export async function convertToPdfWithLibreOffice(
  inputBytes: Uint8Array,
  sourceExt: "docx" | "pptx",
): Promise<Uint8Array | null> {
  const bin = await findLibreOffice();
  if (!bin) return null;

  const dir = await mkdtemp(path.join(tmpdir(), "sophia-pdf-"));
  try {
    const srcPath = path.join(dir, "input." + sourceExt);
    await writeFile(srcPath, inputBytes);
    await execFileAsync(
      bin,
      [
        "--headless",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        "-env:UserInstallation=file://" + path.join(dir, "profile"),
        "--convert-to",
        "pdf",
        "--outdir",
        dir,
        srcPath,
      ],
      { timeout: 35_000 },
    );
    const pdfPath = path.join(dir, "input.pdf");
    const pdfBytes = await readFile(pdfPath);
    return new Uint8Array(pdfBytes);
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
